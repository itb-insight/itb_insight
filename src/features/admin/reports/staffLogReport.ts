import { stamp, type StaffLog } from "@/features/admin/data/staffLog"

import type { Report } from "./types"

const DAY = new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" })
const time = (iso: string) => stamp(iso).slice(6, 11).replace(":", ".")

/** The analysis of a day's staff log: who worked where and when, roster, role switches, notable events. */
export function staffLogReport(log: StaffLog, now: Date = new Date()): Report {
  const staffEvents = log.events.filter((e) => e.actorId)
  const notable = log.events.filter((e) => e.notable)
  const points = log.events.reduce((sum, e) => sum + (e.kind === "Point booth" || e.kind === "Koreksi point" ? (e.points ?? 0) : 0), 0)

  return {
    slug: "dday",
    title: "Log aktivitas staff",
    subtitle: "Siapa bertugas di mana dan kapan, point booth, klaim hadiah, penugasan, ganti role, dan jejak audit",
    period: DAY.format(new Date(`${log.day}T00:00:00Z`)),
    source: "Supabase: gate_check_ins, booth_scan_events, reward_claims, booth_staff_assignments, arcade_duties, audit_logs",
    generatedAt: now.toISOString(),
    fileTag: log.day,
    footer: "RAHASIA · berisi nama staff dan visitor · hanya untuk admin ITB Insight",
    notes: [
      "Berisi data pribadi (nama staff dan visitor). Simpan dan bagikan hanya ke panitia yang perlu; unduhan ini tercatat di audit log.",
      "Email, nomor HP dan alamat IP tidak ditulis, walau ada di log aslinya.",
      "Lokasi staff disimpulkan dari tempat mereka melakukan scan; staff yang bertugas tanpa melakukan scan hanya muncul di roster penugasan.",
      "Award booth, check-in gate dan klaim hadiah dibaca dari tabelnya sendiri (lengkap, termasuk yang disinkron dari HP offline); baris audit yang sama tidak diulang.",
      "Semua waktu dalam WIB.",
    ],
    blocks: [
      {
        kind: "stats",
        items: [
          { label: "Staff aktif", value: String(log.staff.length), note: "melakukan minimal 1 aksi tercatat" },
          { label: "Aksi staff", value: String(staffEvents.length) },
          { label: "Point diberikan", value: String(points), note: "termasuk koreksi" },
          { label: "Perlu dicek", value: String(notable.length), note: "koreksi, sinkron telat, ganti role, …" },
          { label: "Ganti role", value: String(log.roleChanges.length) },
          { label: "Penugasan booth", value: String(log.roster.length), note: "berlaku di hari ini" },
        ],
      },
      {
        kind: "series",
        title: "Aktivitas staff per 30 menit",
        labels: log.timeline.map((t) => t.slot),
        series: [
          { name: "Staff aktif", values: log.timeline.map((t) => t.staff) },
          { name: "Aksi", values: log.timeline.map((t) => t.actions) },
        ],
      },
      { kind: "heading", title: "Per staff", subtitle: "Tempat bertugas (dari lokasi scan), jam pertama dan terakhir, dan jumlah aksi." },
      {
        kind: "table",
        title: "Staff",
        columns: [
          { label: "Nama", weight: 2.4 },
          { label: "Role", weight: 1.6 },
          { label: "Lokasi", weight: 3.4 },
          { label: "Mulai" },
          { label: "Selesai" },
          { label: "Check-in" },
          { label: "Award" },
          { label: "Point" },
          { label: "Hadiah" },
          { label: "Lain" },
        ],
        rows: log.staff.map((s) => [
          s.name,
          s.role,
          s.stations.map((st) => `${st.location} (${st.count})`).join(", ") || "—",
          time(s.first),
          time(s.last),
          s.checkIns,
          s.awards,
          s.points,
          s.prizes,
          s.other,
        ]),
        emptyText: "Tidak ada aksi staff di hari ini",
      },
      {
        kind: "table",
        title: "Per lokasi",
        subtitle: "Siapa yang melakukan scan di tiap gate, booth dan meja hadiah.",
        columns: [
          { label: "Lokasi", weight: 2.4 },
          { label: "Jenis", weight: 1.1 },
          { label: "Staff", weight: 4 },
          { label: "Mulai" },
          { label: "Selesai" },
          { label: "Aksi" },
          { label: "Point" },
        ],
        rows: log.stations.map((s) => [s.location, s.type, s.staff.join(", "), time(s.first), time(s.last), s.actions, s.points]),
        emptyText: "Tidak ada scan staff di hari ini",
      },
      { kind: "heading", title: "Penugasan dan role" },
      {
        kind: "table",
        title: "Roster booth",
        subtitle: "Penugasan booth yang berlaku di hari ini (booth_staff_assignments).",
        columns: [
          { label: "Booth", weight: 2.4 },
          { label: "Staff", weight: 2.4 },
          { label: "Ditugaskan", weight: 1.4 },
          { label: "Oleh", weight: 1.6 },
          { label: "Dicabut", weight: 1.4 },
          { label: "Oleh", weight: 1.6 },
        ],
        rows: log.roster.map((r) => [r.booth, r.staff, r.assignedAt, r.assignedBy, r.revokedAt, r.revokedBy]),
        emptyText: "Tidak ada penugasan booth",
      },
      {
        kind: "table",
        title: "Tugas Insight Arcade",
        columns: [{ label: "Staff", weight: 3 }, { label: "Tugas", weight: 2 }, { label: "Mulai", weight: 1.5 }, { label: "Dicabut", weight: 1.5 }],
        rows: log.duties.map((d) => [d.staff, d.duty, d.assignedAt, d.revokedAt]),
        emptyText: "Tidak ada reviewer atau petugas meja hadiah",
      },
      {
        kind: "table",
        title: "Ganti role",
        subtitle: "PROFILE_ROLE_CHANGED: role_a / role_b / role_c sebelum dan sesudah.",
        columns: [{ label: "Waktu", weight: 1.4 }, { label: "Profil", weight: 2.2 }, { label: "Dari", weight: 2.4 }, { label: "Ke", weight: 2.4 }, { label: "Oleh", weight: 2 }],
        rows: log.roleChanges.map((r) => [r.at, r.profile, r.from, r.to, r.by]),
        emptyText: "Tidak ada perubahan role di hari ini",
      },
      { kind: "heading", title: "Perlu dicek", subtitle: "Koreksi dan pengurangan point, award yang disinkron telat dari HP offline, perubahan penugasan dan role, bukti yang dibatalkan, stok hadiah, export data." },
      {
        kind: "table",
        title: "Kejadian",
        columns: [
          { label: "Jam", weight: 1.1 },
          { label: "Jenis", weight: 1.4 },
          { label: "Aksi", weight: 1.6 },
          { label: "Pelaku", weight: 1.8 },
          { label: "Lokasi", weight: 1.8 },
          { label: "Target", weight: 1.8 },
          { label: "Point", weight: 0.8 },
          { label: "Detail", weight: 3 },
        ],
        rows: notable.map((e) => [stamp(e.at).slice(6), e.kind, e.action, e.actor, e.location, e.subject, e.points, e.detail]),
        emptyText: "Tidak ada",
      },
      {
        kind: "bars",
        title: "Semua aksi tercatat",
        subtitle: "Log lengkap per baris ada di CSV log.",
        items: log.actionCounts.map((c) => ({ label: c.label, value: c.count })),
        emptyText: "Tidak ada log di hari ini",
      },
    ],
  }
}
