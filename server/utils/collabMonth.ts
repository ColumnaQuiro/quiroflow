import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { fetchAllRows, fetchByIds } from '~/composables/useFetchAllRows'
import { PAY_PLAN_COLUMNS, loadSeenBefore, loadVisitValues, payMonthBounds, plansInMonth } from '~/composables/usePayMonth'
import { DEFAULT_CLINIC_TIMEZONE, addMonthsToDate, clinicDateOf } from '~/utils/clinicClock'
import { RECEIPT_METHODS, buildCollabMonth, type CollabMonth, type MonthPayment } from '~/utils/collabMonth'
import { practitionerForPayment } from '~/utils/incomeAttribution'
import { bonoOwedCents, type BonoOwedPayment } from '~/utils/bonoOwed'
import { isReceipt } from '~/utils/paymentReceipts'
import { currentContract, type StaffContract } from '~/utils/staffContracts'

// The rows behind utils/collabMonth, for one account and one month.
//
// Read with the service role: a collaborator sees their own month whatever
// their role lets them open, and the route hands back only their part. So
// every query here names the account; nothing else keeps clinics apart.
type Admin = SupabaseClient<Database>

export async function collabTimeZone(admin: Admin, accountId: string): Promise<string> {
  const { data } = await admin.from('clinics').select('timezone').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle()
  return data?.timezone || DEFAULT_CLINIC_TIMEZONE
}

export interface LoadedCollabMonth { data: CollabMonth; closedAt: string | null }

/** The month as it was closed, or worked out now while it is open. */
export async function loadCollabMonth(admin: Admin, accountId: string, month: string, tz: string): Promise<LoadedCollabMonth> {
  const first = `${month}-01`
  const { data: closings, error } = await admin.from('month_closings').select('month, closed_at, snapshot').eq('account_id', accountId).in('month', [first, addMonthsToDate(first, -1)])
  if (error) throw error
  const closed = closings?.find((c) => c.month === first)
  if (closed) return { data: closed.snapshot as unknown as CollabMonth, closedAt: closed.closed_at }
  const before = closings?.find((c) => c.month !== first)?.snapshot as unknown as CollabMonth | undefined

  const { from, to } = payMonthBounds(month, tz)
  const f0 = from.toISOString()
  const t0 = to.toISOString()
  type Pay = {
    id: string; amount_cents: number; method: string; paid_at: string; purpose: string | null; patient_id: string; external_reference: string | null
    stripe_payment_intent_id: string | null; stripe_invoice_id: string | null; gocardless_payment_id: string | null
    invoices: { status: string; appointment_id: string | null; appointments: { practitioner_id: string | null; appointment_types: { name: string } | null } | null } | null
    package_purchases: { package_name: string } | null
    patients: { default_practitioner_id: string | null } | null
    payment_receipts: { payment_id: string } | null
  }
  type Visit = { id: string; starts_at: string; practitioner_id: string | null; patient_id: string | null; appointment_types: { name: string } | null }
  type BonoPay = BonoOwedPayment & { id: string; method: string; paid_at: string }
  type Purchase = { id: string; package_name: string; patient_id: string; price_cents: number; purchased_at: string; sessions_total: number; sessions_used: number; is_closed: boolean; created_by: string | null
    owed_cents: number | null; invoice_id: string | null; external_reference: string | null
    payments: BonoPay[]; invoices: { status: string; total_cents: number; payments: BonoPay[] } | null
  }
  type Use = { package_purchase_id: string | null; used_at: string; amount_cents: number }
  const BONO_PAY = 'id, amount_cents, method, paid_at, invoice_id, package_purchase_id, external_reference, purpose'
  const PURCHASE = `id, package_name, patient_id, price_cents, purchased_at, sessions_total, sessions_used, is_closed, created_by, owed_cents, invoice_id, external_reference, payments!payments_package_purchase_id_fkey(${BONO_PAY}), invoices!package_purchases_invoice_id_fkey(status, total_cents, payments!payments_invoice_id_fkey(${BONO_PAY}))`
  const [account, members, plans, history, contracts, own, pays, visits, open, sold, uses, memberships] = await Promise.all([
    admin.from('accounts').select('tax_provision_pct').eq('id', accountId).single(),
    // team-directory-ok: on the server, where there is no directory
    admin.from('team_members').select('id').eq('account_id', accountId).is('deleted_at', null).order('full_name'),
    admin.from('pay_plans').select(PAY_PLAN_COLUMNS).eq('account_id', accountId),
    admin.from('pay_plan_history').select('team_member_id, until_month, plan').eq('account_id', accountId).gt('until_month', first),
    admin.from('staff_contracts').select('id, team_member_id, employment_type, modality, starts_on, ends_on, weekly_hours, job_title, convenio, created_at').eq('account_id', accountId),
    fetchAllRows<{ patient_id: string; team_member_id: string }>((f, tt) => admin.from('patient_own_claims').select('patient_id, team_member_id').eq('account_id', accountId).eq('status', 'approved').order('patient_id').range(f, tt) as never),
    fetchAllRows<Pay>((f, tt) => admin.from('payments').select('id, amount_cents, method, paid_at, purpose, patient_id, external_reference, stripe_payment_intent_id, stripe_invoice_id, gocardless_payment_id, invoices!payments_invoice_id_fkey(status, appointment_id, appointments!invoices_appointment_id_fkey(practitioner_id, appointment_types(name))), package_purchases!payments_package_purchase_id_fkey(package_name), patients!payments_patient_id_fkey(default_practitioner_id), payment_receipts(payment_id)').eq('account_id', accountId).gte('paid_at', f0).lt('paid_at', t0).order('id').range(f, tt) as never),
    fetchAllRows<Visit>((f, tt) => admin.from('appointments').select('id, starts_at, practitioner_id, patient_id, appointment_types(name)').eq('account_id', accountId).eq('status', 'completed').is('deleted_at', null).gte('starts_at', f0).lt('starts_at', t0).order('id').range(f, tt) as never),
    fetchAllRows<Purchase>((f, tt) => admin.from('package_purchases').select(PURCHASE).eq('account_id', accountId).eq('is_closed', false).order('id').range(f, tt) as never),
    fetchAllRows<Purchase>((f, tt) => admin.from('package_purchases').select(PURCHASE).eq('account_id', accountId).eq('is_closed', true).gte('purchased_at', f0).order('id').range(f, tt) as never),
    fetchAllRows<Use>((f, tt) => admin.from('package_sessions').select('package_purchase_id, used_at, amount_cents').eq('account_id', accountId).gte('used_at', f0).order('id').range(f, tt) as never),
    fetchAllRows<{ price_cents: number; created_by: string | null }>((f, tt) => admin.from('patient_memberships').select('price_cents, created_by').eq('account_id', accountId).gte('started_at', f0).lt('started_at', t0).order('id').range(f, tt) as never),
  ])
  for (const r of [account, members, plans, history, contracts]) if (r.error) throw r.error

  // A bono used up or closed since the month began still had something in it.
  const known = new Set([...open, ...sold].map((p) => p.id))
  const lost = [...new Set(uses.map((u) => u.package_purchase_id).filter((id): id is string => !!id && !known.has(id)))]
  const finished = await fetchByIds<Purchase>(lost, (ids) => admin.from('package_purchases').select(PURCHASE).eq('account_id', accountId).in('id', ids) as never)
  const purchases = [...open, ...sold, ...finished]

  // What each bono has been paid, by the rule every screen reads its debt with
  // (utils/bonoOwed). A part written off is settled, not paid.
  const bonoPaid = (p: Purchase): { paidCents: number; payments: { at: string; cents: number }[] } => {
    const linked = [...new Map([...p.payments, ...(p.invoices && p.invoices.status !== 'void' ? p.invoices.payments : [])].map((x) => [x.id, x])).values()].filter((x) => x.purpose !== 'on_account')
    const owed = bonoOwedCents({ purchaseId: p.id, invoiceId: p.invoice_id, priceCents: p.price_cents, owedCents: p.owed_cents, bonoExternalReference: p.external_reference, invoice: p.invoices, payments: linked })
    const writtenOff = linked.filter((x) => x.method === 'write_off').reduce((s, x) => s + x.amount_cents, 0)
    return {
      paidCents: Math.max(0, p.price_cents - owed - writtenOff),
      payments: linked.filter((x) => x.method !== 'write_off').map((x) => ({ at: new Date(x.paid_at).toISOString(), cents: x.amount_cents })),
    }
  }

  const visitIds = visits.map((v) => v.id)
  const [values, seenBefore, used] = await Promise.all([
    loadVisitValues(admin, visitIds),
    loadSeenBefore(admin, visits.map((v) => v.patient_id), f0),
    fetchByIds<{ appointment_id: string | null; package_purchases: { package_name: string } | null }>(visitIds, (ids) => admin.from('package_sessions').select('appointment_id, package_purchases(package_name)').eq('account_id', accountId).in('appointment_id', ids) as never),
  ])
  const bonoOf = new Map(used.filter((u) => u.appointment_id).map((u) => [u.appointment_id!, u.package_purchases?.package_name ?? 'Bono']))
  const ownOf = new Map(own.map((c) => [c.patient_id, c.team_member_id]))
  const isOwn = (patient: string | null, practitioner: string | null) => !!patient && !!practitioner && ownOf.get(patient) === practitioner

  const payments: MonthPayment[] = pays
    .filter((p) => p.invoices?.status !== 'void' && isReceipt(p.method))
    .map((p) => {
      const visit = p.invoices?.appointments ?? null
      const practitionerId = practitionerForPayment({ appointment: visit ? { practitioner_id: visit.practitioner_id, clinic_id: null } : null, patient: p.patients ? { default_practitioner_id: p.patients.default_practitioner_id, clinic_id: null } : null })
      const automatic = !!(p.stripe_payment_intent_id || p.stripe_invoice_id || p.gocardless_payment_id || p.external_reference)
      return {
        id: p.id,
        at: p.paid_at,
        cents: p.amount_cents,
        method: p.method,
        practitionerId,
        patientId: p.patient_id,
        appointmentId: p.invoices?.appointment_id ?? null,
        typeName: visit?.appointment_types?.name ?? null,
        bonoName: p.package_purchases?.package_name ?? null,
        onAccount: p.purpose === 'on_account',
        own: isOwn(p.patient_id, practitionerId),
        needsReceipt: RECEIPT_METHODS.includes(p.method) && p.amount_cents > 0 && !automatic,
        hasReceipt: !!p.payment_receipts,
      }
    })

  const lastDay = clinicDateOf(new Date(to.getTime() - 1), tz)
  const employees = new Set<string>()
  for (const m of members.data ?? []) {
    const c = currentContract(((contracts.data ?? []) as StaffContract[]).filter((x) => x.team_member_id === m.id), lastDay)
    if (c?.employment_type === 'employee') employees.add(m.id)
  }

  return {
    closedAt: null,
    data: buildCollabMonth({
      month,
      from: f0,
      to: t0,
      dayOf: (iso) => clinicDateOf(new Date(iso), tz),
      visits: visits.map((v) => ({ id: v.id, at: new Date(v.starts_at).toISOString(), practitionerId: v.practitioner_id, patientId: v.patient_id, typeName: v.appointment_types?.name ?? null, valueCents: values.get(v.id), own: isOwn(v.patient_id, v.practitioner_id), bonoName: bonoOf.get(v.id) ?? null })),
      payments: payments.map((p) => ({ ...p, at: new Date(p.at).toISOString() })),
      seenBefore,
      sales: [...purchases.filter((p) => new Date(p.purchased_at) >= from && new Date(p.purchased_at) < to), ...memberships].map((s) => ({ cents: s.price_cents, soldBy: s.created_by })),
      plans: plansInMonth((plans.data ?? []) as never, history.data ?? [], month),
      employees,
      members: (members.data ?? []).map((m) => m.id),
      purchases: purchases.map((p) => ({ id: p.id, name: p.package_name, patientId: p.patient_id, priceCents: p.price_cents, purchasedAt: new Date(p.purchased_at).toISOString(), sessionsTotal: p.sessions_total, sessionsUsed: p.sessions_used, closed: p.is_closed, ...bonoPaid(p) })),
      sessionUses: uses.map((u) => ({ purchaseId: u.package_purchase_id, usedAt: new Date(u.used_at).toISOString(), cents: u.amount_cents })),
      previousReserve: before ? { cents: before.reserve.endCents, sessions: before.reserve.endSessions } : null,
      provisionPct: Number(account.data?.tax_provision_pct ?? 25),
    }),
  }
}
