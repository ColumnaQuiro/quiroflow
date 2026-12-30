import { eurPlain } from './gestoriaExport'
import { practiceHubInvoicePdfReference } from './practicehubWebPages'

// What a clinic invoiced in the program it used BEFORE QuiroFlow, for the
// reports that list facturas (Informes › Facturas emitidas and Gestoría).
//
// Those reports read `facturas`, which is what QuiroFlow issued. A clinic that
// changed program in the middle of a quarter has the first part of it only in
// what an importer brought, and that stays apart: another numbering, no tax
// breakdown on record, and never a row in `facturas` or `factura_records`,
// which are the VERI*FACTU chain.
//
// IMPORTED_SOURCES is the whole rule, one entry per sort of row an importer
// writes: which program it is from, how its original number reads, and whether
// it was a FACTURA there or only a charge. **A new importer adds its entry
// here and nothing else.** A row no entry knows (the public API's history
// receipts, for one) is a charge from "another program": calling something a
// factura has to be decided, never assumed.
//
// Pure: server/utils/importedInvoices.ts reads the rows.

export type ImportedKind = 'factura' | 'cargo'

/** An imported row as stored: `invoices`, or the note an invoice came in as. */
export interface ImportedRecord {
  id: string
  /** external_reference */
  reference: string
  /** invoices.invoice_number; null for a note. */
  number: string | null
  /** The note's text; null for an `invoices` row. */
  note: string | null
  /** The day it was issued there (created_at: every importer keeps it). */
  issued_at: string
  /** Null for a note: its amount is in the text. */
  amount_cents: number | null
  voided: boolean
  is_refund: boolean
  patient_id: string
  patient: string
}

export interface ImportedContext {
  /** Printed number less API id on this clinic's PracticeHub invoices; null when no original says. */
  practiceHubOffset: number | null
  timeZone: string
}

interface Described {
  /** The number as the other program printed it, or the nearest there is. */
  number: string
  /** False when the printed number is not on record and `number` is QuiroFlow's stand-in. */
  numberKnown?: boolean
  /** When the amount is in the note. */
  amountCents?: number
  /** The IVA the original states, when it came across ("21 %"). */
  statedVat?: string | null
}

export interface ImportedSource {
  key: string
  /** The program's name; null for "another program". */
  program: string | null
  kind: ImportedKind
  /** Where the importer put it. */
  table: 'invoices' | 'contact_log'
  /** Every external_reference of this source starts with it. */
  prefix: string
  /** Narrower than the prefix, when one prefix holds two sorts of row. */
  matches?: (r: Pick<ImportedRecord, 'reference' | 'number'>) => boolean
  /** Null when the row cannot be read (a note somebody rewrote). */
  describe: (r: ImportedRecord, ctx: ImportedContext) => Described | null
  /** Money given back, stored as a positive charge: it subtracts. */
  isRefund?: boolean
  /** Where the original PDFs are in patient_files, for a program whose originals are imported. */
  original?: { prefix: string; reference: (r: Pick<ImportedRecord, 'reference'>) => string | null }
}

const without = (prefix: string) => (r: ImportedRecord): Described => ({ number: (r.number ?? r.reference).replace(prefix, '') })
const phId = (reference: string) => reference.match(/^phinv-(\d+)$/)?.[1] ?? null

export const IMPORTED_SOURCES: ImportedSource[] = [
  // PracticeHub raises an invoice per visit, numbered and handed to the
  // patient as a PDF. PHI-N carries the id its API gives; the number PRINTED
  // runs ahead of it by a constant per clinic (practiceHubInvoiceNumberOffset).
  {
    key: 'practicehub', program: 'PracticeHub', kind: 'factura', table: 'invoices', prefix: 'phinv-',
    describe: (r, ctx) => {
      const id = phId(r.reference)
      return id && ctx.practiceHubOffset !== null
        ? { number: `INV-${Number(id) + ctx.practiceHubOffset}` }
        : { number: r.number ?? r.reference, numberKnown: false }
    },
    original: { prefix: practiceHubInvoicePdfReference(''), reference: (r) => { const id = phId(r.reference); return id ? practiceHubInvoicePdfReference(id) : null } },
  },
  // Quirocitas numbers an invoice only when the clinic issues one: that visit
  // is QC-12/2026. A visit it issued none for is QC-V<id>, a charge the
  // importer raised for what the visit was worth.
  {
    key: 'quirocitas', program: 'Quirocitas', kind: 'factura', table: 'invoices', prefix: 'QC-inv-',
    matches: (r) => !(r.number ?? '').startsWith('QC-V'),
    describe: without('QC-'),
  },
  { key: 'quirocitas-visit', program: 'Quirocitas', kind: 'cargo', table: 'invoices', prefix: 'QC-inv-', describe: without('QC-') },
  // The invoices for a bono sale. They are not in `invoices` (a bono is
  // charged visit by visit here, so a charge for the sale would bill the
  // patient twice) but as a note with all their details. They were issued all
  // the same, and without them the period would come up short.
  { key: 'quirocitas-bono', program: 'Quirocitas', kind: 'factura', table: 'contact_log', prefix: 'QC-factura-', describe: (r, ctx) => readQuirocitasInvoiceNote(r.note, r.issued_at, ctx.timeZone) },
  // GoHighLevel's invoices, drafts and voided ones left out by the importer.
  // A payment with no invoice (a payment link) gets a receipt of ours: QHV-.
  { key: 'quirohiro', program: 'QuiroHiro', kind: 'factura', table: 'invoices', prefix: 'QH-inv-', describe: without('QHI-') },
  { key: 'quirohiro-sale', program: 'QuiroHiro', kind: 'cargo', table: 'invoices', prefix: 'QH-sale-', describe: without('QHV-') },
  // A Mindbody sale is a till sale: its id, not an invoice number.
  { key: 'mindbody', program: 'Mindbody', kind: 'cargo', table: 'invoices', prefix: 'MB-', describe: without('MBS-') },
  // An Organízate payment, or a debt, each with a charge raised by the importer.
  // The invoices Organízate issued are not imported, so none of these is one.
  { key: 'organizate', program: 'Organízate', kind: 'cargo', table: 'invoices', prefix: 'OZ-', describe: without('OZ-') },
  // CPM's account movements. Its own invoices (MFACTURAS, 2016-2022) are not
  // imported (scripts/cpm/rows.ts), so none of these is one.
  { key: 'cpm', program: 'CPM', kind: 'cargo', table: 'invoices', prefix: 'CPM-cargo-', describe: without('CPM-') },
  { key: 'cpm-refund', program: 'CPM', kind: 'cargo', table: 'invoices', prefix: 'CPM-devol-', isRefund: true, describe: without('CPM-') },
]

const OTHER: ImportedSource = { key: 'other', program: null, kind: 'cargo', table: 'invoices', prefix: '', describe: (r) => ({ number: r.number ?? r.reference }) }

/** What an imported row is. First entry that fits; a charge from another program when none does. */
export function importedSourceOf(r: Pick<ImportedRecord, 'reference' | 'number'>): ImportedSource {
  return IMPORTED_SOURCES.find((s) => r.reference.startsWith(s.prefix) && (s.matches?.(r) ?? true)) ?? OTHER
}

/** The references of the invoices that came in as notes. */
export const IMPORTED_NOTE_PREFIXES = IMPORTED_SOURCES.filter((s) => s.table === 'contact_log').map((s) => s.prefix)
/** The references of the stored originals. */
export const IMPORTED_ORIGINAL_PREFIXES = IMPORTED_SOURCES.flatMap((s) => (s.original ? [s.original.prefix] : []))

/**
 * The invoice in the note quirocitasLedgerRows writes:
 *
 *   [Factura Quirocitas 12/2026] 2026-02-03
 *   …name, address, concept…
 *   IVA 0% · IRPF 0% · Total 380.00 €
 *
 * The year is blank on most, and is then the invoice's own, as it is for the
 * ones that came in as a visit's charge. Null when it no longer reads so.
 */
export function readQuirocitasInvoiceNote(note: string | null, issuedAt: string, timeZone: string): Described | null {
  const number = note?.match(/^\[Factura Quirocitas ([^/\]]+)\/([^\]]*)\]/)
  const totals = note?.match(/IVA ([^%\n]*)% · IRPF [^%\n]*% · Total ([^€\n]+?) €\s*$/)
  const amountCents = totals ? euroCents(totals[2]!) : null
  if (!number || amountCents === null) return null
  const vat = totals![1]!.trim()
  return { number: `${number[1]!.trim()}/${number[2]!.trim() || localDay(issuedAt, timeZone).slice(0, 4)}`, amountCents, statedVat: vat ? `${vat} %` : null }
}

/** "380.00", "380,00", "1.380,00", "1,380.00" in cents: the last separator followed by one or two digits is the decimal one. */
function euroCents(text: string): number | null {
  const m = text.trim().match(/^(-?)([\d.,]*?)(?:[.,](\d{1,2}))?$/)
  const whole = m?.[2]?.replace(/[.,]/g, '') ?? ''
  if (!m || (!whole && !m[3])) return null
  const cents = Number(whole || 0) * 100 + Number((m[3] ?? '').padEnd(2, '0'))
  return m[1] ? -cents : cents
}

const localDay = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone })

/** Printed number less API id, from any stored original: "Factura INV-116 …" filed as PH-invoice-pdf-1 is 115. */
export function practiceHubOffsetFromOriginal(file: { external_reference: string | null; file_name: string | null } | null | undefined): number | null {
  const id = file?.external_reference?.match(/^PH-invoice-pdf-(\d+)$/)?.[1]
  const printed = file?.file_name?.match(/^Factura INV-(\d+) /)?.[1]
  return id && printed ? Number(printed) - Number(id) : null
}

export interface ImportedFile { id: string; external_reference: string; storage_path: string; size_bytes: number | null }

/** One line of a block. */
export interface ImportedRow {
  id: string
  number: string
  numberKnown: boolean
  issued_at: string
  patient_id: string
  patient: string
  /** What it adds to the total: negative for a refund, 0 once voided. */
  cents: number
  refund: boolean
  voided: boolean
  statedVat: string | null
  /** The stored original, when there is one. */
  file: ImportedFile | null
}

export interface ImportedBlock {
  key: string
  program: string | null
  kind: ImportedKind
  /** Newest first. */
  rows: ImportedRow[]
  count: number
  refunds: number
  totalCents: number
  /** Originals missing, or null when this program's are not imported. */
  withoutOriginal: number | null
  /** Rows whose printed number is not on record. */
  numbersUnknown: number
  /** Invoices found whose details no longer read: in no total. */
  unread: number
}

/** A block without its rows, for a page that only sums it. */
export type ImportedBlockSummary = Omit<ImportedBlock, 'rows'>

/** The period's imported rows, one block per program and sort: facturas first, then charges. */
export function importedBlocks(records: ImportedRecord[], files: ImportedFile[], ctx: ImportedContext): ImportedBlock[] {
  const fileOf = new Map(files.map((f) => [f.external_reference, f]))
  const blocks = new Map<string, ImportedBlock>()
  // An invoice can be both a visit's charge and a note, when the ledger gave
  // the visit a value only on a later import. The charge is read first and wins.
  const seen = new Set<string>()
  const ordered = [...records].sort((a, b) => Number(a.note !== null) - Number(b.note !== null))
  for (const r of ordered) {
    const source = importedSourceOf(r)
    const key = `${source.program ?? 'other'}:${source.kind}`
    const block = blocks.get(key) ?? { key, program: source.program, kind: source.kind, rows: [], count: 0, refunds: 0, totalCents: 0, withoutOriginal: null, numbersUnknown: 0, unread: 0 }
    const d = source.describe(r, ctx)
    if (!d) {
      block.unread++
      blocks.set(key, block)
      continue
    }
    const same = `${key}|${r.patient_id}|${localDay(r.issued_at, ctx.timeZone)}|${d.number}`
    if (r.note !== null && seen.has(same)) continue
    seen.add(same)

    const amount = d.amountCents ?? r.amount_cents ?? 0
    const refund = !!source.isRefund || r.is_refund || amount < 0
    const cents = r.voided ? 0 : refund ? -Math.abs(amount) : amount
    const reference = source.original?.reference(r) ?? null
    const file = reference ? (fileOf.get(reference) ?? null) : null
    block.rows.push({ id: r.id, number: d.number, numberKnown: d.numberKnown ?? true, issued_at: r.issued_at, patient_id: r.patient_id, patient: r.patient, cents, refund, voided: r.voided, statedVat: d.statedVat ?? null, file })
    block.count++
    block.totalCents += cents
    if (refund) block.refunds++
    if (d.numberKnown === false) block.numbersUnknown++
    if (source.original) block.withoutOriginal = (block.withoutOriginal ?? 0) + (file ? 0 : 1)
    blocks.set(key, block)
  }
  for (const b of blocks.values()) b.rows.sort((x, y) => y.issued_at.localeCompare(x.issued_at) || y.number.localeCompare(x.number, 'es', { numeric: true }) || x.id.localeCompare(y.id))
  return [...blocks.values()].sort((a, b) => Number(a.kind === 'cargo') - Number(b.kind === 'cargo') || (a.program ?? '~').localeCompare(b.program ?? '~'))
}

export function importedBlockSummary({ rows: _rows, ...summary }: ImportedBlock): ImportedBlockSummary {
  return summary
}

/** The blocks of one sort as a CSV's rows, oldest first. The columns say what is on record: no base, no cuota, and IVA only where the original states it. */
export function importedCsvRows(blocks: ImportedBlock[], timeZone: string): Record<string, string>[] {
  return blocks.flatMap((b) => [...b.rows].reverse().map((r) => ({
    Programa: b.program ?? 'Otro programa',
    Tipo: r.refund ? 'Devolución' : b.kind === 'factura' ? 'Factura' : 'Cargo (no es factura)',
    'Número original': r.numberKnown ? r.number : '',
    Fecha: new Date(r.issued_at).toLocaleDateString('es-ES', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }),
    Paciente: r.patient,
    Estado: r.voided ? 'Anulada' : '',
    Importe: eurPlain(r.cents),
    'IVA que consta en el original': r.statedVat ?? '',
    'PDF original': b.withoutOriginal === null ? '' : r.file ? 'Sí' : 'No',
    'Número en QuiroFlow': r.numberKnown ? '' : r.number,
  })))
}

export const IMPORTED_CSV_NAMES: Record<ImportedKind, string> = {
  factura: 'facturas-programa-anterior.csv',
  cargo: 'cargos-importados.csv',
}

/** Originals per download: inside a request's time, and its memory (one clinic's average 860 KB each). */
const PART_FILES = 80
const PART_BYTES = 25_000_000
/** What a file whose size was not recorded is taken to weigh. */
const UNKNOWN_BYTES = 200_000

/** The stored originals of the period, oldest first, split into downloads. */
export function importedOriginalParts(blocks: ImportedBlock[]): { name: string; file: ImportedFile }[][] {
  const parts: { name: string; file: ImportedFile }[][] = []
  let bytes = 0
  for (const b of blocks) {
    for (const r of [...b.rows].reverse()) {
      if (!r.file) continue
      const size = r.file.size_bytes ?? UNKNOWN_BYTES
      const last = parts[parts.length - 1]
      const entry = { name: `facturas-originales/${b.program ?? 'otro-programa'}/${r.number.replace(/[^\w.-]+/g, '-')}.pdf`, file: r.file }
      if (!last || last.length >= PART_FILES || bytes + size > PART_BYTES) {
        parts.push([entry])
        bytes = size
      } else {
        last.push(entry)
        bytes += size
      }
    }
  }
  return parts
}
