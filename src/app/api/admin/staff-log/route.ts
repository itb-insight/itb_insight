import { NextResponse, type NextRequest } from 'next/server'

import { jakartaDayOf } from '@/features/admin/data/engagementRecap'
import { EVENT_COLUMNS, eventRows } from '@/features/admin/data/staffLog'
import { getStaffLog, staffLogDay } from '@/features/admin/data/staffLogData'
import { renderCsv } from '@/features/admin/reports/render-csv'
import { renderPdf } from '@/features/admin/reports/render-pdf'
import { staffLogReport } from '@/features/admin/reports/staffLogReport'
import { getScopedUser } from '@/lib/admin'
import { apiError } from '@/lib/api-response'
import { recordAuditLog } from '@/lib/audit'
import { toCsv } from '@/lib/csv'

export const dynamic = 'force-dynamic'

const FORMATS = ['pdf', 'csv', 'summary'] as const
type Format = (typeof FORMATS)[number]

/**
 * GET /api/admin/staff-log?format=pdf|csv|summary
 *
 * Everything logged about staff work on D-Day (28 November; the date is fixed, not chosen) (src/features/admin/data/staffLog.ts):
 *   pdf      the analysis: who worked where and when, roster, role switches, notable events;
 *   summary  the same tables as CSV;
 *   csv      the full log, one row per event, names next to ids.
 * Per-person data (staff and visitor names; never emails, phones or IPs). Admins only, and every
 * download is itself written to audit_logs.
 */
export async function GET(request: NextRequest) {
  const auth = await getScopedUser(request, ['admin'])
  if (!auth.ok) {
    return apiError(auth.code, auth.message, auth.status)
  }

  const format = (request.nextUrl.searchParams.get('format') ?? 'pdf') as Format
  if (!FORMATS.includes(format)) {
    return apiError('INVALID_FORMAT', 'Format tidak valid. Gunakan pdf, csv atau summary.', 400)
  }

  try {
    const day = await staffLogDay()
    const log = await getStaffLog(day)
    const now = new Date()
    const made = jakartaDayOf(now.getTime())

    let body: string | Uint8Array<ArrayBuffer>
    let filename: string
    if (format === 'csv') {
      body = toCsv([EVENT_COLUMNS, ...eventRows(log)])
      filename = `itb-insight-log-staff-${day}-dibuat-${made}.csv`
    } else {
      const report = staffLogReport(log, now)
      body = format === 'pdf' ? renderPdf(report) : renderCsv(report)
      filename = `itb-insight-analisis-staff-${day}-dibuat-${made}.${format === 'pdf' ? 'pdf' : 'csv'}`
    }

    await recordAuditLog({
      userId: auth.user.id,
      action: 'STAFF_LOG_EXPORT',
      metadata: { day, format, events: log.events.length, filename },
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
    console.error('[admin staff log] failed:', err instanceof Error ? err.message : err)
    return apiError('SERVER_ERROR', 'Gagal membuat log staff. Coba lagi sebentar lagi.', 500)
  }
}
