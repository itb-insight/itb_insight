import { AdminPageHifi, AdminPill } from "@/layouts/AdminShellHifi/AdminShellHifi"
import DayPicker from "@/features/admin/components/Engagement/DayPicker"
import { ArcadeSection, DDaySection, WebSection } from "@/features/admin/components/Engagement/EngagementSections"
import { count, longDayLabel } from "@/features/admin/components/Insights/format"
import ReportExport from "@/features/admin/components/ReportExport/ReportExport"
import StaffLogPanel from "@/features/admin/components/ReportExport/StaffLogPanel"
import { dataSource, getEngagementOverview, parseDay, WEB_JOURNEY_DAYS } from "@/features/admin/data/adapters"
import { jakartaDayOf } from "@/features/admin/data/engagementRecap"

export const dynamic = "force-dynamic"
export const metadata = {
  title: "Engagement | ITB Insight Admin",
  robots: { index: false, follow: false },
}

/**
 * Engagement (admin only): how visitors took part, on site and on the website. One event day of
 * gate check-ins, booth scans, inferred routes and opt-in presence; the Insight Arcade's points,
 * quests and prizes; 30 days of website sessions and page paths. Aggregates only.
 */
export default async function AdminEngagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const requested = parseDay((await searchParams).day)
  const data = await getEngagementOverview(requested)
  const live = dataSource() === "live"

  const day = data.dday?.day ?? null
  // The arcade ran on one day; its players are compared with that day's visitors only.
  const arcadeDay = data.arcade?.window ? jakartaDayOf(new Date(data.arcade.window.opens_at).getTime()) : null
  const visitorsThatDay = data.dday && day === arcadeDay ? data.dday.totals.visitors : null

  return (
    <AdminPageHifi
      title="Engagement"
      subtitle="Perilaku visitor di D-Day dan di website"
      meta={
        <>
          <AdminPill dot>{live ? "Live · Supabase + PostHog" : "Live · Supabase, web mock"}</AdminPill>
          {data.dday ? (
            <DayPicker
              value={data.dday.day}
              days={data.dday.days.map((d) => ({
                value: d.day,
                label: `${longDayLabel(d.day)} · ${count(d.check_ins)} check-in`,
              }))}
            />
          ) : null}
          <ReportExport report="engagement" params={{ day }} />
        </>
      }
    >
      <DDaySection data={data.dday} />
      <StaffLogPanel />
      <ArcadeSection data={data.arcade} visitors={visitorsThatDay} />
      <WebSection data={data.web} scroll={data.scroll} days={WEB_JOURNEY_DAYS} live={live} />
    </AdminPageHifi>
  )
}
