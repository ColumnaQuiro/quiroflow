import { describe, it, expect } from 'vitest'
import { sheetCsv } from '../../utils/sheetCsv'
import { sheetXlsx } from '../../utils/spreadsheetFile'

// The automation audience export writes its own .xlsx (utils/spreadsheetFile.ts).
// Read back with the same library the patient importer reads spreadsheets
// with, so a file this app writes is one it -- and Excel -- can open.

describe('spreadsheet files', () => {
  it('writes an .xlsx that reads back cell for cell', async () => {
    const { default: readXlsxFile } = await import('read-excel-file/node')
    const rows = [
      ['Nombre', 'Email', 'Saldo'],
      ['Íñigo Prueba & Cía <test>', 'inigo@example.com', 12.5],
      ['Ana', null, -3],
    ]
    const blob = await sheetXlsx(rows, 'Pacientes: grupo/1')
    const buffer = Buffer.from(await blob.arrayBuffer())
    const sheets = (await readXlsxFile(buffer)) as unknown as { data: unknown[][] }[]
    expect(sheets).toHaveLength(1)
    expect(sheets[0]!.data).toEqual([
      ['Nombre', 'Email', 'Saldo'],
      ['Íñigo Prueba & Cía <test>', 'inigo@example.com', 12.5],
      ['Ana', null, -3],
    ])
  })

  it('writes a CSV Excel reads as UTF-8, with formulas kept as text', async () => {
    const bytes = new Uint8Array(await sheetCsv([
      ['Nombre', 'Notas'],
      ['=HYPERLINK("x")', 'a, b'],
    ]).arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.slice(3))).toBe('Nombre,Notas\r\n"\'=HYPERLINK(""x"")","a, b"')
  })
})
