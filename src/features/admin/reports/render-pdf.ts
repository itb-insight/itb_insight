import { A4, PdfDocument } from "@/lib/pdf/document"
import type { FontStyle } from "@/lib/pdf/fonts"

import { generatedLabel } from "./render-csv"
import type { Report, ReportBlock, ReportCell, ReportColumn } from "./types"

/*
  Lays a Report out on A4 pages: a cover header with period, source and notes, then each block
  (stat tiles, bar lists, tables, line charts) top to bottom, breaking pages between rows. Light
  colours, so it prints well; the blues echo the admin dashboard.
*/

const MARGIN = 40
const WIDTH = A4.width - MARGIN * 2
const LIMIT = A4.height - 48 // lowest baseline for content; the footer sits below
const BLOCK_GAP = 18
/** A block up to this tall is moved whole to the next page instead of being split. */
const KEEP_TOGETHER = (LIMIT - MARGIN) * 0.55

const C = {
  ink: "#0b1424",
  muted: "#4f5d75",
  faint: "#8492a8",
  rule: "#d5deec",
  tile: "#f1f5fc",
  zebra: "#f7f9fd",
  head: "#e4ecf9",
  track: "#e8eef8",
  accent: "#2d5fd3",
  accentSoft: "#d7e3fd",
}

const SERIES_COLORS = ["#2d5fd3", "#d99a00", "#8a4fd0", "#2e8b57", "#d9534f", "#d9822b"]

const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 })
const cellText = (cell: ReportCell) => (cell === null ? "—" : typeof cell === "number" ? NUMBER.format(cell) : cell)

/** 1, 2, 2.5 or 5 × 10^k at or above `raw`, so axis ticks are round numbers. */
function niceStep(raw: number): number {
  if (raw <= 0) return 1
  const exp = Math.floor(Math.log10(raw))
  const base = raw / 10 ** exp
  const nice = base <= 1 ? 1 : base <= 2 ? 2 : base <= 2.5 ? 2.5 : base <= 5 ? 5 : 10
  return nice * 10 ** exp
}

class Layout {
  readonly doc: PdfDocument
  y = MARGIN
  private readonly report: Report

  constructor(report: Report) {
    this.report = report
    this.doc = new PdfDocument({
      info: { title: `ITB Insight · ${report.title}`, author: "ITB Insight", subject: report.subtitle },
    })
  }

  // ─── text helpers ──────────────────────────────────────────────────────────

  width(text: string, size: number, style: FontStyle = "regular") {
    return this.doc.measure(text, size, style)
  }

  /** Words to lines no wider than `max`; a word longer than a line is cut. At most `limit` lines. */
  wrap(text: string, max: number, size: number, style: FontStyle = "regular", limit = Infinity): string[] {
    const lines: string[] = []
    let line = ""
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word
      if (this.width(candidate, size, style) <= max) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      line = word
      while (this.width(line, size, style) > max && line.length > 1) {
        let cut = line.length - 1
        while (cut > 1 && this.width(line.slice(0, cut), size, style) > max) cut -= 1
        lines.push(line.slice(0, cut))
        line = line.slice(cut)
      }
    }
    if (line) lines.push(line)
    if (lines.length > limit) {
      const kept = lines.slice(0, limit)
      kept[limit - 1] = this.truncate(`${kept[limit - 1]} ${lines.slice(limit).join(" ")}`, max, size, style)
      return kept
    }
    return lines
  }

  /** `text` cut to fit `max` points, with an ellipsis when cut. */
  truncate(text: string, max: number, size: number, style: FontStyle = "regular"): string {
    if (this.width(text, size, style) <= max) return text
    let end = text.length
    while (end > 0 && this.width(`${text.slice(0, end).trimEnd()}…`, size, style) > max) end -= 1
    return end > 0 ? `${text.slice(0, end).trimEnd()}…` : ""
  }

  // ─── pages ─────────────────────────────────────────────────────────────────

  newPage() {
    this.doc.addPage()
    if (this.doc.pageCount === 1) {
      this.y = MARGIN
      return
    }
    // Running header on every page after the first.
    this.doc.text(MARGIN, MARGIN + 6, this.truncate(`ITB Insight · ${this.report.title}`, WIDTH * 0.6, 7.5), {
      size: 7.5,
      color: C.faint,
    })
    this.doc.text(MARGIN + WIDTH, MARGIN + 6, this.truncate(this.report.period, WIDTH * 0.38, 7.5), {
      size: 7.5,
      color: C.faint,
      align: "right",
    })
    this.doc.line(MARGIN, MARGIN + 12, MARGIN + WIDTH, MARGIN + 12, { color: C.rule, width: 0.6 })
    this.y = MARGIN + 28
  }

  /** Starts a new page when `height` more does not fit. True when it did. */
  ensure(height: number): boolean {
    if (this.y + height <= LIMIT) return false
    this.newPage()
    return true
  }

  // ─── cover ─────────────────────────────────────────────────────────────────

  cover() {
    const { report, doc } = this
    this.newPage()
    doc.rect(MARGIN, this.y, 28, 3, { fill: C.accent })
    doc.text(MARGIN, this.y + 18, "ITB INSIGHT 2026 · LAPORAN ADMIN", { size: 7.5, style: "bold", color: C.accent })
    this.y += 42
    for (const line of this.wrap(report.title, WIDTH, 20, "bold", 2)) {
      doc.text(MARGIN, this.y, line, { size: 20, style: "bold", color: C.ink })
      this.y += 24
    }
    for (const line of this.wrap(report.subtitle, WIDTH, 10.5, "regular", 3)) {
      doc.text(MARGIN, this.y, line, { size: 10.5, color: C.muted })
      this.y += 14
    }
    this.y += 6

    const meta: Array<[string, string]> = [
      ["Periode", report.period],
      ["Sumber", report.source],
      ["Dibuat", generatedLabel(report.generatedAt)],
    ]
    for (const [label, value] of meta) {
      doc.text(MARGIN, this.y, label, { size: 8.5, style: "bold", color: C.muted })
      doc.text(MARGIN + 52, this.y, this.truncate(value, WIDTH - 52, 8.5), { size: 8.5, color: C.ink })
      this.y += 12
    }
    this.y += 4
    doc.line(MARGIN, this.y, MARGIN + WIDTH, this.y, { color: C.rule, width: 0.8 })
    this.y += 14

    if (report.notes.length > 0) {
      const lines = report.notes.flatMap((note) => this.wrap(note, WIDTH - 32, 8).map((line, i) => ({ line, first: i === 0 })))
      const height = 24 + lines.length * 10.5
      doc.rect(MARGIN, this.y, WIDTH, height, { fill: C.tile, radius: 6 })
      doc.text(MARGIN + 12, this.y + 15, "Catatan", { size: 8.5, style: "bold", color: C.ink })
      let y = this.y + 28
      for (const { line, first } of lines) {
        if (first) doc.text(MARGIN + 14, y, "•", { size: 8, color: C.accent })
        doc.text(MARGIN + 22, y, line, { size: 8, color: C.muted })
        y += 10.5
      }
      this.y += height + BLOCK_GAP
    }
  }

  // ─── blocks ────────────────────────────────────────────────────────────────

  /** Title and subtitle of a block; returns nothing, moves y. */
  blockTitle(title: string | undefined, subtitle: string | undefined, continued = false) {
    if (title) {
      this.doc.text(MARGIN, this.y + 10, this.truncate(continued ? `${title} (lanjutan)` : title, WIDTH, 10.5, "bold"), {
        size: 10.5,
        style: "bold",
        color: C.ink,
      })
      this.y += 15
    }
    if (subtitle && !continued) {
      for (const line of this.wrap(subtitle, WIDTH, 8.5, "regular", 3)) {
        this.doc.text(MARGIN, this.y + 8, line, { size: 8.5, color: C.muted })
        this.y += 11
      }
    }
    if (title || subtitle) this.y += 6
  }

  titleHeight(title: string | undefined, subtitle: string | undefined) {
    const subLines = subtitle ? Math.min(3, this.wrap(subtitle, WIDTH, 8.5).length) : 0
    return (title ? 15 : 0) + subLines * 11 + (title || subtitle ? 6 : 0)
  }

  /** Height of a block when it will be kept whole (short tables and lists), else a few rows' worth. */
  leadHeight(block: ReportBlock | undefined): number {
    if (!block) return 0
    if (block.kind === "table") {
      const h = this.titleHeight(block.title, block.subtitle) + 17 + 14.5 * Math.max(1, block.rows.length)
      return h <= KEEP_TOGETHER ? h : 110
    }
    if (block.kind === "bars") {
      const h = this.titleHeight(block.title, block.subtitle) + 16 * Math.max(1, block.items.length)
      return h <= KEEP_TOGETHER ? h : 110
    }
    return 110
  }

  heading(block: Extract<ReportBlock, { kind: "heading" }>, next?: ReportBlock) {
    // A heading never sits alone at the bottom of a page: keep room for the first rows after it.
    const own = 36 + (block.subtitle ? Math.min(4, this.wrap(block.subtitle, WIDTH, 9).length) * 12 : 0)
    this.ensure(own + this.leadHeight(next))
    this.y += 4
    this.doc.rect(MARGIN, this.y, 3.5, 17, { fill: C.accent, radius: 1 })
    this.doc.text(MARGIN + 11, this.y + 13, this.truncate(block.title, WIDTH - 11, 13.5, "bold"), {
      size: 13.5,
      style: "bold",
      color: C.ink,
    })
    this.y += 24
    if (block.subtitle) {
      for (const line of this.wrap(block.subtitle, WIDTH, 9, "regular", 4)) {
        this.doc.text(MARGIN, this.y + 8, line, { size: 9, color: C.muted })
        this.y += 12
      }
    }
    this.y += 8
  }

  stats(block: Extract<ReportBlock, { kind: "stats" }>) {
    const count = block.items.length
    if (count === 0) return
    const cols = count <= 4 ? count : count === 5 || count === 6 || count === 9 ? 3 : 4
    const gap = 8
    const tileW = (WIDTH - gap * (cols - 1)) / cols
    const pad = 9

    const rows: (typeof block.items)[] = []
    for (let i = 0; i < count; i += cols) rows.push(block.items.slice(i, i + cols))

    this.ensure(this.titleHeight(block.title, undefined) + 70)
    this.blockTitle(block.title, undefined)

    for (const row of rows) {
      const laid = row.map((item) => {
        const label = this.wrap(item.label, tileW - pad * 2, 8, "regular", 2)
        const valueSize = this.width(item.value, 16, "bold") <= tileW - pad * 2 ? 16 : 12
        const note = item.note ? this.wrap(item.note, tileW - pad * 2, 7.2, "regular", 3) : []
        return { item, label, valueSize, note }
      })
      const height = Math.max(...laid.map((t) => pad + t.label.length * 10 + 22 + t.note.length * 9 + pad - 2))
      this.ensure(height)
      laid.forEach((tile, i) => {
        const x = MARGIN + i * (tileW + gap)
        this.doc.rect(x, this.y, tileW, height, { fill: C.tile, radius: 6 })
        let y = this.y + pad + 7
        for (const line of tile.label) {
          this.doc.text(x + pad, y, line, { size: 8, color: C.muted })
          y += 10
        }
        y += tile.valueSize === 16 ? 13 : 11
        this.doc.text(x + pad, y, this.truncate(tile.item.value, tileW - pad * 2, tile.valueSize, "bold"), {
          size: tile.valueSize,
          style: "bold",
          color: C.ink,
        })
        y += 11
        for (const line of tile.note) {
          this.doc.text(x + pad, y, line, { size: 7.2, color: C.faint })
          y += 9
        }
      })
      this.y += height + gap
    }
    this.y += BLOCK_GAP - gap
  }

  empty(text: string) {
    this.ensure(26)
    this.doc.rect(MARGIN, this.y, WIDTH, 22, { fill: C.zebra, radius: 4 })
    this.doc.text(MARGIN + 10, this.y + 14.5, this.truncate(text, WIDTH - 20, 8.5), { size: 8.5, color: C.muted })
    this.y += 22
  }

  bars(block: Extract<ReportBlock, { kind: "bars" }>) {
    const labelW = WIDTH * 0.4
    const valueW = 92
    const gap = 8
    const barX = MARGIN + labelW + gap
    const barW = WIDTH - labelW - valueW - gap * 2
    const top = Math.max(0, ...block.items.map((item) => item.value))

    const rowHeight = (label: string) => Math.max(15, this.wrap(label, labelW, 8.3, "regular", 2).length * 10.5 + 4)
    const listHeight = this.titleHeight(block.title, block.subtitle) + block.items.reduce((sum, item) => sum + rowHeight(item.label), 0)
    this.ensure(listHeight <= KEEP_TOGETHER ? listHeight : this.titleHeight(block.title, block.subtitle) + 30)
    this.blockTitle(block.title, block.subtitle)
    if (block.items.length === 0) {
      this.empty(block.emptyText ?? "Belum ada data")
      this.y += BLOCK_GAP
      return
    }

    for (const item of block.items) {
      const label = this.wrap(item.label, labelW, 8.3, "regular", 2)
      const rowH = Math.max(15, label.length * 10.5 + 4)
      if (this.ensure(rowH)) this.blockTitle(block.title, undefined, true)
      const mid = this.y + rowH / 2
      label.forEach((line, i) => {
        this.doc.text(MARGIN, mid + 3 - ((label.length - 1) * 10.5) / 2 + i * 10.5, line, { size: 8.3, color: C.ink })
      })
      this.doc.rect(barX, mid - 3.5, barW, 7, { fill: C.track, radius: 3 })
      const fill = top > 0 ? (barW * Math.max(0, item.value)) / top : 0
      if (fill > 0) this.doc.rect(barX, mid - 3.5, Math.max(fill, 3), 7, { fill: C.accent, radius: 3 })
      this.doc.text(MARGIN + WIDTH, mid + 3, this.truncate(item.display ?? NUMBER.format(item.value), valueW, 8.3, "bold"), {
        size: 8.3,
        style: "bold",
        color: C.ink,
        align: "right",
      })
      this.y += rowH
    }
    this.y += BLOCK_GAP
  }

  table(block: Extract<ReportBlock, { kind: "table" }>) {
    const columns = block.columns
    const total = columns.reduce((sum, column) => sum + (column.weight ?? 1), 0)
    const widths = columns.map((column) => (WIDTH * (column.weight ?? 1)) / total)
    const numeric = columns.map(
      (column, c) => column.align === "right" || (column.align === undefined && block.rows.length > 0 && block.rows.every((row) => typeof row[c] === "number" || row[c] === null)),
    )
    const pad = 5
    const headH = 17
    const rowH = 14.5

    const header = () => {
      this.doc.rect(MARGIN, this.y, WIDTH, headH, { fill: C.head })
      let x = MARGIN
      columns.forEach((column: ReportColumn, c) => {
        const text = this.truncate(column.label, widths[c] - pad * 2, 7.6, "bold")
        this.doc.text(numeric[c] ? x + widths[c] - pad : x + pad, this.y + 11.5, text, {
          size: 7.6,
          style: "bold",
          color: C.ink,
          align: numeric[c] ? "right" : "left",
        })
        x += widths[c]
      })
      this.y += headH
    }

    const tableHeight = this.titleHeight(block.title, block.subtitle) + headH + rowH * Math.max(1, block.rows.length)
    this.ensure(tableHeight <= KEEP_TOGETHER ? tableHeight : this.titleHeight(block.title, block.subtitle) + headH + rowH * 2)
    this.blockTitle(block.title, block.subtitle)
    if (block.rows.length === 0) {
      this.empty(block.emptyText ?? "Belum ada data")
      this.y += BLOCK_GAP
      return
    }
    header()
    block.rows.forEach((row, r) => {
      if (this.ensure(rowH)) {
        this.blockTitle(block.title, undefined, true)
        header()
      }
      if (r % 2 === 1) this.doc.rect(MARGIN, this.y, WIDTH, rowH, { fill: C.zebra })
      let x = MARGIN
      columns.forEach((_, c) => {
        const text = this.truncate(cellText(row[c] ?? null), widths[c] - pad * 2, 7.6)
        this.doc.text(numeric[c] ? x + widths[c] - pad : x + pad, this.y + 10, text, {
          size: 7.6,
          color: C.ink,
          align: numeric[c] ? "right" : "left",
        })
        x += widths[c]
      })
      this.y += rowH
    })
    this.doc.line(MARGIN, this.y, MARGIN + WIDTH, this.y, { color: C.rule, width: 0.6 })
    this.y += BLOCK_GAP
  }

  series(block: Extract<ReportBlock, { kind: "series" }>) {
    const legend = block.series.length > 1
    const plotH = 120
    const axisW = 38
    const height = this.titleHeight(block.title, block.subtitle) + (legend ? 14 : 0) + plotH + 30
    this.ensure(height)
    this.blockTitle(block.title, block.subtitle)

    if (legend) {
      let x = MARGIN
      block.series.forEach((s, i) => {
        const color = SERIES_COLORS[i % SERIES_COLORS.length]
        this.doc.rect(x, this.y + 2, 8, 8, { fill: color, radius: 2 })
        this.doc.text(x + 12, this.y + 9, s.name, { size: 7.8, color: C.muted })
        x += 22 + this.width(s.name, 7.8)
      })
      this.y += 16
    }

    const count = block.labels.length
    const dataMax = Math.max(0, ...block.series.flatMap((s) => s.values))
    if (count === 0 || dataMax === 0) {
      this.empty("Belum ada data di rentang ini")
      this.y += BLOCK_GAP
      return
    }

    const step = niceStep(dataMax / 4)
    const yMax = step * 4
    const x0 = MARGIN + axisW
    const plotW = WIDTH - axisW - 6
    const top = this.y + 4
    const yAt = (v: number) => top + plotH - (v / yMax) * plotH
    const xAt = (i: number) => (count === 1 ? x0 + plotW / 2 : x0 + (i * plotW) / (count - 1))

    for (let t = 0; t <= 4; t += 1) {
      const value = step * t
      const y = yAt(value)
      this.doc.line(x0, y, x0 + plotW, y, { color: t === 0 ? C.faint : C.rule, width: t === 0 ? 0.7 : 0.5 })
      this.doc.text(x0 - 5, y + 2.5, NUMBER.format(value), { size: 6.8, color: C.faint, align: "right" })
    }

    // X labels: as many as fit without overlapping, always including the last.
    const widest = Math.max(...block.labels.map((label) => this.width(label, 6.8)))
    const spacing = count > 1 ? plotW / (count - 1) : plotW
    const every = Math.max(1, Math.ceil((widest + 8) / spacing))
    const ticks: number[] = []
    for (let i = 0; i < count; i += every) ticks.push(i)
    const lastTick = ticks[ticks.length - 1]
    if (lastTick !== count - 1) {
      // The last label replaces the one before it when the two would overlap.
      if (count - 1 - lastTick >= every) ticks.push(count - 1)
      else if (ticks.length > 1) ticks[ticks.length - 1] = count - 1
    }
    for (const i of ticks) {
      this.doc.text(xAt(i), top + plotH + 12, block.labels[i], { size: 6.8, color: C.faint, align: "center" })
    }

    block.series.forEach((s, i) => {
      const color = SERIES_COLORS[i % SERIES_COLORS.length]
      const points = block.labels.map((_, j) => [xAt(j), yAt(Math.max(0, s.values[j] ?? 0))] as [number, number])
      if (block.series.length === 1 && points.length > 1) {
        this.doc.polygon([...points, [xAt(count - 1), yAt(0)], [xAt(0), yAt(0)]], C.accentSoft)
      }
      this.doc.polyline(points, { color, width: 1.4 })
      if (count <= 40) for (const [px, py] of points) this.doc.circle(px, py, 1.5, color)
    })

    this.y = top + plotH + 20 + BLOCK_GAP
  }

  text(block: Extract<ReportBlock, { kind: "text" }>) {
    this.ensure(this.titleHeight(block.title, undefined) + 14)
    this.blockTitle(block.title, undefined)
    for (const paragraph of block.lines) {
      for (const line of this.wrap(paragraph, WIDTH, 8.8)) {
        this.ensure(12)
        this.doc.text(MARGIN, this.y + 8, line, { size: 8.8, color: C.ink })
        this.y += 12
      }
      this.y += 3
    }
    this.y += BLOCK_GAP - 3
  }

  unavailable(block: Extract<ReportBlock, { kind: "unavailable" }>) {
    this.ensure(this.titleHeight(block.title, undefined) + 30)
    this.blockTitle(block.title, undefined)
    this.empty(`Tidak tersedia: ${block.reason}`)
    this.y += BLOCK_GAP
  }

  footers() {
    const total = this.doc.pageCount
    for (let page = 0; page < total; page += 1) {
      this.doc.usePage(page)
      const y = A4.height - 26
      this.doc.line(MARGIN, y - 10, MARGIN + WIDTH, y - 10, { color: C.rule, width: 0.6 })
      this.doc.text(MARGIN, y, this.report.footer ?? "Internal panitia ITB Insight · agregat tanpa data pribadi", { size: 7, color: C.faint })
      this.doc.text(MARGIN + WIDTH, y, `Halaman ${page + 1} dari ${total}`, { size: 7, color: C.faint, align: "right" })
    }
  }
}

/** The report as a PDF file. */
export function renderPdf(report: Report, now: Date = new Date(report.generatedAt)): Uint8Array<ArrayBuffer> {
  const layout = new Layout(report)
  layout.cover()
  report.blocks.forEach((block, i) => {
    switch (block.kind) {
      case "heading":
        layout.heading(block, report.blocks[i + 1])
        break
      case "stats":
        layout.stats(block)
        break
      case "bars":
        layout.bars(block)
        break
      case "table":
        layout.table(block)
        break
      case "series":
        layout.series(block)
        break
      case "text":
        layout.text(block)
        break
      case "unavailable":
        layout.unavailable(block)
        break
    }
  })
  layout.footers()
  return layout.doc.toBytes(now)
}
