import { formatMoney } from '../utils/money'
import type { UiMenuItemDef } from '../components/ui/Menu.vue'
import { correctionErrorText } from '../utils/corrections'
import { amountCorrectedText, bonoMoneyOf, facturaAnnulQuestionOf, giftBonoPayment } from '../utils/moneyCorrections'
import type { PatientsGiftBonoDialog } from '#components'
import { bonoCardExpiryNote, bonoExpiryButtonLabel, bonoIsExpired, bonoLocalToday, bonoUsable } from '../utils/bonoExpiry'
import { bonoOwedCents } from '../utils/bonoOwed'
import { bonoDueCents, bonoInstallmentLine, installmentPlanOf, type BonoOwedPosition } from '../utils/bonoInstallments'
import { settleInvoiceIfCovered } from '../utils/settleInvoice'
import { receiptRefusal } from '../utils/receiptNow'
import { appliedCreditNote, owedByInvoice, owedReceiptsOf, receiptCoveredElsewhereCents } from '../utils/owing'
import type { FacturaAnnulQuestion, FacturaPerson, FacturaRow } from '../types/patientFacturas'
import { cardExpiryText, cardLabelText } from '../utils/cardDetails'
import { isReceipt } from '../utils/paymentReceipts'
import { onAccountShareCents, paymentRefundableCents, refundedAgainstInvoiceCents, type RefundInvoice } from '../utils/paymentRefund'
import { facturaBehindRefund, writeRefund } from '../utils/recordRefund'
import { bonoAfterRefund, bonoRefundAmountValid, bonoRefundChargeCorrectionCents, bonoRefundPlan, type BonoRefundMode, type BonoRefundPlan, type BonoRefundUpdate } from '../utils/bonoRefund'
import { chargeBonoVisit } from '../utils/bonoVisitInvoice'
import type { LedgerPackageSession } from '../utils/ledgerBonoVisits'
import type { SharedBonoDrawLedgerRow } from '../composables/usePatientFinancialSummary'
import { bonoNextSessionCents, bonoRemainingValueCents } from '../utils/visitCharging'
import { loadUnloggedVisits, type BookedVisit, type CoveredVisit, type LogSessionChoice, type UnloggedVisit } from '../utils/unloggedVisits'
import type { InvoiceRow, PackagePurchaseRow, PatientMembershipRow, MembershipPaymentRow, StripeCustomerRow, PaymentScheduleRow, StripeEventRow, LedgerPaymentRow, OtherBonoPaymentRow, LedgerCreditRow } from '../types/patientBilling'

// Everything behind a patient's Billing tab that is not its layout: the
// ledger, the bonos, memberships and card it reads (patient_ledger, one
// request), the figures worked out of them, and every write staff make there.
// It lived inside components/patients/BillingTab.vue; the app's Pagos tab
// (mobile/components/PatientMoneyDetail.vue) needs the same rules and the same
// write sequences, and money must not have two copies of either.
//
// `props` is read on every use, so the caller passes its own reactive props.
// Nothing is loaded until the caller asks (loadAll, loadFacturas).
export function usePatientBilling(props: { readonly patientId: string }) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const { can } = usePermission()
  // packages_edit ("Sell and edit bonos and memberships"): selling one, drawing
  // or sharing its sessions, voiding it, and running a membership. These used
  // to answer to billing_config alone -- the Settings permission for the bono
  // CATALOGUE -- because that is what the database policies asked for. Both
  // now grant it (20260925074722), so an admin who could do this keeps it and a
  // receptionist can be given it without the catalogue and Stripe settings.
  const canManagePackages = computed(() => can('packages_edit') || can('billing_config'))
  // Taking money -- Take payment, Add credit, Apply credit -- writes a
  // `payments` row, and RLS ("staff write payments", 0170) only allows that
  // with payments_allocate. These were offered on billing_access alone, so the
  // seeded Practitioner role (billing_access yes, payments_allocate no) was
  // shown them and then refused by the database, with nothing on screen to
  // say so.
  const canTakePayments = computed(() => can('payments_allocate'))

  const { fire } = useAutomations()
  const t = useT()
  const today = useClinicToday()
  const { formatShortDate, formatShortDateYear } = useDates()

  // outstandingCents is what "Owed now" shows. It was computed here as
  // -balanceCents, which made this one card contradict itself: it printed
  // "174,00 EUR" directly above "Nothing outstanding.", because oldestUnpaid
  // below was already reading invoice status while the figure above it was
  // reading paid-minus-invoiced. See utils/owing.ts.
  //
  // manual + refreshWithDetail: this tab and that summary read the same
  // invoices, payments, credits and bonos, and used to fetch them once each --
  // on opening, and again after every payment. One patient_ledger request now
  // answers both (fetchLedger), so the summary is told not to start its own.
  const { balanceCents, outstandingCents, creditLedgerCents, spendableCreditCents, lifetimeCents, refresh: refreshCreditSummary, refreshWithDetail } =
    usePatientFinancialSummary(() => props.patientId, { manual: true })
  const { issueRectificativa } = useFacturas()
  const { ensureLoaded: ensurePaymentMethodsLoaded, labelFor: methodName } = usePaymentMethods()

  // The documents the patient has actually been given, as opposed to the charges
  // that drive their balance. Kept as its own list rather than mixed into the
  // ledger: one is a fiscal record and the other is arithmetic, and the whole
  // point of separating them was that conflating the two is what caused the
  // confusion in the first place.
  const facturas = ref<FacturaRow[]>([])

  /** Who the facturas in a tutor's name are for, by patient id. */
  const addresseeById = ref(new Map<string, FacturaPerson>())
  // Who a logged session belongs to when it has to invent the visit.
  const patientDefaultPractitionerId = ref<string | null>(null)
  const facturaPatient = ref<FacturaPerson | null>(null)

  // One request (patient_facturas) for what was three, the third waiting on
  // the second: the patient's NIF and usual practitioner, their facturas, and
  // whoever the ones in a tutor's name are addressed to.
  async function loadFacturas() {
    const { data } = await supabase.rpc('patient_facturas' as never, { p_patient_id: props.patientId } as never)
    const found = (data ?? {}) as unknown as {
      patient: (FacturaPerson & { default_practitioner_id: string | null }) | null
      facturas: FacturaRow[] | null
      addressees: (FacturaPerson & { id: string })[] | null
    }
    facturaPatient.value = found.patient
    patientDefaultPractitionerId.value = found.patient?.default_practitioner_id ?? null
    // A clinic in the US issues none (utils/facturaRegion.ts); one issued in a
    // test before it was set to the US stays in the series, out of sight.
    facturas.value = store.region === 'us' ? [] : (found.facturas ?? [])
    // Whoever the facturas in a tutor's name are addressed to: their name for
    // the list, their NIF for the warning below.
    addresseeById.value = new Map((found.addressees ?? []).map((p) => [p.id, p]))
  }

  // What a correction is worked out from (utils/moneyCorrections, shared with
  // the app): the ledger is here, so is the refund an annulment may record.
  const moneyLedger = computed(() => ({
    invoices: invoices.value,
    payments: ledgerPayments.value,
    creditPaymentIds: new Set(ledgerCredits.value.map((c) => c.payment_id).filter((id): id is string => !!id)),
    gocardlessPaymentIds: gocardlessPaymentIds.value,
    facturas: facturas.value,
  }))
  const facturaAnnulQuestion = (f: FacturaRow) => facturaAnnulQuestionOf(f, moneyLedger.value)
  const refundFactura = (q: FacturaAnnulQuestion, method: string, reason: string) => createRefund(q.pay.invoice_id, q.pay.id, q.refundableCents, reason, method)
  const onFacturasChanged = () => Promise.all([loadAll(), loadFacturas()])

  const { ensureLoaded: ensureBillingTemplatesLoaded, packageTemplates } = useBillingTemplates()
  // "Sell product" only for a clinic that sells products (Settings > Products).
  // Most never set one up, and a button beside Cobrar that opened onto an empty
  // catalogue was where the front desk went looking for "sell a bono".
  const hasProducts = ref(false)
  async function loadHasProducts() {
    const { count } = await supabase.from('services_products').select('id', { count: 'exact', head: true }).eq('kind', 'product')
    hasProducts.value = (count ?? 0) > 0
  }

  // A gift voucher redeemed here (PatientsRedeemGiftVoucher) is a payment, a
  // credit row or a bono, and a factura: everything this tab shows moves.
  async function onMoneyAdded() {
    await Promise.all([loadAll(), loadFacturas()])
  }

  // What is really owed on each unpaid receipt (utils/owing owedByInvoice), and
  // how much of a receipt money naming no receipt has already paid
  // (receiptCoveredElsewhereCents): what collecting or writing one off settles.
  const owedOnReceipt = computed(() => owedByInvoice(invoices.value, ledgerPayments.value, purchases.value))
  function coveredElsewhereCents(invoiceId: string): number {
    return receiptCoveredElsewhereCents(invoices.value.find((i) => i.id === invoiceId), ledgerPayments.value, owedOnReceipt.value.get(invoiceId))
  }

  const removingCard = ref(false)
  const { showToast } = useToast()

  // One question at a time, asked in UiConfirmDialog rather than confirm():
  // the browser's box has its own language, no dark mode and no room for the
  // consequence. `run` is everything the action did once confirm() said yes;
  // the dialog stays up, busy, until it finishes, so it cannot be fired twice.
  interface PendingAsk {
    title: string
    body: string[]
    /** The method and day of the money it acts on: the app says them, its list shows less than the web's. */
    detail?: string
    confirmLabel: string
    tone: 'danger' | 'neutral'
    run: () => Promise<void>
  }
  const pendingAsk = ref<PendingAsk | null>(null)
  const askBusy = ref(false)
  async function answerAsk() {
    const ask = pendingAsk.value
    if (!ask || askBusy.value) return
    askBusy.value = true
    try {
      await ask.run()
    } finally {
      askBusy.value = false
      pendingAsk.value = null
    }
  }

  // A Stripe-hosted page where the patient types their own card. The web copies
  // the address; the app shares it or opens it in the system browser.
  async function createCardLink(): Promise<string> {
    const { url } = await useStaffFetch<{ url: string }>('/api/stripe/create-card-link', { method: 'POST', body: { patientId: props.patientId } })
    return url
  }
  function removeCard() {
    pendingAsk.value = {
      title: t('Remove this patient’s saved card?', '¿Eliminar la tarjeta guardada de este paciente?'),
      body: [t('Card charges and autopay can’t run without one.', 'Sin tarjeta no se pueden hacer cobros con tarjeta ni pagos automáticos.')],
      confirmLabel: t('Remove card', 'Eliminar tarjeta'),
      tone: 'danger',
      run: removeCardNow,
    }
  }
  async function removeCardNow() {
    removingCard.value = true
    try {
      await useStaffFetch('/api/stripe/remove-card', { method: 'POST', body: { patientId: props.patientId } })
      showToast(t('Card removed', 'Tarjeta eliminada'))
      await loadAll()
    } catch (err: any) {
      showToast(err?.data?.statusMessage ?? t('The card could not be removed. Try again.', 'No se pudo eliminar la tarjeta. Inténtalo de nuevo.'), 'error')
    } finally {
      removingCard.value = false
    }
  }
  const stripeCustomer = ref<StripeCustomerRow | null>(null)
  const schedules = ref<PaymentScheduleRow[]>([])
  const stripeEvents = ref<StripeEventRow[]>([])
  // Which bono or membership has its autopay form open
  // (PatientsBonoAutopayForm, PatientsMembershipAutopayForm): one at a time.
  const autopayFormFor = ref<string | null>(null)

  const invoices = ref<InvoiceRow[]>([])
  const lineItemDescriptions = ref<Record<string, string[]>>({})
  const loadedPayments = ref<LedgerPaymentRow[]>([])
  // Payments Stripe or GoCardless collected (loadDirectDebit). An autopay
  // instalment can carry only its Stripe invoice, which the ledger does not
  // bring, so they are marked here: what they say is a fact, not a correction
  // somebody can make.
  const processorPaymentIds = ref<ReadonlySet<string>>(new Set())
  const ledgerPayments = computed<LedgerPaymentRow[]>(() => loadedPayments.value.map((p) => (processorPaymentIds.value.has(p.id) ? { ...p, processor: true } : p)))
  const otherBonoPayments = ref<OtherBonoPaymentRow[]>([])
  const ledgerCredits = ref<LedgerCreditRow[]>([])
  // Visits drawn from a package. Read alongside the ledger rather than with the
  // packages panel: the panel answers "how many left", this answers "which
  // visits went through it", which is what the ledger is for.
  const ledgerPackageSessions = ref<LedgerPackageSession[]>([])
  // For each receipt, the bono each of its lines draws on (null for a line that
  // draws on none): a receipt is a session's own charge only when every line is
  // that session's bono -- see AccountLedger's pairing.
  const lineItemBonoIds = ref<Record<string, (string | null)[]>>({})
  // Visits on a shared bono where this patient had the visit or owns the bono:
  // the ledger says whose bono paid, or whose visit used theirs up.
  const ledgerSharedBonoDraws = ref<SharedBonoDrawLedgerRow[]>([])
  // One flag per card (Account Ledger, Packages/bonos, Memberships). They were
  // kept apart so each card could swap in as its own queries resolved; all
  // three now arrive in one response (fetchLedger) and flip together.
  const ledgerLoading = ref(true)
  // Set when any of the ledger's own queries came back with an error. Without
  // it a failed load is indistinguishable from a patient who has never been
  // charged: every one of those queries used to be coalesced with `?? []`, so
  // PostgREST refusing the whole select -- a column the deployed code names and
  // the database does not have, a policy that denies the row -- rendered as
  // "No transactions yet" over a patient with money on their account. See
  // fetchLedger().
  const ledgerError = ref('')
  const packagesLoading = ref(true)
  const membershipsLoading = ref(true)

  const purchases = ref<PackagePurchaseRow[]>([])
  const patientMemberships = ref<PatientMembershipRow[]>([])
  const membershipPayments = ref<MembershipPaymentRow[]>([])

  // One request for the whole tab -- the ledger, the bonos, the memberships and
  // the saved card -- and the same response refreshes the summary figures above
  // them (usePatientFinancialSummary.refreshWithDetail, patient_ledger). They
  // were about fifteen requests here and seven more there, most of them for the
  // same four tables, and every payment repeated the lot.
  //
  // Fetches, and returns the assignment rather than doing it, so everything a
  // figure is read from lands in the same tick: a bono's owed amount reads both
  // the bono and the ledger's payments, and landed one at a time a bono just
  // sold would show its full price owed until the payment for it arrived.
  async function fetchLedger(): Promise<() => void> {
    const { ledger, error } = await refreshWithDetail()

    // Every one of the ledger's queries used to be read as `data ?? []`, which
    // throws the error away and leaves an empty array that reads exactly like a
    // patient with nothing on their account. That is the wrong default for
    // money: the invoices query alone failing (because the code named
    // invoices.refunds_payment_id against a database that did not have that
    // column yet) dropped every CHARGE from the ledger while the payments
    // against those charges still rendered, and the running balance was
    // recomputed from what was left -- a confident, wrong figure with nothing
    // on screen to say a query had failed. A ledger missing a row is worse
    // than a ledger that admits it could not load. One request cannot half
    // fail, so that now holds for the bono and membership cards as well: they
    // keep what they had (their skeletons, on a first load) rather than
    // rendering "none" beside a ledger that says it did not load.
    if (error || !ledger) {
      return () => {
        if (error) ledgerError.value = error.message
        ledgerLoading.value = false
      }
    }

    return () => {
      ledgerError.value = ''
      invoices.value = ledger.invoices ?? []
      const byInvoice: Record<string, string[]> = {}
      const bonoIdsByInvoice: Record<string, (string | null)[]> = {}
      for (const l of ledger.line_items ?? []) {
        ;(byInvoice[l.invoice_id] ??= []).push(l.description)
        ;(bonoIdsByInvoice[l.invoice_id] ??= []).push(l.package_purchase_id ?? null)
      }
      lineItemDescriptions.value = byInvoice
      lineItemBonoIds.value = bonoIdsByInvoice
      // By patient, not through their invoices -- an inner join to invoices
      // would hide every payment with no invoice_id, and money on account has
      // none. invoice_id is still there: it is how the ledger below matches a
      // payment to the charge it settled, and it is simply null when it settled
      // nothing in particular. Whoever recorded it comes embedded rather than
      // resolved from a team-members list: there isn't one in the store, and a
      // payment can name someone who has since been removed from the team.
      loadedPayments.value = ledger.payments ?? []
      ledgerCredits.value = ledger.account_credits ?? []
      ledgerSharedBonoDraws.value = ledger.shared_bono_draws ?? []
      ledgerPackageSessions.value = (ledger.package_sessions ?? []).map((r) => ({
        id: r.id,
        amount_cents: r.amount_cents,
        used_at: r.used_at,
        package_name: r.package_purchases?.package_name ?? null,
        appointment_id: r.appointment_id ?? null,
        package_purchase_id: r.package_purchase_id ?? null,
        sessions_total: r.package_purchases?.sessions_total ?? null,
        sessions_used: r.package_purchases?.sessions_used ?? null,
        sessions_after: r.sessions_after ?? null,
      }))
      ledgerLoading.value = false

      // A patient's own "Packages / bonos" card previously only ever showed
      // bonos THEY bought -- a bono shared to them (package_purchase_shares)
      // never appeared here at all, even though this same card is exactly
      // where a front-desk staff member would look to use a session from it.
      //
      // A bono shared between two people is paid by either of them, and the front
      // desk records each payment on whoever handed it over. Every one of those is
      // linked to the bono, but the ledger above reads only THIS patient's
      // payments -- so a couple's family bono, 60 EUR from each and 600 more from
      // one, read "660 paid" on the owner's card where 720 had been paid. The
      // bono's payments are therefore read through the bono itself, and the ones
      // on another patient's record are kept here, beside the ledger rather than
      // in it: they settle the bono, but they are not this patient's money.
      // Only the owner's card shows what a bono has been paid, so only their own
      // bonos need it.
      const pkgPurchases = ledger.package_purchases ?? []
      const fromOthers = pkgPurchases.flatMap((p) => p.payments ?? []).filter((pay) => pay.patient_id !== props.patientId)
      const ownPurchases = pkgPurchases.map(({ payments: _payments, ...p }) => p)
      const sharedPurchases = (ledger.package_shares ?? [])
        .map((s) => s.package_purchases)
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .map(({ patients: owner, ...p }) => ({
          ...p,
          shared: true,
          ownerName: owner ? fullNameOf(owner) : undefined,
        }))
      const scheduleRows = ledger.payment_schedules ?? []
      // In use first, then the rest, own and shared together (utils/bonoOrder.ts).
      purchases.value = sortBonos([...ownPurchases, ...sharedPurchases])
      otherBonoPayments.value = fromOthers
      schedules.value = scheduleRows
      if (scheduleRows.length > 0) stripeEvents.value = ledger.stripe_payment_events ?? []
      packagesLoading.value = false

      patientMemberships.value = ledger.memberships ?? []
      membershipPayments.value = ledger.membership_payments ?? []
      membershipsLoading.value = false

      // One row or none, as the maybeSingle() this replaces answered: two rows
      // were an error there, and read as no card.
      const customers = ledger.stripe_customers ?? []
      stripeCustomer.value = customers.length === 1 ? customers[0]! : null
    }
  }

  let loadedOnce = false
  async function loadAll({ silent = loadedOnce }: { silent?: boolean } = {}) {
    loadedOnce = true
    // Callers that mutate data (recording a payment, selling a package,
    // activating a membership...) `await loadAll()` and expect everything back
    // in sync afterward -- the summary figures included, which arrive in the
    // same response. After a write the cards already hold the previous answer,
    // so they keep it on screen until the new one is in rather than flashing
    // back to skeletons.
    if (!silent) {
      ledgerLoading.value = true
      ledgerError.value = ''
      packagesLoading.value = true
      membershipsLoading.value = true
    }
    await Promise.all([fetchLedger().then((apply) => apply()), ensureBillingTemplatesLoaded(), loadUnlogged(), loadDirectDebit()])
  }

  // --- Direct debit (GoCardless, server/api/gocardless/*) ---
  //
  // Read beside the ledger rather than through it: patient_ledger names the
  // columns it returns and knows nothing of providers. Three small selects, all
  // RLS-scoped to what this member may see.
  const gocardlessConnected = ref(false)
  const mandates = ref<{ gocardless_mandate_id: string; status: string; bank_name: string | null; account_number_ending: string | null; reference: string | null }[]>([])
  const scheduleProviders = ref<Record<string, string>>({})
  const directDebitCharges = ref<Record<string, number>>({})
  // The newest sign-up link still out and unsigned, if any.
  const pendingDdLink = ref<{ created_at: string } | null>(null)
  // Payments GoCardless collected, by our payment id, with GoCardless's own
  // (PM…): their refund goes back through GoCardless, and the ledger shows the
  // PM id so the desk can find the collection in GoCardless.
  const gocardlessPaymentRefs = ref<Record<string, string>>({})
  const gocardlessPaymentIds = computed(() => Object.keys(gocardlessPaymentRefs.value))
  // When each direct-debit schedule is next collected, from GoCardless
  // (server/api/gocardless/subscriptions/upcoming). Empty until it answers.
  const directDebitNextCharge = ref<Record<string, string | null>>({})
  async function loadDirectDebit(synced = false) {
    const [{ data: account }, { data: mandateRows }, { data: providerRows }, { data: linkRows }, { data: processorPayments }] = await Promise.all([
      supabase.from('accounts').select('gocardless_organisation_id').eq('id', store.accountId!).maybeSingle(),
      supabase.from('patient_gocardless_mandates').select('gocardless_mandate_id, status, bank_name, account_number_ending, reference').eq('patient_id', props.patientId),
      supabase.from('payment_schedules').select('id, provider, status').eq('patient_id', props.patientId),
      supabase.from('gocardless_billing_requests').select('created_at').eq('patient_id', props.patientId).eq('status', 'pending').order('created_at', { ascending: false }).limit(1),
      supabase.from('payments').select('id, gocardless_payment_id').eq('patient_id', props.patientId).or('gocardless_payment_id.not.is.null,stripe_invoice_id.not.is.null'),
    ])
    gocardlessConnected.value = Boolean(account?.gocardless_organisation_id)
    mandates.value = mandateRows ?? []
    pendingDdLink.value = linkRows?.[0] ?? null
    // Left alone when nothing changed: a new set is a new ledger to whoever
    // watches it (the app's home widget).
    const ids = (processorPayments ?? []).map((p) => p.id)
    if (ids.length !== processorPaymentIds.value.size || ids.some((id) => !processorPaymentIds.value.has(id))) processorPaymentIds.value = new Set(ids)
    gocardlessPaymentRefs.value = Object.fromEntries((processorPayments ?? []).flatMap((p) => (p.gocardless_payment_id ? [[p.id, p.gocardless_payment_id]] : [])))
    // A link out may have been signed since: the patient is often still at the
    // desk, ahead of GoCardless's webhook. Ask once, and reload if it was.
    if (pendingDdLink.value && gocardlessConnected.value && !synced) {
      useStaffFetch<{ changed: boolean }>('/api/gocardless/mandates/request-sync', { method: 'POST', body: { patientId: props.patientId } })
        .then((r) => (r.changed ? loadDirectDebit(true) : undefined))
        .catch(() => {})
    }
    scheduleProviders.value = Object.fromEntries((providerRows ?? []).map((r) => [r.id, r.provider]))
    const gcIds = (providerRows ?? []).filter((r) => r.provider === 'gocardless').map((r) => r.id)
    if (gocardlessConnected.value && (providerRows ?? []).some((r) => r.provider === 'gocardless' && (r.status === 'active' || r.status === 'past_due'))) {
      useStaffFetch<{ next: Record<string, string | null> }>('/api/gocardless/subscriptions/upcoming', { query: { patientId: props.patientId } })
        .then((r) => (directDebitNextCharge.value = r.next))
        .catch(() => (directDebitNextCharge.value = {}))
    } else {
      directDebitNextCharge.value = {}
    }
    if (gcIds.length) {
      const { data: events } = await supabase.from('gocardless_payment_events').select('payment_schedule_id').in('payment_schedule_id', gcIds).eq('action', 'confirmed')
      const counts: Record<string, number> = {}
      for (const e of events ?? []) if (e.payment_schedule_id) counts[e.payment_schedule_id] = (counts[e.payment_schedule_id] ?? 0) + 1
      directDebitCharges.value = counts
    } else {
      directDebitCharges.value = {}
    }
  }
  // The mandate a membership would be collected on: one that can still collect.
  const usableMandate = computed(() => mandates.value.find((m) => ['active', 'submitted', 'pending_submission'].includes(m.status)) ?? null)
  const mandateLabel = computed(() => {
    const m = usableMandate.value ?? mandates.value[0]
    if (!m) return null
    return `${m.bank_name ?? t('Bank account', 'Cuenta bancaria')}${m.account_number_ending ? ` ••${m.account_number_ending}` : ''}`
  })

  // A NEW mandate: a GoCardless sign-up link (PatientsDirectDebitLink), offered
  // only while they have no mandate that can collect -- a second one would be a
  // second mandate.
  const canSendDirectDebitLink = computed(() => gocardlessConnected.value && can('billing_config') && !usableMandate.value)

  // AccountLedger's own transfer-credit action mutates account_credits
  // directly (it's not routed through any of this file's write functions),
  // so it needs both the summary strip and the ledger's payments/credits
  // refreshed afterward.
  async function onLedgerCreditsChanged() {
    await loadAll()
  }
  const sendingInvoiceId = ref('')
  const sendResultInvoiceId = ref('')
  const sendResultMessage = ref('')
  async function sendInvoiceEmail(invoiceId: string) {
    sendingInvoiceId.value = invoiceId
    sendResultInvoiceId.value = ''
    try {
      await useStaffFetch(`/api/invoices/${invoiceId}/send`, { method: 'POST' })
      sendResultMessage.value = t('Sent', 'Enviado')
    } catch (e: any) {
      sendResultMessage.value = e?.data?.message ?? t('Failed to send', 'No se pudo enviar')
    }
    sendingInvoiceId.value = ''
    sendResultInvoiceId.value = invoiceId
    setTimeout(() => {
      if (sendResultInvoiceId.value === invoiceId) sendResultInvoiceId.value = ''
    }, 3000)
  }

  // Deleting a receipt removes the receipt and its own lines, and nothing else.
  //
  // It used to say it removed the payments recorded against it too. Since 0170
  // payments.invoice_id is ON DELETE SET NULL, so it did not: the payments
  // survived as unallocated money on account while the charge they settled
  // vanished -- the patient's balance moved by the whole receipt, with nothing
  // on screen to say why. So a receipt with payments is not deleted here at all:
  // each payment is removed (recorded in error) or refunded (money went back)
  // first, which are the two instruments that say what actually happened. That
  // also covers facturas, which belong to payments: a receipt with none has no
  // factura behind it.
  //
  // The intended use is unchanged -- a charge raised in error, deleted outright
  // and raised again correctly.
  async function deleteInvoice(invoice: InvoiceRow) {
    // Read now, not from the ledger on screen: another till may have taken a
    // payment against it since this tab loaded.
    const { data: paid, error: paidError } = await supabase.from('payments').select('id').eq('invoice_id', invoice.id).limit(1)
    if (paidError) {
      showToast(paidError.message, 'error')
      return
    }
    if ((paid ?? []).length > 0) {
      showToast(
        t(
          `${invoice.invoice_number} has payments recorded against it, so it cannot be deleted. Remove each payment if it was recorded in error, or refund it if money went back, then delete the receipt.`,
          `${invoice.invoice_number} tiene pagos registrados, así que no se puede eliminar. Elimina cada pago si se registró por error, o reembólsalo si se devolvió el dinero, y después elimina el recibo.`,
        ),
        'error',
        10000,
      )
      // The ledger on screen may still show it unpaid.
      await loadAll()
      return
    }
    pendingAsk.value = {
      title: t(`Delete receipt ${invoice.invoice_number} (${formatMoney(invoice.total_cents)})?`, `¿Eliminar el recibo ${invoice.invoice_number} (${formatMoney(invoice.total_cents)})?`),
      body: [
        t(
          "It has no payments; the charge and its lines are removed from the patient's account. This can't be undone.",
          'No tiene pagos; el cargo y sus líneas se eliminan de la cuenta del paciente. Esta acción no se puede deshacer.',
        ),
      ],
      confirmLabel: t('Delete receipt', 'Eliminar recibo'),
      tone: 'danger',
      run: () => deleteInvoiceNow(invoice),
    }
  }
  async function deleteInvoiceNow(invoice: InvoiceRow) {
    // Checked, and checked for a row: a policy refuses a delete by matching
    // nothing rather than by erroring.
    const { data: deleted, error } = await supabase.from('invoices').delete().eq('id', invoice.id).select('id')
    if (error || !deleted?.length) {
      showToast(t('This receipt was not deleted. Try again, or check your role allows deleting receipts.', 'No se ha eliminado este recibo. Inténtalo de nuevo, o comprueba que tu rol permite eliminar recibos.') + (error?.message ? ` (${error.message})` : ''), 'error')
      return
    }
    await Promise.all([loadAll(), loadFacturas()])
  }

  // Settles an invoice's remaining balance without collecting money -- same
  // paidCents->status flip every other payment path already uses, just
  // tagged 'write_off' so the ledger can label it honestly.
  // -- Remove a payment recorded in error. Deletes the payment row and reopens
  // the invoice if it is no longer covered, so the visit can be billed again
  // (typically because it should have been drawn from a bono rather than taken
  // as cash). Bookkeeping only: no money moves, which is why this is a delete
  // rather than a refund -- a refund records that cash went back to the
  // patient, and here it never left in the first place.
  // Corrects how a payment came in, without touching anything else about it.
  // The payments_method_change trigger refuses a Stripe charge, credit and
  // write-offs and logs the change to audit_logs; the error shown here is its
  // message when it refuses.
  async function changePaymentMethod(paymentId: string, method: string) {
    const { data, error } = await supabase.from('payments').update({ method }).eq('id', paymentId).select('id')
    if (error) {
      showToast(error.message, 'error')
      return
    }
    // RLS refuses an update by matching nothing, not by erroring.
    if (!data?.length) {
      showToast(t('This payment could not be changed', 'No se pudo cambiar este pago'), 'error')
      return
    }
    showToast(t('Payment method changed', 'Método de pago cambiado'))
    await loadAll()
  }

  // Corrects a payment recorded with the wrong amount, and its factura with
  // it: correct_payment_amount() issues a rectificativa for the difference in
  // the same transaction, so the payment and the fiscal record cannot end up
  // saying different things. The amount of a payment with a factura can no
  // longer be changed any other way (payments_amount_change).
  const correctingAmount = ref<{ paymentId: string; currentCents: number; hasFactura: boolean; bono: { name: string; priceCents: number; owedCents: number; priceEditable: boolean } | null } | null>(null)
  const correctingAmountBusy = ref(false)
  function openCorrectAmount(paymentId: string) {
    const payment = ledgerPayments.value.find((p) => p.id === paymentId)
    if (!payment) return
    const bono = payment.package_purchase_id ? purchases.value.find((p) => p.id === payment.package_purchase_id) : null
    correctingAmount.value = {
      paymentId,
      currentCents: payment.amount_cents,
      hasFactura: facturas.value.some((f) => f.payment_id === paymentId && f.kind !== 'rectificativa' && !f.annulled_at),
      bono: bono ? { name: bono.package_name, priceCents: bono.price_cents, owedCents: packageOwedCents(bono), priceEditable: canManagePackages.value && !bono.shared } : null,
    }
  }
  async function correctPaymentAmount({ amountCents, bono }: { amountCents: number; bono: 'price' | 'owed' | null }) {
    const paymentId = correctingAmount.value?.paymentId
    if (!paymentId || correctingAmountBusy.value) return
    const payment = ledgerPayments.value.find((p) => p.id === paymentId)
    correctingAmountBusy.value = true
    const { data, error } = await supabase.rpc('correct_payment_amount', { p_payment_id: paymentId, p_amount_cents: amountCents, p_bono: bono ?? undefined })
    correctingAmountBusy.value = false
    correctingAmount.value = null
    if (error) {
      showToast(t('The amount was not corrected', 'No se ha corregido el importe') + `: ${correctionErrorText(error, t)}`, 'error', 10000)
      return
    }
    const rectificativa = data as string | null
    await Promise.all([loadAll(), loadFacturas()])

    const invoice = payment?.invoice_id ? invoices.value.find((i) => i.id === payment.invoice_id) : null
    const reopened = invoice?.status === 'unpaid' ? invoice.invoice_number : null
    showToast(amountCorrectedText(amountCents, rectificativa, reopened, t), 'success', reopened ? 10000 : 5000)
  }

  // Moves a payment recorded on the wrong day to the right one, keeping its
  // time of day. change_payment_date() checks the permissions and refuses a
  // processor's charge, a top-up and a date past a refund; its message is shown
  // as it comes. A factura issued for the payment is not touched.
  async function changePaymentDate(paymentId: string, paidOn: string) {
    const { error } = await supabase.rpc('change_payment_date' as never, { p_payment_id: paymentId, p_paid_on: paidOn } as never)
    if (error) {
      showToast(t('The date was not changed', 'No se ha cambiado la fecha') + `: ${error.message}`, 'error', 10000)
      return
    }
    showToast(t(`Payment moved to ${formatShortDateYear(`${paidOn}T12:00:00`)}.`, `Pago movido al ${formatShortDateYear(`${paidOn}T12:00:00`)}.`))
    await loadAll()
  }

  async function deletePayment(paymentId: string, invoiceId: string | null, amountCents: number) {
    const invoice = invoices.value.find((i) => i.id === invoiceId)

    // A factura was issued for this payment, and it is about to stop matching
    // anything. Said out loud because this used to be silent AND destructive:
    // facturas.payment_id cascaded, so the numbered document was deleted along
    // with the payment and the series was left with a hole. Four numbers went
    // that way before anyone noticed. The document now survives (migration
    // 20260915160852), but whoever is deleting still needs to know one exists --
    // a refund may be the right instrument rather than a deletion.
    const { data: linkedFacturas } = await supabase
      .from('facturas')
      .select('number')
      .eq('payment_id', paymentId)
    const facturaNumbers = (linkedFacturas ?? []).map((f) => f.number).join(', ')

    // A top-up: its account_credits row restates this payment and is deleted
    // with it (20261216174500), so the credit it added leaves the account too.
    const topUpCredit = ledgerCredits.value.find((c) => c.payment_id === paymentId)
    const payment = ledgerPayments.value.find((p) => p.id === paymentId)

    pendingAsk.value = {
      title: invoice
        ? t(`Remove this ${formatMoney(amountCents)} payment from ${invoice.invoice_number}?`, `¿Eliminar este pago de ${formatMoney(amountCents)} de ${invoice.invoice_number}?`)
        : t(`Remove this ${formatMoney(amountCents)} payment?`, `¿Eliminar este pago de ${formatMoney(amountCents)}?`),
      body: [
        topUpCredit
          ? t(`The ${formatMoney(topUpCredit.amount_cents)} of credit it added comes off the patient's account too. This does not refund any money.`, `También se quitan los ${formatMoney(topUpCredit.amount_cents)} de crédito que añadió a la cuenta del paciente. Esto no reembolsa ningún importe.`)
          : t('The receipt reopens if it is no longer fully paid. This does not refund any money.', 'El recibo se reabrirá si deja de estar pagado. Esto no reembolsa ningún importe.'),
        ...(facturaNumbers
          ? [
              t(
                `Factura ${facturaNumbers} was issued for this payment. It stays on the fiscal series, flagged as no longer matching a payment; annul it afterwards from Facturas & receipts. If money actually went back to the patient, record a refund instead.`,
                `Se emitió la factura ${facturaNumbers} por este pago. Seguirá en la serie fiscal, marcada como sin pago asociado; después puedes anularla desde Facturas y recibos. Si el dinero se devolvió realmente al paciente, registra un reembolso en su lugar.`,
              ),
            ]
          : []),
      ],
      detail: payment ? `${methodName(payment.method)} · ${formatShortDateYear(payment.paid_at)}` : undefined,
      confirmLabel: t('Remove payment', 'Eliminar pago'),
      tone: 'danger',
      run: () => deletePaymentNow(paymentId, invoiceId, invoice),
    }
  }
  async function deletePaymentNow(paymentId: string, invoiceId: string | null, invoice: InvoiceRow | undefined) {
    const { error } = await supabase.from('payments').delete().eq('id', paymentId)
    if (error) {
      // payments_delete_guard: charged by a processor, or refunded on another
      // screen since this one was opened.
      const refused =
        error.hint === 'processor'
          ? t('This payment was charged by card online or by direct debit, so it did happen. If the money went back, record a refund.', 'Este pago se cobró por internet o por domiciliación, así que sí se hizo. Si el dinero se ha devuelto, registra un reembolso.')
          : error.hint === 'refunded'
            ? t('Part of this payment has already been returned, so it cannot be removed.', 'Ya se ha devuelto una parte de este pago, así que no se puede eliminar.')
            : null
      showToast(refused ?? error.message, 'error', refused ? 10000 : undefined)
      await loadAll()
      return
    }

    // Recompute from what is actually left rather than subtracting the removed
    // amount, so a stale local copy can't leave the status wrong.
    if (invoice && invoiceId) {
      const { data: remaining } = await supabase.from('payments').select('amount_cents').eq('invoice_id', invoiceId)
      const paidCents = (remaining ?? []).reduce((sum, p) => sum + p.amount_cents, 0)
      if (invoice.status !== 'void') {
        const { error: statusError } = await supabase.from('invoices').update({ status: paidCents >= invoice.total_cents ? 'paid' : 'unpaid' }).eq('id', invoiceId)
        if (statusError) {
          showToast(t('The payment was removed, but the receipt could not be reopened.', 'El pago se ha eliminado, pero no se ha podido reabrir el recibo.') + ` (${statusError.message})`, 'error', 10000)
        }
      }
    }

    await Promise.all([loadAll(), loadFacturas()])
  }

  async function writeOffInvoice(invoiceId: string) {
    const invoice = invoices.value.find((i) => i.id === invoiceId)
    if (!invoice) return
    // What is really owed on it, not its total less what is allocated to it:
    // condoning a PracticeHub visit 5,00 short wrote off all 50,00 and left the
    // 45,00 already paid as credit on the account.
    const openCents = owedOnReceipt.value.get(invoiceId) ?? 0
    if (openCents <= 0) return
    pendingAsk.value = {
      title: t(`Write off ${formatMoney(openCents)} remaining on ${invoice.invoice_number}?`, `¿Condonar ${formatMoney(openCents)} restantes de ${invoice.invoice_number}?`),
      body: [t('This settles the receipt without collecting payment.', 'Esto salda el recibo sin cobrar el pago.')],
      confirmLabel: t('Write off', 'Condonar'),
      tone: 'neutral',
      run: () => writeOffInvoiceNow(invoiceId, openCents, coveredElsewhereCents(invoiceId)),
    }
  }
  async function writeOffInvoiceNow(invoiceId: string, openCents: number, coveredCents: number) {
    // Paid on another screen since this one opened: nothing left to condone.
    const refusal = await receiptRefusal(supabase, invoiceId, openCents, t)
    if (refusal) {
      showToast(refusal, 'error', 10000)
      await loadAll()
      return
    }
    const { error } = await supabase.from('payments').insert({ account_id: store.accountId!, patient_id: props.patientId, invoice_id: invoiceId, amount_cents: openCents, method: 'write_off', purpose: 'visit' })
    if (error) {
      showToast(t('This receipt was not written off. Try again.', 'No se ha condonado este recibo. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
      return
    }
    // settleInvoiceIfCovered throws when its write is refused; uncaught, the
    // ledger was never reloaded and nothing said why.
    try {
      await settleInvoiceIfCovered(supabase, invoiceId, coveredCents)
    } catch (err: any) {
      showToast(t('The write-off was recorded, but the receipt could not be marked as paid.', 'La condonación se ha registrado, pero no se ha podido marcar el recibo como pagado.') + (err?.message ? ` (${err.message})` : ''), 'error', 10000)
    }
    await Promise.all([loadAll(), loadFacturas()])
  }

  // -- Refund: a new invoice with a negative total, linked back to the one it
  // refunds -- see the migration comment (0126_invoice_refunds.sql) for why
  // this needs no special-casing in usePatientFinancialSummary's balance
  // formula. Bookkeeping only, same as write-off: no Stripe refund call, this
  // just records that money already went back to the patient by whatever
  // means. Capped at what's actually been paid on the original invoice minus
  // anything already refunded against it, so staff can't refund money that
  // was never collected or refund the same invoice twice over.
  // The receipts and refunds as they are now, not as they were when this screen
  // opened: with the ledger open on two computers, the second refund was
  // capped by a list that did not have the first one in it. Null when they
  // could not be read, which refunds nothing.
  async function invoicesNow(): Promise<RefundInvoice[] | null> {
    const { data } = await supabase.from('invoices').select('id, status, total_cents, is_refund, refunds_invoice_id, refunds_payment_id').eq('patient_id', props.patientId)
    return data
  }
  async function refundableCentsFor(invoiceId: string): Promise<number> {
    const invoice = invoices.value.find((i) => i.id === invoiceId)
    if (!invoice) return 0
    const [{ data: paid }, refunds, { data: patientPayments }] = await Promise.all([
      supabase.from('payments').select('amount_cents, method').eq('invoice_id', invoiceId),
      invoicesNow(),
      supabase.from('payments').select('invoice_id, amount_cents').eq('patient_id', props.patientId),
    ])
    if (!refunds || !patientPayments) return 0
    // Only money that came in can go back out -- the ledger's rule, held here on
    // the write too. A write-off collected nothing, and a 'credit' payment spent
    // a balance that was paid in (and is refundable) on its own payment.
    const paidCents = (paid ?? []).filter((p) => isReceipt(p.method)).reduce((sum, p) => sum + p.amount_cents, 0)
    return Math.max(0, paidCents - refundedAgainstInvoiceCents(invoiceId, refunds, patientPayments))
  }

  // The same lower-of-two-rooms rule the ledger uses to decide whether to offer
  // the action -- re-derived here rather than trusted from the payload, for the
  // reason refundableCentsFor exists: the cap is what stops money being returned
  // twice, so it has to hold on the write and not only in the UI.
  //
  // Read from the database rather than the ledger already on screen, every input
  // of it: the payment, the credit row that would make it a top-up, and the
  // payments both rooms are made of -- this patient's, which include the refunds
  // naming it, and everything on its receipt, whoever's row it sits on.
  async function refundablePaymentCentsFor(paymentId: string): Promise<{ cents: number; loose: boolean }> {
    const [{ data: payment }, { data: credits }, { data: patientPayments }, currentInvoices] = await Promise.all([
      supabase.from('payments').select('id, invoice_id, amount_cents, method, purpose, package_purchase_id').eq('id', paymentId).maybeSingle(),
      supabase.from('account_credits').select('payment_id').eq('payment_id', paymentId),
      supabase.from('payments').select('id, invoice_id, amount_cents, method').eq('patient_id', props.patientId),
      invoicesNow(),
    ])
    if (!payment || !patientPayments || !currentInvoices) return { cents: 0, loose: false }
    const { data: receiptPayments } = payment.invoice_id
      ? await supabase.from('payments').select('id, invoice_id, amount_cents, method').eq('invoice_id', payment.invoice_id)
      : { data: [] as { id: string; invoice_id: string | null; amount_cents: number; method: string }[] }
    const payments = [...new Map([...(patientPayments ?? []), ...(receiptPayments ?? [])].map((p) => [p.id, p])).values()]
    const creditPaymentIds = new Set((credits ?? []).map((c) => c.payment_id as string))
    const cents = paymentRefundableCents(payment, currentInvoices, payments, creditPaymentIds)
    return { cents, loose: !payment.invoice_id }
  }

  // --- Refunding a bono (utils/bonoRefund, canvas «Reembolsar bono») --------
  // The same refund as any other -- receipt, negative payment, rectificativa,
  // GoCardless -- plus the bono closing or losing sessions in the same step.
  // Offered from the bono's card and from the payment that paid it.
  const refundingBono = ref<{ bono: PackagePurchaseRow; plan: BonoRefundPlan } | null>(null)

  function bonoRefundPlanFor(p: PackagePurchaseRow, preferPaymentId: string | null = null): BonoRefundPlan | null {
    // A ledger still loading (or failed) has no payments yet: nothing to offer.
    if (!can('financials_edit_all') || ledgerLoading.value || ledgerError.value) return null
    return bonoRefundPlan(p, { owedCents: packageOwedCents(p), expired: bonoExpired(p), payments: ledgerPayments.value, invoices: invoices.value, preferPaymentId })
  }

  // The payments whose row offers "Refund bono…": each one that paid a bono
  // that can still be refunded and still has money on it.
  const bonoRefundPaymentIds = computed(() =>
    ledgerPayments.value
      .filter((pay) => {
        const b = pay.package_purchase_id ? purchases.value.find((p) => p.id === pay.package_purchase_id) : undefined
        return !!b && bonoRefundPlanFor(b, pay.id)?.paymentId === pay.id
      })
      .map((pay) => pay.id),
  )

  function openBonoRefund(p: PackagePurchaseRow, preferPaymentId: string | null = null) {
    const plan = bonoRefundPlanFor(p, preferPaymentId)
    if (plan) refundingBono.value = { bono: p, plan }
  }
  function openBonoRefundForPayment(paymentId: string) {
    const pay = ledgerPayments.value.find((q) => q.id === paymentId)
    const b = pay?.package_purchase_id ? purchases.value.find((p) => p.id === pay.package_purchase_id) : undefined
    if (b) openBonoRefund(b, paymentId)
  }
  async function onBonoRefund(payload: { amountCents: number; mode: BonoRefundMode; sessionsRemoved: number; method: string; reason: string }) {
    const current = refundingBono.value
    if (!current) return
    refundingBono.value = null
    // Named against its receipt too when the payment sits on one (a bono
    // invoiced when it was sold), so the receipt's own Refund cannot hand the
    // same money back a second time.
    const pay = ledgerPayments.value.find((q) => q.id === current.plan.paymentId)
    const invoiceId = pay?.invoice_id && invoices.value.some((i) => i.id === pay.invoice_id) ? pay.invoice_id : null
    await createRefund(invoiceId, current.plan.paymentId, payload.amountCents, payload.reason, payload.method, [], {
      purchaseId: current.bono.id,
      mode: payload.mode,
      sessionsRemoved: payload.sessionsRemoved,
    })
  }

  // The refund line names the bono, with reception's reason after it.
  function bonoRefundReason(purchaseId: string, reason: string): string {
    const name = purchases.value.find((p) => p.id === purchaseId)?.package_name ?? ''
    const typed = reason.trim()
    if (!name) return typed
    return typed ? `${name} · ${typed}` : name
  }

  // What createRefund holds the write to, read again from the database rather
  // than trusted from the dialog: the bono's counter and price, and every
  // payment of this patient's, refunds included. The plan must still name the
  // same payment, or the refund was worked out against something that moved.
  async function bonoRefundCheck(purchaseId: string, paymentId: string) {
    const shown = purchases.value.find((p) => p.id === purchaseId && !p.shared)
    if (!shown) return null
    const [{ data: row }, { data: patientPayments }, currentInvoices] = await Promise.all([
      supabase.from('package_purchases').select('id, price_cents, sessions_total, sessions_used, is_closed, charged_at_purchase, expires_at').eq('id', purchaseId).maybeSingle(),
      supabase.from('payments').select('id, invoice_id, amount_cents, method, purpose, package_purchase_id').eq('patient_id', props.patientId),
      invoicesNow(),
    ])
    if (!row || !patientPayments || !currentInvoices) return null
    const plan = bonoRefundPlan(row, {
      owedCents: packageOwedCents(shown),
      expired: bonoExpired({ ...shown, ...row }),
      payments: patientPayments,
      invoices: currentInvoices,
      preferPaymentId: paymentId,
    })
    return plan && plan.paymentId === paymentId ? { plan, bono: row } : null
  }

  // `paymentId` set means this refund names the single payment it gives back --
  // capped at that payment, and able to say exactly which factura it corrects.
  // Null means the older receipt-wide refund, which stays exactly as it was.
  async function createRefund(
    invoiceId: string | null,
    paymentId: string | null,
    amountCents: number,
    reason: string,
    method: string,
    restock: { productId: string; units: number }[] = [],
    bono: { purchaseId: string; mode: BonoRefundMode; sessionsRemoved: number } | null = null,
  ): Promise<boolean> {
    if (amountCents <= 0) return false
    const invoice = invoiceId ? (invoices.value.find((i) => i.id === invoiceId) ?? null) : null
    if (invoiceId && !invoice) return false
    if (!invoice && !paymentId) return false

    // A bono refund (utils/bonoRefund) is capped by the bono, not by the plain
    // payment rule -- which refuses every bono payment, and must go on refusing
    // it everywhere else -- and changes the bono in the same step.
    let bonoChange: { purchaseId: string; update: BonoRefundUpdate; revert: { is_closed: boolean } | { sessions_total: number; price_cents: number }; guard: { sessions_used: number; sessions_total: number; price_cents: number }; chargeCorrectionCents: number } | null = null
    let chargeCorrectionCents: number
    if (bono) {
      const checked = paymentId ? await bonoRefundCheck(bono.purchaseId, paymentId) : null
      const after = checked ? bonoAfterRefund(checked.bono, bono.mode, bono.sessionsRemoved) : null
      if (!checked || !after || !bonoRefundAmountValid(checked.plan, bono.mode, amountCents, after.removedValueCents)) {
        showToast(t('The bono changed since this was opened, so nothing was refunded. Open it again.', 'El bono ha cambiado desde que abriste esto, así que no se ha reembolsado nada. Vuelve a abrirlo.'), 'error', 10000)
        await loadAll()
        return false
      }
      const b = checked.bono
      bonoChange = {
        purchaseId: b.id,
        update: after.update,
        revert: bono.mode === 'close' ? { is_closed: false } : { sessions_total: b.sessions_total, price_cents: b.price_cents },
        guard: { sessions_used: b.sessions_used, sessions_total: b.sessions_total, price_cents: b.price_cents },
        chargeCorrectionCents: bonoRefundChargeCorrectionCents(b, after.removedValueCents),
      }
      chargeCorrectionCents = bonoChange.chargeCorrectionCents
    } else {
      const room = paymentId ? await refundablePaymentCentsFor(paymentId) : { cents: await refundableCentsFor(invoiceId!), loose: false }
      if (amountCents > room.cents) {
        showToast(t('Less can be refunded now than when this was opened, so nothing was refunded. Open it again.', 'Ahora se puede reembolsar menos que cuando abriste esto, así que no se ha reembolsado nada. Vuelve a abrirlo.'), 'error', 10000)
        await loadAll()
        return false
      }

      // A payment with no receipt may be handing back money that was still on the
      // account rather than correcting a charge; that share comes off the refund
      // invoice so the balance -- and the credit offered at the desk -- drops with
      // it. See onAccountShareCents. The summary is refreshed first so the
      // surplus is today's, not whatever this tab last loaded.
      let onAccountCents = 0
      if (room.loose) {
        await refreshCreditSummary()
        onAccountCents = onAccountShareCents(amountCents, balanceCents.value - creditLedgerCents.value - committedBonoCents.value)
      }
      chargeCorrectionCents = amountCents - onAccountCents
    }

    // A step that is refused says so: the refund dialog has already closed, so a
    // refused write used to look like a refund.
    const notRecorded = (error: { message?: string } | null) =>
      showToast(t('The refund was not recorded. Try again.', 'No se ha registrado el reembolso. Inténtalo de nuevo.') + (error?.message ? ` (${error.message})` : ''), 'error', 10000)
    const written = await writeRefund(supabase, {
      accountId: store.accountId!,
      patientId: props.patientId,
      invoice,
      paymentId,
      amountCents,
      chargeCorrectionCents,
      method,
      reason: bonoChange ? bonoRefundReason(bonoChange.purchaseId, reason) : reason,
    })
    if ('error' in written) {
      notRecorded(written.error)
      await loadAll()
      return false
    }
    const refund = { id: written.invoiceId }
    const refundPayment = { id: written.paymentId }

    // The bono changes with the money, or neither does. Guarded on the counter
    // and price this refund was worked out from: a session drawn in the
    // meantime would make the sessions coming off worth something else.
    if (bonoChange) {
      const { data: changed, error: bonoError } = await supabase
        .from('package_purchases')
        .update(bonoChange.update)
        .eq('id', bonoChange.purchaseId)
        .eq('is_closed', false)
        .eq('sessions_used', bonoChange.guard.sessions_used)
        .eq('sessions_total', bonoChange.guard.sessions_total)
        .eq('price_cents', bonoChange.guard.price_cents)
        .select('id')
      if (bonoError || !changed?.length) {
        await supabase.from('payments').delete().eq('id', refundPayment.id)
        await supabase.from('invoices').delete().eq('id', refund.id)
        notRecorded(bonoError ?? { message: t('the bono changed meanwhile', 'el bono ha cambiado mientras tanto') })
        await loadAll()
        return false
      }
    }

    // Money GoCardless collected goes back the way it came, before the
    // rectificativa below: that one is chain-signed and cannot be taken back,
    // so it must not exist for a refund GoCardless refused. The route undoes
    // the receipt and payment row above itself when GoCardless says no.
    if (paymentId && method === 'direct_debit' && gocardlessPaymentIds.value.includes(paymentId)) {
      try {
        await useStaffFetch('/api/gocardless/refunds/create', { method: 'POST', body: { paymentId, refundPaymentId: refundPayment.id } })
      } catch (err: any) {
        // No answer at all (the connection dropped) leaves it unknown whether
        // the route ran: what the row says now decides. Sent -> carry on.
        // Still there unsent -> take it back here. Gone -> the route did.
        const { data: row } = await supabase.from('payments').select('id, gocardless_refund_id').eq('id', refundPayment.id).maybeSingle()
        if (!row?.gocardless_refund_id) {
          if (row) {
            await supabase.from('payments').delete().eq('id', refundPayment.id)
            await supabase.from('invoices').delete().eq('id', refund.id)
          }
          // The route undoes the receipt and payment itself; the bono is ours.
          if (bonoChange) await supabase.from('package_purchases').update(bonoChange.revert).eq('id', bonoChange.purchaseId)
          showToast(err?.data?.statusMessage ?? t('GoCardless did not refund it, so nothing was recorded. Try again.', 'GoCardless no lo ha reembolsado, así que no se ha registrado nada. Inténtalo de nuevo.'), 'error', 10000)
          await loadAll()
          return false
        }
      }
    }

    // The rectifying document. Without it the factura saying this money came in
    // stays in the series with nothing against it, which is the state every
    // refund the clinic had ever made was in.
    //
    // 'credit' is excluded on the way in -- spending account credit moves no
    // money and issues no factura -- so refunding it has nothing to rectify.
    if (method !== 'credit') {
      const only = await facturaBehindRefund(supabase, { paymentId, invoiceId })
      await issueRectificativa({
        accountId: store.accountId!,
        patientId: props.patientId,
        paymentId: refundPayment.id,
        amountCents,
        rectifiesFacturaId: only?.id ?? null,
        rectifiesNumber: only?.number ?? null,
        reason: reason.trim(),
      })
    }

    // Products brought back go back on the shelf, against the sale they came
    // from (return_product_stock). After the money: a refund that could not
    // restock is still a refund, and says so.
    if (restock.length && invoiceId) {
      const { error: restockError } = await supabase.rpc('return_product_stock', {
        p_invoice_id: invoiceId,
        p_items: restock.map((r) => ({ product_id: r.productId, units: r.units })),
        p_reason: reason.trim() || null,
      })
      if (restockError) showToast(t(`Refunded, but the stock could not be updated: ${restockError.message}`, `Reembolsado, pero no se ha podido actualizar el stock: ${restockError.message}`), 'error')
    }

    await Promise.all([loadAll(), loadFacturas()])
    return true
  }

  const hasCard = computed(() => !!stripeCustomer.value?.default_payment_method_id)
  const unpaidInvoices = computed(() => invoices.value.filter((i) => i.status === 'unpaid'))

  /**
   * Bono value the patient's own money is actually tied up in.
   *
   * Paid for, not merely held: packageRemainingValueCents counts unused sessions
   * whether or not anyone has paid for them, so an unpaid bono would otherwise
   * mask real money -- a patient with EUR 100 of credit and an unpaid EUR 528
   * bono has EUR 100 to spend, not nothing. Netting off what is still owed
   * leaves only the part their money has already bought.
   */
  // Bonos PracticeHub has closed are left out for the same reason shared ones
  // are: the sessions still on their counter are not value anyone can spend.
  // They stay in the card below, marked closed, because the visits they paid for
  // are real and a bono that vanishes is harder to explain than one that says
  // what it is.
  const committedBonoCents = computed(() =>
    purchases.value
      .filter((p) => !p.shared && !p.is_closed && !bonoExpired(p))
      .reduce((sum, p) => sum + Math.max(0, packageRemainingValueCents(p) - packageOwedCents(p)), 0),
  )

  // What the patient can still draw on, in one number, for the front desk: loose
  // account credit PLUS what their unused bono sessions are worth once whatever
  // is still owed on those bonos comes off. The question it answers is "do I
  // need to ask this person for money?", and answering it meant reading the
  // credit box and then counting sessions across every bono card underneath it.
  //
  // It has to be committedBonoCents rather than the gross session value, or the
  // answer is wrong in the direction that costs money: a patient 378 EUR behind
  // on a 528 EUR bono read as "484 available" here while the Debtors report
  // listed the 378. Same database, same day, two screens disagreeing.
  //
  // This is a summary, not a second balance. Nothing spends from it -- a bono
  // session still comes off its own counter and credit still comes off the
  // ledger -- so the value cannot be spent twice by showing it here. Bonos
  // shared FROM someone else are left out: those sessions are the owner's money,
  // and they already carry a "Shared by" pill saying so.
  const availableCents = computed(() => creditLedgerCents.value + committedBonoCents.value)

  /**
   * Money the patient can actually put towards something: their credit ledger in
   * full, plus anything paid beyond what has been invoiced and what their bonos
   * have already committed.
   *
   * NOT creditLedgerCents alone, which counts only account_credits rows. Three
   * patients in the whole database have one, so gating on it hid the credit
   * option from essentially everyone -- including patients plainly showing a
   * credit balance on this very tab, since "Available" above reads
   * creditLedgerCents plus committedBonoCents. What reception saw and what the
   * gates tested were never the same number.
   *
   * NOT availableCents either, and this is the part that matters. A bono raises
   * no invoice -- its price sits on the purchase as owed_cents and each visit
   * draws it down -- so money paid for it reads as a positive balance until the
   * sessions are used. Offering that as credit would buy something else with
   * money already spent on the bono, leaving those sessions unfunded: the
   * double-count 0161 removed.
   *
   * And NOT balanceCents on its own, which is the mistake this started as.
   * balanceCents nets outstanding invoices against credit, but settling an
   * outstanding invoice is the main thing credit is FOR. A patient with EUR 100
   * of credit and an unpaid EUR 55 invoice has a balance of EUR 45 and EUR 100
   * to spend, 55 of which belongs on that invoice. Subtracting the debt from the
   * credit refused exactly that -- caught by factura-per-payment.cy.ts, which is
   * why the two terms are added rather than read off the balance.
   *
   * The surplus term is derived from balanceCents because the composable exposes
   * only the balance, not the raw paid/invoiced totals. The cutover adjustment
   * folded into it makes that term more conservative for an imported bono, and
   * under-offering is the safe direction to be wrong in.
   */
  //
  // That rule now lives in utils/owing spendableCreditOf and arrives on the
  // summary, so every charge screen offers the same figure -- the calendar's
  // visit panel, the invoice page and the staff app offered the ledger alone,
  // which an imported PracticeHub prepayment never reaches. It also adds the
  // unpaid invoices back before taking the surplus: read straight off the
  // balance, a prepayment vanished here the moment the visit it was for was
  // invoiced (50 paid - 50 charged = 0 to spend).
  // The surplus term above on its own: paid beyond everything invoiced and what
  // the bonos have committed -- money on account with no receipt to settle.
  // On account shows it as "Paid ahead". "Balance" used to carry it, mixed in
  // with the debt; this is its positive part alone, the debt being Owed now.
  const paidAheadCents = computed(() => Math.max(0, balanceCents.value - creditLedgerCents.value - committedBonoCents.value))

  function scheduleForPackage(purchaseId: string) {
    return schedules.value.find((s) => s.package_purchase_id === purchaseId)
  }
  function scheduleForMembership(membershipId: string) {
    return schedules.value.find((s) => s.patient_membership_id === membershipId)
  }
  function eventsForSchedule(scheduleId: string) {
    return stripeEvents.value.filter((e) => e.payment_schedule_id === scheduleId)
  }
  function chargesForSchedule(scheduleId: string) {
    return scheduleProviders.value[scheduleId] === 'gocardless' ? (directDebitCharges.value[scheduleId] ?? 0) : eventsForSchedule(scheduleId).length
  }

  function onAutopayStarted() {
    autopayFormFor.value = null
    return loadAll()
  }

  function cancelAutopay(scheduleId: string) {
    const directDebit = scheduleProviders.value[scheduleId] === 'gocardless'
    pendingAsk.value = directDebit
      ? {
          title: t('Stop the direct debit?', '¿Detener la domiciliación?'),
          body: [
            t(
              'No further payments are collected from the patient’s bank. The mandate stays, so it can be started again without the patient signing.',
              'No se cobrarán más pagos de la cuenta del paciente. La domiciliación se conserva, así que se puede volver a activar sin que el paciente firme.',
            ),
          ],
          confirmLabel: t('Stop the direct debit', 'Detener la domiciliación'),
          tone: 'danger',
          run: () => cancelAutopayNow(scheduleId),
        }
      : {
          title: t('Stop autopay?', '¿Detener el pago automático?'),
          body: [t('No further payments are taken from the card. Payments already taken stay as they are.', 'No se cobrarán más pagos a la tarjeta. Los pagos ya cobrados no cambian.')],
          confirmLabel: t('Stop autopay', 'Detener pago automático'),
          tone: 'danger',
          run: () => cancelAutopayNow(scheduleId),
        }
  }
  async function cancelAutopayNow(scheduleId: string) {
    const directDebit = scheduleProviders.value[scheduleId] === 'gocardless'
    try {
      await useStaffFetch(directDebit ? '/api/gocardless/subscriptions/cancel' : '/api/stripe/cancel-schedule', { method: 'POST', body: { paymentScheduleId: scheduleId } })
    } catch (err: any) {
      // A refused cancel used to say nothing, so the desk could believe autopay
      // had stopped while Stripe kept charging the card.
      showToast(t('Autopay was not stopped. Try again.', 'No se ha detenido el pago automático. Inténtalo de nuevo.') + (err?.data?.statusMessage ? ` (${err.data.statusMessage})` : ''), 'error')
      return
    }
    await loadAll()
  }

  // What is still unpaid on a bono: payments landing on its own invoice
  // (package_purchases.invoice_id) count automatically, and so does any
  // payment a staff member has explicitly linked via linkPaymentToPackage
  // below -- for a payment that was taken against a different invoice
  // entirely (an imported PracticeHub payment, one taken against the wrong
  // invoice by mistake) or a bono with no invoice of its own (every purchase
  // migrated from PracticeHub pre-dates this app's invoice-per-bono flow).
  //
  // A bono with no invoice AND nothing manually linked yet is the one case
  // still reported as zero owed rather than the full price: there's no record
  // of what was actually charged for it, so claiming a debt would be
  // inventing one. The moment any payment gets linked (however partial),
  // price_cents becomes a reliable total to measure it against.
  // Whether the bono's own invoice is the thing carrying its payments. A void
  // invoice isn't: its payments stop counting towards the bono below, so they
  // have to become linkable instead (see candidatePaymentsFor) -- excluding
  // them from both left them stranded, neither counted nor fixable from the UI.
  function packageInvoice(purchase: PackagePurchaseRow) {
    return purchase.invoice_id ? invoices.value.find((i) => i.id === purchase.invoice_id) : undefined
  }

  function packageInvoiceIsValid(purchase: PackagePurchaseRow): boolean {
    const invoice = packageInvoice(purchase)
    return !!invoice && invoice.status !== 'void'
  }

  // What the sessions still on the counter are worth. Since a bono visit stopped
  // being a billing event (0161), the counter is the only record of remaining
  // value -- there is no parallel credit balance to read it off any more. Staff
  // still need the figure as money, because that is how PracticeHub shows it and
  // how a patient asks for it ("how much do I have left?").
  //
  // What the remaining sessions will be charged: sessions_left x the bono's own
  // per-session rate, with the last session taking the rounding's remainder
  // (utils/visitCharging bonoRemainingValueCents), so this and the sessions it
  // pays for never disagree by a cent. On a price that divides evenly that is
  // exactly PracticeHub's `balance` column (3 x 44 = 132, 4 x 40 = 160); on one
  // that does not, PracticeHub left the cents behind and this does not. Anything
  // still owed on the bono is separate and already has its own pill.
  function packageRemainingValueCents(purchase: PackagePurchaseRow): number {
    return bonoRemainingValueCents(purchase)
  }

  // Delegates to utils/bonoOwed, which the Debtors report and its dashboard
  // widget now share -- they each had their own answer, and with 518 of 522
  // bonos carrying no sale invoice the other two were reporting almost nothing.
  function packageOwedCents(purchase: PackagePurchaseRow): number {
    // The bono card and the ledger load independently -- reading payments
    // before that loader lands would flash the full price as unpaid. A ledger
    // that FAILED to load is the same state and has to be treated the same
    // way: ledgerPayments is empty for the same reason, and the flash would
    // simply never end.
    if (ledgerLoading.value || ledgerError.value) return 0
    return bonoOwedCents({
      purchaseId: purchase.id,
      invoiceId: purchase.invoice_id,
      priceCents: purchase.price_cents,
      owedCents: purchase.owed_cents,
      bonoExternalReference: purchase.external_reference ?? null,
      invoice: packageInvoice(purchase) ?? null,
      payments: [...ledgerPayments.value, ...otherBonoPayments.value],
    })
  }

  // Of what is owed, how much is DUE: a bono sold in plazos owes the plazos not
  // yet due as well, but they are still to come, not a debt (utils/bonoInstallments).
  // packageOwedCents stays the whole figure -- what the patient can draw on is net
  // of it -- and this is what the card's pill and Debtors say.
  function packageDueCents(purchase: PackagePurchaseRow): number {
    return bonoDueCents(packageOwedCents(purchase), installmentPlanOf(purchase))
  }

  // Where a bono stands, for the plazos line under it and the collect form.
  function packagePosition(purchase: PackagePurchaseRow): BonoOwedPosition {
    return { plan: installmentPlanOf(purchase), priceCents: purchase.price_cents, owedCents: packageOwedCents(purchase), dueCents: packageDueCents(purchase) }
  }

  // "Plazo 1 de 2 pagado · el siguiente (250 €) tras la sesión 5", for a bono
  // sold in plazos with one still to come; '' otherwise (utils/bonoInstallments).
  function packageInstallmentLine(purchase: PackagePurchaseRow): string {
    return bonoInstallmentLine(packagePosition(purchase), t, formatMoney)
  }

  // Collecting the rest of a bono. It used to raise an invoice for the
  // outstanding amount and send the front desk to the account-level payment
  // panel -- necessary back when a bono's debt WAS an invoice. It isn't: the
  // debt is owed_cents, payments come off it directly, and an invoice raised
  // here would be a second charge for sessions already being charged per visit.
  // The form is PatientsBonoCollectPanel; the tab opens it on one bono at a time.
  const collectOnPackageId = ref<string | null>(null)

  function collectOnPackage(purchase: PackagePurchaseRow) {
    if (packageOwedCents(purchase) <= 0) return
    collectOnPackageId.value = collectOnPackageId.value === purchase.id ? null : purchase.id
  }

  async function onBonoCollected(keepOpen: boolean) {
    if (!keepOpen) collectOnPackageId.value = null
    await Promise.all([loadAll(), loadFacturas()])
  }

  // --- Linking an EXISTING payment to a bono -- for the cases packageOwedCents
  // above can't infer automatically (an imported payment, one taken against
  // the wrong invoice, or a bono with no invoice at all).
  const openLinkPaymentId = ref<string | null>(null)

  // Payments already counted via the bono's own invoice don't need linking,
  // and a payment already linked to some other bono shouldn't be offered here
  // (linking is meant to be exclusive -- moving it would silently change what
  // that OTHER bono's own owed/paid figures mean).
  //
  // "Already counted" has to mean the same thing here as in packageOwedCents:
  // once the bono's invoice is void that function stops counting its payments,
  // so hiding them here too left them stranded -- not counted towards the bono
  // and not offerable to link, with no way to attach them from the UI at all.
  function candidatePaymentsFor(purchase: PackagePurchaseRow) {
    const countedViaInvoice = packageInvoiceIsValid(purchase)
    return ledgerPayments.value.filter((p) => !p.package_purchase_id && !(countedViaInvoice && p.invoice_id === purchase.invoice_id))
  }

  // Every payment the bono counts, whoever's record it was taken on -- the list
  // has to add up to the "paid of" figure above it. One taken on another
  // patient's record names them.
  function linkedPaymentsFor(purchase: PackagePurchaseRow): (LedgerPaymentRow | OtherBonoPaymentRow)[] {
    return [...ledgerPayments.value, ...otherBonoPayments.value].filter((p) => p.package_purchase_id === purchase.id)
  }

  function toggleLinkPayment(packageId: string) {
    openLinkPaymentId.value = openLinkPaymentId.value === packageId ? null : packageId
  }

  // Logging a session records the visit it represents, the same way completing
  // an appointment against a bono does (AppointmentBillingTab.usePackageSession):
  // a completed appointment plus a package_sessions row at the bono's own
  // per-session rate.
  //
  // It used to only bump sessions_used, leaving the visit itself nowhere. It
  // then briefly raised an invoice and spent account credit too -- that went too
  // far the other way and billed the patient a second time for a visit their
  // bono had already paid for; see 0161 for the ledger side of undoing it.
  const loggingSessionFor = ref<string | null>(null)

  // Visits nothing has paid for yet -- no bono session, no paid receipt. The
  // Log session dialog offers these as what the session is for, and the bono
  // card says when there are any, so a visit that went unlogged is visible
  // the next time anyone opens the patient rather than only when they happen
  // to look for it. See utils/unloggedVisits.ts.
  const unloggedVisits = ref<UnloggedVisit[]>([])
  // And the ones something already paid for, so the dialog can say so before
  // "not on the calendar" invents a second visit on the same day.
  const coveredVisits = ref<CoveredVisit[]>([])
  // And today's bookings nobody has been checked in for: checking one out takes
  // the session itself, so logging it here as well would take two.
  const bookedToday = ref<BookedVisit[]>([])
  // The ones nothing has paid for at all -- what the bono card warns about. A
  // visit paid at the walk-in price is offered by Log session too, but is not
  // missing anything.
  const unpaidVisits = computed(() => unloggedVisits.value.filter((v) => !v.paidInvoice))
  const loadingUnlogged = ref(false)
  async function loadUnlogged() {
    loadingUnlogged.value = true
    try {
      const found = await loadUnloggedVisits(supabase, props.patientId)
      unloggedVisits.value = found.unlogged
      coveredVisits.value = found.covered
      bookedToday.value = found.bookedToday
    } finally {
      loadingUnlogged.value = false
    }
  }

  // The bono the Log session dialog is open for.
  const logDialogFor = ref<PackagePurchaseRow | null>(null)
  function openLogSession(purchase: PackagePurchaseRow) {
    logDialogFor.value = purchase
    // Fresh, not the copy from page load: someone may have checked the patient
    // in, or logged a session from the calendar, since.
    loadUnlogged()
  }
  async function onLogSessionConfirm(choice: LogSessionChoice) {
    if (!logDialogFor.value) return
    try {
      await useSession(logDialogFor.value, choice)
    } finally {
      // Closed on the failure paths too: each of them has already said why and
      // reloaded, and the dialog's copy of the bono is stale after a refused
      // claim.
      logDialogFor.value = null
    }
  }

  async function useSession(purchase: PackagePurchaseRow, choice: LogSessionChoice) {
    if (purchase.sessions_used >= purchase.sessions_total || loggingSessionFor.value) return
    // The button is disabled for a closed bono, but the counter is not what
    // makes it unusable -- a closed bono keeps whatever sessions were left on it
    // -- so nothing here would otherwise stop a stale copy of the row from
    // drawing one.
    if (purchase.is_closed) return
    if (!store.accountId || !store.currentClinicId) return

    // What the patient actually paid per visit when they bought the bono, not
    // whatever an appointment type charges walk-ins -- the same rate the visit
    // checkout charges, with the last session taking the rounding's remainder
    // (utils/visitCharging bonoNextSessionCents). `purchase.sessions_used` is
    // the count the compare-and-set below claims from.
    const perSessionCents = bonoNextSessionCents(purchase)

    // The dialog is the confirmation: it has already said which visit, how many
    // sessions are left afterwards and what is charged. A visit from the
    // calendar is used as it stands; only "not on the calendar" invents one.
    const visit = choice.kind === 'visit' ? choice.visit : null
    const dateStr = choice.kind === 'new' ? choice.dateStr : calendarDateKey(new Date(choice.visit.starts_at))
    const isToday = dateStr === calendarDateKey(new Date())

    loggingSessionFor.value = purchase.id
    try {
      // Compare-and-set on the count we were rendered with, mirroring
      // usePackageSession: a shared bono can be drawn on from another patient's
      // screen at the same time, and both writes computing used + 1 would give
      // up one session while billing for two.
      const { data: claimed } = await supabase
        .from('package_purchases')
        .update({ sessions_used: purchase.sessions_used + 1 })
        .eq('id', purchase.id)
        .eq('sessions_used', purchase.sessions_used)
        .select('id')
        .maybeSingle()
      if (!claimed) {
        // A refused write looks exactly like a lost race: utils/bonoClaim tells them apart.
        showToast(await bonoClaimMissedMessage(supabase, purchase.id, purchase.sessions_used, t), 'error', 10000)
        await loadAll()
        return
      }

      const now = new Date()
      // The invented appointment's own clock: "now" for the common case, noon
      // on the picked day for a backdated entry -- noon rather than midnight
      // so a timezone conversion can never push it onto the day before.
      const visitTime = isToday ? now : new Date(`${dateStr}T12:00:00`)
      let appointmentId = visit?.id ?? null
      let usedAt = visit?.starts_at ?? visitTime.toISOString()

      if (!appointmentId) {
        // Genuinely off-calendar: a visit that happened without ever being
        // booked. Only then is one invented -- no appointment type to take a
        // duration from, so the schema's own default stands in.
        const ends = new Date(visitTime.getTime() + 30 * 60000)
        const { data: appointment, error: appointmentError } = await supabase
          .from('appointments')
          .insert({
            account_id: store.accountId,
            clinic_id: store.currentClinicId,
            patient_id: props.patientId,
            // The patient's own practitioner, not whoever is logged in. This
            // used to record the front desk: one patient's bono visit
            // went down as recepcion@example.test, a reception account that is
            // not a practitioner at all, which also takes the visit out of the
            // treating practitioner's income. The signed-in member is only the
            // last resort, for a patient with nobody assigned.
            practitioner_id: patientDefaultPractitionerId.value ?? store.teamMember?.id ?? null,
            starts_at: visitTime.toISOString(),
            ends_at: ends.toISOString(),
            status: 'completed',
          })
          .select('id')
          .single()
        if (appointmentError || !appointment) {
          // Stop rather than carry on with no visit. Carrying on is what this
          // used to do: the error was discarded, the session was recorded with
          // appointment_id null, and the patient's bono lost a session that
          // belonged to no visit, with nothing on screen to say so. The session
          // was already claimed above, so give it back -- compare-and-set on the
          // count just written, so a concurrent draw is not undone with it.
          await supabase
            .from('package_purchases')
            .update({ sessions_used: purchase.sessions_used })
            .eq('id', purchase.id)
            .eq('sessions_used', purchase.sessions_used + 1)
          const detail = appointmentError ? ` (${appointmentError.message})` : ''
          showToast(
            t(
              `The visit could not be recorded, so no session was used. Try again.${detail}`,
              `No se pudo registrar la visita, así que no se ha usado ninguna sesión. Inténtalo de nuevo.${detail}`,
            ),
            'error',
            10000,
          )
          await loadAll()
          return
        }
        appointmentId = appointment.id
        usedAt = visitTime.toISOString()
      }

      // A visit paid at the walk-in price before the bono was bought: what was
      // paid on its receipt now pays towards the bono, and the receipt becomes
      // the session's charge below. Moved first, so the charge reads the
      // receipt with nothing on it -- the same as a visit nobody had paid for.
      // The factura for that money stands: it was received, and still was.
      // See utils/unloggedVisits.paidVisitToMove.
      const paidReceiptId = visit?.paidInvoice?.id ?? null
      if (paidReceiptId) {
        const { error: moveError } = await supabase
          .from('payments')
          .update({ invoice_id: null, purpose: 'bono', package_purchase_id: purchase.id })
          .eq('invoice_id', paidReceiptId)
        if (moveError) {
          // Nothing else written yet bar the claim: give the session back.
          await supabase
            .from('package_purchases')
            .update({ sessions_used: purchase.sessions_used })
            .eq('id', purchase.id)
            .eq('sessions_used', purchase.sessions_used + 1)
          showToast(
            t(
              `The payment could not be moved to the bono, so no session was used. (${moveError.message})`,
              `No se pudo pasar el pago al bono, así que no se ha usado ninguna sesión. (${moveError.message})`,
            ),
            'error',
            10000,
          )
          await loadAll()
          return
        }
      }

      // The visit on the bono's own history.
      const { error: sessionError } = await supabase.from('package_sessions').insert({
        account_id: store.accountId,
        patient_id: props.patientId,
        package_purchase_id: purchase.id,
        appointment_id: appointmentId,
        amount_cents: perSessionCents,
        used_at: usedAt,
      })
      if (sessionError) {
        // The count was already taken above; with no row for the visit the bono
        // would be one session short and its history would not say where it
        // went. Given back, as the two failures above do, and nothing charged.
        await supabase
          .from('package_purchases')
          .update({ sessions_used: purchase.sessions_used })
          .eq('id', purchase.id)
          .eq('sessions_used', purchase.sessions_used + 1)
        showToast(
          t(
            `The session could not be recorded, so none was used. Try again. (${sessionError.message})`,
            `No se pudo registrar la sesión, así que no se ha usado ninguna. Inténtalo de nuevo. (${sessionError.message})`,
          ),
          'error',
          10000,
        )
        await loadAll()
        return
      }

      // And its charge, at the bono's per-session rate. This is what draws the
      // prepayment down: the money went into the balance when the bono was
      // bought, and each visit takes its share back out. Marked paid where the
      // (family) balance already covers it, the rule the imported history follows.
      //
      // On the receipt the visit already has, the same way the calendar does it
      // (utils/bonoVisitInvoice). This used to VOID that receipt and raise a new
      // one: one receipt carrying only the visit lost nothing but its number's
      // meaning, but one carrying extras -- a product sold at the visit -- had
      // them voided with it, so money genuinely owed stopped being owed. Now the
      // visit's line is what goes, extras stay on their receipt, and a receipt
      // with nothing else on it simply becomes the session's charge.
      const { error: chargeError } = await chargeBonoVisit(supabase, {
        accountId: store.accountId!,
        patientId: props.patientId,
        appointmentId: appointmentId!,
        perSessionCents,
        bonoName: purchase.package_name,
        bonoPurchaseId: purchase.id,
        ownBalanceCents: balanceCents.value,
        reusePaidReceiptId: paidReceiptId,
      })
      if (chargeError) {
        showToast(
          t(`The session was logged, but its charge could not be recorded: ${chargeError}`, `La sesión se ha registrado, pero no se ha podido registrar su cargo: ${chargeError}`),
          'error',
          10000,
        )
      }

      // A visit from the calendar is now settled, so it is completed -- as the
      // calendar's own bono checkout completes it. Only an invented visit was
      // ever written completed: one picked from the calendar kept whatever it
      // had, and a checked-in patient's stayed "booked" at checkout: a session
      // logged and charged here still showed on the calendar as waiting to be
      // charged. Booked only: a
      // cancellation or no-show is not something logging a session overrides.
      if (visit) {
        const { error: completeError } = await supabase.from('appointments').update({ status: 'completed' }).eq('id', visit.id).eq('status', 'booked')
        if (completeError) {
          showToast(
            t(
              `The session was logged, but the visit could not be marked as completed: ${completeError.message}`,
              `La sesión se ha registrado, pero no se ha podido marcar la visita como completada: ${completeError.message}`,
            ),
            'error',
            10000,
          )
        }
      }

      // Deliberately fires no appointment.completed/invoice.paid automation:
      // this is a back-office correction for a visit that already happened, and
      // the campaigns hanging off those events (review requests, confirmations)
      // would message the patient about it days late.
      await loadAll()
    } finally {
      loggingSessionFor.value = null
    }
  }

  // Deleting a bono asks what happens to the money paid towards it and the
  // sessions drawn from it (PatientsVoidBonoDialog, void_bono). A bare delete
  // used to leave both behind, unlinked: the money read as credit and the
  // sessions kept covering their visits for no bono.
  const voidingBono = ref<PackagePurchaseRow | null>(null)
  function deletePackagePurchase(purchase: PackagePurchaseRow) {
    voidingBono.value = purchase
  }
  async function onBonoVoided() {
    voidingBono.value = null
    await Promise.all([loadAll(), loadFacturas()])
  }

  // --- Regalar bono and Cambiar por otro bono -------------------------------
  const moneyWords = { t, methodName, formatShortDate, formatShortDateYear }
  const bonoMoney = (p: PackagePurchaseRow) => bonoMoneyOf(linkedPaymentsFor(p), moneyLedger.value)
  const giftingBono = ref<InstanceType<typeof PatientsGiftBonoDialog>['$props'] | null>(null)
  function openGiftBono(p: PackagePurchaseRow) {
    const money = bonoMoney(p)
    giftingBono.value = { bono: p, creditCents: money.creditCents, payment: giftBonoPayment(money, moneyLedger.value, moneyWords) }
  }
  async function onBonoGifted() {
    giftingBono.value = null
    showToast(t('Bono gifted.', 'Bono regalado.'))
    await Promise.all([loadAll(), loadFacturas()])
  }
  const swappingBono = ref<PackagePurchaseRow | null>(null)
  async function onBonoSwapped() {
    swappingBono.value = null
    showToast(t('Bono swapped.', 'Bono cambiado.'))
    await Promise.all([loadAll(), loadFacturas()])
  }

  // Everything done to a bono, behind its ⋯. Managing the PURCHASE -- its
  // payments, who it is shared with, its price -- is the owner's card only: a
  // relative it is shared with can draw a session from it and nothing else.
  function bonoMenu(p: PackagePurchaseRow): UiMenuItemDef[] {
    const linked = linkedPaymentsFor(p).length
    const shares = shareCounts.value[p.id]
    const own = !p.shared
    const manage = own && canManagePackages.value
    const first: UiMenuItemDef[] = [
      ...(canManagePackages.value ? [{ label: loggingSessionFor.value === p.id ? t('Logging…', 'Registrando…') : t('Log session', 'Registrar sesión'), action: () => openLogSession(p), disabled: !bonoUsable(p, bonoToday) || loggingSessionFor.value !== null, cy: 'log-session-open' }] : []),
      ...(own && canTakePayments.value ? [{ label: t('Link payment', 'Vincular pago') + (linked ? ` (${linked})` : ''), action: () => toggleLinkPayment(p.id), cy: 'bono-link-payment' }] : []),
      ...(manage ? [{ label: t('Share', 'Compartir') + (shares ? ` (${shares})` : ''), action: () => toggleShares(p.id), cy: 'bono-share' }] : []),
      ...(manage ? [{ label: bonoExpired(p) ? bonoExpiryButtonLabel(p, bonoToday, t) : t('Expiry', 'Caducidad'), action: () => { expiringBono.value = p }, cy: 'bono-expiry-open' }] : []),
    ]
    const money: UiMenuItemDef[] = [
      ...(manage && !p.gifted_at && !p.is_closed ? [{ label: t('Gift bono', 'Regalar bono'), action: () => openGiftBono(p), cy: 'bono-gift' }] : []),
      ...(manage && !p.gifted_at && !p.is_closed ? [{ label: t('Swap for another bono', 'Cambiar por otro bono'), action: () => { swappingBono.value = p }, cy: 'bono-swap' }] : []),
      ...(own && !p.gifted_at && bonoRefundPlanFor(p) ? [{ label: t('Refund', 'Reembolsar'), action: () => openBonoRefund(p), cy: 'bono-refund-open' }] : []),
    ]
    const last: UiMenuItemDef[] = manage ? [{ label: t('Delete bono', 'Eliminar bono'), action: () => deletePackagePurchase(p), danger: true, cy: 'bono-delete' }] : []
    // A line above the first of each group.
    return [first, money, last].filter((g) => g.length).flatMap((g, i) => g.map((item, j) => (i > 0 && j === 0 ? { ...item, divider: true } : item)))
  }

  // --- Bonos that expire (20261214161824, PatientsBonoExpiryDialog) ---------
  // The card says where a bono stands against its date: grey while it is far,
  // amber in its last 30 days, and "Caducado" once it has come -- then it offers
  // no session, has no value left, and "Ampliar caducidad" is the way back.
  const bonoToday = bonoLocalToday()
  const expiringBono = ref<PackagePurchaseRow | null>(null)
  const bonoDate = (iso: string) => formatShortDateYear(`${iso}T12:00:00`)
  function bonoExpired(p: PackagePurchaseRow): boolean {
    return bonoIsExpired(p, bonoToday)
  }
  // The words after the price line: "caduca el 14 dic 2027", "caduca en 12 días,
  // el 26 dic", "caduca 6 meses después de la 1.ª sesión" (utils/bonoExpiry).
  function bonoExpiryNote(p: PackagePurchaseRow): { text: string; soon: boolean } | null {
    return bonoCardExpiryNote(p, bonoToday, t, bonoDate)
  }
  async function onBonoExpiryChanged() {
    expiringBono.value = null
    await loadAll()
  }

  // --- Package sharing: explicit, staff-managed beneficiaries (not inferred
  // from any family/tutor relationship) -- shared patients can then draw down
  // sessions from this same purchase via usePackageSession/useSession
  // elsewhere, since those already just take a purchase id.
  // One bono's panel open at a time (PatientsBonoSharesPanel); the count is
  // what it reports, for the button's "Compartir (2)".
  const openSharesPackageId = ref<string | null>(null)
  const shareCounts = ref<Record<string, number>>({})
  function toggleShares(packageId: string) {
    openSharesPackageId.value = openSharesPackageId.value === packageId ? null : packageId
  }

  // PatientsActivateMembershipForm made a membership, and maybe a receipt and factura.
  async function onMembershipActivated() {
    await Promise.all([loadAll(), loadFacturas()])
  }

  async function setMembershipStatus(m: PatientMembershipRow, status: string) {
    const { error } = await supabase.from('patient_memberships').update({ status }).eq('id', m.id)
    if (error) {
      showToast(t('The membership was not changed. Try again.', 'No se ha cambiado la membresía. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
      // Reloaded so the row is drawn again from what the membership still is.
      await loadAll()
      return
    }
    if (status === 'cancelled') fire('membership.removed', { patientId: props.patientId, membershipId: m.id })
    await loadAll()
  }

  function paymentsFor(membershipId: string) {
    return membershipPayments.value.filter((p) => p.patient_membership_id === membershipId)
  }

  async function logPayment(m: PatientMembershipRow, status: 'paid' | 'failed') {
    // The 1st of this month at the clinic. A local Date set to the 1st and read
    // back with toISOString() was the last day of the previous month for the
    // first hour of every month.
    const periodStart = `${today.value.slice(0, 7)}-01`
    const { error } = await supabase.from('membership_payments').insert({
      account_id: store.accountId!,
      patient_membership_id: m.id,
      period_start: periodStart,
      amount_cents: m.price_cents,
      status,
    })
    if (error) {
      showToast(t('The payment was not logged. Try again.', 'No se ha registrado el pago. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
      return
    }
    await loadAll()
  }

  // What "Owed now" is made of, under it: each unpaid receipt, oldest first
  // ("since when" is the useful half of "how much"), with what is left on it.
  // It used to name the oldest one only, and the other figures on this tab --
  // Balance, Available -- were left to explain the rest, which they could not.
  //
  // Owed now is the smaller of two readings (utils/owing.ts): what the receipts
  // say is unpaid, and invoiced minus paid. Where money came in without
  // settling a particular receipt -- a bono sale, an imported payment -- the
  // receipts add up to more than is owed, and the difference is a line of its
  // own, so the list always adds up to the figure above it.
  const owedReceipts = computed(() => owedReceiptsOf(invoices.value, ledgerPayments.value))
  const unallocatedCents = computed(() => Math.max(0, owedReceipts.value.reduce((sum, r) => sum + r.leftCents, 0) - outstandingCents.value))

  // Which card, not just whether. See server/api/stripe/card-details -- read
  // live, because a reissued card changes its expiry under us and a stale
  // last-four is worse than none.
  interface CardDetails { brand: string; last4: string; expMonth: number; expYear: number }
  const cardDetails = ref<CardDetails | null>(null)
  async function loadCardDetails() {
    cardDetails.value = null
    if (!hasCard.value) return
    try {
      const res = await useStaffFetch<{ card: CardDetails | null }>('/api/stripe/card-details', {
        method: 'POST',
        body: { patientId: props.patientId },
      })
      cardDetails.value = res.card
    } catch {
      // Without billing_config, or with Stripe unreachable, the card still
      // exists -- the screen just cannot name it.
      cardDetails.value = null
    }
  }
  watch(hasCard, loadCardDetails, { immediate: true })

  /** "Visa •••• 4242" and "04/27" (utils/cardDetails). */
  const cardLabel = computed(() => (cardDetails.value ? cardLabelText(cardDetails.value) : null))
  const cardExpiry = computed(() => (cardDetails.value ? cardExpiryText(cardDetails.value.expMonth, cardDetails.value.expYear) : null))

  // Where credit that has already been spent went (utils/owing).
  const creditAppliedNote = computed(() => appliedCreditNote(ledgerCredits.value, invoices.value, t, formatMoney))

  /** Bonos with sessions still on them -- what the patient already holds. */
  // Since the summary card stopped listing bonos, this is only asked whether
  // the patient has anything on account at all -- so a bono PracticeHub has
  // closed does not count, the same way its sessions do not count as money in
  // committedBonoCents. A closed bono and no credit reads "Nothing on account",
  // which is what the figures beside it say.
  const activePurchases = computed(() => purchases.value.filter((p) => !p.is_closed && p.sessions_total - p.sessions_used > 0))

  return {
    canManagePackages,
    canTakePayments,
    facturas,
    addresseeById,
    patientDefaultPractitionerId,
    facturaPatient,
    loadFacturas,
    moneyLedger,
    facturaAnnulQuestion,
    refundFactura,
    onFacturasChanged,
    hasProducts,
    loadHasProducts,
    onMoneyAdded,
    owedOnReceipt,
    coveredElsewhereCents,
    removingCard,
    pendingAsk,
    askBusy,
    answerAsk,
    createCardLink,
    removeCard,
    removeCardNow,
    stripeCustomer,
    schedules,
    stripeEvents,
    autopayFormFor,
    invoices,
    lineItemDescriptions,
    ledgerPayments,
    otherBonoPayments,
    ledgerCredits,
    ledgerPackageSessions,
    lineItemBonoIds,
    ledgerSharedBonoDraws,
    ledgerLoading,
    ledgerError,
    packagesLoading,
    membershipsLoading,
    purchases,
    patientMemberships,
    membershipPayments,
    fetchLedger,
    loadAll,
    gocardlessConnected,
    mandates,
    scheduleProviders,
    directDebitCharges,
    pendingDdLink,
    gocardlessPaymentRefs,
    gocardlessPaymentIds,
    directDebitNextCharge,
    loadDirectDebit,
    usableMandate,
    mandateLabel,
    canSendDirectDebitLink,
    onLedgerCreditsChanged,
    sendingInvoiceId,
    sendResultInvoiceId,
    sendResultMessage,
    sendInvoiceEmail,
    deleteInvoice,
    deleteInvoiceNow,
    changePaymentMethod,
    correctingAmount,
    correctingAmountBusy,
    openCorrectAmount,
    correctPaymentAmount,
    changePaymentDate,
    deletePayment,
    deletePaymentNow,
    writeOffInvoice,
    writeOffInvoiceNow,
    refundableCentsFor,
    refundablePaymentCentsFor,
    refundingBono,
    bonoRefundPlanFor,
    bonoRefundPaymentIds,
    openBonoRefund,
    openBonoRefundForPayment,
    onBonoRefund,
    bonoRefundReason,
    bonoRefundCheck,
    createRefund,
    hasCard,
    unpaidInvoices,
    committedBonoCents,
    availableCents,
    paidAheadCents,
    scheduleForPackage,
    scheduleForMembership,
    eventsForSchedule,
    chargesForSchedule,
    onAutopayStarted,
    cancelAutopay,
    cancelAutopayNow,
    packageInvoice,
    packageInvoiceIsValid,
    packageRemainingValueCents,
    packageOwedCents,
    packageDueCents,
    packagePosition,
    packageInstallmentLine,
    collectOnPackageId,
    collectOnPackage,
    onBonoCollected,
    openLinkPaymentId,
    candidatePaymentsFor,
    linkedPaymentsFor,
    toggleLinkPayment,
    loggingSessionFor,
    unloggedVisits,
    coveredVisits,
    bookedToday,
    unpaidVisits,
    loadingUnlogged,
    loadUnlogged,
    logDialogFor,
    openLogSession,
    onLogSessionConfirm,
    useSession,
    voidingBono,
    deletePackagePurchase,
    onBonoVoided,
    moneyWords,
    bonoMoney,
    giftingBono,
    openGiftBono,
    onBonoGifted,
    swappingBono,
    onBonoSwapped,
    bonoMenu,
    bonoToday,
    expiringBono,
    bonoDate,
    bonoExpired,
    bonoExpiryNote,
    onBonoExpiryChanged,
    openSharesPackageId,
    shareCounts,
    toggleShares,
    onMembershipActivated,
    setMembershipStatus,
    paymentsFor,
    logPayment,
    owedReceipts,
    unallocatedCents,
    cardDetails,
    loadCardDetails,
    cardLabel,
    cardExpiry,
    creditAppliedNote,
    activePurchases,
    can,
    formatShortDate,
    formatShortDateYear,
    balanceCents,
    outstandingCents,
    creditLedgerCents,
    spendableCreditCents,
    lifetimeCents,
    refreshCreditSummary,
    refreshWithDetail,
    issueRectificativa,
    ensurePaymentMethodsLoaded,
    methodName,
    ensureBillingTemplatesLoaded,
    packageTemplates,
    showToast,
  }
}

/** What a member pays by: the period copied when they signed up, else the plan's. */
export function memberPeriod(m: { billing_interval: string | null; billing_interval_count: number | null; memberships: { billing_interval: string; billing_interval_count: number } | null }) {
  return m.billing_interval ? { billing_interval: m.billing_interval, billing_interval_count: m.billing_interval_count ?? 1 } : m.memberships
}
