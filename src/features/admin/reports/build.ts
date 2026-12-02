import "server-only"

import {
  dataSource,
  defaultRange,
  getAllBoothInsights,
  getBoothInsights,
  getDDay,
  getDivisionActivity,
  getEngagement,
  getEngagementOverview,
  getFeedbackInsights,
  getFunnel,
  getKpis,
  getLive,
  getRegistrations,
  getSponsorStats,
  getSponsorWeb,
  getTraffic,
  getWebInsights,
  parseDay,
  sponsorOptions,
  SPONSOR_DAYS,
  TRAFFIC_SOURCES,
  WEB_JOURNEY_DAYS,
  WEB_SUMMARY_DAYS,
} from "@/features/admin/data/adapters"
import { BOOTH_TARGET, gateLabel } from "@/features/admin/data/dday"
import { boothCategoryLabel } from "@/lib/booth-points"
import { jakartaDayOf } from "@/features/admin/data/engagementRecap"
import { MIN_GROUP } from "@/features/admin/data/journey"
import { jakartaDay } from "@/features/admin/data/query"
import { DIVISIONS } from "@/lib/analytics/divisions"
import type {
  ArcadeRecapDto,
  CountItemDto,
  DateRange,
  DDayRecapDto,
  EngagementDto,
  FunnelDto,
  KpiDto,
  LiveDto,
  SponsorStatDto,
  TrafficDto,
  WebJourneyDto,
} from "@/features/admin/data/types"

import type { Report, ReportBar, ReportBlock, ReportSlug } from "./types"

/*
  One builder per admin analytics page. Each reads the same adapters as its page and keeps to
  aggregates: no names, emails, phone numbers, account ids, team names or free-text answers.
  Per-person data has its own audited export (GET /api/admin/export).
*/

const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 })
const DATE = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" })
const LONG_DATE = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long", year: "numeric" })
const DAY_UTC = new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" })
const HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

const num = (n: number) => NUMBER.format(n)
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
const dayLong = (day: string) => DAY_UTC.format(new Date(`${day}T00:00:00Z`))

function minutes(seconds: number | null): string {
  if (seconds === null) return "—"
  const s = Math.round(seconds)
  if (s < 60) return `${s} detik`
  if (s < 3600) return `${Math.round(s / 60)} menit`
  return `${Math.floor(s / 3600)} jam ${Math.round((s % 3600) / 60)} menit`
}

function rangeLabel(range: DateRange, days: number) {
  return `${days} hari terakhir (${DATE.format(new Date(range.from))} – ${DATE.format(new Date(new Date(range.to).getTime() - 1))})`
}

/** Bars from counts; with `base`, each shows "n (x%)". */
function countBars(items: CountItemDto[], base?: number): ReportBar[] {
  return items.map((item) => ({
    label: item.label,
    value: item.count,
    display: base !== undefined ? `${num(item.count)} (${share(item.count, base)}%)` : undefined,
  }))
}

const PRIVACY_NOTE = "Agregat saja: tanpa nama, email, nomor HP, ID akun, nama tim, atau jawaban teks bebas."
const unavailable = (title: string, reason = "sumber datanya gagal dibaca saat laporan dibuat") =>
  ({ kind: "unavailable", title, reason }) as const

const webSource = () => (dataSource() === "live" ? "PostHog" : "mock data (PostHog belum dikonfigurasi)")

// ─── shared blocks (dashboard, analytics) ────────────────────────────────────

function kpiBlocks(kpis: KpiDto[]): ReportBlock[] {
  return [{ kind: "stats", title: "Ringkasan", items: kpis.map((k) => ({ label: k.label, value: k.value, note: k.delta })) }]
}

function funnelBlocks(funnel: FunnelDto | null): ReportBlock[] {
  if (!funnel) return [unavailable("Registration funnel")]
  const entry = funnel.stages[0]?.count ?? 0
  return [
    {
      kind: "bars",
      title: "Registration funnel",
      subtitle: `Penurunan terbesar: ${funnel.biggest_dropoff_stage} (${funnel.biggest_dropoff_pct}%)`,
      items: funnel.stages.map((stage) => ({ label: stage.stage, value: stage.count, display: `${num(stage.count)} (${share(stage.count, entry)}%)` })),
    },
    {
      kind: "table",
      title: "Funnel per kompetisi",
      columns: [{ label: "Kompetisi", weight: 3 }, { label: "Mulai" }, { label: "Selesai" }, { label: "Selesai (%)" }],
      rows: funnel.competitions.map((c) => [c.competition_name, c.started, c.completed, c.completion_rate_pct]),
    },
  ]
}

function sponsorBlocks(sponsors: SponsorStatDto[] | null): ReportBlock[] {
  if (!sponsors) return [unavailable("Sponsor performance")]
  return [
    {
      kind: "table",
      title: "Sponsor performance",
      subtitle: "Impression dihitung per section media partner (dibagi semua logo di marquee); klik per logo.",
      columns: [{ label: "Sponsor", weight: 3 }, { label: "Tier" }, { label: "Impression" }, { label: "Klik" }, { label: "CTR (%)" }],
      rows: sponsors.map((s) => [s.name, s.tier, s.impressions, s.clicks, s.ctr_percent]),
    },
  ]
}

function scrollBlocks(engagement: EngagementDto | null): ReportBlock[] {
  if (!engagement) return [unavailable("Scroll dan 3D")]
  return [
    {
      kind: "stats",
      title: "Scroll dan 3D",
      items: [
        { label: "Rata-rata scroll", value: `${engagement.avg_scroll_depth_pct}%` },
        { label: "Drone siap (p50)", value: engagement.drone_ready_ms_p50 === null ? "—" : `${num(engagement.drone_ready_ms_p50)} ms` },
        { label: "Drone siap (p90)", value: engagement.drone_ready_ms_p90 === null ? "—" : `${num(engagement.drone_ready_ms_p90)} ms` },
      ],
    },
    {
      kind: "table",
      title: "Scroll per perangkat",
      subtitle: engagement.alert ?? undefined,
      columns: [{ label: "Perangkat", weight: 2 }, { label: "Rata-rata scroll (%)" }, { label: "Berhenti < 20%" }, { label: "Page view" }],
      rows: engagement.devices.map((d) => [d.device_class, d.avg_scroll_depth, d.early_bailouts, d.total_sessions]),
    },
  ]
}

function trafficBlocks(traffic: TrafficDto | null): ReportBlock[] {
  if (!traffic) return [unavailable("Traffic")]
  return [
    {
      kind: "series",
      title: "Page view per hari",
      labels: traffic.series.map((p) => p.day),
      series: [{ name: "Page view", values: traffic.series.map((p) => p.views) }],
    },
    { kind: "bars", title: "Halaman teratas", items: traffic.top_pages.map((p) => ({ label: p.page_path, value: p.views })) },
  ]
}

function liveBlocks(live: LiveDto): ReportBlock[] {
  const onsite = live.onsite
  if (!onsite) return [unavailable("Di lokasi hari ini")]
  return [
    {
      kind: "stats",
      title: `Di lokasi hari ini (${LONG_DATE.format(new Date(live.generated_at))})`,
      items: [
        { label: "Check-in hari ini", value: num(onsite.checked_in) },
        { label: "Pernah di area acara", value: num(onsite.unique_visitors), note: `termasuk ${num(onsite.represented_total)} orang yang diwakili` },
        { label: "Di area sekarang", value: num(onsite.in_area_now), note: "sampel dari visitor dengan lokasi aktif" },
        { label: "Median waktu di venue", value: minutes(onsite.venue.median_s), note: `${num(onsite.venue.measured)} visitor terukur` },
      ],
    },
    {
      kind: "table",
      title: "Booth hari ini",
      columns: [{ label: "Booth", weight: 3 }, { label: "Scan" }, { label: "Kunjungan ≥ 5 mnt" }, { label: "Visitor" }, { label: "Median lama (dtk)" }],
      rows: onsite.booths.map((b) => [b.name, b.scans, b.visits, b.visitors, b.median_dwell_s]),
      emptyText: "Belum ada scan booth hari ini",
    },
  ]
}

// ─── per report ──────────────────────────────────────────────────────────────

async function overviewReport(now: Date): Promise<Report> {
  const range = defaultRange(now)
  const [live, kpis, activity, funnel, sponsors, engagement, traffic] = await Promise.all([
    getLive(now),
    getKpis(range),
    getDivisionActivity(range),
    getFunnel(range),
    getSponsorStats(range),
    getEngagement(range),
    getTraffic(range),
  ])
  const total = activity?.reduce((sum, row) => sum + row.events, 0) ?? 0
  return {
    slug: "overview",
    title: "Dashboard",
    subtitle: "Ringkasan lintas divisi: website, pendaftaran, sponsor, dan kondisi di lokasi",
    period: rangeLabel(range, 7),
    source: `${webSource()} + Supabase`,
    generatedAt: now.toISOString(),
    notes: [
      PRIVACY_NOTE,
      "Angka website menghitung browser anonim, bukan orang. Event yang disampling sudah dikalikan kembali (estimasi).",
    ],
    blocks: [
      ...kpiBlocks(kpis),
      ...liveBlocks(live),
      activity
        ? {
            kind: "bars",
            title: "Aktivitas per divisi",
            subtitle: `${num(total)} event`,
            items: activity.map((row) => ({ label: `${DIVISIONS[row.division]} (${row.division})`, value: row.events, display: `${num(row.events)} (${row.share_pct}%)` })),
          }
        : unavailable("Aktivitas per divisi"),
      ...funnelBlocks(funnel),
      ...sponsorBlocks(sponsors),
      ...scrollBlocks(engagement),
      ...trafficBlocks(traffic),
    ],
  }
}

async function analyticsReport(now: Date): Promise<Report> {
  const range = defaultRange(now)
  const [live, funnel, sponsors, engagement, traffic] = await Promise.all([
    getLive(now),
    getFunnel(range),
    getSponsorStats(range),
    getEngagement(range),
    getTraffic(range),
  ])
  return {
    slug: "analytics",
    title: "Analytics",
    subtitle: "Sponsor, funnel, dan engagement per divisi",
    period: rangeLabel(range, 7),
    source: `${webSource()} + Supabase`,
    generatedAt: now.toISOString(),
    notes: [PRIVACY_NOTE, "Booth hari ini: lama di booth berasal dari visitor yang menyalakan lokasi (sampel)."],
    blocks: [...liveBlocks(live), ...sponsorBlocks(sponsors), ...funnelBlocks(funnel), ...scrollBlocks(engagement), ...trafficBlocks(traffic)],
  }
}

function ddayRecapBlocks(data: DDayRecapDto | null): ReportBlock[] {
  if (!data) return [{ kind: "heading", title: "D-Day" }, unavailable("Engagement di lokasi")]
  const { totals, journey } = data
  const blocks: ReportBlock[] = [
    {
      kind: "heading",
      title: `D-Day · ${dayLong(data.day)}`,
      subtitle: `Gate, booth, dan rute visitor. ${num(totals.committee_excluded)} akun panitia tidak dihitung.`,
    },
    {
      kind: "stats",
      items: [
        { label: "Visitor hadir", value: num(totals.visitors), note: "check-in atau scan booth" },
        { label: "Check-in di gate", value: num(totals.checked_in), note: `+${num(totals.represented)} orang diwakili` },
        { label: "Main di booth", value: num(totals.booth_visitors), note: `${share(totals.booth_visitors, totals.visitors)}% dari visitor hadir` },
        {
          label: "Kunjungan booth",
          value: num(totals.booth_visits),
          note: totals.booth_visitors > 0 ? `rata-rata ${num(totals.booth_visits / totals.booth_visitors)} booth per visitor` : undefined,
        },
        { label: "Scan booth", value: num(totals.booth_scans), note: "termasuk bonus" },
        { label: "Point dari booth", value: num(totals.points) },
      ],
    },
    {
      kind: "series",
      title: "Ritme acara",
      subtitle: "Per 30 menit, waktu Jakarta",
      labels: data.timeline.map((t) => t.slot),
      series: [
        { name: "Check-in", values: data.timeline.map((t) => t.check_ins) },
        { name: "Scan booth", values: data.timeline.map((t) => t.scans) },
        { name: "Visitor aktif", values: data.timeline.map((t) => t.active) },
      ],
    },
    { kind: "bars", title: "Kedalaman engagement", subtitle: "Dari visitor yang hadir hari itu", items: countBars(data.depth, data.depth[0]?.count ?? 0) },
    {
      kind: "stats",
      title: "Waktu",
      items: [
        { label: "Gate ke booth pertama", value: minutes(journey.medians.checkin_to_first_scan_s), note: "median" },
        { label: "Jeda antar booth", value: minutes(journey.medians.between_booths_s), note: "median" },
        { label: "Booth pertama ke terakhir", value: minutes(journey.medians.first_to_last_scan_s), note: "median, visitor dengan 2+ booth" },
      ],
    },
    {
      kind: "table",
      title: "Rute umum",
      subtitle: "Langkah demi langkah: area yang paling sering dituju berikutnya oleh visitor yang mengambil langkah sebelumnya.",
      columns: [{ label: "Langkah" }, { label: "Area", weight: 3 }, { label: "Visitor" }, { label: "Dari langkah sebelumnya (%)", weight: 2 }],
      rows: journey.route.map((step) => [step.step, step.label, step.count, step.share]),
      emptyText: `Belum ada rute yang diambil minimal ${MIN_GROUP} visitor`,
    },
    { kind: "bars", title: "Rute area terpopuler", items: countBars(journey.area_routes, journey.visitors), emptyText: "Belum ada" },
    { kind: "bars", title: "Perpindahan booth", items: countBars(journey.transitions), emptyText: "Belum ada" },
    { kind: "bars", title: "Perpindahan antar area", items: countBars(journey.area_flows), emptyText: "Belum ada" },
    { kind: "bars", title: "Booth pertama", items: countBars(journey.first_stops, journey.visitors), emptyText: "Belum ada" },
    { kind: "bars", title: "Booth terakhir", items: countBars(journey.last_stops, journey.visitors), emptyText: "Belum ada" },
    { kind: "bars", title: "Jumlah booth per visitor", subtitle: `Target ${BOOTH_TARGET} booth`, items: countBars(journey.stops, journey.visitors) },
    {
      kind: "table",
      title: "Area",
      columns: [{ label: "Area", weight: 3 }, { label: "Booth" }, { label: "Visitor" }, { label: "Kunjungan" }],
      rows: data.areas.map((a) => [a.label, a.booths, a.visitors, a.visits]),
    },
    {
      kind: "table",
      title: "Booth",
      subtitle: "Kunjungan lokasi = visitor yang menyalakan lokasi dan berada di booth minimal 5 menit (sampel).",
      columns: [
        { label: "Booth", weight: 3.2 },
        { label: "Area", weight: 1.8 },
        { label: "Visitor" },
        { label: "Scan" },
        { label: "Point" },
        { label: "Bonus" },
        { label: "Pertama" },
        { label: "Terakhir" },
        { label: "Lokasi" },
        { label: "Median (dtk)", weight: 1.2 },
      ],
      rows: data.booths.map((b) => [
        b.name,
        b.area,
        b.visitors,
        b.scans,
        b.points,
        b.bonus_visitors,
        b.first_stop,
        b.last_stop,
        b.presence_visits,
        b.median_dwell_s,
      ]),
    },
  ]
  blocks.push(
    data.presence
      ? {
          kind: "stats",
          title: "Lokasi (opt-in, sampel)",
          items: [
            { label: "Visitor dengan lokasi aktif", value: num(data.presence.visitors) },
            { label: "Kunjungan booth ≥ 5 menit", value: num(data.presence.visits) },
            { label: "Median lama di booth", value: minutes(data.presence.median_dwell_s) },
          ],
        }
      : unavailable("Lokasi (opt-in)", "tidak ada visitor dengan lokasi aktif di hari ini, atau datanya sudah dihapus 30 hari setelah acara"),
  )
  return blocks
}

function arcadeBlocks(data: ArcadeRecapDto | null): ReportBlock[] {
  if (!data) return [{ kind: "heading", title: "Insight Arcade" }, unavailable("Point dan quest")]
  const window = data.window
    ? `Jendela permainan ${LONG_DATE.format(new Date(data.window.opens_at))}, ${HOUR.format(new Date(data.window.opens_at)).replace(":", ".")}–${HOUR.format(new Date(data.window.freezes_at)).replace(":", ".")} WIB.`
    : undefined
  const sourceTotal = data.sources.reduce((sum, s) => sum + Math.max(0, s.points), 0)
  return [
    { kind: "heading", title: "Insight Arcade", subtitle: `Point sebagai ukuran engagement, sesuai papan peringkat. ${window ?? ""}`.trim() },
    {
      kind: "stats",
      items: [
        { label: "Pemain", value: num(data.players), note: "punya point; akun panitia tidak dihitung" },
        { label: "Total point", value: num(data.points_total) },
        { label: "Median point", value: data.points_median === null ? "—" : num(data.points_median) },
        { label: "Point p90", value: data.points_p90 === null ? "—" : num(data.points_p90) },
        { label: "Point tertinggi", value: data.points_max === null ? "—" : num(data.points_max) },
        { label: "Pemain dengan quest", value: num(data.quest_players), note: "minimal 1 quest disetujui" },
      ],
    },
    { kind: "bars", title: "Sebaran point", items: countBars(data.histogram, data.players) },
    {
      kind: "bars",
      title: "Asal point",
      items: data.sources.map((s) => ({ label: s.label, value: s.points, display: `${num(s.points)} (${share(Math.max(0, s.points), sourceTotal)}%)` })),
      emptyText: "Belum ada point",
    },
    {
      kind: "table",
      title: "Quest",
      columns: [
        { label: "Quest", weight: 4 },
        { label: "Point" },
        { label: "Verifikasi", weight: 1.4 },
        { label: "Ikut" },
        { label: "Disetujui" },
        { label: "Menunggu" },
        { label: "Ditolak" },
        { label: "Disetujui (%)", weight: 1.2 },
      ],
      rows: data.quests.map((q) => [q.title, q.points, q.verify, q.participants, q.approved, q.pending, q.rejected, share(q.approved, q.participants)]),
    },
    {
      kind: "table",
      title: "Koleksi",
      columns: [{ label: "Koleksi", weight: 3 }, { label: "Bonus" }, { label: "Selesai" }],
      rows: data.collections.map((c) => [c.title, c.bonus, c.completed]),
    },
    {
      kind: "table",
      title: "Hadiah",
      columns: [{ label: "Hadiah", weight: 3 }, { label: "Stok" }, { label: "Diklaim" }],
      rows: data.prizes.map((p) => [p.name, p.stock, p.claimed]),
    },
  ]
}

function webJourneyBlocks(data: WebJourneyDto | null, scroll: EngagementDto | null): ReportBlock[] {
  const heading: ReportBlock = {
    kind: "heading",
    title: `Website · ${WEB_JOURNEY_DAYS} hari terakhir`,
    subtitle: `Sumber: ${webSource()}. Browser anonim, tanpa akun; path dengan ID atau token disamarkan.`,
  }
  if (!data) return [heading, unavailable("Perilaku di website")]
  return [
    heading,
    {
      kind: "stats",
      items: [
        { label: "Sesi", value: num(data.sessions) },
        { label: "Halaman per sesi", value: num(data.pages_per_session), note: "rata-rata" },
        { label: "Lama sesi", value: minutes(data.median_session_s), note: "median" },
        { label: "Sesi engaged", value: `${share(data.engaged_sessions, data.sessions)}%`, note: "minimal 2 halaman atau 1 menit" },
      ],
    },
    { kind: "bars", title: "Kedalaman sesi", items: countBars(data.depth, data.sessions) },
    { kind: "bars", title: "Halaman masuk", items: countBars(data.entries, data.sessions) },
    { kind: "bars", title: "Halaman keluar", items: countBars(data.exits, data.sessions) },
    data.paths
      ? {
          kind: "bars",
          title: "Jalur halaman terpopuler",
          subtitle: data.coverage_pct === null ? undefined : `Mencakup ${data.coverage_pct}% sesi`,
          items: countBars(data.paths, data.sessions),
          emptyText: "Belum ada",
        }
      : unavailable("Jalur halaman"),
    data.transitions ? { kind: "bars", title: "Perpindahan halaman", items: countBars(data.transitions), emptyText: "Belum ada" } : unavailable("Perpindahan halaman"),
    ...scrollBlocks(scroll),
  ]
}

async function engagementReport(params: URLSearchParams, now: Date): Promise<Report> {
  const data = await getEngagementOverview(parseDay(params.get("day")), now)
  const day = data.dday?.day
  return {
    slug: "engagement",
    title: "Engagement",
    subtitle: "Perilaku visitor di D-Day dan di website: kehadiran, rute, point, quest, dan jalur halaman",
    period: `${day ? `D-Day ${dayLong(day)}` : "D-Day"}; website ${WEB_JOURNEY_DAYS} hari terakhir`,
    source: `Supabase + ${webSource()}`,
    generatedAt: now.toISOString(),
    fileTag: day,
    notes: [
      PRIVACY_NOTE,
      "Akun panitia tidak dihitung di semua angka.",
      `Rute dan perpindahan yang diambil kurang dari ${MIN_GROUP} visitor (atau sesi) tidak ditampilkan, supaya tidak ada orang yang bisa dikenali dari rutenya.`,
      "Rute disimpulkan dari urutan scan pertama di tiap booth; booth yang dikunjungi tanpa scan tidak tercatat.",
      "Data lokasi (opt-in) hanya sampel dan dihapus 30 hari setelah acara; laporan ini menyimpan agregatnya.",
    ],
    blocks: [...ddayRecapBlocks(data.dday), ...arcadeBlocks(data.arcade), ...webJourneyBlocks(data.web, data.scroll)],
  }
}

async function ddayReport(now: Date): Promise<Report> {
  const dto = await getDDay(now)
  const data = dto.data
  const base: Omit<Report, "blocks"> = {
    slug: "dday",
    title: "D-Day",
    subtitle: "Kehadiran acara, booth, dan point hari ini",
    period: `Hari ini, ${LONG_DATE.format(new Date(dto.generated_at))} (snapshot)`,
    source: "Supabase",
    generatedAt: now.toISOString(),
    notes: [
      PRIVACY_NOTE,
      "Kinerja staff dijumlahkan per lokasi, tanpa nama staff.",
      ...(dto.after_close ? ["Sudah lewat jam tutup: 'di area sekarang' masih menghitung visitor yang pulang tanpa ponselnya melapor."] : []),
    ],
  }
  if (!data) return { ...base, blocks: [unavailable("D-Day")] }

  // Check-ins per gate per hour, from the 5-minute slots.
  const gates = [...new Set(data.gates.map((g) => gateLabel(g.gate)))].sort()
  const hours = [...new Set(data.gates.map((g) => HOUR.format(new Date(g.slot)).slice(0, 2)))].sort()
  const perGate = new Map<string, number>()
  for (const g of data.gates) {
    const key = `${gateLabel(g.gate)}|${HOUR.format(new Date(g.slot)).slice(0, 2)}`
    perGate.set(key, (perGate.get(key) ?? 0) + g.count)
  }

  const boothName = new Map(data.booths.map((b) => [b.id, b.name]))
  const locations = new Map<string, { kind: string; staff: Set<string>; scans: number; points: number }>()
  for (const row of data.staff) {
    const label = row.kind === "gate" ? gateLabel(row.location) : (boothName.get(row.location) ?? "Booth lain")
    const key = `${row.kind}|${label}`
    let loc = locations.get(key)
    if (!loc) locations.set(key, (loc = { kind: row.kind === "gate" ? "Gate" : "Booth", staff: new Set(), scans: 0, points: 0 }))
    loc.staff.add(row.user_id)
    loc.scans += row.scans
    loc.points += row.points
  }

  const { live, summary, funnel, medians } = data
  return {
    ...base,
    blocks: [
      {
        kind: "stats",
        title: "Di area",
        items: [
          { label: "Di area sekarang", value: num(live.in_area_now), note: `${num(live.accounts)} akun + ${num(live.represented)} orang diwakili` },
          { label: "Sudah keluar", value: num(live.left), note: "ponsel melapor keluar area" },
          { label: "Lewat batas waktu", value: num(live.timed_out), note: "tidak ada sinyal 5 jam terakhir" },
          { label: "Lokasi aktif", value: num(live.tracked_now), note: "ping 5 menit terakhir" },
        ],
      },
      {
        kind: "stats",
        title: "Hari ini",
        items: [
          { label: "Check-in", value: num(summary.check_ins), note: `termasuk ${num(summary.skipped_gate)} skipped gate` },
          { label: "Scan booth", value: num(summary.booth_scans) },
          { label: "Point diberikan", value: num(summary.points_given), note: `${num(summary.booths_active)} booth aktif` },
          { label: "Rata-rata booth/visitor", value: num(funnel.visitors > 0 ? summary.booth_visits / funnel.visitors : 0), note: `target ${BOOTH_TARGET}` },
        ],
      },
      {
        kind: "bars",
        title: "Aktivitas visitor",
        items: [
          { label: "Hadir (check-in / scan)", value: funnel.visitors },
          { label: "Scan minimal 1 booth", value: funnel.scanned_1 },
          { label: "Scan minimal 5 booth", value: funnel.scanned_5 },
          { label: `Scan minimal ${BOOTH_TARGET} booth`, value: funnel.reached_target },
          { label: "Klaim hadiah", value: funnel.claimed },
        ].map((item) => ({ ...item, display: `${num(item.value)} (${share(item.value, funnel.visitors)}%)` })),
      },
      {
        kind: "stats",
        title: "Waktu",
        items: [
          { label: "Check-in ke booth pertama", value: minutes(medians.checkin_to_first_scan_s), note: "median" },
          { label: "Jeda antar scan", value: minutes(medians.between_scans_s), note: "median" },
        ],
      },
      {
        kind: "series",
        title: "Check-in per gate per jam",
        subtitle: "12 jam terakhir",
        labels: hours.map((h) => `${h}.00`),
        series: gates.map((gate) => ({ name: gate, values: hours.map((h) => perGate.get(`${gate}|${h}`) ?? 0) })),
      },
      {
        kind: "table",
        title: "Booth",
        columns: [{ label: "Booth", weight: 3 }, { label: "Scan" }, { label: "Point" }, { label: "Scan 1 jam" }],
        rows: data.booths.map((b) => [b.name, b.scans, b.points, b.windows["1h"]]),
      },
      {
        kind: "table",
        title: "Scan per lokasi",
        columns: [{ label: "Lokasi", weight: 3 }, { label: "Jenis" }, { label: "Staff aktif" }, { label: "Scan" }, { label: "Point" }],
        rows: [...locations.entries()]
          .map(([key, loc]) => [key.split("|")[1], loc.kind, loc.staff.size, loc.scans, loc.points] as Array<string | number>)
          .sort((a, b) => Number(b[3]) - Number(a[3])),
        emptyText: "Belum ada scan oleh staff hari ini",
      },
    ],
  }
}

async function webReport(now: Date): Promise<Report> {
  const web = await getWebInsights(now)
  const { summary, daily, sources, funnel } = web
  const label = (key: string) => TRAFFIC_SOURCES.find((s) => s.key === key)?.label ?? key
  const sourceTotal = sources?.reduce((sum, row) => sum + row.sessions, 0) ?? 0
  const entry = funnel?.[0]?.count ?? 0
  return {
    slug: "web",
    title: "Web",
    subtitle: "Traffic website",
    period: `${WEB_SUMMARY_DAYS} hari terakhir (grafik kunjungan s.d. 120 hari)`,
    source: webSource(),
    generatedAt: now.toISOString(),
    notes: [PRIVACY_NOTE, "Visitor = browser unik (anonim). Asal traffic dari utm_source, lalu domain perujuk; share WhatsApp tanpa tag masuk ke Direct."],
    blocks: [
      summary
        ? {
            kind: "stats",
            items: [
              { label: "Total kunjungan", value: num(summary.pageviews), note: "page view" },
              { label: "Visitor", value: num(summary.visitors), note: "browser unik" },
              { label: "Rata-rata sesi", value: minutes(summary.avg_session_s), note: "target 3 menit" },
              { label: "Bounce rate", value: `${summary.bounce_pct}%`, note: "sesi 1 halaman; target < 40%" },
            ],
          }
        : unavailable("Ringkasan"),
      daily
        ? {
            kind: "series",
            title: "Kunjungan per hari",
            labels: daily.map((d) => d.day.slice(5).replace("-", "/")),
            series: [
              { name: "Page view", values: daily.map((d) => d.pageviews) },
              { name: "Visitor", values: daily.map((d) => d.visitors) },
            ],
          }
        : unavailable("Kunjungan per hari"),
      sources
        ? {
            kind: "bars",
            title: "Asal traffic",
            subtitle: "Sesi per sumber",
            items: sources.map((row) => ({ label: label(row.source), value: row.sessions, display: `${num(row.sessions)} (${share(row.sessions, sourceTotal)}%)` })),
          }
        : unavailable("Asal traffic"),
      funnel
        ? {
            kind: "bars",
            title: "Di mana visitor berhenti",
            subtitle: "Visitor unik per langkah; Bayar = pembayaran Midtrans lunas",
            items: funnel.map((row) => ({ label: row.step, value: row.count, display: `${num(row.count)} (${share(row.count, entry)}%)` })),
          }
        : unavailable("Funnel"),
    ],
  }
}

const STATUS_LABEL = { registered: "Terdaftar (lunas)", awaiting_payment: "Menunggu bayar", withdrawn: "Mundur", expired: "Kadaluwarsa" } as const

async function registrationsReport(now: Date): Promise<Report> {
  const data = await getRegistrations()
  const base: Omit<Report, "blocks"> = {
    slug: "registrations",
    title: "User",
    subtitle: "Pendaftaran kompetisi dan status pembayaran",
    period: `Semua pendaftaran s.d. ${DATE.format(now)}`,
    source: "Supabase",
    generatedAt: now.toISOString(),
    notes: [PRIVACY_NOTE, "Daftar tim dan anggota ada di export data mentah (CSV, diaudit), bukan di laporan ini."],
  }
  if (!data) return { ...base, blocks: [unavailable("Pendaftaran")] }

  const statuses = Object.keys(STATUS_LABEL) as Array<keyof typeof STATUS_LABEL>
  const perCompetition = new Map<string, Record<keyof typeof STATUS_LABEL, number>>()
  const perDay = new Map<string, number>()
  for (const row of data.rows) {
    let counts = perCompetition.get(row.competition_label)
    if (!counts) perCompetition.set(row.competition_label, (counts = { registered: 0, awaiting_payment: 0, withdrawn: 0, expired: 0 }))
    counts[row.status] += 1
    const day = jakartaDay(new Date(row.registered_at))
    perDay.set(day, (perDay.get(day) ?? 0) + 1)
  }
  const days = [...perDay.keys()].sort()

  return {
    ...base,
    blocks: [
      {
        kind: "stats",
        items: [
          { label: "Terdaftar (lunas)", value: num(data.counts.registered), note: `dari ${data.competitions.length} mata lomba` },
          { label: "Menunggu pembayaran", value: num(data.counts.awaiting_payment) },
          { label: "Mengundurkan diri", value: num(data.counts.withdrawn) },
          { label: "Kadaluwarsa / gagal bayar", value: num(data.counts.expired) },
        ],
      },
      {
        kind: "table",
        title: "Per kompetisi",
        columns: [{ label: "Kompetisi", weight: 3 }, ...statuses.map((s) => ({ label: STATUS_LABEL[s] })), { label: "Total" }],
        rows: [...perCompetition.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, counts]) => [label, ...statuses.map((s) => counts[s]), statuses.reduce((sum, s) => sum + counts[s], 0)]),
      },
      {
        kind: "series",
        title: "Pendaftaran per hari",
        labels: days.map((d) => d.slice(5).replace("-", "/")),
        series: [{ name: "Pendaftaran", values: days.map((d) => perDay.get(d) ?? 0) }],
      },
    ],
  }
}

async function feedbackReport(now: Date): Promise<Report> {
  const data = await getFeedbackInsights()
  const base: Omit<Report, "blocks"> = {
    slug: "feedback",
    title: "Feedback",
    subtitle: "Kepuasan pengunjung terhadap booth, lomba, dan acara",
    period: `Semua form feedback s.d. ${DATE.format(now)}`,
    source: "Supabase",
    generatedAt: now.toISOString(),
    notes: [PRIVACY_NOTE, "Komentar dan nama responden ada di export data mentah per form (CSV, diaudit), bukan di laporan ini."],
  }
  if (!data) return { ...base, blocks: [unavailable("Feedback")] }
  const responseRate = data.checked_in > 0 ? share(data.responded_attendees, data.checked_in) : null
  const perDay = new Map<string, number>()
  for (const row of data.rows) {
    const day = jakartaDay(new Date(row.created_at))
    perDay.set(day, (perDay.get(day) ?? 0) + 1)
  }
  const days = [...perDay.keys()].sort()
  return {
    ...base,
    blocks: [
      {
        kind: "stats",
        items: [
          { label: "Rating keseluruhan", value: data.average === null ? "—" : `${num(data.average)}/5`, note: "semua form" },
          { label: "Jumlah feedback", value: num(data.total), note: `booth ${num(data.by_category.booth)}, event ${num(data.by_category.event)}, lomba ${num(data.by_category.competition)}` },
          {
            label: "Response rate",
            value: responseRate === null ? "—" : `${responseRate}%`,
            note: `${num(data.responded_attendees)} dari ${num(data.checked_in)} visitor check-in`,
          },
        ],
      },
      {
        kind: "table",
        title: "Rating per form dan pertanyaan",
        subtitle: "Skala 0–5; pertanyaan skala lain disetarakan ke 5",
        columns: [{ label: "Form / pertanyaan", weight: 5 }, { label: "Kategori", weight: 1.3 }, { label: "Rata-rata" }, { label: "Jawaban" }],
        rows: data.ratings.map((r) => [r.label, r.category, r.value, r.n]),
        emptyText: "Belum ada rating",
      },
      {
        kind: "series",
        title: "Feedback per hari",
        subtitle: data.total > data.rows.length ? `${num(data.rows.length)} jawaban terbaru dari ${num(data.total)}` : undefined,
        labels: days.map((d) => d.slice(5).replace("-", "/")),
        series: [{ name: "Feedback", values: days.map((d) => perDay.get(d) ?? 0) }],
      },
    ],
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function sponsorReport(params: URLSearchParams, now: Date): Promise<Report> {
  const sponsors = sponsorOptions()
  const sponsor = sponsors.find((option) => option.id === params.get("sponsor")) ?? sponsors[0]
  const boothParam = params.get("booth")
  const boothId = boothParam && UUID.test(boothParam) ? boothParam : null
  const [web, booth] = await Promise.all([getSponsorWeb(sponsor.id, now), boothId ? getBoothInsights(boothId) : Promise.resolve(null)])
  const ctr = web && web.impressions > 0 ? (web.clicks / web.impressions) * 100 : null

  const boothBlocks: ReportBlock[] = booth
    ? [
        { kind: "heading", title: `Booth · ${booth.name}` },
        {
          kind: "stats",
          items: [
            { label: "Visitor booth", value: num(booth.visitors) },
            { label: "Point diberikan", value: num(booth.points) },
            {
              label: "Dari visitor check-in",
              value: `${booth.checked_in > 0 ? Math.min(100, share(booth.visitors, booth.checked_in)) : 0}%`,
              note: `${num(booth.visitors)} dari ${num(booth.checked_in)}`,
            },
          ],
        },
        ...booth.days.map(
          (day): ReportBlock => ({
            kind: "series",
            title: `Visitor per jam · ${dayLong(day.day)}`,
            subtitle: `${num(day.visitors)} visitor, ${num(day.points)} point`,
            labels: day.hours.map((h) => `${String(h.hour).padStart(2, "0")}.00`),
            series: [{ name: "Visitor", values: day.hours.map((h) => h.visitors) }],
          }),
        ),
      ]
    : [unavailable("Booth", boothId ? "booth tidak ditemukan atau query-nya gagal" : "belum memilih booth di halaman Sponsor")]

  return {
    slug: "sponsor",
    title: `Sponsor · ${sponsor.name}`,
    subtitle: "Jangkauan brand di website dan kunjungan booth",
    period: `${SPONSOR_DAYS} hari terakhir (website); booth sepanjang acara`,
    source: `${webSource()} + Supabase`,
    generatedAt: now.toISOString(),
    fileTag: sponsor.id,
    notes: [PRIVACY_NOTE, "Impression dihitung per section media partner, dibagi semua logo di marquee; klik dihitung per logo."],
    blocks: [
      web
        ? {
            kind: "stats",
            items: [
              { label: "Logo impressions", value: num(web.impressions), note: "section media partner tampil di layar" },
              { label: "Klik logo", value: num(web.clicks) },
              { label: "Click-through rate", value: ctr === null ? "—" : `${num(ctr)}%` },
              { label: "Kunjungan situs", value: num(web.site_pageviews), note: "seluruh ITB Insight" },
            ],
          }
        : unavailable("Jangkauan di website"),
      ...(web
        ? [
            {
              kind: "series",
              title: "Impressions dan klik per hari",
              labels: web.daily.map((d) => d.day.slice(5).replace("-", "/")),
              series: [
                { name: "Impressions", values: web.daily.map((d) => d.impressions) },
                { name: "Klik", values: web.daily.map((d) => d.clicks) },
              ],
            } satisfies ReportBlock,
          ]
        : []),
      ...boothBlocks,
    ],
  }
}

async function allSponsorsReport(now: Date): Promise<Report> {
  const sponsors = sponsorOptions()
  const webs = await Promise.all(sponsors.map((sponsor) => getSponsorWeb(sponsor.id, now)))
  const rows = sponsors.map((sponsor, i) => ({ sponsor, web: webs[i] }))
  const anyWeb = webs.find((web) => web !== null) ?? null
  const totalClicks = webs.reduce((sum, web) => sum + (web?.clicks ?? 0), 0)
  const ctr = (clicks: number, impressions: number) => (impressions > 0 ? Math.round((clicks / impressions) * 1000) / 10 : 0)

  const blocks: ReportBlock[] = [
    {
      kind: "stats",
      items: [
        { label: "Sponsor / media partner", value: num(sponsors.length) },
        { label: "Logo impressions", value: anyWeb ? num(anyWeb.impressions) : "—", note: "section media partner, dibagi semua logo" },
        { label: "Klik logo, semua sponsor", value: num(totalClicks) },
        { label: "Kunjungan situs", value: anyWeb ? num(anyWeb.site_pageviews) : "—", note: "seluruh ITB Insight" },
      ],
    },
    {
      kind: "table",
      title: "Semua sponsor",
      subtitle: "Urut menurut klik",
      columns: [{ label: "Sponsor", weight: 3 }, { label: "Impressions" }, { label: "Klik" }, { label: "CTR (%)" }, { label: "Hari dengan klik", weight: 1.3 }],
      rows: [...rows]
        .sort((a, b) => (b.web?.clicks ?? -1) - (a.web?.clicks ?? -1) || a.sponsor.name.localeCompare(b.sponsor.name))
        .map(({ sponsor, web }) =>
          web
            ? [sponsor.name, web.impressions, web.clicks, ctr(web.clicks, web.impressions), web.daily.filter((d) => d.clicks > 0).length]
            : [sponsor.name, null, null, null, null],
        ),
    },
    {
      kind: "bars",
      title: "Klik per sponsor",
      items: rows.map(({ sponsor, web }) => ({ label: sponsor.name, value: web?.clicks ?? 0 })).sort((a, b) => b.value - a.value),
    },
    ...(anyWeb
      ? [
          {
            kind: "series",
            title: "Impressions section media partner per hari",
            labels: anyWeb.daily.map((d) => d.day.slice(5).replace("-", "/")),
            series: [{ name: "Impressions", values: anyWeb.daily.map((d) => d.impressions) }],
          } satisfies ReportBlock,
        ]
      : []),
  ]
  for (const { sponsor, web } of rows) {
    blocks.push({ kind: "heading", title: sponsor.name })
    if (!web) {
      blocks.push(unavailable("Jangkauan di website"))
      continue
    }
    blocks.push(
      {
        kind: "stats",
        items: [
          { label: "Logo impressions", value: num(web.impressions) },
          { label: "Klik logo", value: num(web.clicks) },
          { label: "Click-through rate", value: `${num(ctr(web.clicks, web.impressions))}%` },
        ],
      },
      {
        kind: "series",
        title: "Klik per hari",
        labels: web.daily.map((d) => d.day.slice(5).replace("-", "/")),
        series: [{ name: "Klik", values: web.daily.map((d) => d.clicks) }],
      },
    )
  }

  return {
    slug: "sponsors",
    title: "Semua sponsor",
    subtitle: "Jangkauan brand tiap sponsor dan media partner di website",
    period: `${SPONSOR_DAYS} hari terakhir`,
    source: webSource(),
    generatedAt: now.toISOString(),
    notes: [
      PRIVACY_NOTE,
      "Impression dihitung per section media partner (semua logo tampil bersama di marquee), jadi sama untuk semua sponsor; klik dihitung per logo.",
      "Sponsor dan booth belum terhubung di database: kunjungan booth ada di laporan Semua booth.",
    ],
    blocks,
  }
}

async function allBoothsReport(now: Date): Promise<Report> {
  const booths = await getAllBoothInsights()
  const base: Omit<Report, "blocks"> = {
    slug: "booths",
    title: "Semua booth",
    subtitle: "Pengunjung, point, dan jam ramai tiap booth dari scan QR",
    period: `Sepanjang acara, s.d. ${DATE.format(now)}`,
    source: "Supabase",
    generatedAt: now.toISOString(),
    notes: [
      PRIVACY_NOTE,
      "Visitor = akun unik yang di-scan di booth itu. Persentase dihitung dari semua visitor yang check-in.",
      "Akun panitia ikut terhitung di sini (sama seperti halaman Sponsor); laporan Engagement memisahkannya.",
    ],
  }
  if (!booths) return { ...base, blocks: [unavailable("Booth")] }

  const checkedIn = booths[0]?.checked_in ?? 0
  const peak = (booth: (typeof booths)[number]) => {
    let best: { label: string; visitors: number } | null = null
    for (const day of booth.days) {
      for (const h of day.hours) if (!best || h.visitors > best.visitors) best = { label: `${day.day.slice(8)}/${day.day.slice(5, 7)} ${String(h.hour).padStart(2, "0")}.00`, visitors: h.visitors }
    }
    return best && best.visitors > 0 ? `${best.label} (${best.visitors})` : "—"
  }

  const blocks: ReportBlock[] = [
    {
      kind: "stats",
      items: [
        { label: "Booth", value: num(booths.length), note: `${num(booths.filter((b) => b.visitors > 0).length)} pernah di-scan` },
        { label: "Visitor check-in", value: num(checkedIn) },
        { label: "Kunjungan booth", value: num(booths.reduce((sum, b) => sum + b.visitors, 0)), note: "visitor unik per booth, dijumlah" },
        { label: "Point diberikan", value: num(booths.reduce((sum, b) => sum + b.points, 0)) },
      ],
    },
    {
      kind: "table",
      title: "Semua booth",
      subtitle: "Urut menurut jumlah visitor",
      columns: [
        { label: "Booth", weight: 3.2 },
        { label: "Area", weight: 1.8 },
        { label: "Visitor" },
        { label: "Dari check-in (%)", weight: 1.3 },
        { label: "Point" },
        { label: "Jam teramai", weight: 1.8 },
      ],
      rows: booths.map((b) => [b.name, boothCategoryLabel(b.category), b.visitors, checkedIn > 0 ? share(b.visitors, checkedIn) : null, b.points, peak(b)]),
    },
  ]
  for (const booth of booths) {
    blocks.push({ kind: "heading", title: booth.name, subtitle: `${boothCategoryLabel(booth.category)} · ${num(booth.visitors)} visitor, ${num(booth.points)} point` })
    if (booth.days.length === 0) {
      blocks.push(unavailable("Visitor per jam", "booth ini belum punya scan QR"))
      continue
    }
    for (const day of booth.days) {
      blocks.push({
        kind: "series",
        title: `Visitor per jam · ${dayLong(day.day)}`,
        subtitle: `${num(day.visitors)} visitor, ${num(day.points)} point`,
        labels: day.hours.map((h) => `${String(h.hour).padStart(2, "0")}.00`),
        series: [{ name: "Visitor", values: day.hours.map((h) => h.visitors) }],
      })
    }
  }
  return { ...base, blocks }
}

/** The report for `slug`, built from the page's own adapters and the page's filters in `params`. */
export async function buildReport(slug: ReportSlug, params: URLSearchParams, now: Date = new Date()): Promise<Report> {
  switch (slug) {
    case "overview":
      return overviewReport(now)
    case "analytics":
      return analyticsReport(now)
    case "engagement":
      return engagementReport(params, now)
    case "dday":
      return ddayReport(now)
    case "web":
      return webReport(now)
    case "registrations":
      return registrationsReport(now)
    case "feedback":
      return feedbackReport(now)
    case "sponsor":
      return sponsorReport(params, now)
    case "sponsors":
      return allSponsorsReport(now)
    case "booths":
      return allBoothsReport(now)
  }
}

/** "itb-insight-engagement-2026-11-28-2026-12-02.pdf": what, which day or sponsor, when it was made. */
export function reportFilename(report: Report, format: "pdf" | "csv"): string {
  const tag = report.fileTag && /^[a-z0-9-]{1,40}$/i.test(report.fileTag) ? `-${report.fileTag}` : ""
  return `itb-insight-${report.slug}${tag}-${jakartaDayOf(new Date(report.generatedAt).getTime())}.${format}`
}
