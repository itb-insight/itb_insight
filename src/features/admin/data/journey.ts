/*
  Visitor routes, inferred from timestamps. Pure functions, no I/O: engagement.ts (booth scans on
  D-day) and webJourney.ts (page views on the website) feed them rows.

  A visitor's route is the order of their FIRST scan at each booth (a later bonus scan at the same
  booth is not a new stop). Booths group into areas (booths.category); the area route collapses
  consecutive stops in the same area, so "Play-Tech, Play-Tech, Show-Tech" reads Play-Tech →
  Show-Tech.

  Privacy: a route or transition taken by fewer than MIN_GROUP visitors is dropped from every
  list, so no single visitor can be picked out by an unusual path.
*/

export const MIN_GROUP = 3

/** Shown in route labels; "→" survives CSV and becomes "->" in the PDF. */
export const ARROW = " → "

export interface CountItem {
  label: string
  count: number
}

export interface Stop {
  key: string
  at: number
}

/** Sorted by time, first occurrence of each key kept. */
export function firstStops(events: Array<{ key: string; at: number }>): Stop[] {
  const sorted = [...events].sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))
  const seen = new Set<string>()
  const stops: Stop[] = []
  for (const event of sorted) {
    if (seen.has(event.key)) continue
    seen.add(event.key)
    stops.push({ key: event.key, at: event.at })
  }
  return stops
}

/** ["a", "a", "b", "a"] -> ["a", "b", "a"]. */
export function collapse<T>(items: readonly T[]): T[] {
  return items.filter((item, i) => i === 0 || item !== items[i - 1])
}

/** Counts, most frequent first (ties by label), only those with at least `min`, at most `limit`. */
export function topCounts(counts: Map<string, number>, limit: number, min = 1): CountItem[] {
  return [...counts.entries()]
    .filter(([, count]) => count >= min)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }))
}

export function bump(map: Map<string, number>, key: string, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by)
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export interface RouteStep {
  /** 1-based. */
  step: number
  label: string
  /** Visitors who took this step after the steps before it. */
  count: number
  /** count / visitors who reached the previous step (the first step: / all sequences), 0–100. */
  share: number
}

/**
 * The typical route: the most common first element, then, among the sequences that started that
 * way, the most common next one, and so on. Each step is a real path that `count` visitors took
 * (unlike the most common element per position, which can chain into a route nobody took). Stops
 * when fewer than `min` sequences continue or after `maxSteps`.
 */
export function typicalRoute(sequences: Array<{ items: string[]; weight: number }>, maxSteps = 6, min = MIN_GROUP): RouteStep[] {
  let pool = sequences.filter((s) => s.items.length > 0 && s.weight > 0)
  let base = pool.reduce((sum, s) => sum + s.weight, 0)
  const route: RouteStep[] = []
  for (let step = 0; step < maxSteps && base > 0; step += 1) {
    const counts = new Map<string, number>()
    for (const s of pool) if (s.items.length > step) bump(counts, s.items[step], s.weight)
    const [best] = topCounts(counts, 1, min)
    if (!best) break
    route.push({ step: step + 1, label: best.label, count: best.count, share: Math.round((best.count / base) * 100) })
    pool = pool.filter((s) => s.items[step] === best.label)
    base = best.count
  }
  return route
}

/** "a → b → c", cut after `max` items with a trailing "→ …". */
export function routeLabel(items: readonly string[], max = 5): string {
  const shown = items.slice(0, max).join(ARROW)
  return items.length > max ? `${shown}${ARROW}…` : shown
}

/** Number of stops as the bands the dashboard shows. */
export function stopBand(stops: number): string {
  if (stops <= 1) return "1 booth"
  if (stops <= 4) return "2–4 booth"
  if (stops <= 9) return "5–9 booth"
  if (stops <= 14) return "10–14 booth"
  return "15+ booth"
}
export const STOP_BANDS = ["1 booth", "2–4 booth", "5–9 booth", "10–14 booth", "15+ booth"]

// ─── website paths ───────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TEAM_CODE = /^[A-Z]{2,5}-[A-Z0-9]{4,}$/
const NUMBER = /^\d{3,}$/

/**
 * A random-looking string of 20+ characters: mixed case, an underscore, long hex, or letters and
 * digits without dashes. Readable slugs ("olimpiade-engineering-2026") are lower case with dashes.
 */
function isToken(segment: string): boolean {
  if (segment.length < 20 || !/^[A-Za-z0-9_-]+$/.test(segment)) return false
  return (
    (/[A-Z]/.test(segment) && /[a-z]/.test(segment)) ||
    segment.includes("_") ||
    (/^[0-9a-f]+$/i.test(segment) && /\d/.test(segment)) ||
    (/\d/.test(segment) && !segment.includes("-"))
  )
}

/**
 * A page path safe to show and group: no trailing slash, and segments that look like ids, team
 * codes or capability tokens replaced, so one person's link does not become its own row.
 */
export function normalizePath(raw: string): string {
  const path = raw.split(/[?#]/)[0].trim()
  if (!path.startsWith("/")) return path === "" ? "/" : `/${path}`.slice(0, 120)
  const segments = path
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      let decoded = segment
      try {
        decoded = decodeURIComponent(segment)
      } catch {
        /* keep it raw */
      }
      if (UUID.test(decoded)) return ":id"
      if (TEAM_CODE.test(decoded)) return ":kode"
      if (NUMBER.test(decoded)) return ":n"
      if (isToken(decoded)) return ":token"
      return decoded.toLowerCase()
    })
  return `/${segments.join("/")}`.slice(0, 120)
}
