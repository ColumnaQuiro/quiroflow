import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import {
  IMPORTED_NOTE_PREFIXES,
  IMPORTED_ORIGINAL_PREFIXES,
  importedBlocks,
  practiceHubOffsetFromOriginal,
  type ImportedBlock,
  type ImportedFile,
  type ImportedRecord,
} from '~/utils/importedInvoices'
import { fullNameOf } from '~/utils/people'
import { mapWithConcurrency } from './concurrency'

// The rows utils/importedInvoices.ts sorts into blocks: what a clinic invoiced
// in the program it had before, for a period.
//
// `supabase` is the CALLER's client, so the clinic's own RLS decides whose
// invoices are there. The notes and the stored originals are read with the
// service role and then kept only for patients the caller can see: their own
// policies ask for the Recalls and the documents permission, and somebody who
// has reports and billing but not those would get a list silently short of
// invoices, or be told originals are missing that are not. Those permissions
// stay in charge of the notes and the files themselves.
type Db = SupabaseClient<Database>

const PAGE = 1000
const ID_CHUNK = 150

/**
 * Every row of a period, by the last one read and not by offset: an account
 * can have tens of thousands, and an offset reads all it skips. `build` must
 * return a fresh query each time.
 */
async function readAllSince<T extends { id: string; created_at: string }>(build: () => any): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const last = rows[rows.length - 1]
    let q = build()
    if (last) q = q.or(`created_at.gt."${last.created_at}",and(created_at.eq."${last.created_at}",id.gt.${last.id})`)
    const { data, error } = (await q.order('created_at').order('id').limit(PAGE)) as { data: T[] | null; error: { message: string } | null }
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return rows
  }
}

/** `start` inclusive, `end` exclusive, as ISO instants (startOfLocalDate on the clinic's clock). */
export async function loadImportedInvoices(supabase: Db, service: Db, accountId: string, start: string, end: string, timeZone: string): Promise<ImportedBlock[]> {
  type InvoiceRow = { id: string; created_at: string; invoice_number: string; external_reference: string; total_cents: number; status: string; is_refund: boolean | null; patient_id: string; patients: { first_name: string; last_name: string | null } | null }
  type NoteRow = { id: string; created_at: string; external_reference: string; note: string | null; patient_id: string }
  type FileRow = ImportedFile & { created_at: string }

  const [invoices, noteLists] = await Promise.all([
    readAllSince<InvoiceRow>(() => supabase
      .from('invoices')
      .select('id, created_at, invoice_number, external_reference, total_cents, status, is_refund, patient_id, patients(first_name, last_name)')
      .eq('account_id', accountId)
      .not('external_reference', 'is', null)
      .gte('created_at', start)
      .lt('created_at', end)),
    Promise.all(IMPORTED_NOTE_PREFIXES.map((prefix) => readAllSince<NoteRow>(() => service
      .from('contact_log')
      .select('id, created_at, external_reference, note, patient_id')
      .eq('account_id', accountId)
      .like('external_reference', `${prefix}%`)
      .gte('created_at', start)
      .lt('created_at', end)))),
  ])
  const notes = noteLists.flat()
  if (!invoices.length && !notes.length) return []

  // Whose notes the caller may see, and their names.
  const ids = [...new Set(notes.map((n) => n.patient_id))]
  const chunks = Array.from({ length: Math.ceil(ids.length / ID_CHUNK) }, (_, i) => ids.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK))
  const names = new Map<string, string>()
  await mapWithConcurrency(chunks, 4, async (chunk) => {
    const { data, error } = await supabase.from('patients').select('id, first_name, last_name').eq('account_id', accountId).in('id', chunk)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    for (const p of data ?? []) names.set(p.id, fullNameOf(p))
  })

  const records: ImportedRecord[] = [
    ...invoices.map((i) => ({ id: i.id, reference: i.external_reference, number: i.invoice_number, note: null, issued_at: i.created_at, amount_cents: i.total_cents, voided: i.status === 'void', is_refund: !!i.is_refund, patient_id: i.patient_id, patient: fullNameOf(i.patients) })),
    ...notes.filter((n) => names.has(n.patient_id)).map((n) => ({ id: n.id, reference: n.external_reference, number: null, note: n.note ?? '', issued_at: n.created_at, amount_cents: null, voided: false, is_refund: false, patient_id: n.patient_id, patient: names.get(n.patient_id)! })),
  ]

  // The originals, filed under the day of their invoice (practicehubInvoicePdfs.ts), so the same period finds them.
  const files = (await Promise.all(IMPORTED_ORIGINAL_PREFIXES.map((prefix) => readAllSince<FileRow>(() => service
    .from('patient_files')
    .select('id, created_at, external_reference, storage_path, size_bytes')
    .eq('account_id', accountId)
    .like('external_reference', `${prefix}%`)
    .not('storage_path', 'is', null)
    .gte('created_at', start)
    .lt('created_at', end))))).flat()
  // Any PracticeHub original of the clinic's says how its printed numbers run.
  const { data: sample, error } = await service.from('patient_files').select('external_reference, file_name').eq('account_id', accountId).like('external_reference', 'PH-invoice-pdf-%').like('file_name', 'Factura INV-%').limit(1).maybeSingle()
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return importedBlocks(records, files, { practiceHubOffset: practiceHubOffsetFromOriginal(sample), timeZone })
}
