import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, TablesInsert, TablesUpdate } from '~/types/database.types'
import { quiroflowKeeps } from '~/utils/importAppointmentGuard'
import { quirocitasPractitionerMatcher } from '~/utils/quirocitasRows'
import type { QuirocitasPlan } from '~/utils/quirocitasImport'
import { practiceHubClinicZone, readAllForAccount, withConcurrency } from '~/utils/practicehubImport/appointments'
import {
  mindbodyAppointmentRows,
  mindbodyBalances,
  mindbodyCatalogue,
  mindbodyClientRefs,
  mindbodyHoldings,
  mindbodyLedgerRows,
  mindbodyMembershipKey,
  mindbodyPatientRow,
  mindbodyPatients,
  mindbodyUsualPractitioner,
  type MindbodySnapshot,
  type MindbodyWho,
} from '~/utils/mindbodyRows'

// What each Mindbody import step will write, planned from the copy the read
// made (server/utils/mindbodyImportJob.ts) against what is already here, and
// written on apply -- the shape QuiroHiro's, Quirocitas' and PracticeHub's
// steps have, so the job runner treats them all alike.
//
// Every row carries an "MB-" external_reference, so a step run twice finds
// what it wrote the first time and writes only what is missing or changed.
// That is what lets a slice that runs out of time plan again next time, and a
// clinic still working in Mindbody for a few days be brought up to date with
// the same button. Memberships are the one exception: patient_memberships has
// no reference column, so one is found again by patient, name and start day.
//
// Service role: every read is scoped to the account by hand.

export type MindbodyStepKind = 'patients' | 'appointments' | 'ledger' | 'bonos'

/**
 * The order a full import runs them in: everything finds its patient by
 * reference, and a bono finds the sale it was bought in.
 */
export const MINDBODY_STEPS: MindbodyStepKind[] = ['patients', 'appointments', 'ledger', 'bonos']

/** The lists each step plans from: the rest are not loaded (the sales can be most of a site). */
export const MINDBODY_STEP_LISTS = {
  patients: ['site', 'clients', 'appointments', 'sales', 'visits', 'staff'],
  appointments: ['site', 'clients', 'appointments', 'visits', 'sessiontypes', 'programs', 'staff', 'locations'],
  ledger: ['site', 'clients', 'appointments', 'sales', 'visits'],
  bonos: ['site', 'clients', 'appointments', 'sales', 'visits', 'services', 'contracts', 'clientinfo'],
} as const satisfies Record<MindbodyStepKind, readonly string[]>

export type MindbodyPlan = QuirocitasPlan

export interface MindbodyImportContext {
  supabase: SupabaseClient<Database>
  accountId: string
  clinicId: string | null
  t: (en: string, es: string) => string
}

export interface MindbodyPlanOptions {
  who: MindbodyWho
  /** Upcoming appointments come in with their reminders marked as sent: Mindbody is still sending them. */
  quietUpcoming: boolean
}

const CHUNK = 200

async function inChunks<T>(items: T[], run: (chunk: T[]) => Promise<void>, progress: (n: number) => void, shouldStop: () => boolean) {
  let done = 0
  for (let i = 0; i < items.length; i += CHUNK) {
    if (shouldStop()) break
    const chunk = items.slice(i, i + CHUNK)
    await run(chunk)
    done += chunk.length
    progress(done)
  }
  return done
}

export function mindbodyImporter(ctx: MindbodyImportContext) {
  const { supabase, accountId, clinicId, t } = ctx
  const nf = new Intl.NumberFormat('en-US')
  const readAll = <T>(table: string, columns: string, refPrefix?: string) =>
    readAllForAccount<T>(supabase, accountId, table, columns, refPrefix ? (q) => q.like('external_reference', `${refPrefix}%`) : undefined)
  const statusName = (status: string) =>
    status === 'completed' ? t('Completed', 'Completada') : status === 'cancelled' ? t('Cancelled', 'Cancelada') : status === 'no_show' ? t('Missed', 'No presentado') : t('Booked', 'Reservada')
  // Amounts as Mindbody holds them, with the site's currency named: QuiroFlow shows euros everywhere else.
  const money = (c: number, currency: string) => `${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
  const currencyOf = (s: MindbodySnapshot) => (s.site?.CurrencyIsoCode ?? 'USD').toUpperCase()
  // TODO(currency): QuiroFlow keeps every amount as euros. Until an account
  // has a currency of its own, Mindbody's amounts come in as the same numbers.
  const currencyWarning = (s: MindbodySnapshot) => currencyOf(s) === 'EUR' ? [] : [t(
    `Mindbody's amounts are in ${currencyOf(s)}. QuiroFlow shows every amount in euros for now, so they come in as the same numbers (${currencyOf(s)} 45.00 shows as 45,00 €) until QuiroFlow supports other currencies.`,
    `Los importes de Mindbody están en ${currencyOf(s)}. Por ahora QuiroFlow muestra todos los importes en euros, así que llegan con el mismo número (${currencyOf(s)} 45.00 se ve como 45,00 €) hasta que QuiroFlow admita otras monedas.`,
  )]
  const zoneOf = async (s: MindbodySnapshot) => s.site?.TimeZone || (await practiceHubClinicZone(supabase, accountId, clinicId))

  async function patientIds() {
    const rows = await readAll<{ id: string; external_reference: string }>('patients', 'id, external_reference', 'MB-')
    return new Map(rows.map((r) => [r.external_reference, r.id]))
  }

  /** The patients this import brings, by reference: a step plans only for them. */
  const chosenRefs = (s: MindbodySnapshot, who: MindbodyWho) => new Set(mindbodyPatients(s, who).map((c) => mindbodyClientRefs({ clients: [c] }).values().next().value!))

  async function team() {
    const { data, error } = await supabase.from('team_members').select('id, full_name, is_practitioner').eq('account_id', accountId).is('deleted_at', null)
    if (error) throw new Error(`team_members: ${error.message}`)
    const members = data ?? []
    const practitioners = members.some((m) => m.is_practitioner) ? members.filter((m) => m.is_practitioner) : members
    return quirocitasPractitionerMatcher(practitioners)
  }

  const unmatchedWarning = (name: string, n: number, what: 'patients' | 'appointments') => what === 'patients'
    ? t(
        `${name} is ${nf.format(n)} patients' usual practitioner in Mindbody and is not on this clinic's team yet: add them under Settings → Team with the same name, then run this again to link them.`,
        `${name} es el profesional habitual de ${nf.format(n)} pacientes en Mindbody y aún no está en el equipo: añádelo en Ajustes → Equipo con el mismo nombre y vuelve a ejecutarlo para enlazarlos.`,
      )
    : t(
        `${nf.format(n)} upcoming appointments are with ${name}, who is not on this clinic's team: they come in with no practitioner, and the calendar shows them only under "All" or "Unassigned". Add them under Settings → Team with that name and run this again to link them.`,
        `${nf.format(n)} citas próximas son con ${name}, que no está en el equipo: llegan sin profesional y el calendario solo las muestra en «Todos» o «Sin asignar». Añádelo en Ajustes → Equipo con ese nombre y vuelve a ejecutarlo para enlazarlas.`,
      )

  // --- 1 · Patients ---------------------------------------------------------------

  async function planPatients(s: MindbodySnapshot, opts: MindbodyPlanOptions): Promise<MindbodyPlan> {
    const practitioner = await team()
    const OVERWRITE = ['first_name', 'last_name', 'email', 'date_of_birth', 'address', 'postal_code', 'city', 'country', 'gender', 'referral_source', 'emergency_contact'] as const
    const FILL = ['notes', 'sticky_note'] as const
    type Existing = { id: string; external_reference: string | null; default_practitioner_id: string | null } & Record<(typeof OVERWRITE)[number] | (typeof FILL)[number], string | null>
    const existing = await readAll<Existing>('patients', `id, external_reference, default_practitioner_id, ${[...OVERWRITE, ...FILL].join(', ')}`)
    const byRef = new Map(existing.filter((p) => p.external_reference).map((p) => [p.external_reference!, p]))
    // Someone already added by hand before the import is the same person, by
    // e-mail -- but only a record no import has claimed yet.
    const byEmail = new Map(existing.filter((p) => !p.external_reference && p.email).map((p) => [p.email!.toLowerCase(), p]))
    const country = (s.site?.CountryCode ?? 'US').toUpperCase()
    const usual = mindbodyUsualPractitioner(s)

    const chosen = mindbodyPatients(s, opts.who)
    const leftOut = s.clients.length - chosen.length
    const inserts: { row: TablesInsert<'patients'>; phones: { country_code: string; number: string }[] }[] = []
    const updates: { id: string; label: string; changes: TablesUpdate<'patients'>; diff: string[]; phones: { country_code: string; number: string }[] }[] = []
    const unmatched = new Map<string, number>()
    let unchanged = 0
    let families = 0
    for (const c of chosen) {
      const m = mindbodyPatientRow(c, country)
      if ((c.ClientRelationships ?? []).length) families++
      const usualName = usual.get(String(c.Id).trim()) ?? ''
      const practitionerId = usualName ? practitioner(usualName) : null
      if (usualName && !practitionerId) unmatched.set(usualName, (unmatched.get(usualName) ?? 0) + 1)
      const found = byRef.get(m.ref) ?? (m.fields.email ? byEmail.get(m.fields.email) : undefined)
      if (!found) {
        inserts.push({
          // Every optional key on every row: a bulk insert sends NULL for a key only some rows carry anyway.
          row: { ...m.fields, notes: m.fill.notes ?? null, sticky_note: m.fill.sticky_note ?? null, account_id: accountId, clinic_id: clinicId, external_reference: m.ref, default_practitioner_id: practitionerId, created_at: m.createdAt ?? new Date().toISOString() },
          phones: m.phones,
        })
        continue
      }
      // A claimed address is not handed to a second client with the same e-mail.
      if (!byRef.has(m.ref)) byEmail.delete(m.fields.email!)
      const changes: TablesUpdate<'patients'> = {}
      const diff: string[] = []
      for (const k of OVERWRITE) {
        const to = m.fields[k] ?? null
        if (to !== null && to !== found[k]) { (changes as Record<string, unknown>)[k] = to; diff.push(`${k}: ${found[k] ?? '—'} → ${to}`) }
      }
      for (const k of FILL) {
        if (m.fill[k] && !found[k]?.trim()) { changes[k] = m.fill[k]; diff.push(k) }
      }
      if (!found.external_reference) { changes.external_reference = m.ref; diff.push(`reference → ${m.ref}`) }
      if (practitionerId && !found.default_practitioner_id) { changes.default_practitioner_id = practitionerId; diff.push('practitioner') }
      if (!diff.length && !m.phones.length) { unchanged++; continue }
      updates.push({ id: found.id, label: m.name, changes, diff, phones: m.phones })
    }

    // Numbers are only ever added, never replaced.
    const have = new Map<string, Set<string>>()
    const ids = updates.map((u) => u.id)
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await supabase.from('patient_contact_numbers').select('patient_id, number').in('patient_id', ids.slice(i, i + CHUNK))
      if (error) throw new Error(`patient_contact_numbers: ${error.message}`)
      for (const n of data ?? []) have.set(n.patient_id, (have.get(n.patient_id) ?? new Set()).add(n.number.replace(/\D/g, '')))
    }
    for (const u of updates) {
      u.phones = u.phones.filter((p) => !have.get(u.id)?.has(p.number.replace(/\D/g, '')))
      for (const p of u.phones) u.diff.push(`phone + ${p.number}`)
    }
    const changed = updates.filter((u) => u.diff.length)
    unchanged += updates.length - changed.length

    return {
      stats: [
        { label: t('New', 'Nuevos'), value: nf.format(inserts.length), tone: 'good' },
        { label: t('Updated', 'Actualizados'), value: nf.format(changed.length), tone: 'good' },
        { label: t('Already up to date', 'Ya al día'), value: nf.format(unchanged) },
        ...(leftOut ? [{ label: t('Clients left out', 'Clientes sin importar'), value: nf.format(leftOut) }] : []),
      ],
      columns: [{ key: 'name', label: t('Patient', 'Paciente') }, { key: 'what', label: t('Change', 'Cambio'), wrap: true }],
      rows: [
        ...inserts.map((i) => ({ name: `${i.row.first_name} ${i.row.last_name ?? ''}`.trim(), what: [t('New', 'Nuevo'), i.row.email, i.row.date_of_birth, i.phones.map((p) => p.number).join(', ')].filter(Boolean).join(' · ') })),
        ...changed.map((u) => ({ name: u.label, what: u.diff.join('\n') })),
      ],
      warnings: [
        ...(leftOut ? [t(
          `${nf.format(leftOut)} Mindbody clients never booked or bought anything (prospects, mostly) and are left out. Choose "Everyone" to bring them as well.`,
          `${nf.format(leftOut)} clientes de Mindbody nunca reservaron ni compraron nada (sobre todo prospectos) y no se importan. Elige «Todos» para traerlos también.`,
        )] : []),
        ...(families ? [t(
          `${nf.format(families)} patients have relationships in Mindbody (family members): link them by hand under the patient's Family tab.`,
          `${nf.format(families)} pacientes tienen relaciones en Mindbody (familiares): enlázalos a mano en la pestaña Familia del paciente.`,
        )] : []),
        ...[...unmatched].map(([name, n]) => unmatchedWarning(name, n, 'patients')),
      ],
      total: inserts.length + changed.length,
      async apply(progress, shouldStop) {
        const errors: string[] = []
        let written = 0
        await inChunks(inserts, async (chunk) => {
          const { data, error } = await supabase.from('patients').insert(chunk.map((c) => c.row)).select('id, external_reference')
          if (error) { errors.push(error.message); return }
          written += data.length
          const idOf = new Map(data.map((d) => [d.external_reference, d.id]))
          const numbers = chunk.flatMap((c) => c.phones.map((p) => ({ account_id: accountId, patient_id: idOf.get(c.row.external_reference!)!, number: p.number, country_code: p.country_code, is_whatsapp: false })))
          if (numbers.length) { const { error: e } = await supabase.from('patient_contact_numbers').insert(numbers); if (e) errors.push(e.message) }
        }, progress, shouldStop)
        let done = inserts.length
        await withConcurrency(changed, 8, async (u) => {
          if (shouldStop()) return
          if (Object.keys(u.changes).length) { const { error } = await supabase.from('patients').update(u.changes).eq('id', u.id).eq('account_id', accountId); if (error) errors.push(`${u.label}: ${error.message}`); else written++ }
          if (u.phones.length) { const { error } = await supabase.from('patient_contact_numbers').insert(u.phones.map((p) => ({ account_id: accountId, patient_id: u.id, number: p.number, country_code: p.country_code, is_whatsapp: false }))); if (error) errors.push(`${u.label}: ${error.message}`) }
          progress(++done)
        })
        return { written, errors }
      },
    }
  }

  // --- 2 · Appointments -------------------------------------------------------------

  async function planAppointments(s: MindbodySnapshot, opts: MindbodyPlanOptions): Promise<MindbodyPlan> {
    const patients = await patientIds()
    const practitioner = await team()
    const zone = await zoneOf(s)
    const { data: typeRows, error: typeError } = await supabase.from('appointment_types').select('id, name, duration_minutes').eq('account_id', accountId).order('id')
    if (typeError) throw new Error(`appointment_types: ${typeError.message}`)
    const types = new Map<string, { id: string; duration_minutes: number }>()
    for (const ty of typeRows ?? []) if (!types.has(ty.name.trim().toLowerCase())) types.set(ty.name.trim().toLowerCase(), ty)
    type Here = { id: string; external_reference: string; patient_id: string; status: string; starts_at: string; ends_at: string; practitioner_id: string | null; checked_in_at: string | null; rescheduled: boolean; deleted_at: string | null }
    const existing = await readAll<Here>('appointments', 'id, external_reference, patient_id, status, starts_at, ends_at, practitioner_id, checked_in_at, rescheduled, deleted_at', 'MB-')
    const byRef = new Map(existing.map((a) => [a.external_reference, a]))

    const now = new Date().toISOString()
    const { rows: all, waitlist } = mindbodyAppointmentRows(s, zone, now)
    const ready = all.filter((a) => patients.has(a.patientRef))
    const waiting = all.length - ready.length
    const listed = new Set(all.map((a) => a.ref))
    const classVisits = ready.filter((a) => a.isClass).length
    const locations = new Set(ready.map((a) => a.locationId).filter((l) => l != null))

    // The length a new type is created with: the most common one among its visits.
    const lengths = new Map<string, Map<number, number>>()
    for (const a of ready) { const m = lengths.get(a.type) ?? new Map(); m.set(a.minutes, (m.get(a.minutes) ?? 0) + 1); lengths.set(a.type, m) }
    const newTypes = [...lengths].filter(([name]) => !types.has(name.toLowerCase())).map(([name, m]) => ({ name, minutes: [...m].sort((a, b) => b[1] - a[1])[0]![0] }))

    // A visit the reports-based import wrote may carry another appointment id
    // than the API's (not known until a live site is read): one this run does
    // not list by reference is found by its patient and start time instead,
    // and takes this run's reference, so the next run finds it directly.
    const at = (patientId: string, startsAt: string) => `${patientId}|${Date.parse(startsAt)}`
    const unclaimed = new Map<string, Here[]>()
    for (const e of existing) {
      if (listed.has(e.external_reference) || e.deleted_at || !e.external_reference.startsWith('MB-appt-')) continue
      const key = at(e.patient_id, e.starts_at)
      unclaimed.set(key, [...(unclaimed.get(key) ?? []), e])
    }
    const reclaimed = new Set<string>()
    for (const a of ready) {
      if (byRef.has(a.ref)) continue
      const twin = unclaimed.get(at(patients.get(a.patientRef)!, a.startsAt))?.shift()
      if (!twin) continue
      byRef.set(a.ref, twin)
      reclaimed.add(twin.id)
    }

    const inserts = ready.filter((a) => !byRef.has(a.ref))
    const updates: { id: string; changes: TablesUpdate<'appointments'> }[] = []
    const unmatched = new Map<string, number>()
    let kept = 0
    for (const a of ready) {
      const practitionerId = a.practitioner ? practitioner(a.practitioner) : null
      const here = byRef.get(a.ref)
      if (!practitionerId && a.practitioner && a.status === 'booked' && !here?.practitioner_id) unmatched.set(a.practitioner, (unmatched.get(a.practitioner) ?? 0) + 1)
      if (!here || here.deleted_at) continue
      const changes: TablesUpdate<'appointments'> = {}
      if (here.external_reference !== a.ref) changes.external_reference = a.ref
      const changing = [here.status !== a.status && 'status', Date.parse(here.starts_at) !== Date.parse(a.startsAt) && 'starts_at'].filter(Boolean) as string[]
      if (changing.length && quiroflowKeeps({ status: here.status, checkedInAt: here.checked_in_at, rescheduled: here.rescheduled }, changing)) kept++
      else if (changing.length) Object.assign(changes, { status: a.status, starts_at: a.startsAt, ends_at: new Date(Date.parse(a.startsAt) + a.minutes * 60000).toISOString() })
      // Only ever fills a blank: a practitioner chosen in QuiroFlow stands.
      if (!here.practitioner_id && practitionerId) changes.practitioner_id = practitionerId
      if (Object.keys(changes).length) updates.push({ id: here.id, changes })
    }

    // Appointments Mindbody no longer lists: deleted there after they were
    // imported. Cancelled here, unless the visit is QuiroFlow's by now.
    const cancels: { id: string; startsAt: string }[] = []
    if (all.length) {
      for (const a of existing) {
        if (listed.has(a.external_reference) || reclaimed.has(a.id) || a.deleted_at || a.status !== 'booked') continue
        if (quiroflowKeeps({ status: a.status, checkedInAt: a.checked_in_at, rescheduled: a.rescheduled }, ['status'])) { kept++; continue }
        cancels.push({ id: a.id, startsAt: a.starts_at })
      }
    }

    const upcoming = inserts.filter((a) => a.status === 'booked' && a.startsAt > now).length
    const unmarked = inserts.filter((a) => a.unmarked).length
    const whenFormat = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' })
    const when = (at: string) => whenFormat.format(new Date(at))
    const noClinic = !clinicId

    return {
      stats: [
        { label: t('New', 'Nuevas'), value: nf.format(inserts.length), tone: 'good' },
        { label: t('Updated', 'Actualizadas'), value: nf.format(updates.length), tone: 'good' },
        { label: t('Upcoming', 'Próximas'), value: nf.format(upcoming) },
        ...(classVisits ? [{ label: t('Class visits', 'Visitas a clases'), value: nf.format(classVisits) }] : []),
        { label: t('Kept as QuiroFlow has them', 'Se mantienen como en QuiroFlow'), value: nf.format(kept) },
        ...(reclaimed.size ? [{ label: t('Found by patient and time', 'Encontradas por paciente y hora'), value: nf.format(reclaimed.size) }] : []),
        ...(cancels.length ? [{ label: t('Deleted in Mindbody', 'Borradas en Mindbody'), value: nf.format(cancels.length) }] : []),
      ],
      columns: [{ key: 'when', label: t('When', 'Cuándo') }, { key: 'type', label: t('Type', 'Tipo') }, { key: 'who', label: t('With', 'Con') }, { key: 'status', label: t('Status', 'Estado') }],
      rows: [
        ...cancels.map((c) => ({ when: when(c.startsAt), type: '—', who: '', status: `${statusName('booked')} → ${statusName('cancelled')}` })),
        ...inserts.map((a) => ({ when: when(a.startsAt), type: a.type, who: a.practitioner, status: statusName(a.status) + (a.unmarked ? ` (${t('not marked in Mindbody', 'sin marcar en Mindbody')})` : '') })),
      ],
      warnings: [
        ...(noClinic ? [t('Choose the clinic these appointments belong to, in the clinic switcher in the sidebar, before applying.', 'Elige la clínica de estas citas en el selector de clínica de la barra lateral antes de aplicar.')] : []),
        ...(waiting ? [t(`${nf.format(waiting)} appointments belong to patients not imported yet: run Patients first.`, `${nf.format(waiting)} citas son de pacientes aún no importados: ejecuta Pacientes antes.`)] : []),
        ...(locations.size > 1 ? [t(
          `These appointments are at ${locations.size} Mindbody locations, and all of them come into this clinic.`,
          `Estas citas son de ${locations.size} centros de Mindbody, y todas llegan a esta clínica.`,
        )] : []),
        ...(unmarked ? [t(
          `${nf.format(unmarked)} past appointments were never marked arrived or completed in Mindbody. They come in as attended.`,
          `${nf.format(unmarked)} citas pasadas nunca se marcaron como llegadas o completadas en Mindbody. Llegan como completadas.`,
        )] : []),
        ...(waitlist ? [t(`${nf.format(waitlist)} waiting-list entries are left out: they were never visits.`, `${nf.format(waitlist)} entradas de lista de espera se dejan fuera: nunca fueron visitas.`)] : []),
        ...(newTypes.length ? [t(
          `Creates ${newTypes.length} appointment types (${newTypes.map((x) => `${x.name}, ${x.minutes} min`).join('; ')}); set their price, and the places per slot of a class, under Settings → Appointment types afterwards.`,
          `Crea ${newTypes.length} tipos de cita (${newTypes.map((x) => `${x.name}, ${x.minutes} min`).join('; ')}); pon su precio, y las plazas por hueco de una clase, en Ajustes → Tipos de cita después.`,
        )] : []),
        ...(cancels.length ? [t(
          `${nf.format(cancels.length)} appointments still booked here were deleted in Mindbody after being imported: they are cancelled here too.`,
          `${nf.format(cancels.length)} citas que aquí siguen reservadas se borraron en Mindbody después de importarlas: se cancelan también aquí.`,
        )] : []),
        ...[...unmatched].map(([name, n]) => unmatchedWarning(name, n, 'appointments')),
      ],
      total: inserts.length + updates.length + cancels.length,
      async apply(progress, shouldStop) {
        if (noClinic) return { written: 0, errors: [t('Nothing was written: no clinic is chosen (see above).', 'No se escribió nada: no hay clínica elegida (ver arriba).')] }
        const errors: string[] = []
        for (const ty of newTypes) {
          const { data, error } = await supabase.from('appointment_types').insert({ account_id: accountId, name: ty.name, duration_minutes: ty.minutes }).select('id, name, duration_minutes').single()
          if (error) errors.push(`${ty.name}: ${error.message}`)
          else types.set(ty.name.toLowerCase(), data)
        }
        let written = 0
        await inChunks(inserts, async (chunk) => {
          const rows: TablesInsert<'appointments'>[] = chunk.map((a) => {
            const quiet = opts.quietUpcoming && a.status === 'booked' && a.startsAt > now
            return {
              account_id: accountId,
              clinic_id: clinicId!,
              patient_id: patients.get(a.patientRef)!,
              appointment_type_id: types.get(a.type.toLowerCase())?.id ?? null,
              practitioner_id: a.practitioner ? practitioner(a.practitioner) : null,
              practitioner_name: a.practitioner || null,
              starts_at: a.startsAt,
              ends_at: new Date(Date.parse(a.startsAt) + a.minutes * 60000).toISOString(),
              status: a.status,
              note: a.note,
              external_reference: a.ref,
              // Mindbody is still reminding these patients while both run.
              ...(quiet ? { reminder_sent_at: now, confirmation_sent_at: now, same_day_info_sent_at: now } : {}),
            }
          })
          const { error } = await supabase.from('appointments').insert(rows)
          if (error) errors.push(error.message)
          else written += rows.length
        }, progress, shouldStop)
        let done = inserts.length
        await withConcurrency(updates, 8, async (u) => {
          if (shouldStop()) return
          const { error } = await supabase.from('appointments').update(u.changes).eq('id', u.id).eq('account_id', accountId)
          if (error) errors.push(error.message); else written++
          progress(++done)
        })
        await withConcurrency(cancels, 8, async (c) => {
          if (shouldStop()) return
          // Only while it is still as planned: someone may have moved it or checked the patient in meanwhile.
          const { data, error } = await supabase.from('appointments').update({ status: 'cancelled' }).eq('id', c.id).eq('account_id', accountId).eq('status', 'booked').eq('rescheduled', false).is('checked_in_at', null).select('id')
          if (error) errors.push(error.message); else written += data?.length ?? 0
          progress(++done)
        })
        return { written, errors }
      },
    }
  }

  // --- 3 · Sales and payments ---------------------------------------------------------
  // What each sale becomes is in mindbodyLedgerRows; this writes what is not
  // here yet. Insert-only, by reference ("MB-sale-", "MB-pay-"), except that
  // an imported charge follows Mindbody when it is paid there afterwards.

  async function planLedger(s: MindbodySnapshot, opts: MindbodyPlanOptions): Promise<MindbodyPlan> {
    const currency = currencyOf(s)
    const zone = await zoneOf(s)
    const patients = await patientIds()
    const haveInvoices = new Map((await readAll<{ id: string; external_reference: string; status: string }>('invoices', 'id, external_reference, status', 'MB-')).map((i) => [i.external_reference, i]))
    const havePayments = new Set((await readAll<{ external_reference: string }>('payments', 'external_reference', 'MB-')).map((p) => p.external_reference))
    const { data: methodRows, error: methodError } = await supabase.from('payment_methods').select('key').eq('account_id', accountId)
    if (methodError) throw new Error(`payment_methods: ${methodError.message}`)
    const methods = new Set((methodRows ?? []).map((m) => m.key))

    const ledger = mindbodyLedgerRows(s, zone)
    const charges = ledger.charges.filter((c) => patients.has(c.patientRef) && !haveInvoices.has(c.ref))
    const statusChanges = ledger.charges.filter((c) => { const here = haveInvoices.get(c.ref); return here && here.status !== 'void' && here.status !== c.status })
    const payments = ledger.payments.filter((p) => patients.has(p.patientRef) && !havePayments.has(p.ref))
    const waiting = ledger.charges.filter((c) => !patients.has(c.patientRef)).length + ledger.payments.filter((p) => !patients.has(p.patientRef)).length
    const missingMethods = [...new Set(payments.map((p) => p.method))].filter((m) => !methods.has(m))
    const methodName = (m: string) => (m === 'cash' ? t('Cash', 'Efectivo') : m === 'card' ? t('Card', 'Tarjeta') : m === 'transfer' ? t('Transfer', 'Transferencia') : m === 'credit' ? t('Account credit', 'Saldo a cuenta') : t('Other', 'Otro'))
    const { skipped } = ledger

    // Read whole, the sales make each patient's balance what Mindbody shows
    // for them; counted here so a difference is seen before anything is written.
    const chosen = chosenRefs(s, opts.who)
    const balances = mindbodyBalances(ledger)
    const country = (s.site?.CountryCode ?? 'US').toUpperCase()
    let balanced = 0
    let unbalanced = 0
    for (const c of s.clients) {
      const row = mindbodyPatientRow(c, country)
      if (!chosen.has(row.ref)) continue
      if (Math.abs((balances.get(row.ref) ?? 0) - row.balanceCents) <= 1) balanced++
      else unbalanced++
    }

    return {
      stats: [
        { label: t('Charges', 'Cargos'), value: nf.format(charges.length), tone: 'good' },
        { label: t('Charged', 'Cargado'), value: money(charges.reduce((a, c) => a + c.totalCents, 0), currency) },
        { label: t('Payments', 'Pagos'), value: nf.format(payments.length), tone: 'good' },
        { label: t('Paid', 'Pagado'), value: money(payments.filter((p) => p.method !== 'credit').reduce((a, p) => a + p.amountCents, 0), currency) },
        { label: t('Balances matching Mindbody', 'Saldos que cuadran con Mindbody'), value: `${nf.format(balanced)} / ${nf.format(balanced + unbalanced)}` },
        ...(statusChanges.length ? [{ label: t('Charges paid since', 'Cargos pagados desde entonces'), value: nf.format(statusChanges.length), tone: 'good' as const }] : []),
      ],
      columns: [{ key: 'when', label: t('Date', 'Fecha') }, { key: 'what', label: t('What', 'Qué'), wrap: true }, { key: 'amount', label: t('Amount', 'Importe') }],
      rows: [
        ...charges.map((c) => ({ when: c.createdAt.slice(0, 10), what: `${c.number} · ${c.what} · ${c.status === 'paid' ? t('paid', 'pagado') : t('unpaid', 'pendiente')}`, amount: money(c.totalCents, currency) })),
        ...payments.map((p) => ({ when: p.paidAt.slice(0, 10), what: `${t('Payment', 'Pago')} · ${methodName(p.method)}`, amount: money(p.amountCents, currency) })),
      ],
      warnings: [
        ...currencyWarning(s),
        ...(unbalanced ? [t(
          `${nf.format(unbalanced)} patients' balance here would differ from their account balance in Mindbody: their sales history in Mindbody is incomplete (older than the sales read, or refunded). Check those patients' ledgers after the import.`,
          `El saldo de ${nf.format(unbalanced)} pacientes aquí no cuadraría con su saldo en Mindbody: su historial de ventas en Mindbody está incompleto (más antiguo que las ventas leídas, o con devoluciones). Revisa el libro de esos pacientes después de importar.`,
        )] : []),
        ...(skipped.refunds ? [t(
          `${nf.format(skipped.refunds)} returns and refunds are left out: refund them here by hand if a patient's balance needs them.`,
          `Se dejan fuera ${nf.format(skipped.refunds)} devoluciones y reembolsos: regístralos aquí a mano si el saldo de un paciente los necesita.`,
        )] : []),
        ...(skipped.noClient ? [t(`${nf.format(skipped.noClient)} sales name no client that was read and are left out.`, `${nf.format(skipped.noClient)} ventas no tienen un cliente leído y se dejan fuera.`)] : []),
        ...(waiting ? [t(`${nf.format(waiting)} charges and payments belong to patients not imported: run Patients first, or choose "Everyone".`, `${nf.format(waiting)} cargos y pagos son de pacientes no importados: ejecuta Pacientes antes, o elige «Todos».`)] : []),
        ...(missingMethods.length ? [t(`This clinic has no payment method for ${missingMethods.map(methodName).join(', ')}: add it under Settings → Payments → Payment methods first.`, `Esta clínica no tiene método de pago para ${missingMethods.map(methodName).join(', ')}: añádelo antes en Ajustes → Pagos → Métodos de pago.`)] : []),
      ],
      total: charges.length + payments.length + statusChanges.length,
      async apply(progress, shouldStop) {
        if (missingMethods.length) return { written: 0, errors: [t('Nothing was written: a payment method is missing (see above).', 'No se escribió nada: falta un método de pago (ver arriba).')] }
        const errors: string[] = []
        let written = 0
        let done = 0
        const invoiceId = new Map([...haveInvoices].map(([ref, i]) => [ref, i.id]))
        // Charges first, then the payments: each payment finds its charge by reference.
        await inChunks(charges, async (chunk) => {
          const { data, error } = await supabase.from('invoices').insert(chunk.map((c) => ({
            account_id: accountId, patient_id: patients.get(c.patientRef)!, invoice_number: c.number, total_cents: c.totalCents, status: c.status, created_at: c.createdAt, external_reference: c.ref,
          }))).select('id, external_reference')
          if (error) { errors.push(error.message); return }
          for (const d of data) invoiceId.set(d.external_reference!, d.id)
          written += data.length
        }, (n) => progress(done + n), shouldStop)
        done += charges.length
        await inChunks(payments.filter((p) => !p.chargeRef || invoiceId.has(p.chargeRef)), async (chunk) => {
          const { error } = await supabase.from('payments').insert(chunk.map((p) => ({
            account_id: accountId, patient_id: patients.get(p.patientRef)!, amount_cents: p.amountCents, method: p.method, paid_at: p.paidAt,
            invoice_id: p.chargeRef ? invoiceId.get(p.chargeRef) ?? null : null, external_reference: p.ref,
          })))
          if (error) errors.push(error.message); else written += chunk.length
        }, (n) => progress(done + n), shouldStop)
        done += payments.length
        await withConcurrency(statusChanges, 8, async (c) => {
          if (shouldStop()) return
          // Only a charge Mindbody wrote, and never one voided here.
          const { error } = await supabase.from('invoices').update({ status: c.status }).eq('id', haveInvoices.get(c.ref)!.id).eq('account_id', accountId).neq('status', 'void')
          if (error) errors.push(error.message); else written++
          progress(++done)
        })
        return { written, errors }
      },
    }
  }

  // --- 4 · Packages, bonos and memberships ----------------------------------------------
  // What the site sells (pricing options -> bono types and services) and what
  // each client holds that is still running (packages -> bonos, autopay
  // contracts -> memberships). Nothing here charges anyone: a bono's price was
  // charged by its sale, in the ledger, and a membership here does not collect
  // -- Mindbody's autopay does until the clinic moves it.

  async function planBonos(s: MindbodySnapshot): Promise<MindbodyPlan> {
    const currency = currencyOf(s)
    const patients = await patientIds()
    const catalogue = mindbodyCatalogue(s)
    const holdings = mindbodyHoldings(s)

    // Bono types and services: by reference, or one of the same name made here by hand.
    const havePackages = await readAll<{ id: string; name: string; external_reference: string | null }>('packages', 'id, name, external_reference')
    const packageByRef = new Map(havePackages.filter((p) => p.external_reference).map((p) => [p.external_reference!, p.id]))
    const packageByName = new Map(havePackages.filter((p) => !p.external_reference).map((p) => [p.name.trim().toLowerCase(), p.id]))
    const newPackages = catalogue.packages.filter((p) => !packageByRef.has(p.ref) && !packageByName.has(p.name.toLowerCase()))
    const stampPackages = catalogue.packages.filter((p) => !packageByRef.has(p.ref) && packageByName.has(p.name.toLowerCase()))
    const haveServices = (await readAll<{ id: string; name: string; external_reference: string | null; kind: string }>('services_products', 'id, name, external_reference, kind')).filter((x) => x.kind === 'service')
    const serviceRefs = new Set(haveServices.map((x) => x.external_reference).filter(Boolean))
    const serviceNames = new Set(haveServices.map((x) => x.name.trim().toLowerCase()))
    const newServices = catalogue.services.filter((x) => !serviceRefs.has(x.ref) && !serviceNames.has(x.name.toLowerCase()))

    // Bonos: new ones, and the sessions used of those already here, which only ever rise.
    type HereBono = { id: string; external_reference: string; sessions_used: number; is_closed: boolean }
    const bonoRows = await readAll<HereBono>('package_purchases', 'id, external_reference, sessions_used, is_closed', 'MB-bono-')
    const haveBonos = new Map(bonoRows.map((b) => [b.external_reference, b]))
    // A bono the reports-based import wrote is MB-bono-<client>-<activation
    // yyyymmdd>-<slug>. If the day it took as the activation is not the API's,
    // the same client's only unclaimed bono with the same slug is that one.
    const bonoKey = (ref: string) => ref.match(/^MB-bono-(.+)-\d{8}-(.+)$/)?.slice(1, 3).join('|') ?? null
    const wanted = new Set(holdings.bonos.map((b) => b.ref))
    const bySlug = new Map<string, HereBono[]>()
    for (const b of bonoRows) {
      const key = bonoKey(b.external_reference)
      if (key && !wanted.has(b.external_reference)) bySlug.set(key, [...(bySlug.get(key) ?? []), b])
    }
    for (const b of holdings.bonos) {
      const key = bonoKey(b.ref)
      const twins = key ? bySlug.get(key) : undefined
      if (!haveBonos.has(b.ref) && twins?.length === 1) haveBonos.set(b.ref, twins.pop()!)
    }
    const invoices = new Map((await readAll<{ id: string; external_reference: string }>('invoices', 'id, external_reference', 'MB-sale-')).map((i) => [i.external_reference, i.id]))
    const bonos = holdings.bonos.filter((b) => patients.has(b.patientRef) && !haveBonos.has(b.ref))
    const bonoUsage = holdings.bonos.flatMap((b) => {
      const here = haveBonos.get(b.ref)
      if (!here) return []
      const rises = !here.is_closed && b.sessionsUsed > here.sessions_used
      const renamed = here.external_reference !== b.ref
      return rises || renamed ? [{ id: here.id, ref: b.ref, renamed, sessionsUsed: rises ? b.sessionsUsed : null }] : []
    })

    // Memberships: by patient, name and start day; a plan of the same name, or one made for them.
    const refOf = new Map([...patients].map(([ref, id]) => [id, ref]))
    const haveMemberships = await readAll<{ id: string; patient_id: string; membership_name: string; started_at: string; status: string }>('patient_memberships', 'id, patient_id, membership_name, started_at, status')
    const membershipByKey = new Map(haveMemberships.flatMap((m) => { const ref = refOf.get(m.patient_id); return ref ? [[mindbodyMembershipKey(ref, m.membership_name, m.started_at), m] as const] : [] }))
    const memberships = holdings.memberships.filter((m) => patients.has(m.patientRef) && !membershipByKey.has(m.key))
    const membershipStatus = holdings.memberships.flatMap((m) => { const here = membershipByKey.get(m.key); return here && here.status !== 'cancelled' && here.status !== m.status ? [{ id: here.id, status: m.status }] : [] })
    const { data: planRows, error: planError } = await supabase.from('memberships').select('id, name').eq('account_id', accountId)
    if (planError) throw new Error(`memberships: ${planError.message}`)
    const plans = new Map((planRows ?? []).map((p) => [p.name.trim().toLowerCase(), p.id]))
    const newPlans = [...new Map(memberships.filter((m) => !plans.has(m.name.toLowerCase())).map((m) => [m.name.toLowerCase(), m])).values()]

    const waiting = holdings.bonos.filter((b) => !patients.has(b.patientRef)).length + holdings.memberships.filter((m) => !patients.has(m.patientRef)).length
    const unlinked = bonos.filter((b) => !b.chargeRef || !invoices.has(b.chargeRef)).length
    const paidByOther = memberships.filter((m) => m.paidByOther).length
    const every = (m: { interval: string; intervalCount: number }) => {
      const n = m.intervalCount
      if (m.interval === 'week') return n === 1 ? t('every week', 'cada semana') : t(`every ${n} weeks`, `cada ${n} semanas`)
      if (m.interval === 'year') return n === 1 ? t('every year', 'cada año') : t(`every ${n} years`, `cada ${n} años`)
      return n === 1 ? t('every month', 'cada mes') : t(`every ${n} months`, `cada ${n} meses`)
    }

    return {
      stats: [
        { label: t('Bono types', 'Tipos de bono'), value: nf.format(newPackages.length), tone: 'good' },
        { label: t('Services', 'Servicios'), value: nf.format(newServices.length), tone: 'good' },
        { label: 'Bonos', value: nf.format(bonos.length), tone: 'good' },
        ...(bonoUsage.length ? [{ label: t('Bonos with sessions used since', 'Bonos con sesiones gastadas desde entonces'), value: nf.format(bonoUsage.length), tone: 'good' as const }] : []),
        { label: t('Memberships', 'Membresías'), value: nf.format(memberships.length), tone: 'good' },
        ...(newPlans.length ? [{ label: t('Membership plans', 'Planes de membresía'), value: nf.format(newPlans.length) }] : []),
      ],
      columns: [{ key: 'what', label: t('What', 'Qué'), wrap: true }, { key: 'amount', label: t('Price', 'Precio') }],
      rows: [
        ...newPackages.map((p) => ({ what: `${t('Bono type', 'Tipo de bono')} · ${p.name} · ${t(`${p.sessionCount} sessions`, `${p.sessionCount} sesiones`)}`, amount: money(p.priceCents, currency) })),
        ...newServices.map((x) => ({ what: `${t('Service', 'Servicio')} · ${x.name}`, amount: money(x.priceCents, currency) })),
        ...bonos.map((b) => ({ what: `Bono · ${b.name} · ${t(`${b.sessionsTotal - b.sessionsUsed} of ${b.sessionsTotal} sessions left`, `quedan ${b.sessionsTotal - b.sessionsUsed} de ${b.sessionsTotal} sesiones`)}${b.expiresAt ? ` · ${t(`expires ${b.expiresAt}`, `caduca el ${b.expiresAt}`)}` : ''}`, amount: money(b.priceCents, currency) })),
        ...memberships.map((m) => ({ what: `${t('Membership', 'Membresía')} · ${m.name} · ${every(m)}${m.status === 'paused' ? ` · ${t('paused', 'en pausa')}` : ''}`, amount: money(m.priceCents, currency) })),
      ],
      warnings: [
        ...currencyWarning(s),
        ...(memberships.length ? [t(
          'Memberships come in so everyone can see who is a member, but QuiroFlow does not charge them: Mindbody\'s autopay keeps collecting until you cancel it there. When you move them, set up each patient\'s card payment in QuiroFlow first, then end the autopay in Mindbody.',
          'Las membresías llegan para que se vea quién es socio, pero QuiroFlow no las cobra: el cobro automático de Mindbody sigue cobrando hasta que lo canceles allí. Cuando las pases, configura primero el pago con tarjeta de cada paciente en QuiroFlow y después termina el cobro automático en Mindbody.',
        )] : []),
        ...(unlinked ? [t(
          `${nf.format(unlinked)} bonos were bought in a sale that is not here (older than the sales read, or Payments not run yet): they come in charged, with no charge of their own to point to.`,
          `${nf.format(unlinked)} bonos se compraron en una venta que no está aquí (más antigua que las ventas leídas, o sin ejecutar Pagos): llegan cobrados, sin un cargo propio al que apuntar.`,
        )] : []),
        ...(holdings.skipped.unlimited ? [t(
          `${nf.format(holdings.skipped.unlimited)} unlimited passes clients hold are left out: an unlimited pass sold on an autopay contract comes in as its membership.`,
          `Se dejan fuera ${nf.format(holdings.skipped.unlimited)} pases ilimitados de clientes: un pase ilimitado vendido con un contrato de cobro automático llega como su membresía.`,
        )] : []),
        ...(paidByOther ? [t(
          `${nf.format(paidByOther)} memberships are paid by another client in Mindbody (a family member): they come in on the patient who uses them.`,
          `${nf.format(paidByOther)} membresías las paga otro cliente en Mindbody (un familiar): llegan en el paciente que las usa.`,
        )] : []),
        ...(stampPackages.length ? [t(
          `${nf.format(stampPackages.length)} bono types already here have the same name as one in Mindbody: they are used as they are, with their own price.`,
          `${nf.format(stampPackages.length)} tipos de bono que ya están aquí se llaman igual que uno de Mindbody: se usan tal cual, con su propio precio.`,
        )] : []),
        ...(waiting ? [t(`${nf.format(waiting)} bonos and memberships belong to patients not imported: run Patients first.`, `${nf.format(waiting)} bonos y membresías son de pacientes no importados: ejecuta Pacientes antes.`)] : []),
      ],
      total: newPackages.length + stampPackages.length + newServices.length + newPlans.length + bonos.length + bonoUsage.length + memberships.length + membershipStatus.length,
      async apply(progress, shouldStop) {
        const errors: string[] = []
        let written = 0
        let done = 0
        const step = (n: number) => progress(done + n)
        const packageId = new Map(packageByRef)
        for (const p of stampPackages) {
          const id = packageByName.get(p.name.toLowerCase())!
          const { error } = await supabase.from('packages').update({ external_reference: p.ref }).eq('id', id).eq('account_id', accountId).is('external_reference', null)
          if (error) errors.push(`${p.name}: ${error.message}`); else { packageId.set(p.ref, id); written++ }
          progress(++done)
        }
        await inChunks(newPackages, async (chunk) => {
          const { data, error } = await supabase.from('packages').insert(chunk.map((p) => ({
            account_id: accountId, name: p.name, session_count: p.sessionCount, price_cents: p.priceCents, external_reference: p.ref,
            expires_after_count: p.expiry?.count ?? null, expires_after_unit: p.expiry?.unit ?? null, expires_from: p.expiry?.from ?? 'purchase',
          }))).select('id, external_reference')
          if (error) { errors.push(error.message); return }
          for (const d of data) packageId.set(d.external_reference!, d.id)
          written += data.length
        }, step, shouldStop)
        done += newPackages.length
        await inChunks(newServices, async (chunk) => {
          const { error } = await supabase.from('services_products').insert(chunk.map((x) => ({ account_id: accountId, kind: 'service', name: x.name, price_cents: x.priceCents, external_reference: x.ref })))
          if (error) errors.push(error.message); else written += chunk.length
        }, step, shouldStop)
        done += newServices.length
        for (const m of newPlans) {
          if (shouldStop()) break
          const { data, error } = await supabase.from('memberships').insert({ account_id: accountId, name: m.name, price_cents: m.priceCents, billing_interval: m.interval, billing_interval_count: m.intervalCount }).select('id').single()
          if (error) errors.push(`${m.name}: ${error.message}`); else { plans.set(m.name.toLowerCase(), data.id); written++ }
          progress(++done)
        }
        await inChunks(bonos, async (chunk) => {
          const { error } = await supabase.from('package_purchases').insert(chunk.map((b) => ({
            account_id: accountId, patient_id: patients.get(b.patientRef)!, package_id: b.templateRef ? packageId.get(b.templateRef) ?? null : null, package_name: b.name,
            price_cents: b.priceCents, sessions_total: b.sessionsTotal, sessions_used: b.sessionsUsed, purchased_at: b.purchasedAt, expires_at: b.expiresAt,
            invoice_id: b.chargeRef ? invoices.get(b.chargeRef) ?? null : null,
            // Its sale was the charge: a session drawn from it here charges nothing more.
            charged_at_purchase: true, owed_cents: 0, is_closed: false, external_reference: b.ref,
          })))
          if (error) errors.push(error.message); else written += chunk.length
        }, step, shouldStop)
        done += bonos.length
        await withConcurrency(bonoUsage, 8, async (b) => {
          if (shouldStop()) return
          let q = supabase.from('package_purchases').update({ ...(b.sessionsUsed !== null ? { sessions_used: b.sessionsUsed } : {}), ...(b.renamed ? { external_reference: b.ref } : {}) }).eq('id', b.id).eq('account_id', accountId)
          if (b.sessionsUsed !== null && !b.renamed) q = q.lt('sessions_used', b.sessionsUsed)
          const { error } = await q
          if (error) errors.push(error.message); else written++
          progress(++done)
        })
        await inChunks(memberships, async (chunk) => {
          const { error } = await supabase.from('patient_memberships').insert(chunk.map((m) => ({
            account_id: accountId, patient_id: patients.get(m.patientRef)!, membership_id: plans.get(m.name.toLowerCase()) ?? null, membership_name: m.name,
            price_cents: m.priceCents, status: m.status, started_at: m.startedAt, billing_interval: m.interval, billing_interval_count: m.intervalCount,
          })))
          if (error) errors.push(error.message); else written += chunk.length
        }, step, shouldStop)
        done += memberships.length
        await withConcurrency(membershipStatus, 8, async (m) => {
          if (shouldStop()) return
          const { error } = await supabase.from('patient_memberships').update({ status: m.status }).eq('id', m.id).eq('account_id', accountId).neq('status', 'cancelled')
          if (error) errors.push(error.message); else written++
          progress(++done)
        })
        return { written, errors }
      },
    }
  }

  return {
    plan(kind: MindbodyStepKind, s: MindbodySnapshot, opts: MindbodyPlanOptions): Promise<MindbodyPlan> {
      switch (kind) {
        case 'patients': return planPatients(s, opts)
        case 'appointments': return planAppointments(s, opts)
        case 'ledger': return planLedger(s, opts)
        case 'bonos': return planBonos(s)
      }
    },
  }
}
