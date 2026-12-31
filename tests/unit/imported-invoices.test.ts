import { describe, expect, it } from 'vitest'
import {
  importedBlocks,
  importedCsvRows,
  importedOriginalParts,
  importedSourceOf,
  practiceHubOffsetFromOriginal,
  readQuirocitasInvoiceNote,
  type ImportedFile,
  type ImportedRecord,
} from '../../utils/importedInvoices'
import { quirocitasLedgerRows, type QuirocitasSnapshot } from '../../utils/quirocitasRows'

// What each importer's rows are in the reports of facturas
// (utils/importedInvoices.ts). The people are invented.
const TZ = 'Europe/Madrid'
const ctx = { practiceHubOffset: null as number | null, timeZone: TZ }
let n = 0
const row = (reference: string, number: string, over: Partial<ImportedRecord> = {}): ImportedRecord => ({
  id: `id-${++n}`, reference, number, note: null, issued_at: '2026-10-05T10:00:00+00:00', amount_cents: 4500, voided: false, is_refund: false, patient_id: 'p1', patient: 'Ana Prueba', ...over,
})
const note = (reference: string, text: string, over: Partial<ImportedRecord> = {}) => row(reference, '', { number: null, note: text, amount_cents: null, ...over })
const qcNote = (number: string, total: string, vat = '0') => `[Factura Quirocitas ${number}] 2026-10-05\nAna Prueba · NIF 00000000T\nCalle Inventada 1, 08000 Ciudad\nBono de 10 citas\nIVA ${vat}% · IRPF 0% · Total ${total} €`
const file = (id: number, size: number | null = 70_000): ImportedFile => ({ id: `f${id}`, external_reference: `PH-invoice-pdf-${id}`, storage_path: `a/p/ph-invoice-${id}.pdf`, size_bytes: size })

describe('what an imported row was in the program it came from', () => {
  it.each([
    ['PracticeHub invoice', 'phinv-7239', 'PHI-7239', 'PracticeHub', 'factura', 'PHI-7239'],
    ['Quirocitas visit with an invoice', 'QC-inv-5001', 'QC-12/2026', 'Quirocitas', 'factura', '12/2026'],
    ['Quirocitas visit without one', 'QC-inv-5002', 'QC-V5002', 'Quirocitas', 'cargo', 'V5002'],
    ['QuiroHiro invoice', 'QH-inv-64f0', 'QHI-000123', 'QuiroHiro', 'factura', '000123'],
    ['QuiroHiro payment link', 'QH-sale-64f1', 'QHV-ABCD1234', 'QuiroHiro', 'cargo', 'ABCD1234'],
    ['Mindbody sale', 'MB-sale-88', 'MBS-88', 'Mindbody', 'cargo', '88'],
    ['Organízate payment', 'OZ-charge-77', 'OZ-77', 'Organízate', 'cargo', '77'],
    ['CPM charge', 'CPM-cargo-9', 'CPM-9', 'CPM', 'cargo', '9'],
    ['CPM money given back', 'CPM-devol-10', 'CPM-10-D', 'CPM', 'cargo', '10-D'],
    ['the public API', 'erp-77', 'R-77', null, 'cargo', 'R-77'],
  ])('%s', (_what, reference, number, program, kind, shown) => {
    const source = importedSourceOf({ reference, number })
    expect([source.program, source.kind]).toEqual([program, kind])
    expect(source.describe(row(reference, number), ctx)?.number).toBe(shown)
  })

  it('shows the number PracticeHub printed, which is not the id it is stored under', () => {
    const practiceHubOffset = practiceHubOffsetFromOriginal({ external_reference: 'PH-invoice-pdf-1', file_name: 'Factura INV-116 2026-03-05 (original PracticeHub).pdf' })
    expect(practiceHubOffset).toBe(115)
    const [block] = importedBlocks([row('phinv-3', 'PHI-3')], [], { ...ctx, practiceHubOffset })
    expect(block!.rows[0]).toMatchObject({ number: 'INV-118', numberKnown: true })
    expect(block!.numbersUnknown).toBe(0)
  })

  it('says so when the printed number is not known', () => {
    expect(practiceHubOffsetFromOriginal({ external_reference: 'PH-invoice-pdf-1', file_name: 'renamed.pdf' })).toBeNull()
    expect(practiceHubOffsetFromOriginal(null)).toBeNull()
    const [block] = importedBlocks([row('phinv-3', 'PHI-3')], [], ctx)
    expect(block!.numbersUnknown).toBe(1)
    expect(importedCsvRows([block!], TZ)[0]).toMatchObject({ 'Número original': '', 'Número en QuiroFlow': 'PHI-3' })
  })
})

describe('the Quirocitas invoices that came in as notes', () => {
  it('reads number, amount and the IVA stated, with the year from the date when blank', () => {
    expect(readQuirocitasInvoiceNote(qcNote('12/2026', '380.00'), '2026-10-05T10:00:00Z', TZ)).toEqual({ number: '12/2026', amountCents: 38000, statedVat: '0 %' })
    // 31 Dec 23:30 UTC is already 2026 in Madrid.
    expect(readQuirocitasInvoiceNote(qcNote('7/', '45.5', '21'), '2025-12-31T23:30:00Z', TZ)).toEqual({ number: '7/2026', amountCents: 4550, statedVat: '21 %' })
  })

  it.each([['380.00', 38000], ['380,00', 38000], ['380', 38000], ['1.380,00', 138000], ['1,380.00', 138000], ['1.380', 138000], ['0.00', 0], ['-45.00', -4500]])('reads %s €', (text, cents) => {
    expect(readQuirocitasInvoiceNote(qcNote('1/2026', text), '2026-10-05T10:00:00Z', TZ)?.amountCents).toBe(cents)
  })

  it('counts one that no longer reads instead of dropping it unsaid', () => {
    const [block] = importedBlocks([note('QC-factura-pb1', 'llamar mañana'), note('QC-factura-pb2', qcNote('2/2026', '100.00'))], [], ctx)
    expect(block).toMatchObject({ count: 1, unread: 1, totalCents: 10000 })
  })

  it('reads what the importer writes', () => {
    const invoice = { number: '31', year: null, date: '05-10-2026', name: 'Ana Prueba', nif: '00000000T', address: 'Calle Inventada 1', postcode: '08000', city: 'Ciudad', concept: 'Bono de 10 citas', vat: '0', irpf: '0', total: '380.00', citaId: null, bonoPaymentId: '9' }
    const s = {
      patients: { 101: { list: { id: '101', name: 'Ana Prueba' }, ficha: { id: '101', name: 'Ana Prueba', appointments: [], bonos: [], invoiceLinks: [] }, history: { visits: [], tests: [] }, invoices: [invoice] } },
      ledger: [{ month: '2026-10', date: '05/10/2026', name: 'Ana Prueba', note: 'Bono', isNew: false, usedBono: false, cash: null, card: 380, transfer: null, debt: null, value: null, citaId: null, bonoPaymentId: '9' }],
      list: [{ id: '101', name: 'Ana Prueba', phones: [] }],
    } as unknown as QuirocitasSnapshot
    const { invoiceNotes } = quirocitasLedgerRows(s, new Map(), TZ)
    expect(invoiceNotes).toHaveLength(1)
    const [written] = invoiceNotes
    expect(readQuirocitasInvoiceNote(written!.note, written!.at!, TZ)).toEqual({ number: '31/2026', amountCents: 38000, statedVat: '0 %' })
  })

  it('does not count twice one that is also a visit’s charge', () => {
    const blocks = importedBlocks([
      note('QC-factura-c5001', qcNote('12/2026', '45.00')),
      row('QC-inv-5001', 'QC-12/2026'),
      // The same number for somebody else is another invoice: Quirocitas repeats them.
      note('QC-factura-c5002', qcNote('12/2026', '45.00'), { patient_id: 'p2' }),
    ], [], ctx)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({ count: 2, totalCents: 9000 })
  })
})

describe('the blocks', () => {
  it('keeps programs apart, and facturas from charges, facturas first', () => {
    const blocks = importedBlocks([row('CPM-cargo-1', 'CPM-1'), row('QC-inv-2', 'QC-V2'), row('QC-inv-1', 'QC-1/2026'), row('phinv-1', 'PHI-1')], [], ctx)
    expect(blocks.map((b) => b.key)).toEqual(['PracticeHub:factura', 'Quirocitas:factura', 'CPM:cargo', 'Quirocitas:cargo'])
  })

  it('subtracts refunds, however they were stored, and counts nothing for a voided one', () => {
    const [cpm] = importedBlocks([row('CPM-cargo-1', 'CPM-1', { amount_cents: 27000 }), row('CPM-devol-4', 'CPM-4-D', { amount_cents: 10000 })], [], ctx)
    expect(cpm).toMatchObject({ count: 2, refunds: 1, totalCents: 17000 })

    const [ph] = importedBlocks([
      row('phinv-1', 'PHI-1'),
      row('phinv-2', 'PHI-2', { amount_cents: -2000 }),
      row('phinv-3', 'PHI-3', { amount_cents: 1000, is_refund: true }),
      row('phinv-4', 'PHI-4', { voided: true }),
    ], [], ctx)
    expect(ph).toMatchObject({ count: 4, refunds: 2, totalCents: 1500 })
  })

  it('finds each original, and counts the missing only where originals are imported', () => {
    const blocks = importedBlocks([row('phinv-1', 'PHI-1'), row('phinv-2', 'PHI-2'), row('CPM-cargo-1', 'CPM-1')], [file(2), file(99)], ctx)
    expect(blocks.map((b) => b.withoutOriginal)).toEqual([1, null])
    expect(blocks[0]!.rows.filter((r) => r.file).map((r) => r.file!.id)).toEqual(['f2'])
  })

  it('is empty for a clinic that imported nothing', () => {
    expect(importedBlocks([], [], ctx)).toEqual([])
  })

  it('writes the CSV oldest first, without inventing base or IVA', () => {
    const blocks = importedBlocks([row('phinv-2', 'PHI-2', { issued_at: '2026-10-06T10:00:00Z' }), row('phinv-1', 'PHI-1')], [file(1)], { ...ctx, practiceHubOffset: 0 })
    const rows = importedCsvRows(blocks, TZ)
    expect(rows.map((r) => [r['Número original'], r.Fecha, r.Importe, r['PDF original'], r['IVA que consta en el original']])).toEqual([
      ['INV-1', '05/10/2026', '45,00', 'Sí', ''],
      ['INV-2', '06/10/2026', '45,00', 'No', ''],
    ])
    expect(Object.keys(rows[0]!).join(' ')).not.toMatch(/Base|Cuota/)
  })
})

describe('the originals, in parts', () => {
  const blocksOf = (count: number, size: number | null) => importedBlocks(
    Array.from({ length: count }, (_, i) => row(`phinv-${i + 1}`, `PHI-${i + 1}`)), Array.from({ length: count }, (_, i) => file(i + 1, size)), { ...ctx, practiceHubOffset: 115 })

  it('splits by number of files, each once', () => {
    const parts = importedOriginalParts(blocksOf(200, 70_000))
    expect(parts.map((p) => p.length)).toEqual([80, 80, 40])
    expect(new Set(parts.flat().map((e) => e.name)).size).toBe(200)
    expect(parts[0]![0]!.name).toMatch(/^facturas-originales\/PracticeHub\/INV-\d+\.pdf$/)
  })

  it('and by weight, so a clinic with heavy scans does not fill the memory', () => {
    expect(importedOriginalParts(blocksOf(60, 1_000_000)).map((p) => p.length)).toEqual([25, 25, 10])
  })

  it('has none when nothing is stored', () => {
    expect(importedOriginalParts(importedBlocks([row('phinv-1', 'PHI-1')], [], ctx))).toEqual([])
  })
})
