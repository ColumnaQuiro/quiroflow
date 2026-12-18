// Imports a CPM database (the clinic's own copy of "cpm.MDB", the Access
// program) into one QuiroFlow account: patients, appointments, charges and
// payments, and the bonos still running. What each table becomes is in
// scripts/cpm/rows.ts.
//
// Run it once per copy the clinic sends. A second run with a newer copy adds
// what is new and follows what changed, because every row is keyed by its CPM
// id ("CPM-" references), the way the in-app importers re-run:
//
//   * a patient's details follow CPM; notes, and anything left blank here, are
//     only ever filled, never overwritten;
//   * an appointment follows CPM unless QuiroFlow has acted on it (moved,
//     checked in, completed, cancelled here: utils/importAppointmentGuard.ts);
//     one CPM no longer has, still booked here, is cancelled;
//   * charges and payments are added, never changed, except that a charge's
//     paid/unpaid follows the account; a bono's sessions used only ever rise.
//
// Upcoming appointments come in with their reminders marked as sent, because
// CPM is still sending them while both run (--loud-upcoming to let QuiroFlow
// send them instead, on the run that moves the clinic over).
//
// Nothing is written without --apply: the default prints what would be.
//
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
//     npx jiti scripts/cpm-import.ts ~/Downloads/cpm_copia.MDB --account <uuid> [--apply]
//
// Options:
//   --account <uuid>       the QuiroFlow account (required)
//   --clinic <uuid>        the clinic appointments go into (default: the account's only clinic)
//   --only a,b             steps to run: patients, appointments, ledger, bonos (default: all, in that order)
//   --bonos-since <date>   bonos bought or used since then (default: twelve months ago)
//   --loud-upcoming        let QuiroFlow send the upcoming appointments' reminders
//   --offline              read the file and print what it holds; no database
//
// Writes go through the service role with the `x-audit-import` header, so the
// audit trail gets one row per step instead of one per patient and visit
// (20261124105403_import_writes_skip_row_audit.sql).
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { quiroflowKeeps } from '../utils/importAppointmentGuard'
import { quirocitasPractitionerMatcher } from '../utils/quirocitasRows'
import { cpmAppointments, cpmBonos, cpmLedger, cpmNameCase, cpmPatients, cpmTypeMinutes, CPM_ZONE, type CpmTables } from './cpm/rows'

type Step = 'patients' | 'appointments' | 'ledger' | 'bonos'
const STEPS: Step[] = ['patients', 'appointments', 'ledger', 'bonos']
const CHUNK = 500
const DEFAULT_MINUTES = 10

// --- arguments -------------------------------------------------------------------

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(`--${name}`)
const option = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }
const file = argv.find((a) => a.toLowerCase().endsWith('.mdb'))
const apply = flag('apply')
const offline = flag('offline')
const loudUpcoming = flag('loud-upcoming')
const accountId = option('account')
const only = (option('only')?.split(',').map((s) => s.trim()) ?? STEPS) as Step[]
const yearAgo = new Date()
yearAgo.setFullYear(yearAgo.getFullYear() - 1)
const bonosSince = option('bonos-since') ? new Date(`${option('bonos-since')}T00:00:00Z`) : yearAgo

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

if (!file) fail('Give the path to the .MDB file.')
if (!offline && !accountId) fail('--account <uuid> is required (or --offline to only read the file).')
for (const s of only) if (!STEPS.includes(s)) fail(`Unknown step "${s}": use ${STEPS.join(', ')}.`)

const nf = new Intl.NumberFormat('es-ES')
const euros = (c: number) => `${(c / 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`

// --- reading the file ---------------------------------------------------------------

async function readCpm(path: string): Promise<CpmTables> {
  const { default: MDBReader } = await import('mdb-reader')
  const reader = new MDBReader(readFileSync(path))
  const names = new Set(reader.getTableNames())
  if (!names.has('MPACIENTES') || !names.has('MAGENDA')) fail(`${path} has no MPACIENTES or MAGENDA table: it is not a CPM database.`)
  const table = (name: keyof CpmTables) => (names.has(name) ? reader.getTable(name).getData() : [])
  return {
    MPACIENTES: table('MPACIENTES'),
    MAGENDA: table('MAGENDA'),
    DHISTORIAL: table('DHISTORIAL'),
    DEXTRACTO: table('DEXTRACTO'),
    MBONOS: table('MBONOS'),
    MBONOS_PACIENTES: table('MBONOS_PACIENTES'),
    DBONOS: table('DBONOS'),
    DBONOS_TODOS: table('DBONOS_TODOS'),
    DBONOS_HISTORICO: table('DBONOS_HISTORICO'),
    MDOCTOR: table('MDOCTOR'),
    MTIPO_VISITA: table('MTIPO_VISITA'),
    MPRODUCTOS: table('MPRODUCTOS'),
  }
}

// --- the database --------------------------------------------------------------------

type Db = SupabaseClient
type Phone = { country_code: string; number: string }
type Result = { step: Step; written: number; errors: string[]; lines: string[] }

async function readAll<T>(db: Db, table: string, columns: string, refPrefix?: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(columns).eq('account_id', accountId!).order('id').range(from, from + 999)
    if (refPrefix) q = q.like('external_reference', `${refPrefix}%`)
    const { data, error } = await q
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data as T[]))
    if (!data || data.length < 1000) return out
  }
}

async function inChunks<T>(items: T[], run: (chunk: T[]) => Promise<void>, label: string) {
  for (let i = 0; i < items.length; i += CHUNK) {
    await run(items.slice(i, i + CHUNK))
    process.stdout.write(`\r  ${label}: ${nf.format(Math.min(i + CHUNK, items.length))} / ${nf.format(items.length)}   `)
  }
  if (items.length) process.stdout.write('\n')
}

async function withConcurrency<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await run(items[next++]!)
  }))
}

async function patientIds(db: Db) {
  const rows = await readAll<{ id: string; external_reference: string }>(db, 'patients', 'id, external_reference', 'CPM-')
  return new Map(rows.map((r) => [r.external_reference, r.id]))
}

async function practitionerMatcher(db: Db) {
  const { data, error } = await db.from('team_members').select('id, full_name, is_practitioner').eq('account_id', accountId!).is('deleted_at', null)
  if (error) throw new Error(`team_members: ${error.message}`)
  const members = data ?? []
  const practitioners = members.some((m) => m.is_practitioner) ? members.filter((m) => m.is_practitioner) : members
  return quirocitasPractitionerMatcher(practitioners)
}

// --- 1 · patients ----------------------------------------------------------------------

const OVERWRITE = ['first_name', 'last_name', 'email', 'date_of_birth', 'national_id', 'address', 'postal_code', 'city', 'gender', 'occupation'] as const
const FILL = ['notes', 'referral_source'] as const

/** Each patient's practitioner: whoever saw them at their latest attended visit. */
function usualPractitioners(t: CpmTables) {
  const names = new Map(t.MDOCTOR.map((d) => [d.ID_DOCTOR, cpmNameCase(d.DOCTOR)]))
  const latest = new Map<number, { at: number; doctor: number }>()
  for (const a of t.MAGENDA) {
    if (Number(a.status) !== 1 || !a.ID_DOCTOR || !(a.FECHA instanceof Date)) continue
    const was = latest.get(a.PACIENTE)
    if (!was || +a.FECHA > was.at) latest.set(a.PACIENTE, { at: +a.FECHA, doctor: a.ID_DOCTOR })
  }
  const out = new Map<number, string>()
  for (const [patient, { doctor }] of latest) { const name = names.get(doctor); if (name) out.set(patient, name) }
  return out
}

async function stepPatients(db: Db, t: CpmTables, clinicId: string): Promise<Result> {
  const lines: string[] = []
  const errors: string[] = []
  const practitioner = await practitionerMatcher(db)
  const people = cpmPatients(t)
  const usual = usualPractitioners(t)

  type Here = { id: string; external_reference: string | null; default_practitioner_id: string | null } & Record<(typeof OVERWRITE)[number] | (typeof FILL)[number], string | null>
  const existing = await readAll<Here>(db, 'patients', `id, external_reference, default_practitioner_id, ${[...OVERWRITE, ...FILL].join(', ')}`)
  const byRef = new Map(existing.filter((p) => p.external_reference).map((p) => [p.external_reference!, p]))
  // Someone added by hand before the import is the same person, by e-mail -- only a record no import has claimed.
  const byEmail = new Map(existing.filter((p) => !p.external_reference && p.email).map((p) => [p.email!.toLowerCase(), p]))

  const inserts: { row: Record<string, unknown>; phones: Phone[] }[] = []
  const updates: { id: string; changes: Record<string, unknown>; phones: Phone[] }[] = []
  let unchanged = 0
  for (const p of people) {
    const usualName = usual.get(p.cpmId) ?? null
    const practitionerId = usualName ? practitioner(usualName) : null
    const found = byRef.get(p.ref) ?? (p.fields.email ? byEmail.get(p.fields.email) : undefined)
    if (!found) {
      inserts.push({
        // Every optional key on every row: a bulk insert sends NULL for a key only some rows carry anyway.
        row: {
          ...p.fields, notes: p.notes, account_id: accountId, clinic_id: clinicId, external_reference: p.ref,
          default_practitioner_id: practitionerId, default_practitioner_name: usualName, created_at: p.createdAt ?? new Date().toISOString(),
        },
        phones: p.phones,
      })
      continue
    }
    if (!byRef.has(p.ref)) byEmail.delete(p.fields.email!)
    const changes: Record<string, unknown> = {}
    for (const k of OVERWRITE) {
      const to = p.fields[k] ?? null
      if (to !== null && to !== found[k]) changes[k] = to
    }
    if (p.notes && !found.notes?.trim()) changes.notes = p.notes
    if (p.fields.referral_source && !found.referral_source?.trim()) changes.referral_source = p.fields.referral_source
    if (!found.external_reference) changes.external_reference = p.ref
    if (practitionerId && !found.default_practitioner_id) changes.default_practitioner_id = practitionerId
    if (!Object.keys(changes).length && !p.phones.length) { unchanged++; continue }
    updates.push({ id: found.id, changes, phones: p.phones })
  }

  // Numbers are only ever added, never replaced.
  const have = new Map<string, Set<string>>()
  const ids = updates.map((u) => u.id)
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from('patient_contact_numbers').select('patient_id, number').in('patient_id', ids.slice(i, i + 200))
    if (error) throw new Error(`patient_contact_numbers: ${error.message}`)
    for (const n of data ?? []) have.set(n.patient_id, (have.get(n.patient_id) ?? new Set()).add(n.number.replace(/\D/g, '')))
  }
  for (const u of updates) u.phones = u.phones.filter((ph) => !have.get(u.id)?.has(ph.number.replace(/\D/g, '')))
  const changed = updates.filter((u) => Object.keys(u.changes).length || u.phones.length)
  unchanged += updates.length - changed.length

  lines.push(`nuevos ${nf.format(inserts.length)} · actualizados ${nf.format(changed.length)} · ya al día ${nf.format(unchanged)}`)
  lines.push(`teléfonos ${nf.format(inserts.reduce((a, i) => a + i.phones.length, 0))} · con notas ${nf.format(inserts.filter((i) => i.row.notes).length)} · de baja en CPM (inactivos) ${nf.format(inserts.filter((i) => i.row.status === 'inactive').length)}`)
  const unmatched = new Map<string, number>()
  for (const p of people) { const n = usual.get(p.cpmId); if (n && !practitioner(n)) unmatched.set(n, (unmatched.get(n) ?? 0) + 1) }
  for (const [name, n] of unmatched) lines.push(`aviso: ${name} es el profesional habitual de ${nf.format(n)} pacientes y no está en el equipo: se guarda su nombre, y se enlaza al volver a ejecutar cuando esté`)
  if (!apply) return { step: 'patients', written: 0, errors, lines }

  let written = 0
  await inChunks(inserts, async (chunk) => {
    const { data, error } = await db.from('patients').insert(chunk.map((c) => c.row)).select('id, external_reference')
    if (error) { errors.push(error.message); return }
    written += data.length
    const idOf = new Map(data.map((d) => [d.external_reference, d.id]))
    const numbers = chunk.flatMap((c) => c.phones.map((ph) => ({ account_id: accountId, patient_id: idOf.get(c.row.external_reference as string), number: ph.number, country_code: ph.country_code, is_whatsapp: false })))
    if (numbers.length) { const { error: e } = await db.from('patient_contact_numbers').insert(numbers); if (e) errors.push(e.message) }
  }, 'pacientes')
  await withConcurrency(changed, 8, async (u) => {
    if (Object.keys(u.changes).length) { const { error } = await db.from('patients').update(u.changes).eq('id', u.id).eq('account_id', accountId!); if (error) errors.push(error.message); else written++ }
    if (u.phones.length) { const { error } = await db.from('patient_contact_numbers').insert(u.phones.map((ph) => ({ account_id: accountId, patient_id: u.id, number: ph.number, country_code: ph.country_code, is_whatsapp: false }))); if (error) errors.push(error.message) }
  })
  return { step: 'patients', written, errors, lines }
}

// --- 2 · appointments --------------------------------------------------------------------

/** CPM's everyday visit is what this clinic already calls an adjustment. */
const TYPE_ALIASES: Record<string, string> = { visita: 'ajuste' }

async function stepAppointments(db: Db, t: CpmTables, clinicId: string): Promise<Result> {
  const lines: string[] = []
  const errors: string[] = []
  const patients = await patientIds(db)
  const practitioner = await practitionerMatcher(db)
  const cpmMinutes = cpmTypeMinutes(t)
  const now = new Date()
  const { rows: all, undated } = cpmAppointments(t, now)

  const { data: typeRows, error: typeError } = await db.from('appointment_types').select('id, name, duration_minutes').eq('account_id', accountId!).is('archived_at', null).order('created_at')
  if (typeError) throw new Error(`appointment_types: ${typeError.message}`)
  const types = new Map<string, { id: string; duration_minutes: number }>()
  for (const ty of typeRows ?? []) if (!types.has(ty.name.trim().toLowerCase())) types.set(ty.name.trim().toLowerCase(), ty)
  const typeOf = (name: string) => types.get(name.toLowerCase()) ?? types.get(TYPE_ALIASES[name.toLowerCase()] ?? '')
  const newTypes = [...new Set(all.map((a) => a.type))].filter((n) => !typeOf(n)).map((name) => ({ name, minutes: cpmMinutes.get(name.toLowerCase()) ?? DEFAULT_MINUTES }))
  const minutesOf = (name: string) => typeOf(name)?.duration_minutes || newTypes.find((n) => n.name === name)?.minutes || DEFAULT_MINUTES

  type Here = { id: string; external_reference: string; status: string; starts_at: string; practitioner_id: string | null; checked_in_at: string | null; rescheduled: boolean; deleted_at: string | null; note: string | null }
  const existing = await readAll<Here>(db, 'appointments', 'id, external_reference, status, starts_at, practitioner_id, checked_in_at, rescheduled, deleted_at, note', 'CPM-')
  const byRef = new Map(existing.map((a) => [a.external_reference, a]))
  const ready = all.filter((a) => patients.has(a.patientRef))
  const waiting = all.length - ready.length
  const listed = new Set(all.map((a) => a.ref))

  const inserts = ready.filter((a) => !byRef.has(a.ref))
  const updates: { id: string; changes: Record<string, unknown> }[] = []
  let kept = 0
  for (const a of ready) {
    const here = byRef.get(a.ref)
    if (!here || here.deleted_at) continue
    const changes: Record<string, unknown> = {}
    const changing = [here.status !== a.status && 'status', Date.parse(here.starts_at) !== Date.parse(a.startsAt) && 'starts_at'].filter(Boolean) as string[]
    if (changing.length && quiroflowKeeps({ status: here.status, checkedInAt: here.checked_in_at, rescheduled: here.rescheduled }, changing)) kept++
    else if (changing.length) Object.assign(changes, { status: a.status, starts_at: a.startsAt, ends_at: new Date(Date.parse(a.startsAt) + minutesOf(a.type) * 60000).toISOString() })
    // Only ever fills a blank: a practitioner chosen in QuiroFlow stands.
    const practitionerId = a.practitioner ? practitioner(a.practitioner) : null
    if (!here.practitioner_id && practitionerId) changes.practitioner_id = practitionerId
    if (a.note && !here.note?.trim()) changes.note = a.note
    if (Object.keys(changes).length) updates.push({ id: here.id, changes })
  }
  // Deleted in CPM since the last run and still booked here: cancelled, unless QuiroFlow has acted on it.
  const cancels = all.length ? existing.filter((a) => !listed.has(a.external_reference) && !a.deleted_at && a.status === 'booked'
    && !quiroflowKeeps({ status: a.status, checkedInAt: a.checked_in_at, rescheduled: a.rescheduled }, ['status'])) : []

  const count = (s: string) => nf.format(inserts.filter((a) => a.status === s).length)
  lines.push(`nuevas ${nf.format(inserts.length)} (completadas ${count('completed')}, reservadas ${count('booked')}, canceladas ${count('cancelled')}, no presentado ${count('no_show')})`)
  lines.push(`actualizadas ${nf.format(updates.length)} · se mantienen como en QuiroFlow ${nf.format(kept)} · borradas en CPM ${nf.format(cancels.length)}`)
  if (undated) lines.push(`sin fecha válida, se dejan fuera: ${nf.format(undated)}`)
  if (waiting) lines.push(`aviso: ${nf.format(waiting)} citas son de pacientes aún no importados (ejecuta patients antes)`)
  if (newTypes.length) lines.push(`tipos de cita nuevos: ${newTypes.map((n) => `${n.name} (${n.minutes} min)`).join(', ')}`)
  const unmatched = new Map<string, number>()
  for (const a of inserts) if (a.practitioner && !practitioner(a.practitioner)) unmatched.set(a.practitioner, (unmatched.get(a.practitioner) ?? 0) + 1)
  for (const [name, n] of unmatched) lines.push(`aviso: ${nf.format(n)} citas son con ${name}, que no está en el equipo: llegan sin profesional (con su nombre) y se enlazan al volver a ejecutar cuando esté`)
  if (!loudUpcoming) lines.push(`las ${count('booked')} citas próximas llegan con los recordatorios marcados como enviados (CPM sigue enviándolos)`)
  if (!apply) return { step: 'appointments', written: 0, errors, lines }

  for (const ty of newTypes) {
    const { data, error } = await db.from('appointment_types').insert({ account_id: accountId, name: ty.name, duration_minutes: ty.minutes }).select('id, name, duration_minutes').single()
    if (error) errors.push(`${ty.name}: ${error.message}`)
    else types.set(ty.name.toLowerCase(), data)
  }
  let written = 0
  const stamp = now.toISOString()
  await inChunks(inserts, async (chunk) => {
    const rows = chunk.map((a) => {
      const quiet = !loudUpcoming && a.status === 'booked'
      return {
        account_id: accountId,
        clinic_id: clinicId,
        patient_id: patients.get(a.patientRef),
        appointment_type_id: typeOf(a.type)?.id ?? null,
        practitioner_id: a.practitioner ? practitioner(a.practitioner) : null,
        practitioner_name: a.practitioner,
        starts_at: a.startsAt,
        ends_at: new Date(Date.parse(a.startsAt) + minutesOf(a.type) * 60000).toISOString(),
        status: a.status,
        note: a.note,
        external_reference: a.ref,
        // CPM is still reminding these patients while both run.
        reminder_sent_at: quiet ? stamp : null,
        confirmation_sent_at: quiet ? stamp : null,
        same_day_info_sent_at: quiet ? stamp : null,
      }
    })
    const { error } = await db.from('appointments').insert(rows)
    if (error) errors.push(error.message); else written += rows.length
  }, 'citas')
  await withConcurrency(updates, 8, async (u) => {
    const { error } = await db.from('appointments').update(u.changes).eq('id', u.id).eq('account_id', accountId!)
    if (error) errors.push(error.message); else written++
  })
  await withConcurrency(cancels, 8, async (c) => {
    // Only while it is still as planned: someone may have moved it or checked the patient in meanwhile.
    const { data, error } = await db.from('appointments').update({ status: 'cancelled' }).eq('id', c.id).eq('account_id', accountId!).eq('status', 'booked').eq('rescheduled', false).is('checked_in_at', null).select('id')
    if (error) errors.push(error.message); else written += data?.length ?? 0
  })
  return { step: 'appointments', written, errors, lines }
}

// --- 3 · charges and payments --------------------------------------------------------------

async function stepLedger(db: Db, t: CpmTables): Promise<Result> {
  const lines: string[] = []
  const errors: string[] = []
  const patients = await patientIds(db)
  const ledger = cpmLedger(t)
  const haveInvoices = new Map((await readAll<{ id: string; external_reference: string; status: string }>(db, 'invoices', 'id, external_reference, status', 'CPM-')).map((i) => [i.external_reference, i]))
  const havePayments = new Set((await readAll<{ external_reference: string }>(db, 'payments', 'external_reference', 'CPM-')).map((p) => p.external_reference))

  const charges = ledger.charges.filter((c) => patients.has(c.patientRef) && !haveInvoices.has(c.ref))
  const payments = ledger.payments.filter((p) => patients.has(p.patientRef) && !havePayments.has(p.ref))
  const statusChanges = ledger.charges.filter((c) => { const here = haveInvoices.get(c.ref); return here && here.status !== 'void' && here.status !== c.status })
  const waiting = ledger.charges.filter((c) => !patients.has(c.patientRef)).length + ledger.payments.filter((p) => !patients.has(p.patientRef)).length
  const owing = [...ledger.balances.values()].filter((b) => b > 0)
  const credit = [...ledger.balances.values()].filter((b) => b < 0)
  const methods = new Map<string, number>()
  for (const p of payments) methods.set(p.method, (methods.get(p.method) ?? 0) + 1)
  const money = payments.filter((p) => p.method !== 'write_off')

  lines.push(`cargos ${nf.format(charges.length)} (${euros(charges.reduce((a, c) => a + c.totalCents, 0))}, pendientes ${nf.format(charges.filter((c) => c.status === 'unpaid').length)}) · pagos ${nf.format(money.length)} (${euros(money.reduce((a, p) => a + p.amountCents, 0))})`)
  lines.push(`formas de pago: ${[...methods].map(([m, n]) => `${m} ${nf.format(n)}`).join(', ') || '—'}`)
  lines.push(`saldos según CPM: ${nf.format(owing.length)} pacientes deben ${euros(owing.reduce((a, b) => a + b, 0))}; ${nf.format(credit.length)} tienen ${euros(-credit.reduce((a, b) => a + b, 0))} a favor`)
  lines.push(`correcciones: ${nf.format(ledger.corrections.writeOffs)} cargos anulados (como condonación) y ${nf.format(ledger.corrections.refunds)} devoluciones (como cargo)`)
  lines.push(`se dejan fuera: filas de sesión de bono (sin importe) ${nf.format(ledger.skipped.sessions)}, sin fecha ${nf.format(ledger.skipped.undated)}`)
  if (statusChanges.length) lines.push(`cargos que pasan de pendiente a pagado o al revés: ${nf.format(statusChanges.length)}`)
  if (waiting) lines.push(`aviso: ${nf.format(waiting)} cargos y pagos son de pacientes aún no importados`)
  if (!apply) return { step: 'ledger', written: 0, errors, lines }

  const { data: methodRows } = await db.from('payment_methods').select('key').eq('account_id', accountId!)
  const missing = [...methods.keys()].filter((m) => !(methodRows ?? []).some((r) => r.key === m))
  if (missing.length) return { step: 'ledger', written: 0, errors: [`Falta el método de pago ${missing.join(', ')} en la cuenta: no se escribió nada.`], lines }

  let written = 0
  const invoiceId = new Map([...haveInvoices].map(([ref, i]) => [ref, i.id]))
  const description = new Map(charges.map((c) => [c.ref, c.description]))
  // Charges first, then the payments: a payment finds its charge by reference.
  await inChunks(charges, async (chunk) => {
    const { data, error } = await db.from('invoices').insert(chunk.map((c) => ({
      account_id: accountId, patient_id: patients.get(c.patientRef), invoice_number: c.number, total_cents: c.totalCents, status: c.status, created_at: c.createdAt, external_reference: c.ref,
    }))).select('id, external_reference, total_cents')
    if (error) { errors.push(error.message); return }
    for (const d of data) invoiceId.set(d.external_reference!, d.id)
    written += data.length
    const items = data.map((d) => ({ account_id: accountId, invoice_id: d.id, description: description.get(d.external_reference!) ?? 'Cargo', price_cents: d.total_cents, quantity: 1 }))
    const { error: e } = await db.from('invoice_line_items').insert(items)
    if (e) errors.push(`invoice_line_items: ${e.message}`)
  }, 'cargos')
  await inChunks(payments, async (chunk) => {
    const { error } = await db.from('payments').insert(chunk.map((p) => ({
      account_id: accountId, patient_id: patients.get(p.patientRef), amount_cents: p.amountCents, method: p.method, paid_at: p.paidAt,
      invoice_id: p.chargeRef ? invoiceId.get(p.chargeRef) ?? null : null, external_reference: p.ref,
    })))
    if (error) errors.push(error.message); else written += chunk.length
  }, 'pagos')
  await withConcurrency(statusChanges, 8, async (c) => {
    // Never one voided here.
    const { error } = await db.from('invoices').update({ status: c.status }).eq('id', haveInvoices.get(c.ref)!.id).eq('account_id', accountId!).neq('status', 'void')
    if (error) errors.push(error.message); else written++
  })
  return { step: 'ledger', written, errors, lines }
}

// --- 4 · bonos ----------------------------------------------------------------------------------

async function stepBonos(db: Db, t: CpmTables): Promise<Result> {
  const lines: string[] = []
  const errors: string[] = []
  const patients = await patientIds(db)
  const { bonos: all, skipped } = cpmBonos(t, bonosSince)
  const here = new Map((await readAll<{ id: string; external_reference: string; sessions_used: number; is_closed: boolean }>(db, 'package_purchases', 'id, external_reference, sessions_used, is_closed', 'CPM-')).map((b) => [b.external_reference, b]))
  const { data: packageRows, error: packageError } = await db.from('packages').select('id, name').eq('account_id', accountId!)
  if (packageError) throw new Error(`packages: ${packageError.message}`)
  const packageId = new Map((packageRows ?? []).map((p) => [p.name.trim().toLowerCase(), p.id]))

  const inserts = all.filter((b) => patients.has(b.patientRef) && !here.has(b.ref))
  const usage = all.flatMap((b) => { const h = here.get(b.ref); return h && !h.is_closed && b.sessionsUsed > h.sessions_used ? [{ id: h.id, used: b.sessionsUsed }] : [] })
  const shared = inserts.filter((b) => b.sharedWith.length).length

  lines.push(`bonos con sesiones pendientes, comprados o usados desde el ${bonosSince.toISOString().slice(0, 10)}: ${nf.format(inserts.length)} nuevos (${nf.format(inserts.reduce((a, b) => a + b.sessionsTotal - b.sessionsUsed, 0))} sesiones por gastar) · con sesiones gastadas desde la última vez ${nf.format(usage.length)}`)
  lines.push(`se dejan fuera: terminados ${nf.format(skipped.finished)}, sin actividad desde entonces ${nf.format(skipped.stale)}, sin paciente ${nf.format(skipped.noOwner)}, anuales o familiares sin sesiones ${nf.format(skipped.unlimited)}`)
  if (shared) lines.push(`aviso: ${nf.format(shared)} bonos los usan varios pacientes en CPM (familias): llegan en el que más sesiones gastó`)
  const byName = new Map<string, number>()
  for (const b of inserts) byName.set(b.name, (byName.get(b.name) ?? 0) + 1)
  if (byName.size) lines.push(`por tipo: ${[...byName].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ')}`)
  if (!apply) return { step: 'bonos', written: 0, errors, lines }

  let written = 0
  await inChunks(inserts, async (chunk) => {
    const { error } = await db.from('package_purchases').insert(chunk.map((b) => ({
      account_id: accountId, patient_id: patients.get(b.patientRef), package_id: packageId.get(b.name.toLowerCase()) ?? null, package_name: b.name,
      price_cents: b.priceCents, sessions_total: b.sessionsTotal, sessions_used: b.sessionsUsed, purchased_at: b.purchasedAt,
      // Its sale is a charge in the ledger already: a session drawn from it here charges nothing more.
      charged_at_purchase: true, owed_cents: 0, is_closed: false, external_reference: b.ref,
    })))
    if (error) errors.push(error.message); else written += chunk.length
  }, 'bonos')
  await withConcurrency(usage, 8, async (u) => {
    const { error } = await db.from('package_purchases').update({ sessions_used: u.used }).eq('id', u.id).eq('account_id', accountId!).lt('sessions_used', u.used)
    if (error) errors.push(error.message); else written++
  })
  return { step: 'bonos', written, errors, lines }
}

// --- the run --------------------------------------------------------------------------------------

const LABEL: Record<Step, string> = { patients: 'Pacientes', appointments: 'Citas', ledger: 'Cargos y pagos', bonos: 'Bonos' }

async function main() {
  console.log(`Leyendo ${file}…`)
  const t = await readCpm(file!)
  console.log(`CPM: ${nf.format(t.MPACIENTES.length)} pacientes, ${nf.format(t.MAGENDA.length)} citas, ${nf.format(t.DEXTRACTO.length)} movimientos, ${nf.format(t.MBONOS.length)} bonos; profesionales ${t.MDOCTOR.map((d) => cpmNameCase(d.DOCTOR)).join(', ')}`)

  if (offline) {
    const { rows } = cpmAppointments(t)
    const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone: CPM_ZONE, hour: 'numeric', hourCycle: 'h23' })
    const hours = new Map<number, number>()
    for (const a of rows) { const h = Number(hourOf.format(new Date(a.startsAt))); hours.set(h, (hours.get(h) ?? 0) + 1) }
    console.log('citas por hora (Madrid):', [...hours].sort((a, b) => a[0] - b[0]).map(([h, n]) => `${h}h ${n}`).join(' · '))
    const ledger = cpmLedger(t)
    console.log(`cargos ${nf.format(ledger.charges.length)}, pagos ${nf.format(ledger.payments.length)}, deben ${[...ledger.balances.values()].filter((b) => b > 0).length} pacientes`)
    const { bonos, skipped } = cpmBonos(t, bonosSince)
    console.log(`bonos abiertos ${bonos.length}`, skipped)
    return
  }

  const url = process.env.SUPABASE_URL ?? process.env.NUXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NUXT_SUPABASE_SECRET_KEY
  if (!url || !key) fail('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or the NUXT_ names) for the database to write to.')
  const runId = randomUUID()
  const db = createClient(url, key, { auth: { persistSession: false }, global: { headers: { 'x-audit-import': `cpm-${runId}` } } })

  const { data: account, error: accountError } = await db.from('accounts').select('id, name').eq('id', accountId!).maybeSingle()
  if (accountError || !account) fail(`No account ${accountId} in ${url}.`)
  const { data: clinics } = await db.from('clinics').select('id, name').eq('account_id', accountId!)
  const clinicId = option('clinic') ?? (clinics?.length === 1 ? clinics[0]!.id : undefined)
  if (!clinicId) fail(`The account has ${clinics?.length ?? 0} clinics: say which one with --clinic <uuid>.`)
  console.log(`\n${apply ? 'IMPORTANDO en' : 'Simulación (no se escribe nada; --apply para importar) en'} «${account.name}» · ${url}\n`)

  let failed = false
  for (const step of STEPS.filter((s) => only.includes(s))) {
    console.log(LABEL[step])
    const r = step === 'patients' ? await stepPatients(db, t, clinicId)
      : step === 'appointments' ? await stepAppointments(db, t, clinicId)
      : step === 'ledger' ? await stepLedger(db, t)
      : await stepBonos(db, t)
    for (const l of r.lines) console.log(`  ${l}`)
    if (apply) console.log(`  escritos ${nf.format(r.written)}${r.errors.length ? ` · ERRORES ${r.errors.length}: ${[...new Set(r.errors)].slice(0, 5).join(' | ')}` : ''}`)
    if (r.errors.length) failed = true
    if (apply && r.written) {
      // One row per step in the activity log: who imported what, from where, and how much.
      const { error } = await db.from('audit_logs').insert({
        account_id: accountId, entity_type: 'import_job', entity_id: runId, action: 'created', actor: 'server', actor_name: 'Importación CPM',
        summary: `Imported from CPM: ${LABEL[step]}, ${r.written} written`, snapshot: { source: 'cpm', step, written: r.written, errors: r.errors.length },
      })
      if (error) console.error(`  (no se pudo anotar en el registro de actividad: ${error.message})`)
    }
  }
  if (failed) process.exitCode = 2
}

main().catch((e) => { console.error(e); process.exit(1) })
