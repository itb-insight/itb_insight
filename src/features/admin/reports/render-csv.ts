import { toCsv } from "@/lib/csv"

import type { Report, ReportBlock } from "./types"

const STAMP = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/** "2 Desember 2026 14.05 WIB". */
export const generatedLabel = (iso: string) => `${STAMP.format(new Date(iso)).replace(",", "").replace(":", ".")} WIB`

function blockRows(block: ReportBlock): unknown[][] {
  switch (block.kind) {
    case "heading":
      return [[`## ${block.title}`], ...(block.subtitle ? [[block.subtitle]] : [])]
    case "stats":
      return [
        ...(block.title ? [[block.title]] : []),
        ["Metrik", "Nilai", "Keterangan"],
        ...block.items.map((item) => [item.label, item.value, item.note ?? ""]),
      ]
    case "bars":
      return [
        [block.title],
        ...(block.subtitle ? [[block.subtitle]] : []),
        ["Label", "Nilai", "Tampilan"],
        ...(block.items.length > 0
          ? block.items.map((item) => [item.label, item.value, item.display ?? ""])
          : [[block.emptyText ?? "Belum ada data"]]),
      ]
    case "table":
      return [
        [block.title],
        ...(block.subtitle ? [[block.subtitle]] : []),
        block.columns.map((column) => column.label),
        ...(block.rows.length > 0 ? block.rows : [[block.emptyText ?? "Belum ada data"]]),
      ]
    case "series":
      return [
        [block.title],
        ...(block.subtitle ? [[block.subtitle]] : []),
        ["Label", ...block.series.map((s) => s.name)],
        ...block.labels.map((label, i) => [label, ...block.series.map((s) => s.values[i] ?? 0)]),
      ]
    case "text":
      return [...(block.title ? [[block.title]] : []), ...block.lines.map((line) => [line])]
    case "unavailable":
      return [[block.title], [`Tidak tersedia: ${block.reason}`]]
  }
}

/**
 * The whole report in one CSV file: a header, then every block as its own small table (a title
 * row, a column row, the rows), separated by a blank row. Opens as one sheet in Excel or Sheets.
 */
export function renderCsv(report: Report): string {
  const rows: unknown[][] = [
    [`ITB Insight · ${report.title}`],
    [report.subtitle],
    ["Periode", report.period],
    ["Sumber", report.source],
    ["Dibuat", generatedLabel(report.generatedAt)],
    ...report.notes.map((note) => ["Catatan", note]),
  ]
  for (const block of report.blocks) {
    rows.push([])
    rows.push(...blockRows(block))
  }
  return toCsv(rows)
}
