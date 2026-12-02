import AktivitasVisitorHifi from "@/features/admin-hifi/AktivitasVisitorHifi"
import BarChartHifi, { type BarItemHifi } from "@/features/admin-hifi/BarChartHifi"
import BelumAdaHifi from "@/features/admin-hifi/BelumAdaHifi"
import KeramaianBoothHifi from "@/features/admin-hifi/KeramaianBoothHifi"
import RingChartHifi from "@/features/admin-hifi/RingChartHifi"
import SummaryCardsHifi from "@/features/admin-hifi/SummaryCardsHifi"
import WidgetRowHifi from "@/features/admin-hifi/WidgetRowHifi"
import { count, longDayLabel, minutesSeconds, percent } from "@/features/admin/components/Insights/format"
import LineChartWidget from "@/features/admin/components/LineChartWidget/LineChartWidget"
import { BOOTH_TARGET, formatMinutes } from "@/features/admin/data/dday"
import { MIN_GROUP } from "@/features/admin/data/journey"
import type {
  ArcadeRecapDto,
  CountItemDto,
  DDayRecapDto,
  EngagementDto,
  WebJourneyDto,
} from "@/features/admin/data/types"

import styles from "./Engagement.module.css"

const AVERAGE = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 })
const COMPACT = new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 })
/** Summary-card figure: the card's display font fits five characters, so 10.000+ reads "60,1 rb". */
const card = (n: number) => (Math.abs(n) >= 10_000 ? COMPACT.format(n) : count(n))
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
const minutes = (seconds: number | null) => (seconds === null ? "belum ada data" : `median ${formatMinutes(seconds)}`)

/** Bars relative to the largest item; `base` adds "x%" of that base next to each number. */
function bars(items: CountItemDto[], base?: number): BarItemHifi[] {
  const top = Math.max(0, ...items.map((item) => item.count))
  return items.map((item) => ({
    label: item.label,
    value: count(item.count),
    percent: top > 0 ? (item.count / top) * 100 : 0,
    share: base !== undefined ? `${share(item.count, base)}%` : undefined,
  }))
}

function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className={styles.section}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {subtitle ? <p className={styles.sectionSubtitle}>{subtitle}</p> : null}
    </header>
  )
}

/** A list widget, or a placeholder saying why it is empty. */
function ListOrEmpty({
  title,
  subtitle,
  items,
  base,
  empty,
}: {
  title: string
  subtitle: string
  items: CountItemDto[] | null
  base?: number
  empty: string
}) {
  if (!items) return <BelumAdaHifi title={title} subtitle={subtitle} label="Tidak tersedia" catatan="Query-nya gagal. Coba muat ulang dalam beberapa menit." />
  if (items.length === 0) return <BelumAdaHifi title={title} subtitle={subtitle} label="Belum ada data" catatan={empty} />
  return <BarChartHifi title={title} subtitle={subtitle} variant="stacked" items={bars(items, base)} />
}

const SMALL_GROUPS = `Rute yang diambil kurang dari ${MIN_GROUP} visitor tidak ditampilkan.`

// ─── D-Day ───────────────────────────────────────────────────────────────────

export function DDaySection({ data }: { data: DDayRecapDto | null }) {
  if (!data) {
    return (
      <>
        <SectionTitle title="D-Day" />
        <BelumAdaHifi
          title="Engagement di lokasi"
          label="Tidak tersedia"
          catatan="Query ke Supabase gagal (check-in, scan booth, quest). Coba muat ulang; kalau masih gagal, cek log server."
        />
      </>
    )
  }

  const { totals, journey } = data
  const boothBars = (pick: (b: DDayRecapDto["booths"][number]) => number) => {
    const sorted = [...data.booths].sort((a, b) => pick(b) - pick(a) || a.name.localeCompare(b.name))
    const top = Math.max(0, ...sorted.map(pick))
    return sorted.map((b) => ({ label: b.name, value: count(pick(b)), percent: top > 0 ? (pick(b) / top) * 100 : 0 }))
  }
  const presenceBooths = data.booths
    .filter((b) => b.presence_visits > 0)
    .sort((a, b) => b.presence_visits - a.presence_visits)
  const topPresence = Math.max(0, ...presenceBooths.map((b) => b.presence_visits))

  return (
    <>
      <SectionTitle
        title={`D-Day · ${longDayLabel(data.day)}`}
        subtitle={`Gate, booth, dan rute visitor. ${count(totals.committee_excluded)} akun panitia tidak dihitung.`}
      />

      <SummaryCardsHifi
        items={[
          {
            title: "Visitor hadir",
            value: card(totals.visitors),
            caption: `${count(totals.checked_in)} check-in, +${count(totals.represented)} orang diwakili`,
          },
          {
            title: "Main di booth",
            value: card(totals.booth_visitors),
            caption: `${share(totals.booth_visitors, totals.visitors)}% dari visitor hadir`,
          },
          {
            title: "Kunjungan booth",
            value: card(totals.booth_visits),
            caption:
              totals.booth_visitors > 0
                ? `rata-rata ${AVERAGE.format(totals.booth_visits / totals.booth_visitors)} booth per visitor`
                : "belum ada scan booth",
          },
          {
            title: "Point dari booth",
            value: card(totals.points),
            caption: `${count(totals.points)} point dari ${count(totals.booth_scans)} scan`,
          },
        ]}
      />

      <LineChartWidget
        title="Ritme acara"
        description="Check-in, scan booth, dan visitor yang aktif scan, per 30 menit"
        labels={data.timeline.map((t) => t.slot)}
        series={[
          { name: "Check-in", values: data.timeline.map((t) => t.check_ins) },
          { name: "Scan booth", values: data.timeline.map((t) => t.scans) },
          { name: "Visitor aktif", values: data.timeline.map((t) => t.active) },
        ]}
        emptyText="Belum ada check-in atau scan di hari ini"
      />

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <AktivitasVisitorHifi
          title="Kedalaman engagement"
          subtitle="Dari visitor yang hadir hari itu"
          items={data.depth.map((stage) => {
            const s = share(stage.count, data.depth[0]?.count ?? 0)
            return { label: stage.label, value: count(stage.count), share: `${s}%`, percent: Math.min(100, s) }
          })}
          median={[
            { label: "Gate ke booth pertama", value: minutes(journey.medians.checkin_to_first_scan_s) },
            { label: "Jeda antar booth", value: minutes(journey.medians.between_booths_s) },
          ]}
        />
        {journey.route.length > 0 ? (
          <BarChartHifi
            title="Rute umum"
            subtitle={`Rute yang paling banyak diambil, langkah demi langkah; persen = dari visitor di langkah sebelumnya. Booth pertama ke terakhir: ${minutes(journey.medians.first_to_last_scan_s)}.`}
            variant="stacked"
            items={journey.route.map((step) => ({
              label: `${step.step}. ${step.label}`,
              value: count(step.count),
              share: `${step.share}%`,
              percent: step.share,
            }))}
          />
        ) : (
          <BelumAdaHifi
            title="Rute umum"
            label="Belum ada data"
            catatan={`Rute muncul setelah minimal ${MIN_GROUP} visitor scan di booth yang sama.`}
          />
        )}
      </WidgetRowHifi>

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty
          title="Rute area terpopuler"
          subtitle={`Urutan area per visitor (booth berturut-turut di area yang sama digabung). ${SMALL_GROUPS}`}
          items={journey.area_routes}
          base={journey.visitors}
          empty="Belum ada rute yang diambil cukup banyak visitor."
        />
        <ListOrEmpty
          title="Perpindahan booth"
          subtitle={`Dari booth ke booth berikutnya. ${SMALL_GROUPS}`}
          items={journey.transitions}
          empty="Belum ada perpindahan yang diambil cukup banyak visitor."
        />
      </WidgetRowHifi>

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty
          title="Booth pertama"
          subtitle="Tempat visitor memulai rutenya"
          items={journey.first_stops}
          base={journey.visitors}
          empty="Belum ada scan booth."
        />
        <ListOrEmpty
          title="Booth terakhir"
          subtitle="Tempat rutenya berakhir"
          items={journey.last_stops}
          base={journey.visitors}
          empty="Belum ada scan booth."
        />
      </WidgetRowHifi>

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty
          title="Jumlah booth per visitor"
          subtitle={`Target ${BOOTH_TARGET} booth`}
          items={journey.stops}
          base={journey.visitors}
          empty="Belum ada scan booth."
        />
        <ListOrEmpty
          title="Area"
          subtitle="Visitor yang mampir ke minimal satu booth di area itu"
          items={data.areas.map((area) => ({ label: `${area.label} (${count(area.booths)} booth)`, count: area.visitors }))}
          base={journey.visitors}
          empty="Belum ada scan booth."
        />
      </WidgetRowHifi>

      <WidgetRowHifi columns="683fr 675fr" align="stretch">
        <KeramaianBoothHifi subtitle="Scan dan point per booth hari itu" scan={boothBars((b) => b.scans)} point={boothBars((b) => b.points)} />
        <ListOrEmpty
          title="Perpindahan antar area"
          subtitle={`Termasuk tetap di area yang sama. ${SMALL_GROUPS}`}
          items={journey.area_flows}
          empty="Belum ada perpindahan yang diambil cukup banyak visitor."
        />
      </WidgetRowHifi>

      {data.presence && presenceBooths.length > 0 ? (
        <BarChartHifi
          title="Lama di booth (lokasi, opt-in)"
          subtitle={`Sampel dari ${count(data.presence.visitors)} visitor yang menyalakan lokasi, kunjungan minimal 5 menit; median ${minutesSeconds(data.presence.median_dwell_s ?? 0)}. Data lokasi dihapus 30 hari setelah acara: unduh laporan ini untuk menyimpan agregatnya.`}
          variant="stacked"
          items={presenceBooths.map((b) => ({
            label: b.name,
            value: `${count(b.presence_visits)} kunjungan`,
            share: b.median_dwell_s === null ? undefined : `median ${minutesSeconds(b.median_dwell_s)}`,
            percent: topPresence > 0 ? (b.presence_visits / topPresence) * 100 : 0,
          }))}
        />
      ) : (
        <BelumAdaHifi
          title="Lama di booth (lokasi, opt-in)"
          label="Tidak ada data"
          catatan="Tidak ada visitor yang menyalakan lokasi di hari ini, atau datanya sudah dihapus sesuai kebijakan privasi (30 hari setelah acara)."
        />
      )}
    </>
  )
}

// ─── Insight Arcade ──────────────────────────────────────────────────────────

export function ArcadeSection({ data, visitors }: { data: ArcadeRecapDto | null; visitors: number | null }) {
  if (!data) {
    return (
      <>
        <SectionTitle title="Insight Arcade" />
        <BelumAdaHifi title="Point dan quest" label="Tidak tersedia" catatan="Query ke Supabase gagal. Coba muat ulang." />
      </>
    )
  }

  const sourceTotal = data.sources.reduce((sum, s) => sum + Math.max(0, s.points), 0)
  const topSource = Math.max(0, ...data.sources.map((s) => s.points))
  const topQuest = Math.max(0, ...data.quests.map((q) => q.approved))
  const topCollection = Math.max(0, ...data.collections.map((c) => c.completed))
  const topPrize = Math.max(0, ...data.prizes.map((p) => p.claimed))

  return (
    <>
      <SectionTitle title="Insight Arcade" subtitle="Point adalah ukuran engagement: booth, quest, dan bonus koleksi, sesuai papan peringkat." />

      <SummaryCardsHifi
        items={[
          { title: "Pemain", value: card(data.players), caption: "punya point, akun panitia tidak dihitung" },
          {
            title: "Total point",
            value: card(data.points_total),
            caption: `${count(data.points_total)} point; ${count(data.quest_players)} pemain menyelesaikan quest`,
          },
          {
            title: "Median point",
            value: data.points_median === null ? "—" : card(data.points_median),
            caption: `p90 ${data.points_p90 === null ? "—" : count(data.points_p90)}, tertinggi ${data.points_max === null ? "—" : count(data.points_max)}`,
          },
          {
            title: "Hadiah diklaim",
            value: card(data.prizes.reduce((sum, p) => sum + p.claimed, 0)),
            caption: data.prizes.map((p) => `${p.name} ${count(p.claimed)}`).join(", ") || "belum ada hadiah",
          },
        ]}
      />

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty
          title="Sebaran point"
          subtitle="Jumlah pemain per rentang point"
          items={data.histogram}
          base={data.players}
          empty="Belum ada pemain."
        />
        {data.sources.length > 0 ? (
          <BarChartHifi
            title="Asal point"
            subtitle="Dari mana point para pemain datang"
            variant="stacked"
            items={data.sources.map((s) => ({
              label: s.label,
              value: count(s.points),
              share: `${share(Math.max(0, s.points), sourceTotal)}%`,
              percent: topSource > 0 ? (Math.max(0, s.points) / topSource) * 100 : 0,
            }))}
          />
        ) : (
          <BelumAdaHifi title="Asal point" label="Belum ada data" catatan="Belum ada point yang tercatat di jendela permainan." />
        )}
      </WidgetRowHifi>

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        {data.quests.length > 0 ? (
          <BarChartHifi
            title="Quest"
            subtitle="Disetujui, dari semua yang ikut (persen = tingkat persetujuan)"
            variant="stacked"
            items={data.quests.map((q) => ({
              label: `${q.title} (${count(q.points)} pt)`,
              value: `${count(q.approved)} / ${count(q.participants)}`,
              share: `${share(q.approved, q.participants)}%`,
              percent: topQuest > 0 ? (q.approved / topQuest) * 100 : 0,
            }))}
          />
        ) : (
          <BelumAdaHifi title="Quest" label="Belum ada data" catatan="Belum ada quest Insight Arcade." />
        )}
        <div className={styles.stack}>
          {visitors !== null && visitors > 0 ? (
            <RingChartHifi
              title="Visitor yang ikut main"
              subtitle="Pemain Arcade dari visitor yang hadir di hari yang dipilih"
              value={Math.min(100, share(data.players, visitors))}
              centerLabel="Ikut main"
              legend={{ on: "Punya point", off: "Belum main" }}
              total={`${count(data.players)} pemain dari ${count(visitors)} visitor`}
            />
          ) : null}
          {data.collections.length > 0 ? (
            <BarChartHifi
              title="Koleksi"
              subtitle="Pemain yang menyelesaikan koleksi booth"
              variant="stacked"
              items={data.collections.map((c) => ({
                label: `${c.title} (+${count(c.bonus)} pt)`,
                value: count(c.completed),
                percent: topCollection > 0 ? (c.completed / topCollection) * 100 : 0,
              }))}
            />
          ) : null}
          {data.prizes.length > 0 ? (
            <BarChartHifi
              title="Hadiah"
              subtitle="Diklaim di meja hadiah, dari stok"
              variant="stacked"
              items={data.prizes.map((p) => ({
                label: p.name,
                value: p.stock === null ? count(p.claimed) : `${count(p.claimed)} / ${count(p.stock)}`,
                percent: topPrize > 0 ? (p.claimed / topPrize) * 100 : 0,
              }))}
            />
          ) : null}
        </div>
      </WidgetRowHifi>
    </>
  )
}

// ─── Website ─────────────────────────────────────────────────────────────────

export function WebSection({
  data,
  scroll,
  days,
  live,
}: {
  data: WebJourneyDto | null
  scroll: EngagementDto | null
  days: number
  live: boolean
}) {
  const subtitle = `${days} hari terakhir${live ? "" : " · mock data, PostHog belum dikonfigurasi"}. Browser anonim, tanpa akun; path dengan ID atau token disamarkan.`
  if (!data) {
    return (
      <>
        <SectionTitle title="Website" subtitle={subtitle} />
        <BelumAdaHifi title="Perilaku di website" label="Tidak tersedia" catatan="Query PostHog gagal. Coba muat ulang dalam beberapa menit." />
      </>
    )
  }

  const devices = scroll?.devices ?? []
  return (
    <>
      <SectionTitle title="Website" subtitle={subtitle} />

      <SummaryCardsHifi
        items={[
          { title: "Sesi", value: card(data.sessions), caption: `${count(data.sessions)} sesi dengan minimal 1 page view` },
          { title: "Halaman per sesi", value: AVERAGE.format(data.pages_per_session), caption: "rata-rata" },
          { title: "Lama sesi", value: minutesSeconds(data.median_session_s), caption: "median, page view pertama ke event terakhir" },
          {
            title: "Sesi engaged",
            value: percent(data.sessions > 0 ? data.engaged_sessions / data.sessions : 0, 0),
            caption: "minimal 2 halaman atau 1 menit",
          },
        ]}
      />

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty title="Kedalaman sesi" subtitle="Page view per sesi" items={data.depth} base={data.sessions} empty="Belum ada sesi." />
        {devices.length > 0 ? (
          <BarChartHifi
            title="Scroll per perangkat"
            subtitle="Rata-rata kedalaman scroll; persen kecil = page view yang berhenti sebelum 20%"
            variant="stacked"
            items={devices.map((d) => ({
              label: d.device_class,
              value: `${d.avg_scroll_depth}%`,
              share: `${share(d.early_bailouts, d.total_sessions)}% berhenti awal`,
              percent: d.avg_scroll_depth,
            }))}
          />
        ) : (
          <BelumAdaHifi title="Scroll per perangkat" label="Tidak tersedia" catatan="Belum ada data scroll dari PostHog." />
        )}
      </WidgetRowHifi>

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty title="Halaman masuk" subtitle="Halaman pertama tiap sesi" items={data.entries} base={data.sessions} empty="Belum ada sesi." />
        <ListOrEmpty title="Halaman keluar" subtitle="Halaman terakhir tiap sesi" items={data.exits} base={data.sessions} empty="Belum ada sesi." />
      </WidgetRowHifi>

      <WidgetRowHifi columns="1fr 1fr" align="stretch">
        <ListOrEmpty
          title="Jalur halaman terpopuler"
          subtitle={`Empat halaman pertama sesi yang membuka lebih dari satu halaman. ${SMALL_GROUPS}`}
          items={data.paths}
          base={data.sessions}
          empty="Belum ada jalur yang diambil cukup banyak sesi."
        />
        <ListOrEmpty
          title="Perpindahan halaman"
          subtitle={
            data.coverage_pct === null
              ? "Dari halaman ke halaman berikutnya"
              : `Dari halaman ke halaman berikutnya; mencakup ${data.coverage_pct}% sesi`
          }
          items={data.transitions}
          empty="Belum ada perpindahan yang diambil cukup banyak sesi."
        />
      </WidgetRowHifi>
    </>
  )
}
