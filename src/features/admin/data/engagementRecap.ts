/*
  The /admin/engagement figures, from raw rows. Pure functions: engagement.ts reads the rows from
  Supabase and calls these, and the tests call them directly.

  Committee accounts (the `committee` set) are left out of every figure, as on the arcade board.
*/

import {
  ARROW,
  bump,
  collapse,
  firstStops,
  median,
  MIN_GROUP,
  quantile,
  routeLabel,
  STOP_BANDS,
  stopBand,
  topCounts,
  typicalRoute,
} from "./journey"
import type {
  ArcadeQuestStatDto,
  ArcadeRecapDto,
  CountItemDto,
  DDayRecapDto,
  EngagementAreaDto,
  EngagementBoothDto,
} from "./types"

export const DAY_MS = 24 * 60 * 60 * 1000
const SLOT_MS = 30 * 60 * 1000
const TIME_ZONE = "Asia/Jakarta"
export const GATE_LABEL = "Gate"

export type ScanRow = {
  user_id: string
  booth_id: string | null
  kind: string | null
  points_awarded: number | null
  captured_at: string | null
  scanned_at: string
}
export type CheckInRow = { user_id: string; checked_in_at: string }
export type PresenceRow = { user_id: string; booth_id: string | null; first_seen_at: string; last_seen_at: string }
export type BoothRow = { id: string; name: string; category: string; is_active: boolean }
export type QuestRow = { id: string; slug: string; title: string; points: number; verify: string | null }
export type SubmissionRow = {
  quest_id: string
  user_id: string
  status: string
  points_awarded: number | null
  submitted_at: string
  source: string | null
}
export type CollectionRow = {
  slug: string
  title: string
  rule: string
  categories: string[]
  min_total: number | null
  min_per_category: number | null
  bonus: number
}
export type TierRow = { id: string; tier_number: number; reward_name: string; total_stock: number | null; is_active: boolean }
export type ClaimRow = { tier_id: string; user_id: string; claimed_at: string }

const DAY_KEY = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** The Jakarta calendar day of an instant, "YYYY-MM-DD". */
export const jakartaDayOf = (ms: number) => DAY_KEY.format(new Date(ms))

/** Start of a Jakarta calendar day ("2026-11-28") in epoch ms. */
export const jakartaDayStart = (day: string) => new Date(`${day}T00:00:00+07:00`).getTime()

const clock = (ms: number) => CLOCK.format(new Date(ms)).replace(":", ".")

/** When a scan happened: captured_at (the award, 0030), else scanned_at (manual rows, old rows). */
export const scanTime = (row: ScanRow) => new Date(row.kind === "manual" ? row.scanned_at : (row.captured_at ?? row.scanned_at)).getTime()

const time = (iso: string) => new Date(iso).getTime()

export function boothAreaMap(booths: BoothRow[], areaLabel: (category: string) => string) {
  return new Map(booths.map((booth) => [booth.id, { name: booth.name, category: booth.category, area: areaLabel(booth.category) }]))
}

/** Days with gate check-ins or booth scans, newest first, committee left out. */
export function eventDays(scans: ScanRow[], checkIns: CheckInRow[], committee: Set<string>): DDayRecapDto["days"] {
  const days = new Map<string, { check_ins: number; scans: number }>()
  const entry = (day: string) => {
    let value = days.get(day)
    if (!value) days.set(day, (value = { check_ins: 0, scans: 0 }))
    return value
  }
  for (const row of checkIns) if (!committee.has(row.user_id)) entry(jakartaDayOf(time(row.checked_in_at))).check_ins += 1
  for (const row of scans) if (row.booth_id && !committee.has(row.user_id)) entry(jakartaDayOf(scanTime(row))).scans += 1
  return [...days.entries()].map(([day, counts]) => ({ day, ...counts })).sort((a, b) => b.day.localeCompare(a.day))
}

/**
 * The requested day when it has data, else the arcade's day when it has data, else the most
 * recent day with data, else the arcade's day or today.
 */
export function pickDay(requested: string | null, days: DDayRecapDto["days"], arcadeDay: string | null, today: string): string {
  const has = (day: string | null) => day !== null && days.some((d) => d.day === day)
  if (requested && has(requested)) return requested
  if (has(arcadeDay)) return arcadeDay as string
  return days[0]?.day ?? arcadeDay ?? today
}

export interface DDayRecapInput {
  day: string
  days: DDayRecapDto["days"]
  booths: BoothRow[]
  areaLabel: (category: string) => string
  scans: ScanRow[]
  checkIns: CheckInRow[]
  presence: PresenceRow[]
  submissions: SubmissionRow[]
  claims: ClaimRow[]
  committee: Set<string>
  represented: Map<string, number>
  boothTarget: number
  visitMinSeconds: number
}

export function buildDDayRecap(input: DDayRecapInput): DDayRecapDto {
  const { committee } = input
  const start = jakartaDayStart(input.day)
  const end = start + DAY_MS
  const inDay = (ms: number) => ms >= start && ms < end
  const boothInfo = boothAreaMap(input.booths, input.areaLabel)
  const nameOf = (id: string) => boothInfo.get(id)?.name ?? "Booth lain"
  const areaOf = (id: string) => boothInfo.get(id)?.area ?? "Lainnya"

  const scans = input.scans
    .filter((row) => row.booth_id !== null && !committee.has(row.user_id))
    .map((row) => ({ ...row, booth_id: row.booth_id as string, at: scanTime(row) }))
    .filter((row) => inDay(row.at))

  const firstCheckIn = new Map<string, number>()
  const checkInTimes: number[] = []
  for (const row of input.checkIns) {
    if (committee.has(row.user_id)) continue
    const at = time(row.checked_in_at)
    if (!inDay(at)) continue
    checkInTimes.push(at)
    const previous = firstCheckIn.get(row.user_id)
    if (previous === undefined || at < previous) firstCheckIn.set(row.user_id, at)
  }

  // Per visitor: booth events, then their route (first scan per booth).
  const byUser = new Map<string, Array<{ key: string; at: number }>>()
  for (const row of scans) {
    const list = byUser.get(row.user_id)
    if (list) list.push({ key: row.booth_id, at: row.at })
    else byUser.set(row.user_id, [{ key: row.booth_id, at: row.at }])
  }
  const routes = new Map([...byUser.entries()].map(([user, events]) => [user, firstStops(events)]))

  // ── booths and areas ──
  type BoothAcc = { visitors: Set<string>; bonus: Set<string>; scans: number; points: number; first: number; last: number }
  const boothAcc = new Map<string, BoothAcc>()
  const acc = (id: string) => {
    let value = boothAcc.get(id)
    if (!value) boothAcc.set(id, (value = { visitors: new Set(), bonus: new Set(), scans: 0, points: 0, first: 0, last: 0 }))
    return value
  }
  for (const row of scans) {
    const a = acc(row.booth_id)
    a.visitors.add(row.user_id)
    a.scans += 1
    a.points += row.points_awarded ?? 0
    if (row.kind === "bonus") a.bonus.add(row.user_id)
  }
  for (const stops of routes.values()) {
    if (stops.length === 0) continue
    acc(stops[0].key).first += 1
    acc(stops[stops.length - 1].key).last += 1
  }

  // ── presence (opt-in sample) ──
  const presenceRows = input.presence.filter((row) => !committee.has(row.user_id) && inDay(time(row.first_seen_at)))
  const presenceByBooth = new Map<string, number[]>()
  const allDwell: number[] = []
  for (const row of presenceRows) {
    if (!row.booth_id) continue
    const dwell = (time(row.last_seen_at) - time(row.first_seen_at)) / 1000
    if (dwell < input.visitMinSeconds) continue
    allDwell.push(dwell)
    const list = presenceByBooth.get(row.booth_id)
    if (list) list.push(dwell)
    else presenceByBooth.set(row.booth_id, [dwell])
  }

  const boothIds = new Set([...input.booths.filter((b) => b.is_active).map((b) => b.id), ...boothAcc.keys()])
  const booths: EngagementBoothDto[] = [...boothIds]
    .map((id) => {
      const a = boothAcc.get(id)
      const dwell = presenceByBooth.get(id) ?? []
      const info = boothInfo.get(id)
      const roundedMedian = median(dwell)
      return {
        id,
        name: info?.name ?? "Booth lain",
        category: info?.category ?? "",
        area: info?.area ?? "Lainnya",
        visitors: a?.visitors.size ?? 0,
        scans: a?.scans ?? 0,
        points: a?.points ?? 0,
        bonus_visitors: a?.bonus.size ?? 0,
        first_stop: a?.first ?? 0,
        last_stop: a?.last ?? 0,
        presence_visits: dwell.length,
        median_dwell_s: roundedMedian === null ? null : Math.round(roundedMedian),
      }
    })
    .sort((a, b) => b.visitors - a.visitors || b.scans - a.scans || a.name.localeCompare(b.name))

  const areaAcc = new Map<string, { label: string; booths: Set<string>; visitors: Set<string>; visits: number }>()
  for (const booth of booths) {
    const key = booth.category || "lainnya"
    let a = areaAcc.get(key)
    if (!a) areaAcc.set(key, (a = { label: booth.area, booths: new Set(), visitors: new Set(), visits: 0 }))
    a.booths.add(booth.id)
  }
  for (const [user, stops] of routes) {
    for (const stop of stops) {
      const key = boothInfo.get(stop.key)?.category || "lainnya"
      const a = areaAcc.get(key)
      if (!a) continue
      a.visitors.add(user)
      a.visits += 1
    }
  }
  const areas: EngagementAreaDto[] = [...areaAcc.entries()]
    .map(([category, a]) => ({ category, label: a.label, booths: a.booths.size, visitors: a.visitors.size, visits: a.visits }))
    .sort((a, b) => b.visitors - a.visitors || a.label.localeCompare(b.label))

  // ── journey ──
  const sequences: Array<{ items: string[]; weight: number }> = []
  const areaRoutes = new Map<string, number>()
  const transitions = new Map<string, number>()
  const areaFlows = new Map<string, number>()
  const firsts = new Map<string, number>()
  const lasts = new Map<string, number>()
  const bands = new Map<string, number>(STOP_BANDS.map((band) => [band, 0]))
  const toFirst: number[] = []
  const between: number[] = []
  const span: number[] = []
  let multiStop = 0

  for (const [user, stops] of routes) {
    if (stops.length === 0) continue
    const checkIn = firstCheckIn.get(user)
    const fromGate = checkIn !== undefined && checkIn <= stops[0].at
    const areaSeq = collapse(stops.map((stop) => areaOf(stop.key)))
    const items = fromGate ? [GATE_LABEL, ...areaSeq] : areaSeq
    sequences.push({ items, weight: 1 })
    if (items.length >= 2) bump(areaRoutes, routeLabel(items))

    bump(firsts, nameOf(stops[0].key))
    bump(lasts, nameOf(stops[stops.length - 1].key))
    bump(bands, stopBand(stops.length))
    if (fromGate && checkIn !== undefined) toFirst.push((stops[0].at - checkIn) / 1000)

    if (stops.length >= 2) {
      multiStop += 1
      span.push((stops[stops.length - 1].at - stops[0].at) / 1000)
    }
    for (let i = 1; i < stops.length; i += 1) {
      bump(transitions, `${nameOf(stops[i - 1].key)}${ARROW}${nameOf(stops[i].key)}`)
      bump(areaFlows, `${areaOf(stops[i - 1].key)}${ARROW}${areaOf(stops[i].key)}`)
      between.push((stops[i].at - stops[i - 1].at) / 1000)
    }
  }

  const round = (value: number | null) => (value === null ? null : Math.round(value))

  // ── depth funnel ──
  const visitors = new Set([...firstCheckIn.keys(), ...routes.keys()])
  const stopsOf = (user: string) => routes.get(user)?.length ?? 0
  const questUsers = new Set(
    input.submissions
      .filter((row) => row.status === "approved" && !committee.has(row.user_id) && inDay(time(row.submitted_at)))
      .map((row) => row.user_id),
  )
  const claimUsers = new Set(
    input.claims.filter((row) => !committee.has(row.user_id) && inDay(time(row.claimed_at))).map((row) => row.user_id),
  )
  const boothVisitors = [...routes.values()].filter((stops) => stops.length > 0).length
  const depth: CountItemDto[] = [
    { label: "Hadir (check-in atau scan)", count: visitors.size },
    { label: "Check-in di gate", count: firstCheckIn.size },
    { label: "Scan minimal 1 booth", count: boothVisitors },
    { label: "Scan minimal 5 booth", count: [...routes.keys()].filter((u) => stopsOf(u) >= 5).length },
    { label: `Scan minimal ${input.boothTarget} booth`, count: [...routes.keys()].filter((u) => stopsOf(u) >= input.boothTarget).length },
    { label: "Quest disetujui (min. 1)", count: questUsers.size },
    { label: "Klaim hadiah", count: claimUsers.size },
  ]

  // ── timeline, 30-minute slots ──
  const slots = new Map<number, { check_ins: number; scans: number; active: Set<string> }>()
  const slot = (ms: number) => {
    const key = start + Math.floor((ms - start) / SLOT_MS) * SLOT_MS
    let value = slots.get(key)
    if (!value) slots.set(key, (value = { check_ins: 0, scans: 0, active: new Set() }))
    return value
  }
  for (const at of checkInTimes) slot(at).check_ins += 1
  for (const row of scans) {
    const s = slot(row.at)
    s.scans += 1
    s.active.add(row.user_id)
  }
  const timeline: DDayRecapDto["timeline"] = []
  if (slots.size > 0) {
    const keys = [...slots.keys()]
    for (let at = Math.min(...keys); at <= Math.max(...keys); at += SLOT_MS) {
      const s = slots.get(at)
      timeline.push({ slot: clock(at), check_ins: s?.check_ins ?? 0, scans: s?.scans ?? 0, active: s?.active.size ?? 0 })
    }
  }

  const checkedIn = [...firstCheckIn.keys()]
  const presenceVisitors = new Set(presenceRows.map((row) => row.user_id))
  const presenceMedian = median(allDwell)

  return {
    day: input.day,
    days: input.days,
    totals: {
      visitors: visitors.size,
      checked_in: checkedIn.length,
      represented: checkedIn.reduce((sum, user) => sum + (input.represented.get(user) ?? 0), 0),
      booth_visitors: boothVisitors,
      booth_visits: [...routes.values()].reduce((sum, stops) => sum + stops.length, 0),
      booth_scans: scans.length,
      points: scans.reduce((sum, row) => sum + (row.points_awarded ?? 0), 0),
      committee_excluded: committee.size,
    },
    timeline,
    depth,
    booths,
    areas,
    journey: {
      visitors: boothVisitors,
      multi_stop: multiStop,
      route: typicalRoute(sequences, 7),
      area_routes: topCounts(areaRoutes, 8, MIN_GROUP),
      transitions: topCounts(transitions, 12, MIN_GROUP),
      area_flows: topCounts(areaFlows, 10, MIN_GROUP),
      first_stops: topCounts(firsts, 8),
      last_stops: topCounts(lasts, 8),
      stops: STOP_BANDS.map((band) => ({ label: band, count: bands.get(band) ?? 0 })),
      medians: {
        checkin_to_first_scan_s: round(median(toFirst)),
        between_booths_s: round(median(between)),
        first_to_last_scan_s: round(median(span)),
      },
    },
    presence:
      presenceRows.length > 0
        ? {
            visitors: presenceVisitors.size,
            visits: allDwell.length,
            median_dwell_s: presenceMedian === null ? null : Math.round(presenceMedian),
          }
        : null,
  }
}

// ─── Insight Arcade ──────────────────────────────────────────────────────────

/** Points bands for the distribution chart. */
const POINT_EDGES = [1, 25, 50, 100, 150, 200, 300, 400]

export function pointBands(points: number[]): CountItemDto[] {
  return POINT_EDGES.map((low, i) => {
    const high = POINT_EDGES[i + 1]
    const label = high === undefined ? `${low}+ point` : `${low}–${high - 1} point`
    return { label, count: points.filter((p) => p >= low && (high === undefined || p < high)).length }
  })
}

const QUEST_SOURCES: Record<string, string> = {
  gate: "Quest: registrasi di gate",
  proof: "Quest: bukti foto / link / jawaban",
  feedback: "Quest: isi kesan pesan",
  referral: "Quest: ajak teman",
  manual: "Quest: diberikan panitia",
}

export interface ArcadeRecapInput {
  settings: { opensAt: string; freezesAt: string; resultsPublishedAt: string | null } | null
  board: Array<{ userId: string; points: number }>
  booths: BoothRow[]
  scans: ScanRow[]
  quests: QuestRow[]
  submissions: SubmissionRow[]
  collections: CollectionRow[]
  tiers: TierRow[]
  claims: ClaimRow[]
  committee: Set<string>
}

export function buildArcadeRecap(input: ArcadeRecapInput): ArcadeRecapDto {
  const { committee, settings } = input
  const opens = settings ? time(settings.opensAt) : -Infinity
  const freezes = settings ? time(settings.freezesAt) : Infinity
  const published = settings?.resultsPublishedAt ? time(settings.resultsPublishedAt) : Infinity
  const inWindow = (ms: number) => ms >= opens && ms <= freezes

  const points = input.board.map((entry) => entry.points)
  const ranked = new Set(input.board.map((entry) => entry.userId))
  const category = new Map(input.booths.map((booth) => [booth.id, booth.category]))

  // Where the ranked players' points came from (the board's own rules, migration 0036).
  const sources = new Map<string, number>()
  const visitsByUser = new Map<string, string[]>()
  for (const row of input.scans) {
    if (committee.has(row.user_id)) continue
    const at = scanTime(row)
    const counted = row.kind === "manual" ? at >= opens && at <= published : inWindow(at)
    if (!counted) continue
    if (row.kind === "visit" && row.booth_id) {
      const list = visitsByUser.get(row.user_id)
      const cat = category.get(row.booth_id) ?? ""
      if (list) list.push(cat)
      else visitsByUser.set(row.user_id, [cat])
    }
    if (!ranked.has(row.user_id)) continue
    const key = row.kind === "bonus" ? "booth_bonus" : row.kind === "manual" ? "manual" : "booth"
    bump(sources, key, row.points_awarded ?? 0)
  }
  for (const row of input.submissions) {
    if (row.status !== "approved" || !ranked.has(row.user_id) || !inWindow(time(row.submitted_at))) continue
    bump(sources, `quest_${row.source ?? "manual"}`, row.points_awarded ?? 0)
  }

  const completed = new Map<string, number>()
  for (const [user, cats] of visitsByUser) {
    for (const c of input.collections) {
      const done =
        c.rule === "count_in"
          ? cats.filter((cat) => c.categories.includes(cat)).length >= (c.min_total ?? 1)
          : c.categories.every((needed) => cats.filter((cat) => cat === needed).length >= (c.min_per_category ?? 1))
      if (!done) continue
      bump(completed, c.slug)
      if (ranked.has(user)) bump(sources, "collection", c.bonus)
    }
  }

  const SOURCE_LABELS: Record<string, string> = {
    booth: "Booth: contribution",
    booth_bonus: "Booth: bonus",
    collection: "Bonus koleksi",
    manual: "Koreksi panitia",
    ...Object.fromEntries(Object.entries(QUEST_SOURCES).map(([key, label]) => [`quest_${key}`, label])),
  }

  // Quests: everyone who took part, committee left out.
  const questStats = new Map<string, { participants: number; approved: number; pending: number; rejected: number }>()
  const questPlayers = new Set<string>()
  for (const row of input.submissions) {
    if (committee.has(row.user_id)) continue
    let s = questStats.get(row.quest_id)
    if (!s) questStats.set(row.quest_id, (s = { participants: 0, approved: 0, pending: 0, rejected: 0 }))
    s.participants += 1
    if (row.status === "approved") {
      s.approved += 1
      questPlayers.add(row.user_id)
    } else if (row.status === "pending") s.pending += 1
    else if (row.status === "rejected") s.rejected += 1
  }
  const quests: ArcadeQuestStatDto[] = input.quests
    .map((quest) => ({
      slug: quest.slug,
      title: quest.title,
      points: quest.points,
      verify: quest.verify ?? "proof",
      ...(questStats.get(quest.id) ?? { participants: 0, approved: 0, pending: 0, rejected: 0 }),
    }))
    .sort((a, b) => b.approved - a.approved || b.participants - a.participants || a.title.localeCompare(b.title))

  const claimsByTier = new Map<string, number>()
  for (const claim of input.claims) if (!committee.has(claim.user_id)) bump(claimsByTier, claim.tier_id)

  const round = (value: number | null) => (value === null ? null : Math.round(value))

  return {
    window: settings ? { opens_at: settings.opensAt, freezes_at: settings.freezesAt } : null,
    players: input.board.length,
    points_total: points.reduce((a, b) => a + b, 0),
    points_median: round(median(points)),
    points_p90: round(quantile(points, 0.9)),
    points_max: points.length > 0 ? Math.max(...points) : null,
    histogram: pointBands(points),
    sources: [...sources.entries()]
      .filter(([, value]) => value !== 0)
      .map(([key, value]) => ({ key, label: SOURCE_LABELS[key] ?? key, points: value }))
      .sort((a, b) => b.points - a.points),
    quest_players: questPlayers.size,
    quests,
    collections: input.collections.map((c) => ({ slug: c.slug, title: c.title, bonus: c.bonus, completed: completed.get(c.slug) ?? 0 })),
    prizes: input.tiers
      .filter((tier) => tier.is_active || claimsByTier.has(tier.id))
      .map((tier) => ({ tier: tier.tier_number, name: tier.reward_name, stock: tier.total_stock, claimed: claimsByTier.get(tier.id) ?? 0 }))
      .sort((a, b) => a.tier - b.tier),
  }
}
