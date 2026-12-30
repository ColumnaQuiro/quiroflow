import { bonoDueNowCents, type BonoOwedPayment } from './bonoOwed'
import { installmentPlanOf } from './bonoInstallments'
import { classifyPaymentForFilter, practitionerForPayment, visitBehind } from './incomeAttribution'
import { isReceipt } from './paymentReceipts'
import { paidShareByInvoice } from './serviceIncome'
import { formatMoney } from './money'
import { growthChannelOf } from './growthDashboard'
import { LEAD_FUNNEL_STAGES, leadReach, type LeadFunnelStage } from './leadReach'
import { averageVisitValueCents } from './visitValue'
import { regionalLocale } from './uiLanguage'
import { shiftPeriodEnd } from './periodShift'
import type { SplitKey } from './reportBlocks'

// Every metric a report page can show, and how each is computed.
//
// Each one follows the standard report it comes from, rule for rule, so a
// block on a report page shows the same number as the report beside it:
//
//   visits, stages, PVA, conversion, retention  -- Statistics
//   show rate, shifts, hours                    -- Appointment Distribution
//   income, charged, outstanding, by service    -- Income & Payments
//   bono debt                                   -- Debtors
//   memberships                                 -- Memberships
//   WhatsApp, confirmations                     -- Scheduled Reminders
//   leads, spend, ROAS                          -- Growth
//
// including their quirks, which are commented where they are copied. The
// one deliberate difference: soft-deleted appointments are left out
// everywhere, as Statistics does. The other appointment reports count them.
//
// Pure functions over data loaded by composables/useReportData.ts, so they
// can be tested without a browser.

// ---- Data -----------------------------------------------------------------

export interface Appt {
  id: string
  patient_id: string
  /** starts_at, epoch ms */
  at: number
  status: string
  appointment_type_id: string | null
  practitioner_id: string | null
  clinic_id: string | null
  source: string
  confirmation_status: string | null
  stage: string | null
  /** created_at, epoch ms: when it was booked. Absent in older callers. */
  created?: number | null
}

export interface MoneyPayment {
  amount_cents: number
  method: string
  /** paid_at, epoch ms */
  at: number
  invoice_id: string | null
  patient_id: string | null
}
export interface MoneyInvoice {
  id: string
  total_cents: number
  status: string
  appointment_id: string | null
  patient_id: string | null
  /** created_at, epoch ms */
  at: number
}
export interface MoneyLine {
  invoice_id: string
  price_cents: number
  quantity: number
  service_id: string | null
  package_purchase_id: string | null
}
/** One period's money, loaded the way Income & Payments loads it. */
export interface Money {
  payments: MoneyPayment[]
  invoices: MoneyInvoice[]
  /** Receipt -> its visit, for the receipts the period's payments settle, whenever made. */
  appointmentIdByInvoice?: Map<string, string>
  /** The visits behind the period's invoices and behind the ones its payments settle. */
  appointmentById: Map<string, { practitioner_id: string | null; clinic_id: string | null; appointment_type_id: string | null }>
  /** The patients behind the period's payments only (Income's rule). */
  patientById: Map<string, { default_practitioner_id: string | null; clinic_id: string | null }>
  /** Every payment ever made against the period's invoices. */
  paidByInvoice: Map<string, number>
  /** Line items of the invoices the period's payments settle, once per invoice. */
  lines: MoneyLine[]
  purchaseById: Map<string, { package_id: string | null; package_name: string }>
}

export interface PatientRow {
  id: string
  default_practitioner_id: string | null
  clinic_id: string | null
  referral_source: string | null
  recall_status: string | null
}

export interface BonoData {
  purchases: { id: string; patient_id: string; package_name: string; sessions_total: number; sessions_used: number; price_cents: number; purchased_at: string; invoice_id: string | null; owed_cents: number | null; external_reference?: string | null; installments?: number | null; installment_cents?: number | null; installment_amounts?: number[] | null; is_closed?: boolean | null }[]
  invoicesById: Map<string, { status: string; total_cents: number }>
  schedulesByPurchase: Map<string, { status: string }>
  payments: BonoOwedPayment[]
}

export interface MembershipRow {
  id: string
  membership_name: string
  status: string
  /** paid or failed, from both manual payments and Stripe. */
  payments: { period_start: string; amount_cents: number; status: string }[]
}

export interface WhatsappRow {
  at: number
  status: string
  purpose: string | null
}

export interface LeadRow {
  at: number
  stage: string
  furthest_stage: string | null
  source: string | null
  estimated_value_cents: number | null
  /**
   * The funnel stages it reached (utils/leadReach.ts), from furthest_stage
   * and what actually happened to it. Absent, furthest_stage alone decides.
   */
  reached?: Record<LeadFunnelStage, boolean>
}
export interface SpendRow {
  channel: string
  amount_cents: number
  /** yyyy-mm-dd, the 1st of the month */
  period_month: string
}

export interface RecallRow {
  default_practitioner_id: string | null
  clinic_id: string | null
}

/** What a computation may read. Whatever the metric needs has been loaded. */
export interface ReportData {
  appts: Appt[]
  money: (from: Date, to: Date) => Money
  patients: PatientRow[]
  bonos: BonoData
  memberships: MembershipRow[]
  whatsapp: (from: Date, to: Date) => WhatsappRow[]
  leads: (from: Date, to: Date) => { leads: LeadRow[]; spend: SpendRow[]; defaultValueCents: number | null }
  recalls: RecallRow[]
  carePlans: RecallRow[]
  /**
   * Appointment id -> what that visit was worth in cents (utils/visitValue.ts),
   * for at least the visits starting in the period. Visits with no value are absent.
   */
  visitValues: (from: Date, to: Date) => Map<string, number>
  names: Names
}

export interface Names {
  member: Map<string, string>
  clinic: Map<string, string>
  type: Map<string, string>
  service: Map<string, string>
  package: Map<string, string>
  method: (key: string) => string
}

export type Need = 'appts' | 'money' | 'patients' | 'bonos' | 'memberships' | 'whatsapp' | 'leads' | 'recalls' | 'carePlans' | 'visitValues'

export interface Ctx {
  from: Date
  to: Date
  practitionerId?: string | null
  clinicId?: string | null
  method?: string | null
  /** A block's own filters (BlockFilterKey); a metric reads only those it lists in `filters`. */
  typeIds?: string[] | null
  stages?: string[] | null
  referralSource?: string | null
  bookedVia?: BookedVia | null
  /** A block's own parameters (MetricParam); a metric reads only those it lists in `params`. */
  visitNumber?: number | null
  withinDays?: number | null
  now: Date
  t: (en: string, es: string) => string
}

/** Who booked: reception, or the patient themselves (booking page, app, API). */
export type BookedVia = 'staff' | 'patient'
/** The filters a block can narrow a metric by, beyond practitioner, clinic and payment method. */
export type BlockFilterKey = 'appointment_type' | 'stage' | 'referral_source' | 'booked_via'
/** The numbers a metric is asked for: "conversion to visit N", "within N days". */
export type MetricParam = 'visitNumber' | 'withinDays'

// ---- Metric definitions ---------------------------------------------------

export type Unit = 'count' | 'eur' | 'pct' | 'decimal' | 'times'
export type Area = 'visits' | 'patients' | 'money' | 'packages' | 'messages' | 'growth'

interface Rec {
  at?: number
  dims: Partial<Record<SplitKey, string>>
  /** numerator (or the amount) */
  v: number
  /** denominator, for a rate */
  d?: number
  /** counted once per group, for "patients" */
  p?: string
}

export interface MetricDef {
  key: string
  area: Area
  label: [string, string]
  description: [string, string]
  unit: Unit
  splits: SplitKey[]
  needs: Need[]
  /** A count as of now, not over a period: the period and comparison do not apply. */
  snapshot?: boolean
  /** About the whole clinic; cannot be narrowed to one practitioner. */
  clinicWide?: boolean
  /** The permission its data needs, beyond Reports (RLS returns nothing without it). */
  permission?: 'billing' | 'inbox' | 'growth'
  /**
   * The block filters it honours. For a visit metric they narrow the visits
   * counted; for a metric that follows new patients (conversion, drop-outs)
   * they narrow the first visit each one starts from -- "first visits with
   * the offer" -- and every later visit counts whatever its type.
   */
  filters?: BlockFilterKey[]
  /** The numbers it is asked for, with their defaults. */
  params?: { key: MetricParam; default: number | null; min: number; max: number }[]
  /** Periods beyond the block's own whose data it reads: income in the N days after a first visit. */
  extraRanges?: (ctx: Ctx) => { from: Date; to: Date }[]
  /** Records, summed per group (or a rate of sums, a mean, or distinct patients). */
  records?: (data: ReportData, ctx: Ctx, split: SplitKey) => Rec[]
  reduce?: 'sum' | 'rate' | 'distinct' | 'mean'
  /** For figures that are not a sum of parts: computed again for each group. */
  value?: (data: ReportData, ctx: Ctx) => number | null
  /** For a funnel. */
  steps?: (data: ReportData, ctx: Ctx) => { label: string; value: number }[]
}

const TIME: SplitKey[] = ['month', 'week', 'day']
const VISIT_DIMS: SplitKey[] = ['weekday', 'hour', 'shift', 'practitioner', 'clinic', 'appointment_type', 'stage']

// Appointment Distribution's shifts, by local hour.
export function shiftOf(hour: number) {
  return hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : 'evening'
}

function inRange(at: number, ctx: Ctx) {
  return at >= ctx.from.getTime() && at <= ctx.to.getTime()
}

/** Statistics' rule: the practitioner and clinic filters apply to the whole history first. */
function filteredAppts(data: ReportData, ctx: Ctx) {
  if (!ctx.practitionerId && !ctx.clinicId) return data.appts
  return data.appts.filter((a) => (!ctx.practitionerId || a.practitioner_id === ctx.practitionerId) && (!ctx.clinicId || a.clinic_id === ctx.clinicId))
}

function apptDims(a: Appt): Rec['dims'] {
  return {
    practitioner: a.practitioner_id ?? '',
    clinic: a.clinic_id ?? '',
    appointment_type: a.appointment_type_id ?? '',
    stage: a.stage ?? '',
    status: a.status,
    booked_via: a.source,
  }
}
const apptRec = (a: Appt, v = 1, d?: number): Rec => ({ at: a.at, dims: apptDims(a), v, d })

// ---- Block filters and new-patient cohorts -----------------------------------

const DAY = 86_400_000
const isFirstVisit = (a: Appt) => a.stage === 'first_visit' || a.stage === 'first_visit_offer'
const FIRST_VISIT_FILTERS: BlockFilterKey[] = ['appointment_type', 'stage', 'referral_source', 'booked_via']
const VISIT_FILTERS = FIRST_VISIT_FILTERS

// One lookup per load of the patients, not one per block per redraw.
const referralCache = new WeakMap<PatientRow[], Map<string, string>>()
function referralOf(data: ReportData) {
  let m = referralCache.get(data.patients)
  if (!m) referralCache.set(data.patients, (m = new Map(data.patients.map((p) => [p.id, p.referral_source ?? '']))))
  return m
}

/** Whether a visit passes the block's own filters (type, stage, who booked it, the patient's origin). */
function visitPasses(data: ReportData, ctx: Ctx, a: Appt) {
  if (ctx.typeIds?.length && !(a.appointment_type_id && ctx.typeIds.includes(a.appointment_type_id))) return false
  if (ctx.stages?.length && !ctx.stages.includes(a.stage ?? '')) return false
  if (ctx.bookedVia && (a.source === 'staff') !== (ctx.bookedVia === 'staff')) return false
  if (ctx.referralSource && referralOf(data).get(a.patient_id) !== ctx.referralSource) return false
  return true
}

/** The visits a visit metric counts: the page's practitioner and clinic, then the block's own filters. */
function countedAppts(data: ReportData, ctx: Ctx) {
  const all = filteredAppts(data, ctx)
  if (!ctx.typeIds?.length && !ctx.stages?.length && !ctx.bookedVia && !ctx.referralSource) return all
  return all.filter((a) => visitPasses(data, ctx, a))
}

/** patient -> their completed visits, oldest first. */
function completedByPatient(data: ReportData, ctx: Ctx) {
  const index = new Map<string, Appt[]>()
  for (const a of filteredAppts(data, ctx)) {
    if (a.status !== 'completed') continue
    const list = index.get(a.patient_id)
    if (list) list.push(a)
    else index.set(a.patient_id, [a])
  }
  for (const list of index.values()) list.sort((x, y) => x.at - y.at)
  return index
}

/**
 * The new patients of the period, as New patients counts them: each one's
 * first completed first visit (with or without the offer) inside the period,
 * with every completed visit they have had since, that one included. The
 * block's filters choose which first visits start a patient off.
 */
function newPatientCohort(data: ReportData, ctx: Ctx) {
  const out: { first: Appt; visits: Appt[] }[] = []
  for (const visits of completedByPatient(data, ctx).values()) {
    const i = visits.findIndex((a) => isFirstVisit(a) && inRange(a.at, ctx))
    if (i === -1 || !visitPasses(data, ctx, visits[i]!)) continue
    out.push({ first: visits[i]!, visits: visits.slice(i) })
  }
  return out
}

function cohortRec(data: ReportData, first: Appt, v: number, d?: number): Rec {
  return { at: first.at, dims: { ...apptDims(first), referral_source: referralOf(data).get(first.patient_id) ?? '' }, v, d, p: first.patient_id }
}

const COHORT_SPLITS: SplitKey[] = ['none', 'month', 'week', 'practitioner', 'clinic', 'appointment_type', 'stage', 'referral_source', 'booked_via']

/**
 * A metric's name with its numbers in it -- "Conversion to visit 3" --
 * for titles and table headers. Most metrics have none and keep their label.
 */
export function metricLabel(def: MetricDef, params: { visitNumber?: number | null; withinDays?: number | null } | undefined, t: Ctx['t']) {
  if (def.key === 'conversion_to_visit') {
    const n = params?.visitNumber ?? 3
    const days = params?.withinDays
    const base = t(`Conversion to visit ${n}`, `Conversión a la visita ${n}`)
    return days ? `${base} ${t(`within ${days} days`, `en ${days} días`)}` : base
  }
  if (def.key === 'income_per_new_patient') {
    const days = params?.withinDays ?? 90
    return t(`Income per new patient (first ${days} days)`, `Ingreso por paciente nuevo (primeros ${days} días)`)
  }
  return t(...def.label)
}

/** patient -> stage -> their completed visits at that stage, oldest first. */
function byPatientStage(completed: Appt[]) {
  const index = new Map<string, Map<string, Appt[]>>()
  for (const a of [...completed].sort((x, y) => x.at - y.at)) {
    if (!a.stage) continue
    let byStage = index.get(a.patient_id)
    if (!byStage) index.set(a.patient_id, (byStage = new Map()))
    const list = byStage.get(a.stage)
    if (list) list.push(a)
    else byStage.set(a.stage, [a])
  }
  return index
}

/** Statistics' stepConversion: of patients whose first `fromStage` is in the period, how many later had a `toStage`. */
function stepConversion(data: ReportData, ctx: Ctx, fromStage: string, toStage: string) {
  const completed = filteredAppts(data, ctx).filter((a) => a.status === 'completed')
  let reached = 0
  let converted = 0
  for (const byStage of byPatientStage(completed).values()) {
    const start = byStage.get(fromStage)?.[0]
    if (!start || !inRange(start.at, ctx)) continue
    reached++
    if (byStage.get(toStage)?.some((a) => a.at > start.at)) converted++
  }
  return reached === 0 ? null : Math.round((converted / reached) * 100)
}

function pvaParts(data: ReportData, ctx: Ctx) {
  let visits = 0
  const newPatients = new Set<string>()
  for (const a of filteredAppts(data, ctx)) {
    if (a.status !== 'completed' || !inRange(a.at, ctx)) continue
    visits++
    if (a.stage === 'first_visit' || a.stage === 'first_visit_offer') newPatients.add(a.patient_id)
  }
  return { visits, newPatients: newPatients.size }
}

// Income's classify(): the visit behind the receipt a payment settles,
// whenever that was made, and failing that the patient's own practitioner.
function moneyClassify(m: Money, ctx: Ctx, appointmentId: string | null, patientId: string | null) {
  return classifyPaymentForFilter({
    practitionerId: ctx.practitionerId || undefined,
    clinicId: ctx.clinicId || undefined,
    appointment: visitBehind(appointmentId, appointmentId ? m.appointmentById.get(appointmentId) : null, patientId ? m.patientById.get(patientId) : null),
    patient: patientId ? (m.patientById.get(patientId) ?? null) : null,
  })
}
function invoiceAppointment(m: Money) {
  const byId = new Map<string, string | null>([...(m.appointmentIdByInvoice ?? []), ...m.invoices.map((i) => [i.id, i.appointment_id] as const)])
  return (invoiceId: string | null) => (invoiceId ? (byId.get(invoiceId) ?? null) : null)
}
function moneyDims(m: Money, appointmentId: string | null, patientId: string | null, method?: string): Rec['dims'] {
  const patient = patientId ? (m.patientById.get(patientId) ?? null) : null
  const appointment = visitBehind(appointmentId, appointmentId ? m.appointmentById.get(appointmentId) : null, patient)
  return {
    practitioner: practitionerForPayment({ appointment, patient }) ?? '',
    clinic: (appointment ? appointment.clinic_id : patient?.clinic_id) ?? '',
    ...(method ? { method } : {}),
  }
}

function filteredPayments(data: ReportData, ctx: Ctx) {
  const m = data.money(ctx.from, ctx.to)
  const apptOf = invoiceAppointment(m)
  return {
    m,
    apptOf,
    payments: m.payments.filter((p) => moneyClassify(m, ctx, apptOf(p.invoice_id), p.patient_id) === 'matches' && (!ctx.method || p.method === ctx.method)),
  }
}

/** Income's lineLabel: the service, else the bono's template, else the visit type behind the invoice. */
function lineService(data: ReportData, m: Money, li: MoneyLine) {
  if (li.service_id) return `service:${li.service_id}`
  if (li.package_purchase_id) {
    const purchase = m.purchaseById.get(li.package_purchase_id)
    if (purchase) return purchase.package_id && data.names.package.has(purchase.package_id) ? `package:${purchase.package_id}` : `name:${purchase.package_name}`
  }
  const appointmentId = m.appointmentIdByInvoice?.get(li.invoice_id) ?? m.invoices.find((i) => i.id === li.invoice_id)?.appointment_id
  const typeId = appointmentId ? m.appointmentById.get(appointmentId)?.appointment_type_id : null
  if (typeId && data.names.type.has(typeId)) return `type:${typeId}`
  return ''
}

function monthOfDate(yyyyMmDd: string) {
  return yyyyMmDd.slice(0, 7)
}
function monthKeyOf(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const leadReached = (l: LeadRow) => l.reached ?? leadReach(l.furthest_stage)
/** Growth's channelOf: the text before '·', or Direct. */
export function leadChannel(source: string | null) {
  return growthChannelOf(source)
}

function spendIn(rows: SpendRow[], ctx: Ctx) {
  const first = monthKeyOf(ctx.from)
  const last = monthKeyOf(ctx.to)
  return rows.filter((s) => monthOfDate(s.period_month) >= first && monthOfDate(s.period_month) <= last)
}

export const METRICS: MetricDef[] = [
  // --- Visits ----------------------------------------------------------------
  {
    key: 'visits_booked',
    area: 'visits',
    label: ['Visits booked', 'Citas reservadas'],
    description: ['Every appointment in the period, whatever became of it', 'Todas las citas del periodo, pase lo que pase con ellas'],
    unit: 'count',
    splits: ['none', ...TIME, ...VISIT_DIMS, 'status', 'booked_via'],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'visits_completed',
    area: 'visits',
    label: ['Completed visits', 'Visitas completadas'],
    description: ['Appointments marked completed', 'Citas marcadas como completadas'],
    unit: 'count',
    splits: ['none', ...TIME, ...VISIT_DIMS],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.status === 'completed' && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'first_visits',
    area: 'visits',
    label: ['First visits', 'Primeras visitas'],
    description: ['Completed visits of a "first visit" type (Appointment Types › stage)', 'Visitas completadas de un tipo de "primera visita" (Tipos de cita › etapa)'],
    unit: 'count',
    splits: ['none', ...TIME, 'weekday', 'shift', 'practitioner', 'clinic', 'appointment_type'],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.status === 'completed' && a.stage === 'first_visit' && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'first_visit_offers',
    area: 'visits',
    label: ['First visits with the offer', 'Primeras visitas con oferta'],
    description: ['Completed visits of a "first visit (offer)" type (Appointment Types › stage)', 'Visitas completadas de un tipo de "primera visita con oferta" (Tipos de cita › etapa)'],
    unit: 'count',
    splits: ['none', ...TIME, 'weekday', 'shift', 'practitioner', 'clinic', 'appointment_type', 'booked_via'],
    needs: ['appts'],
    filters: ['appointment_type', 'referral_source', 'booked_via'],
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.status === 'completed' && a.stage === 'first_visit_offer' && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'first_visits_all',
    area: 'visits',
    label: ['First visits (with and without the offer)', 'Primeras visitas (con y sin oferta)'],
    description: ['Every completed first visit. Split by stage to set the offer ones beside the rest', 'Todas las primeras visitas completadas. Divide por etapa para ver las de oferta junto al resto'],
    unit: 'count',
    splits: ['none', ...TIME, 'weekday', 'shift', 'practitioner', 'clinic', 'appointment_type', 'stage', 'booked_via'],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.status === 'completed' && isFirstVisit(a) && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'rebooking_rate',
    area: 'visits',
    label: ['Rebooking rate', 'Tasa de re-reserva'],
    description: [
      'Of completed visits, how many left with the next one booked: another appointment created by the end of that day. Visits before QuiroFlow (imported) cannot tell',
      'De las visitas completadas, cuántas salieron con la siguiente reservada: otra cita creada antes de acabar ese día. Las visitas anteriores a QuiroFlow (importadas) no lo pueden saber',
    ],
    unit: 'pct',
    splits: ['none', ...TIME, 'weekday', 'shift', 'practitioner', 'clinic', 'appointment_type', 'stage'],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    reduce: 'rate',
    records: (data, ctx) => {
      const byPatient = new Map<string, Appt[]>()
      for (const a of filteredAppts(data, ctx)) {
        const list = byPatient.get(a.patient_id)
        if (list) list.push(a)
        else byPatient.set(a.patient_id, [a])
      }
      return countedAppts(data, ctx)
        .filter((a) => a.status === 'completed' && inRange(a.at, ctx))
        .map((a) => {
          const end = new Date(a.at)
          end.setHours(23, 59, 59, 999)
          const rebooked = (byPatient.get(a.patient_id) ?? []).some((n) => n.at > a.at && n.created != null && n.created <= end.getTime())
          return apptRec(a, rebooked ? 1 : 0, 1)
        })
    },
  },
  {
    key: 'show_rate',
    area: 'visits',
    label: ['Show rate', 'Tasa de asistencia'],
    description: ['Completed ÷ (completed + no-show). Cancelled and still-booked visits are left out', 'Completadas ÷ (completadas + no presentadas). Las canceladas y las aún reservadas no cuentan'],
    unit: 'pct',
    splits: ['none', ...TIME, ...VISIT_DIMS],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    reduce: 'rate',
    records: (data, ctx) =>
      countedAppts(data, ctx)
        .filter((a) => (a.status === 'completed' || a.status === 'no_show') && inRange(a.at, ctx))
        .map((a) => apptRec(a, a.status === 'completed' ? 1 : 0, 1)),
  },
  {
    key: 'no_show_rate',
    area: 'visits',
    label: ['No-show rate', 'Tasa de no presentados'],
    description: ['No-shows ÷ (completed + no-show)', 'No presentados ÷ (completadas + no presentadas)'],
    unit: 'pct',
    splits: ['none', ...TIME, ...VISIT_DIMS],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    reduce: 'rate',
    records: (data, ctx) =>
      countedAppts(data, ctx)
        .filter((a) => (a.status === 'completed' || a.status === 'no_show') && inRange(a.at, ctx))
        .map((a) => apptRec(a, a.status === 'no_show' ? 1 : 0, 1)),
  },
  {
    key: 'no_shows',
    area: 'visits',
    label: ['No-shows', 'No presentados'],
    description: ['Appointments marked no-show', 'Citas marcadas como no presentado'],
    unit: 'count',
    splits: ['none', ...TIME, ...VISIT_DIMS],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.status === 'no_show' && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'cancellations',
    area: 'visits',
    label: ['Cancellations', 'Cancelaciones'],
    description: ['Cancelled appointments in the period. When they were cancelled is not recorded, so notice is not available', 'Citas canceladas del periodo. No se guarda cuándo se cancelaron, así que la antelación no está disponible'],
    unit: 'count',
    splits: ['none', ...TIME, ...VISIT_DIMS],
    needs: ['appts'],
    filters: VISIT_FILTERS,
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.status === 'cancelled' && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },
  {
    key: 'visits_daily_average',
    area: 'visits',
    label: ['Daily average', 'Media diaria'],
    description: ['Visits booked ÷ days in the period', 'Citas reservadas ÷ días del periodo'],
    unit: 'decimal',
    splits: ['none', 'month', 'practitioner', 'clinic'],
    needs: ['appts'],
    value: (data, ctx) => {
      const days = Math.max(1, Math.round((ctx.to.getTime() - ctx.from.getTime()) / 86_400_000))
      return filteredAppts(data, ctx).filter((a) => inRange(a.at, ctx)).length / days
    },
  },
  {
    key: 'online_bookings',
    area: 'visits',
    label: ['Online bookings', 'Reservas online'],
    description: ['Booked by the patient: the booking page, the app, or the API', 'Reservadas por el paciente: la página de reservas, la app o la API'],
    unit: 'count',
    splits: ['none', ...TIME, 'booked_via', 'practitioner', 'clinic', 'appointment_type'],
    needs: ['appts'],
    filters: VISIT_FILTERS.filter((f) => f !== 'booked_via'),
    records: (data, ctx) => countedAppts(data, ctx).filter((a) => a.source !== 'staff' && inRange(a.at, ctx)).map((a) => apptRec(a)),
  },

  // --- Patients --------------------------------------------------------------
  {
    key: 'new_patients',
    area: 'patients',
    label: ['New patients', 'Pacientes nuevos'],
    description: ['Patients with a completed first visit in the period, each counted once', 'Pacientes con una primera visita completada en el periodo, cada uno una vez'],
    unit: 'count',
    splits: ['none', ...TIME, 'practitioner', 'clinic', 'appointment_type', 'referral_source'],
    needs: ['appts', 'patients'],
    reduce: 'distinct',
    records: (data, ctx) => {
      const referral = new Map(data.patients.map((p) => [p.id, p.referral_source ?? '']))
      return filteredAppts(data, ctx)
        .filter((a) => a.status === 'completed' && (a.stage === 'first_visit' || a.stage === 'first_visit_offer') && inRange(a.at, ctx))
        .map((a) => ({ ...apptRec(a), dims: { ...apptDims(a), referral_source: referral.get(a.patient_id) ?? '' }, p: a.patient_id }))
    },
  },
  {
    key: 'patients_seen',
    area: 'patients',
    label: ['Patients seen', 'Pacientes atendidos'],
    description: ['Patients with at least one completed visit in the period, each counted once', 'Pacientes con al menos una visita completada en el periodo, cada uno una vez'],
    unit: 'count',
    splits: ['none', ...TIME, 'practitioner', 'clinic', 'appointment_type', 'stage', 'referral_source'],
    needs: ['appts', 'patients'],
    filters: VISIT_FILTERS,
    reduce: 'distinct',
    records: (data, ctx) =>
      countedAppts(data, ctx)
        .filter((a) => a.status === 'completed' && inRange(a.at, ctx))
        .map((a) => ({ ...apptRec(a), dims: { ...apptDims(a), referral_source: referralOf(data).get(a.patient_id) ?? '' }, p: a.patient_id })),
  },
  {
    key: 'reactivated_patients',
    area: 'patients',
    label: ['Patients back after 90+ days', 'Pacientes reactivados (90+ días)'],
    description: ['Patients whose first visit in the period came 90 days or more after the one before it', 'Pacientes cuya primera visita del periodo llegó 90 días o más después de la anterior'],
    unit: 'count',
    splits: ['none', ...TIME, 'practitioner', 'clinic', 'appointment_type', 'referral_source'],
    needs: ['appts', 'patients'],
    filters: VISIT_FILTERS,
    reduce: 'distinct',
    records: (data, ctx) => {
      const out: Rec[] = []
      for (const visits of completedByPatient(data, ctx).values()) {
        const i = visits.findIndex((a) => inRange(a.at, ctx))
        if (i < 1) continue
        const back = visits[i]!
        if (back.at - visits[i - 1]!.at < 90 * DAY || !visitPasses(data, ctx, back)) continue
        out.push(cohortRec(data, back, 1))
      }
      return out
    },
  },
  {
    key: 'active_patients',
    area: 'patients',
    label: ['Active patients', 'Pacientes activos'],
    description: ['Patients with a completed visit in the last 90 days', 'Pacientes con una visita completada en los últimos 90 días'],
    unit: 'count',
    splits: ['none', 'practitioner', 'clinic'],
    needs: ['appts'],
    snapshot: true,
    reduce: 'distinct',
    records: (data, ctx) => {
      const since = ctx.now.getTime() - 90 * 86_400_000
      return filteredAppts(data, ctx)
        .filter((a) => a.status === 'completed' && a.at >= since)
        .map((a) => ({ ...apptRec(a), p: a.patient_id }))
    },
  },
  {
    key: 'total_patients',
    area: 'patients',
    label: ['Total patients', 'Pacientes totales'],
    description: ['Patient records (by their own practitioner and clinic)', 'Fichas de paciente (por su profesional y clínica)'],
    unit: 'count',
    splits: ['none', 'practitioner', 'clinic', 'referral_source', 'status'],
    needs: ['patients'],
    snapshot: true,
    records: (data, ctx) =>
      data.patients
        .filter((p) => (!ctx.practitionerId || p.default_practitioner_id === ctx.practitionerId) && (!ctx.clinicId || p.clinic_id === ctx.clinicId))
        .map((p) => ({ dims: { practitioner: p.default_practitioner_id ?? '', clinic: p.clinic_id ?? '', referral_source: p.referral_source ?? '', status: p.recall_status ?? '' }, v: 1 })),
  },
  {
    key: 'pva',
    area: 'patients',
    label: ['PVA (visits per new patient)', 'PVA (visitas por paciente nuevo)'],
    description: ['Completed visits ÷ new patients, as Statistics measures it', 'Visitas completadas ÷ pacientes nuevos, como en Estadísticas'],
    unit: 'decimal',
    splits: ['none', 'month', 'week', 'practitioner', 'clinic'],
    needs: ['appts'],
    value: (data, ctx) => {
      const { visits, newPatients } = pvaParts(data, ctx)
      return newPatients === 0 ? null : visits / newPatients
    },
  },
  {
    key: 'conversion_third_visit',
    area: 'patients',
    label: ['Conversion report → adjustment', 'Conversión informe → ajuste'],
    description: [
      'Of patients given their report in the period, how many came back for an adjustment. What Statistics calls "Conversion to 3rd visit"',
      'De los pacientes con informe en el periodo, cuántos volvieron a un ajuste. Lo que Estadísticas llama "Conversión a 3ª visita"',
    ],
    unit: 'pct',
    splits: ['none', 'month', 'practitioner', 'clinic'],
    needs: ['appts'],
    value: (data, ctx) => stepConversion(data, ctx, 'report', 'adjustment'),
  },
  {
    key: 'conversion_to_visit',
    area: 'patients',
    label: ['Conversion to visit N', 'Conversión a la visita N'],
    description: [
      'Of the new patients of the period, how many reached their Nth completed visit, the first visit being the 1st. Filter or split by the type of first visit to compare the offer with the rest. Recent patients have had less time: set "within N days" to compare like with like',
      'De los pacientes nuevos del periodo, cuántos llegaron a su N.ª visita completada, contando la primera visita como la 1.ª. Filtra o divide por el tipo de primera visita para comparar la oferta con el resto. Los pacientes recientes han tenido menos tiempo: usa "en N días" para comparar en igualdad',
    ],
    unit: 'pct',
    splits: COHORT_SPLITS,
    needs: ['appts', 'patients'],
    filters: FIRST_VISIT_FILTERS,
    params: [
      { key: 'visitNumber', default: 3, min: 2, max: 20 },
      { key: 'withinDays', default: null, min: 7, max: 365 },
    ],
    reduce: 'rate',
    records: (data, ctx) => {
      const n = Math.max(2, Math.round(ctx.visitNumber ?? 3))
      const until = (first: Appt) => (ctx.withinDays ? first.at + ctx.withinDays * DAY : Infinity)
      return newPatientCohort(data, ctx).map(({ first, visits }) => {
        const nth = visits[n - 1]
        return cohortRec(data, first, nth && nth.at <= until(first) ? 1 : 0, 1)
      })
    },
  },
  {
    key: 'first_visit_dropouts',
    area: 'patients',
    label: ['Lost after the first visit', 'Perdidos tras la primera visita'],
    description: [
      'New patients of the period with no visit after their first one and nothing booked',
      'Pacientes nuevos del periodo sin ninguna visita después de la primera y sin nada reservado',
    ],
    unit: 'count',
    splits: COHORT_SPLITS,
    needs: ['appts', 'patients'],
    filters: FIRST_VISIT_FILTERS,
    reduce: 'distinct',
    records: (data, ctx) => {
      const ahead = new Set(filteredAppts(data, ctx).filter((a) => a.status === 'booked' && a.at > ctx.now.getTime()).map((a) => a.patient_id))
      return newPatientCohort(data, ctx)
        .filter(({ first, visits }) => visits.length === 1 && !ahead.has(first.patient_id))
        .map(({ first }) => cohortRec(data, first, 1))
    },
  },
  {
    key: 'retention_post_revision',
    area: 'patients',
    label: ['Retention post-revision', 'Retención tras revisión'],
    description: ['Of patients with their first revision in the period, how many went on to maintenance', 'De los pacientes con su primera revisión en el periodo, cuántos pasaron a mantenimiento'],
    unit: 'pct',
    splits: ['none', 'month', 'practitioner', 'clinic'],
    needs: ['appts'],
    value: (data, ctx) => stepConversion(data, ctx, 'revision', 'maintenance'),
  },
  {
    key: 'overall_retention',
    area: 'patients',
    label: ['Overall retention', 'Retención general'],
    description: ['Of patients seen in the period, the share also seen before it', 'De los pacientes atendidos en el periodo, los que ya venían antes'],
    unit: 'pct',
    splits: ['none', 'month', 'practitioner', 'clinic'],
    needs: ['appts'],
    value: (data, ctx) => {
      const before = new Set<string>()
      const seen = new Set<string>()
      for (const a of filteredAppts(data, ctx)) {
        if (a.status !== 'completed') continue
        if (a.at < ctx.from.getTime()) before.add(a.patient_id)
        else if (a.at <= ctx.to.getTime()) seen.add(a.patient_id)
      }
      if (seen.size === 0) return null
      return Math.round(([...seen].filter((id) => before.has(id)).length / seen.size) * 100)
    },
  },
  {
    key: 'patient_funnel',
    area: 'patients',
    label: ['Care funnel after a first visit', 'Embudo tras la primera visita'],
    description: ['New patients in the period, and how many went on to each later stage', 'Pacientes nuevos del periodo, y cuántos llegaron a cada etapa siguiente'],
    unit: 'count',
    splits: ['none'],
    needs: ['appts'],
    steps: (data, ctx) => {
      const completed = filteredAppts(data, ctx).filter((a) => a.status === 'completed')
      const index = byPatientStage(completed)
      const cohort: { patient: string; at: number }[] = []
      const seen = new Set<string>()
      for (const a of [...completed].sort((x, y) => x.at - y.at)) {
        if ((a.stage === 'first_visit' || a.stage === 'first_visit_offer') && inRange(a.at, ctx) && !seen.has(a.patient_id)) {
          seen.add(a.patient_id)
          cohort.push({ patient: a.patient_id, at: a.at })
        }
      }
      const later = (stage: string) => cohort.filter((c) => index.get(c.patient)?.get(stage)?.some((a) => a.at > c.at)).length
      return [
        { label: ctx.t('First visit', 'Primera visita'), value: cohort.length },
        { label: ctx.t('Report', 'Informe'), value: later('report') },
        { label: ctx.t('Adjustment', 'Ajuste'), value: later('adjustment') },
        { label: ctx.t('Revision', 'Revisión'), value: later('revision') },
        { label: ctx.t('Maintenance', 'Mantenimiento'), value: later('maintenance') },
      ]
    },
  },
  {
    key: 'recalls_due',
    area: 'patients',
    label: ['Recalls due', 'Seguimientos pendientes'],
    description: ['Patients due a recall with nothing booked (as on Recalls)', 'Pacientes pendientes de seguimiento sin cita (como en Seguimientos)'],
    unit: 'count',
    splits: ['none', 'practitioner', 'clinic'],
    needs: ['recalls'],
    snapshot: true,
    records: (data, ctx) =>
      data.recalls
        .filter((r) => (!ctx.practitionerId || r.default_practitioner_id === ctx.practitionerId) && (!ctx.clinicId || r.clinic_id === ctx.clinicId))
        .map((r) => ({ dims: { practitioner: r.default_practitioner_id ?? '', clinic: r.clinic_id ?? '' }, v: 1 })),
  },
  {
    key: 'care_plans_behind',
    area: 'patients',
    label: ['Care plans behind schedule', 'Planes de cuidado con retraso'],
    description: ['Care plans past their next due visit with nothing booked', 'Planes de cuidado con la siguiente visita vencida y sin cita'],
    unit: 'count',
    splits: ['none', 'practitioner', 'clinic'],
    needs: ['carePlans'],
    snapshot: true,
    records: (data, ctx) =>
      data.carePlans
        .filter((r) => (!ctx.practitionerId || r.default_practitioner_id === ctx.practitionerId) && (!ctx.clinicId || r.clinic_id === ctx.clinicId))
        .map((r) => ({ dims: { practitioner: r.default_practitioner_id ?? '', clinic: r.clinic_id ?? '' }, v: 1 })),
  },

  // --- Money -----------------------------------------------------------------
  {
    key: 'income_paid',
    area: 'money',
    label: ['Income paid', 'Ingresos cobrados'],
    description: ['Money received. Refunds are netted; credit and write-offs are not money and are left out', 'Dinero cobrado. Los reembolsos se descuentan; el crédito y las bajas no son dinero y no cuentan'],
    unit: 'eur',
    splits: ['none', ...TIME, 'weekday', 'practitioner', 'clinic', 'method', 'service'],
    needs: ['money'],
    records: (data, ctx, split) => {
      const { m, apptOf, payments } = filteredPayments(data, ctx)
      if (split === 'service') {
        // Income's "By service": the lines of every invoice the period's
        // payments settle, each for the part of it they paid -- credit
        // included, since a session paid from a bono is still a session.
        const share = paidShareByInvoice(payments, m.lines)
        return m.lines.filter((li) => share.has(li.invoice_id)).map((li) => ({ dims: { service: lineService(data, m, li) }, v: li.price_cents * li.quantity * share.get(li.invoice_id)! }))
      }
      return payments.filter((p) => isReceipt(p.method)).map((p) => ({ at: p.at, dims: moneyDims(m, apptOf(p.invoice_id), p.patient_id, p.method), v: p.amount_cents }))
    },
  },
  {
    key: 'payments_count',
    area: 'money',
    label: ['Payments received', 'Cobros recibidos'],
    description: ['How many payments came in (credit and write-offs left out)', 'Cuántos cobros entraron (sin crédito ni bajas)'],
    unit: 'count',
    splits: ['none', ...TIME, 'weekday', 'practitioner', 'clinic', 'method'],
    needs: ['money'],
    records: (data, ctx) => {
      const { m, apptOf, payments } = filteredPayments(data, ctx)
      return payments.filter((p) => isReceipt(p.method)).map((p) => ({ at: p.at, dims: moneyDims(m, apptOf(p.invoice_id), p.patient_id, p.method), v: 1 }))
    },
  },
  {
    key: 'total_charged',
    area: 'money',
    label: ['Total charged', 'Total facturado'],
    description: ['Invoiced in the period, paid or not (void invoices left out)', 'Facturado en el periodo, cobrado o no (sin las anuladas)'],
    unit: 'eur',
    splits: ['none', ...TIME, 'practitioner', 'clinic'],
    needs: ['money'],
    records: (data, ctx) => {
      const m = data.money(ctx.from, ctx.to)
      return m.invoices.filter((i) => moneyClassify(m, ctx, i.appointment_id, i.patient_id) === 'matches').map((i) => ({ at: i.at, dims: moneyDims(m, i.appointment_id, i.patient_id), v: i.total_cents }))
    },
  },
  {
    key: 'outstanding',
    area: 'money',
    label: ['Outstanding', 'Pendiente de cobro'],
    description: ['Of what was invoiced in the period, what has not been paid yet', 'De lo facturado en el periodo, lo que aún no se ha cobrado'],
    unit: 'eur',
    splits: ['none', ...TIME, 'practitioner', 'clinic'],
    needs: ['money'],
    records: (data, ctx) => {
      const m = data.money(ctx.from, ctx.to)
      return m.invoices
        .filter((i) => i.status !== 'paid' && moneyClassify(m, ctx, i.appointment_id, i.patient_id) === 'matches')
        .map((i) => ({ at: i.at, dims: moneyDims(m, i.appointment_id, i.patient_id), v: Math.max(0, i.total_cents - (m.paidByInvoice.get(i.id) ?? 0)) }))
    },
  },
  {
    key: 'income_per_visit',
    area: 'money',
    label: ['Average income per visit', 'Ingreso medio por visita'],
    description: [
      'What each completed visit was worth: the bono session it used, or else its invoice. Visits with neither (membership, not charged) are left out',
      'Lo que valió cada visita completada: la sesión de bono que usó o, si no, su factura. Sin contar las que no tienen ninguna (cuota, sin cobrar)',
    ],
    unit: 'eur',
    splits: ['none', 'month', 'practitioner', 'clinic'],
    needs: ['appts', 'visitValues'],
    // Not takings ÷ visits, which it was until Nov 2026: a bono is paid when
    // it is bought, so a month using bonos bought earlier read far below the
    // cheapest session. See utils/visitValue.ts.
    value: (data, ctx) => {
      const visits = filteredAppts(data, ctx).filter((a) => a.status === 'completed' && inRange(a.at, ctx))
      return averageVisitValueCents(
        visits.map((a) => a.id),
        data.visitValues(ctx.from, ctx.to),
      )
    },
  },
  {
    key: 'income_per_new_patient',
    area: 'money',
    label: ['Income per new patient', 'Ingreso por paciente nuevo'],
    description: [
      'Average paid by each new patient of the period in the days from their first visit (refunds netted, credit left out)',
      'Media cobrada a cada paciente nuevo del periodo en los días desde su primera visita (reembolsos descontados, sin crédito)',
    ],
    unit: 'eur',
    splits: COHORT_SPLITS,
    needs: ['appts', 'patients', 'money'],
    filters: FIRST_VISIT_FILTERS,
    params: [{ key: 'withinDays', default: 90, min: 7, max: 365 }],
    reduce: 'mean',
    extraRanges: (ctx) => [{ from: ctx.from, to: new Date(ctx.to.getTime() + (ctx.withinDays ?? 90) * DAY) }],
    records: (data, ctx) => {
      const days = ctx.withinDays ?? 90
      const m = data.money(ctx.from, new Date(ctx.to.getTime() + days * DAY))
      const paid = new Map<string, { at: number; cents: number }[]>()
      for (const p of m.payments) {
        if (!p.patient_id || !isReceipt(p.method)) continue
        const list = paid.get(p.patient_id)
        if (list) list.push({ at: p.at, cents: p.amount_cents })
        else paid.set(p.patient_id, [{ at: p.at, cents: p.amount_cents }])
      }
      return newPatientCohort(data, ctx).map(({ first }) => {
        // From the start of the first visit's day: a first visit is often paid before it starts.
        const start = new Date(first.at)
        start.setHours(0, 0, 0, 0)
        const end = first.at + days * DAY
        const cents = (paid.get(first.patient_id) ?? []).filter((p) => p.at >= start.getTime() && p.at <= end).reduce((s, p) => s + p.cents, 0)
        return cohortRec(data, first, cents, 1)
      })
    },
  },
  {
    key: 'refunds',
    area: 'money',
    label: ['Refunds', 'Reembolsos'],
    description: ['Money given back', 'Dinero devuelto'],
    unit: 'eur',
    splits: ['none', ...TIME, 'practitioner', 'clinic', 'method'],
    needs: ['money'],
    records: (data, ctx) => {
      const { m, apptOf, payments } = filteredPayments(data, ctx)
      return payments.filter((p) => isReceipt(p.method) && p.amount_cents < 0).map((p) => ({ at: p.at, dims: moneyDims(m, apptOf(p.invoice_id), p.patient_id, p.method), v: -p.amount_cents }))
    },
  },
  {
    key: 'credit_applied',
    area: 'money',
    label: ['Credit applied', 'Crédito aplicado'],
    description: ['Patient credit spent. Not new money: it was income when it was paid in', 'Crédito del paciente gastado. No es dinero nuevo: contó como ingreso cuando se pagó'],
    unit: 'eur',
    splits: ['none', ...TIME, 'practitioner', 'clinic'],
    needs: ['money'],
    records: (data, ctx) => {
      const { m, apptOf, payments } = filteredPayments(data, ctx)
      return payments.filter((p) => p.method === 'credit').map((p) => ({ at: p.at, dims: moneyDims(m, apptOf(p.invoice_id), p.patient_id), v: p.amount_cents }))
    },
  },

  // --- Packages & memberships --------------------------------------------------
  {
    key: 'bonos_sold',
    area: 'packages',
    label: ['Bonos sold', 'Bonos vendidos'],
    description: ['Bono purchases in the period', 'Compras de bonos en el periodo'],
    unit: 'count',
    splits: ['none', ...TIME, 'package'],
    needs: ['bonos'],
    clinicWide: true,
    permission: 'billing',
    records: (data, ctx) =>
      data.bonos.purchases.filter((p) => inRange(Date.parse(p.purchased_at), ctx)).map((p) => ({ at: Date.parse(p.purchased_at), dims: { package: `name:${p.package_name}` }, v: 1 })),
  },
  {
    key: 'bono_sales_value',
    area: 'packages',
    label: ['Bono sales (€)', 'Ventas de bonos (€)'],
    description: ['The price of the bonos sold in the period', 'El precio de los bonos vendidos en el periodo'],
    unit: 'eur',
    splits: ['none', ...TIME, 'package'],
    needs: ['bonos'],
    clinicWide: true,
    permission: 'billing',
    records: (data, ctx) =>
      data.bonos.purchases.filter((p) => inRange(Date.parse(p.purchased_at), ctx)).map((p) => ({ at: Date.parse(p.purchased_at), dims: { package: `name:${p.package_name}` }, v: p.price_cents })),
  },
  {
    key: 'bono_debt',
    area: 'packages',
    label: ['Bono debt', 'Deuda de bonos'],
    description: ['Owed on bonos, as Debtors counts it', 'Pendiente en bonos, como lo cuenta Deudores'],
    unit: 'eur',
    splits: ['none', 'package'],
    needs: ['bonos'],
    snapshot: true,
    clinicWide: true,
    permission: 'billing',
    records: (data) => {
      const b = data.bonos
      const out: Rec[] = []
      for (const p of b.purchases) {
        const owed = bonoDueNowCents({
          purchaseId: p.id,
          invoiceId: p.invoice_id,
          priceCents: p.price_cents,
          owedCents: p.owed_cents,
          bonoExternalReference: p.external_reference ?? null,
          invoice: p.invoice_id ? (b.invoicesById.get(p.invoice_id) ?? null) : null,
          payments: b.payments,
          plan: installmentPlanOf(p),
        })
        const schedule = b.schedulesByPurchase.get(p.id)
        const debtor = schedule ? schedule.status === 'past_due' && owed > 0 : owed > 0
        if (debtor) out.push({ dims: { package: `name:${p.package_name}` }, v: owed })
      }
      return out
    },
  },
  {
    key: 'bono_sessions_left',
    area: 'packages',
    label: ['Sessions left on bonos', 'Sesiones pendientes en bonos'],
    description: ['Unused sessions across open bonos', 'Sesiones sin usar en los bonos abiertos'],
    unit: 'count',
    splits: ['none', 'package'],
    needs: ['bonos'],
    snapshot: true,
    clinicWide: true,
    permission: 'billing',
    records: (data) =>
      data.bonos.purchases
        .filter((p) => !p.is_closed && p.sessions_used < p.sessions_total)
        .map((p) => ({ dims: { package: `name:${p.package_name}` }, v: Math.max(0, p.sessions_total - p.sessions_used) })),
  },
  {
    key: 'active_memberships',
    area: 'packages',
    label: ['Active memberships', 'Membresías activas'],
    description: ['Memberships currently active', 'Membresías activas ahora'],
    unit: 'count',
    splits: ['none', 'plan'],
    needs: ['memberships'],
    snapshot: true,
    clinicWide: true,
    permission: 'billing',
    records: (data) => data.memberships.filter((m) => m.status === 'active').map((m) => ({ dims: { plan: `name:${m.membership_name}` }, v: 1 })),
  },
  {
    key: 'membership_income',
    area: 'packages',
    label: ['Membership income', 'Ingresos por membresías'],
    description: ['Membership payments received, by the period they pay for', 'Cuotas de membresía cobradas, por el periodo que pagan'],
    unit: 'eur',
    splits: ['none', 'month', 'plan'],
    needs: ['memberships'],
    clinicWide: true,
    permission: 'billing',
    records: (data, ctx) =>
      data.memberships.flatMap((m) =>
        m.payments
          .filter((p) => p.status === 'paid' && inRange(new Date(`${p.period_start}T12:00:00`).getTime(), ctx))
          .map((p) => ({ at: new Date(`${p.period_start}T12:00:00`).getTime(), dims: { plan: `name:${m.membership_name}` }, v: p.amount_cents })),
      ),
  },
  {
    key: 'membership_failed_payments',
    area: 'packages',
    label: ['Failed membership payments', 'Pagos de membresía fallidos'],
    description: ['Membership charges that failed, for periods in the report', 'Cobros de membresía que fallaron, de periodos del informe'],
    unit: 'count',
    splits: ['none', 'month', 'plan'],
    needs: ['memberships'],
    clinicWide: true,
    permission: 'billing',
    records: (data, ctx) =>
      data.memberships.flatMap((m) =>
        m.payments
          .filter((p) => p.status === 'failed' && inRange(new Date(`${p.period_start}T12:00:00`).getTime(), ctx))
          .map((p) => ({ at: new Date(`${p.period_start}T12:00:00`).getTime(), dims: { plan: `name:${m.membership_name}` }, v: 1 })),
      ),
  },

  // --- Messages ----------------------------------------------------------------
  {
    key: 'whatsapp_messages',
    area: 'messages',
    label: ['WhatsApp messages sent', 'Mensajes de WhatsApp enviados'],
    description: ['Messages sent by the clinic, by where they got to: sent, delivered, read or failed', 'Mensajes enviados por la clínica, según hasta dónde llegaron: enviado, entregado, leído o fallido'],
    unit: 'count',
    splits: ['none', ...TIME, 'status', 'kind'],
    needs: ['whatsapp'],
    clinicWide: true,
    permission: 'inbox',
    records: (data, ctx) =>
      data
        .whatsapp(ctx.from, ctx.to)
        .filter((m) => ['sent', 'delivered', 'read', 'failed'].includes(m.status))
        .map((m) => ({ at: m.at, dims: { status: m.status, kind: m.purpose ?? 'other' }, v: 1 })),
  },
  {
    key: 'confirmation_replies',
    area: 'messages',
    label: ['Confirmation replies', 'Respuestas de confirmación'],
    description: ['Upcoming visits asked to confirm: confirmed, pending, or wants to reschedule', 'Próximas citas a las que se pidió confirmar: confirmadas, pendientes o quieren cambiar'],
    unit: 'count',
    splits: ['none', 'status', 'practitioner', 'clinic'],
    needs: ['appts'],
    snapshot: true,
    records: (data, ctx) =>
      filteredAppts(data, ctx)
        .filter((a) => a.status === 'booked' && a.at >= ctx.now.getTime() && a.confirmation_status)
        .map((a) => ({ dims: { ...apptDims(a), status: a.confirmation_status! }, v: 1 })),
  },

  // --- Growth ------------------------------------------------------------------
  {
    key: 'new_leads',
    area: 'growth',
    label: ['New leads', 'Leads nuevos'],
    description: ['Leads created in the period', 'Leads creados en el periodo'],
    unit: 'count',
    splits: ['none', ...TIME, 'channel', 'stage'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    records: (data, ctx) => data.leads(ctx.from, ctx.to).leads.map((l) => ({ at: l.at, dims: { channel: leadChannel(l.source), stage: `lead:${l.stage}` }, v: 1 })),
  },
  {
    key: 'lead_funnel',
    area: 'growth',
    label: ['Lead funnel', 'Embudo de leads'],
    // Counted as the Growth dashboard counts (utils/leadReach.ts): a lead the
    // clinic has written to is Contacted though it sits in New, and Booked
    // and Showed need an appointment, not just a later stage.
    description: [
      'Leads of the period by how far they got. Messaged counts as contacted; booked and showed need an appointment',
      'Leads del periodo según hasta dónde llegaron. Si se les escribió, cuentan como contactados; reservado y asistió requieren una cita',
    ],
    unit: 'count',
    splits: ['none'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    steps: (data, ctx) => {
      const { leads } = data.leads(ctx.from, ctx.to)
      const titles: Record<string, [string, string]> = {
        new: ['New lead', 'Lead nuevo'],
        contacted: ['Contacted', 'Contactado'],
        qualified: ['Qualified', 'Cualificado'],
        booked: ['Booked', 'Reservado'],
        showed: ['Showed', 'Asistió'],
        converted: ['Converted', 'Convertido'],
      }
      return LEAD_FUNNEL_STAGES.map((stage) => ({ label: ctx.t(...titles[stage]!), value: leads.filter((l) => leadReached(l)[stage]).length }))
    },
  },
  {
    key: 'lead_conversion',
    area: 'growth',
    label: ['Lead conversion', 'Conversión de leads'],
    description: ['Leads of the period that became patients', 'Leads del periodo que acabaron siendo pacientes'],
    unit: 'pct',
    splits: ['none', ...TIME, 'channel'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    reduce: 'rate',
    records: (data, ctx) => data.leads(ctx.from, ctx.to).leads.map((l) => ({ at: l.at, dims: { channel: leadChannel(l.source) }, v: l.furthest_stage === 'converted' ? 1 : 0, d: 1 })),
  },
  {
    key: 'ad_spend',
    area: 'growth',
    label: ['Ad spend', 'Inversión en anuncios'],
    description: ['What the clinic recorded spending, by month (Growth › spend)', 'Lo que la clínica registró como gasto, por mes (Crecimiento › inversión)'],
    unit: 'eur',
    splits: ['none', 'month', 'channel'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    records: (data, ctx) =>
      spendIn(data.leads(ctx.from, ctx.to).spend, ctx).map((s) => ({ at: new Date(`${s.period_month}T12:00:00`).getTime(), dims: { channel: s.channel }, v: s.amount_cents })),
  },
  {
    key: 'cost_per_lead',
    area: 'growth',
    label: ['Cost per lead', 'Coste por lead'],
    description: ['Ad spend ÷ new leads. Blank when no spend is recorded', 'Inversión ÷ leads nuevos. En blanco si no hay inversión registrada'],
    unit: 'eur',
    splits: ['none', 'month'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    value: (data, ctx) => {
      const { leads, spend } = data.leads(ctx.from, ctx.to)
      const total = spendIn(spend, ctx).reduce((s, r) => s + r.amount_cents, 0)
      return total > 0 && leads.length > 0 ? Math.round(total / leads.length) : null
    },
  },
  {
    key: 'cost_per_new_patient',
    area: 'growth',
    label: ['Cost per new patient', 'Coste por paciente nuevo'],
    description: ['Ad spend ÷ leads converted', 'Inversión ÷ leads convertidos'],
    unit: 'eur',
    splits: ['none', 'month'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    value: (data, ctx) => {
      const { leads, spend } = data.leads(ctx.from, ctx.to)
      const total = spendIn(spend, ctx).reduce((s, r) => s + r.amount_cents, 0)
      const converted = leads.filter((l) => l.furthest_stage === 'converted').length
      return total > 0 && converted > 0 ? Math.round(total / converted) : null
    },
  },
  {
    key: 'revenue_attributed',
    area: 'growth',
    label: ['Revenue attributed', 'Ingresos atribuidos'],
    description: ['Estimated value of the leads converted', 'Valor estimado de los leads convertidos'],
    unit: 'eur',
    splits: ['none', ...TIME, 'channel'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    records: (data, ctx) => {
      const { leads, defaultValueCents } = data.leads(ctx.from, ctx.to)
      return leads.filter((l) => l.furthest_stage === 'converted').map((l) => ({ at: l.at, dims: { channel: leadChannel(l.source) }, v: l.estimated_value_cents ?? defaultValueCents ?? 0 }))
    },
  },
  {
    key: 'roas',
    area: 'growth',
    label: ['ROAS', 'ROAS'],
    description: ['Revenue attributed ÷ ad spend', 'Ingresos atribuidos ÷ inversión'],
    unit: 'times',
    splits: ['none', 'month'],
    needs: ['leads'],
    clinicWide: true,
    permission: 'growth',
    value: (data, ctx) => {
      const { leads, spend, defaultValueCents } = data.leads(ctx.from, ctx.to)
      const total = spendIn(spend, ctx).reduce((s, r) => s + r.amount_cents, 0)
      if (total <= 0) return null
      const revenue = leads.filter((l) => l.furthest_stage === 'converted').reduce((s, l) => s + (l.estimated_value_cents ?? defaultValueCents ?? 0), 0)
      return revenue / total
    },
  },
]

export const METRIC_BY_KEY = new Map(METRICS.map((m) => [m.key, m]))

export const AREAS: { key: Area; label: [string, string] }[] = [
  { key: 'visits', label: ['Visits', 'Visitas'] },
  { key: 'patients', label: ['Patients', 'Pacientes'] },
  { key: 'money', label: ['Money', 'Dinero'] },
  { key: 'packages', label: ['Packages', 'Bonos y membresías'] },
  { key: 'messages', label: ['Messages', 'Mensajes'] },
  { key: 'growth', label: ['Growth', 'Crecimiento'] },
]

export const SPLIT_LABELS: Record<SplitKey, [string, string]> = {
  none: ['Nothing', 'Nada'],
  month: ['Month', 'Mes'],
  week: ['Week', 'Semana'],
  day: ['Day', 'Día'],
  weekday: ['Day of week', 'Día de la semana'],
  hour: ['Hour of day', 'Hora del día'],
  shift: ['Shift', 'Turno'],
  practitioner: ['Practitioner', 'Profesional'],
  clinic: ['Clinic', 'Clínica'],
  appointment_type: ['Appointment type', 'Tipo de cita'],
  stage: ['Stage', 'Etapa'],
  status: ['Status', 'Estado'],
  booked_via: ['Booked via', 'Reservada por'],
  notice: ['Notice', 'Antelación'],
  method: ['Payment method', 'Método de pago'],
  service: ['Service', 'Servicio'],
  referral_source: ['Referral source', 'Origen'],
  package: ['Bono', 'Bono'],
  plan: ['Plan', 'Plan'],
  kind: ['Kind', 'Tipo'],
  channel: ['Channel', 'Canal'],
}

/** Splits that run along time, drawn in order with every bucket present. */
export const TIME_SPLITS: SplitKey[] = ['month', 'week', 'day', 'weekday', 'hour', 'shift']

// ---- Computing ----------------------------------------------------------------

export interface MetricRow {
  key: string
  label: string
  value: number | null
}
export interface MetricResult {
  value: number | null
  rows: MetricRow[]
  steps?: { label: string; value: number }[]
}

function startOfWeek(at: number) {
  const d = new Date(at)
  const diff = d.getDay() === 0 ? -6 : 1 - d.getDay()
  d.setDate(d.getDate() + diff)
  d.setHours(0, 0, 0, 0)
  return d
}
function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Every bucket of a time split in the period, in order: [key, label, from, to]. */
function timeBuckets(split: SplitKey, ctx: Ctx): { key: string; label: string; from: Date; to: Date }[] {
  const out: { key: string; label: string; from: Date; to: Date }[] = []
  const end = ctx.to.getTime()
  const locale = regionalLocale(ctx.t('en-GB', 'es-ES'))
  if (split === 'month') {
    const c = new Date(ctx.from.getFullYear(), ctx.from.getMonth(), 1)
    while (c.getTime() <= end) {
      const next = new Date(c.getFullYear(), c.getMonth() + 1, 1)
      out.push({ key: monthKeyOf(c), label: c.toLocaleDateString(locale, { month: 'short', year: '2-digit' }), from: new Date(Math.max(c.getTime(), ctx.from.getTime())), to: new Date(Math.min(next.getTime() - 1, end)) })
      c.setMonth(c.getMonth() + 1)
    }
  } else if (split === 'week') {
    const c = startOfWeek(ctx.from.getTime())
    while (c.getTime() <= end) {
      const next = new Date(c)
      next.setDate(next.getDate() + 7)
      out.push({ key: isoDay(c), label: c.toLocaleDateString(locale, { day: 'numeric', month: 'short' }), from: new Date(Math.max(c.getTime(), ctx.from.getTime())), to: new Date(Math.min(next.getTime() - 1, end)) })
      c.setDate(c.getDate() + 7)
    }
  } else if (split === 'day') {
    const c = new Date(ctx.from.getFullYear(), ctx.from.getMonth(), ctx.from.getDate())
    while (c.getTime() <= end && out.length < 400) {
      const next = new Date(c)
      next.setDate(next.getDate() + 1)
      out.push({ key: isoDay(c), label: c.toLocaleDateString(locale, { day: 'numeric', month: 'short' }), from: new Date(c), to: new Date(next.getTime() - 1) })
      c.setDate(c.getDate() + 1)
    }
  }
  return out
}

function fixedBuckets(split: SplitKey, t: Ctx['t'], recs: Rec[] = []): { key: string; label: string }[] {
  if (split === 'weekday') {
    const names: [string, string][] = [['Mon', 'lun'], ['Tue', 'mar'], ['Wed', 'mié'], ['Thu', 'jue'], ['Fri', 'vie'], ['Sat', 'sáb'], ['Sun', 'dom']]
    return names.map(([en, es], i) => ({ key: String(i), label: t(en, es) }))
  }
  if (split === 'hour') {
    // 8:00 to 20:00, stretched to the earliest and latest there is.
    let first = 8
    let last = 19
    for (const r of recs) {
      if (r.at === undefined) continue
      const h = new Date(r.at).getHours()
      first = Math.min(first, h)
      last = Math.max(last, h)
    }
    return Array.from({ length: last - first + 1 }, (_, i) => ({ key: String(i + first), label: `${String(i + first).padStart(2, '0')}:00` }))
  }
  if (split === 'shift') {
    return [
      { key: 'morning', label: t('Morning (before 12pm)', 'Mañana (antes de las 12h)') },
      { key: 'afternoon', label: t('Afternoon (12–4pm)', 'Tarde (12–16h)') },
      { key: 'evening', label: t('Evening (4pm+)', 'Noche (a partir de las 16h)') },
    ]
  }
  return []
}

function recKey(r: Rec, split: SplitKey): string | null {
  if (split === 'month') return r.at === undefined ? null : monthKeyOf(new Date(r.at))
  if (split === 'week') return r.at === undefined ? null : isoDay(startOfWeek(r.at))
  if (split === 'day') return r.at === undefined ? null : isoDay(new Date(r.at))
  if (split === 'weekday') {
    if (r.at === undefined) return null
    const d = new Date(r.at).getDay()
    return String(d === 0 ? 6 : d - 1)
  }
  if (split === 'hour') return r.at === undefined ? null : String(new Date(r.at).getHours())
  if (split === 'shift') return r.at === undefined ? null : shiftOf(new Date(r.at).getHours())
  return r.dims[split] ?? ''
}

function reduceRecs(recs: Rec[], how: MetricDef['reduce']): number | null {
  if (how === 'distinct') return new Set(recs.map((r) => r.p)).size
  if (how === 'mean') {
    const d = recs.reduce((s, r) => s + (r.d ?? 0), 0)
    return d === 0 ? null : Math.round(recs.reduce((s, r) => s + r.v, 0) / d)
  }
  if (how === 'rate') {
    const d = recs.reduce((s, r) => s + (r.d ?? 0), 0)
    return d === 0 ? null : Math.round((recs.reduce((s, r) => s + r.v, 0) / d) * 100)
  }
  return recs.reduce((s, r) => s + r.v, 0)
}

export function labelFor(split: SplitKey, key: string, names: Names, t: Ctx['t']): string {
  const unassigned = t('Unassigned', 'Sin asignar')
  if (split === 'practitioner') return key ? (names.member.get(key) ?? t('Unknown', 'Desconocido')) : unassigned
  if (split === 'clinic') return key ? (names.clinic.get(key) ?? t('Unknown', 'Desconocido')) : t('No clinic', 'Sin clínica')
  if (split === 'appointment_type') return key ? (names.type.get(key) ?? t('Unknown', 'Desconocido')) : t('No type', 'Sin tipo')
  if (split === 'method') return names.method(key)
  if (split === 'referral_source') return key || t('Not recorded', 'Sin indicar')
  if (split === 'booked_via') return ({ staff: t('Staff', 'Recepción'), online: t('Online', 'Online'), api: 'API' } as Record<string, string>)[key] ?? key
  if (split === 'stage') {
    if (key.startsWith('lead:')) return key.slice(5)
    const stages: Record<string, [string, string]> = {
      first_visit: ['First visit', 'Primera visita'],
      first_visit_offer: ['First visit (offer)', 'Primera visita con oferta'],
      report: ['Report', 'Informe'],
      revision: ['Revision', 'Revisión'],
      maintenance: ['Maintenance', 'Mantenimiento'],
      adjustment: ['Adjustment', 'Ajuste'],
      other: ['Other', 'Otro'],
    }
    return stages[key] ? t(...stages[key]!) : t('No stage', 'Sin etapa')
  }
  if (split === 'status') {
    const statuses: Record<string, [string, string]> = {
      booked: ['Booked', 'Reservada'],
      completed: ['Completed', 'Completada'],
      cancelled: ['Cancelled', 'Cancelada'],
      no_show: ['No-show', 'No presentado'],
      sent: ['Sent', 'Enviado'],
      delivered: ['Delivered', 'Entregado'],
      read: ['Read', 'Leído'],
      failed: ['Failed', 'Fallido'],
      confirmed: ['Confirmed', 'Confirmada'],
      pending: ['Pending', 'Pendiente'],
      reschedule_requested: ['Wants to reschedule', 'Quiere reprogramar'],
      active: ['Active', 'Activo'],
      snoozed: ['Snoozed', 'Pospuesto'],
      dismissed: ['Dismissed', 'Descartado'],
    }
    return statuses[key] ? t(...statuses[key]!) : key || t('None', 'Ninguno')
  }
  if (split === 'kind') {
    const kinds: Record<string, [string, string]> = { confirmation: ['Confirmation', 'Confirmación'], reminder: ['Reminder', 'Recordatorio'], recall: ['Recall', 'Seguimiento'], other: ['Other', 'Otro'] }
    return kinds[key] ? t(...kinds[key]!) : key
  }
  if (split === 'service' || split === 'package' || split === 'plan') {
    if (key.startsWith('service:')) return names.service.get(key.slice(8)) ?? t('Unknown service', 'Servicio desconocido')
    if (key.startsWith('package:')) return names.package.get(key.slice(8)) ?? t('Unknown', 'Desconocido')
    if (key.startsWith('type:')) return names.type.get(key.slice(5)) ?? t('Unknown', 'Desconocido')
    if (key.startsWith('name:')) return key.slice(5)
    return t('Not identified', 'Sin identificar')
  }
  return key
}

/** The metric for the period, and split as asked. */
export function computeMetric(def: MetricDef, split: SplitKey, data: ReportData, ctx: Ctx): MetricResult {
  if (def.steps) {
    const steps = def.steps(data, ctx)
    return { value: steps[0]?.value ?? 0, rows: steps.map((s) => ({ key: s.label, label: s.label, value: s.value })), steps }
  }
  const effectiveSplit = def.splits.includes(split) ? split : 'none'

  if (def.value) {
    const value = def.value(data, ctx)
    if (effectiveSplit === 'none') return { value, rows: [] }
    let rows: MetricRow[]
    if (effectiveSplit === 'month' || effectiveSplit === 'week' || effectiveSplit === 'day') {
      rows = timeBuckets(effectiveSplit, ctx).map((b) => ({ key: b.key, label: b.label, value: def.value!(data, { ...ctx, from: b.from, to: b.to }) }))
    } else {
      // Each practitioner (or clinic) as if the page were filtered to them,
      // which is how the standard reports compute these.
      const ids = new Set<string>()
      const field = effectiveSplit === 'practitioner' ? 'practitioner_id' : 'clinic_id'
      for (const a of filteredAppts(data, ctx)) if (a[field] && inRange(a.at, ctx)) ids.add(a[field]!)
      rows = [...ids]
        .map((id) => ({
          key: id,
          label: labelFor(effectiveSplit, id, data.names, ctx.t),
          value: def.value!(data, { ...ctx, [effectiveSplit === 'practitioner' ? 'practitionerId' : 'clinicId']: id }),
        }))
        .filter((r) => r.value !== null)
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    }
    return { value, rows }
  }

  const recs = def.records!(data, ctx, effectiveSplit)
  // A total "by service" is the sum of what the lines say, which is Income's
  // by-service chart; the metric's own total is always the one without it.
  const total = effectiveSplit === 'service' ? reduceRecs(def.records!(data, ctx, 'none'), def.reduce) : reduceRecs(recs, def.reduce)
  if (effectiveSplit === 'none') return { value: total, rows: [] }

  const groups = new Map<string, Rec[]>()
  for (const r of recs) {
    const k = recKey(r, effectiveSplit)
    if (k === null) continue
    const list = groups.get(k)
    if (list) list.push(r)
    else groups.set(k, [r])
  }
  const empty = def.reduce === 'rate' || def.reduce === 'mean' ? null : 0
  let rows: MetricRow[]
  if (effectiveSplit === 'month' || effectiveSplit === 'week' || effectiveSplit === 'day') {
    rows = timeBuckets(effectiveSplit, ctx).map((b) => ({ key: b.key, label: b.label, value: groups.has(b.key) ? reduceRecs(groups.get(b.key)!, def.reduce) : empty }))
  } else if (TIME_SPLITS.includes(effectiveSplit)) {
    rows = fixedBuckets(effectiveSplit, ctx.t, recs).map((b) => ({ key: b.key, label: b.label, value: groups.has(b.key) ? reduceRecs(groups.get(b.key)!, def.reduce) : empty }))
  } else {
    rows = [...groups.entries()]
      .map(([key, list]) => ({ key, label: labelFor(effectiveSplit, key, data.names, ctx.t), value: reduceRecs(list, def.reduce) }))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.label.localeCompare(b.label))
  }
  return { value: total, rows }
}

// ---- Two-way tables -------------------------------------------------------------

// A table split two ways: one split down the side, a second across the top --
// "completed visits by practitioner and stage", which is how a clinic compares
// what each practitioner spent their month on (so many first visits with the
// offer, so many reports, adjustments, maintenance visits). One cell is the
// metric for the visits in both groups, reduced the way the metric always is.

export interface PivotColumn {
  key: string
  label: string
}
export interface PivotRow {
  key: string
  label: string
  cells: Record<string, number | null>
  /** The row's own figure, over all its columns. */
  value: number | null
}
export interface PivotResult {
  columns: PivotColumn[]
  rows: PivotRow[]
  /** Each column's figure, over all the rows. */
  columnTotals: Record<string, number | null>
  value: number | null
}

// Stages across the top in the order a patient meets them, not by count.
const STAGE_ORDER = ['first_visit_offer', 'first_visit', 'report', 'adjustment', 'revision', 'maintenance', 'other', '']

/**
 * Whether a metric can be split two ways: it has to be a sum, rate or count of
 * records. A figure recomputed per group (PVA, retention) or a funnel cannot
 * be cut into cells.
 */
export function canPivot(def: MetricDef): boolean {
  return !!def.records && !def.steps && !def.value
}

/** The splits a metric can take across the top, beside `split` down the side. */
export function pivotColumnsFor(def: MetricDef, split: SplitKey): SplitKey[] {
  // By service counts invoice lines, which carry no practitioner or date to cut by.
  if (!canPivot(def) || split === 'none' || split === 'service') return []
  return def.splits.filter((s) => s !== 'none' && s !== split && s !== 'service')
}

export function computePivot(def: MetricDef, split: SplitKey, columns: SplitKey, data: ReportData, ctx: Ctx): PivotResult | null {
  if (!pivotColumnsFor(def, split).includes(columns)) return null
  // Recorded with the split across the top, as a by-service total is: a
  // metric is free to record differently per split.
  const recs = def.records!(data, ctx, columns)
  const empty = def.reduce === 'rate' || def.reduce === 'mean' ? null : 0

  const byRow = new Map<string, Rec[]>()
  const byCol = new Map<string, Rec[]>()
  const byCell = new Map<string, Rec[]>()
  const push = (m: Map<string, Rec[]>, k: string, r: Rec) => {
    const list = m.get(k)
    if (list) list.push(r)
    else m.set(k, [r])
  }
  for (const r of recs) {
    const rk = recKey(r, split)
    const ck = recKey(r, columns)
    if (rk === null || ck === null) continue
    push(byRow, rk, r)
    push(byCol, ck, r)
    push(byCell, `${rk}\u0000${ck}`, r)
  }

  let cols: PivotColumn[]
  if (TIME.includes(columns)) cols = timeBuckets(columns, ctx).map((b) => ({ key: b.key, label: b.label }))
  else if (TIME_SPLITS.includes(columns)) cols = fixedBuckets(columns, ctx.t, recs).map((b) => ({ key: b.key, label: b.label }))
  else {
    const rank = (k: string) => (columns === 'stage' ? (STAGE_ORDER.indexOf(k) + 1 || STAGE_ORDER.length + 1) : 0)
    cols = [...byCol.entries()]
      .map(([key, list]) => ({ key, label: labelFor(columns, key, data.names, ctx.t), total: reduceRecs(list, def.reduce) ?? 0 }))
      .sort((a, b) => rank(a.key) - rank(b.key) || b.total - a.total || a.label.localeCompare(b.label))
      .map(({ key, label }) => ({ key, label }))
  }

  const rowKeys = TIME.includes(split)
    ? timeBuckets(split, ctx).map((b) => ({ key: b.key, label: b.label }))
    : TIME_SPLITS.includes(split)
      ? fixedBuckets(split, ctx.t, recs).map((b) => ({ key: b.key, label: b.label }))
      : null
  let rows: PivotRow[] = (rowKeys ?? [...byRow.keys()].map((key) => ({ key, label: labelFor(split, key, data.names, ctx.t) }))).map(({ key, label }) => ({
    key,
    label,
    cells: Object.fromEntries(cols.map((c) => [c.key, byCell.has(`${key}\u0000${c.key}`) ? reduceRecs(byCell.get(`${key}\u0000${c.key}`)!, def.reduce) : empty])),
    value: byRow.has(key) ? reduceRecs(byRow.get(key)!, def.reduce) : empty,
  }))
  if (!rowKeys) rows = rows.sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.label.localeCompare(b.label))

  return {
    columns: cols,
    rows,
    columnTotals: Object.fromEntries(cols.map((c) => [c.key, byCol.has(c.key) ? reduceRecs(byCol.get(c.key)!, def.reduce) : empty])),
    value: reduceRecs(recs.filter((r) => recKey(r, split) !== null && recKey(r, columns) !== null), def.reduce),
  }
}

// ---- Periods ------------------------------------------------------------------

function clampShift(d: Date, months: number) {
  const shifted = new Date(d)
  shifted.setMonth(shifted.getMonth() + months)
  if (shifted.getDate() !== d.getDate()) shifted.setDate(0)
  return shifted
}

/**
 * The period to compare with. "Previous period" is the same dates in the
 * month(s) before when the period is whole months, as Statistics compares
 * (1–15 Sep with 1–15 Aug); otherwise the same number of days just before.
 */
export function comparisonRange(from: Date, to: Date, compare: 'none' | 'previous_period' | 'previous_year'): { from: Date; to: Date } | null {
  if (compare === 'none') return null
  if (compare === 'previous_year') return { from: clampShift(from, -12), to: from.getDate() === 1 ? shiftPeriodEnd(to, -12) : clampShift(to, -12) }
  if (from.getDate() === 1) {
    const months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()) + 1
    return { from: clampShift(from, -months), to: shiftPeriodEnd(to, -months) }
  }
  const length = to.getTime() - from.getTime()
  const end = new Date(from.getTime() - 1)
  return { from: new Date(end.getTime() - length), to: end }
}

// ---- Formatting ---------------------------------------------------------------

const LOCALE = 'es-ES'
export function formatMetric(value: number | null, unit: Unit): string {
  if (value === null || Number.isNaN(value)) return '—'
  if (unit === 'eur') return formatMoney(value)
  if (unit === 'pct') return `${Math.round(value)}%`
  if (unit === 'decimal') return value.toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (unit === 'times') return `${value.toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}×`
  return Math.round(value).toLocaleString(LOCALE)
}

/** The change against the comparison, worded for its unit: percentage points for a rate. */
export function formatDelta(current: number | null, previous: number | null, unit: Unit): { text: string; up: boolean } | null {
  if (current === null || previous === null) return null
  if (unit === 'pct') {
    const diff = Math.round(current - previous)
    return { text: `${diff >= 0 ? '+' : '−'}${Math.abs(diff)} pts`, up: diff >= 0 }
  }
  if (unit === 'decimal' || unit === 'times') {
    const diff = current - previous
    return { text: `${diff >= 0 ? '+' : '−'}${Math.abs(diff).toLocaleString(LOCALE, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}`, up: diff >= 0 }
  }
  if (previous === 0) return null
  const pct = Math.round(((current - previous) / Math.abs(previous)) * 100)
  return { text: `${pct >= 0 ? '+' : '−'}${Math.abs(pct)}%`, up: pct >= 0 }
}
