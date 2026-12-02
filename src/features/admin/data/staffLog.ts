/*
  Staff activity on one D-day: everything the system logged about committee work, with names.

  Sources (one Jakarta day):
    gate_check_ins           who checked whom in, at which gate (checked_in_by)
    booth_scan_events        who gave whom points, at which booth (awarded_by); manual corrections
    reward_claims            who handed which prize to whom (claimed_by)
    booth_staff_assignments  the booth roster: assigned / revoked, by whom (0029)
    arcade_duties            reviewers and prize desk (0032)
    audit_logs               the audit trail: role switches (PROFILE_ROLE_CHANGED, 0029 trigger),
                             proof reviews, prize stock, results, exports, …

  Pure functions: staffLogData.ts reads the rows; the export route renders the result.

  This is per-person data (names of staff and visitors), unlike the aggregate reports. Emails,
  phone numbers and IP addresses are never written out, even where a log row holds them.
*/

import { gateLabel } from "./dday"

const TIME_ZONE = "Asia/Jakarta"
const SLOT_MS = 30 * 60 * 1000
/** An award synced this long after it was captured came from a phone that was offline. */
export const LATE_SYNC_MS = 2 * 60 * 1000

export type Person = { name: string; role_a: string | null; role_b: string | null }

export type CheckInRow = {
  id: string
  user_id: string
  checked_in_by: string | null
  gate_name: string
  check_in_type: string
  checked_in_at: string
}
export type ScanRow = {
  id: string
  user_id: string
  booth_id: string | null
  kind: string | null
  points_awarded: number | null
  bonus_points: number | null
  awarded_by: string | null
  captured_at: string | null
  scanned_at: string
  flags: string[] | null
}
export type ClaimRow = { id: string; user_id: string; tier_id: string; claimed_by: string | null; claimed_at: string; points_at_claim: number | null }
export type AssignmentRow = {
  id: string
  email: string
  booth_id: string
  assigned_by: string | null
  assigned_at: string
  revoked_by: string | null
  revoked_at: string | null
}
export type DutyRow = { email: string; duty: string; assigned_at: string; revoked_at: string | null }
export type AuditRow = {
  id: string
  user_id: string | null
  action: string
  target_table: string | null
  record_id: string | null
  metadata: Record<string, unknown> | null
  created_at: string
}

export interface StaffLogInput {
  day: string
  people: Map<string, Person>
  /** Lower-cased email -> account id, for the rosters (which are keyed by email). */
  accountByEmail: Map<string, string>
  booths: Map<string, string>
  tiers: Map<string, string>
  checkIns: CheckInRow[]
  scans: ScanRow[]
  claims: ClaimRow[]
  assignments: AssignmentRow[]
  duties: DutyRow[]
  audits: AuditRow[]
}

export interface LogEvent {
  at: string
  kind: string
  action: string
  actorId: string | null
  actor: string
  actorRole: string
  location: string
  subjectId: string | null
  subject: string
  points: number | null
  detail: string
  source: string
  recordId: string
  /** Worth a second look: corrections, deductions, late syncs, voids, role switches, … */
  notable: boolean
}

export interface StaffSummary {
  id: string
  name: string
  role: string
  /** "Gate A (120), Robot (40)", busiest first. */
  stations: Array<{ location: string; count: number }>
  first: string
  last: string
  checkIns: number
  awards: number
  points: number
  prizes: number
  other: number
}

export interface StationSummary {
  location: string
  type: "Gate" | "Booth" | "Meja hadiah"
  staff: string[]
  first: string
  last: string
  actions: number
  points: number
}

export interface StaffLog {
  day: string
  events: LogEvent[]
  staff: StaffSummary[]
  stations: StationSummary[]
  roster: Array<{ booth: string; staff: string; assignedAt: string; assignedBy: string; revokedAt: string | null; revokedBy: string | null }>
  duties: Array<{ staff: string; duty: string; assignedAt: string; revokedAt: string | null }>
  roleChanges: Array<{ at: string; profile: string; from: string; to: string; by: string }>
  timeline: Array<{ slot: string; staff: number; actions: number }>
  actionCounts: Array<{ label: string; count: number }>
}

// ─── labels ──────────────────────────────────────────────────────────────────

const AUDIT_LABELS: Record<string, [kind: string, action: string]> = {
  PROFILE_ROLE_CHANGED: ["Ganti role", "Role profil diubah"],
  ARCADE_PROOF_VERIFIED: ["Review bukti", "Bukti quest diverifikasi"],
  ARCADE_PROOF_VOIDED: ["Review bukti", "Bukti quest dibatalkan"],
  SIDEQUEST_APPROVED: ["Review quest", "Quest disetujui"],
  SIDEQUEST_REJECTED: ["Review quest", "Quest ditolak"],
  ARCADE_PRIZE_STOCK: ["Stok hadiah", "Stok hadiah diubah"],
  ARCADE_RESULTS_PUBLISHED: ["Hasil Arcade", "Hasil diumumkan"],
  BOOTH_POINTS_DEDUCTED: ["Koreksi point", "Point dikurangi"],
}

/** Audit actions whose event already comes from its own table, complete with offline syncs. */
const FROM_TABLES = /^(BOOTH_POINTS_AWARDED|BOOTH_BONUS_AWARDED|GATE_CHECK_IN_.*|ARCADE_PRIZE_HANDED|REWARD_TIER_CLAIMED)$/

const NOTABLE_AUDIT = /^(PROFILE_ROLE_CHANGED|ARCADE_PROOF_VOIDED|ARCADE_PRIZE_STOCK|ARCADE_RESULTS_PUBLISHED|BOOTH_POINTS_DEDUCTED|DATA_EXPORT_.*|REPORT_EXPORT_.*|STAFF_LOG_EXPORT)$/

/** Never written out, even when a log row holds them. */
const PRIVATE_KEY = /email|phone|hp|ip_?address|token|qr/i

const CHECK_IN_TYPES: Record<string, string> = {
  staff_scan: "Scan staff",
  self_scan: "Check-in mandiri",
  manual_lookup: "Cari manual",
  booth_skipped_gate: "Lewat gate (di booth)",
}

const STAMP = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** "28/11 08:15:03", Jakarta time. */
export const stamp = (iso: string) => STAMP.format(new Date(iso)).replace(",", "")
const clock = (ms: number) => CLOCK.format(new Date(ms)).replace(":", ".")

export const jakartaDayStart = (day: string) => new Date(`${day}T00:00:00+07:00`).getTime()

function roleOf(person: Person | undefined): string {
  if (!person) return ""
  return [person.role_a, person.role_b].filter(Boolean).join(" / ")
}

/** Metadata as "key: value; …", without private keys or the ones shown in their own column. */
export function metadataText(metadata: Record<string, unknown> | null, skip: string[] = []): string {
  if (!metadata) return ""
  const parts: string[] = []
  for (const [key, value] of Object.entries(metadata)) {
    if (skip.includes(key) || PRIVATE_KEY.test(key) || value === null || value === undefined || value === "") continue
    const text = typeof value === "object" ? JSON.stringify(value) : String(value)
    parts.push(`${key}: ${text.length > 160 ? `${text.slice(0, 157)}…` : text}`)
  }
  return parts.join("; ")
}

const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : null)

// ─── build ───────────────────────────────────────────────────────────────────

export function buildStaffLog(input: StaffLogInput): StaffLog {
  const start = jakartaDayStart(input.day)
  const end = start + 24 * 60 * 60 * 1000
  const inDay = (iso: string | null) => {
    if (!iso) return false
    const t = new Date(iso).getTime()
    return t >= start && t < end
  }

  const person = (id: string | null) => (id ? input.people.get(id) : undefined)
  const nameOf = (id: string | null, fallback = "Tanpa nama") => (id ? (input.people.get(id)?.name || fallback) : "")
  const boothName = (id: string | null) => (id ? (input.booths.get(id) ?? "Booth lain") : "")
  const byEmail = (email: string) => {
    const id = input.accountByEmail.get(email.toLowerCase())
    // The roster is keyed by email: without an account, the email is the only name there is.
    return id ? nameOf(id) : `${email} (belum punya akun)`
  }
  const gateLocation = (gate: string) => (gate.startsWith("booth:") ? `${boothName(gate.slice(6))} (lewat gate)` : gateLabel(gate))

  const events: LogEvent[] = []
  const event = (e: Omit<LogEvent, "actor" | "actorRole" | "subject"> & { actor?: string; subject?: string }) =>
    events.push({
      ...e,
      actor: e.actor ?? (e.actorId ? nameOf(e.actorId) : "Sistem / SQL editor"),
      actorRole: roleOf(person(e.actorId)),
      subject: e.subject ?? nameOf(e.subjectId),
    })

  for (const row of input.checkIns) {
    if (!inDay(row.checked_in_at)) continue
    event({
      at: row.checked_in_at,
      kind: "Check-in gate",
      action: CHECK_IN_TYPES[row.check_in_type] ?? row.check_in_type,
      actorId: row.checked_in_by,
      actor: row.checked_in_by ? undefined : "Visitor sendiri",
      location: gateLocation(row.gate_name),
      subjectId: row.user_id,
      points: null,
      detail: "",
      source: "gate_check_ins",
      recordId: row.id,
      notable: false,
    })
  }

  for (const row of input.scans) {
    const at = row.captured_at ?? row.scanned_at
    if (!inDay(at)) continue
    const manual = row.kind === "manual" || row.booth_id === null
    const lateMs = row.captured_at ? new Date(row.scanned_at).getTime() - new Date(row.captured_at).getTime() : 0
    const points = row.points_awarded ?? 0
    const notes = [
      row.bonus_points ? `termasuk bonus ${row.bonus_points}` : "",
      lateMs >= LATE_SYNC_MS ? `disinkron ${Math.round(lateMs / 60000)} menit kemudian (offline)` : "",
      row.flags && row.flags.length > 0 ? `flag: ${row.flags.join(", ")}` : "",
    ].filter(Boolean)
    event({
      at,
      kind: manual ? "Koreksi point" : "Point booth",
      action: manual ? (points < 0 ? "Point dikurangi" : "Point ditambah manual") : row.kind === "bonus" ? "Bonus" : "Contribution",
      actorId: row.awarded_by,
      location: manual ? "Help desk" : boothName(row.booth_id),
      subjectId: row.user_id,
      points,
      detail: notes.join("; "),
      source: "booth_scan_events",
      recordId: row.id,
      notable: manual || points < 0 || lateMs >= LATE_SYNC_MS || (row.flags?.length ?? 0) > 0,
    })
  }

  for (const row of input.claims) {
    if (!inDay(row.claimed_at)) continue
    event({
      at: row.claimed_at,
      kind: "Klaim hadiah",
      action: input.tiers.get(row.tier_id) ?? "Hadiah",
      actorId: row.claimed_by,
      location: "Meja hadiah",
      subjectId: row.user_id,
      points: null,
      detail: row.points_at_claim === null ? "" : `point saat klaim: ${row.points_at_claim}`,
      source: "reward_claims",
      recordId: row.id,
      notable: false,
    })
  }

  for (const row of input.assignments) {
    if (inDay(row.assigned_at)) {
      event({
        at: row.assigned_at,
        kind: "Penugasan booth",
        action: "Ditugaskan",
        actorId: row.assigned_by,
        location: boothName(row.booth_id),
        subjectId: input.accountByEmail.get(row.email.toLowerCase()) ?? null,
        subject: byEmail(row.email),
        points: null,
        detail: "",
        source: "booth_staff_assignments",
        recordId: row.id,
        notable: true,
      })
    }
    if (row.revoked_at && inDay(row.revoked_at)) {
      event({
        at: row.revoked_at,
        kind: "Penugasan booth",
        action: "Dicabut",
        actorId: row.revoked_by,
        location: boothName(row.booth_id),
        subjectId: input.accountByEmail.get(row.email.toLowerCase()) ?? null,
        subject: byEmail(row.email),
        points: null,
        detail: "",
        source: "booth_staff_assignments",
        recordId: row.id,
        notable: true,
      })
    }
  }

  const roleChanges: StaffLog["roleChanges"] = []
  for (const row of input.audits) {
    if (!inDay(row.created_at) || FROM_TABLES.test(row.action)) continue
    const meta = row.metadata ?? {}
    const [kind, action] = AUDIT_LABELS[row.action] ?? [
      /^(DATA|REPORT)_EXPORT_|STAFF_LOG_EXPORT/.test(row.action) ? "Export data" : "Audit lain",
      row.action,
    ]
    let subjectId = str(meta.visitorId) ?? str(meta.userId)
    let detail = metadataText(meta, ["visitorId", "userId", "boothId", "boothName"])
    if (row.action === "PROFILE_ROLE_CHANGED") {
      subjectId = row.record_id
      const from = (meta.from ?? {}) as Record<string, unknown>
      const to = (meta.to ?? {}) as Record<string, unknown>
      const fmt = (r: Record<string, unknown>) => ["role_a", "role_b", "role_c"].map((k) => r[k] ?? "–").join(" / ")
      detail = `${fmt(from)} → ${fmt(to)}`
      roleChanges.push({ at: stamp(row.created_at), profile: nameOf(row.record_id), from: fmt(from), to: fmt(to), by: nameOf(row.user_id) || "Sistem / SQL editor" })
    }
    event({
      at: row.created_at,
      kind,
      action,
      actorId: row.user_id,
      location: str(meta.boothName) ?? (str(meta.boothId) ? boothName(str(meta.boothId)) : str(meta.gateName) ? gateLocation(String(meta.gateName)) : ""),
      subjectId,
      subject: subjectId ? undefined : "",
      points: typeof meta.pointsAwarded === "number" ? meta.pointsAwarded : null,
      detail,
      source: "audit_logs",
      recordId: row.id,
      notable: NOTABLE_AUDIT.test(row.action),
    })
  }

  events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime() || a.recordId.localeCompare(b.recordId))

  // ── per staff member and per station ──
  const staffAcc = new Map<string, StaffSummary & { stationMap: Map<string, number> }>()
  const stationAcc = new Map<string, StationSummary & { staffSet: Set<string> }>()
  for (const e of events) {
    if (!e.actorId) continue
    let s = staffAcc.get(e.actorId)
    if (!s) {
      staffAcc.set(
        e.actorId,
        (s = { id: e.actorId, name: e.actor, role: e.actorRole, stations: [], stationMap: new Map(), first: e.at, last: e.at, checkIns: 0, awards: 0, points: 0, prizes: 0, other: 0 }),
      )
    }
    s.last = e.at
    const stationType = e.kind === "Check-in gate" ? "Gate" : e.kind === "Point booth" ? "Booth" : e.kind === "Klaim hadiah" ? "Meja hadiah" : null
    if (stationType) s.stationMap.set(e.location, (s.stationMap.get(e.location) ?? 0) + 1)
    if (e.kind === "Check-in gate") s.checkIns += 1
    else if (e.kind === "Point booth" || e.kind === "Koreksi point") {
      s.awards += 1
      s.points += e.points ?? 0
    } else if (e.kind === "Klaim hadiah") s.prizes += 1
    else s.other += 1

    if (!stationType) continue
    const key = `${stationType}|${e.location}`
    let st = stationAcc.get(key)
    if (!st) stationAcc.set(key, (st = { location: e.location, type: stationType, staff: [], staffSet: new Set(), first: e.at, last: e.at, actions: 0, points: 0 }))
    st.staffSet.add(e.actor)
    st.last = e.at
    st.actions += 1
    st.points += e.points ?? 0
  }

  const staff = [...staffAcc.values()]
    .map(({ stationMap, ...s }) => ({
      ...s,
      stations: [...stationMap.entries()].map(([location, count]) => ({ location, count })).sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.checkIns + b.awards + b.prizes + b.other - (a.checkIns + a.awards + a.prizes + a.other) || a.name.localeCompare(b.name))
  const stations = [...stationAcc.values()]
    .map(({ staffSet, ...s }) => ({ ...s, staff: [...staffSet].sort() }))
    .sort((a, b) => a.type.localeCompare(b.type) || b.actions - a.actions)

  // ── roster as it stood on the day ──
  const roster = input.assignments
    .filter((a) => new Date(a.assigned_at).getTime() < end && (!a.revoked_at || new Date(a.revoked_at).getTime() >= start))
    .map((a) => ({
      booth: boothName(a.booth_id),
      staff: byEmail(a.email),
      assignedAt: stamp(a.assigned_at),
      assignedBy: a.assigned_by ? nameOf(a.assigned_by) : "SQL editor",
      revokedAt: a.revoked_at ? stamp(a.revoked_at) : null,
      revokedBy: a.revoked_at ? (a.revoked_by ? nameOf(a.revoked_by) : "SQL editor") : null,
    }))
    .sort((a, b) => a.booth.localeCompare(b.booth) || a.staff.localeCompare(b.staff))
  const duties = input.duties
    .filter((d) => new Date(d.assigned_at).getTime() < end && (!d.revoked_at || new Date(d.revoked_at).getTime() >= start))
    .map((d) => ({
      staff: byEmail(d.email),
      duty: d.duty === "prize_desk" ? "Meja hadiah" : d.duty === "reviewer" ? "Reviewer bukti" : d.duty,
      assignedAt: stamp(d.assigned_at),
      revokedAt: d.revoked_at ? stamp(d.revoked_at) : null,
    }))
    .sort((a, b) => a.duty.localeCompare(b.duty) || a.staff.localeCompare(b.staff))

  // ── activity per 30 minutes ──
  const slots = new Map<number, { staff: Set<string>; actions: number }>()
  for (const e of events) {
    if (!e.actorId) continue
    const key = start + Math.floor((new Date(e.at).getTime() - start) / SLOT_MS) * SLOT_MS
    let s = slots.get(key)
    if (!s) slots.set(key, (s = { staff: new Set(), actions: 0 }))
    s.staff.add(e.actorId)
    s.actions += 1
  }
  const timeline: StaffLog["timeline"] = []
  if (slots.size > 0) {
    const keys = [...slots.keys()]
    for (let t = Math.min(...keys); t <= Math.max(...keys); t += SLOT_MS) {
      timeline.push({ slot: clock(t), staff: slots.get(t)?.staff.size ?? 0, actions: slots.get(t)?.actions ?? 0 })
    }
  }

  const counts = new Map<string, number>()
  for (const e of events) counts.set(`${e.kind}: ${e.action}`, (counts.get(`${e.kind}: ${e.action}`) ?? 0) + 1)

  return {
    day: input.day,
    events,
    staff,
    stations,
    roster,
    duties,
    roleChanges,
    timeline,
    actionCounts: [...counts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
  }
}

// ─── output ──────────────────────────────────────────────────────────────────

export const EVENT_COLUMNS = [
  "Waktu (WIB)",
  "Jenis",
  "Aksi",
  "Staff / pelaku",
  "Role pelaku",
  "Lokasi / booth",
  "Visitor / target",
  "Point",
  "Detail",
  "Sumber",
  "ID pelaku",
  "ID target",
  "ID rekaman",
]

/** One CSV row per event, names next to ids. */
export function eventRows(log: StaffLog): Array<Array<string | number | null>> {
  return log.events.map((e) => [
    stamp(e.at),
    e.kind,
    e.action,
    e.actor,
    e.actorRole,
    e.location,
    e.subject,
    e.points,
    e.detail,
    e.source,
    e.actorId ?? "",
    e.subjectId ?? "",
    e.recordId,
  ])
}
