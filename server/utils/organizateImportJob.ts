import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '~/types/database.types'
import { organizateClientFor, organizateSavedConnection, OrganizateError, OrganizateLimitError, type OrganizateClient } from '~/server/utils/organizate'
import { compressStoredFile } from '~/server/utils/patientFileProcessing'
import { organizateImporter, type OrganizatePlan, type OrganizateStepKind } from '~/utils/organizateImport'
import type { OrganizateFileRow, OrganizateRecord, OrganizateSnapshot } from '~/utils/organizateRows'
import type { ImportJobProgress, ImportJobStepResult } from '~/utils/importJobReport'
import type { ImportJob, ImportJobOptions } from '~/server/utils/importJobs'
import { sanitizeStorageFilename } from '~/utils/storageFilename'

// The Organízate half of server-side imports (server/utils/importJobs.ts runs
// the slices; this says what an Organízate slice does).
//
// READ walks ORGANIZATE_LISTS into import_snapshots under a pass id of its
// own, saving every page as it arrives, and only makes that pass the copy
// once the last list is read -- so a read that stops half way never leaves
// the steps planning from a mix of two days. In order:
//
//   list           every patient, from one report
//   catalogue      treatments and bono types
//   appointments   a report a year at a time (it allows 370 days)
//   cancellations  the same, 90 days at a time (it allows 100)
//   money          every payment, and what is still owed
//   patients       each patient's details and bonos: two pages each
//   documents      each seen patient's history, a month at a time
//
// The whole history of a clinic's appointments and payments is a couple of
// dozen requests; the last two lists are most of the read.
//
// Organízate stops answering a clinic that asks for too many pages. The slice
// then ends and the job rests (progress.limited), longer each time.

type Admin = SupabaseClient<Database>
type Outcome = { progress: ImportJobProgress; result?: ImportJobStepResult; rest?: boolean }
type T = (en: string, es: string) => string
const SOURCE = 'organizate'

export const ORGANIZATE_LISTS = ['list', 'catalogue', 'appointments', 'cancellations', 'money', 'patients', 'documents'] as const
type ListName = (typeof ORGANIZATE_LISTS)[number]

/** Patients saved as one page of the copy. */
const BATCH = 10
/** The walk back through the years stops after this many empty ones in a row, or at FIRST_YEAR. */
const EMPTY_YEARS = 3
const FIRST_YEAR = 2005
const CANCELLATION_DAYS = 90
/** The kinds of history entry that are documents: files, templates, consents, notes. */
const DOCUMENT_KINDS = ['2', '10', '11', '7']

// The limit cleared after some ten minutes without a request when it was hit.
const REST_MINUTES = [10, 15, 20, 30]
const MAX_REST_MS = 3 * 60 * 60_000

// --- the copy, in import_snapshots ---------------------------------------------------

export interface OrganizateStore {
  save(pass: string, list: string, page: number, rows: unknown[]): Promise<void>
  load<R>(pass: string, list: string): Promise<R[]>
}

interface Meta { readAt: string; pass: string }

const pageKey = (pass: string, list: string, page: number) => `page:${pass}:${list}:${String(page).padStart(5, '0')}`

export function supabaseOrganizateStore(admin: Admin, accountId: string): OrganizateStore {
  return {
    async save(pass, list, page, rows) {
      const { error } = await admin
        .from('import_snapshots')
        .upsert({ account_id: accountId, source: SOURCE, key: pageKey(pass, list, page), data: rows as Json, updated_at: new Date().toISOString() }, { onConflict: 'account_id,source,key' })
      if (error) throw new Error(`import_snapshots: ${error.message}`)
    },
    async load<R>(pass: string, list: string) {
      const out: R[] = []
      for (let from = 0; ; from += 20) {
        const { data, error } = await admin.from('import_snapshots').select('data').eq('account_id', accountId).eq('source', SOURCE).like('key', `page:${pass}:${list}:%`).order('key').range(from, from + 19)
        if (error) throw new Error(`import_snapshots: ${error.message}`)
        for (const row of data ?? []) out.push(...((row.data as unknown as R[]) ?? []))
        if (!data || data.length < 20) return out
      }
    },
  }
}

export function memoryOrganizateStore(): OrganizateStore {
  const pages = new Map<string, unknown[]>()
  return {
    async save(pass, list, page, rows) { pages.set(pageKey(pass, list, page), rows) },
    async load<R>(pass: string, list: string) {
      return [...pages.keys()].filter((k) => k.startsWith(`page:${pass}:${list}:`)).sort().flatMap((k) => pages.get(k) as R[])
    },
  }
}

export async function organizateSnapshotFrom(store: OrganizateStore, meta: Meta): Promise<OrganizateSnapshot> {
  const load = <K extends keyof OrganizateSnapshot>(list: K) => store.load(meta.pass, list as string) as Promise<never>
  const [list, treatments, bonoTypes, appointments, cancellations, payments, debts, records, docs] = await Promise.all([
    load('list'), load('treatments'), load('bonoTypes'), load('appointments'), load('cancellations'), load('payments'), load('debts'), load('records'), load('docs'),
  ])
  return { readAt: meta.readAt, list, treatments, bonoTypes, appointments, cancellations, payments, debts, records, docs }
}

async function loadSnapshot(admin: Admin, accountId: string): Promise<OrganizateSnapshot | null> {
  const { data, error } = await admin.from('import_snapshots').select('data').eq('account_id', accountId).eq('source', SOURCE).eq('key', 'meta').maybeSingle()
  if (error) throw new Error(`import_snapshots: ${error.message}`)
  return data ? organizateSnapshotFrom(supabaseOrganizateStore(admin, accountId), data.data as unknown as Meta) : null
}

/** Makes `meta.pass` the copy, then removes every page that belongs to any other pass. */
async function finishRead(admin: Admin, accountId: string, meta: Meta) {
  const { error } = await admin
    .from('import_snapshots')
    .upsert({ account_id: accountId, source: SOURCE, key: 'meta', data: meta as unknown as Json, updated_at: new Date().toISOString() }, { onConflict: 'account_id,source,key' })
  if (error) throw new Error(`import_snapshots: ${error.message}`)
  const { error: dropError } = await admin.from('import_snapshots').delete().eq('account_id', accountId).eq('source', SOURCE).like('key', 'page:%').not('key', 'like', `page:${meta.pass}:%`)
  if (dropError) throw new Error(`import_snapshots: ${dropError.message}`)
}

/** "Forget the copy": everything read from Organízate for this clinic. */
export async function dropOrganizateSnapshot(admin: Admin, accountId: string) {
  const { error } = await admin.from('import_snapshots').delete().eq('account_id', accountId).eq('source', SOURCE)
  if (error) throw new Error(`import_snapshots: ${error.message}`)
}

// --- reading Organízate ----------------------------------------------------------------

type Form = [string, string][]
type Pages = Pick<OrganizateClient, 'page'>

const withFields = (form: Form, fields: Record<string, string>): Form => [...form.filter(([k]) => !(k in fields)), ...Object.entries(fields)]
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`
const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

/**
 * Reads as much of Organízate as there is time for, into `store`, carrying on
 * from `progress` (changed in place, so what was read before a refusal is
 * kept). True once every list is read.
 */
export async function organizateReadInto(
  client: Pages,
  store: OrganizateStore,
  p: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  now = new Date(),
): Promise<boolean> {
  // The HTML parser stays out of the chunk every request evaluates.
  const pages = await import('~/utils/organizatePages')
  const { organizateDate } = await import('~/utils/organizateRows')
  Object.assign(p, { phase: 'read', listCount: ORGANIZATE_LISTS.length })
  if (!p.pass) Object.assign(p, { pass: randomUUID(), listIndex: 0, page: 1, cursor: undefined, records: 0, done: 0 })
  const pass = p.pass!
  const late = () => Date.now() >= deadline
  const next = () => Object.assign(p, { listIndex: (p.listIndex ?? 0) + 1, page: 1, pageCount: undefined, cursor: undefined })
  const save = async (list: string, page: number, rows: unknown[]) => { await store.save(pass, list, page, rows); p.records = (p.records ?? 0) + rows.length }
  const changed = (what: string) => new OrganizateError(`Organízate's page is not as expected: ${what}.`, 502)

  // A report's form is asked for once a slice and posted as often as needed.
  const forms = new Map<string, Form>()
  const post = async (query: string, fields: Record<string, string>) => {
    let form = forms.get(query)
    if (!form) {
      const found = pages.organizateListForm(await client.page(query))
      if (!found) throw changed(query)
      forms.set(query, form = found)
    }
    return client.page('', withFields(form, fields))
  }
  const report = (id: number, fields: Record<string, string> = {}) => post(`opcion=estadisticas&vista=resultados&id=${id}`, { pag_act: '1', pag_reg: '0', ...fields })
  const need = <R>(rows: R[] | null, what: string): R[] => { if (!rows) throw changed(what); return rows }

  while ((p.listIndex ?? 0) < ORGANIZATE_LISTS.length) {
    if (late()) return false
    const list: ListName = ORGANIZATE_LISTS[p.listIndex ?? 0]!

    if (list === 'list') {
      const rows = need(pages.parseOrganizatePatientList(await report(2)), 'the patient list')
      if (!rows.length) throw changed('the patient list is empty')
      await save('list', 1, rows)
    } else if (list === 'catalogue') {
      await save('treatments', 1, need(pages.parseOrganizateTreatments(await post('opcion=tratamientos&ini=1', { pag_act: '1', pag_reg: '100000' })), 'treatments'))
      await save('bonoTypes', 1, need(pages.parseOrganizateBonoTypes(await post('opcion=bonos&ini=1', { pag_act: '1', pag_reg: '100000' })), 'bonos'))
    } else if (list === 'appointments') {
      const top = now.getUTCFullYear() + 2
      const at = p.cursor ? (JSON.parse(p.cursor) as { y: number; empty: number }) : { y: top, empty: 0 }
      while (at.y >= FIRST_YEAR && at.empty < EMPTY_YEARS) {
        if (late()) return false
        const rows = need(pages.parseOrganizateAppointments(await report(1, { fini: `01/01/${at.y}`, ffin: `31/12/${at.y}` })), `appointments of ${at.y}`)
        if (rows.length) await save('appointments', at.y, rows)
        at.empty = rows.length || at.y >= now.getUTCFullYear() ? 0 : at.empty + 1
        at.y--
        Object.assign(p, { page: top - at.y + 1, cursor: JSON.stringify(at) })
        beat(p)
      }
    } else if (list === 'cancellations') {
      const at = p.cursor ? (JSON.parse(p.cursor) as { from: string; until: string; s: number }) : await (async () => {
        const days = (await store.load<{ fecha: string }>(pass, 'appointments')).map((a) => organizateDate(a.fecha)).filter((d): d is string => !!d).sort()
        const today = now.toISOString().slice(0, 10)
        // Booked ahead and cancelled can be later than anything still booked.
        const last = days.at(-1) && days.at(-1)! > today ? days.at(-1)! : today
        return { from: days[0] ?? today, until: new Date(day(last).getTime() + CANCELLATION_DAYS * 86_400_000).toISOString().slice(0, 10), s: 1 }
      })()
      p.pageCount = at.s - 1 + Math.ceil((day(at.until).getTime() - day(at.from).getTime() + 1) / (CANCELLATION_DAYS * 86_400_000))
      while (at.from <= at.until) {
        if (late()) return false
        const end = new Date(day(at.from).getTime() + (CANCELLATION_DAYS - 1) * 86_400_000)
        const rows = need(pages.parseOrganizateCancellations(await report(6, { fini: dmy(day(at.from)), ffin: dmy(end) })), 'cancellations')
        if (rows.length) await save('cancellations', at.s, rows)
        at.from = new Date(end.getTime() + 86_400_000).toISOString().slice(0, 10)
        at.s++
        Object.assign(p, { page: at.s, cursor: JSON.stringify(at) })
        beat(p)
      }
    } else if (list === 'money') {
      const until = `31/12/${now.getUTCFullYear() + 1}`
      await save('payments', 1, need(pages.parseOrganizatePayments(await post('opcion=caja_resumen&ini=1', { pag_act: '1', pag_reg: '100000', accion: '', fecha_ini: '01/01/2000', fecha_fin: until })), 'payments'))
      await save('debts', 1, need(pages.parseOrganizateDebts(await post('opcion=morosidad&ini=1', { pag_act: '1', pag_reg: '100000', tipo_listado: 'concepto' })), 'debts'))
    } else {
      // Per patient. Only those who were ever seen have a history to walk.
      const everyone = await store.load<{ id: string; primera: string; ultima: string }>(pass, 'list')
      const targets = list === 'patients' ? everyone : everyone.filter((x) => x.primera || x.ultima)
      // `m`: months of that patient's history already read, for a slice that ends inside one.
      const at = p.cursor ? (JSON.parse(p.cursor) as { i: number; m?: number }) : { i: 0 }
      const keep = () => { Object.assign(p, { page: at.i + 1, cursor: JSON.stringify(at) }); beat(p) }
      Object.assign(p, { page: at.i + 1, pageCount: targets.length })
      while (at.i < targets.length) {
        if (late()) return false
        if (list === 'patients') {
          // What a slice has time for is saved, even if that is not a whole batch.
          const start = at.i
          const rows: OrganizateRecord[] = []
          for (const x of targets.slice(start, start + BATCH)) {
            if (rows.length && late()) break
            rows.push({
              id: x.id,
              patient: need(pages.parseOrganizatePatient(await client.page(`opcion=pacientes&vista=pacientes_edit&id_pac=${x.id}`), x.id), 'a patient\'s details') as OrganizateRecord['patient'],
              bonos: need(pages.parseOrganizateBonos(await client.page(`opcion=pacientes&vista=bonos_list&tb=c&id_pac=${x.id}`)), 'a patient\'s bonos'),
            })
            p.page = start + rows.length + 1
            beat(p)
          }
          await save('records', start + 1, rows)
          at.i += rows.length
          p.done = (p.done ?? 0) + rows.length
          keep()
          continue
        }
        const { id } = targets[at.i]!
        const history = await client.page(`opcion=pacientes&vista=historial_list&id_pac=${id}`)
        const form = pages.organizateHistoryForm(history)
        if (!form) throw changed('a patient\'s history')
        // Oldest first: a month added while the read is stopped goes at the end.
        const months = pages.parseOrganizateMonths(history).sort()
        for (let m = at.m ?? 0; m < months.length; m++) {
          if (m > (at.m ?? 0) && late()) { at.m = m; keep(); return false }
          const html = await client.page('', [
            ...withFields(form, { vista: 'historial_bloque', sc: '1', codigo: months[m]!, id_pac: id }).filter(([k]) => k !== 'filtros[]'),
            ...DOCUMENT_KINDS.map((k): [string, string] => ['filtros[]', k]),
          ])
          const docs = pages.parseOrganizateDocs(html, months[m]!).map((d) => ({ ...d, patientId: id }))
          if (docs.length) await save('docs', (at.i + 1) * 1000 + m, docs)
        }
        at.i++
        delete at.m
        p.done = (p.done ?? 0) + 1
        keep()
      }
    }
    next()
    beat(p)
  }
  return true
}

// --- resting when Organízate asks to -------------------------------------------------------

const resting = (p: ImportJobProgress) => !!p.limited && Date.parse(p.limited.until) > Date.now()

/** Organízate refused: note until when to leave it alone, or give up when it has been refusing for hours. */
export function organizateRest(p: ImportJobProgress, now = Date.now()): ImportJobProgress {
  const since = p.limited?.since ?? new Date(now).toISOString()
  if (now - Date.parse(since) > MAX_REST_MS) throw new OrganizateLimitError()
  const tries = (p.limited?.tries ?? 0) + 1
  const minutes = REST_MINUTES[Math.min(tries, REST_MINUTES.length) - 1]!
  return { ...p, limited: { since, tries, until: new Date(now + minutes * 60_000).toISOString() } }
}

async function connect(admin: Admin, accountId: string, t: T) {
  const login = await organizateSavedConnection(admin, accountId)
  if (!login) throw new OrganizateError(t('No Organízate connection is saved. Set it up in Settings > Import > Organízate > Connection.', 'No hay ninguna conexión con Organízate guardada. Configúrala en Ajustes > Importar > Organízate > Conexión.'), 400)
  return organizateClientFor(admin, accountId, login)
}

export async function organizateReadSlice(
  admin: Admin,
  job: ImportJob,
  progress: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  t: T,
): Promise<Outcome> {
  if (resting(progress)) return { progress, rest: true }
  const accountId = job.account_id
  const client = await connect(admin, accountId, t)
  const p: ImportJobProgress = { ...progress }
  // Any page that is answered ends the refusal.
  const answered: Pages = { page: async (query, form) => { const html = await client.page(query, form); delete p.limited; return html } }
  let done = false
  try {
    done = await organizateReadInto(answered, supabaseOrganizateStore(admin, accountId), p, deadline, beat)
  } catch (e) {
    if (e instanceof OrganizateLimitError) return { progress: organizateRest(p), rest: true }
    throw e
  }
  if (!done) return { progress: p }
  await finishRead(admin, accountId, { readAt: new Date().toISOString(), pass: p.pass! })
  return { progress: p, result: { step: 'read', written: p.records ?? 0, errors: [], warnings: [] } }
}

// --- import steps ---------------------------------------------------------------------

export async function organizateApplySlice(
  admin: Admin,
  job: ImportJob,
  kind: OrganizateStepKind,
  options: ImportJobOptions,
  progress: ImportJobProgress,
  beat: (live: ImportJobProgress) => void,
  t: T,
  run: (plan: OrganizatePlan, p: ImportJobProgress) => Promise<Outcome>,
): Promise<Outcome> {
  if (resting(progress)) return { progress, rest: true }
  const accountId = job.account_id
  const p: ImportJobProgress = { ...progress, phase: 'apply' }
  const snapshot = await loadSnapshot(admin, accountId)
  if (!snapshot) {
    return { progress: p, result: { step: kind, written: 0, errors: [t('Nothing has been read from Organízate yet.', 'Aún no se ha leído nada de Organízate.')], warnings: [] } }
  }
  let limited = false
  const client = kind === 'files' && !options.dryRun ? await connect(admin, accountId, t) : null
  const fetchFile = async (f: OrganizateFileRow, patientId: string) => {
    try {
      const bytes = await client!.pdf(f.query)
      delete p.limited
      if (!bytes) return 'missing' as const
      // Keyed on Organízate's own number, so a re-run writes the same object again.
      const storagePath = `${accountId}/${patientId}/oz-${f.docId}-${sanitizeStorageFilename(f.fileName)}`
      const { error } = await admin.storage.from('patient-files').upload(storagePath, bytes, { contentType: 'application/pdf', upsert: true })
      if (error) throw new Error(error.message)
      return { storagePath, size: bytes.length }
    } catch (e) {
      if (!(e instanceof OrganizateLimitError)) throw e
      limited = true
      return 'limited' as const
    }
  }
  const plan = await organizateImporter({ supabase: admin, accountId, clinicId: job.clinic_id, t, fetchFile, compressFile: (id) => compressStoredFile(admin, accountId, id) })
    .plan(kind, snapshot, { quietUpcoming: options.quietUpcoming ?? true })

  if (options.dryRun) {
    beat(p)
    return {
      progress: p,
      result: { step: kind, written: 0, errors: [], warnings: plan.warnings.slice(0, 50), dryRun: true, stats: plan.stats.map(({ label, value }) => ({ label, value })), wouldWrite: plan.total },
    }
  }
  const outcome = await run(plan, p)
  // Waiting for Organízate is not a step that makes no progress.
  if (limited) return { progress: organizateRest({ ...outcome.progress, stalls: 0 }), rest: true }
  return outcome
}
