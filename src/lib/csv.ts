/**
 * CSV for admin downloads (RFC 4180, every cell quoted).
 *
 * Spreadsheet apps run a text cell that starts with = + - @ tab or CR as a formula, and some cells
 * come from visitors (feedback, team names, page paths). Such text cells get a leading apostrophe.
 * Numbers are written as they are, so a negative number stays a number.
 */

export type CsvCell = string | number | boolean | null | undefined

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""'
  let str = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) str = `'${str}`
  return `"${str.replace(/"/g, '""')}"`
}

export function toCsvRow(cells: readonly unknown[]): string {
  return cells.map(escapeCsvCell).join(',')
}

/**
 * Rows joined with CRLF, with a UTF-8 byte order mark so Excel reads accented characters and
 * symbols (→, ·) correctly when the file is opened by double-click.
 */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return `﻿${rows.map(toCsvRow).join('\r\n')}\r\n`
}
