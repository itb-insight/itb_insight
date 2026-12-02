/**
 * A report: what an /admin analytics page shows, as data. The builders (build.ts) fill it from the
 * same adapters the page reads; renderCsv() and renderPdf() turn it into a download.
 *
 * Reports hold aggregates only: no names, emails, phone numbers, account ids or free-text answers.
 * Per-person data stays in the audited raw export (GET /api/admin/export).
 */

export const REPORT_SLUGS = ["overview", "analytics", "engagement", "dday", "web", "registrations", "feedback", "sponsor", "sponsors", "booths"] as const
export type ReportSlug = (typeof REPORT_SLUGS)[number]

export const REPORT_FORMATS = ["pdf", "csv"] as const
export type ReportFormat = (typeof REPORT_FORMATS)[number]

export const isReportSlug = (value: string): value is ReportSlug => (REPORT_SLUGS as readonly string[]).includes(value)
export const isReportFormat = (value: string): value is ReportFormat => (REPORT_FORMATS as readonly string[]).includes(value)

export interface ReportStat {
  label: string
  value: string
  note?: string
}

export interface ReportBar {
  label: string
  value: number
  /** Shown instead of the bare number, e.g. "1.204 (38%)". */
  display?: string
}

export interface ReportColumn {
  label: string
  align?: "left" | "right"
  /** Relative width in the PDF (default 1). */
  weight?: number
}

export type ReportCell = string | number | null

export type ReportBlock =
  /** Starts a new part of the report (a page section in the PDF). */
  | { kind: "heading"; title: string; subtitle?: string }
  | { kind: "stats"; title?: string; items: ReportStat[] }
  | { kind: "bars"; title: string; subtitle?: string; items: ReportBar[]; emptyText?: string }
  | { kind: "table"; title: string; subtitle?: string; columns: ReportColumn[]; rows: ReportCell[][]; emptyText?: string }
  | {
      kind: "series"
      title: string
      subtitle?: string
      /** One per point, oldest first. */
      labels: string[]
      series: Array<{ name: string; values: number[] }>
      unit?: string
    }
  | { kind: "text"; title?: string; lines: string[] }
  /** A part whose source failed or has no data yet, with the reason. */
  | { kind: "unavailable"; title: string; reason: string }

export interface Report {
  slug: ReportSlug
  title: string
  subtitle: string
  /** What the numbers cover, e.g. "30 hari terakhir (2 Nov – 2 Des 2026)". */
  period: string
  /** "Live · PostHog + Supabase", "Mock data", … */
  source: string
  generatedAt: string
  /** Goes into the file name, e.g. the day or the sponsor shown ("2026-11-28"). */
  fileTag?: string
  /** PDF footer line; the default says the report holds aggregates only. */
  footer?: string
  /** Caveats a reader needs: data gaps, sampling, privacy. */
  notes: string[]
  blocks: ReportBlock[]
}
