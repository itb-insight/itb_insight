import "server-only"

import { getArcadeSettings } from "@/lib/arcade"
import { createServiceClient } from "@/lib/supabase/server"

import { jakartaDayOf } from "./engagementRecap"
import { selectAll, selectAllParallel } from "./query"
import {
  buildStaffLog,
  jakartaDayStart,
  type AssignmentRow,
  type AuditRow,
  type CheckInRow,
  type ClaimRow,
  type DutyRow,
  type Person,
  type ScanRow,
  type StaffLog,
} from "./staffLog"

const CHUNK = 150

/** D-Day: the staff log always covers this day. */
export const DDAY = "2026-11-28"

/** The D-Day date: the Insight Arcade's day from arcade_settings, else DDAY. */
export async function staffLogDay(): Promise<string> {
  const settings = await getArcadeSettings()
  return settings ? jakartaDayOf(new Date(settings.opensAt).getTime()) : DDAY
}

/** Profiles for `ids` (names and roles only), read in chunks so the URL stays short. */
async function profilesById(ids: string[]): Promise<Map<string, Person>> {
  const supabase = createServiceClient()
  const out = new Map<string, Person>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase.from("profiles").select("id, full_name, role_a, role_b").in("id", ids.slice(i, i + CHUNK))
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as Array<{ id: string; full_name: string | null; role_a: string | null; role_b: string | null }>) {
      out.set(row.id, { name: row.full_name?.trim() || "Tanpa nama", role_a: row.role_a, role_b: row.role_b })
    }
  }
  return out
}

async function accountsByEmail(emails: string[]): Promise<Map<string, string>> {
  const supabase = createServiceClient()
  const out = new Map<string, string>()
  for (let i = 0; i < emails.length; i += CHUNK) {
    const { data, error } = await supabase.from("profiles").select("id, email").in("email", emails.slice(i, i + CHUNK))
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as Array<{ id: string; email: string | null }>) {
      if (row.email) out.set(row.email.toLowerCase(), row.id)
    }
  }
  return out
}

/** Everything logged about staff work on one Jakarta day, with names. Throws when a read fails. */
export async function getStaffLog(day: string): Promise<StaffLog> {
  const from = new Date(jakartaDayStart(day)).toISOString()
  const to = new Date(jakartaDayStart(day) + 24 * 60 * 60 * 1000).toISOString()

  const [booths, tiers, checkIns, scans, claims, assignments, duties, audits] = await Promise.all([
    selectAll<{ id: string; name: string }>((s) => s.from("booths").select("id, name").order("id")),
    selectAll<{ id: string; reward_name: string }>((s) => s.from("reward_tiers").select("id, reward_name").order("id")),
    selectAllParallel<CheckInRow>((s) =>
      s
        .from("gate_check_ins")
        .select("id, user_id, checked_in_by, gate_name, check_in_type, checked_in_at", { count: "exact" })
        .gte("checked_in_at", from)
        .lt("checked_in_at", to)
        .order("id"),
    ),
    selectAllParallel<ScanRow>((s) =>
      s
        .from("booth_scan_events")
        .select("id, user_id, booth_id, kind, points_awarded, bonus_points, awarded_by, captured_at, scanned_at, flags", { count: "exact" })
        .gte("captured_at", from)
        .lt("captured_at", to)
        .order("id"),
    ),
    selectAll<ClaimRow>((s) =>
      s
        .from("reward_claims")
        .select("id, user_id, tier_id, claimed_by, claimed_at, points_at_claim")
        .gte("claimed_at", from)
        .lt("claimed_at", to)
        .order("id"),
    ),
    selectAll<AssignmentRow>((s) =>
      s.from("booth_staff_assignments").select("id, email, booth_id, assigned_by, assigned_at, revoked_by, revoked_at").order("id"),
    ),
    selectAll<DutyRow>((s) => s.from("arcade_duties").select("email, duty, assigned_at, revoked_at").order("id")),
    selectAllParallel<AuditRow>((s) =>
      s
        .from("audit_logs")
        .select("id, user_id, action, target_table, record_id, metadata, created_at", { count: "exact" })
        .gte("created_at", from)
        .lt("created_at", to)
        .order("id"),
    ),
  ])

  // Everyone named anywhere in the day's rows.
  const ids = new Set<string>()
  const add = (id: unknown) => {
    if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) ids.add(id)
  }
  for (const r of checkIns) [r.user_id, r.checked_in_by].forEach(add)
  for (const r of scans) [r.user_id, r.awarded_by].forEach(add)
  for (const r of claims) [r.user_id, r.claimed_by].forEach(add)
  for (const r of assignments) [r.assigned_by, r.revoked_by].forEach(add)
  for (const r of audits) {
    add(r.user_id)
    if (r.action === "PROFILE_ROLE_CHANGED") add(r.record_id)
    add(r.metadata?.visitorId)
    add(r.metadata?.userId)
  }
  const emails = [...new Set([...assignments, ...duties].map((r) => r.email.toLowerCase()))]
  const [people, accountByEmail] = await Promise.all([profilesById([...ids]), accountsByEmail(emails)])
  const missing = [...accountByEmail.values()].filter((id) => !people.has(id))
  for (const [id, p] of await profilesById(missing)) people.set(id, p)

  return buildStaffLog({
    day,
    people,
    accountByEmail,
    booths: new Map(booths.map((b) => [b.id, b.name])),
    tiers: new Map(tiers.map((t) => [t.id, t.reward_name])),
    checkIns,
    scans,
    claims,
    assignments,
    duties,
    audits,
  })
}
