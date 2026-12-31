import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json, Tables } from '~/types/database.types'
import { getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { QuirocitasError, QuirocitasLedgerError, quirocitasClientFor, quirocitasLogin, type QuirocitasClient } from '~/server/utils/quirocitas'
import { storeQuirocitasFile } from '~/server/utils/quirocitasFiles'
import {
  dropQuirocitasRecords,
  loadLedgerPartial,
  loadQuirocitasList,
  loadQuirocitasMeta,
  loadQuirocitasSnapshot,
  markQuirocitasFilesAbsent,
  quirocitasRecordStamps,
  saveLedgerPartial,
  saveQuirocitasList,
  saveQuirocitasMeta,
  saveQuirocitasRecords,
} from '~/server/utils/quirocitasSnapshotStore'
import { compressStoredFile } from '~/server/utils/patientFileProcessing'
import { deliverEmail } from '~/server/utils/resend'
import { startOwnEndpoint } from '~/server/utils/httpOutbox'
import { quirocitasImporter, type QuirocitasStepKind } from '~/utils/quirocitasImport'
import type { QuirocitasBonoType, QuirocitasHistory, QuirocitasInvoice, QuirocitasListPatient, QuirocitasPatient } from '~/utils/quirocitasPages'
import { QUIROCITAS_COPY_VERSION, quirocitasDate, quirocitasReadQueue, type QuirocitasRecord, type QuirocitasTechniques } from '~/utils/quirocitasRows'
import { importJobEmail, importJobStepLabel, importSourceName, type ImportJobProgress, type ImportJobStepResult } from '~/utils/importJobReport'
import { uiCatalogTranslate } from '~/utils/uiCatalog'
import { practiceHubApplySlice, practiceHubReadSlice } from '~/server/utils/practicehubImportJob'
import type { PracticeHubStepKind } from '~/utils/practicehubImport'
import { QuirohiroError } from '~/server/utils/quirohiro'
import { quirohiroApplySlice, quirohiroReadSlice } from '~/server/utils/quirohiroImportJob'
import { readDbPressure, type DbPressure } from '~/server/utils/importPressure'
import { alertOps } from '~/server/utils/opsAlert'
import type { QuirohiroStepKind } from '~/utils/quirohiroImport'
import type { QuirohiroWho } from '~/utils/quirohiroRows'
import { MindbodyError } from '~/server/utils/mindbody'
import { mindbodyApplySlice, mindbodyReadSlice } from '~/server/utils/mindbodyImportJob'
import type { MindbodyStepKind } from '~/utils/mindbodyImport'
import { OrganizateError } from '~/server/utils/organizate'
import { organizateApplySlice, organizateReadSlice } from '~/server/utils/organizateImportJob'
import type { OrganizateStepKind } from '~/utils/organizateImport'

// Runs an import job (import_jobs) one slice at a time.
//
// A Netlify function stops at 60 seconds, and reading a clinic out of
// Quirocitas takes ten minutes or more, so no single request can do a job.
// Each slice claims the job, works for SLICE_MS, saves where it got to, lets
// go, and hands off to the next slice (POST /api/import/jobs/:id/slice). The
// hand-off can be lost -- a frozen function, a deploy in between -- so
// import-jobs-cron looks every minute for a job nobody holds and starts its
// next slice. Either way, a slice that dies mid-way loses only the work since
// its last save, and the next one carries on.
//
// Everything a slice writes can be written twice safely: patient records are
// keyed by Quirocitas id, and every import step finds what an earlier slice
// already wrote by its "QC-" reference and writes only what is missing. That
// is what makes "stop when time is up, plan again next slice" correct rather
// than merely convenient.

type Admin = SupabaseClient<Database>
export type ImportJob = Tables<'import_jobs'>

export interface ImportJobOptions {
  lang?: string
  quietUpcoming?: boolean
  fromScratch?: boolean
  /** PracticeHub and QuiroHiro: plan every step and write nothing; each result says what would have been written. */
  dryRun?: boolean
  /** QuiroHiro and Mindbody: only the clinic's patients, or every contact (client), leads and prospects included. */
  who?: QuirohiroWho
  /** PracticeHub: which clinic each PracticeHub location's appointments go into, by location id (utils/practicehubImport/locations.ts). */
  locationClinics?: Record<string, string>
}

/** Time a slice spends working. A function is cut off at 60 s; a file download or a 200-row insert in flight finishes after this. */
const SLICE_MS = 35_000
/** What an import step may always spend writing, however long its plan took. */
const MIN_APPLY_MS = 8_000
/** No write starts later than this into a slice: the function is cut off at 60 s. */
const HARD_STOP_MS = 50_000
/** How long a slice holds its job. Longer than any slice can run, so the cron never starts a second one beside it. */
const LEASE_MS = 65_000
/** A slice that throws is tried again this many times in a row before the job is given up as failed. */
const MAX_FAILURES = 4
/** Slices in a row that run out of time having written nothing: something takes longer than a slice, and repeating it will not help. */
const MAX_STALLS = 3

/** A job the database is too strained for waits this long before it looks again (server/utils/importPressure.ts). */
const PAUSE_MS = 3 * 60_000
/** Strained for this long without a break, a job stops instead of waiting on: something else is wrong, and someone should look. */
const MAX_PAUSE_MS = 2 * 60 * 60_000

const CONCURRENCY = 3
const TECHNIQUE_BATCH = 20
const LEDGER_MONTHS_PER_CALL = 4

export function importJobT(lang: string | undefined) {
  return (en: string, es: string) => {
    if (!lang || lang === 'es') return es
    if (lang === 'en') return en
    return uiCatalogTranslate(lang as never, en)
  }
}

const errText = (e: unknown) => (e as { statusMessage?: string; message?: string })?.statusMessage ?? (e as { message?: string })?.message ?? String(e)

/**
 * The audit trail's one row for a finished import step. The rows the step
 * wrote are not audited one by one (slice.post.ts sends `x-audit-import`, and
 * fn_audit_log skips them): a clinic's whole history copied into audit_logs a
 * second time doubled every write, and 104,503 appointments did not get
 * through it on 24 Nov 2026. This says who imported what, from where, and how
 * much. A step that wrote nothing (the read, a dry run) leaves no row.
 *
 * Never fails the import: a slice that has written its rows and then cannot
 * record the summary would only retry and write them again.
 */
async function writeImportStepAudit(admin: Admin, job: ImportJob, result: ImportJobStepResult) {
  if (result.dryRun || !result.written || result.step === 'read') return
  const en = (text: string) => text
  const source = importSourceName(job.source)
  const step = importJobStepLabel(result.step, en, job.source)
  let actorName: string | null = null
  if (job.started_by) {
    const { data } = await admin.from('team_members').select('full_name').eq('id', job.started_by).maybeSingle()
    actorName = data?.full_name ?? null
  }
  const { error } = await admin.from('audit_logs').insert({
    account_id: job.account_id,
    entity_type: 'import_job',
    entity_id: job.id,
    action: 'created',
    summary: `Imported from ${source}: ${step}, ${result.written} written`,
    team_member_id: job.started_by,
    actor: job.started_by ? 'staff' : 'server',
    actor_name: actorName,
    snapshot: { source: job.source, step: result.step, written: result.written, errors: result.errors.length } as Json,
  })
  if (error) console.error(`[import-jobs] ${job.id}: could not record the ${result.step} step in the audit trail: ${error.message}`)
}

/** Takes the job for one slice, or null when another slice holds it or it is over. */
async function claim(admin: Admin, jobId: string): Promise<ImportJob | null> {
  const now = new Date()
  const { data, error } = await admin
    .from('import_jobs')
    .update({ locked_until: new Date(now.getTime() + LEASE_MS).toISOString(), status: 'running' })
    .eq('id', jobId)
    .in('status', ['queued', 'running'])
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select('*')
    .maybeSingle()
  if (error) throw new Error(`import_jobs: ${error.message}`)
  return data
}

/**
 * One slice of a job. Returns whether there is more to do -- the caller then
 * starts the next slice.
 */
export async function runImportSlice(admin: Admin, jobId: string): Promise<{ claimed: boolean; more: boolean; retryLater?: boolean }> {
  const job = await claim(admin, jobId)
  if (!job) return { claimed: false, more: false }

  const deadline = Date.now() + SLICE_MS
  const options = (job.options ?? {}) as ImportJobOptions
  const t = importJobT(options.lang)
  let progress = { ...((job.progress ?? {}) as ImportJobProgress) }
  const results = [...((job.results ?? []) as unknown as ImportJobStepResult[])]
  let stepIndex = job.step_index
  let status = 'running'
  let error: string | null = null
  let threw = false
  /** The database is busy: this slice works, but the next waits for the cron instead of starting straight away. */
  let rest = false

  // A slice the platform cuts off -- out of time or out of memory -- never
  // reaches its save below and throws nothing the catch could count, so a
  // step that always dies that way used to be retried by the cron every two
  // minutes for ever: the job stayed "running", and while it did no other
  // import could start ("An import is already running"). A clinic with
  // 85,000 appointments sat like that for hours. So each slice marks itself
  // before working, the save clears the mark, and enough marks in a row --
  // slices that started and never finished -- end the job as failed.
  const unfinished = (progress.unfinished ?? 0) + 1
  const diedEveryTime = unfinished > MAX_FAILURES

  // Live progress while the slice works, a few seconds apart, so the screen
  // moves between slices too. The lock is not touched here.
  // Chained, and waited for before the slice saves: a beat landing after
  // that save would put this step's counts back on the next one.
  let lastBeat = 0
  let beats: Promise<unknown> = Promise.resolve()
  const beat = (live: ImportJobProgress) => {
    if (Date.now() - lastBeat < 4000) return
    lastBeat = Date.now()
    const snapshot = { ...live, unfinished }
    beats = beats.then(() => admin.from('import_jobs').update({ progress: snapshot as unknown as Json }).eq('id', job.id).then(() => {}, () => {}))
  }

  try {
    if (job.cancel_requested) {
      status = 'cancelled'
    } else if (diedEveryTime) {
      status = 'failed'
      error = t(
        `Stopped: the last ${MAX_FAILURES} attempts at this step were cut off before they finished, with no error to show. Nothing more was written. Try it again; if it stops the same way, contact QuiroFlow.`,
        `Parado: los últimos ${MAX_FAILURES} intentos de este paso se cortaron antes de terminar, sin un error que mostrar. No se escribió nada más. Vuelve a intentarlo; si se para igual, contacta con QuiroFlow.`,
      )
      console.error(`[import-jobs] ${job.id} step ${job.steps[stepIndex]} was cut off ${MAX_FAILURES} times in a row; failing it`)
    } else {
      // The brake (25 Nov 2026, importPressure.ts): an import is the one big
      // load on the database that can wait, so it does whenever the database
      // is short of memory or slow to answer -- before this slice writes
      // anything, not after.
      const pressure = await readDbPressure(admin, job.id)
      if (pressure.level === 'strained') return await pauseForPressure(admin, job, progress, pressure, t)
      rest = pressure.level === 'busy'
      if (rest) console.warn(`[import-jobs] ${job.id} database busy, resting after this slice: ${pressure.reasons.join('; ')}`)
      if (progress.paused) {
        await reportImportPressure('info', `Import resumed after a ${Math.round((Date.now() - new Date(progress.paused.since).getTime()) / 60_000)} min pause`, job, { paused: progress.paused, pressure })
        const { paused: _resumed, ...kept } = progress
        progress = kept
      }
      const { error: markError } = await admin.from('import_jobs').update({ progress: { ...progress, unfinished } as unknown as Json }).eq('id', job.id)
      if (markError) throw new Error(`import_jobs: ${markError.message}`)
      const step = job.steps[stepIndex]!
      let outcome: Outcome
      if (job.source === 'practicehub') {
        outcome = step === 'read'
          ? await practiceHubReadSlice(admin, job, progress, deadline, beat, t)
          : await practiceHubApplySlice(admin, job, step as PracticeHubStepKind, options, progress, deadline, beat, t,
            (plan, p) => writePlan(plan, step, p, deadline, beat, t))
      } else if (job.source === 'quirohiro') {
        outcome = step === 'read'
          ? await quirohiroReadSlice(admin, job, options, progress, deadline, beat, t)
          : await quirohiroApplySlice(admin, job, step as QuirohiroStepKind, options, progress, beat, t,
            (plan, p) => writePlan(plan, step, p, deadline, beat, t))
      } else if (job.source === 'mindbody') {
        outcome = step === 'read'
          ? await mindbodyReadSlice(admin, job, options, progress, deadline, beat, t)
          : await mindbodyApplySlice(admin, job, step as MindbodyStepKind, options, progress, beat, t,
            (plan, p) => writePlan(plan, step, p, deadline, beat, t))
      } else if (job.source === 'organizate') {
        outcome = step === 'read'
          ? await organizateReadSlice(admin, job, progress, deadline, beat, t)
          : await organizateApplySlice(admin, job, step as OrganizateStepKind, options, progress, beat, t,
            (plan, p) => writePlan(plan, step, p, deadline, beat, t))
      } else {
        const login = await quirocitasLogin(admin, job.account_id)
        if (!login) throw new QuirocitasError('The Quirocitas connection is not saved any more.', 400)
        const client = quirocitasClientFor(admin, job.account_id, login)
        outcome = step === 'read'
          ? await readSlice(admin, job, client, login.baseUrl, options, progress, deadline, beat, t)
          : await applySlice(admin, job, client, step as QuirocitasStepKind, options, progress, deadline, beat, t)
      }
      if (outcome.rest) rest = true
      progress = { ...outcome.progress, failures: 0 }
      if (outcome.result) {
        results.push(outcome.result)
        await writeImportStepAudit(admin, job, outcome.result)
        stepIndex++
        progress = {}
        if (stepIndex >= job.steps.length) status = 'done'
      }
    }
  } catch (e) {
    threw = true
    const failures = (progress.failures ?? 0) + 1
    progress = { ...progress, failures, lastError: errText(e) }
    // Quirocitas refusing the login, PracticeHub refusing the key or the
    // address, or QuiroHiro refusing the token or a scope, will not fix
    // itself by trying again. A rate limit will.
    const httpStatus = (e as { statusCode?: unknown })?.statusCode
    const permanent = e instanceof QuirocitasError || e instanceof QuirohiroError || e instanceof MindbodyError || e instanceof OrganizateError
      ? e.statusCode >= 400 && e.statusCode < 500
      : job.source === 'practicehub' && typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429
    if (permanent || failures >= MAX_FAILURES) {
      status = 'failed'
      error = errText(e)
    }
    console.error(`[import-jobs] ${job.id} slice failed (${failures}):`, e)
  }

  await beats
  const finished = status !== 'running'
  // Reaching this save is what clears the mark: this slice finished.
  const { unfinished: _cleared, ...saved } = progress
  const { error: saveError } = await admin
    .from('import_jobs')
    .update({
      status,
      step_index: stepIndex,
      progress: saved as unknown as Json,
      results: results as unknown as Json,
      error,
      locked_until: null,
      slices: job.slices + 1,
      started_at: job.started_at ?? new Date().toISOString(),
      ...(finished ? { finished_at: new Date().toISOString() } : {}),
    })
    .eq('id', job.id)
  if (saveError) console.error(`[import-jobs] ${job.id} could not save its slice:`, saveError.message)

  if (finished) await notifyImportJobFinished(admin, job.id).catch((e) => console.error(`[import-jobs] ${job.id} email:`, e))
  // A slice that failed is not handed straight on: Quirocitas being down for a
  // moment would otherwise use up every retry in a few seconds. The cron
  // tries again within a minute, so MAX_FAILURES spans a few minutes.
  return { claimed: true, more: !finished && !threw && !rest, retryLater: !finished && (threw || rest) }
}

/**
 * Leaves the job untouched for PAUSE_MS instead of working, because the
 * database is short of memory or slow to answer. The cron picks it up again
 * once its hold runs out; the first slice that finds the database well again
 * carries on where this one would have. Strained for MAX_PAUSE_MS without a
 * break, the job stops as failed rather than wait for ever -- without the
 * "import failed" email to whoever started it: ops gets the email and
 * restarts it by hand.
 *
 * Logged three ways so a pause is never silent: the function log, Sentry
 * (one issue, "Import paused: database under strain"), and an email to ops
 * at most once an hour. The clinic sees "Paused" on its import screen.
 */
async function pauseForPressure(
  admin: Admin,
  job: ImportJob,
  progress: ImportJobProgress,
  pressure: DbPressure,
  t: (en: string, es: string) => string,
): Promise<{ claimed: boolean; more: boolean; retryLater: boolean }> {
  const now = new Date()
  const since = progress.paused?.since ?? now.toISOString()
  const minutes = Math.round((now.getTime() - new Date(since).getTime()) / 60_000)
  const giveUp = now.getTime() - new Date(since).getTime() >= MAX_PAUSE_MS
  const reason = pressure.reasons.join('; ')
  const paused = { since, reason, checks: (progress.paused?.checks ?? 0) + 1 }
  // This slice never got as far as marking itself, so there is no mark of
  // its own to clear -- but a mark left by an earlier slice would count a
  // pause as a slice that died.
  const { unfinished: _unmarked, ...kept } = progress
  const saved = { ...kept, paused }

  const { error: saveError } = await admin
    .from('import_jobs')
    .update(giveUp
      ? {
          status: 'failed',
          progress: saved as unknown as Json,
          error: t(
            `Stopped: the database stayed too busy for ${minutes} minutes, so the import waited instead of slowing down every clinic, and then gave up. What was imported until then stays; starting again carries on from there.`,
            `Parado: la base de datos ha estado demasiado ocupada durante ${minutes} minutos, así que la importación esperó para no ralentizar a todas las clínicas, y al final se detuvo. Lo importado hasta entonces se queda; al volver a empezar sigue desde ahí.`,
          ),
          locked_until: null,
          finished_at: now.toISOString(),
          // Not the clinic's to act on: QuiroFlow restarts it by hand once
          // the database is well. Marked as told, so neither this slice nor
          // import-jobs-cron's catch-up sends the "import failed" email.
          notified_at: now.toISOString(),
        }
      : { progress: saved as unknown as Json, locked_until: new Date(now.getTime() + PAUSE_MS).toISOString() })
    .eq('id', job.id)
  if (saveError) console.error(`[import-jobs] ${job.id} could not save its pause:`, saveError.message)

  if (giveUp) {
    await reportImportPressure('error', `Import stopped: database strained for ${minutes} min`, job, { paused, pressure })
  } else if (!progress.paused) {
    await reportImportPressure('warning', 'Import paused: database under strain', job, { paused, pressure })
  } else {
    console.warn(`[import-jobs] ${job.id} still paused (${minutes} min, check ${paused.checks}): ${reason}`)
  }
  return { claimed: true, more: false, retryLater: !giveUp }
}

/** The log line, the Sentry event and, for a pause or a stop, the ops email. Never throws. */
async function reportImportPressure(
  level: 'info' | 'warning' | 'error',
  message: string,
  job: ImportJob,
  extra: { paused: NonNullable<ImportJobProgress['paused']>; pressure: DbPressure },
) {
  const step = job.steps[job.step_index] ?? '?'
  const line = `[import-jobs] ${job.id} (${job.source}, account ${job.account_id}, step ${step}) ${message}: ${extra.pressure.reasons.join('; ') || 'database well again'}`
  if (level === 'info') console.info(line)
  else console.warn(line)
  try {
    // Loaded here, not at the top: server/utils is evaluated on every cold
    // start (CLAUDE.md), and only a pause needs it.
    const Sentry = await import('@sentry/nuxt')
    Sentry.captureMessage(message, {
      level,
      tags: { feature: 'import', import_source: job.source, account_id: job.account_id, step },
      extra: { job_id: job.id, ...extra },
      fingerprint: ['import-pressure', level],
    })
    await Sentry.flush(2000)
  } catch (e) {
    console.error('[import-jobs] could not report to Sentry', e)
  }
  if (level === 'info') return
  const p = extra.pressure
  await alertOps(level === 'error' ? 'import-stopped-pressure' : 'import-paused-pressure', `${message} (${job.source}, step ${step})`, [
    `Import job ${job.id} for account ${job.account_id} ${level === 'error' ? 'has stopped' : 'is waiting'} because the database is under strain: ${p.reasons.join('; ')}.`,
    `Probe: ${p.probe_ms ?? 'no answer'} ms. Memory free: ${p.available != null ? `${Math.round(p.available * 100)}%` : 'unknown'}. Swap used: ${p.swap_used != null ? `${Math.round(p.swap_used * 100)}%` : 'unknown'}.`,
    level === 'error'
      ? 'It waited two hours for the database to recover and then gave up. The clinic has NOT been emailed: start it again by hand (import_jobs, same steps and options) once you know what else was loading the database.'
      : 'It looks again every 3 minutes and carries on by itself once the database recovers; after two hours of strain it stops as failed. Nothing needs doing unless this repeats.',
  ], 1)
}

// --- reading Quirocitas ---------------------------------------------------------------

/** `rest`: the source asked to be left alone for a while, so the next slice waits for the cron. */
type Outcome = { progress: ImportJobProgress; result?: ImportJobStepResult; rest?: boolean }

/**
 * The read, as the browser used to do it (it is the same walk, see
 * quirocitasReadQueue): the patient list, every patient's record, history,
 * invoices and adjusted segments, then the cash ledger back to the month of
 * the oldest visit. A finished copy is read again in full, for what changed
 * since; a read that stopped part way carries on.
 */
async function readSlice(
  admin: Admin,
  job: ImportJob,
  client: QuirocitasClient,
  baseUrl: string,
  options: ImportJobOptions,
  progress: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  t: (en: string, es: string) => string,
): Promise<Outcome> {
  const accountId = job.account_id
  const p: ImportJobProgress = { ...progress }

  if (!p.phase || p.phase === 'list') {
    p.phase = 'list'
    beat(p)
    const list = await client.patientList()
    // "Read everything from scratch" forgets the old copy; anything else
    // carries on from it.
    const previous = options.fromScratch ? null : await loadQuirocitasMeta(admin, accountId)
    const stamps = await quirocitasRecordStamps(admin, accountId)
    const now = new Date().toISOString()
    const ids = list.map((x) => x.id)
    const { passStartedAt } = quirocitasReadQueue(
      previous ? { ...previous, patients: Object.fromEntries([...stamps].map(([id, readAt]) => [id, { readAt } as QuirocitasRecord])) } : null,
      ids,
      now,
    )
    // Records already in the copy stay until they are fetched again, so a
    // patient Quirocitas fails to send this time keeps the earlier copy. Only
    // patients the list no longer names go.
    const listed = new Set(ids)
    const gone = options.fromScratch ? [...stamps.keys()] : [...stamps.keys()].filter((id) => !listed.has(id))
    if (gone.length) await dropQuirocitasRecords(admin, accountId, gone)
    await saveQuirocitasList(admin, accountId, list)
    await saveLedgerPartial(admin, accountId, null)
    // The ledger is read last and emptied while a pass runs: a copy without
    // months is an unfinished read, and every import step treats it so.
    await saveQuirocitasMeta(admin, accountId, {
      baseUrl,
      readAt: now,
      bonoTypes: previous?.bonoTypes ?? [],
      failed: {},
      ledger: [],
      ledgerMonths: [],
      passStartedAt,
      listTotal: list.length,
      // A copy an older reader left unfinished is not carried on from: its
      // records are fetched again (quirocitasReadQueue), and it is this
      // reader's copy from here on.
      version: QUIROCITAS_COPY_VERSION,
    })
    Object.assign(p, { phase: 'patients', passStartedAt, total: list.length, done: 0, failed: 0 })
    beat(p)
  }

  if (p.phase === 'patients') {
    const list = await loadQuirocitasList(admin, accountId)
    const meta = (await loadQuirocitasMeta(admin, accountId))!
    const stamps = await quirocitasRecordStamps(admin, accountId)
    const pass = p.passStartedAt ?? meta.passStartedAt ?? ''
    const queue: QuirocitasListPatient[] = list.filter((x) => !meta.failed[x.id] && (!stamps.has(x.id) || stamps.get(x.id)! < pass))
    const waiting = queue.length
    p.total = list.length
    p.done = list.length - waiting
    p.failed = Object.keys(meta.failed).length

    let bonoTypes: QuirocitasBonoType[] | null = null
    const unsaved: QuirocitasRecord[] = []
    const flush = async () => { const batch = unsaved.splice(0); await saveQuirocitasRecords(admin, accountId, batch) }

    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let x; Date.now() < deadline && (x = queue.shift());) {
        try {
          const read = await client.patient(x.id, x.name) as { ficha: QuirocitasPatient; history: QuirocitasHistory; invoices: QuirocitasInvoice[]; bonoTypes: QuirocitasBonoType[] }
          bonoTypes ??= read.bonoTypes
          const techniques: Record<string, QuirocitasTechniques> = {}
          const citaIds = read.history.visits.map((v) => v.citaId).filter(Boolean)
          for (let i = 0; i < citaIds.length; i += TECHNIQUE_BATCH) {
            Object.assign(techniques, await client.techniques(citaIds.slice(i, i + TECHNIQUE_BATCH), read.history.segments))
          }
          unsaved.push({ list: x, ficha: read.ficha, history: read.history, invoices: read.invoices, techniques, readAt: new Date().toISOString() })
          delete meta.failed[x.id]
        } catch (e) {
          meta.failed[x.id] = errText(e)
        }
        p.done = (p.done ?? 0) + 1
        p.failed = Object.keys(meta.failed).length
        if (unsaved.length >= 10) await flush()
        beat(p)
      }
    }))
    await flush()
    if (bonoTypes) meta.bonoTypes = bonoTypes
    await saveQuirocitasMeta(admin, accountId, meta)
    if (queue.length) return { progress: p }

    // Every patient has been read: on to the ledger, back to the oldest visit.
    // From both lists a record carries: the walk stops at `earliest`, so a
    // record whose visit list came back empty must not leave it at "never" --
    // that ended the walk after its first few months.
    const copy = await loadQuirocitasSnapshot(admin, accountId)
    let earliest = '9999-99'
    for (const r of Object.values(copy?.patients ?? {})) {
      for (const v of [...r.ficha.visits, ...r.ficha.appointments]) { const d = quirocitasDate(v.date); if (d && d.slice(0, 7) < earliest) earliest = d.slice(0, 7) }
    }
    await saveLedgerPartial(admin, accountId, { ledger: [], months: [], earliest })
    Object.assign(p, { phase: 'ledger', ledgerStarted: false, month: undefined })
    if (Date.now() >= deadline) return { progress: p }
  }

  if (p.phase === 'ledger') {
    const partial = (await loadLedgerPartial(admin, accountId)) ?? { ledger: [], months: [], earliest: '9999-99' }
    let restart = !p.ledgerStarted || !partial.months.length
    if (restart) { partial.ledger = []; partial.months = [] }
    for (;;) {
      if (Date.now() >= deadline) {
        await saveLedgerPartial(admin, accountId, partial)
        return { progress: p }
      }
      // Where the walk stands is kept server-side, as it always was: what is
      // submitted to Quirocitas' cash page is only ever a form it rendered.
      const saved = restart ? null : await getAccountSecret(admin, accountId, 'quirocitas_ledger_cursor')
      if (!restart && !saved) { restart = true; partial.ledger = []; partial.months = []; continue }
      let read: Awaited<ReturnType<QuirocitasClient['ledger']>>
      try {
        read = await client.ledger(saved ? JSON.parse(saved) : null, LEDGER_MONTHS_PER_CALL, deadline)
      } catch (e) {
        if (!(e instanceof QuirocitasLedgerError)) throw e
        // The ledger page is not one this reader can take money from, and
        // asking again will not change it. Every patient is read by now, so
        // the read ends here, saying so, and the import goes on without
        // payments. It used to fail the whole job at this point: a clinic's
        // read stopped at its ledger on every sync, and none of the
        // appointments it had just read were ever written.
        const meta = (await loadQuirocitasMeta(admin, accountId))!
        await saveQuirocitasMeta(admin, accountId, { ...meta, ledger: [], ledgerMonths: [], ledgerError: errText(e), readAt: new Date().toISOString() })
        await saveLedgerPartial(admin, accountId, null)
        console.error(`[import-jobs] ${job.id} cash ledger not read:`, errText(e))
        return {
          progress: p,
          result: readResult(meta, t, [t(
            `The cash ledger could not be read from Quirocitas (${errText(e)}). Patients, appointments, clinical history and bonos are imported all the same; payments and invoices are not.`,
            `No se pudo leer la caja de Quirocitas (${errText(e)}). Los pacientes, las citas, el historial clínico y los bonos se importan igualmente; los pagos y las facturas no.`,
          )]),
        }
      }
      const { months, cursor } = read
      await setAccountSecret(admin, accountId, 'quirocitas_ledger_cursor', JSON.stringify(cursor))
      restart = false
      p.ledgerStarted = true
      for (const m of months) {
        partial.ledger.push(...m.rows)
        const sum = (k: 'cash' | 'card' | 'transfer' | 'bizum') => Math.round(m.rows.reduce((a, r) => a + (r[k] ?? 0), 0) * 100) / 100
        // client.ledger throws on a month it could not name, so each has one.
        partial.months.push({
          month: m.month!, rows: m.rows.length, printed: m.totals, summed: { cash: sum('cash'), card: sum('card'), transfer: sum('transfer'), bizum: sum('bizum') },
          columns: m.layout.columns, fromTotals: m.layout.fromTotals,
          ...(partial.months.length ? {} : { header: m.layout.header, inputs: m.layout.inputs }),
        })
      }
      // A clinic whose ◄ goes back a day can stop between two months, having
      // read none: where it stands is in the cursor, and the next call goes on.
      if (!months.length) continue
      const last = months[months.length - 1]!.month!
      p.month = last
      p.done = partial.months.length
      beat(p)
      if (last <= partial.earliest) break
    }
    const meta = (await loadQuirocitasMeta(admin, accountId))!
    await saveQuirocitasMeta(admin, accountId, { ...meta, ledger: partial.ledger, ledgerMonths: partial.months, readAt: new Date().toISOString() })
    await saveLedgerPartial(admin, accountId, null)
    return { progress: p, result: readResult(meta, t) }
  }
  return { progress: p }
}

function readResult(meta: { listTotal?: number; failed: Record<string, string> }, t: (en: string, es: string) => string, errors: string[] = []): ImportJobStepResult {
  const failed = Object.keys(meta.failed).length
  return {
    step: 'read',
    written: Number(meta.listTotal ?? 0) - failed,
    errors: [
      ...(failed ? [t(`${failed} patients could not be read from Quirocitas. Read again to retry them.`, `${failed} pacientes no se pudieron leer de Quirocitas. Vuelve a leer para reintentarlo.`)] : []),
      ...errors,
    ],
    warnings: [],
  }
}

// --- import steps ---------------------------------------------------------------------

async function applySlice(
  admin: Admin,
  job: ImportJob,
  client: QuirocitasClient,
  kind: QuirocitasStepKind,
  options: ImportJobOptions,
  progress: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  t: (en: string, es: string) => string,
): Promise<Outcome> {
  const accountId = job.account_id
  const p: ImportJobProgress = { ...progress, phase: 'apply' }
  const snapshot = await loadQuirocitasSnapshot(admin, accountId)
  if (!snapshot) {
    return { progress: p, result: { step: kind, written: 0, errors: [t('Nothing has been read from Quirocitas yet.', 'Aún no se ha leído nada de Quirocitas.')], warnings: [] } }
  }

  const importer = quirocitasImporter({
    supabase: admin,
    accountId,
    clinicId: job.clinic_id,
    t,
    fetchFile: (body) => storeQuirocitasFile(admin, accountId, client, body),
    compressFile: (fileId) => compressStoredFile(admin, accountId, fileId),
    forgetFiles: (absent) => markQuirocitasFilesAbsent(admin, accountId, absent),
  })
  const plan = await importer.plan(kind, snapshot, { quietUpcoming: options.quietUpcoming ?? true })
  return writePlan(plan, kind, p, deadline, beat, t)
}

/** What both sources' plans have in common: QuirocitasPlan and PracticeHubPlan. */
interface WritablePlan {
  total: number
  warnings: string[]
  apply(progress: (done: number) => void, shouldStop: () => boolean): Promise<{ written: number; errors: string[]; skipped?: number; progressed?: number; more?: boolean }>
}

/** Writes as much of a step's plan as this slice has time for, carrying its counts on from earlier slices. Shared by both sources. */
export async function writePlan(
  plan: WritablePlan,
  kind: string,
  progress: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  t: (en: string, es: string) => string,
): Promise<Outcome> {
  const p = progress
  // The first slice of a step sets what the bar counts to; later slices plan
  // only what is left, so the total is not taken from them.
  if (p.total === undefined) { p.total = plan.total; p.warnings = plan.warnings }
  // The bar counts work done, the result counts rows written. Both carry on
  // from what earlier slices saved; `done` is saved as it goes, so the bar
  // never goes back even when a slice dies before its end.
  const doneBefore = p.done ?? 0
  const writtenBefore = p.written ?? 0
  let outOfTime = false
  // Planning is on the slice's clock too, and for a big clinic it can use all
  // of it: a step whose plan took longer than the slice was stopped before
  // its first write, three times over, and given up as "made no progress"
  // with everything still to write. So writing always gets a few seconds,
  // short of where the function itself is cut off.
  const until = Math.min(Math.max(deadline, Date.now() + MIN_APPLY_MS), deadline - SLICE_MS + HARD_STOP_MS)
  const res = await plan.apply(
    (n) => { p.done = Math.min(p.total ?? Infinity, doneBefore + n); beat(p) },
    () => { if (Date.now() >= until) outOfTime = true; return outOfTime },
  )
  p.written = writtenBefore + res.written
  p.errors = [...(p.errors ?? []), ...res.errors].slice(0, 200)

  // `more`: a large file left part-copied for the next slice, which this
  // step is not finished without, though the slice had time to spare.
  if (outOfTime || res.more) {
    // Finding that something has nothing to write moves the step on as much
    // as writing does, once it is remembered: one clinic's 12,238 photos were
    // all blank placeholders, so every slice wrote nothing and the step was
    // stopped three slices in, each having asked for the same ones.
    // Chunks of a large file count: one 342 MB zip takes several slices that
    // each store no file at all.
    p.stalls = res.written || res.skipped || res.progressed ? 0 : (p.stalls ?? 0) + 1
    if (p.stalls < MAX_STALLS) return { progress: p }
    p.errors.unshift(t('Stopped: this step made no progress in three tries.', 'Parado: este paso no avanzó en tres intentos.'))
  }
  return { progress: p, result: { step: kind, written: p.written, errors: p.errors, warnings: p.warnings ?? [] } }
}

// --- starting the next slice ----------------------------------------------------------

/**
 * Starts the next slice in a request of its own and does not wait for it: the
 * slice runs in its own function invocation whether or not anyone is still
 * listening. If this is lost, import-jobs-cron starts it within a minute.
 */
export async function startImportSlice(origin: string, jobId: string) {
  const secret = String(useRuntimeConfig().cronSecret ?? '')
  if (!secret) return
  await startOwnEndpoint(origin, `/api/import/jobs/${jobId}/slice`, secret, { timeoutMs: 1500 })
}

// --- telling whoever started it -------------------------------------------------------

/** Emails the person who started the job, once. */
export async function notifyImportJobFinished(admin: Admin, jobId: string) {
  // Claimed before sending, so a slice and a retry never both send it.
  const { data: job } = await admin
    .from('import_jobs')
    .update({ notified_at: new Date().toISOString() })
    .eq('id', jobId)
    .is('notified_at', null)
    .in('status', ['done', 'failed'])
    .select('*')
    .maybeSingle()
  if (!job?.started_by) return
  const { data: member } = await admin.from('team_members').select('user_id, full_name').eq('id', job.started_by).maybeSingle()
  if (!member?.user_id) return
  const { data: user } = await admin.auth.admin.getUserById(member.user_id)
  const to = user?.user?.email
  if (!to) return
  const { data: account } = await admin.from('accounts').select('name').eq('id', job.account_id).maybeSingle()
  const options = (job.options ?? {}) as ImportJobOptions
  const mail = importJobEmail({
    t: importJobT(options.lang),
    lang: options.lang ?? 'es',
    source: job.source,
    clinicName: account?.name ?? '',
    status: job.status as 'done' | 'failed',
    steps: job.steps,
    results: (job.results ?? []) as unknown as ImportJobStepResult[],
    error: job.error,
    url: `https://app.quiroflow.com/settings/import?source=${job.source}&type=full`,
  })
  await deliverEmail({ to, ...mail })
}
