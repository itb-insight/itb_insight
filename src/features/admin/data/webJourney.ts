import "server-only"

import { hogql, isPostHogQueryConfigured, num } from "@/lib/analytics/posthog-query"

import { ARROW, bump, collapse, MIN_GROUP, normalizePath, routeLabel, topCounts } from "./journey"
import { MOCK_WEB_JOURNEY } from "./mockData"
import { inRange, lastDays, pct } from "./query"
import type { CountItemDto, DateRange, WebJourneyDto } from "./types"

/** The website half of /admin/engagement covers this many days (as /admin/web). */
export const WEB_JOURNEY_DAYS = 30

/** A session counts as engaged with this many page views, or this long on the site. */
const ENGAGED_PAGES = 2
const ENGAGED_SECONDS = 60
/** Pages kept per session sequence; the path list shows the first PATH_STEPS of them. */
const SEQUENCE_PAGES = 8
const PATH_STEPS = 4

export const PAGE_DEPTH_BANDS = ["1 halaman", "2 halaman", "3–4 halaman", "5–9 halaman", "10+ halaman"]

async function sessions(range: DateRange) {
  const result = await hogql(
    "journey-sessions",
    `select count(), avg(pv), quantile(0.5)(dur),
            countIf(pv >= ${ENGAGED_PAGES} or dur >= ${ENGAGED_SECONDS}),
            countIf(pv = 1), countIf(pv = 2), countIf(pv >= 3 and pv <= 4), countIf(pv >= 5 and pv <= 9), countIf(pv >= 10)
     from (
       select properties.$session_id as sid,
              countIf(event = '$pageview') as pv,
              dateDiff('second', min(timestamp), max(timestamp)) as dur
       from events
       where ${inRange(range)} and sid is not null
       group by sid
       having pv > 0
     )`,
  )
  const row = result?.results[0]
  if (!row) return null
  return {
    sessions: num(row[0]),
    pages_per_session: Math.round(num(row[1]) * 10) / 10,
    median_session_s: Math.round(num(row[2])),
    engaged_sessions: num(row[3]),
    depth: PAGE_DEPTH_BANDS.map((label, i) => ({ label, count: num(row[4 + i]) })),
  }
}

/** First and last page of every session, grouped. */
async function entryExit(range: DateRange) {
  const result = await hogql(
    "journey-entry-exit",
    `select entry, exit, count() from (
       select properties.$session_id as sid,
              argMin(properties.$pathname, timestamp) as entry,
              argMax(properties.$pathname, timestamp) as exit
       from events
       where event = '$pageview' and ${inRange(range)} and sid is not null and properties.$pathname is not null
       group by sid
     )
     group by entry, exit
     order by count() desc
     limit 5000`,
  )
  if (!result) return null
  const entries = new Map<string, number>()
  const exits = new Map<string, number>()
  for (const [entry, exit, count] of result.results) {
    bump(entries, normalizePath(String(entry ?? "/")), num(count))
    bump(exits, normalizePath(String(exit ?? "/")), num(count))
  }
  return { entries: topCounts(entries, 10, MIN_GROUP), exits: topCounts(exits, 10, MIN_GROUP) }
}

/**
 * Each session's pages in order (the first SEQUENCE_PAGES), grouped by sequence. Paths and
 * page-to-page transitions are counted from these after normalizing and collapsing reloads.
 */
async function sequences(range: DateRange) {
  const result = await hogql(
    "journey-sequences",
    `select seq, count() from (
       select properties.$session_id as sid,
              arraySlice(arrayMap(x -> x.2, arraySort(groupArray(tuple(timestamp, properties.$pathname)))), 1, ${SEQUENCE_PAGES}) as seq
       from events
       where event = '$pageview' and ${inRange(range)} and sid is not null and properties.$pathname is not null
       group by sid
     )
     group by seq
     order by count() desc
     limit 3000`,
  )
  if (!result) return null
  return result.results.map(([seq, count]) => ({
    pages: Array.isArray(seq) ? seq.map((page) => String(page ?? "")) : [],
    count: num(count),
  }))
}

/** Multi-page paths and transitions from grouped sequences. Pure; exported for the tests. */
export function pathFigures(rows: Array<{ pages: string[]; count: number }>): {
  paths: CountItemDto[]
  transitions: CountItemDto[]
  covered: number
} {
  const paths = new Map<string, number>()
  const transitions = new Map<string, number>()
  let covered = 0
  for (const row of rows) {
    covered += row.count
    const pages = collapse(row.pages.filter(Boolean).map(normalizePath))
    if (pages.length >= 2) bump(paths, routeLabel(pages, PATH_STEPS), row.count)
    for (let i = 1; i < pages.length; i += 1) bump(transitions, `${pages[i - 1]}${ARROW}${pages[i]}`, row.count)
  }
  return { paths: topCounts(paths, 10, MIN_GROUP), transitions: topCounts(transitions, 12, MIN_GROUP), covered }
}

/** How visitors move through the website. Mock figures without PostHog query credentials. */
export async function getWebJourney(now: Date = new Date()): Promise<WebJourneyDto | null> {
  if (!isPostHogQueryConfigured()) return MOCK_WEB_JOURNEY

  const range = lastDays(WEB_JOURNEY_DAYS, now)
  const [summary, ends, seqs] = await Promise.all([sessions(range), entryExit(range), sequences(range)])
  if (!summary || !ends) return null

  const figures = seqs ? pathFigures(seqs) : null
  return {
    ...summary,
    entries: ends.entries,
    exits: ends.exits,
    paths: figures?.paths ?? null,
    transitions: figures?.transitions ?? null,
    coverage_pct: figures ? Math.min(100, pct(figures.covered, summary.sessions)) : null,
  }
}
