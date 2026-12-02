import { deflateSync } from 'node:zlib'

import { encodeWinAnsi, textWidth, type FontStyle } from './fonts'

/*
  A small PDF 1.4 writer for the admin reports: pages, text in Helvetica, rectangles, lines and
  polylines. No dependency and no embedded fonts, so a report is a few kilobytes and builds in
  milliseconds inside a route handler.

  Coordinates are in points with the origin at the TOP-left of the page (y grows downwards), as
  in the browser; the writer flips them for PDF. Text `y` is the baseline.
*/

export const A4 = { width: 595.28, height: 841.89 } as const

type Rgb = [number, number, number]

/** "#2d5fd3" -> [0.176, 0.373, 0.827]. */
export function hexColor(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) throw new Error(`hexColor: invalid colour ${hex}`)
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as Rgb
}

/** A number as PDF writes it: at most 2 decimals, no trailing zeros, never "-0". */
function n(value: number): string {
  if (!Number.isFinite(value)) throw new Error('pdf: non-finite coordinate')
  const fixed = value.toFixed(2).replace(/\.?0+$/, '')
  return fixed === '-0' ? '0' : fixed
}

const rgb = (color: string) => hexColor(color).map((v) => n(v)).join(' ')

export interface TextOptions {
  size?: number
  style?: FontStyle
  color?: string
  align?: 'left' | 'right' | 'center'
}

export interface ShapeOptions {
  fill?: string
  stroke?: string
  lineWidth?: number
  /** Corner radius for rect(). */
  radius?: number
}

export interface LineOptions {
  color?: string
  width?: number
  /** Dash length (gap is the same). */
  dash?: number
}

export interface DocumentInfo {
  title?: string
  author?: string
  subject?: string
}

/** A PDF text string as UTF-16BE hex with a byte order mark (any character, used in the Info dictionary). */
function utf16Hex(text: string): string {
  let out = 'FEFF'
  for (let i = 0; i < text.length; i += 1) out += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${out}>`
}

function pdfDate(date: Date): string {
  const pad = (v: number) => String(v).padStart(2, '0')
  return `(D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z)`
}

export class PdfDocument {
  readonly width: number
  readonly height: number
  private readonly pages: string[][] = []
  private current = -1
  private readonly compress: boolean
  private readonly info: DocumentInfo

  constructor(options: { width?: number; height?: number; compress?: boolean; info?: DocumentInfo } = {}) {
    this.width = options.width ?? A4.width
    this.height = options.height ?? A4.height
    this.compress = options.compress ?? true
    this.info = options.info ?? {}
  }

  /** Starts a new page and makes it the one drawn on. Returns its index. */
  addPage(): number {
    this.pages.push([])
    this.current = this.pages.length - 1
    return this.current
  }

  get pageCount(): number {
    return this.pages.length
  }

  /** Draws on an existing page (e.g. to add "page i of n" footers at the end). */
  usePage(index: number): void {
    if (index < 0 || index >= this.pages.length) throw new Error(`pdf: no page ${index}`)
    this.current = index
  }

  private get ops(): string[] {
    if (this.current < 0) this.addPage()
    return this.pages[this.current]
  }

  private y(top: number): number {
    return this.height - top
  }

  measure(text: string, size: number, style: FontStyle = 'regular'): number {
    return textWidth(text, size, style)
  }

  text(x: number, y: number, text: string, options: TextOptions = {}): void {
    if (text === '') return
    const size = options.size ?? 10
    const style = options.style ?? 'regular'
    const width = options.align && options.align !== 'left' ? this.measure(text, size, style) : 0
    const left = options.align === 'right' ? x - width : options.align === 'center' ? x - width / 2 : x
    const hexText = encodeWinAnsi(text)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
    this.ops.push(
      `${rgb(options.color ?? '#000000')} rg BT /${style === 'bold' ? 'F2' : 'F1'} ${n(size)} Tf ${n(left)} ${n(this.y(y))} Td <${hexText}> Tj ET`,
    )
  }

  rect(x: number, y: number, w: number, h: number, options: ShapeOptions = {}): void {
    if (w <= 0 || h <= 0) return
    const paint = this.paint(options)
    if (!paint) return
    const r = Math.max(0, Math.min(options.radius ?? 0, w / 2, h / 2))
    // q/Q keeps the shape's colours from leaking into later drawing.
    if (r === 0) {
      this.ops.push(`q ${paint.colours} ${n(x)} ${n(this.y(y + h))} ${n(w)} ${n(h)} re ${paint.op} Q`)
      return
    }
    // Rounded corners: four cubic Béziers (kappa ≈ 0.5523 approximates a quarter circle).
    const k = r * 0.5523
    const top = this.y(y)
    const bottom = this.y(y + h)
    const right = x + w
    this.ops.push(
      [
        `q ${paint.colours}`,
        `${n(x + r)} ${n(top)} m`,
        `${n(right - r)} ${n(top)} l`,
        `${n(right - r + k)} ${n(top)} ${n(right)} ${n(top - r + k)} ${n(right)} ${n(top - r)} c`,
        `${n(right)} ${n(bottom + r)} l`,
        `${n(right)} ${n(bottom + r - k)} ${n(right - r + k)} ${n(bottom)} ${n(right - r)} ${n(bottom)} c`,
        `${n(x + r)} ${n(bottom)} l`,
        `${n(x + r - k)} ${n(bottom)} ${n(x)} ${n(bottom + r - k)} ${n(x)} ${n(bottom + r)} c`,
        `${n(x)} ${n(top - r)} l`,
        `${n(x)} ${n(top - r + k)} ${n(x + r - k)} ${n(top)} ${n(x + r)} ${n(top)} c`,
        `h ${paint.op} Q`,
      ].join(' '),
    )
  }

  line(x1: number, y1: number, x2: number, y2: number, options: LineOptions = {}): void {
    this.polyline(
      [
        [x1, y1],
        [x2, y2],
      ],
      options,
    )
  }

  polyline(points: Array<[number, number]>, options: LineOptions = {}): void {
    if (points.length < 2) return
    const [first, ...rest] = points
    const dash = options.dash ? `[${n(options.dash)} ${n(options.dash)}] 0 d ` : ''
    this.ops.push(
      `q ${dash}${rgb(options.color ?? '#000000')} RG ${n(options.width ?? 1)} w 1 J 1 j ${n(first[0])} ${n(this.y(first[1]))} m ${rest
        .map(([px, py]) => `${n(px)} ${n(this.y(py))} l`)
        .join(' ')} S Q`,
    )
  }

  /** A filled closed shape (e.g. the area under a line chart). */
  polygon(points: Array<[number, number]>, fill: string): void {
    if (points.length < 3) return
    const [first, ...rest] = points
    this.ops.push(
      `q ${rgb(fill)} rg ${n(first[0])} ${n(this.y(first[1]))} m ${rest.map(([px, py]) => `${n(px)} ${n(this.y(py))} l`).join(' ')} h f Q`,
    )
  }

  circle(cx: number, cy: number, r: number, fill: string): void {
    this.rect(cx - r, cy - r, r * 2, r * 2, { fill, radius: r })
  }

  /** The colour settings and the painting operator for a shape, or null when it has neither fill nor stroke. */
  private paint(options: ShapeOptions): { colours: string; op: 'B' | 'f' | 'S' } | null {
    const parts: string[] = []
    if (options.fill) parts.push(`${rgb(options.fill)} rg`)
    if (options.stroke) parts.push(`${rgb(options.stroke)} RG ${n(options.lineWidth ?? 1)} w`)
    if (parts.length === 0) return null
    return { colours: parts.join(' '), op: options.fill && options.stroke ? 'B' : options.fill ? 'f' : 'S' }
  }

  /** The finished file. */
  toBytes(now: Date = new Date()): Uint8Array<ArrayBuffer> {
    if (this.pages.length === 0) this.addPage()

    const chunks: Buffer[] = []
    const offsets: number[] = []
    let length = 0
    const write = (part: string | Buffer) => {
      const buf = typeof part === 'string' ? Buffer.from(part, 'latin1') : part
      chunks.push(buf)
      length += buf.length
    }
    const object = (id: number, body: string | Buffer[]) => {
      offsets[id] = length
      write(`${id} 0 obj\n`)
      if (typeof body === 'string') write(body)
      else body.forEach(write)
      write('\nendobj\n')
    }

    // 1 catalog, 2 pages, 3–4 fonts, 5 info, then a page + content pair per page.
    const pageIds = this.pages.map((_, i) => 6 + i * 2)
    write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
    object(1, '<< /Type /Catalog /Pages 2 0 R >>')
    object(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`)
    object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    const info = [
      this.info.title ? `/Title ${utf16Hex(this.info.title)}` : '',
      this.info.author ? `/Author ${utf16Hex(this.info.author)}` : '',
      this.info.subject ? `/Subject ${utf16Hex(this.info.subject)}` : '',
      `/Producer ${utf16Hex('ITB Insight admin')}`,
      `/CreationDate ${pdfDate(now)}`,
    ]
      .filter(Boolean)
      .join(' ')
    object(5, `<< ${info} >>`)

    this.pages.forEach((ops, i) => {
      const pageId = pageIds[i]
      const contentId = pageId + 1
      object(
        pageId,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(this.width)} ${n(this.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
      )
      const raw = Buffer.from(ops.join('\n'), 'latin1')
      const data = this.compress ? deflateSync(raw) : raw
      object(contentId, [
        Buffer.from(`<< /Length ${data.length}${this.compress ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, 'latin1'),
        data,
        Buffer.from('\nendstream', 'latin1'),
      ])
    })

    const size = 6 + this.pages.length * 2
    const xref = length
    write(`xref\n0 ${size}\n0000000000 65535 f \n`)
    for (let id = 1; id < size; id += 1) write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
    write(`trailer\n<< /Size ${size} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

    const out = new Uint8Array(new ArrayBuffer(length))
    let at = 0
    for (const chunk of chunks) {
      out.set(chunk, at)
      at += chunk.length
    }
    return out
  }
}
