// What a CPM database (the Access program some Spanish chiropractic clinics
// still run, "cpm.MDB", version 6.5) becomes in QuiroFlow: pure functions from
// the tables to the rows scripts/cpm-import.ts writes. No Supabase here, so the
// mapping can be read and tested on its own.
//
// What CPM keeps, and what it becomes:
//
//   * MPACIENTES -> patients. Names are stored in capitals and come in as
//     "Nombre Apellido". The intake questionnaire (medication, surgeries,
//     stress...) and the free-text observations become the patient's notes;
//     the bitmask columns (CERVICALES, DORSALES...) are screen checkboxes with
//     no labels in the database and are left out.
//   * MAGENDA -> appointments. `status` 1 is "attended"; a past visit that is
//     also in DHISTORIAL (the attended-visits log) is attended whatever its
//     status says. `Cancela` > 0 is a cancellation. Anything else in the past
//     is a no-show. DHISTORIAL itself adds nothing else: its TRATAMIENTO column
//     holds the visit type again, not a clinical note, so there are no clinical
//     notes in a CPM database to import.
//   * DEXTRACTO -> charges and payments. A row's CARGO is a charge and its
//     ABONO a payment, often both on one row (charged and paid at the desk);
//     a negative one is a correction (a write-off, or money returned). The
//     ~90,000 zero rows are "DESCONTADO DEL BONO": a bono session used, not
//     money. A patient's balance here is then exactly CARGO - ABONO.
//   * MBONOS + DBONOS* -> bonos still running: sessions bought (npartes) less
//     the sessions recorded against it. Who a bono belongs to is only in the
//     session rows (and MBONOS_PACIENTES), so a bono never used has no owner.
//   * MFACTURAS (2016-2022) is not imported: those are fiscal invoices issued
//     by the old program, and QuiroFlow's facturas are a VeriFactu chain.
//
// Every row carries an external_reference starting "CPM-", so a second run
// with a newer copy of the database finds what the first one wrote.
//
// Dates: Access keeps a wall-clock time with no zone, and mdb-reader returns it
// as a Date whose UTC fields are that wall clock.
import { wallClockToUtc } from '../../utils/clinicClock'
import { quirocitasPhone } from '../../utils/quirocitasRows'

export const CPM_ZONE = 'Europe/Madrid'

export type CpmRow = Record<string, any>

export interface CpmTables {
  MPACIENTES: CpmRow[]
  MAGENDA: CpmRow[]
  DHISTORIAL: CpmRow[]
  DEXTRACTO: CpmRow[]
  MBONOS: CpmRow[]
  MBONOS_PACIENTES: CpmRow[]
  DBONOS: CpmRow[]
  DBONOS_TODOS: CpmRow[]
  DBONOS_HISTORICO: CpmRow[]
  MDOCTOR: CpmRow[]
  MTIPO_VISITA: CpmRow[]
  MPRODUCTOS: CpmRow[]
}

// --- small helpers -----------------------------------------------------------------

const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\r/g, '').trim() : v == null ? '' : String(v).trim())

const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'do', 'dos', 'van', 'von', 'di'])

/** "MARIA DE LA FUENTE" -> "Maria de la Fuente". */
export function cpmNameCase(raw: unknown): string {
  const s = clean(raw).replace(/\s+/g, ' ').toLocaleLowerCase('es')
  return s
    .split(' ')
    .map((w, i) => (i > 0 && PARTICLES.has(w) ? w : w.replace(/(^|[-'])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toLocaleUpperCase('es'))))
    .join(' ')
}

/** "ADMINISTRATIVA" -> "Administrativa". */
const sentenceCase = (raw: unknown) => {
  const s = clean(raw).toLocaleLowerCase('es')
  return s ? s.charAt(0).toLocaleUpperCase('es') + s.slice(1) : ''
}

const pad = (n: number) => String(n).padStart(2, '0')
/** The wall-clock calendar day of an Access date. */
export const cpmDay = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
/** An Access date-time, read on the clinic's clock, as an instant. */
export const cpmInstant = (d: Date, zone = CPM_ZONE) => new Date(wallClockToUtc(cpmDay(d), `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, zone)).toISOString()
/** Midday on an Access date's day, on the clinic's clock: for rows that carry a day and no time. */
const cpmMidday = (d: Date, zone = CPM_ZONE) => new Date(wallClockToUtc(cpmDay(d), '12:00', zone)).toISOString()
const isDate = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime())
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100)

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

// --- practitioners and types ------------------------------------------------------------

export function cpmDoctors(t: Pick<CpmTables, 'MDOCTOR'>) {
  return new Map(t.MDOCTOR.map((d) => [d.ID_DOCTOR as number, cpmNameCase(d.DOCTOR)]))
}

/** Minutes a CPM visit type books, or null when CPM leaves it at 0 (most of them). */
export function cpmTypeMinutes(t: Pick<CpmTables, 'MTIPO_VISITA'>) {
  const m = new Map<string, number | null>()
  for (const ty of t.MTIPO_VISITA) {
    const d = ty.DURACION
    const minutes = isDate(d) ? d.getUTCHours() * 60 + d.getUTCMinutes() : 0
    m.set(clean(ty.TIPO_VISITA).toLowerCase(), minutes || null)
  }
  return m
}

// --- patients ------------------------------------------------------------------------

export interface CpmPatient {
  ref: string
  cpmId: number
  name: string
  fields: {
    first_name: string
    last_name: string | null
    email: string | null
    date_of_birth: string | null
    national_id: string | null
    address: string | null
    postal_code: string | null
    city: string | null
    country: string
    gender: 'female' | 'male' | null
    occupation: string | null
    referral_source: string | null
    status: 'active' | 'inactive'
  }
  notes: string | null
  phones: { country_code: string; number: string }[]
  createdAt: string | null
}

/** Intake answers and free text that go into a patient's notes, in this order. */
const NOTE_FIELDS: [string, string][] = [
  ['OBSERVACIONES', 'Observaciones'],
  ['COMENTARIOS', 'Comentarios'],
  ['PROBLEMA', 'Problema'],
  ['MEDICACION_GRAL', 'Medicación'],
  ['MEDICAMENTOS', 'Medicamentos'],
  ['CIRUJIAS', 'Cirugías'],
  ['ENFERMEDAD_GRAVE', 'Enfermedad grave'],
  ['ORGANO_FALTA', 'Órgano extirpado'],
  ['CAIDAS_OTROS', 'Caídas y accidentes'],
  ['STRESS', 'Estrés'],
  ['MOVILIDAD1', 'Movilidad'],
  ['EJERCICIO', 'Ejercicio'],
  ['FUMA', 'Fuma'],
  ['CAFE', 'Café'],
  ['ALCOHOL', 'Alcohol'],
  ['OTRO_TRATAMIENTO', 'Otro tratamiento'],
  ['VACUNAS', 'Vacunas'],
  ['REACCION', 'Reacción a vacunas'],
  ['NIÑOS', 'Hijos'],
  ['EDADES', 'Edades de los hijos'],
  ['REVALORIZA', 'Revalorización'],
  ['EDUCACION', 'Educación'],
  ['ALIAS', 'Alias'],
]

/**
 * Answers the program fills in by itself (a template sentence every new file
 * starts with) say nothing about the person: a long value shared by this many
 * patients is left out of the notes.
 */
const TEMPLATE_SHARE = 200

function templateValues(patients: CpmRow[]) {
  const seen = new Map<string, Map<string, number>>()
  for (const p of patients) {
    for (const [col] of NOTE_FIELDS) {
      const v = clean(p[col])
      if (v.length <= 12) continue
      const m = seen.get(col) ?? new Map<string, number>()
      m.set(v, (m.get(v) ?? 0) + 1)
      seen.set(col, m)
    }
  }
  const out = new Map<string, Set<string>>()
  for (const [col, m] of seen) out.set(col, new Set([...m].filter(([, n]) => n >= TEMPLATE_SHARE).map(([v]) => v)))
  return out
}

export function cpmPatients(t: Pick<CpmTables, 'MPACIENTES'>, today = new Date()): CpmPatient[] {
  const templates = templateValues(t.MPACIENTES)
  return t.MPACIENTES.map((p) => {
    const cpmId = p.PACIENTE as number
    const first = cpmNameCase(p.NOMBRE)
    const last = cpmNameCase([clean(p.APELLIDO_1), clean(p.APELLIDO_2)].filter(Boolean).join(' '))
    const whole = cpmNameCase(p.NOMBRE_COMPLETO)
    const rawEmail = clean(p.EMAIL).toLowerCase()
    const email = EMAIL.test(rawEmail) ? rawEmail : null
    const dob = isDate(p.FECHA_NACI) && p.FECHA_NACI.getUTCFullYear() >= 1900 && p.FECHA_NACI < today ? cpmDay(p.FECHA_NACI) : null
    const nif = clean(p.NIF).toUpperCase().replace(/\s/g, '')
    const postal = clean(p.CPOSTAL).replace(/\s/g, '')
    const alta = isDate(p.FECHAALTA) && p.FECHAALTA.getUTCFullYear() >= 1995 && p.FECHAALTA <= today ? cpmMidday(p.FECHAALTA) : null

    const lines: string[] = []
    for (const [col, label] of NOTE_FIELDS) {
      const v = clean(p[col])
      if (!v || v === '0' || templates.get(col)?.has(v)) continue
      lines.push(v.includes('\n') ? `${label}:\n${v}` : `${label}: ${v}`)
    }
    if (rawEmail && !email) lines.push(`Email (no válido): ${rawEmail}`)
    if (clean(p.PROVINCIA)) lines.push(`Provincia: ${cpmNameCase(p.PROVINCIA)}`)
    if (isDate(p.FECHABAJA)) lines.push(`Baja en CPM: ${cpmDay(p.FECHABAJA)}`)

    const phones: CpmPatient['phones'] = []
    const seen = new Set<string>()
    for (const col of ['TFNO_MOVIL', 'TFNO_CASA', 'TFNO_TRABAJO']) {
      const raw = clean(p[col])
      if (raw.replace(/\D/g, '').length < 9) continue
      const ph = quirocitasPhone(raw)
      const key = ph.number.replace(/\D/g, '')
      if (seen.has(key)) continue
      seen.add(key)
      phones.push(ph)
    }

    const referral = clean(p.REFERENCIA)
    return {
      ref: `CPM-${cpmId}`,
      cpmId,
      name: [first || whole, last].filter(Boolean).join(' '),
      fields: {
        first_name: first || whole || `Paciente ${cpmId}`,
        last_name: first ? last || null : null,
        email,
        date_of_birth: dob,
        national_id: nif.length >= 5 ? nif : null,
        address: clean(p.DIRECCION) || null,
        postal_code: postal || null,
        city: cpmNameCase(p.POBLACION) || null,
        country: 'ES',
        gender: p.SEXO === 'F' ? 'female' : p.SEXO === 'M' ? 'male' : null,
        occupation: sentenceCase(p.PROFESION) || null,
        referral_source: referral && referral.length <= 60 ? sentenceCase(referral) : null,
        status: p.ACTIVO ? 'active' : 'inactive',
      },
      notes: lines.length ? [`Ficha nº ${cpmId} en CPM.`, ...lines].join('\n') : null,
      phones,
      createdAt: alta,
    }
  })
}

// --- appointments ------------------------------------------------------------------------

export type CpmStatus = 'booked' | 'completed' | 'cancelled' | 'no_show'

export interface CpmAppointment {
  ref: string
  patientRef: string
  startsAt: string
  type: string
  practitioner: string | null
  status: CpmStatus
  note: string | null
}

export function cpmAppointments(t: Pick<CpmTables, 'MAGENDA' | 'DHISTORIAL' | 'MDOCTOR'>, now = new Date(), zone = CPM_ZONE) {
  const doctors = cpmDoctors(t)
  const attended = new Set(t.DHISTORIAL.filter((h) => isDate(h.FECHA_LLEGADA)).map((h) => `${h.PACIENTE}|${cpmDay(h.FECHA_LLEGADA)}`))
  const rows: CpmAppointment[] = []
  let undated = 0
  for (const a of t.MAGENDA) {
    // 1899-12-30 is Access's zero date: a row with no real day.
    if (!isDate(a.FECHA) || a.FECHA.getUTCFullYear() < 2000) { undated++; continue }
    const startsAt = cpmInstant(a.FECHA, zone)
    const future = Date.parse(startsAt) > now.getTime()
    const cancelled = Number(a.Cancela) > 0
    let status: CpmStatus
    if (future) status = cancelled ? 'cancelled' : 'booked'
    else if (Number(a.status) === 1 || attended.has(`${a.PACIENTE}|${cpmDay(a.FECHA)}`)) status = 'completed'
    else status = cancelled ? 'cancelled' : 'no_show'
    rows.push({
      ref: `CPM-cita-${a.id}`,
      patientRef: `CPM-${a.PACIENTE}`,
      startsAt,
      type: clean(a.TIPO_VISITA) || 'Visita',
      practitioner: doctors.get(a.ID_DOCTOR) ?? null,
      status,
      note: clean(a.OBSERVACIONES) || null,
    })
  }
  return { rows, undated }
}

// --- charges and payments -------------------------------------------------------------------

export type CpmMethod = 'cash' | 'card' | 'transfer' | 'bizum' | 'direct_debit' | 'write_off'

export interface CpmCharge { ref: string; number: string; patientRef: string; createdAt: string; totalCents: number; description: string; status: 'paid' | 'unpaid' }
export interface CpmPayment { ref: string; patientRef: string; paidAt: string; amountCents: number; method: CpmMethod; chargeRef: string | null }

/** CPM records every payment as "Metálico"; how it was really paid is only ever written in the row's note. */
export function cpmMethod(note: string): CpmMethod {
  const n = note.toLowerCase()
  if (n.includes('bizum')) return 'bizum'
  if (n.includes('transfer')) return 'transfer'
  if (n.includes('remesa') || n.includes('domicilia')) return 'direct_debit'
  if (/tarjeta|\btpv\b|visa|dat[aá]fono/.test(n)) return 'card'
  return 'cash'
}

export function cpmLedger(t: Pick<CpmTables, 'DEXTRACTO' | 'MPRODUCTOS'>, zone = CPM_ZONE) {
  const products = new Map(t.MPRODUCTOS.map((p) => [p.PRODUCTO as number, clean(p.DESCRIPCION)]))
  const charges: CpmCharge[] = []
  const payments: CpmPayment[] = []
  const skipped = { sessions: 0, undated: 0 }
  const corrections = { writeOffs: 0, refunds: 0 }
  const sorted = [...t.DEXTRACTO].sort((a, b) => (+a.FECHA || 0) - (+b.FECHA || 0) || a.Id - b.Id)
  for (const x of sorted) {
    const cargo = cents(x.CARGO)
    const abono = cents(x.ABONO)
    if (!cargo && !abono) { skipped.sessions++; continue }
    if (!isDate(x.FECHA)) { skipped.undated++; continue }
    const at = cpmMidday(x.FECHA, zone)
    const note = clean(x.OBSERVACIONES)
    const patientRef = `CPM-${x.PACIENTE}`
    let chargeRef: string | null = null
    if (cargo > 0) {
      const product = products.get(x.PRODUCTO) || ''
      const factura = /^\d{5,}$/.test(clean(x.FACTURA)) ? clean(x.FACTURA) : ''
      const description = [product || note || 'Cargo', product && note && note !== product ? note : '', factura ? `factura ${factura}` : ''].filter(Boolean).join(' · ')
      chargeRef = `CPM-cargo-${x.Id}`
      charges.push({ ref: chargeRef, number: `CPM-${x.Id}`, patientRef, createdAt: at, totalCents: cargo, description, status: 'unpaid' })
    }
    if (abono > 0) {
      payments.push({ ref: `CPM-pago-${x.Id}`, patientRef, paidAt: at, amountCents: abono, method: cpmMethod(note), chargeRef: chargeRef && abono <= cargo ? chargeRef : null })
    }
    // Corrections ("anulación bono", "regularización de cuenta", "devolución")
    // carry negative amounts. A charge taken back lowers what is owed without
    // being money: a write-off. A payment taken back (money returned) raises
    // it: a charge for that amount. Either way the balance stays CARGO - ABONO.
    if (cargo < 0) {
      corrections.writeOffs++
      payments.push({ ref: `CPM-anula-${x.Id}`, patientRef, paidAt: at, amountCents: -cargo, method: 'write_off', chargeRef: null })
    }
    if (abono < 0) {
      corrections.refunds++
      charges.push({ ref: `CPM-devol-${x.Id}`, number: `CPM-${x.Id}-D`, patientRef, createdAt: at, totalCents: -abono, description: `Devolución${note ? ` · ${note}` : ''}`, status: 'unpaid' })
    }
  }

  // A charge is paid once the patient's payments, oldest charge first, cover
  // it: CPM settles an account, not a charge, so most payments name none.
  charges.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const byPatient = new Map<string, { charges: CpmCharge[]; paid: number }>()
  for (const c of charges) {
    const e = byPatient.get(c.patientRef) ?? { charges: [], paid: 0 }
    e.charges.push(c)
    byPatient.set(c.patientRef, e)
  }
  for (const p of payments) {
    const e = byPatient.get(p.patientRef)
    if (e) e.paid += p.amountCents
  }
  for (const e of byPatient.values()) {
    let left = e.paid
    for (const c of e.charges) {
      if (left >= c.totalCents) { c.status = 'paid'; left -= c.totalCents } else { left = 0 }
    }
  }

  const balances = new Map<string, number>()
  for (const c of charges) balances.set(c.patientRef, (balances.get(c.patientRef) ?? 0) + c.totalCents)
  for (const p of payments) balances.set(p.patientRef, (balances.get(p.patientRef) ?? 0) - p.amountCents)
  return { charges, payments, skipped, corrections, balances }
}

// --- bonos ---------------------------------------------------------------------------------------

export interface CpmBono {
  ref: string
  patientRef: string
  sharedWith: string[]
  name: string
  purchasedAt: string
  sessionsTotal: number
  sessionsUsed: number
  priceCents: number
  lastActivity: string
}

/**
 * Bonos with sessions left that were bought or used since `since`. Older ones
 * are mostly bonos whose remaining sessions CPM never wrote off; bringing them
 * would hand thousands of patients sessions nobody expects them to have.
 */
export function cpmBonos(t: Pick<CpmTables, 'MBONOS' | 'MBONOS_PACIENTES' | 'DBONOS' | 'DBONOS_TODOS' | 'DBONOS_HISTORICO' | 'MPRODUCTOS'>, since: Date, zone = CPM_ZONE) {
  const used = new Map<number, Set<string>>()
  const owners = new Map<number, Map<number, number>>()
  const last = new Map<number, Date>()
  const own = (bono: number, patient: number, weight: number) => {
    const m = owners.get(bono) ?? new Map<number, number>()
    m.set(patient, (m.get(patient) ?? 0) + weight)
    owners.set(bono, m)
  }
  for (const rows of [t.DBONOS, t.DBONOS_TODOS, t.DBONOS_HISTORICO]) {
    for (const x of rows) {
      own(x.BONO, x.PACIENTE, 1)
      if (!isDate(x.FECHA_VISITA)) continue
      const s = used.get(x.BONO) ?? new Set<string>()
      s.add(`${x.PARTE}|${+x.FECHA_VISITA}`)
      used.set(x.BONO, s)
      if (!last.has(x.BONO) || x.FECHA_VISITA > last.get(x.BONO)!) last.set(x.BONO, x.FECHA_VISITA)
    }
  }
  for (const x of t.MBONOS_PACIENTES) own(x.BONO, x.PACIENTE, 0)
  const prices = new Map(t.MPRODUCTOS.map((p) => [clean(p.DESCRIPCION).toLowerCase(), cents(p.PRECIO_VENTA)]))

  const bonos: CpmBono[] = []
  const skipped = { unlimited: 0, finished: 0, noOwner: 0, stale: 0 }
  for (const b of t.MBONOS) {
    const total = Number(b.npartes) || 0
    // 0 or 365 parts: the family and pensioner "bonos" that are a year's discount, not sessions.
    if (total < 1 || total >= 100) { skipped.unlimited++; continue }
    const n = Math.min(used.get(b.BONO)?.size ?? 0, total)
    if (n >= total) { skipped.finished++; continue }
    const who = [...(owners.get(b.BONO) ?? new Map<number, number>())].sort((x, y) => y[1] - x[1]).map(([p]) => p)
    if (!who.length) { skipped.noOwner++; continue }
    const bought = isDate(b.FECHA_COMPRA) ? b.FECHA_COMPRA : null
    const activity = last.get(b.BONO) ?? bought
    if (!activity || activity < since) { skipped.stale++; continue }
    const name = clean(b.TipoBono) || 'Bono'
    bonos.push({
      ref: `CPM-bono-${b.BONO}`,
      patientRef: `CPM-${who[0]}`,
      sharedWith: who.slice(1).map((p) => `CPM-${p}`),
      name,
      purchasedAt: cpmMidday(bought ?? activity, zone),
      sessionsTotal: total,
      sessionsUsed: n,
      priceCents: prices.get(name.toLowerCase()) ?? 0,
      lastActivity: cpmDay(activity),
    })
  }
  return { bonos, skipped }
}
