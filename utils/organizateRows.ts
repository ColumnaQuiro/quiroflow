// What a read of Organízate becomes in QuiroFlow: pure functions from the
// parsed pages (utils/organizatePages.ts) to the rows each import step
// writes. Kept free of Supabase and of the HTML parser (types only) so the
// mapping can be tested on its own.
//
// Every row carries an external_reference starting "OZ-".
//
// The reports name a patient and nothing else, so everything but the
// patient's own page is matched by name (organizatePatientFinder). A name two
// records share is settled only when it can be; otherwise the row is left out
// and counted, never guessed onto someone.
import { wallClockToUtc } from './clinicClock'
import type { OrganizateAppointment, OrganizateBono, OrganizateBonoType, OrganizateCancellation, OrganizateDebt, OrganizateDoc, OrganizateListPatient, OrganizatePatient, OrganizatePayment, OrganizateTreatment } from './organizatePages'

export interface OrganizateRecord { id: string; patient: OrganizatePatient | null; bonos: OrganizateBono[] }

export interface OrganizateSnapshot {
  readAt: string
  list: OrganizateListPatient[]
  treatments: OrganizateTreatment[]
  bonoTypes: OrganizateBonoType[]
  appointments: OrganizateAppointment[]
  cancellations: OrganizateCancellation[]
  payments: OrganizatePayment[]
  debts: OrganizateDebt[]
  records: OrganizateRecord[]
  docs: (OrganizateDoc & { patientId: string })[]
}

const clean = (s: string | null | undefined) => (s ?? '').trim()
/** Compared without accents, case or punctuation. */
export const organizateKey = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const slug = (s: string) => organizateKey(s).replace(/ /g, '-')

export const ozPatientRef = (id: string) => `OZ-${id}`

/** "05/01/27" or "05/01/2027" as 2027-01-05; null for anything that is not a real day. */
export function organizateDate(raw: string): string | null {
  const m = raw.trim().match(/^(\d{2})\/(\d{2})\/(\d{4}|\d{2})\b/)
  if (!m) return null
  const iso = `${m[3]!.length === 2 ? `20${m[3]}` : m[3]}-${m[2]}-${m[1]}`
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso || iso.startsWith('0000') ? null : iso
}

/** "1.080,00 €" and "840.00" are both how Organízate writes money, on different pages. */
export function organizateCents(raw: string): number {
  const s = raw.replace(/[^\d.,-]/g, '')
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

// --- who a name is ----------------------------------------------------------------------

/**
 * Finds the patient a report names. Two records with one name are usually one
 * person entered twice, only one of them ever seen: the one with a visit is
 * who the report means. When that does not settle it, null.
 */
export function organizatePatientFinder(s: Pick<OrganizateSnapshot, 'list'>) {
  const byName = new Map<string, OrganizateListPatient[]>()
  for (const p of s.list) {
    const key = organizateKey(`${p.nombre} ${p.apellidos}`)
    byName.set(key, [...(byName.get(key) ?? []), p])
  }
  const dniKey = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return (name: string, dni = ''): string | null => {
    const found = byName.get(organizateKey(name)) ?? []
    if (found.length <= 1) return found[0]?.id ?? null
    const byDni = dniKey(dni) ? found.filter((p) => dniKey(p.dni) === dniKey(dni)) : []
    if (byDni.length === 1) return byDni[0]!.id
    const seen = found.filter((p) => clean(p.ultima) || clean(p.primera))
    return seen.length === 1 ? seen[0]!.id : null
  }
}

// --- patients -----------------------------------------------------------------------------

export interface OrganizatePatientRow {
  ref: string
  name: string
  fields: {
    first_name: string
    last_name: string | null
    preferred_name: string | null
    email: string | null
    date_of_birth: string | null
    national_id: string | null
    address: string | null
    postal_code: string | null
    city: string | null
    gender: string | null
    occupation: string | null
    referral_source: string | null
    emergency_contact: string | null
  }
  /** Written only where QuiroFlow has nothing: the team edits these. */
  fill: { notes: string | null; sticky_note: string | null }
  /** Only for someone new: what the patient has since agreed to here stands. */
  marketing: string[]
  phones: string[]
  firstSeen: string | null
}

const birthDate = (iso: string | null) => (iso && iso >= '1900-01-01' && iso <= new Date().toISOString().slice(0, 10) ? iso : null)

export function organizatePatientRow(r: OrganizateRecord, listed: OrganizateListPatient): OrganizatePatientRow {
  const p = r.patient
  const tutors = (p?.tutores ?? []).map((t) => [t.nombre, t.etiqueta && `(${t.etiqueta})`, t.telefono, t.email, t.dni].map(clean).filter(Boolean).join(' '))
  const phoneNotes = (p?.telefonos ?? []).filter((t) => clean(t.nota)).map((t) => `${clean(t.numero)}: ${clean(t.nota)}`)
  const notes = [clean(p?.observaciones), phoneNotes.join('\n')].filter(Boolean).join('\n\n')
  const phones = [...new Map((p?.telefonos ?? []).map((t) => clean(t.numero)).filter((n) => /\d{6}/.test(n.replace(/\D/g, ''))).map((n) => [n.replace(/\D/g, ''), n] as const)).values()]
  const first = clean(p?.nombre) || clean(listed.nombre)
  const last = clean(p?.apellidos) || clean(listed.apellidos)
  const sex = organizateKey(p?.sexo ?? '')
  const seen = organizateDate(listed.primera)
  const email = clean(p?.email).toLowerCase()
  return {
    ref: ozPatientRef(r.id),
    name: `${first} ${last}`.trim(),
    fields: {
      first_name: first || last || r.id,
      last_name: first ? last || null : null,
      preferred_name: clean(p?.apodo) || null,
      email: /^\S+@\S+\.\S+$/.test(email) ? email : null,
      date_of_birth: birthDate(organizateDate(p?.nacimiento ?? '')),
      national_id: (clean(p?.dni) || clean(listed.dni)).toUpperCase() || null,
      address: clean(p?.direccion) || null,
      postal_code: clean(p?.cp) || null,
      city: clean(p?.localidad) || null,
      gender: /^(m|mujer|femenino|f)$/.test(sex) ? 'female' : /^(h|hombre|masculino|v|varon)$/.test(sex) ? 'male' : null,
      occupation: clean(p?.profesion) || null,
      referral_source: clean(p?.conocer) || null,
      emergency_contact: tutors.join(' · ') || null,
    },
    fill: { notes: notes || null, sticky_note: clean(p?.importante) || null },
    marketing: [...new Set((p?.envios ?? []).filter((e) => e.tipo === 'pub').map((e) => e.canal))],
    phones,
    firstSeen: seen ? `${seen}T12:00:00Z` : null,
  }
}

// --- appointments -----------------------------------------------------------------------------

export interface OrganizateAppointmentRow {
  ref: string
  patientRef: string
  /** The day at the clinic, which is how a payment says what it was for. */
  day: string
  startsAt: string
  minutes: number
  type: string
  practitioner: string
  status: 'booked' | 'completed' | 'cancelled' | 'no_show'
  note: string | null
}

/** A booking entered by mistake and taken off again: it was never a visit. */
const isMistake = (motivo: string) => /error en el alta/i.test(motivo)
const isNoShow = (motivo: string) => /no viene y no avisa|no se presenta|no acude/i.test(motivo)

export function organizateAppointmentRows(s: Pick<OrganizateSnapshot, 'list' | 'appointments' | 'cancellations' | 'treatments'>, timeZone: string, now: string) {
  const who = organizatePatientFinder(s)
  const minutes = new Map(s.treatments.map((t) => [organizateKey(t.nombre), t.minutos]))
  const rows = new Map<string, OrganizateAppointmentRow>()
  let unknown = 0
  let mistakes = 0
  const add = (a: { fecha: string; hora: string; agenda: string; paciente: string; tratamiento: string }, status: (at: string) => OrganizateAppointmentRow['status'], note: string | null) => {
    const day = organizateDate(a.fecha)
    const hour = a.hora.match(/(\d{1,2}):(\d{2})/)
    const id = who(a.paciente)
    if (!day || !hour || !id) { unknown++; return }
    const hhmm = `${hour[1]!.padStart(2, '0')}:${hour[2]}`
    const ref = `OZ-appt-${id}-${day.replace(/-/g, '')}${hhmm.replace(':', '')}`
    // The same slot can have been cancelled and booked again: what stands wins.
    if (rows.has(ref)) return
    const startsAt = new Date(wallClockToUtc(day, hhmm, timeZone)).toISOString()
    const type = clean(a.tratamiento) || 'Organízate'
    rows.set(ref, { ref, patientRef: ozPatientRef(id), day, startsAt, minutes: minutes.get(organizateKey(type)) || 15, type, practitioner: clean(a.agenda), status: status(startsAt), note })
  }
  // Organízate does not mark a visit as attended: one that was not cancelled took place.
  for (const a of s.appointments) add(a, (at) => (at > now ? 'booked' : 'completed'), null)
  for (const c of s.cancellations) {
    if (isMistake(c.motivo)) { mistakes++; continue }
    add(c, () => (isNoShow(c.motivo) ? 'no_show' : 'cancelled'), clean(c.motivo) || null)
  }
  return { rows: [...rows.values()], unknown, mistakes }
}

// --- charges and payments ------------------------------------------------------------------------
// Each payment is a charge already paid and the payment on it; each line of
// Morosidad is a charge still unpaid, for what is left of it. So a patient
// owes here exactly what Organízate says they owe.

export interface OrganizateChargeRow { ref: string; patientRef: string; number: string; totalCents: number; at: string; status: 'paid' | 'unpaid'; what: string; appointmentRef: string | null }
export interface OrganizatePaymentRow { ref: string; patientRef: string; amountCents: number; method: 'cash' | 'card' | 'transfer' | 'other'; at: string; chargeRef: string }
export interface OrganizateLedger {
  charges: OrganizateChargeRow[]
  payments: OrganizatePaymentRow[]
  skipped: { unknown: number; forgiven: number; refunds: number }
}

const isBono = (what: string) => /\bbono\b/i.test(what)
const paymentMethod = (forma: string): OrganizatePaymentRow['method'] | null =>
  /condonaci/i.test(forma) ? null : /efectivo/i.test(forma) ? 'cash' : /tarjeta/i.test(forma) ? 'card' : /transferencia|domiciliado/i.test(forma) ? 'transfer' : 'other'

export function organizateLedgerRows(s: Pick<OrganizateSnapshot, 'list' | 'payments' | 'debts' | 'treatments'>, appointments: OrganizateAppointmentRow[], timeZone: string): OrganizateLedger {
  const who = organizatePatientFinder(s)
  const noon = (day: string) => new Date(wallClockToUtc(day, '12:00', timeZone)).toISOString()
  const skipped = { unknown: 0, forgiven: 0, refunds: 0 }
  const charges: OrganizateChargeRow[] = []
  const payments: OrganizatePaymentRow[] = []

  // The visit something was for: the patient's only one that day.
  const onDay = new Map<string, string[]>()
  for (const a of appointments) {
    if (a.status === 'cancelled' || a.status === 'no_show') continue
    const key = `${a.patientRef}|${a.day}`
    onDay.set(key, [...(onDay.get(key) ?? []), a.ref])
  }
  const visitOf = (patientRef: string, days: string[], what: string) => {
    if (isBono(what) || days.length !== 1) return null
    const found = onDay.get(`${patientRef}|${days[0]}`) ?? []
    return found.length === 1 ? found[0]! : null
  }

  const seen = new Set<string>()
  for (const p of s.payments) {
    if (seen.has(p.id)) continue
    seen.add(p.id)
    const amount = organizateCents(p.importe)
    const day = organizateDate(p.fecha)
    const id = who(p.paciente, p.dni)
    const method = paymentMethod(p.forma)
    if (!method) { skipped.forgiven++; continue }
    if (amount < 0) { skipped.refunds++; continue }
    if (amount === 0) continue
    if (!id || !day) { skipped.unknown++; continue }
    const patientRef = ozPatientRef(id)
    const ref = `OZ-charge-${p.id}`
    const days = p.fechasConcepto.map(organizateDate).filter((d): d is string => !!d)
    charges.push({ ref, patientRef, number: `OZ-${p.id}`, totalCents: amount, at: noon(day), status: 'paid', what: clean(p.concepto) || 'Organízate', appointmentRef: visitOf(patientRef, days, p.concepto) })
    payments.push({ ref: `OZ-pay-${p.id}`, patientRef, amountCents: amount, method, at: noon(day), chargeRef: ref })
  }

  const count = new Map<string, number>()
  for (const d of s.debts) {
    const left = organizateCents(d.restante)
    if (left <= 0) continue
    const day = organizateDate(d.fecha)
    const id = who(d.paciente)
    if (!id || !day) { skipped.unknown++; continue }
    const patientRef = ozPatientRef(id)
    const kind = isBono(d.tipo) ? 'bono' : 'cita'
    const base = `${id}-${kind}-${day.replace(/-/g, '')}-${organizateCents(d.total)}`
    const n = (count.get(base) ?? 0) + 1
    count.set(base, n)
    const key = n > 1 ? `${base}-${n}` : base
    charges.push({ ref: `OZ-debt-${key}`, patientRef, number: `OZ-D-${key}`, totalCents: left, at: noon(day), status: 'unpaid', what: clean(d.tipo) || 'Organízate', appointmentRef: kind === 'cita' ? visitOf(patientRef, [day], d.tipo) : null })
  }

  // One charge per visit: a visit paid in two goes has two charges, and which of them is "the" visit's says nothing.
  const claimed = new Map<string, number>()
  for (const c of charges) if (c.appointmentRef) claimed.set(c.appointmentRef, (claimed.get(c.appointmentRef) ?? 0) + 1)
  for (const c of charges) if (c.appointmentRef && claimed.get(c.appointmentRef)! > 1) c.appointmentRef = null
  return { charges, payments, skipped }
}

// --- bonos -------------------------------------------------------------------------------------------

export interface OrganizateBonoTypeRow { ref: string; name: string; priceCents: number; sessionCount: number }
export interface OrganizateBonoRow {
  ref: string
  patientRef: string
  typeRef: string | null
  name: string
  priceCents: number
  sessionsTotal: number
  sessionsUsed: number
  purchasedAt: string
  expiresAt: string | null
  /** The others it is lent to ("Cedido" on their own page). */
  sharedWithRefs: string[]
}

export const organizateBonoTypeRows = (s: Pick<OrganizateSnapshot, 'bonoTypes'>): OrganizateBonoTypeRow[] =>
  [...new Map(s.bonoTypes.filter((b) => b.sesiones > 0).map((b) => [slug(b.nombre), { ref: `OZ-bonotype-${slug(b.nombre)}`, name: clean(b.nombre), priceCents: organizateCents(b.precio), sessionCount: b.sesiones }])).values()]

const isLent = (b: OrganizateBono) => /^cedido$/i.test(b.codigo)
const bonoRef = (patientId: string, b: OrganizateBono) => `OZ-bono-${patientId}-${b.codigo}`

/**
 * A bono lent to somebody else is on their page too, with "Cedido" where its
 * number goes and only their own visits under it. It is the owner's bono, not
 * another one: the owner's has the same name, sessions and expiry, and lists
 * every visit, the borrower's included. `lost` counts the ones that fit no
 * bono, or more than one.
 */
export function organizateLentBonos(s: Pick<OrganizateSnapshot, 'records'>): { sharedWith: Map<string, string[]>; lost: number } {
  const same = (b: OrganizateBono) => [organizateKey(b.nombre), b.total, b.quedan, b.caduca].join('|')
  const owned = s.records.flatMap((r) => r.bonos.filter((b) => b.total > 0 && !isLent(b)).map((b) => ({ id: r.id, ref: bonoRef(r.id, b), key: same(b), visits: new Set(b.sesiones) })))
  const sharedWith = new Map<string, string[]>()
  let lost = 0
  for (const r of s.records) {
    for (const b of r.bonos) {
      if (b.total <= 0 || !isLent(b)) continue
      const fits = owned.filter((o) => o.id !== r.id && o.key === same(b) && b.sesiones.every((x) => o.visits.has(x)))
      if (fits.length !== 1) { lost++; continue }
      const { ref } = fits[0]!
      sharedWith.set(ref, [...new Set([...(sharedWith.get(ref) ?? []), ozPatientRef(r.id)])])
    }
  }
  return { sharedWith, lost }
}

export function organizateBonoRows(s: Pick<OrganizateSnapshot, 'readAt' | 'list' | 'bonoTypes' | 'records' | 'payments' | 'debts'>, timeZone: string): OrganizateBonoRow[] {
  const who = organizatePatientFinder(s)
  const types = new Map(organizateBonoTypeRows(s).map((b) => [organizateKey(b.name), b]))
  // What was really paid for a bono, from payments for that bono and nothing
  // else: a clinic sells the same bono at more than one price.
  const paid = new Map<string, number>()
  for (const p of s.payments) {
    const id = who(p.paciente, p.dni)
    const cents = organizateCents(p.importe)
    if (!id || cents <= 0 || !isBono(p.concepto) || !paymentMethod(p.forma)) continue
    for (const raw of p.fechasConcepto) {
      const day = organizateDate(raw)
      if (!day) continue
      const key = `${id}|${day}|${organizateKey(p.concepto)}`
      paid.set(key, (paid.get(key) ?? 0) + cents)
    }
  }
  const owed = new Map<string, number>()
  for (const d of s.debts) {
    const id = who(d.paciente)
    const day = organizateDate(d.fecha)
    if (id && day && isBono(d.tipo)) owed.set(`${id}|${day}`, (owed.get(`${id}|${day}`) ?? 0) + organizateCents(d.restante))
  }

  const { sharedWith } = organizateLentBonos(s)
  return s.records.flatMap((r) => r.bonos.filter((b) => b.total > 0 && !isLent(b)).map((b) => {
    const type = types.get(organizateKey(b.nombre))
    const when = b.sesiones.flatMap((x) => {
      const day = organizateDate(x)
      const hhmm = x.match(/(\d{1,2}:\d{2})$/)?.[1]
      return day && hhmm ? [new Date(wallClockToUtc(day, hhmm, timeZone)).toISOString()] : []
    }).sort()
    // Visits still to come are already off what Organízate says is left. Here
    // a session is spent when the visit happens, so they are given back.
    const toCome = when.filter((x) => x > s.readAt).length
    const bought = organizateDate(b.comprado)
    const at = `${r.id}|${bought}`
    const own = paid.get(`${at}|${organizateKey(b.nombre)}`)
    return {
      ref: bonoRef(r.id, b),
      patientRef: ozPatientRef(r.id),
      typeRef: type?.ref ?? null,
      name: clean(b.nombre) || 'Bono',
      priceCents: own ? own + (owed.get(at) ?? 0) : type?.priceCents ?? 0,
      sessionsTotal: b.total,
      sessionsUsed: Math.min(b.total, Math.max(0, b.total - b.quedan - toCome)),
      purchasedAt: bought ? new Date(wallClockToUtc(bought, '12:00', timeZone)).toISOString() : when[0] ?? s.readAt,
      expiresAt: organizateDate(b.caduca),
      sharedWithRefs: sharedWith.get(bonoRef(r.id, b)) ?? [],
    }
  }))
}

// --- documents ----------------------------------------------------------------------------------------

export interface OrganizateFileRow { ref: string; patientRef: string; fileName: string; at: string | null; query: string; docId: string }

/** The documents that can be downloaded, named by what they are and their day. */
export function organizateFileRows(s: Pick<OrganizateSnapshot, 'docs'>): OrganizateFileRow[] {
  return [...new Map(s.docs.filter((d) => d.pdf).map((d) => {
    const day = organizateDate(d.fecha)
    // The title starts with the patient's age that day: "48añ Ficha primera visita".
    const title = d.titulo.replace(/^(?:plantilla\s+)?\d{1,3}\s*añ\S*\s*/i, '').replace(/[/\\:*?"<>|]+/g, ' ').trim() || 'Documento'
    return [d.id, { ref: `OZ-file-${d.id}`, patientRef: ozPatientRef(d.patientId), fileName: `${title}${day ? ` ${day}` : ''}.pdf`, at: day, query: d.pdf!, docId: d.id }] as const
  })).values()]
}
