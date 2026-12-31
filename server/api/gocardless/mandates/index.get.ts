import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { suggestMandatePatient, type MatchablePatient } from '~/utils/gocardlessMatch'
import { suggestPlanForSubscription, type ImportablePlan } from '~/utils/gocardlessSubscriptionImport'

// Settings > Import > GoCardless direct debits: every collectable mandate in
// the clinic's GoCardless account, whoever created it, with the patient it is
// matched to here or the one we suggest -- first by our own patient id on the
// GoCardless customer (written when a pair is made), then by email, phone and
// name (utils/gocardlessMatch.ts). GoCardless's partner checklist
// requires exactly this -- mandates set up outside the product must be
// importable, visible as matched or unmatched, and unmatchable.
//
// Also the subscriptions already running on each mandate. On a clinic coming
// from PracticeHub those are PracticeHub's, still collecting; QuiroFlow will
// not start its own on a mandate until they stop, or the patient pays twice.
// One can instead be synced -- booked here as a membership while it keeps
// collecting (gocardlessSubscriptionImport.ts) -- so each comes with the plan
// it most likely is, and the one it was synced as.
// If GoCardless will not show us another app's subscriptions, the answer says
// so (`otherSubscriptionsKnown: false`) instead of claiming there are none.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requirePermission(event, 'billing_config')
  setHeader(event, 'Cache-Control', 'no-store')
  const admin = serverSupabaseServiceRole<Database>(event)
  const request = await gocardlessForAccount(admin, teamMember.account_id)
  if (!request) throw createError({ statusCode: 409, statusMessage: 'GoCardless is not connected' })

  let mandates: GcMandate[]
  let customers: GcCustomer[]
  let bankAccounts: GcCustomerBankAccount[]
  try {
    ;[mandates, customers, bankAccounts] = await Promise.all([
      gocardlessListAll<GcMandate>(request, '/mandates', 'mandates', { status: 'pending_submission,submitted,active' }),
      gocardlessListAll<GcCustomer>(request, '/customers', 'customers'),
      gocardlessListAll<GcCustomerBankAccount>(request, '/customer_bank_accounts', 'customer_bank_accounts', { enabled: 'true' }),
    ])
  } catch (err) {
    if (err instanceof GoCardlessError && err.tokenGone) {
      await forgetGoCardlessConnection(admin, teamMember.account_id)
      throw createError({ statusCode: 409, statusMessage: 'GoCardless was disconnected from its own dashboard. Connect it again.' })
    }
    throw createError({ statusCode: 502, statusMessage: (err as Error).message })
  }

  let subscriptions: GcSubscription[] = []
  let otherSubscriptionsKnown = true
  try {
    subscriptions = await gocardlessListAll<GcSubscription>(request, '/subscriptions', 'subscriptions', { status: 'pending_customer_approval,customer_approval_denied,active,paused' })
  } catch (err) {
    console.error('[gocardless mandates] subscriptions not readable', (err as Error).message)
    otherSubscriptionsKnown = false
  }

  const [{ data: matched }, { data: patients }, { data: schedules }, { data: plans }] = await Promise.all([
    admin.from('patient_gocardless_mandates').select('gocardless_mandate_id, patient_id, matched_by, reference').eq('account_id', teamMember.account_id),
    admin.from('patients').select('id, first_name, last_name, email, phone_search').eq('account_id', teamMember.account_id).neq('status', 'archived'),
    admin
      .from('payment_schedules')
      .select('gocardless_subscription_id, origin, patient_memberships(membership_name)')
      .eq('account_id', teamMember.account_id)
      .not('gocardless_subscription_id', 'is', null),
    // The catalogue a synced subscription is booked as (gocardlessSubscriptionImport.ts).
    admin.from('memberships').select('id, name, price_cents, billing_interval, billing_interval_count').eq('account_id', teamMember.account_id).order('sort_order').order('name'),
  ])

  const customerById = new Map(customers.map((c) => [c.id, c]))
  const bankById = new Map(bankAccounts.map((b) => [b.id, b]))
  const matchedById = new Map((matched ?? []).map((m) => [m.gocardless_mandate_id, m]))
  const scheduleBySubscription = new Map((schedules ?? []).map((s) => [s.gocardless_subscription_id, s]))
  const planList = (plans ?? []) as ImportablePlan[]
  const patientList = (patients ?? []) as MatchablePatient[]
  const patientById = new Map(patientList.map((p) => [p.id, p]))

  // Pairs made before the mandate reference was kept (it is what the patient
  // sees on their bank statement, shown on their Money tab): fill it in now
  // that GoCardless has just told us. A handful of rows, once.
  const missingReference = mandates.filter((m) => m.reference && matchedById.get(m.id) && !matchedById.get(m.id)!.reference)
  await Promise.all(
    missingReference.map((m) =>
      admin.from('patient_gocardless_mandates').update({ reference: m.reference }).eq('account_id', teamMember.account_id).eq('gocardless_mandate_id', m.id),
    ),
  )

  return {
    otherSubscriptionsKnown,
    plans: planList.map((p) => ({ id: p.id, name: p.name, priceCents: p.price_cents, interval: p.billing_interval, intervalCount: p.billing_interval_count })),
    mandates: mandates.map((m) => {
      const customer = customerById.get(m.links.customer)
      const bank = bankById.get(m.links.customer_bank_account)
      const match = matchedById.get(m.id)
      const suggestion = !match && customer ? suggestMandatePatient(customer, patientList) : null
      const patientId = match?.patient_id ?? suggestion?.patientId ?? null
      const patient = patientId ? patientById.get(patientId) : null
      return {
        id: m.id,
        status: m.status,
        scheme: m.scheme,
        reference: m.reference,
        createdAt: m.created_at,
        nextPossibleChargeDate: m.next_possible_charge_date,
        customer: customer
          ? { name: [customer.given_name, customer.family_name].filter(Boolean).join(' ') || customer.company_name || '', email: customer.email }
          : null,
        bank: bank ? { name: bank.bank_name, ending: bank.account_number_ending } : null,
        matched: Boolean(match),
        patient: patient ? { id: patient.id, name: `${patient.first_name} ${patient.last_name ?? ''}`.trim() } : null,
        suggestedBy: match ? match.matched_by : (suggestion?.by ?? null),
        suggestedLoosely: !match && suggestion?.patientId ? Boolean(suggestion.loose) : false,
        ambiguous: suggestion && 'ambiguous' in suggestion ? suggestion.ambiguous : false,
        subscriptions: subscriptions
          .filter((s) => s.links.mandate === m.id)
          .map((s) => {
            const schedule = scheduleBySubscription.get(s.id)
            const synced = schedule?.origin === 'imported'
            return {
              id: s.id,
              name: s.name,
              status: s.status,
              amountCents: s.amount,
              intervalUnit: s.interval_unit,
              interval: s.interval,
              nextChargeDate: s.upcoming_payments?.[0]?.charge_date ?? null,
              // Created by QuiroFlow (the Billing tab).
              ours: Boolean(schedule) && !synced,
              // Another app's, booked here as this membership.
              syncedAs: synced ? ((schedule!.patient_memberships as { membership_name: string } | null)?.membership_name ?? '') : null,
              suggestedPlanId: schedule ? null : (suggestPlanForSubscription({ name: s.name, amountCents: s.amount, intervalUnit: s.interval_unit, interval: s.interval }, planList)?.planId ?? null),
            }
          }),
      }
    }),
  }
})
