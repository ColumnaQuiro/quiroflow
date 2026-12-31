import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, TablesInsert, TablesUpdate } from '~/types/database.types'
import { quiroflowKeeps } from '~/utils/importAppointmentGuard'
import { quirocitasPhone, quirocitasPractitionerMatcher } from '~/utils/quirocitasRows'
import type { QuirocitasPlan } from '~/utils/quirocitasImport'
import { practiceHubClinicZone, readAllForAccount, withConcurrency } from '~/utils/practicehubImport/appointments'
import {
  organizateAppointmentRows,
  organizateBonoRows,
  organizateBonoTypeRows,
  organizateCents,
  organizateFileRows,
  organizateKey,
  organizateLedgerRows,
  organizateLentBonos,
  organizatePatientRow,
  type OrganizateAppointmentRow,
  type OrganizateFileRow,
  type OrganizateSnapshot,
} from '~/utils/organizateRows'

// What each Organízate import step will write, planned from the copy the read
// made (server/utils/organizateImportJob.ts) against what is already here, and
// written on apply -- the shape every other importer's steps have, so the job
// runner treats them all alike.
//
// Every row carries an "OZ-" external_reference, so a step run twice finds
// what it wrote the first time and writes only what is missing or changed.
//
// Service role: every read is scoped to the account by hand.

export type OrganizateStepKind = 'patients' | 'appointments' | 'ledger' | 'bonos' | 'files'

/** The order a full import runs them in: a payment finds its visit. */
export const ORGANIZATE_STEPS: OrganizateStepKind[] = ['patients', 'appointments', 'ledger', 'bonos', 'files']

export type OrganizatePlan = QuirocitasPlan

export interface OrganizateImportContext {
  supabase: SupabaseClient<Database>
  accountId: string
  clinicId: string | null
  t: (en: string, es: string) => string
  /**
   * Copies one document into Storage. 'limited' is Organízate asking to be
   * left alone for a while: the step stops there and carries on later.
   */
  fetchFile?: (file: OrganizateFileRow, patientId: string) => Promise<{ storagePath: string; size: number } | 'missing' | 'limited'>
  compressFile?: (fileId: string) => Promise<unknown>
}

export interface OrganizatePlanOptions {
  /** Upcoming appointments come in with their reminders marked as sent: Organízate is still sending them. */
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

export function organizateImporter(ctx: OrganizateImportContext) {
  const { supabase, accountId, clinicId, t } = ctx
  const nf = new Intl.NumberFormat('es-ES')
  const eur = (c: number) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
  const readAll = <T>(table: string, columns: string, refPrefix?: string) =>
    readAllForAccount<T>(supabase, accountId, table, columns, refPrefix ? (q) => q.like('external_reference', `${refPrefix}%`) : undefined)
  const statusName = (status: string) =>
    status === 'completed' ? t('Completed', 'Completada') : status === 'cancelled' ? t('Cancelled', 'Cancelada') : status === 'no_show' ? t('Missed', 'No presentado') : t('Booked', 'Reservada')
  const clinicZone = () => practiceHubClinicZone(supabase, accountId, clinicId)

  async function patientIds() {
    const rows = await readAll<{ id: string; external_reference: string }>('patients', 'id, external_reference', 'OZ-')
    return new Map(rows.map((r) => [r.external_reference, r.id]))
  }

  async function team() {
    const { data, error } = await supabase.from('team_members').select('id, full_name, is_practitioner').eq('account_id', accountId).is('deleted_at', null)
    if (error) throw new Error(`team_members: ${error.message}`)
    const members = data ?? []
    const practitioners = members.some((m) => m.is_practitioner) ? members.filter((m) => m.is_practitioner) : members
    // Organízate signs a diary "Dc Ana Demo"; the team has the name alone.
    const plain = (name: string) => name.replace(/^\s*(dc|dra?|d\.c)\.?\s+/i, '').replace(/[.,]/g, ' ')
    const match = quirocitasPractitionerMatcher(practitioners.map((m) => ({ ...m, full_name: plain(m.full_name) })))
    return (name: string) => match(plain(name)) ?? match(name)
  }

  const unknownWarning = (n: number) => n ? [t(
    `${nf.format(n)} rows name a patient that two records share, or that is not in the patient list, so they are left out: Organízate's reports give the name and nothing else.`,
    `${nf.format(n)} filas nombran a un paciente cuyo nombre comparten dos fichas, o que no está en la lista de pacientes, y se dejan fuera: los informes de Organízate solo dan el nombre.`,
  )] : []

  // --- 1 · Patients ---------------------------------------------------------------

  async function planPatients(s: OrganizateSnapshot): Promise<OrganizatePlan> {
    const OVERWRITE = ['first_name', 'last_name', 'preferred_name', 'email', 'date_of_birth', 'national_id', 'address', 'postal_code', 'city', 'gender', 'occupation', 'referral_source', 'emergency_contact'] as const
    const FILL = ['notes', 'sticky_note'] as const
    type Existing = { id: string; external_reference: string | null } & Record<(typeof OVERWRITE)[number] | (typeof FILL)[number], string | null>
    const existing = await readAll<Existing>('patients', `id, external_reference, ${[...OVERWRITE, ...FILL].join(', ')}`)
    const byRef = new Map(existing.filter((p) => p.external_reference).map((p) => [p.external_reference!, p]))
    // Someone already added by hand before the import is the same person, by
    // e-mail and first name (a family shares an address) -- but only a record
    // no import has claimed yet.
    const byEmail = new Map(existing.filter((p) => !p.external_reference && p.email).map((p) => [p.email!.toLowerCase(), p]))

    const records = new Map(s.records.map((r) => [r.id, r]))
    const unread = s.list.filter((p) => !records.get(p.id)?.patient).length
    const inserts: { row: TablesInsert<'patients'>; phones: { country_code: string; number: string }[] }[] = []
    const updates: { id: string; label: string; changes: TablesUpdate<'patients'>; diff: string[]; phones: { country_code: string; number: string }[] }[] = []
    let unchanged = 0
    for (const listed of s.list) {
      const m = organizatePatientRow(records.get(listed.id) ?? { id: listed.id, patient: null, bonos: [] }, listed)
      const phones = m.phones.map(quirocitasPhone)
      const same = m.fields.email ? byEmail.get(m.fields.email) : undefined
      const found = byRef.get(m.ref) ?? (same && organizateKey(same.first_name ?? '') === organizateKey(m.fields.first_name) ? same : undefined)
      if (!found) {
        inserts.push({
          // Every optional key on every row: a bulk insert sends NULL for a key only some rows carry anyway.
          row: { ...m.fields, notes: m.fill.notes ?? null, sticky_note: m.fill.sticky_note ?? null, account_id: accountId, clinic_id: clinicId, external_reference: m.ref, marketing_channels: m.marketing, created_at: m.firstSeen ?? s.readAt },
          phones,
        })
        continue
      }
      // A claimed address is not handed to a second patient with the same e-mail.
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
      if (!diff.length && !phones.length) { unchanged++; continue }
      updates.push({ id: found.id, label: m.name, changes, diff, phones })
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
      ],
      columns: [{ key: 'name', label: t('Patient', 'Paciente') }, { key: 'what', label: t('Change', 'Cambio'), wrap: true }],
      rows: [
        ...inserts.map((i) => ({ name: `${i.row.first_name} ${i.row.last_name ?? ''}`.trim(), what: [t('New', 'Nuevo'), i.row.email, i.row.date_of_birth, i.phones.map((p) => p.number).join(', ')].filter(Boolean).join(' · ') })),
        ...changed.map((u) => ({ name: u.label, what: u.diff.join('\n') })),
      ],
      warnings: [
        ...(unread ? [t(
          `The details page of ${nf.format(unread)} patients could not be read: they come in with their name and ID number, without phone, e-mail or date of birth.`,
          `No se pudo leer la ficha de ${nf.format(unread)} pacientes: llegan con su nombre y DNI, sin teléfono, email ni fecha de nacimiento.`,
        )] : []),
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

  async function planAppointments(s: OrganizateSnapshot, opts: OrganizatePlanOptions): Promise<OrganizatePlan> {
    const patients = await patientIds()
    const practitioner = await team()
    const zone = await clinicZone()
    const { data: typeRows, error: typeError } = await supabase.from('appointment_types').select('id, name, duration_minutes').eq('account_id', accountId).order('id')
    if (typeError) throw new Error(`appointment_types: ${typeError.message}`)
    const types = new Map<string, { id: string; duration_minutes: number }>()
    for (const ty of typeRows ?? []) if (!types.has(ty.name.trim().toLowerCase())) types.set(ty.name.trim().toLowerCase(), ty)
    type Here = { id: string; external_reference: string; patient_id: string; status: string; starts_at: string; ends_at: string; practitioner_id: string | null; checked_in_at: string | null; rescheduled: boolean; deleted_at: string | null }
    const existing = await readAll<Here>('appointments', 'id, external_reference, patient_id, status, starts_at, ends_at, practitioner_id, checked_in_at, rescheduled, deleted_at', 'OZ-appt-')
    const byRef = new Map(existing.map((a) => [a.external_reference, a]))

    const now = new Date().toISOString()
    const { rows: all, unknown, mistakes } = organizateAppointmentRows(s, zone, now)
    const ready = all.filter((a) => patients.has(a.patientRef))
    const waiting = all.length - ready.length
    const listed = new Set(all.map((a) => a.ref))

    const catalogue = new Map(s.treatments.map((x) => [organizateKey(x.nombre), x]))
    const newTypes = [...new Map(ready.filter((a) => !types.has(a.type.toLowerCase())).map((a) => [a.type.toLowerCase(), a])).values()]
      .map((a) => ({ name: a.type, minutes: a.minutes, priceCents: organizateCents(catalogue.get(organizateKey(a.type))?.importe ?? '') }))

    // The reports give a visit no number, so it is known by its patient and
    // time -- and one moved in Organízate looks like one gone and another new.
    // When a patient has exactly one of each, it is the same visit, moved.
    const moved = new Map<string, Here>()
    const gone = new Map<string, Here[]>()
    for (const e of existing) {
      if (listed.has(e.external_reference) || e.deleted_at || e.status !== 'booked') continue
      gone.set(e.patient_id, [...(gone.get(e.patient_id) ?? []), e])
    }
    const fresh = new Map<string, OrganizateAppointmentRow[]>()
    for (const a of ready) {
      if (byRef.has(a.ref) || a.status !== 'booked') continue
      const id = patients.get(a.patientRef)!
      fresh.set(id, [...(fresh.get(id) ?? []), a])
    }
    for (const [id, was] of gone) {
      const is = fresh.get(id) ?? []
      if (was.length === 1 && is.length === 1) moved.set(is[0]!.ref, was[0]!)
    }
    for (const [ref, here] of moved) byRef.set(ref, here)
    const reclaimed = new Set([...moved.values()].map((h) => h.id))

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
      const changing = [here.status !== a.status && 'status', Date.parse(here.starts_at) !== Date.parse(a.startsAt) && 'starts_at'].filter(Boolean) as string[]
      if (changing.length && quiroflowKeeps({ status: here.status, checkedInAt: here.checked_in_at, rescheduled: here.rescheduled }, changing)) kept++
      else if (changing.length) Object.assign(changes, { external_reference: a.ref, status: a.status, starts_at: a.startsAt, ends_at: new Date(Date.parse(a.startsAt) + a.minutes * 60000).toISOString() })
      // Only ever fills a blank: a practitioner chosen in QuiroFlow stands.
      if (!here.practitioner_id && practitionerId) changes.practitioner_id = practitionerId
      if (Object.keys(changes).length) updates.push({ id: here.id, changes })
    }

    // Appointments Organízate no longer lists: taken off there after they
    // were imported. Cancelled here, unless the visit is QuiroFlow's by now.
    const cancels: { id: string; startsAt: string }[] = []
    if (all.length) {
      for (const a of existing) {
        if (listed.has(a.external_reference) || reclaimed.has(a.id) || a.deleted_at || a.status !== 'booked') continue
        if (quiroflowKeeps({ status: a.status, checkedInAt: a.checked_in_at, rescheduled: a.rescheduled }, ['status'])) { kept++; continue }
        cancels.push({ id: a.id, startsAt: a.starts_at })
      }
    }

    const upcoming = inserts.filter((a) => a.status === 'booked' && a.startsAt > now).length
    const whenFormat = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' })
    const when = (at: string) => whenFormat.format(new Date(at))
    const noClinic = !clinicId

    return {
      stats: [
        { label: t('New', 'Nuevas'), value: nf.format(inserts.length), tone: 'good' },
        { label: t('Updated', 'Actualizadas'), value: nf.format(updates.length), tone: 'good' },
        { label: t('Upcoming', 'Próximas'), value: nf.format(upcoming) },
        { label: t('Kept as QuiroFlow has them', 'Se mantienen como en QuiroFlow'), value: nf.format(kept) },
        ...(reclaimed.size ? [{ label: t('Moved in Organízate', 'Movidas en Organízate'), value: nf.format(reclaimed.size) }] : []),
        ...(cancels.length ? [{ label: t('No longer in Organízate', 'Ya no están en Organízate'), value: nf.format(cancels.length) }] : []),
      ],
      columns: [{ key: 'when', label: t('When', 'Cuándo') }, { key: 'type', label: t('Type', 'Tipo') }, { key: 'who', label: t('With', 'Con') }, { key: 'status', label: t('Status', 'Estado') }],
      rows: [
        ...cancels.map((c) => ({ when: when(c.startsAt), type: '—', who: '', status: `${statusName('booked')} → ${statusName('cancelled')}` })),
        ...inserts.map((a) => ({ when: when(a.startsAt), type: a.type, who: a.practitioner, status: statusName(a.status) })),
      ],
      warnings: [
        ...(noClinic ? [t('Choose the clinic these appointments belong to, in the clinic switcher in the sidebar, before applying.', 'Elige la clínica de estas citas en el selector de clínica de la barra lateral antes de aplicar.')] : []),
        ...(waiting ? [t(`${nf.format(waiting)} appointments belong to patients not imported yet: run Patients first.`, `${nf.format(waiting)} citas son de pacientes aún no importados: ejecuta Pacientes antes.`)] : []),
        t(
          'Organízate does not record whether a patient came: every past appointment that was not cancelled comes in as attended.',
          'Organízate no registra si el paciente vino: toda cita pasada que no se canceló llega como completada.',
        ),
        ...(mistakes ? [t(
          `${nf.format(mistakes)} cancellations marked "Error en el alta" are left out: they were booking mistakes, not visits.`,
          `${nf.format(mistakes)} cancelaciones con el motivo «Error en el alta» se dejan fuera: eran errores al dar la cita, no visitas.`,
        )] : []),
        ...unknownWarning(unknown),
        ...(newTypes.length ? [t(
          `Creates ${newTypes.length} appointment types (${newTypes.map((x) => `${x.name}, ${x.minutes} min`).join('; ')}); check them under Settings → Appointment types afterwards.`,
          `Crea ${newTypes.length} tipos de cita (${newTypes.map((x) => `${x.name}, ${x.minutes} min`).join('; ')}); revísalos en Ajustes → Tipos de cita después.`,
        )] : []),
        ...(cancels.length ? [t(
          `${nf.format(cancels.length)} appointments still booked here are no longer in Organízate: they are cancelled here too.`,
          `${nf.format(cancels.length)} citas que aquí siguen reservadas ya no están en Organízate: se cancelan también aquí.`,
        )] : []),
        ...[...unmatched].map(([name, n]) => t(
          `${nf.format(n)} upcoming appointments are with ${name}, who is not on this clinic's team: they come in with no practitioner, and the calendar shows them only under "All" or "Unassigned". Add them under Settings → Team with that name and run this again to link them.`,
          `${nf.format(n)} citas próximas son con ${name}, que no está en el equipo: llegan sin profesional y el calendario solo las muestra en «Todos» o «Sin asignar». Añádelo en Ajustes → Equipo con ese nombre y vuelve a ejecutarlo para enlazarlas.`,
        )),
      ],
      total: inserts.length + updates.length + cancels.length,
      async apply(progress, shouldStop) {
        if (noClinic) return { written: 0, errors: [t('Nothing was written: no clinic is chosen (see above).', 'No se escribió nada: no hay clínica elegida (ver arriba).')] }
        const errors: string[] = []
        for (const ty of newTypes) {
          const { data, error } = await supabase.from('appointment_types').insert({ account_id: accountId, name: ty.name, duration_minutes: ty.minutes, default_price_cents: ty.priceCents }).select('id, name, duration_minutes').single()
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
              // Organízate is still reminding these patients while both run.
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

  // --- 3 · Charges and payments -------------------------------------------------------
  // What each payment and each debt becomes is in organizateLedgerRows; this
  // writes what is not here yet. A debt follows Organízate for as long as
  // nobody has taken money for it here: less owed, less charged; paid there,
  // voided here, because its payments have come in with charges of their own.

  async function planLedger(s: OrganizateSnapshot): Promise<OrganizatePlan> {
    const zone = await clinicZone()
    const patients = await patientIds()
    const visits = new Map((await readAll<{ id: string; external_reference: string }>('appointments', 'id, external_reference', 'OZ-appt-')).map((a) => [a.external_reference, a.id]))
    const invoices = await readAll<{ id: string; external_reference: string | null; status: string; total_cents: number; appointment_id: string | null }>('invoices', 'id, external_reference, status, total_cents, appointment_id')
    const here = new Map(invoices.filter((i) => i.external_reference?.startsWith('OZ-')).map((i) => [i.external_reference!, i]))
    const charged = new Set(invoices.filter((i) => i.status !== 'void' && i.appointment_id).map((i) => i.appointment_id!))
    const allPayments = await readAll<{ external_reference: string | null; invoice_id: string | null }>('payments', 'external_reference, invoice_id')
    const havePayments = new Set(allPayments.map((p) => p.external_reference).filter(Boolean))
    const paidHere = new Set(allPayments.map((p) => p.invoice_id).filter(Boolean))
    const { data: methodRows, error: methodError } = await supabase.from('payment_methods').select('key').eq('account_id', accountId)
    if (methodError) throw new Error(`payment_methods: ${methodError.message}`)
    const methods = new Set((methodRows ?? []).map((m) => m.key))

    const appointments = organizateAppointmentRows(s, zone, s.readAt).rows
    const ledger = organizateLedgerRows(s, appointments, zone)
    const charges = ledger.charges.filter((c) => patients.has(c.patientRef) && !here.has(c.ref))
    const payments = ledger.payments.filter((p) => patients.has(p.patientRef) && !havePayments.has(p.ref))
    const waiting = ledger.charges.filter((c) => !patients.has(c.patientRef)).length
    const debts = new Map(ledger.charges.filter((c) => c.status === 'unpaid').map((c) => [c.ref, c]))
    const debtChanges = [...here.values()].flatMap((i) => {
      if (!i.external_reference!.startsWith('OZ-debt-') || i.status !== 'unpaid' || paidHere.has(i.id)) return []
      const now = debts.get(i.external_reference!)
      if (!now) return [{ id: i.id, changes: { status: 'void' } as TablesUpdate<'invoices'>, was: i.total_cents, is: 0 }]
      return now.totalCents !== i.total_cents ? [{ id: i.id, changes: { total_cents: now.totalCents } as TablesUpdate<'invoices'>, was: i.total_cents, is: now.totalCents }] : []
    })
    const missingMethods = [...new Set(payments.map((p) => p.method))].filter((m) => !methods.has(m))
    const methodName = (m: string) => (m === 'cash' ? t('Cash', 'Efectivo') : m === 'card' ? t('Card', 'Tarjeta') : m === 'transfer' ? t('Transfer', 'Transferencia') : t('Other', 'Otro'))
    const { skipped } = ledger

    return {
      stats: [
        { label: t('Payments', 'Pagos'), value: nf.format(payments.length), tone: 'good' },
        { label: t('Money in', 'Cobrado'), value: eur(payments.reduce((a, p) => a + p.amountCents, 0)) },
        { label: t('Still owed', 'Pendiente de cobro'), value: eur([...debts.values()].reduce((a, c) => a + c.totalCents, 0)) },
        ...(debtChanges.length ? [{ label: t('Debts that changed since', 'Deudas que han cambiado desde entonces'), value: nf.format(debtChanges.length), tone: 'good' as const }] : []),
      ],
      columns: [{ key: 'when', label: t('Date', 'Fecha') }, { key: 'what', label: t('What', 'Qué'), wrap: true }, { key: 'amount', label: t('Amount', 'Importe') }],
      rows: [
        ...charges.map((c) => ({ when: c.at.slice(0, 10), what: `${c.what} · ${c.status === 'paid' ? t('paid', 'pagado') : t('unpaid', 'pendiente')}`, amount: eur(c.totalCents) })),
        ...debtChanges.map((d) => ({ when: '', what: t('Debt changed in Organízate', 'Deuda cambiada en Organízate'), amount: `${eur(d.was)} → ${eur(d.is)}` })),
      ],
      warnings: [
        t(
          'Each payment comes in with the charge it paid, and what Organízate shows as owed comes in as an unpaid charge. The invoices already issued stay in Organízate: download them there before closing the account.',
          'Cada pago llega con el cargo que pagó, y lo que Organízate muestra como pendiente llega como un cargo sin pagar. Las facturas ya emitidas se quedan en Organízate: descárgalas allí antes de cerrar la cuenta.',
        ),
        ...(skipped.forgiven ? [t(`${nf.format(skipped.forgiven)} debts forgiven in Organízate ("Condonación") are left out: no money came in.`, `${nf.format(skipped.forgiven)} deudas perdonadas en Organízate («Condonación») se dejan fuera: no entró dinero.`)] : []),
        ...(skipped.refunds ? [t(`${nf.format(skipped.refunds)} refunds are left out: record them here by hand if a patient's balance needs them.`, `${nf.format(skipped.refunds)} devoluciones se dejan fuera: regístralas aquí a mano si el saldo de un paciente las necesita.`)] : []),
        ...unknownWarning(skipped.unknown),
        ...(waiting ? [t(`${nf.format(waiting)} charges belong to patients not imported yet: run Patients first.`, `${nf.format(waiting)} cargos son de pacientes aún no importados: ejecuta Pacientes antes.`)] : []),
        ...(missingMethods.length ? [t(`This clinic has no payment method for ${missingMethods.map(methodName).join(', ')}: add it under Settings → Payments → Payment methods first.`, `Esta clínica no tiene método de pago para ${missingMethods.map(methodName).join(', ')}: añádelo antes en Ajustes → Pagos → Métodos de pago.`)] : []),
      ],
      total: charges.length + payments.length + debtChanges.length,
      async apply(progress, shouldStop) {
        if (missingMethods.length) return { written: 0, errors: [t('Nothing was written: a payment method is missing (see above).', 'No se escribió nada: falta un método de pago (ver arriba).')] }
        const errors: string[] = []
        let written = 0
        const invoiceId = new Map([...here].map(([ref, i]) => [ref, i.id]))
        await inChunks(charges, async (chunk) => {
          const { data, error } = await supabase.from('invoices').insert(chunk.map((c) => {
            const visit = c.appointmentRef ? visits.get(c.appointmentRef) : undefined
            return {
              account_id: accountId, patient_id: patients.get(c.patientRef)!, appointment_id: visit && !charged.has(visit) ? visit : null,
              invoice_number: c.number, total_cents: c.totalCents, status: c.status, created_at: c.at, external_reference: c.ref,
            }
          })).select('id, external_reference')
          if (error) { errors.push(error.message); return }
          for (const d of data) invoiceId.set(d.external_reference!, d.id)
          written += data.length
        }, progress, shouldStop)
        await inChunks(payments.filter((p) => invoiceId.has(p.chargeRef)), async (chunk) => {
          const { error } = await supabase.from('payments').insert(chunk.map((p) => ({
            account_id: accountId, patient_id: patients.get(p.patientRef)!, amount_cents: p.amountCents, method: p.method, paid_at: p.at, invoice_id: invoiceId.get(p.chargeRef)!, external_reference: p.ref,
          })))
          if (error) errors.push(error.message); else written += chunk.length
        }, (n) => progress(charges.length + n), shouldStop)
        let done = charges.length + payments.length
        await withConcurrency(debtChanges, 8, async (d) => {
          if (shouldStop()) return
          const { error } = await supabase.from('invoices').update(d.changes).eq('id', d.id).eq('account_id', accountId).eq('status', 'unpaid')
          if (error) errors.push(error.message); else written++
          progress(++done)
        })
        return { written, errors }
      },
    }
  }

  // --- 4 · Bonos ------------------------------------------------------------------------
  // Nothing here charges anyone: what was paid for a bono, and what is still
  // owed on it, are charges in the ledger already.

  async function planBonos(s: OrganizateSnapshot): Promise<OrganizatePlan> {
    const zone = await clinicZone()
    const patients = await patientIds()
    const types = organizateBonoTypeRows(s)
    const all = organizateBonoRows(s, zone)
    const havePackages = await readAll<{ id: string; name: string; external_reference: string | null }>('packages', 'id, name, external_reference')
    const typeId = new Map<string, string>()
    for (const p of types) {
      const same = havePackages.find((x) => x.external_reference === p.ref) ?? havePackages.find((x) => organizateKey(x.name) === organizateKey(p.name))
      if (same) typeId.set(p.ref, same.id)
    }
    const newTypes = types.filter((p) => !typeId.has(p.ref))
    const haveBonos = new Map((await readAll<{ id: string; external_reference: string; sessions_used: number; is_closed: boolean }>('package_purchases', 'id, external_reference, sessions_used, is_closed', 'OZ-bono-')).map((b) => [b.external_reference, b]))
    const bonos = all.filter((b) => patients.has(b.patientRef) && !haveBonos.has(b.ref))
    // Sessions spent only ever rise: one spent here is not given back.
    const usage = all.flatMap((b) => {
      const was = haveBonos.get(b.ref)
      return was && !was.is_closed && b.sessionsUsed > was.sessions_used ? [{ id: was.id, used: b.sessionsUsed, closed: b.sessionsUsed >= b.sessionsTotal }] : []
    })
    const linked = new Set((await readAll<{ package_purchase_id: string; patient_id: string }>('package_purchase_shares', 'package_purchase_id, patient_id')).map((x) => `${x.package_purchase_id}|${x.patient_id}`))
    const links = all.filter((b) => patients.has(b.patientRef)).flatMap((b) => b.sharedWithRefs.filter((r) => patients.has(r)).map((r) => ({ bonoRef: b.ref, patientId: patients.get(r)! })))
      .filter((l) => !linked.has(`${haveBonos.get(l.bonoRef)?.id}|${l.patientId}`))
    const { lost } = organizateLentBonos(s)
    const waiting = all.filter((b) => !patients.has(b.patientRef)).length
    const open = bonos.filter((b) => b.sessionsUsed < b.sessionsTotal)
    const unpriced = bonos.filter((b) => !b.priceCents).length

    return {
      stats: [
        { label: t('Bono types', 'Tipos de bono'), value: nf.format(newTypes.length), tone: 'good' },
        { label: 'Bonos', value: nf.format(bonos.length), tone: 'good' },
        { label: t('With sessions left', 'Con sesiones por gastar'), value: nf.format(open.length) },
        { label: t('Sessions left', 'Sesiones por gastar'), value: nf.format(open.reduce((a, b) => a + b.sessionsTotal - b.sessionsUsed, 0)) },
        ...(links.length ? [{ label: t('Shared with family', 'Compartidos'), value: nf.format(links.length) }] : []),
        ...(usage.length ? [{ label: t('Bonos with sessions used since', 'Bonos con sesiones gastadas desde entonces'), value: nf.format(usage.length), tone: 'good' as const }] : []),
      ],
      columns: [{ key: 'what', label: t('What', 'Qué'), wrap: true }, { key: 'amount', label: t('Price', 'Precio') }],
      rows: [
        ...newTypes.map((p) => ({ what: `${t('Bono type', 'Tipo de bono')} · ${p.name} · ${t(`${p.sessionCount} sessions`, `${p.sessionCount} sesiones`)}`, amount: eur(p.priceCents) })),
        ...bonos.map((b) => ({ what: `Bono · ${b.name} · ${t(`${b.sessionsTotal - b.sessionsUsed} of ${b.sessionsTotal} sessions left`, `quedan ${b.sessionsTotal - b.sessionsUsed} de ${b.sessionsTotal} sesiones`)}${b.expiresAt ? ` · ${t(`expires ${b.expiresAt}`, `caduca el ${b.expiresAt}`)}` : ''}`, amount: eur(b.priceCents) })),
      ],
      warnings: [
        t(
          'Organízate takes a session off a bono when the visit is booked, and QuiroFlow when it happens: a bono with visits still to come shows more sessions left here than there.',
          'Organízate descuenta la sesión del bono al dar la cita, y QuiroFlow cuando la visita ocurre: un bono con visitas por venir muestra aquí más sesiones restantes que allí.',
        ),
        ...(unpriced ? [t(`${nf.format(unpriced)} bonos have no price in Organízate, neither in the catalogue nor in a payment: they come in at 0 €.`, `${nf.format(unpriced)} bonos no tienen precio en Organízate, ni en el catálogo ni en un pago: llegan a 0 €.`)] : []),
        ...(lost ? [t(`${nf.format(lost)} bonos lent to a patient ("Cedido") could not be matched to their owner's: link them by hand from the owner's bono.`, `${nf.format(lost)} bonos cedidos a un paciente no se han podido emparejar con el de su dueño: enlázalos a mano desde el bono del dueño.`)] : []),
        ...(waiting ? [t(`${nf.format(waiting)} bonos belong to patients not imported yet: run Patients first.`, `${nf.format(waiting)} bonos son de pacientes aún no importados: ejecuta Pacientes antes.`)] : []),
      ],
      total: newTypes.length + bonos.length + usage.length + links.length,
      async apply(progress, shouldStop) {
        const errors: string[] = []
        let written = 0
        await inChunks(newTypes, async (chunk) => {
          const { data, error } = await supabase.from('packages').insert(chunk.map((p) => ({ account_id: accountId, name: p.name, session_count: p.sessionCount, price_cents: p.priceCents, external_reference: p.ref }))).select('id, external_reference')
          if (error) { errors.push(error.message); return }
          for (const d of data) typeId.set(d.external_reference!, d.id)
          written += data.length
        }, progress, shouldStop)
        const idOf = new Map([...haveBonos].map(([ref, b]) => [ref, b.id]))
        await inChunks(bonos, async (chunk) => {
          const { data, error } = await supabase.from('package_purchases').insert(chunk.map((b) => ({
            account_id: accountId, patient_id: patients.get(b.patientRef)!, package_id: b.typeRef ? typeId.get(b.typeRef) ?? null : null, package_name: b.name,
            price_cents: b.priceCents, sessions_total: b.sessionsTotal, sessions_used: b.sessionsUsed, purchased_at: b.purchasedAt, expires_at: b.expiresAt,
            // No invoice_id: a bono never points at one (package_purchases_no_sale_invoice).
            // Its sale is the charge: a session drawn from it here charges
            // nothing more, and what is still owed is an unpaid charge.
            charged_at_purchase: true, owed_cents: 0, is_closed: b.sessionsUsed >= b.sessionsTotal, external_reference: b.ref,
          }))).select('id, external_reference')
          if (error) { errors.push(error.message); return }
          for (const d of data) idOf.set(d.external_reference!, d.id)
          written += data.length
        }, (n) => progress(newTypes.length + n), shouldStop)
        await inChunks(links.filter((l) => idOf.has(l.bonoRef)), async (chunk) => {
          const { error } = await supabase.from('package_purchase_shares').insert(chunk.map((l) => ({ account_id: accountId, package_purchase_id: idOf.get(l.bonoRef)!, patient_id: l.patientId })))
          if (error) errors.push(error.message); else written += chunk.length
        }, (n) => progress(newTypes.length + bonos.length + n), shouldStop)
        let done = newTypes.length + bonos.length + links.length
        await withConcurrency(usage, 8, async (b) => {
          if (shouldStop()) return
          const { error } = await supabase.from('package_purchases').update({ sessions_used: b.used, ...(b.closed ? { is_closed: true } : {}) }).eq('id', b.id).eq('account_id', accountId).lt('sessions_used', b.used)
          if (error) errors.push(error.message); else written++
          progress(++done)
        })
        return { written, errors }
      },
    }
  }

  // --- 5 · Documents ----------------------------------------------------------------------

  async function planFiles(s: OrganizateSnapshot): Promise<OrganizatePlan> {
    const patients = await patientIds()
    const stored = new Set((await readAll<{ external_reference: string; storage_path: string | null }>('patient_files', 'external_reference, storage_path', 'OZ-file-')).filter((f) => f.storage_path).map((f) => f.external_reference))
    const all = organizateFileRows(s)
    const files = all.filter((f) => patients.has(f.patientRef) && !stored.has(f.ref))
    const waiting = all.filter((f) => !patients.has(f.patientRef)).length
    const without = s.docs.length - all.length

    return {
      stats: [{ label: t('Documents', 'Documentos'), value: nf.format(files.length), tone: 'good' }],
      columns: [{ key: 'file', label: t('File', 'Archivo') }],
      rows: files.map((f) => ({ file: f.fileName })),
      warnings: [
        ...(without ? [t(`${nf.format(without)} entries in patients' histories have no PDF to download and are left out: copy across by hand what you need from them.`, `${nf.format(without)} entradas del historial de los pacientes no tienen un PDF que descargar y se dejan fuera: copia a mano lo que necesites de ellas.`)] : []),
        ...(waiting ? [t(`${nf.format(waiting)} files belong to patients not imported yet: run Patients first.`, `${nf.format(waiting)} archivos son de pacientes aún no importados: ejecuta Pacientes antes.`)] : []),
      ],
      total: files.length,
      async apply(progress, shouldStop) {
        const errors: string[] = []
        let written = 0
        let done = 0
        // One at a time: Organízate counts what it is asked for.
        for (const f of files) {
          if (shouldStop()) break
          const patientId = patients.get(f.patientRef)!
          try {
            const res = await ctx.fetchFile!(f, patientId)
            if (res === 'limited') return { written, errors, more: true }
            if (res === 'missing') errors.push(t(`${f.fileName}: Organízate did not hand it out.`, `${f.fileName}: Organízate no lo entregó.`))
            else {
              const { data, error } = await supabase.from('patient_files').insert({
                account_id: accountId, patient_id: patientId, file_name: f.fileName, file_type: 'application/pdf', size_bytes: res.size, storage_path: res.storagePath,
                external_reference: f.ref, ...(f.at ? { created_at: `${f.at}T12:00:00Z` } : {}),
              }).select('id').single()
              if (error) throw error
              written++
              await ctx.compressFile?.(data.id).catch(() => {})
            }
          } catch (e) {
            errors.push(`${f.fileName}: ${(e as Error).message ?? String(e)}`)
          }
          progress(++done)
        }
        return { written, errors }
      },
    }
  }

  return {
    plan(kind: OrganizateStepKind, s: OrganizateSnapshot, opts: OrganizatePlanOptions): Promise<OrganizatePlan> {
      switch (kind) {
        case 'patients': return planPatients(s)
        case 'appointments': return planAppointments(s, opts)
        case 'ledger': return planLedger(s)
        case 'bonos': return planBonos(s)
        case 'files': return planFiles(s)
      }
    },
  }
}
