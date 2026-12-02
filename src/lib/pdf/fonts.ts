/**
 * The two fonts the report PDFs use: Helvetica and Helvetica-Bold, two of the 14 standard PDF
 * fonts every viewer has, so nothing is embedded. Text is encoded as WinAnsi (Windows-1252).
 *
 * Widths are the Adobe Core14 AFM metrics in 1/1000 em, for measuring and wrapping text.
 */

export type FontStyle = 'regular' | 'bold'

// Character widths for codes 32 (space) to 126 (~).
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space–/
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, // 0–9
  278, 278, 584, 584, 584, 556, 1015, // :–@
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, // A–M
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, // N–Z
  278, 278, 278, 469, 556, 333, // [–`
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, // a–m
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, // n–z
  334, 260, 334, 584, // {–~
]

const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  333, 278, 333, 584, 556, 333,
  556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889,
  611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
  389, 280, 389, 584,
]

/** Windows-1252 bytes 0x80–0x9F that hold characters Unicode keeps elsewhere. */
const CP1252: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  '„': 0x84,
  '…': 0x85,
  '‰': 0x89,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '™': 0x99,
}

/** Widths of the non-ASCII bytes we write (anything else above 0x7F counts as 556). */
const HIGH_WIDTHS: Record<number, [number, number]> = {
  0x85: [1000, 1000],
  0x91: [222, 278],
  0x92: [222, 278],
  0x93: [333, 500],
  0x94: [333, 500],
  0x95: [350, 350],
  0x96: [556, 556],
  0x97: [1000, 1000],
  0xa0: [278, 278],
  0xb0: [400, 400],
  0xb1: [584, 584],
  0xb7: [278, 278],
  0xd7: [584, 584],
}

/** Characters outside Windows-1252 that have a readable stand-in. */
const SUBSTITUTES: Record<string, string> = {
  '→': '->',
  '←': '<-',
  '↑': '^',
  '↓': 'v',
  '≥': '>=',
  '≤': '<=',
  '≈': '~',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  '​': '',
  '﻿': '',
}

/** Text as WinAnsi bytes; characters with no WinAnsi form become "?". */
export function encodeWinAnsi(text: string): number[] {
  const bytes: number[] = []
  for (const raw of text.normalize('NFC')) {
    const ch = SUBSTITUTES[raw] ?? raw
    for (const c of ch) {
      const code = c.codePointAt(0) ?? 63
      if (code === 0x09 || code === 0x0a || code === 0x0d) bytes.push(32)
      else if (code >= 32 && code <= 126) bytes.push(code)
      else if (CP1252[c] !== undefined) bytes.push(CP1252[c])
      else if (code >= 0xa0 && code <= 0xff) bytes.push(code)
      else bytes.push(63)
    }
  }
  return bytes
}

function byteWidth(byte: number, style: FontStyle): number {
  if (byte >= 32 && byte <= 126) return (style === 'bold' ? BOLD : REGULAR)[byte - 32]
  const high = HIGH_WIDTHS[byte]
  if (high) return style === 'bold' ? high[1] : high[0]
  return 556
}

/** Width of `text` in points at `size`. */
export function textWidth(text: string, size: number, style: FontStyle = 'regular'): number {
  let units = 0
  for (const byte of encodeWinAnsi(text)) units += byteWidth(byte, style)
  return (units * size) / 1000
}
