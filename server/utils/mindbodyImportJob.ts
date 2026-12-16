import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '~/types/database.types'
import { mindbodyApiKey, mindbodyGet, mindbodyPage, mindbodySavedConnection, MindbodyError, type MindbodyConnection } from '~/server/utils/mindbody'
import { mindbodyImporter, MINDBODY_STEP_LISTS, type MindbodyPlan, type MindbodyStepKind } from '~/utils/mindbodyImport'
import { mindbodyInfoTargets, mindbodyVisitTargets, type MindbodySnapshot, type MindbodyWho } from '~/utils/mindbodyRows'
import type { ImportJobProgress, ImportJobStepResult } from '~/utils/importJobReport'
import type { ImportJob, ImportJobOptions } from '~/server/utils/importJobs'

// The Mindbody half of server-side imports (server/utils/importJobs.ts runs
// the slices; this says what a Mindbody slice does).
//
// READ walks MINDBODY_LISTS into import_snapshots under a pass id of its own,
// saving every page as it arrives, and only makes that pass the copy once the
// last list is read -- so a read that stops half way never leaves the steps
// planning from a mix of two days. In order:
//
//   site, locations, programs,        one or a few pages each
//   session types, staff, pricing
//   options, contracts (per location)
//   clients                           200 a page
//   appointments                      the site's staff appointments, a year
//                                     at a time, from two years ahead back to
//                                     the last year that had any
//   sales                             the same, from this year back
//   visits                            class visits, per client being
//                                     imported, only when the site has classes
//   clientinfo                        packages and contracts still running,
//                                     per client with something recent
//                                     (mindbodyInfoTargets)
//
// The per-client lists are what Mindbody bills by the call, so they ask only
// for the clients the import brings.
//
// The import steps then plan from that copy (utils/mindbodyImport.ts) and
// write in chunks a slice can stop between. With options.dryRun they plan and
// stop: each step's result says what it WOULD have written.

type Admin = SupabaseClient<Database>
type Outcome = { progress: ImportJobProgress; result?: ImportJobStepResult }
const SOURCE = 'mindbody'

export const MINDBODY_LISTS = ['site', 'locations', 'programs', 'sessiontypes', 'staff', 'services', 'contracts', 'clients', 'appointments', 'sales', 'visits', 'clientinfo'] as const
export type MindbodyListName = (typeof MINDBODY_LISTS)[number]

/** Per-client lists: this many clients a batch, saved as one page per batch. */
const CLIENT_BATCH = 24
const CLIENT_CONCURRENCY = 4
/** Pages of one year's appointments or sales asked for at once. */
const PAGE_CONCURRENCY = 3
/** The walk back through the years stops after this many empty ones in a row, or at FIRST_YEAR. */
const EMPTY_YEARS = 3
const FIRST_YEAR = 2000
/** How far ahead appointments are read. */
const YEARS_AHEAD = 2

const whoOf = (options: ImportJobOptions): MindbodyWho => (options.who === 'everyone' ? 'everyone' : 'patients')

// --- what is kept of each record ------------------------------------------------------
// Only what the import reads: a site's clients and sales are large, and a
// contract carries its whole legal text.

const pick = <T extends Record<string, unknown>>(row: T, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]))
type Row = Record<string, unknown>

const KEEP = {
  site: ['Id', 'Name', 'CurrencyIsoCode', 'CountryCode', 'TimeZone'],
  locations: ['Id', 'Name'],
  programs: ['Id', 'Name', 'ScheduleType'],
  sessiontypes: ['Id', 'Name', 'Type', 'DefaultTimeLength', 'ProgramId'],
  staff: ['Id', 'FirstName', 'LastName', 'DisplayName', 'Name'],
  services: ['Id', 'ProductId', 'Name', 'Price', 'Count', 'Type', 'ExpirationType', 'ExpirationUnit', 'ExpirationLength', 'ProgramId', 'Discontinued'],
  contracts: ['Id', 'Name', 'AutopaySchedule'],
  clients: [
    'Id', 'UniqueId', 'FirstName', 'LastName', 'BirthDate', 'Email', 'MobilePhone', 'HomePhone', 'WorkPhone', 'AddressLine1', 'AddressLine2', 'City', 'State',
    'PostalCode', 'Country', 'CreationDate', 'Notes', 'Gender', 'ReferredBy', 'RedAlert', 'YellowAlert', 'EmergencyContactInfoName', 'EmergencyContactInfoPhone',
    'EmergencyContactInfoEmail', 'EmergencyContactInfoRelationship', 'Active', 'IsProspect', 'AccountBalance', 'ClientRelationships',
  ],
  appointments: ['Id', 'Status', 'StartDateTime', 'EndDateTime', 'Duration', 'StaffId', 'Staff', 'ClientId', 'SessionTypeId', 'ProgramId', 'LocationId', 'Notes', 'IsWaitlist'],
  visits: ['Id', 'ClassId', 'AppointmentId', 'ClientId', 'Name', 'StartDateTime', 'EndDateTime', 'StaffId', 'LocationId', 'AppointmentStatus', 'LateCancelled', 'Missed', 'SignedIn'],
  clientServices: ['Id', 'ProductId', 'Name', 'Count', 'Remaining', 'ActiveDate', 'ExpirationDate', 'PaymentDate', 'Returned'],
  clientContracts: ['Id', 'ContractID', 'ContractName', 'AutopayStatus', 'StartDate', 'EndDate', 'TerminationDate', 'NormalAutoPay', 'PayerClientId'],
} as const

const trimSale = (s: Row) => ({
  ...pick(s, ['Id', 'SaleDateTime', 'SaleDate', 'ClientId', 'LocationId']),
  PurchasedItems: ((s.PurchasedItems as Row[] | undefined) ?? []).map((i) => pick(i, ['Id', 'IsService', 'Description', 'ContractId', 'TotalAmount', 'Returned'])),
  Payments: ((s.Payments as Row[] | undefined) ?? []).map((p) => pick(p, ['Id', 'Amount', 'Type', 'Method'])),
})
const trimAppointment = (a: Row) => {
  const kept = pick(a, KEEP.appointments)
  const staff = a.Staff as Row | null | undefined
  return { ...kept, ...(staff ? { Staff: pick(staff, ['Id', 'FirstName', 'LastName', 'DisplayName']) } : {}) }
}

// --- the copy, in import_snapshots ---------------------------------------------------

/** Where a read keeps its pages: import_snapshots on the server, memory in a test. */
export interface MindbodyStore {
  savePage(pass: string, list: string, page: number, rows: unknown[]): Promise<void>
  loadList<T>(pass: string, list: string): Promise<T[]>
}

interface MindbodyMeta { readAt: string; siteId: string; pass: string; pages: Partial<Record<string, number>> }

const pageKey = (pass: string, list: string, page: number) => `page:${pass}:${list}:${String(page).padStart(5, '0')}`
const idOf = (r: unknown) => (r as { Id?: unknown; id?: unknown })?.Id ?? (r as { id?: unknown })?.id

export function supabaseMindbodyStore(admin: Admin, accountId: string): MindbodyStore {
  return {
    async savePage(pass, list, page, rows) {
      const { error } = await admin
        .from('import_snapshots')
        .upsert({ account_id: accountId, source: SOURCE, key: pageKey(pass, list, page), data: rows as Json, updated_at: new Date().toISOString() }, { onConflict: 'account_id,source,key' })
      if (error) throw new Error(`import_snapshots: ${error.message}`)
    },
    // Every record a pass saved for one list, de-duplicated by id (a record
    // can come back on two pages when the list moves while it is read).
    async loadList<T>(pass: string, list: string) {
      const byId = new Map<unknown, T>()
      const prefix = `page:${pass}:${list}:`
      for (let from = 0; ; from += 20) {
        const { data, error } = await admin.from('import_snapshots').select('data').eq('account_id', accountId).eq('source', SOURCE).like('key', `${prefix}%`).order('key').range(from, from + 19)
        if (error) throw new Error(`import_snapshots: ${error.message}`)
        for (const row of data ?? []) for (const r of (row.data as unknown as T[]) ?? []) byId.set(idOf(r) ?? randomUUID(), r)
        if (!data || data.length < 20) break
      }
      return [...byId.values()]
    },
  }
}

/** The in-memory store a test or a one-off check reads into. */
export function memoryMindbodyStore(): MindbodyStore & { pages: Map<string, unknown[]> } {
  const pages = new Map<string, unknown[]>()
  return {
    pages,
    async savePage(pass, list, page, rows) { pages.set(pageKey(pass, list, page), rows) },
    async loadList<T>(pass: string, list: string) {
      const byId = new Map<unknown, T>()
      const prefix = `page:${pass}:${list}:`
      for (const key of [...pages.keys()].filter((k) => k.startsWith(prefix)).sort()) for (const r of pages.get(key) as T[]) byId.set(idOf(r) ?? randomUUID(), r)
      return [...byId.values()]
    },
  }
}

async function loadMeta(admin: Admin, accountId: string): Promise<MindbodyMeta | null> {
  const { data, error } = await admin.from('import_snapshots').select('data').eq('account_id', accountId).eq('source', SOURCE).eq('key', 'meta').maybeSingle()
  if (error) throw new Error(`import_snapshots: ${error.message}`)
  return (data?.data as unknown as MindbodyMeta) ?? null
}

/** Makes `meta.pass` the copy, then removes every page that belongs to any other pass. */
async function finishRead(admin: Admin, accountId: string, meta: MindbodyMeta) {
  const { error } = await admin
    .from('import_snapshots')
    .upsert({ account_id: accountId, source: SOURCE, key: 'meta', data: meta as unknown as Json, updated_at: new Date().toISOString() }, { onConflict: 'account_id,source,key' })
  if (error) throw new Error(`import_snapshots: ${error.message}`)
  const { error: dropError } = await admin.from('import_snapshots').delete().eq('account_id', accountId).eq('source', SOURCE).like('key', 'page:%').not('key', 'like', `page:${meta.pass}:%`)
  if (dropError) throw new Error(`import_snapshots: ${dropError.message}`)
}

/** The snapshot's lists from a store, only the ones asked for (the others empty): sales alone can be most of a site. */
export async function mindbodySnapshotFrom(store: MindbodyStore, meta: Pick<MindbodyMeta, 'readAt' | 'siteId' | 'pass'>, lists: readonly MindbodyListName[] = MINDBODY_LISTS): Promise<MindbodySnapshot> {
  const want = new Set(lists)
  const load = async <T>(list: MindbodyListName): Promise<T[]> => (want.has(list) ? store.loadList<T>(meta.pass, list) : [])
  const [site, locations, programs, sessionTypes, staff, services, contracts, clients, appointments, sales, visits, clientInfo] = await Promise.all([
    load<MindbodySnapshot['site'] & object>('site'), load<never>('locations'), load<never>('programs'), load<never>('sessiontypes'), load<never>('staff'),
    load<never>('services'), load<never>('contracts'), load<never>('clients'), load<never>('appointments'), load<never>('sales'), load<never>('visits'), load<never>('clientinfo'),
  ])
  return { readAt: meta.readAt, siteId: meta.siteId, site: site[0] ?? null, locations, programs, sessionTypes, staff, services, contracts, clients, appointments, sales, visits, clientInfo }
}

/** The finished copy, or null when Mindbody has never been read in full. */
export async function loadMindbodySnapshot(admin: Admin, accountId: string, lists?: readonly MindbodyListName[]): Promise<MindbodySnapshot | null> {
  const meta = await loadMeta(admin, accountId)
  if (!meta) return null
  return mindbodySnapshotFrom(supabaseMindbodyStore(admin, accountId), meta, lists)
}

/** "Forget the copy": everything read from Mindbody for this clinic. */
export async function dropMindbodySnapshot(admin: Admin, accountId: string) {
  const { error } = await admin.from('import_snapshots').delete().eq('account_id', accountId).eq('source', SOURCE)
  if (error) throw new Error(`import_snapshots: ${error.message}`)
}

// --- reading Mindbody ----------------------------------------------------------------

/** The paged site-wide lists: where each is, and what its rows are called in the answer. */
const PAGED: Partial<Record<MindbodyListName, { path: string; key: string; keep: readonly string[]; params?: Record<string, string | boolean> }>> = {
  site: { path: '/site/sites', key: 'Sites', keep: KEEP.site },
  locations: { path: '/site/locations', key: 'Locations', keep: KEEP.locations },
  programs: { path: '/site/programs', key: 'Programs', keep: KEEP.programs },
  sessiontypes: { path: '/site/sessiontypes', key: 'SessionTypes', keep: KEEP.sessiontypes },
  staff: { path: '/staff/staff', key: 'StaffMembers', keep: KEEP.staff },
  services: { path: '/sale/services', key: 'Services', keep: KEEP.services },
  // Inactive clients are left out unless asked for, and they are most of a
  // site's history: the sandbox lists 4,538 clients without it and 15,451
  // with it, and 26,021 of its 36,010 appointments are with the others.
  clients: { path: '/client/clients', key: 'Clients', keep: KEEP.clients, params: { includeInactive: true } },
}

const yearOf = (now: Date) => now.getUTCFullYear()

/**
 * Reads as much of Mindbody as there is time for, into `store`, carrying on
 * from `progress`. Returns with `done` once every list is read; the caller
 * then makes the pass the copy.
 */
export async function mindbodyReadInto(
  conn: MindbodyConnection,
  store: MindbodyStore,
  who: MindbodyWho,
  progress: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  now = new Date(),
): Promise<{ progress: ImportJobProgress; done: boolean }> {
  const p: ImportJobProgress = { ...progress, phase: 'read', listCount: MINDBODY_LISTS.length }
  if (!p.pass) Object.assign(p, { pass: randomUUID(), listIndex: 0, page: 1, cursor: undefined, pagesRead: {}, records: 0, done: 0 })
  const pass = p.pass!
  const next = (list: MindbodyListName, pages: number) => {
    p.pagesRead = { ...p.pagesRead, [list]: pages }
    Object.assign(p, { listIndex: (p.listIndex ?? 0) + 1, page: 1, pageCount: undefined, cursor: undefined })
  }
  const saved = async (list: string, page: number, rows: unknown[]) => {
    if (rows.length) await store.savePage(pass, list, page, rows)
    p.records = (p.records ?? 0) + rows.length
  }

  while ((p.listIndex ?? 0) < MINDBODY_LISTS.length) {
    if (Date.now() >= deadline) return { progress: p, done: false }
    const list = MINDBODY_LISTS[p.listIndex ?? 0]!
    const page = p.page ?? 1

    const paged = PAGED[list]
    if (paged) {
      // The site list is not the user's: it needs no staff login.
      const res = list === 'site'
        ? { rows: (await mindbodyGet<{ Sites?: Row[] }>(conn, paged.path, {}, { staff: false })).Sites ?? [], total: 1 }
        : await mindbodyPage<Row>(conn, paged.path, paged.key, (page - 1) * 200, paged.params)
      await saved(list, page, res.rows.map((r) => pick(r, paged.keep)))
      if (page === 1) p.pageCount = Math.max(1, Math.ceil(res.total / 200))
      p.done = (p.done ?? 0) + 1
      if (res.rows.length < 200 || page >= (p.pageCount ?? 1)) next(list, page)
      else p.page = page + 1
      beat(p)
      continue
    }

    if (list === 'contracts') {
      // Sold per location: each location's list, page by page.
      const locations = await store.loadList<{ Id: number }>(pass, 'locations')
      const at = p.cursor ? (JSON.parse(p.cursor) as { l: number; off: number; s: number }) : { l: 0, off: 0, s: 1 }
      p.pageCount = Math.max(1, locations.length)
      while (at.l < locations.length) {
        if (Date.now() >= deadline) return { progress: p, done: false }
        const res = await mindbodyPage<Row>(conn, '/sale/contracts', 'Contracts', at.off, { LocationId: locations[at.l]!.Id })
        if (res.rows.length) { await saved(list, at.s, res.rows.map((r) => pick(r, KEEP.contracts))); at.s++ }
        if (res.rows.length === 200 && at.off + 200 < res.total) at.off += 200
        else { at.l++; at.off = 0; p.done = (p.done ?? 0) + 1 }
        Object.assign(p, { page: at.l + 1, cursor: JSON.stringify(at) })
        beat(p)
      }
      next(list, at.s - 1)
      continue
    }

    if (list === 'appointments' || list === 'sales') {
      // A year at a time, from the newest back, until three years in a row
      // have nothing. The first page of a year says how many there are; the
      // rest of the year's pages are asked for a few at once.
      const top = yearOf(now) + (list === 'appointments' ? YEARS_AHEAD : 0)
      const at = p.cursor ? (JSON.parse(p.cursor) as { y: number; off: number; total: number | null; empty: number; s: number }) : { y: top, off: 0, total: null, empty: 0, s: 1 }
      const ask = (offset: number) => list === 'appointments'
        ? mindbodyPage<Row>(conn, '/appointment/staffappointments', 'Appointments', offset, { startDate: `${at.y}-01-01`, endDate: `${at.y}-12-31` })
        : mindbodyPage<Row>(conn, '/sale/sales', 'Sales', offset, { startSaleDateTime: `${at.y}-01-01T00:00:00`, endSaleDateTime: `${at.y}-12-31T23:59:59` })
      const trim: (r: Row) => unknown = list === 'appointments' ? trimAppointment : trimSale
      while (at.y >= FIRST_YEAR && !(at.empty >= EMPTY_YEARS && at.y < yearOf(now))) {
        if (Date.now() >= deadline) return { progress: p, done: false }
        const offsets = at.total === null ? [at.off] : Array.from({ length: PAGE_CONCURRENCY }, (_, i) => at.off + i * 200).filter((o) => o < at.total!)
        const pages = await Promise.all(offsets.map(ask))
        for (const res of pages) {
          if (res.rows.length) { await saved(list, at.s, res.rows.map(trim)); at.s++ }
          p.done = (p.done ?? 0) + 1
        }
        if (at.total === null) at.total = pages[0]!.total
        at.off = offsets[offsets.length - 1]! + 200
        if (!at.total || at.off >= at.total || pages.some((r) => r.rows.length < 200)) {
          at.empty = at.total ? 0 : at.y <= yearOf(now) ? at.empty + 1 : 0
          Object.assign(at, { y: at.y - 1, off: 0, total: null })
        }
        Object.assign(p, { page: top - at.y + 1, pageCount: top - FIRST_YEAR + 1, cursor: JSON.stringify(at) })
        beat(p)
      }
      next(list, at.s - 1)
      continue
    }

    // Per client: class visits, then what each client holds. Who is asked for
    // was settled by the lists already read, and is kept beside them so every
    // slice walks the same list.
    const targetList = `${list}-targets`
    let targets: string[]
    if (!p.cursor) {
      const [clients, appointments, sales, visits] = await Promise.all([
        store.loadList<never>(pass, 'clients'), store.loadList<never>(pass, 'appointments'), store.loadList<never>(pass, 'sales'),
        list === 'clientinfo' ? store.loadList<never>(pass, 'visits') : Promise.resolve([]),
      ])
      if (list === 'visits') {
        // Only a site that runs classes has class visits to read: one request finds out.
        const from = `${yearOf(now) - 3}-01-01T00:00:00`
        const until = `${yearOf(now) + 1}-12-31T23:59:59`
        const classes = await mindbodyGet<{ PaginationResponse?: { TotalResults?: number } }>(conn, '/class/classes', { startDateTime: from, endDateTime: until, limit: 1 })
        targets = Number(classes.PaginationResponse?.TotalResults ?? 0) > 0 ? mindbodyVisitTargets({ clients, appointments, sales }, who) : []
      } else {
        targets = mindbodyInfoTargets({ clients, appointments, sales, visits }, who, now)
      }
      await store.savePage(pass, targetList, 1, targets.map((id) => ({ id })))
      Object.assign(p, { cursor: JSON.stringify({ i: 0, s: 1 }), pageCount: Math.max(1, Math.ceil(targets.length / CLIENT_BATCH)) })
    } else {
      targets = (await store.loadList<{ id: string }>(pass, targetList)).map((x) => x.id)
    }
    // How far through the clients, and the next page to save (only batches with something are saved).
    const at = JSON.parse(p.cursor!) as { i: number; s: number }
    const visitsUntil = `${yearOf(now) + YEARS_AHEAD}-12-31`
    while (at.i < targets.length) {
      if (Date.now() >= deadline) return { progress: p, done: false }
      const batch = targets.slice(at.i, at.i + CLIENT_BATCH)
      const found: unknown[] = []
      const queue = [...batch]
      await Promise.all(Array.from({ length: CLIENT_CONCURRENCY }, async () => {
        for (let id; (id = queue.shift());) {
          if (list === 'visits') {
            for (let off = 0; ; off += 200) {
              const res = await mindbodyPage<Row>(conn, '/client/clientvisits', 'Visits', off, { clientId: id, startDate: `${FIRST_YEAR}-01-01`, endDate: visitsUntil })
              for (const v of res.rows) if (v.ClassId) found.push({ ...pick(v, KEEP.visits), ClientId: v.ClientId ?? id })
              if (res.rows.length < 200 || off + 200 >= res.total) break
            }
          } else {
            const res = await mindbodyGet<{ ClientServices?: Row[]; ClientContracts?: Row[] }>(conn, '/client/clientcompleteinfo', { clientId: id, ShowActiveOnly: true })
            const services = (res.ClientServices ?? []).map((x) => pick(x, KEEP.clientServices))
            const contracts = (res.ClientContracts ?? []).map((x) => pick(x, KEEP.clientContracts))
            if (services.length || contracts.length) found.push({ Id: id, services, contracts })
          }
        }
      }))
      if (found.length) { await saved(list, at.s, found); at.s++ }
      at.i += batch.length
      p.done = (p.done ?? 0) + 1
      Object.assign(p, { page: (p.page ?? 1) + 1, cursor: JSON.stringify(at) })
      beat(p)
    }
    next(list, at.s - 1)
  }
  return { progress: p, done: true }
}

function noConnection(t: (en: string, es: string) => string) {
  return new MindbodyError(t('No Mindbody connection is saved. Set it up in Settings > Import > Mindbody > Connection.', 'No hay ninguna conexión con Mindbody guardada. Configúrala en Ajustes > Importar > Mindbody > Conexión.'), 400)
}

export async function mindbodyReadSlice(
  admin: Admin,
  job: ImportJob,
  options: ImportJobOptions,
  progress: ImportJobProgress,
  deadline: number,
  beat: (live: ImportJobProgress) => void,
  t: (en: string, es: string) => string,
): Promise<Outcome> {
  const accountId = job.account_id
  const conn = await mindbodySavedConnection(admin, accountId, mindbodyApiKey())
  if (!conn) throw noConnection(t)
  const read = await mindbodyReadInto(conn, supabaseMindbodyStore(admin, accountId), whoOf(options), progress, deadline, beat)
  const p = read.progress
  if (!read.done) return { progress: p }
  await finishRead(admin, accountId, { readAt: new Date().toISOString(), siteId: conn.siteId, pass: p.pass!, pages: { ...p.pagesRead } })
  return { progress: p, result: { step: 'read', written: p.records ?? 0, errors: [], warnings: [] } }
}

// --- import steps ---------------------------------------------------------------------

export async function mindbodyApplySlice(
  admin: Admin,
  job: ImportJob,
  kind: MindbodyStepKind,
  options: ImportJobOptions,
  progress: ImportJobProgress,
  beat: (live: ImportJobProgress) => void,
  t: (en: string, es: string) => string,
  run: (plan: MindbodyPlan, p: ImportJobProgress) => Promise<Outcome>,
): Promise<Outcome> {
  const p: ImportJobProgress = { ...progress, phase: 'apply' }
  const snapshot = await loadMindbodySnapshot(admin, job.account_id, MINDBODY_STEP_LISTS[kind])
  if (!snapshot) {
    return { progress: p, result: { step: kind, written: 0, errors: [t('Nothing has been read from Mindbody yet.', 'Aún no se ha leído nada de Mindbody.')], warnings: [] } }
  }
  const plan = await mindbodyImporter({ supabase: admin, accountId: job.account_id, clinicId: job.clinic_id, t })
    .plan(kind, snapshot, { who: whoOf(options), quietUpcoming: options.quietUpcoming ?? true })

  if (options.dryRun) {
    beat(p)
    return {
      progress: p,
      result: { step: kind, written: 0, errors: [], warnings: plan.warnings.slice(0, 50), dryRun: true, stats: plan.stats.map(({ label, value }) => ({ label, value })), wouldWrite: plan.total },
    }
  }
  return run(plan, p)
}
