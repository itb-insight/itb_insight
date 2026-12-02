import { NextResponse, type NextRequest } from 'next/server'

import { buildReport, reportFilename } from '@/features/admin/reports/build'
import { renderCsv } from '@/features/admin/reports/render-csv'
import { renderPdf } from '@/features/admin/reports/render-pdf'
import { isReportFormat, isReportSlug } from '@/features/admin/reports/types'
import { getScopedUser } from '@/lib/admin'
import { apiError } from '@/lib/api-response'
import { recordAuditLog } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/** Page filters a report may take; anything else in the query is ignored. */
const FILTERS = { day: /^\d{4}-\d{2}-\d{2}$/, sponsor: /^[a-z0-9-]{1,60}$/, booth: /^[0-9a-f-]{36}$/i }

/**
 * GET /api/admin/reports/<report>?format=pdf|csv[&day=&sponsor=&booth=]
 *
 * An admin analytics page as a download: the PDF lays out the page's figures, the CSV holds the
 * same blocks as tables. Admins only (ReportExport shows the buttons only to them). Reports are
 * aggregates with no personal data (src/features/admin/reports/build.ts); every download is
 * recorded in audit_logs.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const auth = await getScopedUser(request, ['admin'])
  if (!auth.ok) {
    return apiError(auth.code, auth.message, auth.status)
  }

  const { report: slug } = await params
  if (!isReportSlug(slug)) {
    return apiError('REPORT_NOT_FOUND', 'Laporan tidak ditemukan.', 404)
  }
  const format = request.nextUrl.searchParams.get('format') ?? 'pdf'
  if (!isReportFormat(format)) {
    return apiError('INVALID_FORMAT', 'Format tidak valid. Gunakan pdf atau csv.', 400)
  }

  const filters = new URLSearchParams()
  for (const [key, pattern] of Object.entries(FILTERS)) {
    const value = request.nextUrl.searchParams.get(key)
    if (value && pattern.test(value)) filters.set(key, value)
  }

  try {
    const report = await buildReport(slug, filters)
    const body = format === 'pdf' ? renderPdf(report) : renderCsv(report)
    const filename = reportFilename(report, format)

    await recordAuditLog({
      userId: auth.user.id,
      action: `REPORT_EXPORT_${slug.toUpperCase()}`,
      metadata: { report: slug, format, filters: Object.fromEntries(filters), filename },
    })

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    console.error('[admin report] failed:', err instanceof Error ? err.message : err)
    return apiError('SERVER_ERROR', 'Gagal membuat laporan. Coba lagi sebentar lagi.', 500)
  }
}
