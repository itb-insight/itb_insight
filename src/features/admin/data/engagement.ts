import "server-only"

import { unstable_cache } from "next/cache"

import { getArcadeBoard, getArcadeSettings } from "@/lib/arcade"
import { boothCategoryLabel } from "@/lib/booth-points"
import { VISIT_MIN_SECONDS } from "@/lib/presence-geo"

import { BOOTH_TARGET } from "./dday"
import {
  buildArcadeRecap,
  buildDDayRecap,
  eventDays,
  jakartaDayOf,
  jakartaDayStart,
  pickDay,
  DAY_MS,
  type BoothRow,
  type CheckInRow,
  type ClaimRow,
  type CollectionRow,
  type PresenceRow,
  type QuestRow,
  type ScanRow,
  type SubmissionRow,
  type TierRow,
} from "./engagementRecap"
import { selectAll, selectAllParallel } from "./query"
import type { ArcadeRecapDto, DDayRecapDto } from "./types"

/*
  /admin/engagement, the on-site half: one Jakarta day of gate check-ins, booth scans and opt-in
  presence (DDayRecapDto), and the Insight Arcade as a whole (ArcadeRecapDto). Supabase with the
  service role; the figures come from engagementRecap.ts.

  Reads every booth scan and check-in (paged), so the result is cached for 5 minutes per day: the
  event is over and the numbers barely move. A failed read throws inside the cache, so failures
  are not cached, and the page shows the section as unavailable.
*/

export const ENGAGEMENT_TTL = 300
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** "YYYY-MM-DD" from the URL, or null. Only the format is checked here; pickDay() checks it has data. */
export function parseDay(value: string | string[] | undefined | null): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  return raw && DAY.test(raw) && Number.isFinite(jakartaDayStart(raw)) ? raw : null
}

async function committeeIds(staff: Array<{ userId: string }>): Promise<Set<string>> {
  const [profiles, roles] = await Promise.all([
    selectAll<{ id: string }>((supabase) => supabase.from("profiles").select("id").not("role_a", "is", null).order("id")),
    selectAll<{ user_id: string }>((supabase) => supabase.from("admin_roles").select("user_id").order("user_id")),
  ])
  return new Set([...staff.map((s) => s.userId), ...profiles.map((p) => p.id), ...roles.map((r) => r.user_id)])
}

async function compute(requestedDay: string | null): Promise<{ dday: DDayRecapDto; arcade: ArcadeRecapDto }> {
  const [settings, board, booths, scans, checkIns, quests, submissions, collections, tiers, claims, represented] = await Promise.all([
    getArcadeSettings(),
    getArcadeBoard(),
    selectAll<BoothRow>((supabase) => supabase.from("booths").select("id, name, category, is_active").order("id")),
    selectAllParallel<ScanRow>((supabase) =>
      supabase
        .from("booth_scan_events")
        .select("user_id, booth_id, kind, points_awarded, captured_at, scanned_at", { count: "exact" })
        .order("id"),
    ),
    selectAllParallel<CheckInRow>((supabase) =>
      supabase.from("gate_check_ins").select("user_id, checked_in_at", { count: "exact" }).order("id"),
    ),
    selectAll<QuestRow>((supabase) =>
      supabase.from("sidequests").select("id, slug, title, points, verify").like("slug", "arcade-%").order("order_index").order("id"),
    ),
    selectAllParallel<SubmissionRow>((supabase) =>
      supabase
        .from("sidequest_submissions")
        .select("quest_id, user_id, status, points_awarded, submitted_at, source", { count: "exact" })
        .order("id"),
    ),
    selectAll<CollectionRow>((supabase) =>
      supabase
        .from("arcade_collections")
        .select("slug, title, rule, categories, min_total, min_per_category, bonus")
        .eq("is_active", true)
        .order("order_index"),
    ),
    selectAll<TierRow>((supabase) =>
      supabase.from("reward_tiers").select("id, tier_number, reward_name, total_stock, is_active").order("tier_number"),
    ),
    selectAll<ClaimRow>((supabase) => supabase.from("reward_claims").select("tier_id, user_id, claimed_at").order("id")),
    selectAll<{ id: string; represented_count: number }>((supabase) =>
      supabase.from("profiles").select("id, represented_count").gt("represented_count", 0).order("id"),
    ),
  ])
  const committee = await committeeIds(board.staff)

  const days = eventDays(scans, checkIns, committee)
  const arcadeDay = settings ? jakartaDayOf(new Date(settings.opensAt).getTime()) : null
  const day = pickDay(requestedDay, days, arcadeDay, jakartaDayOf(Date.now()))
  const start = jakartaDayStart(day)

  // Presence is read for the chosen day only (and is deleted 30 days after the event).
  const presence = await selectAllParallel<PresenceRow>((supabase) =>
    supabase
      .from("booth_presence")
      .select("user_id, booth_id, first_seen_at, last_seen_at", { count: "exact" })
      .gte("first_seen_at", new Date(start).toISOString())
      .lt("first_seen_at", new Date(start + DAY_MS).toISOString())
      .order("id"),
  )

  const dday = buildDDayRecap({
    day,
    days,
    booths,
    areaLabel: boothCategoryLabel,
    scans,
    checkIns,
    presence,
    submissions,
    claims,
    committee,
    represented: new Map(represented.map((row) => [row.id, row.represented_count])),
    boothTarget: BOOTH_TARGET,
    visitMinSeconds: VISIT_MIN_SECONDS,
  })
  const arcade = buildArcadeRecap({
    settings,
    board: board.entries.map((entry) => ({ userId: entry.userId, points: entry.points })),
    booths,
    scans,
    quests,
    submissions,
    collections,
    tiers,
    claims,
    committee,
  })
  return { dday, arcade }
}

const cachedRecap = unstable_cache(compute, ["admin-engagement-recap-v1"], {
  revalidate: ENGAGEMENT_TTL,
  tags: ["admin-engagement"],
})

/** The on-site recap for `day` (or the best day, see pickDay) and the arcade recap. null on failure. */
export async function getEngagementRecap(day: string | null): Promise<{ dday: DDayRecapDto | null; arcade: ArcadeRecapDto | null }> {
  try {
    return await cachedRecap(day)
  } catch (err) {
    console.error("[admin engagement] recap failed:", err instanceof Error ? err.message : err)
    return { dday: null, arcade: null }
  }
}
