import { describe, expect, it } from 'vitest'

import { escapeCsvCell, toCsv, toCsvRow } from './csv'

describe('csv', () => {
  it('quotes every cell and doubles inner quotes', () => {
    expect(toCsvRow(['a', 'say "hi"', 3, null, undefined])).toBe('"a","say ""hi""","3","",""')
  })

  it('neutralizes text that a spreadsheet would run as a formula', () => {
    for (const text of ['=SUM(A1)', '+62812', '-1+1', '@cmd', '\tx', '\rx']) {
      expect(escapeCsvCell(text).startsWith(`"'`)).toBe(true)
    }
  })

  it('keeps negative numbers as numbers', () => {
    expect(escapeCsvCell(-5)).toBe('"-5"')
  })

  it('starts with a byte order mark and uses CRLF rows', () => {
    const csv = toCsv([['a', 'b'], ['→', 1]])
    expect(csv.startsWith('﻿"a","b"\r\n')).toBe(true)
    expect(csv.endsWith('"→","1"\r\n')).toBe(true)
  })
})
