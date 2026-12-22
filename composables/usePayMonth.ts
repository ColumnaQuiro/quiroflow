import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { fetchAllRows } from './useFetchAllRows'
import { startOfLocalDate } from '../utils/clinicClock'
import { practitionerForPayment } from '../utils/incomeAttribution'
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

export interface PayMonthMember { id: string; full_name: string; is_practitioner: boolean }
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

export const EMPTY_PAY_FACTS: PayFacts = { paymentsCents: 0, visits: 0, sessionValueCents: 0, newPatients: 0, salesCents: 0 }

/** `month` is YYYY-MM, in the clinic's time zone. */
export function payMonthBounds(month: string, tz: string) {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y! + 1}-01` : `${y}-${String(m! + 1).padStart(2, '0')}`
  return { from: startOfLocalDate(`${month}-01`, tz), to: startOfLocalDate(`${next}-01`, tz) }
}

type Supabase = SupabaseClient<Database>
type PlanRow = PayPlan & { team_member_id: string }

/** The pay_plans columns every reader selects. */
export const PAY_PLAN_COLUMNS = 'team_member_id, base_cents, payments_pct, sessions_pct, visit_cents, tier_mode, tiers, new_patient_cents, sales_pct'

/** A pay_plans row as computePay wants it: numeric columns arrive as strings. */
export function payPlanFromRow(r: PlanRow): PayPlan {
  return { ...r, payments_pct: Number(r.payments_pct), sessions_pct: Number(r.sessions_pct ?? 0), sales_pct: Number(r.sales_pct), tier_mode: r.tier_mode as PayTierMode, tiers: Array.isArray(r.tiers) ? r.tiers : [] }
}

/** Saves one person's pay plan, their whole row replaced. Returns the error, or null. */
export async function savePayPlan(supabase: Supabase, row: Database['public']['Tables']['pay_plans']['Insert']) {
  const { error } = await supabase.from('pay_plans').upsert(row, { onConflict: 'team_member_id' })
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

export interface LoadPayMonthOptions {
  /**
   * Where the team comes from. The app passes its cached directory
   * (useTeamDirectory().read('active'): the same rows, without one more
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
  const { from, to } = payMonthBounds(month, tz)
  const f0 = from.toISOString()
  const t0 = to.toISOString()
  type Pay = { amount_cents: number; method: string; invoices: { status: string; appointments: { practitioner_id: string | null } | null } | null; patients: { default_practitioner_id: string | null } | null }
  const [m, p, pays, visits, bonos, memberships] = await Promise.all([
    opts.readMembers
      ? opts.readMembers()
      : // team-directory-ok: loadPayMonth also runs on the server (gestoria pack), where there is no directory
        supabase.from('team_members').select('id, full_name, is_practitioner').is('deleted_at', null).order('full_name'),
    supabase.from('pay_plans').select(PAY_PLAN_COLUMNS),
    fetchAllRows<Pay>((f, tt) => supabase.from('payments').select('amount_cents, method, invoices!payments_invoice_id_fkey(status, appointments!invoices_appointment_id_fkey(practitioner_id)), patients!payments_patient_id_fkey(default_practitioner_id)').gte('paid_at', f0).lt('paid_at', t0).range(f, tt) as never),
    fetchAllRows<{ id: string; practitioner_id: string | null; patient_id: string | null }>((f, tt) => supabase.from('appointments').select('id, practitioner_id, patient_id').eq('status', 'completed').is('deleted_at', null).gte('starts_at', f0).lt('starts_at', t0).range(f, tt) as never),
    fetchAllRows<{ price_cents: number; created_by: string | null }>((f, tt) => supabase.from('package_purchases').select('price_cents, created_by').gte('purchased_at', f0).lt('purchased_at', t0).range(f, tt) as never),
    fetchAllRows<{ price_cents: number; created_by: string | null }>((f, tt) => supabase.from('patient_memberships').select('price_cents, created_by').gte('started_at', f0).lt('started_at', t0).range(f, tt) as never),
  ])
  if (m.error) throw m.error
  if (p.error) throw p.error
  // Who had been in before the month: their visit this month is not a first.
  const patientIds = [...new Set(visits.map((v) => v.patient_id).filter((x): x is string => !!x))]
  const seenBefore = new Set<string>()
  for (let i = 0; i < patientIds.length; i += 200) {
    const { data, error } = await supabase.from('appointments').select('patient_id').eq('status', 'completed').is('deleted_at', null).lt('starts_at', f0).in('patient_id', patientIds.slice(i, i + 200))
    if (error) throw error
    for (const r of (data as { patient_id: string }[] | null) ?? []) seenBefore.add(r.patient_id)
  }
  const values = await loadVisitValues(supabase, visits.map((v) => v.id))
  const receipts = pays.filter((x) => x.invoices?.status !== 'void' && isReceipt(x.method))
  const attributed = receipts.map((x) => ({
    cents: x.amount_cents,
    practitionerId: practitionerForPayment({ appointment: x.invoices?.appointments ? { practitioner_id: x.invoices.appointments.practitioner_id, clinic_id: null } : null, patient: x.patients ? { default_practitioner_id: x.patients.default_practitioner_id, clinic_id: null } : null }),
  }))
  return {
    members: (m.data as PayMonthMember[] | null) ?? [],
    plans: new Map(((p.data as unknown as PlanRow[] | null) ?? []).map((r) => [r.team_member_id, payPlanFromRow(r)])),
    facts: payFactsByMember({
      payments: attributed,
      visits: visits.map((v) => ({ practitionerId: v.practitioner_id, patientId: v.patient_id, valueCents: values.get(v.id) })),
      seenBefore,
      sales: [...bonos, ...memberships].map((s) => ({ cents: s.price_cents, soldBy: s.created_by })),
    }),
    unattributedCents: attributed.filter((x) => !x.practitionerId).reduce((s, x) => s + x.cents, 0),
  }
}
