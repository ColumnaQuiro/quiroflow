// Relative, not '~/utils/...'. This file is shared with the mobile app,
// where '~' is mobile/ -- so the alias resolved to mobile/utils/bonoOwed,
// which does not exist, and Xcode Cloud died on it. Nothing in CI compiles
// the mobile app, so the only signal was a red cloud build four days later.
import { bonoOwedCents } from '../utils/bonoOwed'
import { bonoRemainingValueCents } from '../utils/visitCharging'
import { bonoIsExpired, bonoLocalToday } from '../utils/bonoExpiry'
import { bonoDueCents, installmentPlanOf } from '../utils/bonoInstallments'
import type { BonoInstallmentPlan } from '../utils/bonoInstallments'
import { balanceCreditCentsOf, outstandingCentsOf, owedByInvoice, sharedBonoBalanceCentsOf, spendableCreditOf } from '../utils/owing'
import type { SharedBonoDrawRow } from '../utils/owing'

// What patient_ledger (20261111192200) answers: the rows the six selects
// below used to fetch one request each, and -- with p_detail -- the rows the
// Billing tab fetched in a dozen more. One request feeds both, so recording a
// payment reloads the patient's money once instead of twice. Every key holds
// raw rows; nothing in it is a figure.
interface LedgerPackageRow {
  id: string
  package_name: string
  sessions_total: number
  sessions_used: number
  price_cents: number
  purchased_at: string
  invoice_id: string | null
  owed_cents: number | null
  // Imported bono (PracticeHub id); utils/bonoOwed reads it.
  external_reference?: string | null
  installments: number | null
  installment_cents: number | null
  installment_amounts?: number[] | null
  is_closed: boolean
  // The first day it can no longer be used (20261214161824). Optional: a
  // database not yet migrated leaves it out.
  expires_at?: string | null
  // The bono's whole price was invoiced when it was sold, so a session from
  // it is charged nothing (utils/visitCharging.bonoVisitChargeCents).
  charged_at_purchase?: boolean
  /** The catalogue bono it was sold as; null for an imported or deleted one. */
  package_id?: string | null
  /** «Regalar bono»: when, by whom and why (20261226212838). */
  gifted_at?: string | null
  gifted_by_name?: string | null
  gift_reason?: string | null
}
export interface LedgerBonoPaymentRow {
  id: string
  invoice_id: string | null
  amount_cents: number
  method: string
  paid_at: string
  package_purchase_id: string | null
  external_reference: string | null
  purpose: string | null
  patient_id: string
  /** Charged through Stripe or GoCardless: it did happen. */
  processor?: boolean
  patients: { first_name: string; last_name: string | null } | null
}
export interface PatientLedger {
  invoices: { id: string; invoice_number: string; status: string; total_cents: number; created_at: string; is_refund: boolean; refunds_invoice_id: string | null; refunds_payment_id: string | null; appointment_id?: string | null }[]
  payments: { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; package_purchase_id: string | null; external_reference: string | null; purpose: string | null; created_by: string | null; stripe_payment_intent_id: string | null; team_members: { full_name: string | null } | null }[]
  account_credits: { id: string; amount_cents: number; reason: string | null; method: string | null; invoice_id: string | null; payment_id: string | null; created_at: string; external_reference: string | null; is_spend?: boolean }[]
  active_memberships: ActiveMembership[]
  /** Each bono with every payment linked to it, whoever's record it sits on. */
  package_purchases: (LedgerPackageRow & { payments: LedgerBonoPaymentRow[] })[]
  package_shares: { package_purchases: (LedgerPackageRow & { patients: { first_name: string; last_name: string | null } | null }) | null }[]
  /** get_my_shared_packages, when the shares table showed the caller nothing. */
  my_shared_packages: { id: string; package_name: string; sessions_total: number; sessions_used: number; price_cents: number; is_closed: boolean; owner_first_name: string; owner_last_name: string | null }[] | null
  /**
   * Paid visits on a shared bono where this patient is either side: they had
   * the visit, or the bono is theirs (20261205192418). Optional: a database
   * not yet migrated leaves it out, and the balance reads as it did before.
   */
  shared_bono_draws?: SharedBonoDrawLedgerRow[]
  // The Billing tab's own cards. Null unless the ledger was asked for in detail.
  line_items: { invoice_id: string; description: string; package_purchase_id?: string | null }[] | null
  // appointment_id, package_purchase_id and sessions_after from
  // 20261204191500: optional, as a database not yet migrated leaves them out.
  package_sessions: {
    id: string
    amount_cents: number
    used_at: string
    appointment_id?: string | null
    package_purchase_id?: string | null
    sessions_after?: number
    package_purchases: { package_name: string; sessions_total?: number; sessions_used?: number } | null
  }[] | null
  payment_schedules: { id: string; package_purchase_id: string | null; patient_membership_id: string | null; interval: string; interval_count: number; installments_total: number | null; installments_paid: number; status: string }[] | null
  stripe_payment_events: { id: string; payment_schedule_id: string; period_start: string; amount_cents: number; status: string }[] | null
  memberships: { id: string; membership_name: string; price_cents: number; status: string; started_at: string; billing_interval: string | null; billing_interval_count: number | null; memberships: { billing_interval: string; billing_interval_count: number } | null }[] | null
  membership_payments: { id: string; patient_membership_id: string; period_start: string; amount_cents: number; status: string }[] | null
  stripe_customers: { stripe_customer_id: string; default_payment_method_id: string | null }[] | null
}
export interface SharedBonoDrawLedgerRow extends SharedBonoDrawRow {
  invoice_id: string
  invoice_number: string
  created_at: string
  package_name: string | null
  /** The other side: the bono's owner on the visit's record, the visit's patient on the owner's. */
  other_patient: { first_name: string; last_name: string | null } | null
}
/** A load's outcome, for the one caller that shows the rows as well as the figures. */
export interface PatientLedgerLoad {
  ledger: PatientLedger | null
  error: { message: string } | null
}

interface ActiveMembership {
  id: string
  membership_name: string
  status: string
}
interface ActivePackage {
  id: string
  package_name: string
  sessions_total: number
  sessions_used: number
  price_cents: number
  // Both needed to work out what is still owed on the bono, which comes off
  // its remaining value in bonoValueCents. Absent on a shared package, which
  // is excluded from that sum anyway.
  invoice_id?: string | null
  owed_cents?: number | null
  // What is still owed on the bono (utils/bonoOwed), and how much of that is
  // due now (utils/bonoInstallments: a plazo not yet due is not a debt). The
  // same two figures the patient's Billing tab card reads, so the
  // appointment panel can say "EUR X owed" beside the bono without a second
  // request. Absent on a shared package: what it is owed is the owner's
  // business, and their record says it.
  owedCents?: number
  dueCents?: number
  shared?: boolean
  // Set only on a shared package (shared: true) -- whose bono this actually
  // is, so a beneficiary's own billing view can say "shared by X" instead of
  // looking like a package this patient bought themselves.
  ownerName?: string
  // See LedgerPackageRow -- what the buttons that use a session quote.
  charged_at_purchase?: boolean
  expires_at?: string | null
}

/** A receipt not marked paid, with what is really owed on it (utils/owing owedByInvoice): 0 when money on account covers it. */
export interface UnpaidReceipt {
  invoice_number: string
  created_at: string
  owedCents: number
}

interface FinancialState {
  loading: Ref<boolean>
  balanceCents: Ref<number>
  // What the patient owes right now, read off their unpaid invoices rather
  // than off the balance -- see utils/owing.ts. The balance answers how the
  // account stands; this answers whether to ask them for money, and the two
  // disagree wherever the money that settled a charge sits on somebody else's
  // row (a family bono) or on no invoice at all (a bono sale, every imported
  // PracticeHub payment).
  outstandingCents: Ref<number>
  // The receipts behind outstandingCents, oldest first; their owedCents add up
  // to it. Null until a load has succeeded.
  unpaidReceipts: Ref<UnpaidReceipt[] | null>
  creditLedgerCents: Ref<number>
  // Everything the patient has ever actually paid. Already summed here to
  // get balanceCents -- exposed because the Money tab's "Lifetime" figure is
  // exactly this number, and it was re-deriving it with its own invoices
  // query followed by a dependent payments query.
  lifetimeCents: Ref<number>
  // What the patient's unused bono sessions are worth, as money, net of what
  // is still owed on them. Since a bono visit stopped being a billing event
  // (0161), the sessions counter is the only record of remaining value --
  // there is no parallel credit balance to read it off any more. Staff still
  // need the figure in euros, because that is how PracticeHub shows it (its
  // `balance` column is the same sessions-left calculation) and how a patient
  // asks for it: "how much do I have left?". PracticeHub keeps the debt in a
  // second column (`package_balance`) rather than netting it off; here the
  // debt is netted off, because this figure feeds a single "available" pill
  // with nowhere to show a second number.
  bonoValueCents: Ref<number>
  // Loose account credit PLUS bono value: everything the patient can draw on.
  // A summary, not a second balance -- nothing spends from this figure, a
  // session still comes off its own counter and credit still off the ledger,
  // so showing it here cannot let the same value be spent twice.
  availableCents: Ref<number>
  // What a charge screen may offer as "credit on account" -- the ledger plus
  // money paid ahead of anything invoiced or committed to a bono. See
  // utils/owing spendableCreditOf. The ledger alone missed every imported
  // PracticeHub prepayment.
  spendableCreditCents: Ref<number>
  activeMembership: Ref<ActiveMembership | null>
  activePackages: Ref<ActivePackage[]>
  // Bonos whose date has come with sessions still on them: never offered, but
  // the checkout says so, with the way to extend one (20261214161824).
  expiredPackages: Ref<ActivePackage[]>
  // The patient's own bonos still owed, whether or not sessions are left.
  owingPackages: Ref<(ActivePackage & { owedCents: number; plan: BonoInstallmentPlan })[]>
  // Tracks whether a load has ever completed (or is in flight) for this id --
  // every call site (patient detail page, its sidebar, the Billing tab, the
  // calendar's appointment modal/hover card, mobile) used to trigger its own
  // onMounted(load), so opening a patient and then switching to its Billing
  // tab re-ran this same set of queries from scratch a second time even
  // though the first call's data was still fresh. Now onMounted only loads
  // once per id; refresh() (called after an actual write) still forces a
  // real reload.
  loaded: boolean
  inFlight: Promise<unknown> | null
  // A read was refused or broke, so the figures above are whatever the last
  // successful load left (zero on a first load) -- not this patient's money.
  loadError: Ref<boolean>
}

// Keyed by patient id and shared across every call site (patient detail page,
// its sidebar, the Billing tab, the calendar's appointment modal/hover card,
// mobile) -- without this each call created its own private refs, so e.g.
// recording a payment in the Billing tab refreshed only that tab's own copy
// and the sidebar's balance stayed stale until a full page reload.
const cache = new Map<string, FinancialState>()

function stateFor(id: string | null | undefined): FinancialState {
  const key = id || '__none__'
  let state = cache.get(key)
  if (!state) {
    state = {
      loading: ref(true),
      balanceCents: ref(0),
      outstandingCents: ref(0),
      unpaidReceipts: ref(null),
      creditLedgerCents: ref(0),
      lifetimeCents: ref(0),
      bonoValueCents: ref(0),
      availableCents: ref(0),
      spendableCreditCents: ref(0),
      activeMembership: ref(null),
      activePackages: ref([]),
      expiredPackages: ref([]),
      owingPackages: ref([]),
      loaded: false,
      inFlight: null,
      loadError: ref(false),
    }
    cache.set(key, state)
  }
  return state
}

// `manual`: the caller loads on mount itself, through refreshWithDetail(), so
// this must not start a second, plainer load of the same ledger beside it.
// Only the Billing tab does that; everywhere else leaves it off.
export function usePatientFinancialSummary(patientId: MaybeRefOrGetter<string>, opts: { manual?: boolean } = {}) {
  const supabase = useSupabaseClient()
  const id = computed(() => toValue(patientId))

  // A failed read is caught here, not thrown to the caller: the promise is
  // mostly nobody's to await (onMounted, a watcher), so a throw would be an
  // unhandled rejection, and it would fail every Cypress spec that stubs a
  // query to fail on purpose (patients/ledger-admits-a-failed-load). The
  // failed request is reported by utils/supabaseFailures.ts; this records
  // that the figures are not to be trusted.
  async function doLoad(currentId: string, detail: boolean): Promise<PatientLedgerLoad> {
    const state = stateFor(currentId)
    state.loading.value = true
    let result: PatientLedgerLoad
    try {
      // One request where there were six, and a seventh behind them. It fails
      // as a whole, which is what the six did between them: each threw rather
      // than let a refused read sum to a balance of zero (CLAUDE.md,
      // Migrations).
      const { data, error } = await supabase.rpc('patient_ledger' as never, { p_patient_id: currentId, p_detail: detail } as never)
      if (error) throw error
      const ledger = (data ?? {}) as unknown as PatientLedger
      applyLedger(state, currentId, ledger)
      state.loadError.value = false
      result = { ledger, error: null }
    } catch (e) {
      state.loadError.value = true
      result = { ledger: null, error: { message: (e as { message?: string } | null)?.message || String(e) } }
    }
    state.loading.value = false
    state.loaded = true
    return result
  }

  // The figures, from the ledger's rows. Everything below is the arithmetic
  // it always was; only where the rows come from changed.
  function applyLedger(state: FinancialState, currentId: string, ledger: PatientLedger) {
    const invoices = ledger.invoices ?? []
    const memberships = ledger.active_memberships ?? []
    const packages = ledger.package_purchases ?? []
    const credits = ledger.account_credits ?? []
    const payments = ledger.payments ?? []

    // payments carries its own patient_id since 0170, so this reads the
    // patient's money directly instead of joining through invoices. That is
    // not just tidier: an inner join to invoices drops every payment with no
    // invoice_id, and money on account -- which is most of what PracticeHub
    // holds for a bono patient -- has none. The invoice is still joined, but
    // only for the status the credit-on-void rule below needs, and left outer
    // so an unallocated payment survives it.
    // Void invoices are filtered in JS rather than in the query: bonoValueCents
    // below needs the bono's own sale invoice, and telling "no invoice"
    // apart from "an invoice that was voided" needs the status in hand.
    // The bono's payments come with it, whoever's record they were taken
    // on -- a shared bono's beneficiary pays towards it too (BONO_PAYMENTS_EMBED).

    // A 'credit' payment is not money and never was: it records a patient
    // directing account credit they already hold towards something (a bono,
    // a membership), and the euros it represents were counted once already,
    // when that credit came in. It used to be excluded only when its invoice
    // was void -- but most bonos and memberships raise no invoice at all
    // (0161, 0155), so a credit-method payment against one of THOSE was
    // still being counted as new money, every time.
    //
    // That is invisible for credit added through "Add Credit": the matching
    // account_credits row (20260916160000) has a payment_id and drops out of
    // balanceCreditCents below, so the spend's extra +paidCents and the
    // credit-being-spent's -balanceCreditCents cancel and the total is right
    // by accident. It stops being invisible the moment the credit being spent
    // was never its own account_credits row to begin with -- an imported
    // PracticeHub payment sitting on the account unallocated, which is the
    // normal shape for one (see 20260923094340). There the spend's
    // +paidCents has nothing of its own to cancel: one patient had EUR 240
    // of exactly that kind of credit, spent it on a Bono mantenimiento, and
    // the ledger came out EUR 240 ahead of itself -- the same "written down
    // twice" bug 20260916160000 fixed for adding credit, mirrored on the
    // spending side.
    //
    // Cash and card payments on a void invoice are still counted regardless
    // of method. There the money really was collected and the charge really
    // was cancelled, so the clinic really does owe it back and the resulting
    // credit is honest -- that is the case pages/billing/[id].vue now refuses
    // to create, and hiding it here would bury real over-collection instead
    // of surfacing it. Only 'credit' itself, unconditionally, is never money.
    const countablePayments = (payments ?? []).filter((p) => p.method !== 'credit')

    // Payments towards the patient's own bonos that were taken on someone
    // else's record -- a shared bono's beneficiary paying their part. They
    // count towards what the bono is owed, never towards this patient's money:
    // their own payments are `payments` above, so these are kept apart.
    const bonoPaymentsFromOthers = (packages ?? []).flatMap((p) => p.payments ?? []).filter((pay) => pay.patient_id !== currentId)
    // The columns this summary has always carried for a bono, named: the
    // ledger's rows hold a few more for the Billing tab's card.
    const liveInvoices = (invoices ?? []).filter((i) => i.status !== 'void')
    // What is still owed on one of the patient's own bonos -- read the way
    // the Billing tab's card and the Debtors report read it.
    const bonoPayments = [
      ...(payments ?? []).map((pay) => ({
        amount_cents: pay.amount_cents,
        invoice_id: pay.invoice_id,
        package_purchase_id: pay.package_purchase_id,
        external_reference: pay.external_reference,
        purpose: (pay as { purpose: string | null }).purpose,
      })),
      ...bonoPaymentsFromOthers,
    ]
    const owedOn = (p: LedgerPackageRow): number => {
      const saleInvoice = liveInvoices.find((i) => i.id === p.invoice_id)
      return bonoOwedCents({
        purchaseId: p.id,
        invoiceId: p.invoice_id ?? null,
        priceCents: p.price_cents,
        owedCents: p.owed_cents ?? null,
        bonoExternalReference: p.external_reference ?? null,
        invoice: saleInvoice ? { status: saleInvoice.status, total_cents: saleInvoice.total_cents } : null,
        payments: bonoPayments,
      })
    }
    const ownPackages = (packages ?? []).map((p) => {
      const owedCents = owedOn(p)
      return {
        id: p.id,
        package_name: p.package_name,
        sessions_total: p.sessions_total,
        sessions_used: p.sessions_used,
        charged_at_purchase: p.charged_at_purchase ?? false,
        price_cents: p.price_cents,
        invoice_id: p.invoice_id,
        owed_cents: p.owed_cents,
        is_closed: p.is_closed,
        expires_at: p.expires_at ?? null,
        purchased_at: p.purchased_at,
        owedCents,
        dueCents: bonoDueCents(owedCents, installmentPlanOf(p)),
        plan: installmentPlanOf(p),
      }
    })

    // Bonos with something still to pay, oldest first, used up or not: the
    // sessions may be gone and the money still owed.
    state.owingPackages.value = ownPackages.filter((p) => !p.is_closed && p.owedCents > 0).sort((a, b) => (a.purchased_at ?? '').localeCompare(b.purchased_at ?? ''))

    const paidCents = countablePayments.reduce((sum, p) => sum + p.amount_cents, 0)
    state.lifetimeCents.value = paidCents
    const invoicedCents = liveInvoices.reduce((sum, i) => sum + i.total_cents, 0)
    // The PracticeHub cutover wrote one negative entry per patient holding an
    // unused bono, to take that value off the balance -- PracticeHub carries a
    // bono as money on account, QuiroFlow carries it on the sessions counter,
    // and without the entry the same value would be counted in both places.
    //
    // It is a balance adjustment, not a reduction of spendable credit, and the
    // two are different things here: creditLedgerCents is what the patient can
    // actually draw on, and the balance pill adds it to the bono's value. Left
    // in, the entry cancelled most of the bono it was accounting for -- one
    // patient's 473 EUR of sessions rendered as "17.00 in bonos", and 99 of
    // 197 bono holders showed no pill at all.
    const cutoverAdjustmentCents = (credits ?? [])
      .filter((c) => (c as { external_reference: string | null }).external_reference?.startsWith('bono-cutover-'))
      .reduce((sum, c) => sum + c.amount_cents, 0)
    state.creditLedgerCents.value = (credits ?? [])
      .filter((c) => !(c as { external_reference: string | null }).external_reference?.startsWith('bono-cutover-'))
      .reduce((sum, c) => sum + c.amount_cents, 0)
    // The same credit rows again, minus the ones that restate a payment (a
    // top-up: the payment is already in paidCents) and the ones that spend
    // credit (beside a 'credit' payment, which is not money either, so the
    // spend moves nothing). The rule is utils/owing balanceCreditCentsOf, term
    // for term what patient_live_balances counts; the cutover entries are
    // filtered out here only because cutoverAdjustmentCents adds them on its
    // own line below.
    //
    // creditLedgerCents above keeps every row, spends included, because what
    // the patient can spend is a different question from what the clinic owes
    // them.
    const balanceCreditCents = balanceCreditCentsOf(
      (credits ?? []).filter((c) => !c.external_reference?.startsWith('bono-cutover-')),
    )
    // Positive = clinic owes the patient (credit), negative = patient owes the clinic --
    // matches the sign convention already used for patients.balance_cents elsewhere,
    // but computed live from invoices/payments rather than trusting that column, which
    // is only ever written at import time and never kept in sync afterward.
    //
    // A visit on a SHARED bono is charged to whoever had it but paid out of the
    // owner's money, so its value is moved from the owner to them -- the same
    // term patient_live_balances adds (utils/owing sharedBonoBalanceCentsOf).
    // Without it the owner read the relative's sessions as credit to spend.
    const sharedBonoCents = sharedBonoBalanceCentsOf(ledger.shared_bono_draws ?? [], currentId)
    state.balanceCents.value = paidCents - invoicedCents + balanceCreditCents + cutoverAdjustmentCents + sharedBonoCents
    // Every payment, credit included -- deliberately NOT countablePayments.
    // outstandingCentsOf needs both readings of a 'credit' payment and makes
    // the distinction itself: it settles the invoice it was applied to, so it
    // counts towards that invoice, while staying out of the money term because
    // it is not money arriving. Handing it the filtered list instead would
    // report a part-credit-settled invoice as wholly unpaid.
    state.outstandingCents.value = outstandingCentsOf(invoices ?? [], payments ?? [], packages ?? [])
    const owedOnReceipt = owedByInvoice(invoices, payments, packages)
    state.unpaidReceipts.value = invoices
      .filter((i) => owedOnReceipt.has(i.id))
      .map((i) => ({ invoice_number: i.invoice_number, created_at: i.created_at, owedCents: owedOnReceipt.get(i.id) ?? 0 }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))

    state.activeMembership.value = memberships?.[0] ?? null
    // Packages are pure session-count tracking (name, sessions left) -- the
    // money a package purchase is worth lives in the real credit ledger
    // (account_credits, folded into balanceCents above) as soon as it's
    // paid for, and gets spent for real (a payment + a matching negative
    // account_credits row) each time a session is used against it. There's
    // deliberately no separate "unallocated value" computed from price
    // pro-rated by sessions left -- that number never matched what the
    // patient actually paid, and didn't move in step with real spend.
    // Staff read the shares through the table; a patient cannot (it has only
    // a staff policy, and the bono is someone else's), so for them the read
    // above is empty and get_my_shared_packages answers instead -- only for
    // the patient themselves, with only the counters and the owner's name.
    // Both arrive in the ledger now: my_shared_packages is that RPC's answer,
    // asked for inside patient_ledger only when the shares table came back
    // empty -- the same condition the second request used to hang on.
    type ShareRow = { package_purchases: { id: string; package_name: string; sessions_total: number; sessions_used: number; price_cents: number; is_closed: boolean; expires_at?: string | null; charged_at_purchase?: boolean; purchased_at?: string; patients: { first_name: string; last_name: string | null } | null } | null }
    let shareRows: ShareRow[] = (ledger.package_shares ?? []).map((s) => ({
      package_purchases: s.package_purchases && {
        id: s.package_purchases.id,
        package_name: s.package_purchases.package_name,
        sessions_total: s.package_purchases.sessions_total,
        sessions_used: s.package_purchases.sessions_used,
        price_cents: s.package_purchases.price_cents,
        is_closed: s.package_purchases.is_closed,
        expires_at: s.package_purchases.expires_at ?? null,
        charged_at_purchase: s.package_purchases.charged_at_purchase ?? false,
        purchased_at: s.package_purchases.purchased_at,
        patients: s.package_purchases.patients,
      },
    }))
    if (shareRows.length === 0) {
      shareRows = (ledger.my_shared_packages ?? []).map(
        ({ owner_first_name, owner_last_name, ...p }) => ({ package_purchases: { ...p, patients: { first_name: owner_first_name, last_name: owner_last_name } } }),
      )
    }
    const sharedPackages = shareRows
      .map((s) => s.package_purchases)
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .map(({ patients: owner, ...p }) => ({
        ...p,
        shared: true,
        ownerName: owner ? fullNameOf(owner) : undefined,
      }))
    // Sessions left is not the only thing that makes a bono live: a bono
    // PracticeHub has closed keeps whatever was on its counter when it was
    // closed, and the importer brings it in that way on purpose, as history.
    // Counting it here offered its sessions to the calendar and its remaining
    // value to bonoValueCents below -- one patient's August bono, closed in
    // PracticeHub and re-issued in September, showed as a second live bono
    // worth 440 EUR they could draw on. See the is_closed migration.
    // Newest first, own and shared together (utils/bonoOrder.ts): a family
    // bono shared to them no longer trails after their own.
    // A bono whose date has come is closed by the database, but only at the
    // next run of close_expired_bonos after midnight: until then it is still
    // open there and expired here, and it is left out here too.
    const today = bonoLocalToday()
    state.activePackages.value = sortBonos(
      [...ownPackages, ...sharedPackages].filter((p) => !p.is_closed && !bonoIsExpired(p, today) && p.sessions_used < p.sessions_total),
    )
    state.expiredPackages.value = [...ownPackages, ...sharedPackages].filter((p) => bonoIsExpired(p, today) && p.sessions_used < p.sessions_total)

    // sessions_left x the bono's own per-session rate, with the same rounding
    // useSession() bills a visit at, so this figure and the session it pays for
    // can never disagree by a cent -- MINUS whatever is still owed on that
    // bono. Mirrors BillingTab.committedBonoCents.
    //
    // The subtraction is the whole point. Unused sessions exist whether or not
    // anyone has paid for them, so counting them gross says a patient can draw
    // on money they have not handed over: one patient put 150 EUR down on a
    // 528 EUR bono and the pill read "484 available" while the Debtors report,
    // reading the same purchase through utils/bonoOwed, listed them as owing
    // 378. Both numbers came out of this database on the same day. Net of the
    // debt they had 106 EUR -- which is exactly their balance, because 106 is
    // what they had actually paid beyond what they had been invoiced. Across the
    // account the gross figure overstated what patients could draw on by
    // 21,910 EUR on 86 bonos.
    //
    // Bonos shared FROM someone else are excluded: those sessions are the
    // owner's money, already labelled "Shared by" wherever they appear, and
    // counting them here would show the same euros on two patients at once.
    state.bonoValueCents.value = state.activePackages.value
      .filter((p) => !p.shared)
      .reduce((sum, p) => {
        const remainingCents = bonoRemainingValueCents(p)
        return sum + Math.max(0, remainingCents - (p.owedCents ?? 0))
      }, 0)
    state.availableCents.value = state.creditLedgerCents.value + state.bonoValueCents.value
    state.spendableCreditCents.value = spendableCreditOf({
      creditLedgerCents: state.creditLedgerCents.value,
      balanceCents: state.balanceCents.value,
      outstandingCents: state.outstandingCents.value,
      bonoValueCents: state.bonoValueCents.value,
    })
  }

  // Forces a fresh load regardless of cache state -- what every write
  // (recording a payment, applying credit, buying a package...) calls
  // afterward so the numbers actually reflect what just happened.
  function start(detail: boolean): Promise<PatientLedgerLoad> {
    const currentId = id.value
    if (!currentId) return Promise.resolve({ ledger: null, error: null })
    const state = stateFor(currentId)
    const promise = doLoad(currentId, detail).finally(() => {
      if (state.inFlight === promise) state.inFlight = null
    })
    state.inFlight = promise
    return promise
  }
  function refresh(): Promise<void> {
    return start(false).then(() => {})
  }
  // These figures are kept for the session. Told which receipts are unpaid by a
  // newer read, this reads them again only when the two disagree: somebody
  // charged this patient elsewhere since. While they agree it asks for nothing.
  function refreshIfStale(unpaidNumbers: string[]) {
    const { loading, unpaidReceipts } = stateFor(id.value)
    if (loading.value || !unpaidReceipts.value) return
    const known = unpaidReceipts.value.map((r) => r.invoice_number)
    if (known.sort().join('|') !== [...unpaidNumbers].sort().join('|')) void refresh()
  }
  // The same forced reload, asking for the Billing tab's rows as well and
  // handing the whole ledger back: the tab fills its cards from the response
  // that has just refreshed these figures, rather than fetching invoices,
  // payments, credits and bonos a second time for itself. The error comes
  // back too, because the tab shows it; the summary only records that there
  // was one.
  function refreshWithDetail(): Promise<PatientLedgerLoad> {
    return start(true)
  }

  // Mount-time load: reuses another call site's already-loaded (or
  // in-flight) data for the same id instead of re-querying, since this
  // composable is called independently from several places for the same
  // patient (see cache comment above).
  function loadIfNeeded() {
    const currentId = id.value
    if (!currentId) return
    const state = stateFor(currentId)
    if (state.loaded || state.inFlight) return
    refresh()
  }

  if (!opts.manual) onMounted(loadIfNeeded)
  watch(id, loadIfNeeded)

  return {
    loading: computed(() => stateFor(id.value).loading.value),
    balanceCents: computed(() => stateFor(id.value).balanceCents.value),
    outstandingCents: computed(() => stateFor(id.value).outstandingCents.value),
    unpaidReceipts: computed(() => stateFor(id.value).unpaidReceipts.value),
    creditLedgerCents: computed(() => stateFor(id.value).creditLedgerCents.value),
    lifetimeCents: computed(() => stateFor(id.value).lifetimeCents.value),
    bonoValueCents: computed(() => stateFor(id.value).bonoValueCents.value),
    availableCents: computed(() => stateFor(id.value).availableCents.value),
    spendableCreditCents: computed(() => stateFor(id.value).spendableCreditCents.value),
    activeMembership: computed(() => stateFor(id.value).activeMembership.value),
    activePackages: computed(() => stateFor(id.value).activePackages.value),
    owingPackages: computed(() => stateFor(id.value).owingPackages.value),
    expiredPackages: computed(() => stateFor(id.value).expiredPackages.value),
    loadError: computed(() => stateFor(id.value).loadError.value),
    refresh,
    refreshIfStale,
    refreshWithDetail,
  }
}
