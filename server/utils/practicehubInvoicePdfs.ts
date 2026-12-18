// The job that brings each imported PracticeHub invoice's original across: the
// PDF PracticeHub's Print button gives, the document the patient was handed,
// filed with the patient beside the invoice the Ledger step imported.
//
// Why it exists: the Ledger step copies an invoice's figures, and QuiroFlow
// can print its own receipt from them, but that is not the invoice that was
// issued. A copy of every invoice issued has to be kept for years, and once a
// clinic leaves PracticeHub its originals are gone. Its API has no PDF, so
// this signs in to the website, exactly as the signed-forms job does
// (server/utils/practicehubFormPdfs.ts, whose sign-in, session and code step
// it shares).
//
// What a run does, in windows of the invoice list counted from the oldest
// invoice (server/utils/practicehubWeb.ts says why from that end):
//   1. reads the next window of PracticeHub's invoice list;
//   2. finds each invoice here by its number. The Ledger step stores the
//      invoice PracticeHub's API calls N as PHI-N, but the number PRINTED on
//      it is N plus a constant per clinic -- 0 for one whose numbering started
//      at 1, 115 for one that started at 116 -- which nothing names, so it is
//      read off the window's invoices (practiceHubInvoiceNumberOffset);
//   3. checks it is the same invoice before filing anything: the same day,
//      the same amount and the same patient's name. A PDF filed against the
//      wrong patient would hand one person's invoice to another, so anything
//      that disagrees is counted and left alone, never filed;
//   4. downloads the PDF (about half a second) and stores it as a file on the
//      invoice's patient, under PH-invoice-pdf-<N>, beside PHI-<N>, which is
//      how the invoice's own page finds it. Its file name keeps the number
//      printed on it.
//
// Measured on a clinic with 7,241 invoices: a 41 KB PDF each, about 290 MB in
// all. Resumable and safe to run twice in the same ways as the forms job: an
// original already stored is skipped without a download, the storage key is
// fixed per invoice, and patient_files is unique on (account,
// external_reference).
import type { SupabaseClient } from '@supabase/supabase-js'
import { compressPatientFile } from '~/server/utils/compressPatientFile'
import { practiceHubWebJobStalled } from '~/server/utils/practicehubWebChain'
import type { Database } from '~/types/database.types'
import { getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { loadFormsJob, saveFormsJob } from '~/server/utils/practicehubFormPdfs'
import { PracticeHubCodeNeeded, practiceHubWebClientFor } from '~/server/utils/practicehubWeb'
import { practiceHubInvoiceNumber } from '~/utils/practicehubImport/ledger'
import {
  practiceHubInvoiceDay,
  practiceHubInvoiceNumberOffset,
  practiceHubInvoicePdfReference,
  samePracticeHubInvoice,
  type PracticeHubImportedInvoice,
  type PracticeHubInvoiceListing,
} from '~/utils/practicehubWebPages'

type Admin = SupabaseClient<Database>

export interface PracticeHubInvoicesJob {
  /** As the forms job: needs_code means PracticeHub wants a verification code before it will sign the import in again. */
  status: 'idle' | 'running' | 'needs_code' | 'stopped' | 'failed' | 'done'
  /** Invoices dealt with, counted from the oldest in PracticeHub's list. */
  cursor: number
  /** Invoices in PracticeHub's list, voided ones included. */
  total: number
  /** Originals stored by this job since it was started. */
  stored: number
  /** Invoices PracticeHub lists whose number is not imported here: the Ledger step has not brought them. */
  notHere: number
  /** Imported here under that number, but the day, amount or patient disagree, so nothing was filed. */
  mismatched: number
  /** Up to a few "PHI-N" that disagreed, with the number printed on it when that differs, so someone can look at one. */
  mismatchExamples: string[]
  /** Invoices whose PDF could not be fetched or stored; a later start retries them. */
  failed: number
  /** Printed number less API id, as last read off the invoices; null until one window has said. */
  numberOffset: number | null
  error: string | null
  leaseUntil: number
  stalls: number
  startedAt: string | null
  updatedAt: string | null
}

export const EMPTY_INVOICES_JOB: PracticeHubInvoicesJob = {
  status: 'idle', cursor: 0, total: 0, stored: 0, notHere: 0, mismatched: 0, mismatchExamples: [], failed: 0, numberOffset: null, error: null,
  leaseUntil: 0, stalls: 0, startedAt: null, updatedAt: null,
}

const DAY_MS = 86_400_000
// Days either side of a window's middle day whose invoices are read to learn
// the numbering from. Not the window's whole span: a window of 100 is in
// number order, and a clinic that raises a batch of back-dated invoices puts
// rows from a year or two earlier among this month's -- one window of a real
// clinic's list ran from Jul 2024 to Apr 2026, 2,525 invoices to read. Around
// the middle it was at most 182 in every window, and still decided by at
// least 26 votes.
const VOTE_DAYS = 14

/**
 * The invoices imported here around the days a window of the list covers, to
 * read the clinic's numbering off (practiceHubInvoiceNumberOffset). Rows
 * outside it simply do not vote.
 */
async function importedAround(admin: Admin, accountId: string, rows: PracticeHubInvoiceListing[]): Promise<PracticeHubImportedInvoice[]> {
  const days = rows.flatMap((r) => (r.number !== null && r.day ? [r.day] : [])).sort()
  if (days.length === 0) return []
  const middle = Date.parse(`${days[Math.floor(days.length / 2)]}T00:00:00Z`)
  const from = new Date(middle - VOTE_DAYS * DAY_MS).toISOString()
  const to = new Date(middle + (VOTE_DAYS + 1) * DAY_MS).toISOString()
  const { data, error } = await admin
    .from('invoices')
    .select('patient_id, invoice_number, total_cents, created_at, patients(first_name, last_name)')
    .eq('account_id', accountId)
    .like('invoice_number', 'PHI-%')
    .gte('created_at', from)
    .lt('created_at', to)
    .limit(1000)
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as PracticeHubImportedInvoice[]
}

// The forms job's numbers, for the forms job's reasons.
const BUDGET_MS = 4_500
const LEASE_MS = 25_000
const CONCURRENCY = 3
const MAX_STALLS = 5
// Invoices read from the list per request. Enough to keep three downloads
// busy for a run; small enough that a window of invoices already stored
// costs one quick request and a few queries.
const WINDOW = 100

export async function loadInvoicesJob(admin: Admin, accountId: string): Promise<PracticeHubInvoicesJob> {
  const raw = await getAccountSecret(admin, accountId, 'practicehub_invoices_job')
  if (!raw) return { ...EMPTY_INVOICES_JOB }
  try {
    return { ...EMPTY_INVOICES_JOB, ...(JSON.parse(raw) as Partial<PracticeHubInvoicesJob>) }
  } catch {
    return { ...EMPTY_INVOICES_JOB }
  }
}

export async function saveInvoicesJob(admin: Admin, accountId: string, job: PracticeHubInvoicesJob): Promise<void> {
  await setAccountSecret(admin, accountId, 'practicehub_invoices_job', JSON.stringify({ ...job, updatedAt: new Date().toISOString() }))
}

/** How many invoices were imported from PracticeHub, and how many have their original. For the Settings step. */
export async function invoicePdfCounts(admin: Admin, accountId: string): Promise<{ invoices: number; originals: number }> {
  const [invoices, originals] = await Promise.all([
    admin.from('invoices').select('id', { count: 'exact', head: true }).eq('account_id', accountId).like('invoice_number', 'PHI-%'),
    admin.from('patient_files').select('id', { count: 'exact', head: true }).eq('account_id', accountId).like('external_reference', 'PH-invoice-pdf-%'),
  ])
  return { invoices: invoices.count ?? 0, originals: originals.count ?? 0 }
}

/** One run. Returns the job as it now stands; the caller chains another run while it says 'running'. */
export async function runInvoicesJobSlice(admin: Admin, accountId: string, now = Date.now()): Promise<PracticeHubInvoicesJob> {
  const job = await loadInvoicesJob(admin, accountId)
  if (job.status !== 'running' || job.leaseUntil > now) return job
  job.leaseUntil = now + LEASE_MS
  await saveInvoicesJob(admin, accountId, job)

  const deadline = now + BUDGET_MS
  const before = { cursor: job.cursor, stored: job.stored }
  try {
    const client = await practiceHubWebClientFor(admin, accountId)
    if (!client) throw new Error('No PracticeHub sign-in is saved.')
    // The day an invoice belongs to is the clinic's, which is the day PracticeHub's list prints.
    const { data: clinic } = await admin.from('clinics').select('timezone').eq('account_id', accountId).order('created_at').limit(1).maybeSingle()
    const timeZone = clinic?.timezone || 'Europe/Madrid'

    while (Date.now() < deadline) {
      const window = await client.invoiceWindow(job.cursor, WINDOW)
      job.total = window.total
      if (window.rows.length === 0) {
        job.status = 'done'
        break
      }

      // Which invoice here each printed number is: PHI-<printed - offset>. Read
      // off this window when it can say, else what the windows before said,
      // else none at all, which is what a clinic numbered from 1 has.
      job.numberOffset = practiceHubInvoiceNumberOffset(window.rows, await importedAround(admin, accountId, window.rows), timeZone) ?? job.numberOffset
      const offset = job.numberOffset ?? 0
      const apiId = (printed: number) => printed - offset

      // A voided invoice prints no number. Nothing here carries it, so there is nothing to file it with.
      const numbered = window.rows.flatMap((r) => (r.number === null || apiId(r.number) < 1 ? [] : [apiId(r.number)]))
      const [ours, stored] = await Promise.all([
        numbered.length
          ? admin.from('invoices').select('patient_id, invoice_number, total_cents, created_at, patients(first_name, last_name)').eq('account_id', accountId).in('invoice_number', numbered.map((n) => practiceHubInvoiceNumber(`phinv-${n}`)))
          : null,
        numbered.length
          ? admin.from('patient_files').select('external_reference').eq('account_id', accountId).in('external_reference', numbered.map((n) => practiceHubInvoicePdfReference(n)))
          : null,
      ])
      if (ours?.error) throw new Error(ours.error.message)
      if (stored?.error) throw new Error(stored.error.message)
      const ourByNumber = new Map(((ours?.data ?? []) as unknown as PracticeHubImportedInvoice[]).map((i) => [i.invoice_number, i]))
      const have = new Set((stored?.data ?? []).map((f) => String(f.external_reference)))

      // Workers take rows in order and check the clock before each one, so
      // the rows taken are always a prefix of the window and the cursor moves
      // past exactly those, however the downloads interleave.
      let next = 0
      let codeNeeded: PracticeHubCodeNeeded | null = null
      await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
          while (next < window.rows.length && Date.now() < deadline && !codeNeeded) {
            const index = next++
            const row = window.rows[index]!
            if (row.number === null) continue
            const id = apiId(row.number)
            const reference = practiceHubInvoicePdfReference(id)
            if (have.has(reference)) continue
            const invoiceNumber = practiceHubInvoiceNumber(`phinv-${id}`)
            const ours = ourByNumber.get(invoiceNumber)
            if (!ours) {
              job.notHere++
              continue
            }
            if (!samePracticeHubInvoice(row, ours, timeZone)) {
              job.mismatched++
              if (job.mismatchExamples.length < 5) job.mismatchExamples.push(id === row.number ? invoiceNumber : `${invoiceNumber} (INV-${row.number})`)
              continue
            }
            try {
              const pdf = await client.invoicePdf(row.webId)
              // Named for the number printed on it; filed under the invoice's number here.
              const fileName = `Factura INV-${row.number} ${practiceHubInvoiceDay(ours.created_at, timeZone)} (original PracticeHub).pdf`
              const path = `${accountId}/${ours.patient_id}/ph-invoice-${id}.pdf`
              // Compressed on the way in, like a file uploaded in QuiroFlow: the same
              // processing, in memory, before it is stored (it never throws; a PDF it
              // cannot read is stored as it came).
              const stored = (await compressPatientFile(pdf, 'application/pdf')).buffer
              const upload = await admin.storage.from('patient-files').upload(path, stored, { contentType: 'application/pdf', upsert: true })
              if (upload.error) throw new Error(upload.error.message)
              const { error } = await admin.from('patient_files').insert({
                account_id: accountId,
                patient_id: ours.patient_id,
                external_reference: reference,
                file_name: fileName,
                file_type: 'application/pdf',
                size_bytes: stored.length,
                compressed_at: new Date().toISOString(),
                storage_path: path,
                created_at: ours.created_at,
              })
              // 23505: another run filed it first. That is the same outcome.
              if (error && error.code !== '23505') throw new Error(error.message)
              have.add(reference)
              if (!error) job.stored++
            } catch (e) {
              if (!(e instanceof PracticeHubCodeNeeded)) {
                job.failed++
                job.error = (e as Error).message
                continue
              }
              // Not dealt with, so the cursor has to stop before it. A row
              // after it that another worker finished is met again next time,
              // already stored, and skipped.
              codeNeeded = e
              next = Math.min(next, index)
            }
          }
        }),
      )
      job.cursor += next
      if (codeNeeded) throw codeNeeded
      if (next < window.rows.length) break
    }
  } catch (e) {
    if (e instanceof PracticeHubCodeNeeded) {
      job.status = 'needs_code'
      // The code belongs to the sign-in the two jobs share, and the forms
      // job's row is where Settings reads it (practicehub-web.post.ts).
      const forms = await loadFormsJob(admin, accountId)
      await saveFormsJob(admin, accountId, { ...forms, codeMethod: e.outcome.method, codePhone: e.outcome.phone })
    } else {
      job.error = (e as Error).message
    }
  }

  if (job.status === 'running') {
    job.stalls = job.cursor === before.cursor && job.stored === before.stored ? job.stalls + 1 : 0
    if (job.stalls >= MAX_STALLS) job.status = 'failed'
  }
  if (job.status === 'done') job.error = job.failed > 0 ? job.error : null
  job.leaseUntil = 0
  await saveInvoicesJob(admin, accountId, job)
  return job
}

/** Starts the next run without waiting for it, as kickFormsJob does. */
export async function kickInvoicesJob(origin: string, accountId: string, cronSecret: string): Promise<void> {
  await fetch(`${origin}/api/import/practicehub-invoices-run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cron-secret': cronSecret },
    body: JSON.stringify({ accountId }),
    signal: AbortSignal.timeout(1_000),
  }).catch(() => {})
}

/** Accounts whose job says running but has stopped being called: a chain Netlify cut (server/utils/practicehubWebChain.ts). */
export async function stalledInvoicesJobs(admin: Admin, now = Date.now()): Promise<string[]> {
  const { data } = await admin.from('account_secrets').select('account_id, value').eq('name', 'practicehub_invoices_job').like('value', '%"status":"running"%')
  const stalled: string[] = []
  for (const row of data ?? []) {
    try {
      if (practiceHubWebJobStalled(JSON.parse(row.value) as PracticeHubInvoicesJob, now)) stalled.push(row.account_id)
    } catch {
      // Unreadable state is not a running job.
    }
  }
  return stalled
}
