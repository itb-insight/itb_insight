import { inflateSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { hexColor, PdfDocument } from './document'
import { encodeWinAnsi, textWidth } from './fonts'

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')

/** Every "n 0 obj" must start at the offset the xref table gives for it. */
function checkXref(pdf: string) {
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1])
  expect(pdf.slice(start, start + 4)).toBe('xref')
  const [, , count] = /^xref\n(\d+) (\d+)\n/.exec(pdf.slice(start)) ?? []
  const entries = pdf.slice(start).split('\n').slice(3, 2 + Number(count))
  entries.forEach((entry, i) => {
    const offset = Number(entry.slice(0, 10))
    expect(pdf.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true)
  })
  return Number(count)
}

describe('PdfDocument', () => {
  it('writes a well-formed PDF with a correct cross-reference table', () => {
    const doc = new PdfDocument({ info: { title: 'Laporan → uji' } })
    doc.addPage()
    doc.text(40, 40, 'Halo', { size: 12, style: 'bold' })
    doc.rect(40, 50, 100, 20, { fill: '#2d5fd3', radius: 4 })
    doc.addPage()
    doc.polyline(
      [
        [40, 40],
        [80, 60],
        [120, 50],
      ],
      { color: '#d99a00', width: 1.4 },
    )
    const pdf = latin1(doc.toBytes(new Date('2026-12-02T07:00:00Z')))

    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true)
    expect(pdf).toContain('/Count 2')
    expect(pdf).toContain('/CreationDate (D:20261202070000Z)')
    expect(checkXref(pdf)).toBe(6 + 2 * 2)
  })

  it('writes text as WinAnsi hex in the content stream, flipped to PDF coordinates', () => {
    const doc = new PdfDocument({ compress: false })
    doc.text(40, 100, 'Halo – 5%', { size: 10, align: 'left' })
    const pdf = latin1(doc.toBytes())
    // y 100 from the top of an A4 page (841.89 high) is 741.89 from the bottom.
    // H a l o, space, en dash (0x96), space, 5 %
    expect(pdf).toContain('40 741.89 Td <48616C6F2096203525> Tj')
  })

  it('compresses content streams with Flate', () => {
    const doc = new PdfDocument()
    doc.text(10, 10, 'Compressed')
    const bytes = Buffer.from(doc.toBytes())
    const pdf = bytes.toString('latin1')
    expect(pdf).toContain('/Filter /FlateDecode')
    const start = pdf.indexOf('stream\n') + 'stream\n'.length
    const end = pdf.indexOf('\nendstream')
    const content = inflateSync(bytes.subarray(start, end)).toString('latin1')
    expect(content).toContain('/F1 10 Tf')
  })

  it('right-aligns text by its measured width', () => {
    const doc = new PdfDocument({ compress: false })
    doc.text(200, 20, 'AB', { size: 10, align: 'right' })
    // A = 667, B = 667 → 13.34 pt wide at 10 pt.
    expect(latin1(doc.toBytes())).toContain('186.66 821.89 Td')
  })
})

describe('fonts', () => {
  it('maps characters outside WinAnsi to readable stand-ins', () => {
    expect(encodeWinAnsi('a→b ≥ 3')).toEqual([...Buffer.from('a->b >= 3', 'latin1')])
    expect(encodeWinAnsi('é—•')).toEqual([0xe9, 0x97, 0x95])
    expect(encodeWinAnsi('日')).toEqual([63])
  })

  it('measures with the Helvetica metrics', () => {
    expect(textWidth('Hi', 10)).toBeCloseTo(9.44, 2)
    expect(textWidth('Hi', 10, 'bold')).toBeCloseTo(10, 2)
  })

  it('parses colours', () => {
    expect(hexColor('#ff0000')).toEqual([1, 0, 0])
    expect(() => hexColor('red')).toThrow()
  })
})
