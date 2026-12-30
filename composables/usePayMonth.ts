import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '../types/database.types'
import { fetchAllRows } from './useFetchAllRows'
import { startOfLocalDate } from '../utils/clinicClock'
import { practitionerForPayment, visitBehind } from '../utils/incomeAttribution'
import { isReceipt } from '../utils/paymentReceipts'
import { visitValues, type VisitInvoiceRow, type VisitSessionRow } from '../utils/visitValue'
import { payFactsByMember, type PayFacts, type PayPlan, type PayTierMode } from '../utils/payPlan'

// One month's pay figures for the team: everyone's pay plan and the facts it
// is worked out from. Shared by Reports › Commissions (web and app) and the
// Retribución tab of a person's file, so they can never disagree about what
// someone earned.
//
// The figures are the reports' own: money is receipts on non-void invoices
// (utils/paymentReceipts), attributed to a practitioner as Income attributes
// it (visit's practitioner, else the patient's own); a visit is an attended
// appointment and belongs to its practitioner, worth what utils/visitValue
// says (the bono session it used, else its invoices); a new patient is one whose
// first attended visit ever is in the month; a sale is a bono or membership,
// to whoever recorded it. The month is the clinic's calendar month.

export interface PayMonthMember { id: string; full_name: string; is_practitioner: boolean; deleted_at?: string | null }
export interface PayMonth {
  members: PayMonthMember[]
  plans: Map<string, PayPlan>
  facts: Map<string, PayFacts>
  unattributedCents: number
}

/** The lines of computePay, as [English, Spanish]. */
export const PAY_LINE_LABELS: Record<string, [string, string]> = {
  base: ['Fixed', 'Fijo'],
  payments: ['Share of payments', 'Parte de los cobros'],
  sessions: ['Value of sessions performed', 'Valor de las sesiones realizadas'],
  visits: ['Visits', 'Visitas'],
  new_patients: ['New patients', 'Pacientes nuevos'],
  sales: ['Bonos and memberships sold', 'Bonos y membresías vendidos'],
}

export const EMPTY_PAY_FACTS: PayFacts = { paymentsCents: 0, visits: 0, sessionValueCents: 0, sessions: [], newPatients: 0, salesCents: 0 }

/** `month` is YYYY-MM, in the clinic's time zone. */
export function payMonthBounds(month: string, tz: string) {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y! + 1}-01` : `${y}-${String(m! + 1).padStart(2, '0')}`
  return { from: startOfLocalDate(`${month}-01`, tz), to: startOfLocalDate(`${next}-01`, tz) }
}

/** The part of month_closings.snapshot these figures come back from. */
export interface ClosedPayMonth { plans: Record<string, PayPlan>; facts: Record<string, PayFacts>; unattributedCents: number }

type Supabase = SupabaseClient<Database>
type PlanRow = PayPlan & { team_member_id: string }

/** The pay_plans columns every reader selects. */
export const PAY_PLAN_COLUMNS = 'team_member_id, base_cents, payments_pct, sessions_pct, visit_cents, tier_mode, tiers, new_patient_cents, sales_pct, session_brackets, own_pct, own_brackets, irpf_pct'

/** A pay_plans row (or a plan kept in pay_plan_history) as computePay wants it: numeric columns arrive as strings. */
export function payPlanFromRow(r: Partial<PlanRow>): PayPlan {
  const maybe = (v: number | string | null | undefined) => (v === null || v === undefined ? null : Number(v))
  const list = <T extends { from_cents: number; pct: number }>(v: T[] | undefined) => (Array.isArray(v) ? v.map((b) => ({ ...b, from_cents: Number(b.from_cents), pct: Number(b.pct) })) : [])
  return {
    base_cents: r.base_cents ?? 0,
    payments_pct: Number(r.payments_pct ?? 0),
    sessions_pct: Number(r.sessions_pct ?? 0),
    visit_cents: r.visit_cents ?? 0,
    tier_mode: (r.tier_mode ?? 'reached') as PayTierMode,
    tiers: Array.isArray(r.tiers) ? r.tiers : [],
    new_patient_cents: r.new_patient_cents ?? 0,
    sales_pct: Number(r.sales_pct ?? 0),
    session_brackets: list(r.session_brackets),
    own_pct: maybe(r.own_pct),
    own_brackets: list(r.own_brackets),
    irpf_pct: maybe(r.irpf_pct),
  }
}

/**
 * The plan each person had in a month: the one now, unless it was changed
 * from a later month on, when the one kept until then answers.
 */
export function plansInMonth(current: PlanRow[], history: { team_member_id: string; until_month: string; plan: unknown }[], month: string): Map<string, PayPlan> {
  const out = new Map(current.map((r) => [r.team_member_id, payPlanFromRow(r)]))
  const kept = [...history].sort((a, b) => b.until_month.localeCompare(a.until_month))
  // Latest first, so the nearest one after the month is the last to be set.
  for (const h of kept) if (h.until_month > `${month}-01`) out.set(h.team_member_id, payPlanFromRow(h.plan as Partial<PlanRow>))
  return out
}

/** Saves one person's pay plan from a month (YYYY-MM) on. Returns the error, or null. */
export async function savePayPlan(supabase: Supabase, teamMemberId: string, fromMonth: string, plan: PayPlan) {
  const { error } = await supabase.rpc('save_pay_plan', { p_team_member_id: teamMemberId, p_from_month: `${fromMonth}-01`, p_plan: plan as unknown as Json })
  return error
}

/**
 * What each of these appointments was worth (utils/visitValue): the bono
 * session it used, else its non-void invoices. Read by appointment id, in
 * chunks, so a visit's value does not depend on when it was paid.
 */
export async function loadVisitValues(supabase: Supabase, appointmentIds: string[]): Promise<Map<string, number>> {
  const sessions: VisitSessionRow[] = []
  const invoices: VisitInvoiceRow[] = []
  for (let i = 0; i < appointmentIds.length; i += 200) {
    const ids = appointmentIds.slice(i, i + 200)
    const [ses, inv] = await Promise.all([
      supabase.from('package_sessions').select('appointment_id, amount_cents').in('appointment_id', ids),
      supabase.from('invoices').select('appointment_id, total_cents, status').neq('status', 'void').in('appointment_id', ids),
    ])
    if (ses.error) throw ses.error
    if (inv.error) throw inv.error
    sessions.push(...((ses.data as VisitSessionRow[] | null) ?? []))
    invoices.push(...((inv.data as VisitInvoiceRow[] | null) ?? []))
  }
  return visitValues(sessions, invoices)
}

/**
 * Which of these patients had been in before the month: their visit this
 * month is not a first. Paged: 200 patients have well over the 1,000 past
 * visits one request returns, and those cut off read as new patients.
 */
export async function loadSeenBefore(supabase: Supabase, patientIds: (string | null)[], before: string): Promise<Set<string>> {
  const ids = [...new Set(patientIds.filter((x): x is string => !!x))]
  const seen = new Set<string>()
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150)
    const rows = await fetchAllRows<{ patient_id: string }>((f, tt) => supabase.from('appointments').select('patient_id').eq('status', 'completed').is('deleted_at', null).lt('starts_at', before).in('patient_id', chunk).order('id').range(f, tt) as never)
    for (const r of rows) seen.add(r.patient_id)
  }
  return seen
}

export interface LoadPayMonthOptions {
  /**
   * Where the team comes from. The app passes its cached directory
   * (useTeamDirectory().read(): the same rows, former colleagues included, without one more
   * request); the default reads team_members, which is all the server can do.
   */
  readMembers?: () => PromiseLike<{ data: PayMonthMember[] | null; error: unknown }>
}

/**
 * The month's pay figures, for web (Comisiones, Rentabilidad, a person's
 * Retribución), app (Comisiones) and the server's gestoría pack. Every read
 * throws when it fails: a refused read would otherwise come back as "nobody
 * earned anything", which on a pay screen is worse than no answer.
 */
export async function loadPayMonth(supabase: Supabase, month: string, tz: string, opts: LoadPayMonthOptions = {}): Promise<PayMonth> {
  const { data: closed, error: closedError } = await supabase.from('month_closings').select('snapshot').eq('month', `${month}-01`).maybeSingle()
  if (closedError) throw closedError
  const { from, to } = payMonthBounds(month, tz)
  const f0 = from.toISOString()
  const t0 = to.toISOString()
  type Pay = { amount_cents: number; method: string; invoices: { status: string; appointment_id: string | null; appointments: { practitioner_id: string | null } | null } | null; patients: { default_practitioner_id: string | null } | null }
  const [m, p, history, own, pays, visits, bonos, memberships] = await Promise.all([
    opts.readMembers
      ? opts.readMembers()
      : // team-directory-ok: loadPayMonth also runs on the server (gestoria pack), where there is no directory
        supabase.from('team_members').select('id, full_name, is_practitioner, deleted_at').order('full_name'),
    supabase.from('pay_plans').select(PAY_PLAN_COLUMNS),
    supabase.from('pay_plan_history').select('team_member_id, until_month, plan').gt('until_month', `${month}-01`),
    fetchAllRows<{ patient_id: string; team_member_id: string }>((f, tt) => supabase.from('patient_own_claims').select('patient_id, team_member_id').eq('status', 'approved').order('patient_id').range(f, tt) as never),
    fetchAllRows<Pay>((f, tt) => supabase.from('payments').select('amount_cents, method, invoices!payments_invoice_id_fkey(status, appointment_id, appointments!invoices_appointment_id_fkey(practitioner_id)), patients!payments_patient_id_fkey(default_practitioner_id)').gte('paid_at', f0).lt('paid_at', t0).order('id').range(f, tt) as never),
    fetchAllRows<{ id: string; starts_at: string; practitioner_id: string | null; patient_id: string | null }>((f, tt) => supabase.from('appointments').select('id, starts_at, practitioner_id, patient_id').eq('status', 'completed').is('deleted_at', null).gte('starts_at', f0).lt('starts_at', t0).order('id').range(f, tt) as never),
    fetchAllRows<{ price_cents: number; created_by: string | null }>((f, tt) => supabase.from('package_purchases').select('price_cents, created_by').gte('purchased_at', f0).lt('purchased_at', t0).order('id').range(f, tt) as never),
    fetchAllRows<{ price_cents: number; created_by: string | null }>((f, tt) => supabase.from('patient_memberships').select('price_cents, created_by').gte('started_at', f0).lt('started_at', t0).order('id').range(f, tt) as never),
  ])
  if (m.error) throw m.error
  if (p.error) throw p.error
  if (history.error) throw history.error
  // Somebody removed from the team since is still in the months they worked:
  // on it at some point in the month, or credited with something in it. Left
  // out, their figures vanished and the month no longer added up to Income.
  const team = (facts: Map<string, PayFacts>) => ((m.data as PayMonthMember[] | null) ?? []).filter((x) => !x.deleted_at || Date.parse(x.deleted_at) >= from.getTime() || facts.has(x.id))
  // A closed month is what it was when it was closed.
  const frozen = closed?.snapshot as unknown as ClosedPayMonth | undefined
  if (frozen?.plans) {
    const facts = new Map(Object.entries(frozen.facts))
    return {
      members: team(facts),
      plans: new Map(Object.entries(frozen.plans).map(([id, plan]) => [id, payPlanFromRow(plan)])),
      facts,
      unattributedCents: frozen.unattributedCents,
    }
  }
  const seenBefore = await loadSeenBefore(supabase, visits.map((v) => v.patient_id), f0)
  const values = await loadVisitValues(supabase, visits.map((v) => v.id))
  // Their own patient counts as such with them only: with anybody else, the clinic's.
  const ownOf = new Map(own.map((c) => [c.patient_id, c.team_member_id]))
  const receipts = pays.filter((x) => x.invoices?.status !== 'void' && isReceipt(x.method))
  const attributed = receipts.map((x) => ({
    cents: x.amount_cents,
    practitionerId: practitionerForPayment({ appointment: visitBehind(x.invoices?.appointment_id, x.invoices?.appointments ? { practitioner_id: x.invoices.appointments.practitioner_id, clinic_id: null } : null, null), patient: x.patients ? { default_practitioner_id: x.patients.default_practitioner_id, clinic_id: null } : null }),
  }))
  const facts = payFactsByMember({
      payments: attributed,
      visits: visits.map((v) => ({ practitionerId: v.practitioner_id, patientId: v.patient_id, valueCents: values.get(v.id), at: v.starts_at, id: v.id, own: !!v.patient_id && !!v.practitioner_id && ownOf.get(v.patient_id) === v.practitioner_id })),
      seenBefore,
      sales: [...bonos, ...memberships].map((s) => ({ cents: s.price_cents, soldBy: s.created_by })),
  })
  return {
    members: team(facts),
    plans: plansInMonth((p.data as unknown as PlanRow[] | null) ?? [], history.data ?? [], month),
    facts,
    unattributedCents: attributed.filter((x) => !x.practitionerId).reduce((s, x) => s + x.cents, 0),
  }
}
