// A table of plain values as a CSV file. Apart from utils/spreadsheetFile.ts,
// which also writes Excel workbooks and needs fflate for it: the staff app
// exports CSV only and does not ship that package.

export type SheetCell = string | number | null | undefined

/**
 * A CSV cell. A value that starts like a formula is prefixed with an
 * apostrophe, so a name such as "=HYPERLINK(…)" typed into a record stays
 * text when the file is opened in a spreadsheet.
 */
function csvCell(value: SheetCell): string {
  if (value === null || value === undefined) return ''
  let s = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** UTF-8 with a byte-order mark: without it Excel reads "Íñigo" as "ÃÂ­Ã±igo". */
export function sheetCsv(rows: SheetCell[][]): Blob {
  const text = rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
  return new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' })
}
