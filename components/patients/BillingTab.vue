<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import { bonoExpiryDaysLeft, bonoExpiryLengthText, bonoExpiryState, bonoLocalToday, readBonoExpiryRule } from '~/utils/bonoExpiry'
import { searchNameFilter } from '~/utils/searchText'
import { bonoOwedCents } from '~/utils/bonoOwed'
import { recordBonoPayment, recordBonoSale, specialBonoPriceCents } from '~/utils/bonoSale'
import { bonoDueCents, installmentBeingPaid, installmentOptionLabel, installmentPlanOf, installmentsDue, optionFirstCents, optionTotalCents, planAmounts, plazosPaid, readInstallmentOptions } from '~/utils/bonoInstallments'
import { settleInvoiceIfCovered } from '~/utils/settleInvoice'
import { owedByInvoice } from '~/utils/owing'
import { validSpanishTaxId } from '~/utils/spanishTaxId'
import { isReceipt } from '~/utils/paymentReceipts'
import { onAccountShareCents, paymentRefundableCents } from '~/utils/paymentRefund'
import { bonoAfterRefund, bonoRefundAmountValid, bonoRefundChargeCorrectionCents, bonoRefundPlan, type BonoRefundMode, type BonoRefundPlan, type BonoRefundUpdate } from '~/utils/bonoRefund'
import { chargeBonoVisit } from '~/utils/bonoVisitInvoice'
import type { LedgerPackageSession } from '~/utils/ledgerBonoVisits'
import type { SharedBonoDrawLedgerRow } from '~/composables/usePatientFinancialSummary'
import { backdatedPaidAt, isFuturePaymentDate, todayPaymentDate } from '~/utils/paymentDate'
import { bonoNextSessionCents, bonoRemainingValueCents, bonoVisitChargeCents } from '~/utils/visitCharging'
import { loadUnloggedVisits, type BookedVisit, type CoveredVisit, type LogSessionChoice, type UnloggedVisit } from '~/utils/unloggedVisits'

const props = defineProps<{ patientId: string; openPaymentTrigger?: boolean; refundInvoiceId?: string | null; contactBlocked?: boolean }>()
const emit = defineEmits<{ paymentTriggerConsumed: [] }>()

interface InvoiceRow {
  id: string
  invoice_number: string
  status: string
  total_cents: number
  created_at: string
  is_refund: boolean
  refunds_invoice_id: string | null
  refunds_payment_id: string | null
  /** The visit it is for: how the ledger pairs a bono visit's receipt with its session. */
  appointment_id?: string | null
}
interface PackagePurchaseRow {
  id: string
  package_name: string
  sessions_total: number
  sessions_used: number
  price_cents: number
  purchased_at: string
  invoice_id: string | null
  // What PracticeHub said was still outstanding on this bono when it was
  // imported (0174). Null on a bono created here, where the invoice is the
  // record of what is owed.
  owed_cents: number | null
  // Set when the bono was imported (PracticeHub's id); null on one sold here.
  // utils/bonoOwed needs it: only an imported bono's owed_cents is already
  // net of the payments imported with it.
  external_reference?: string | null
  // Sold in plazos under one of its template's split options: how many, and
  // what each costs -- installment_cents when they are all the same,
  // installment_amounts when they differ. price_cents is their sum. Null:
  // paid at once.
  installments?: number | null
  installment_cents?: number | null
  installment_amounts?: number[] | null
  // PracticeHub has deactivated this bono. It keeps whatever was on its
  // counter, and it is still listed here -- the visits it paid for are real
  // history -- but it is not money the patient can draw on and no session
  // comes off it. See the is_closed migration.
  is_closed?: boolean
  // Bonos that expire (20261214161824): the first day it can no longer be
  // used, and the rule it was sold with. Past its date the database closes it
  // (is_closed), and the card says "Caducado" rather than "Cerrado".
  expires_at?: string | null
  expires_after_count?: number | null
  expires_after_unit?: string | null
  expires_from?: string | null
  // Invoiced in full when it was sold, so a session from it costs nothing
  // more (utils/visitCharging.bonoVisitChargeCents).
  charged_at_purchase?: boolean
  // Set only for a bono shared TO this patient (they're a beneficiary, not
  // the owner) -- see fetchLedger(). Owner-only actions (Share, Delete,
  // collecting payment against the owner's own invoice) are hidden for
  // these; only using a session is something a beneficiary can do too.
  shared?: boolean
  ownerName?: string
}
interface PatientMembershipRow {
  id: string
  membership_name: string
  price_cents: number
  status: string
  started_at: string
  // The period this member signed up on, copied from the plan when the
  // membership was created -- so editing the plan later does not re-state
  // what existing members pay. The plan's own period is the fallback for a
  // row from before that copy existed.
  billing_interval: string | null
  billing_interval_count: number | null
  memberships: { billing_interval: string; billing_interval_count: number } | null
}
function memberPeriod(m: { billing_interval: string | null; billing_interval_count: number | null; memberships: { billing_interval: string; billing_interval_count: number } | null }) {
  return m.billing_interval ? { billing_interval: m.billing_interval, billing_interval_count: m.billing_interval_count ?? 1 } : m.memberships
}
interface MembershipPaymentRow {
  id: string
  patient_membership_id: string
  period_start: string
  amount_cents: number
  status: string
}
interface StripeCustomerRow { stripe_customer_id: string; default_payment_method_id: string | null }
interface PaymentScheduleRow {
  id: string
  package_purchase_id: string | null
  patient_membership_id: string | null
  interval: string
  interval_count: number
  installments_total: number | null
  installments_paid: number
  status: string
}
interface StripeEventRow { id: string; payment_schedule_id: string; period_start: string; amount_cents: number; status: string }
interface LedgerPaymentRow { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; package_purchase_id: string | null; external_reference: string | null; purpose: string | null; created_by: string | null; stripe_payment_intent_id: string | null; team_members: { full_name: string | null } | null }
// A payment linked to one of this patient's own bonos but taken
// on ANOTHER patient's record -- see fetchLedger(). Not part of this
// patient's ledger, only of what the bono has been paid.
interface OtherBonoPaymentRow { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; package_purchase_id: string | null; external_reference: string | null; purpose: string | null; patient_id: string; patients: { first_name: string; last_name: string | null } | null }
interface LedgerCreditRow { id: string; amount_cents: number; reason: string | null; method: string | null; invoice_id: string | null; payment_id: string | null; created_at: string }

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

// The message shown when a payment insert is refused. Every flow that writes
// a payment reads its error now: they used to carry on regardless, closing
// the panel as if the money had been taken, or -- worse -- writing the paired
// account_credits row with nothing behind it.
function paymentRefusedMessage(error: { message?: string } | null) {
  return t('The payment could not be recorded', 'No se pudo registrar el pago') + (error?.message ? `: ${error.message}` : '.')
}
const { fire } = useAutomations()
const t = useT()
const today = useClinicToday()
const { formatShortDate, formatShortDateYear } = useDates()
const { preference: lang } = useLang()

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
const { balanceCents, outstandingCents, creditLedgerCents, bonoValueCents, spendableCreditCents, lifetimeCents, refresh: refreshCreditSummary, refreshWithDetail } =
  usePatientFinancialSummary(() => props.patientId, { manual: true })
const { issueFactura, issueRectificativa, annulFactura } = useFacturas()
const { methods: paymentMethods, ensureLoaded: ensurePaymentMethodsLoaded, defaultMethod, labelFor: methodLabel } = usePaymentMethods()

// The documents the patient has actually been given, as opposed to the charges
// that drive their balance. Kept as its own list rather than mixed into the
// ledger: one is a fiscal record and the other is arithmetic, and the whole
// point of separating them was that conflating the two is what caused the
// confusion in the first place.
interface FacturaRow {
  id: string
  number: string
  kind: string
  description: string
  amount_cents: number
  issued_at: string
  recipient_nif: string | null
  /** A minor's tutor, when the factura is in their name (20261021173018). */
  recipient_patient_id: string | null
  // Null once the payment this documented has been deleted. The factura still
  // stands -- a number issued in a correlative series cannot just disappear --
  // but it no longer matches any money, which someone has to resolve.
  payment_id: string | null
  rectifies_factura_id: string | null
  /** Annulled with a registro de anulación (annul_factura): documents nothing. */
  annulled_at: string | null
}
const facturas = ref<FacturaRow[]>([])
const sendingFacturaId = ref('')
const facturaSendResult = ref<Record<string, string>>({})

// One request (patient_facturas) for what was three, the third waiting on
// the second: the patient's NIF and usual practitioner, their facturas, and
// whoever the ones in a tutor's name are addressed to.
async function loadFacturas() {
  const { data } = await supabase.rpc('patient_facturas' as never, { p_patient_id: props.patientId } as never)
  const found = (data ?? {}) as unknown as {
    patient: { national_id: string | null; default_practitioner_id: string | null } | null
    facturas: FacturaRow[] | null
    addressees: { id: string; first_name: string; last_name: string | null; national_id: string | null }[] | null
  }
  patientNationalId.value = found.patient?.national_id ?? null
  patientDefaultPractitionerId.value = found.patient?.default_practitioner_id ?? null
  facturas.value = found.facturas ?? []
  // Whoever the facturas in a tutor's name are addressed to: their name for
  // the list, their NIF for the warning below.
  addresseeById.value = new Map((found.addressees ?? []).map((p) => [p.id, { name: fullNameOf(p), nif: p.national_id }]))
}

// What a factura still documents once its rectificativas are taken off. A
// refund rectifies part or all of one; annulling it rectifies the rest.
function facturaOutstandingCents(f: FacturaRow): number {
  // Annulled outright: the AEAT holds it as annulled, so it documents nothing.
  if (f.annulled_at) return 0
  const rectified = facturas.value
    .filter((r) => r.kind === 'rectificativa' && r.rectifies_factura_id === f.id)
    .reduce((sum, r) => sum + r.amount_cents, 0)
  return f.amount_cents + rectified
}

// A factura whose payment was removed, and which nothing has cancelled yet.
// That is the only kind that can be annulled: the money it documents was
// never taken, so it needs a rectificativa with no refund behind it. One whose
// payment still stands documents money the clinic did receive, and the way to
// undo that is a refund, which records the money going back as well.
function canAnnulFactura(f: FacturaRow): boolean {
  return !f.payment_id && f.kind !== 'rectificativa' && facturaOutstandingCents(f) > 0
}

// Annul a factura whose payment was recorded in error -- one of two ways.
//
// 'anulacion' (the default): a VERI*FACTU registro de anulación, through
// annul_factura(). The AEAT's own procedure for a factura that should never
// have been issued: the alta is marked annulled, nothing negative is issued.
//
// 'rectificativa': the original route, below. A rectificativa for the
// outstanding amount that cancels it, kept for when the clinic prefers the
// correction to be a document of its own.
//
// Removing the payment (deletePayment) leaves its factura on the series --
// numbers in a correlative series cannot disappear -- documenting money that
// never came in. Until now the only rectificativa the app could issue was a
// refund's, and a refund needs a payment to refund and records money going
// back to the patient, which here never left. So this was done by hand in
// the database (R-2026-0006, R-2026-0007).
//
// It issues the rectificativa alone: no payment, no receipt, nothing on the
// balance, because no money moves.
const annullingFactura = ref<FacturaRow | null>(null)
const annulReason = ref('')
const annulBusy = ref(false)
const annulMode = ref<'anulacion' | 'rectificativa'>('anulacion')
async function confirmAnnulFactura() {
  const f = annullingFactura.value
  if (!f || !canAnnulFactura(f)) return
  annulBusy.value = true
  if (annulMode.value === 'anulacion') {
    const ok = await annulFactura(f.id, annulReason.value.trim() || null)
    annulBusy.value = false
    if (!ok) return
    annullingFactura.value = null
    annulReason.value = ''
    annulMode.value = 'anulacion'
    showToast(t(`${f.number} annulled`, `${f.number} anulada`))
    await loadFacturas()
    return
  }
  const issued = await issueRectificativa({
    accountId: store.accountId!,
    patientId: props.patientId,
    paymentId: null,
    amountCents: facturaOutstandingCents(f),
    rectifiesFacturaId: f.id,
    rectifiesNumber: f.number,
    reason: annulReason.value || t('payment recorded in error, no money was taken', 'cobro registrado por error, no se cobró nada'),
  })
  annulBusy.value = false
  // useFacturas has already said why, on screen.
  if (!issued) return
  annullingFactura.value = null
  annulReason.value = ''
  annulMode.value = 'anulacion'
  showToast(t(`${f.number} annulled with ${issued.number}`, `${f.number} anulada con ${issued.number}`))
  await loadFacturas()
}

// A factura by WhatsApp, beside "Send" (which emails it): disabled, saying
// why, until the clinic has chosen its template and the patient has a number.
const whatsapp = useInvoiceWhatsApp(() => props.patientId)

async function sendFactura(id: string) {
  sendingFacturaId.value = id
  try {
    await useStaffFetch(`/api/facturas/${id}/send`, { method: 'POST' })
    facturaSendResult.value = { ...facturaSendResult.value, [id]: t('Sent', 'Enviada') }
  } catch (e: any) {
    facturaSendResult.value = { ...facturaSendResult.value, [id]: e?.data?.statusMessage ?? t('Failed', 'Error') }
  }
  sendingFacturaId.value = ''
}

// A full invoice needs a NIF. It is deliberately not collected at the counter
// -- nothing should stop a payment being taken -- so this is where reception
// is told it is still missing, and the document picks it up the moment it is
// added to the patient record.
const patientNationalId = ref<string | null>(null)
// Who a logged session belongs to when it has to invent the visit.
const patientDefaultPractitionerId = ref<string | null>(null)
// A valid one: an ID on file that the AEAT would not take as a NIF -- a wrong
// check letter, a passport -- is sent as no recipient at all (registroAlta),
// so for this purpose it is still missing.
const addresseeById = ref(new Map<string, { name: string; nif: string | null }>())
// The NIF a factura is sent with: the tutor's when it is in their name.
const facturaNif = (f: FacturaRow) => f.recipient_nif ?? (f.recipient_patient_id ? (addresseeById.value.get(f.recipient_patient_id)?.nif ?? null) : patientNationalId.value)
const facturasMissingNif = computed(() => facturas.value.filter((f) => f.kind === 'full' && !f.annulled_at && !validSpanishTaxId(facturaNif(f))))
const missingNifIsTutors = computed(() => facturasMissingNif.value.length > 0 && facturasMissingNif.value.every((f) => !!f.recipient_patient_id))
const { packageTemplates, membershipTemplates, ensureLoaded: ensureBillingTemplatesLoaded } = useBillingTemplates()
const addCreditAmount = ref('')
const addCreditReason = ref('')
const addCreditMethod = ref<string>('cash')
// The day the money came in -- today unless the desk is writing down a
// payment it forgot to record at the time. See utils/paymentDate.
const addCreditDate = ref(todayPaymentDate())
const addingCredit = ref(false)
const applyCreditInvoiceId = ref('')
const applyCreditAmount = ref('')
const applyingCredit = ref(false)
const creditError = ref('')

// Which quick-action panel (if any) is expanded below the summary strip.
const activePanel = ref<'credit' | 'payment' | 'gift' | 'product' | null>(null)

// "Sell product" only for a clinic that sells products (Settings > Products).
// Most never set one up, and a button beside Cobrar that opened onto an empty
// catalogue was where the front desk went looking for "sell a bono".
const hasProducts = ref(false)
async function loadHasProducts() {
  const { count } = await supabase.from('services_products').select('id', { count: 'exact', head: true }).eq('kind', 'product')
  hasProducts.value = (count ?? 0) > 0
}

// "Sell bono" beside Cobrar: the sale form is the first thing in the Bonos
// card below, so this takes the eye there and opens the choice, with the
// cursor in its search.
const sellPicker = ref<{ openPicker: () => Promise<void>; el: HTMLElement | null } | null>(null)
function openSellBono() {
  activePanel.value = null
  const picker = sellPicker.value
  if (!picker) return
  picker.el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  void picker.openPicker()
}
// A gift voucher redeemed here (PatientsRedeemGiftVoucher) is a payment, a
// credit row or a bono, and a factura: everything this tab shows moves.
async function onMoneyAdded() {
  await Promise.all([loadAll(), loadFacturas()])
}

function futureDateMessage() {
  return t('The payment date cannot be in the future.', 'La fecha del pago no puede ser posterior a hoy.')
}

async function addCredit() {
  const amountCents = Math.round((parseFloat(addCreditAmount.value) || 0) * 100)
  if (amountCents <= 0) return
  if (isFuturePaymentDate(addCreditDate.value)) {
    creditError.value = futureDateMessage()
    return
  }
  const paidAt = backdatedPaidAt(addCreditDate.value)
  creditError.value = ''
  addingCredit.value = true
  // Money in is a payment, and a payment gets a factura -- whatever the
  // method, whatever the reason. This used to write the credit row alone, so
  // cash handed over here reached no payments ledger and no fiscal document:
  // One patient's 150 EUR came in this way and had neither. The gap then
  // compounded, because spending that credit issues no factura either, on the
  // stated grounds that the money "was already documented when it was paid
  // in" -- which only becomes true now.
  //
  // The credit row is still what the patient can draw on; the payment is the
  // record that the money arrived.
  const { data: creditPayment, error: paymentError } = await supabase
    .from('payments')
    .insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      invoice_id: null,
      amount_cents: amountCents,
      method: addCreditMethod.value,
      purpose: 'on_account' as const,
      ...(paidAt ? { paid_at: paidAt } : {}),
    })
    .select('id')
    .single()
  // No payment, no credit: the credit row restates the payment, and written
  // alone it is money the patient never handed over.
  if (paymentError || !creditPayment) {
    creditError.value = paymentRefusedMessage(paymentError)
    addingCredit.value = false
    return
  }
  const { error: creditRowError } = await supabase.from('account_credits').insert({
    account_id: store.accountId!,
    patient_id: props.patientId,
    amount_cents: amountCents,
    reason: addCreditReason.value || null,
    method: addCreditMethod.value,
    // The row restates the payment above rather than adjusting anything, and
    // says so -- otherwise the balance counts the same euros twice, once as
    // money in and once as credit. See the column comment.
    payment_id: creditPayment.id,
    created_by: store.teamMember?.id ?? null,
  })
  // The money did arrive, so its factura is still issued below; the credit
  // row failing is reported rather than hidden.
  if (creditRowError) creditError.value = t('The payment was recorded but the credit could not be added', 'El pago se registró, pero no se pudo añadir el crédito') + `: ${creditRowError.message}`
  await issueFactura({
    accountId: store.accountId!,
    patientId: props.patientId,
    paymentId: creditPayment.id,
    amountCents,
    purpose: 'on_account',
  })
  addCreditAmount.value = ''
  addCreditReason.value = ''
  addCreditMethod.value = 'cash'
  addCreditDate.value = todayPaymentDate()
  addingCredit.value = false
  if (!creditRowError) activePanel.value = null
  await Promise.all([loadAll(), loadFacturas()])
}

async function applyCreditToInvoice() {
  const invoice = invoices.value.find((i) => i.id === applyCreditInvoiceId.value)
  if (!invoice) return
  const amountCents = Math.round((parseFloat(applyCreditAmount.value) || 0) * 100)
  if (amountCents <= 0 || amountCents > spendableCreditCents.value) {
    creditError.value = t(
      `Enter an amount above 0, up to the ${formatEur(spendableCreditCents.value)} available.`,
      `Escribe un importe mayor que 0 y de hasta ${formatEur(spendableCreditCents.value)}, lo disponible.`,
    )
    return
  }
  creditError.value = ''
  applyingCredit.value = true

  const { error: paymentError } = await supabase.from('payments').insert({
    account_id: store.accountId!,
    patient_id: props.patientId,
    invoice_id: invoice.id,
    amount_cents: amountCents,
    method: 'credit',
  })
  // Spending credit the invoice never received would take it off the
  // patient's balance for nothing.
  if (paymentError) {
    creditError.value = paymentRefusedMessage(paymentError)
    applyingCredit.value = false
    return
  }
  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = ledgerDrawCents(amountCents, creditLedgerCents.value)
  const { error: creditRowError } = fromLedgerCents > 0
    ? await supabase.from('account_credits').insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      amount_cents: -fromLedgerCents,
      // A spend: in the credit ledger, never in the balance (utils/owing balanceCreditCentsOf).
      is_spend: true,
      reason: `Applied to invoice ${invoice.invoice_number}`,
      invoice_id: invoice.id,
      created_by: store.teamMember?.id ?? null,
    })
    : { error: null }
  if (creditRowError) creditError.value = t('The payment was recorded but the credit could not be drawn down', 'El pago se registró, pero no se pudo descontar el crédito') + `: ${creditRowError.message}`

  // It throws when its write is refused, which left this form stuck on
  // "applying" with the ledger never reloaded.
  try {
    await settleInvoiceIfCovered(supabase, invoice.id)
  } catch (err: any) {
    showToast(t('The payment was recorded, but the receipt could not be marked as paid.', 'El pago se ha registrado, pero no se ha podido marcar el recibo como pagado.') + (err?.message ? ` (${err.message})` : ''), 'error', 10000)
  }

  applyCreditInvoiceId.value = ''
  applyCreditAmount.value = ''
  applyingCredit.value = false
  await loadAll()
}

// -- Take a payment against an unpaid invoice (cash/card/credit, optionally
// split across several methods in one go -- e.g. part cash, part card) -----
const paymentInvoiceId = ref('')
const takingPayment = ref(false)
const paymentError = ref('')
const paymentDate = ref(todayPaymentDate())
const { rows: paymentRows, reset: resetPaymentRows, addRow: addPaymentRow, removeRow: removePaymentRow, centsOf: paymentRowCents, totalCents: paymentTotalCents, creditCents: paymentCreditCents } = useSplitPayment('cash', computed(() => paymentMethods.value.map((m) => m.key)))

/**
 * Opens Take payment, on the first unpaid receipt -- or, from a ledger row's
 * Collect button, on THAT receipt and for what is still open on it, which is
 * less than its total once part of it has been paid.
 */
function openTakePayment(target?: { invoiceId: string; amountCents: number }) {
  activePanel.value = 'payment'
  paymentError.value = ''
  const chosen = (target && unpaidInvoices.value.find((i) => i.id === target.invoiceId)) || unpaidInvoices.value[0]
  paymentInvoiceId.value = chosen?.id ?? ''
  paymentDate.value = todayPaymentDate()
  const cents = chosen && target && chosen.id === target.invoiceId ? target.amountCents : chosen ? (owedOnReceipt.value.get(chosen.id) ?? chosen.total_cents) : 0
  resetPaymentRows(cents ? (cents / 100).toFixed(2) : '')
  // The panel opens above the ledger, so a click far down the list would
  // otherwise appear to do nothing.
  if (target) nextTick(() => actionPanel.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
}
const actionPanel = ref<HTMLElement | null>(null)

// What is really owed on each unpaid receipt (utils/owing owedByInvoice), and
// how much of a receipt money naming no receipt -- every imported PracticeHub
// payment -- has already paid. A receipt is settled once its own payments and
// that money cover it, so a visit PracticeHub money left 5,00 short is
// settled by collecting or writing off 5,00, not 50,00.
const owedOnReceipt = computed(() => owedByInvoice(invoices.value, ledgerPayments.value, purchases.value))
function coveredElsewhereCents(invoiceId: string): number {
  const invoice = invoices.value.find((i) => i.id === invoiceId)
  const owed = owedOnReceipt.value.get(invoiceId)
  if (!invoice || owed === undefined) return 0
  const allocated = ledgerPayments.value.filter((p) => p.invoice_id === invoiceId).reduce((sum, p) => sum + p.amount_cents, 0)
  return Math.max(0, invoice.total_cents - allocated - owed)
}

async function takePayment() {
  const invoice = invoices.value.find((i) => i.id === paymentInvoiceId.value)
  if (!invoice) return
  const rows = paymentRows.value.filter((r) => paymentRowCents(r) > 0)
  if (rows.length === 0) return
  // Read before the payment lands and the ledger reloads.
  const coveredCents = coveredElsewhereCents(invoice.id)
  paymentError.value = ''
  // balanceCents is negative when the patient owes money, so this must only
  // run when a credit row actually exists -- otherwise 0 > a negative
  // balance reads as "exceeded" and blocks a plain cash/card payment.
  // Capped by what is spendable, not by the raw balance. Since the
  // re-migration a balance carries prepaid bono money -- pay 264 for a bono
  // and the balance reads 264 until visits draw it down -- and that money is
  // not spendable twice: it buys the sessions. Offering it here as "credit on
  // account" would let it be spent again while the counter still holds the
  // visits, which is exactly the double-count migration 0161 removed.
  // spendableCreditCents is that rule written down: it was the credit LEDGER
  // here, which held the line but counted only account_credits rows and so
  // also refused genuine overpayments.
  if (paymentCreditCents.value > 0 && paymentCreditCents.value > spendableCreditCents.value) {
    paymentError.value = t(`That is more than the ${formatEur(spendableCreditCents.value)} of credit available.`, `Supera los ${formatEur(spendableCreditCents.value)} de crédito disponibles.`)
    return
  }
  if (isFuturePaymentDate(paymentDate.value)) {
    paymentError.value = futureDateMessage()
    return
  }
  const paidAt = backdatedPaidAt(paymentDate.value)
  takingPayment.value = true

  const { data: insertedPayments, error: insertError } = await supabase
    .from('payments')
    .insert(
      rows.map((r) => ({
        account_id: store.accountId!,
        patient_id: props.patientId,
        invoice_id: invoice.id,
        amount_cents: paymentRowCents(r),
        method: r.method,
        purpose: 'visit' as const,
        // Spread, not `paid_at: undefined`: an array insert names every key
        // any row has as a column, and a named column with no value is
        // written as null rather than taking the default.
        ...(paidAt ? { paid_at: paidAt } : {}),
      })),
    )
    .select('id, amount_cents, method')
  // One insert for every row, so it is all or nothing: nothing was taken,
  // and the panel stays open with the reason rather than closing as if it
  // had been.
  if (insertError || !insertedPayments?.length) {
    paymentError.value = paymentRefusedMessage(insertError)
    takingPayment.value = false
    return
  }

  // A factura for the money that actually came in. 'credit' rows are excluded:
  // spending account credit moves no money and was already documented when
  // that credit was paid in, so issuing a second document would count one
  // payment twice in the fiscal series.
  for (const p of insertedPayments ?? []) {
    if (p.method === 'credit') continue
    await issueFactura({
      accountId: store.accountId!,
      patientId: props.patientId,
      paymentId: p.id,
      amountCents: p.amount_cents,
      purpose: 'visit',
    })
  }
  const creditRows = rows.filter((r) => r.method === 'credit')
  let creditRowError: { message: string } | null = null
  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = ledgerDrawCents(creditRows.reduce((sum, r) => sum + paymentRowCents(r), 0), creditLedgerCents.value)
  if (fromLedgerCents > 0) {
    ;({ error: creditRowError } = await supabase.from('account_credits').insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      amount_cents: -fromLedgerCents,
      // A spend: in the credit ledger, never in the balance (utils/owing balanceCreditCentsOf).
      is_spend: true,
      reason: `Applied to invoice ${invoice.invoice_number}`,
      invoice_id: invoice.id,
      created_by: store.teamMember?.id ?? null,
    }))
  }

  // An instalment on a bono used to be banked as spendable account credit,
  // because a visit then spent that credit back down. Visits no longer do: a
  // bono visit is a package_sessions row and is not billed at all, so the
  // remaining value lives in the sessions counter. Banking it as credit too
  // would represent the same prepaid money in two places -- which is what
  // 0161 retired for the bonos that were already sold.

  if (await settleInvoiceIfCovered(supabase, invoice.id, coveredCents)) {
    // Matches the appointment dialog's recordPayment() -- paying off an
    // invoice auto-sends it the same way regardless of which screen it
    // happened from, when the patient has opted in.
    const { data: patient } = await supabase.from('patients').select('invoice_email_enabled, email').eq('id', props.patientId).maybeSingle()
    if (patient?.invoice_email_enabled && patient.email) {
      useStaffFetch(`/api/invoices/${invoice.id}/send`, { method: 'POST' }).catch(() => {})
    }
  }

  takingPayment.value = false
  if (creditRowError) {
    paymentError.value = t('The payment was recorded but the credit could not be drawn down', 'El pago se registró, pero no se pudo descontar el crédito') + `: ${creditRowError.message}`
  } else {
    activePanel.value = null
  }
  await loadAll()
}

const showCardModal = ref(false)
const copyingCardLink = ref(false)
const removingCard = ref(false)
const { showToast } = useToast()

// One question at a time, asked in UiConfirmDialog rather than confirm():
// the browser's box has its own language, no dark mode and no room for the
// consequence. `run` is everything the action did once confirm() said yes;
// the dialog stays up, busy, until it finishes, so it cannot be fired twice.
interface PendingAsk {
  title: string
  body: string[]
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

async function copyCardLink() {
  copyingCardLink.value = true
  try {
    const { url } = await useStaffFetch<{ url: string }>('/api/stripe/create-card-link', { method: 'POST', body: { patientId: props.patientId } })
    await navigator.clipboard.writeText(url)
    showToast(t('Card link copied. Send it to the patient.', 'Enlace de tarjeta copiado. Envíaselo al paciente.'))
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('The card link could not be created. Try again.', 'No se pudo crear el enlace de tarjeta. Inténtalo de nuevo.'), 'error')
  } finally {
    copyingCardLink.value = false
  }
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
const autopayFormFor = ref<string | null>(null)
const autopayInstallments = ref(1)
const autopayIntervalCount = ref(1)
const autopayInterval = ref<'day' | 'week' | 'month' | 'year'>('month')
const autopayAlreadyPaid = ref(0)
const settingUpAutopay = ref(false)
const autopayError = ref('')

const invoices = ref<InvoiceRow[]>([])
const lineItemDescriptions = ref<Record<string, string[]>>({})
const ledgerPayments = ref<LedgerPaymentRow[]>([])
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
const sellPackageId = ref('')
// How the bono is paid: 1 is at once at its price, N one of its template's
// split options (Settings > Bonos), each priced on its own.
const sellInstallments = ref(1)
const sellAmountPaid = ref('')
// The price, at once: the bono's own unless the clinic gives this patient a
// discount (utils/bonoSale specialBonoPriceCents).
const sellPrice = ref('')
// The price field is shown only once reception asks for a discount. Shown by
// default, as the first box after the bono, it was where a receptionist typed
// what the patient was paying TODAY -- half now, half later -- and "Pagado
// ahora" copied it, so two bonos were sold at half price with nothing owed
// (26 Nov 2026). A discount is something you choose, not a box you fill in.
const sellDiscounting = ref(false)
function toggleSellDiscount() {
  sellDiscounting.value = !sellDiscounting.value
  if (!sellDiscounting.value) prefillSaleAmount()
}
const sellMethod = ref<string>('cash')
const sellingPackage = ref(false)

const patientMemberships = ref<PatientMembershipRow[]>([])
const membershipPayments = ref<MembershipPaymentRow[]>([])
const activateMembershipId = ref('')
const activateAmountPaid = ref('')
const activateMethod = ref<string>('cash')
const activatingMembership = ref(false)

const sellTemplate = computed(() => packageTemplates.value.find((p) => p.id === sellPackageId.value) ?? null)
const sellOptions = computed(() => (sellTemplate.value ? readInstallmentOptions(sellTemplate.value.installment_options) : []))
const sellSpecialPriceCents = computed(() =>
  sellDiscounting.value && sellTemplate.value && sellInstallments.value === 1 ? specialBonoPriceCents(sellTemplate.value.price_cents, sellPrice.value) : null,
)
const sellSpecialPriceInvalid = computed(() => sellSpecialPriceCents.value !== null && (sellSpecialPriceCents.value < 0 || sellSpecialPriceCents.value > (sellTemplate.value?.price_cents ?? 0)))
// What the chosen way of paying costs in all, and what is taken now by default:
// the whole price, or the first plazo.
const sellTotalCents = computed(() => {
  const option = sellOptions.value.find((o) => o.installments === sellInstallments.value)
  return option ? optionTotalCents(option) : (sellSpecialPriceCents.value ?? sellTemplate.value?.price_cents ?? 0)
})
function prefillSaleAmount() {
  const tpl = sellTemplate.value
  const option = sellOptions.value.find((o) => o.installments === sellInstallments.value)
  sellAmountPaid.value = option ? (optionFirstCents(option) / 100).toFixed(2) : tpl ? (tpl.price_cents / 100).toFixed(2) : ''
  sellPrice.value = tpl ? (tpl.price_cents / 100).toFixed(2) : ''
}
// A discount is usually paid in full there and then: what is taken now
// follows the price, so the bono is not left owing the discount. (A clinic
// asked how to sell one cheaper without the patient showing as owing the
// difference, 25 Nov 2026 -- there was no way to.)
watch(sellPrice, (value) => {
  if (sellDiscounting.value && sellTemplate.value && sellInstallments.value === 1) sellAmountPaid.value = value
})
watch(sellPackageId, () => {
  sellInstallments.value = 1
  sellDiscounting.value = false
  prefillSaleAmount()
})
watch(sellInstallments, prefillSaleAmount)
watch(activateMembershipId, (id) => {
  const tpl = membershipTemplates.value.find((m) => m.id === id)
  activateAmountPaid.value = tpl ? (tpl.price_cents / 100).toFixed(2) : ''
})

// Records what was actually collected at the point of sale (may be less than
// the package/membership's full price -- the rest is expected to go through
// the existing Stripe autopay/installments flow below, which already has an
// "already paid" concept for exactly this). Same compound cash/card/other/
// credit handling as recordPayment's credit branch and applyCreditToInvoice.
//
// Returns why it failed, or null. A payment the database refuses means nothing
// else is written: no credit drawn down (the D2 rule addCredit and
// applyCreditToInvoice already follow) and no receipt left saying "paid".
async function recordSalePayment(description: string, amountCents: number, method: string): Promise<string | null> {
  const { data: invoiceNumber, error: numberError } = await supabase.rpc('next_invoice_number', { p_account_id: store.accountId! })
  if (!invoiceNumber) return paymentRefusedMessage(numberError)

  const { data: invoice, error: invoiceError } = await supabase
    .from('invoices')
    .insert({ account_id: store.accountId!, patient_id: props.patientId, invoice_number: invoiceNumber, status: 'paid', total_cents: amountCents })
    .select('id')
    .single()
  if (!invoice) return paymentRefusedMessage(invoiceError)

  const { error: lineError } = await supabase.from('invoice_line_items').insert({ account_id: store.accountId!, invoice_id: invoice.id, description, quantity: 1, price_cents: amountCents })
  if (lineError) {
    // A receipt with no line says "paid" for nothing in particular. Written a
    // moment ago by this call and with no payment yet, so it comes back out.
    await supabase.from('invoices').delete().eq('id', invoice.id)
    return paymentRefusedMessage(lineError)
  }

  const { data: payment, error: paymentError } = await supabase
    .from('payments')
    .insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      invoice_id: invoice.id,
      amount_cents: amountCents,
      method,
      ...(method === 'credit' ? {} : { purpose: 'membership' as const }),
    })
    .select('id')
    .single()
  if (paymentError || !payment) {
    // The receipt above was raised as paid for this payment and nothing else;
    // left standing it is a charge marked settled by money that never came.
    // It was written a moment ago by this same call, has no payments and no
    // factura, so taking it back out is safe.
    await supabase.from('invoices').delete().eq('id', invoice.id)
    return paymentRefusedMessage(paymentError)
  }

  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = method === 'credit' ? ledgerDrawCents(amountCents, creditLedgerCents.value) : 0
  if (fromLedgerCents > 0) {
    const { error: creditRowError } = await supabase.from('account_credits').insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      amount_cents: -fromLedgerCents,
      // A spend: in the credit ledger, never in the balance (utils/owing balanceCreditCentsOf).
      is_spend: true,
      reason: `Applied to ${description}`,
      invoice_id: invoice.id,
      created_by: store.teamMember?.id ?? null,
    })
    if (creditRowError) {
      return t('The payment was recorded but the credit could not be drawn down', 'El pago se registró, pero no se pudo descontar el crédito') + `: ${creditRowError.message}`
    }
  } else if (method !== 'credit') {
    await issueFactura({
      accountId: store.accountId!,
      patientId: props.patientId,
      paymentId: payment.id,
      amountCents,
      purpose: 'membership',
      serviceName: description,
    })
  }
  return null
}

// The payment side of a bono sale or instalment. Cash/card money settles the
// bono's invoice and nothing more -- the sessions counter is what carries the
// prepaid value from here on, so banking it as account credit as well would
// hold the same money in two places (see 0161).
//
// Paying WITH credit still writes its negative row: that is a patient spending
// credit they genuinely hold, and it has to come off their balance.
async function recordPackagePayment(
    packagePurchaseId: string | null,
    amountCents: number,
    method: string,
    description: string,
    bono: { priceCents: number; sessionsTotal: number; installment?: { number: number; of: number } | null },
    /** Set only for money taken on an earlier day; see utils/paymentDate. */
    paidAt?: string,
  ): Promise<string | null> {
  if (!packagePurchaseId) return null
  // Attached to the bono, not to an invoice -- see utils/bonoSale for why, and
  // for the factura and credit row that go with it. The 518 bonos migrated
  // from PracticeHub never had a sale invoice and have been correct all along:
  // the money sits on the account and each visit's charge draws it down.
  return recordBonoPayment(supabase, { issueFactura, t }, {
    accountId: store.accountId!,
    patientId: props.patientId,
    teamMemberId: store.teamMember?.id ?? null,
    packagePurchaseId,
    amountCents,
    method,
    description,
    bono,
    creditLedgerCents: creditLedgerCents.value,
    paidAt,
  })
}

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
    ledgerPayments.value = ledger.payments ?? []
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
  const [{ data: account }, { data: mandateRows }, { data: providerRows }, { data: linkRows }, { data: gcPayments }] = await Promise.all([
    supabase.from('accounts').select('gocardless_organisation_id').eq('id', store.accountId!).maybeSingle(),
    supabase.from('patient_gocardless_mandates').select('gocardless_mandate_id, status, bank_name, account_number_ending, reference').eq('patient_id', props.patientId),
    supabase.from('payment_schedules').select('id, provider, status').eq('patient_id', props.patientId),
    supabase.from('gocardless_billing_requests').select('created_at').eq('patient_id', props.patientId).eq('status', 'pending').order('created_at', { ascending: false }).limit(1),
    supabase.from('payments').select('id, gocardless_payment_id').eq('patient_id', props.patientId).not('gocardless_payment_id', 'is', null),
  ])
  gocardlessConnected.value = Boolean(account?.gocardless_organisation_id)
  mandates.value = mandateRows ?? []
  pendingDdLink.value = linkRows?.[0] ?? null
  gocardlessPaymentRefs.value = Object.fromEntries((gcPayments ?? []).map((p) => [p.id, p.gocardless_payment_id!]))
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

// A NEW mandate: a GoCardless sign-up link the patient opens on their phone
// (server/api/gocardless/mandates/request). Offered only while they have no
// mandate that can collect -- a second one would be a second mandate. When
// they sign, the webhook pairs it with this patient and it shows above.
const canSendDirectDebitLink = computed(() => gocardlessConnected.value && can('billing_config') && !usableMandate.value)
const directDebitLink = ref<{ url: string; subject: string; text: string } | null>(null)
const ddLinkBusy = ref<'' | 'create' | 'email' | 'whatsapp'>('')
async function openDirectDebitLink(fresh = false) {
  ddLinkBusy.value = 'create'
  try {
    const r = await useStaffFetch<{ url: string; subject: string; text: string }>('/api/gocardless/mandates/request', { method: 'POST', body: { patientId: props.patientId, fresh } })
    directDebitLink.value = { url: r.url, subject: r.subject, text: r.text }
    await loadDirectDebit(true)
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('The direct debit link could not be created. Try again.', 'No se pudo crear el enlace de domiciliación. Inténtalo de nuevo.'), 'error')
  } finally {
    ddLinkBusy.value = ''
  }
}
async function copyDirectDebitLink() {
  if (!directDebitLink.value) return
  try {
    await navigator.clipboard.writeText(directDebitLink.value.url)
    showToast(t('Direct debit link copied. Send it to the patient.', 'Enlace de domiciliación copiado. Envíaselo al paciente.'))
  } catch {
    showToast(t('Could not copy. Select the link and copy it by hand.', 'No se pudo copiar. Selecciona el enlace y cópialo a mano.'), 'error')
  }
}
// Through the patient's own Communications email and the Inbox's WhatsApp
// send, so the same guards apply: a minor's email is refused, and WhatsApp
// free text only goes inside its 24-hour window (its error says so).
async function sendDirectDebitLink(channel: 'email' | 'whatsapp') {
  const link = directDebitLink.value
  if (!link) return
  ddLinkBusy.value = channel
  try {
    if (channel === 'email') {
      await useStaffFetch(`/api/patients/${props.patientId}/send-email`, { method: 'POST', body: { subject: link.subject, body: link.text } })
    } else {
      await useStaffFetch('/api/whatsapp/inbox-send', { method: 'POST', body: { patientId: props.patientId, text: link.text } })
    }
    showToast(channel === 'email' ? t('Direct debit link sent by email', 'Enlace de domiciliación enviado por email') : t('Direct debit link sent by WhatsApp', 'Enlace de domiciliación enviado por WhatsApp'))
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('The link could not be sent. Copy it and send it another way.', 'No se pudo enviar el enlace. Cópialo y envíalo de otra forma.'), 'error', 10000)
  } finally {
    ddLinkBusy.value = ''
  }
}

// AccountLedger's own transfer-credit action mutates account_credits
// directly (it's not routed through any of this file's write functions),
// so it needs both the summary strip and the ledger's payments/credits
// refreshed afterward.
async function onLedgerCreditsChanged() {
  await loadAll()
}
onMounted(async () => {
  loadAll()
  loadFacturas()
  loadHasProducts()
  maybeOpenPaymentFromTrigger()
  // Then preselect whatever the clinic put first, rather than leaving the
  // hardcoded 'cash' every form was initialised with.
  await ensurePaymentMethodsLoaded()
  for (const m of [addCreditMethod, sellMethod, activateMethod, collectMethod]) m.value = defaultMethod.value
  for (const row of paymentRows.value) if (row.method !== 'credit') row.method = defaultMethod.value
})
// The sidebar's "Charge" button sets this to jump straight to the "Take
// payment" panel -- both when it just switched the parent onto this tab
// (this component mounts fresh, handled above) and when this tab was
// already active (no remount, so the prop's own change is what fires this).
function maybeOpenPaymentFromTrigger() {
  if (!props.openPaymentTrigger) return
  if (!canTakePayments.value) {
    emit('paymentTriggerConsumed')
    return
  }
  activePanel.value = 'payment'
  emit('paymentTriggerConsumed')
}
watch(() => props.openPaymentTrigger, maybeOpenPaymentFromTrigger)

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
    return
  }
  pendingAsk.value = {
    title: t(`Delete receipt ${invoice.invoice_number} (${money(invoice.total_cents)})?`, `¿Eliminar el recibo ${invoice.invoice_number} (${money(invoice.total_cents)})?`),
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
async function correctPaymentAmount(paymentId: string, amountCents: number, reason: string) {
  const payment = ledgerPayments.value.find((p) => p.id === paymentId)
  const { data, error } = await supabase.rpc(
    'correct_payment_amount' as never,
    { p_payment_id: paymentId, p_amount_cents: amountCents, p_reason: reason } as never,
  )
  if (error) {
    showToast(t('The amount was not corrected', 'No se ha corregido el importe') + `: ${error.message}`, 'error', 10000)
    return
  }
  const rectificativa = data as unknown as string | null
  await Promise.all([loadAll(), loadFacturas()])

  // A payment corrected down can leave its receipt short -- the visit was
  // charged at 50 and 40 came in. Said here, because the receipt reopening
  // is the database's doing and nothing else on screen points at it.
  const invoice = payment?.invoice_id ? invoices.value.find((i) => i.id === payment.invoice_id) : null
  const reopened = invoice && invoice.status === 'unpaid'
  showToast(
    (rectificativa
      ? t(`Amount corrected to ${money(amountCents)}; rectifying factura ${rectificativa} issued.`, `Importe corregido a ${money(amountCents)}; emitida la factura rectificativa ${rectificativa}.`)
      : t(`Amount corrected to ${money(amountCents)}.`, `Importe corregido a ${money(amountCents)}.`)) +
      (reopened
        ? ' ' + t(`${invoice.invoice_number} is no longer fully paid: collect the rest or write it off.`, `${invoice.invoice_number} ya no está pagado del todo: cobra el resto o condónalo.`)
        : ''),
    'success',
    reopened ? 10000 : 5000,
  )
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

  pendingAsk.value = {
    title: invoice
      ? t(`Remove this ${money(amountCents)} payment from ${invoice.invoice_number}?`, `¿Eliminar este pago de ${money(amountCents)} de ${invoice.invoice_number}?`)
      : t(`Remove this ${money(amountCents)} payment?`, `¿Eliminar este pago de ${money(amountCents)}?`),
    body: [
      topUpCredit
        ? t(`The ${money(topUpCredit.amount_cents)} of credit it added comes off the patient's account too. This does not refund any money.`, `También se quitan los ${money(topUpCredit.amount_cents)} de crédito que añadió a la cuenta del paciente. Esto no reembolsa ningún importe.`)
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
    confirmLabel: t('Remove payment', 'Eliminar pago'),
    tone: 'danger',
    run: () => deletePaymentNow(paymentId, invoiceId, invoice),
  }
}
async function deletePaymentNow(paymentId: string, invoiceId: string | null, invoice: InvoiceRow | undefined) {
  const { error } = await supabase.from('payments').delete().eq('id', paymentId)
  if (error) {
    showToast(error.message, 'error')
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
    title: t(`Write off ${money(openCents)} remaining on ${invoice.invoice_number}?`, `¿Condonar ${money(openCents)} restantes de ${invoice.invoice_number}?`),
    body: [t('This settles the receipt without collecting payment.', 'Esto salda el recibo sin cobrar el pago.')],
    confirmLabel: t('Write off', 'Condonar'),
    tone: 'neutral',
    run: () => writeOffInvoiceNow(invoiceId, openCents, coveredElsewhereCents(invoiceId)),
  }
}
async function writeOffInvoiceNow(invoiceId: string, openCents: number, coveredCents: number) {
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
async function refundableCentsFor(invoiceId: string): Promise<number> {
  const invoice = invoices.value.find((i) => i.id === invoiceId)
  if (!invoice) return 0
  const [{ data: paid }, alreadyRefunded] = await Promise.all([
    supabase.from('payments').select('amount_cents, method').eq('invoice_id', invoiceId),
    Promise.resolve(
      invoices.value.filter((i) => i.is_refund && i.refunds_invoice_id === invoiceId).reduce((sum, i) => sum + Math.abs(i.total_cents), 0),
    ),
  ])
  // Only money that came in can go back out -- the ledger's rule, held here on
  // the write too. A write-off collected nothing, and a 'credit' payment spent
  // a balance that was paid in (and is refundable) on its own payment.
  const paidCents = (paid ?? []).filter((p) => isReceipt(p.method)).reduce((sum, p) => sum + p.amount_cents, 0)
  return Math.max(0, paidCents - alreadyRefunded)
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
  const [{ data: payment }, { data: credits }, { data: patientPayments }] = await Promise.all([
    supabase.from('payments').select('id, invoice_id, amount_cents, method, purpose, package_purchase_id').eq('id', paymentId).maybeSingle(),
    supabase.from('account_credits').select('payment_id').eq('payment_id', paymentId),
    supabase.from('payments').select('id, invoice_id, amount_cents, method').eq('patient_id', props.patientId),
  ])
  if (!payment) return { cents: 0, loose: false }
  const { data: receiptPayments } = payment.invoice_id
    ? await supabase.from('payments').select('id, invoice_id, amount_cents, method').eq('invoice_id', payment.invoice_id)
    : { data: [] as { id: string; invoice_id: string | null; amount_cents: number; method: string }[] }
  const payments = [...new Map([...(patientPayments ?? []), ...(receiptPayments ?? [])].map((p) => [p.id, p])).values()]
  const creditPaymentIds = new Set((credits ?? []).map((c) => c.payment_id as string))
  const cents = paymentRefundableCents(payment, invoices.value, payments, creditPaymentIds)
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
  const [{ data: row }, { data: patientPayments }] = await Promise.all([
    supabase.from('package_purchases').select('id, price_cents, sessions_total, sessions_used, is_closed, charged_at_purchase, expires_at').eq('id', purchaseId).maybeSingle(),
    supabase.from('payments').select('id, invoice_id, amount_cents, method, purpose, package_purchase_id').eq('patient_id', props.patientId),
  ])
  if (!row) return null
  const plan = bonoRefundPlan(row, {
    owedCents: packageOwedCents(shown),
    expired: bonoExpired({ ...shown, ...row }),
    payments: patientPayments ?? [],
    invoices: invoices.value,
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
) {
  if (amountCents <= 0) return
  const invoice = invoiceId ? (invoices.value.find((i) => i.id === invoiceId) ?? null) : null
  if (invoiceId && !invoice) return
  if (!invoice && !paymentId) return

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
      return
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
    if (amountCents > room.cents) return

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

  // Its own series, so a refund no longer consumes an invoice number.
  // Each step below used to give up, or carry on, without a word: the refund
  // dialog had already closed, so a refused write looked like a refund.
  const notRecorded = (error: { message?: string } | null) =>
    showToast(t('The refund was not recorded. Try again.', 'No se ha registrado el reembolso. Inténtalo de nuevo.') + (error?.message ? ` (${error.message})` : ''), 'error', 10000)
  const { data: invoiceNumber, error: numberError } = await supabase.rpc('next_invoice_number', { p_account_id: store.accountId!, p_prefix: 'REF-' })
  if (!invoiceNumber) {
    notRecorded(numberError)
    return
  }

  const { data: refund, error: refundError } = await supabase
    .from('invoices')
    .insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      invoice_number: invoiceNumber,
      status: 'paid',
      total_cents: -chargeCorrectionCents,
      is_refund: true,
      // Both, when there is a receipt behind the payment: the two caps read
      // different columns, and a refund missing from either one is a refund
      // the other cap will happily let you make a second time.
      refunds_invoice_id: invoiceId,
      refunds_payment_id: paymentId,
    })
    .select('id')
    .single()
  if (!refund) {
    notRecorded(refundError)
    return
  }

  const { error: lineError } = await supabase.from('invoice_line_items').insert({
    account_id: store.accountId!,
    invoice_id: refund.id,
    description: refundDescription(invoice?.invoice_number ?? null, bonoChange ? bonoRefundReason(bonoChange.purchaseId, reason) : reason),
    quantity: 1,
    price_cents: -chargeCorrectionCents,
  })
  if (lineError) {
    // The refund receipt was written a moment ago by this call and has no
    // payment or factura yet, so it comes back out rather than standing as a
    // negative charge with nothing on it.
    await supabase.from('invoices').delete().eq('id', refund.id)
    notRecorded(lineError)
    await loadAll()
    return
  }

  // Without this, the refund never showed up as money leaving in
  // usePatientFinancialSummary's balanceCents (paidCents - invoicedCents):
  // invoicedCents drops by amountCents via the refund invoice above, but
  // nothing dropped paidCents to match, leaving a phantom credit on the
  // patient's balance for money that had already gone back to them. Same
  // gap in reports/income.vue's Total paid/By payment method, which read
  // only from `payments` and never saw a refund at all.
  const { data: refundPayment, error: refundPaymentError } = await supabase
    .from('payments')
    .insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      invoice_id: refund.id,
      amount_cents: -amountCents,
      method,
    })
    .select('id')
    .single()
  if (refundPaymentError || !refundPayment) {
    // No money went out on the books: without its payment the refund receipt
    // alone lowers what was charged and leaves a phantom credit. Same undo as
    // above, and nothing after this point may run.
    await supabase.from('invoices').delete().eq('id', refund.id)
    notRecorded(refundPaymentError)
    await loadAll()
    return
  }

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
      return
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
        return
      }
    }
  }

  // The rectifying document. Without it the factura saying this money came in
  // stays in the series with nothing against it, which is the state every
  // refund the clinic had ever made was in.
  //
  // 'credit' is excluded on the way in -- spending account credit moves no
  // money and issues no factura -- so refunding it has nothing to rectify.
  if (refundPayment && method !== 'credit') {
    // The factura(s) behind what is being refunded. Naming a payment resolves
    // this exactly -- facturas carry payment_id -- which is the case the
    // receipt-wide lookup has to give up on: a visit settled in parts has
    // several documents behind it and no single "the" one being corrected, so
    // the rectificativa was issued naming no predecessor. Refunding the card
    // half of a split payment now corrects the card half's document.
    let originalIds: string[] = []
    if (paymentId) {
      originalIds = [paymentId]
    } else if (invoiceId) {
      const { data: originalPayments } = await supabase.from('payments').select('id').eq('invoice_id', invoiceId)
      originalIds = (originalPayments ?? []).map((p) => p.id)
    }
    const { data: originalFacturas } = originalIds.length
      ? await supabase.from('facturas').select('id, number').in('payment_id', originalIds)
      : { data: [] as { id: string; number: string }[] }
    const only = (originalFacturas ?? []).length === 1 ? originalFacturas![0] : null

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

// A membership's autopay starts from its plan's period (Settings >
// Memberships); anything else, or a plan since removed, from one month.
function openAutopayForm(id: string, period?: { billing_interval: string; billing_interval_count: number } | null) {
  autopayFormFor.value = id
  autopayError.value = ''
  autopayInstallments.value = 1
  autopayIntervalCount.value = period?.billing_interval_count ?? 1
  autopayInterval.value = (period?.billing_interval as 'day' | 'week' | 'month' | 'year' | undefined) ?? 'month'
  autopayAlreadyPaid.value = 0
  autopayMethod.value = hasCard.value ? 'card' : 'direct_debit'
  autopayStartDate.value = ''
  needsNoOtherConfirm.value = false
  confirmNoOther.value = false
  autopayAttemptId.value = crypto.randomUUID()
  autopayPaidUntil.value = ''
}

// The first period of a membership is usually taken at the desk when it is
// activated. Autopay then starts from the first period nothing has paid for
// yet, so the card is not charged a second time for the one just paid. What
// counts as paid for it: the sale's own receipt (its line is the plan's name)
// and periods autopay collected before ("Membership: <name> — <month>").
const autopayPaidUntil = ref('')
async function openMembershipAutopayForm(m: PatientMembershipRow) {
  const period = memberPeriod(m)
  openAutopayForm(m.id, period)
  const { data } = await supabase
    .from('payments')
    .select('amount_cents, invoices!payments_invoice_id_fkey(invoice_line_items(description))')
    .eq('patient_id', props.patientId)
    .gte('created_at', m.started_at)
  const paidCents = (data ?? [])
    .filter((p) => (p.invoices?.invoice_line_items ?? []).some((l) => l.description === m.membership_name || l.description.startsWith(`Membership: ${m.membership_name} — `)))
    .reduce((sum, p) => sum + p.amount_cents, 0)
  const start = membershipAutopayStartDate({
    startedOn: localIsoDay(m.started_at),
    interval: (period?.billing_interval as MembershipBillingInterval | undefined) ?? 'month',
    intervalCount: period?.billing_interval_count ?? 1,
    priceCents: m.price_cents,
    paidCents,
    today: localIsoDay(new Date()),
  })
  // Only into the form it was read for, and never over a date already typed.
  if (start && autopayFormFor.value === m.id && !autopayStartDate.value) {
    autopayStartDate.value = start
    autopayPaidUntil.value = start
  }
}
// How a membership is collected: the saved card (Stripe) or the patient's
// direct debit mandate (GoCardless). Direct debit takes its period from the
// membership's plan, so it asks only when to start.
const autopayMethod = ref<'card' | 'direct_debit'>('card')
const autopayStartDate = ref('')
// GoCardless does not always let QuiroFlow see another app's subscriptions,
// and PracticeHub may still be collecting on the same mandate. Then the
// server asks (428) and the person confirms there is none.
const needsNoOtherConfirm = ref(false)
const confirmNoOther = ref(false)
// One per opening of the form: a retried click is the same request to
// GoCardless (its idempotency key), a new opening is a new one.
const autopayAttemptId = ref('')

// A bono sold in plazos starts its autopay from its own plan: that many
// plazos, the ones already paid skipped, so Stripe charges the plazo price.
function openPackageAutopayForm(purchase: PackagePurchaseRow) {
  openAutopayForm(purchase.id)
  if (purchase.installments && purchase.installment_cents) {
    autopayInstallments.value = purchase.installments
    autopayAlreadyPaid.value = Math.min(purchase.installments, Math.floor((purchase.price_cents - packageOwedCents(purchase)) / purchase.installment_cents))
  }
}

async function setUpPackageAutopay(purchase: PackagePurchaseRow) {
  autopayError.value = ''
  settingUpAutopay.value = true
  try {
    await useStaffFetch('/api/stripe/create-schedule', {
      method: 'POST',
      body: {
        patientId: props.patientId,
        packagePurchaseId: purchase.id,
        description: purchase.package_name,
        totalAmountCents: purchase.price_cents,
        installments: autopayInstallments.value,
        interval: autopayInterval.value,
        intervalCount: autopayIntervalCount.value,
        installmentsAlreadyPaid: autopayAlreadyPaid.value,
      },
    })
    autopayFormFor.value = null
    await loadAll()
  } catch (err: any) {
    autopayError.value = err?.data?.statusMessage ?? t('Could not set up autopay', 'No se pudo configurar el pago automático')
  } finally {
    settingUpAutopay.value = false
  }
}

async function setUpMembershipAutopay(m: PatientMembershipRow) {
  autopayError.value = ''
  if (autopayMethod.value === 'direct_debit') return setUpMembershipDirectDebit(m)
  settingUpAutopay.value = true
  try {
    await useStaffFetch('/api/stripe/create-schedule', {
      method: 'POST',
      body: {
        patientId: props.patientId,
        patientMembershipId: m.id,
        description: m.membership_name,
        totalAmountCents: m.price_cents,
        interval: autopayInterval.value,
        intervalCount: autopayIntervalCount.value,
        startDate: autopayStartDate.value || undefined,
      },
    })
    autopayFormFor.value = null
    await loadAll()
  } catch (err: any) {
    autopayError.value = err?.data?.statusMessage ?? t('Could not set up autopay', 'No se pudo configurar el pago automático')
  } finally {
    settingUpAutopay.value = false
  }
}

async function setUpMembershipDirectDebit(m: PatientMembershipRow) {
  if (needsNoOtherConfirm.value && !confirmNoOther.value) {
    autopayError.value = t('Confirm that nothing else is still collecting on this mandate.', 'Confirma que nada más sigue cobrando con esta domiciliación.')
    return
  }
  settingUpAutopay.value = true
  try {
    await useStaffFetch('/api/gocardless/subscriptions/create', {
      method: 'POST',
      body: {
        patientMembershipId: m.id,
        mandateId: usableMandate.value?.gocardless_mandate_id,
        startDate: autopayStartDate.value || undefined,
        confirmNoOtherSubscription: confirmNoOther.value,
        attemptId: autopayAttemptId.value,
      },
    })
    autopayFormFor.value = null
    await loadAll()
  } catch (err: any) {
    if (err?.statusCode === 428 || err?.response?.status === 428) needsNoOtherConfirm.value = true
    autopayError.value = err?.data?.statusMessage ?? t('Could not set up the direct debit', 'No se pudo activar la domiciliación')
  } finally {
    settingUpAutopay.value = false
  }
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

// The pill showed the raw status ("past_due") in either language.
function scheduleStatusLabel(status: string) {
  const labels: Record<string, [string, string]> = {
    active: ['Active', 'Activo'],
    completed: ['Completed', 'Completado'],
    canceled: ['Stopped', 'Detenido'],
    past_due: ['Payment failed', 'Pago fallido'],
  }
  const l = labels[status]
  return l ? t(l[0], l[1]) : status
}
function intervalLabel(interval: string, count: number) {
  const one = count === 1
  const labels: Record<string, [string, string, string, string]> = {
    day: ['day', 'days', 'día', 'días'],
    week: ['week', 'weeks', 'semana', 'semanas'],
    month: ['month', 'months', 'mes', 'meses'],
    year: ['year', 'years', 'año', 'años'],
  }
  const l = labels[interval]
  if (!l) return `${count} ${interval}`
  return one ? t(l[0], l[2]) : `${count} ${t(l[1], l[3])}`
}
const scheduleTone: Record<string, 'success' | 'neutral' | 'danger'> = {
  active: 'success',
  completed: 'neutral',
  canceled: 'neutral',
  past_due: 'danger',
}
const statusTone: Record<string, 'success' | 'danger' | 'warning' | 'neutral'> = {
  paid: 'success',
  unpaid: 'danger',
  void: 'neutral',
  failed: 'danger',
  active: 'success',
  paused: 'warning',
  cancelled: 'neutral',
}

async function sellPackage() {
  if (!sellPackageId.value) return
  sellingPackage.value = true
  // utils/bonoSale: the price is read again at the sale, there is no invoice
  // for it, and the payment carries its factura and any credit drawn down.
  // The visit checkout sells through the same function.
  const { purchase, error, optionGone } = await recordBonoSale(supabase, { issueFactura, t }, {
    accountId: store.accountId!,
    patientId: props.patientId,
    teamMemberId: store.teamMember?.id ?? null,
    packageId: sellPackageId.value,
    installments: sellInstallments.value,
    amountCents: Math.round((parseFloat(sellAmountPaid.value) || 0) * 100),
    priceCents: sellSpecialPriceCents.value,
    method: sellMethod.value,
    spendableCreditCents: spendableCreditCents.value,
    creditLedgerCents: creditLedgerCents.value,
  })
  sellingPackage.value = false
  if (optionGone) {
    showToast(error!, 'error', 10000)
    useBillingTemplates().invalidate()
    await ensureBillingTemplatesLoaded()
    return
  }
  if (!purchase) {
    creditError.value = error ?? ''
    return
  }
  // The bono is sold either way -- what it costs is owed on it -- but nothing
  // was paid towards it, and reception has to know before the patient leaves.
  if (error) {
    creditError.value = error
    showToast(error, 'error', 10000)
  }
  sellPackageId.value = ''
  sellInstallments.value = 1
  sellAmountPaid.value = ''
  sellPrice.value = ''
  sellDiscounting.value = false
  sellMethod.value = 'cash'
  await Promise.all([loadAll(), loadFacturas()])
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

// "Plazo 1 de 2 pagado · el siguiente (250 €) tras la sesión 5", for a bono
// sold in plazos with one still to come; '' otherwise.
function packageInstallmentLine(purchase: PackagePurchaseRow): string {
  const amounts = planAmounts(installmentPlanOf(purchase))
  if (!amounts) return ''
  const n = amounts.length
  const paidPlazos = plazosPaid(amounts, purchase.price_cents - packageOwedCents(purchase))
  const head = t(`${paidPlazos} of ${n} plazos paid`, `${paidPlazos} de ${n} plazos pagados`)
  if (packageOwedCents(purchase) <= 0 || packageDueCents(purchase) > 0) return head
  const next = installmentsDue(installmentPlanOf(purchase)) + 1
  if (next > n) return head
  const afterSession = Math.floor(((next - 1) * purchase.sessions_total) / n)
  const each = amounts[next - 1]
  return `${head} · ${t(`next (${money(each)}) after session ${afterSession}`, `el siguiente (${money(each)}) tras la sesión ${afterSession}`)}`
}

// Collecting the rest of a bono. It used to raise an invoice for the
// outstanding amount and send the front desk to the account-level payment
// panel -- necessary back when a bono's debt WAS an invoice. It isn't: the
// debt is owed_cents, payments come off it directly, and an invoice raised
// here would be a second charge for sessions already being charged per visit.
const collectOnPackageId = ref<string | null>(null)
const collectAmount = ref('')
const collectMethod = ref<string>('cash')
const collectDate = ref(todayPaymentDate())
const collectError = ref('')
const collectingPayment = ref(false)

function collectOnPackage(purchase: PackagePurchaseRow) {
  const owed = packageOwedCents(purchase)
  if (owed <= 0) return
  collectError.value = ''
  // A bono in plazos is collected a plazo at a time: what is due if anything
  // is, otherwise the next plazo, paid ahead.
  const due = packageDueCents(purchase)
  const amounts = planAmounts(installmentPlanOf(purchase))
  const nextPlazo = amounts ? (amounts[plazosPaid(amounts, purchase.price_cents - owed)] ?? owed) : owed
  const prefill = amounts ? (due > 0 ? due : Math.min(owed, nextPlazo)) : owed
  collectAmount.value = (prefill / 100).toFixed(2)
  collectMethod.value = 'cash'
  collectDate.value = todayPaymentDate()
  collectOnPackageId.value = collectOnPackageId.value === purchase.id ? null : purchase.id
}

async function submitPackageCollection(purchase: PackagePurchaseRow) {
  const amountCents = Math.round((parseFloat(collectAmount.value) || 0) * 100)
  if (amountCents <= 0) return
  // Same cap the sale panel applies: credit can only spend credit the patient
  // actually holds, never the value of the bono they are paying for.
  if (collectMethod.value === 'credit' && amountCents > spendableCreditCents.value) {
    collectError.value = t(`That is more than the ${formatEur(spendableCreditCents.value)} of credit available.`, `Supera los ${formatEur(spendableCreditCents.value)} de crédito disponibles.`)
    return
  }
  if (isFuturePaymentDate(collectDate.value)) {
    collectError.value = futureDateMessage()
    return
  }
  collectError.value = ''
  collectingPayment.value = true
  const problem = await recordPackagePayment(purchase.id, amountCents, collectMethod.value, purchase.package_name, {
    priceCents: purchase.price_cents,
    sessionsTotal: purchase.sessions_total,
    installment: installmentBeingPaid(
      { installments: purchase.installments ?? null, installmentCents: purchase.installment_cents ?? null, installmentAmounts: purchase.installment_amounts ?? null },
      purchase.price_cents - packageOwedCents(purchase),
      amountCents,
    ),
  }, backdatedPaidAt(collectDate.value))
  collectingPayment.value = false
  if (problem) {
    collectError.value = problem
    await Promise.all([loadAll(), loadFacturas()])
    return
  }
  collectOnPackageId.value = null
  collectAmount.value = ''
  await Promise.all([loadAll(), loadFacturas()])
}

// --- Linking an EXISTING payment to a bono -- for the cases packageOwedCents
// above can't infer automatically (an imported payment, one taken against
// the wrong invoice, or a bono with no invoice at all).
const openLinkPaymentId = ref<string | null>(null)
const linkPaymentSelection = ref('')
const linkingPayment = ref(false)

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

function paidByOtherPatient(pay: LedgerPaymentRow | OtherBonoPaymentRow): string | null {
  if (!('patient_id' in pay) || !pay.patients) return null
  return fullNameOf(pay.patients)
}

function invoiceNumberFor(invoiceId: string | null): string {
  if (!invoiceId) return t('on account', 'a cuenta')
  return invoices.value.find((i) => i.id === invoiceId)?.invoice_number ?? invoiceId
}

function toggleLinkPayment(packageId: string) {
  openLinkPaymentId.value = openLinkPaymentId.value === packageId ? null : packageId
  linkPaymentSelection.value = ''
}

async function linkPaymentToPackage(purchase: PackagePurchaseRow) {
  if (!linkPaymentSelection.value) return
  linkingPayment.value = true
  const payment = ledgerPayments.value.find((p) => p.id === linkPaymentSelection.value)

  // Money taken ON ACCOUNT is not moved by relabelling it. Adding credit wrote
  // two rows for the same euros -- this payment, and a credit row saying the
  // patient still has it to direct somewhere -- so pointing the payment at a
  // bono while that credit row stands spends it twice: one patient's 115
  // EUR paid down their bono AND sat in their credit, and "available" read
  // 292 where they had 177.
  //
  // Putting it on the bono is therefore the same operation as Collect with
  // method Credit, and is done the same way: the credit is drawn down and a
  // payment of method 'credit' records where it went. No factura -- that money
  // was documented when the cash came in.
  //
  // The original payment is still marked against the bono, because that is
  // what the front desk asked for and the card should show it. It is the
  // credit-method payment that pays the bono down; utils/bonoOwed skips
  // on-account money for exactly this reason, so the two cannot both count.
  if (payment?.purpose === 'on_account') {
    const problem = await recordPackagePayment(purchase.id, payment.amount_cents, 'credit', purchase.package_name, {
      priceCents: purchase.price_cents,
      sessionsTotal: purchase.sessions_total,
    })
    // Not relabelled either: the credit was not drawn down, so pointing the
    // payment at the bono would show it paid with the credit still standing.
    if (problem) {
      linkingPayment.value = false
      showToast(problem, 'error', 10000)
      await loadAll()
      return
    }
  }
  const { error: linkError } = await supabase.from('payments').update({ package_purchase_id: purchase.id }).eq('id', linkPaymentSelection.value)
  if (linkError) {
    linkingPayment.value = false
    showToast(t('The payment was not linked to the bono. Try again.', 'No se ha vinculado el pago al bono. Inténtalo de nuevo.') + ` (${linkError.message})`, 'error')
    // Reloaded all the same: an on-account payment has already been spent
    // towards the bono above.
    await loadAll()
    return
  }

  linkPaymentSelection.value = ''
  linkingPayment.value = false
  await loadAll()
}

async function unlinkPayment(paymentId: string) {
  const { error } = await supabase.from('payments').update({ package_purchase_id: null }).eq('id', paymentId)
  if (error) {
    showToast(t('The payment was not unlinked from the bono. Try again.', 'No se ha desvinculado el pago del bono. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
    return
  }
  await loadAll()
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

// --- Bonos that expire (20261214161824, PatientsBonoExpiryDialog) ---------
// The card says where a bono stands against its date: grey while it is far,
// amber in its last 30 days, and "Caducado" once it has come -- then it offers
// no session, has no value left, and "Ampliar caducidad" is the way back.
const bonoToday = bonoLocalToday()
const expiringBono = ref<PackagePurchaseRow | null>(null)
const bonoDate = (iso: string) => formatShortDateYear(`${iso}T12:00:00`)
function bonoExpired(p: PackagePurchaseRow): boolean {
  return bonoExpiryState(p, bonoToday) === 'expired'
}
function bonoUsable(p: PackagePurchaseRow): boolean {
  return !p.is_closed && !bonoExpired(p) && p.sessions_used < p.sessions_total
}
// The words after the price line: "caduca el 14 dic 2027", "caduca en 12 días,
// el 26 dic", "caduca 6 meses después de la 1.ª sesión". '' when it does not.
function bonoExpiryNote(p: PackagePurchaseRow): { text: string; soon: boolean } | null {
  const state = bonoExpiryState(p, bonoToday)
  if (state === 'active') return { text: t(`expires on ${bonoDate(p.expires_at!)}`, `caduca el ${bonoDate(p.expires_at!)}`), soon: false }
  if (state === 'soon') {
    const days = bonoExpiryDaysLeft(p.expires_at!, bonoToday)
    const date = bonoDate(p.expires_at!)
    return {
      text: days === 1 ? t(`expires tomorrow, ${date}`, `caduca mañana, el ${date}`) : t(`expires in ${days} days, on ${date}`, `caduca en ${days} días, el ${date}`),
      soon: true,
    }
  }
  if (state === 'waiting') {
    const rule = readBonoExpiryRule(p)!
    const length = bonoExpiryLengthText(rule.count, rule.unit, t)
    return { text: t(`expires ${length} after its first session`, `caduca ${length} después de la 1.ª sesión`), soon: false }
  }
  return null
}
function bonoExpiryButton(p: PackagePurchaseRow): string {
  if (bonoExpired(p)) return t('Extend expiry', 'Ampliar caducidad')
  return p.expires_at ? t('Change expiry', 'Cambiar caducidad') : t('Expiry', 'Caducidad')
}
async function onBonoExpiryChanged() {
  expiringBono.value = null
  await loadAll()
}

// --- Package sharing: explicit, staff-managed beneficiaries (not inferred
// from any family/tutor relationship) -- shared patients can then draw down
// sessions from this same purchase via usePackageSession/useSession
// elsewhere, since those already just take a purchase id.
interface SharedPatient { id: string; first_name: string; last_name: string | null }
const openSharesPackageId = ref<string | null>(null)
const shares = ref<Record<string, SharedPatient[]>>({})
const shareSearch = ref('')
const shareResults = ref<SharedPatient[]>([])
let shareDebounce: ReturnType<typeof setTimeout> | undefined

async function loadShares(packageId: string) {
  const { data } = await supabase
    .from('package_purchase_shares')
    .select('patients(id, first_name, last_name)')
    .eq('package_purchase_id', packageId)
  shares.value[packageId] = (data ?? []).map((r) => r.patients).filter((p): p is SharedPatient => p !== null)
}

function toggleShares(packageId: string) {
  openSharesPackageId.value = openSharesPackageId.value === packageId ? null : packageId
  shareSearch.value = ''
  shareResults.value = []
  if (openSharesPackageId.value) loadShares(packageId)
}

watch(shareSearch, (value) => {
  clearTimeout(shareDebounce)
  if (!value.trim()) {
    shareResults.value = []
    return
  }
  shareDebounce = setTimeout(async () => {
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name')
      .neq('id', props.patientId)
      .or(searchNameFilter(value.trim()))
      .limit(8)
    shareResults.value = data ?? []
  }, 250)
})

async function addShare(packageId: string, patient: SharedPatient) {
  const { error } = await supabase.from('package_purchase_shares').insert({ account_id: store.accountId!, package_purchase_id: packageId, patient_id: patient.id })
  if (error) {
    showToast(t('This bono was not shared. Try again.', 'No se ha compartido este bono. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
    return
  }
  shareSearch.value = ''
  shareResults.value = []
  await loadShares(packageId)
}

async function removeShare(packageId: string, patientId: string) {
  const { error } = await supabase.from('package_purchase_shares').delete().eq('package_purchase_id', packageId).eq('patient_id', patientId)
  if (error) {
    showToast(t('This bono is still shared. Try again.', 'Este bono sigue compartido. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
    return
  }
  await loadShares(packageId)
}

async function activateMembership() {
  // Read again at the sale, as for bonos above.
  const cachedPlan = membershipTemplates.value.find((m) => m.id === activateMembershipId.value)
  if (!cachedPlan) return
  const { data: freshPlan } = await supabase.from('memberships').select('id, name, price_cents').eq('id', cachedPlan.id).maybeSingle()
  const tpl = freshPlan ?? cachedPlan
  const amountCents = Math.round((parseFloat(activateAmountPaid.value) || 0) * 100)
  if (activateMethod.value === 'credit' && amountCents > spendableCreditCents.value) {
    creditError.value = t(`That is more than the ${formatEur(spendableCreditCents.value)} of credit available.`, `Supera los ${formatEur(spendableCreditCents.value)} de crédito disponibles.`)
    return
  }
  activatingMembership.value = true
  const { data: newMembership, error: membershipError } = await supabase
    .from('patient_memberships')
    .insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      membership_id: tpl.id,
      membership_name: tpl.name,
      price_cents: tpl.price_cents,
      created_by: store.teamMember?.id ?? null,
    })
    .select('id')
    .single()
  // No payment for a membership that was not created: the insert's error was
  // ignored and the patient was charged anyway, with nothing to show for it.
  if (membershipError || !newMembership) {
    activatingMembership.value = false
    showToast(t('The membership was not created, and nothing was charged. Try again.', 'No se ha creado la membresía y no se ha cobrado nada. Inténtalo de nuevo.') + (membershipError?.message ? ` (${membershipError.message})` : ''), 'error')
    return
  }
  fire('membership.new_member', { patientId: props.patientId, membershipId: newMembership.id })
  const paymentProblem = amountCents > 0 ? await recordSalePayment(tpl.name, amountCents, activateMethod.value) : null
  activatingMembership.value = false
  if (paymentProblem) {
    creditError.value = paymentProblem
    showToast(paymentProblem, 'error', 10000)
  }
  activateMembershipId.value = ''
  activateAmountPaid.value = ''
  activateMethod.value = 'cash'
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

// -- Money asks three questions, so the tab answers them in three places ---
// "What do they owe right now", "what have they already got with us", and
// "how do they pay". Those were one flat strip of figures, which meant
// reading all of it to answer any of it.
// Only the ledger and the documents swap; bonos and memberships stay
// below both. The sub-nav exists to give the ledger the full width, and it
// can do that without demoting the actions staff take every day.
const subTab = ref<'ledger' | 'documents'>('ledger')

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
const OWED_SHOWN = 3
const owedReceipts = computed(() => {
  const allocated = new Map<string, number>()
  for (const p of ledgerPayments.value) if (p.invoice_id) allocated.set(p.invoice_id, (allocated.get(p.invoice_id) ?? 0) + p.amount_cents)
  return invoices.value
    .filter((i) => i.status === 'unpaid' && !i.is_refund)
    .map((i) => ({ id: i.id, number: i.invoice_number, at: i.created_at, leftCents: Math.max(0, i.total_cents - (allocated.get(i.id) ?? 0)) }))
    .filter((r) => r.leftCents > 0)
    .sort((a, b) => a.at.localeCompare(b.at))
})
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

/** "Visa •••• 4242" -- brand capitalised the way the issuer writes it. */
const cardLabel = computed(() => {
  const card = cardDetails.value
  if (!card) return null
  const brand = card.brand.charAt(0).toUpperCase() + card.brand.slice(1)
  return `${brand} •••• ${card.last4}`
})
const cardExpiry = computed(() => {
  const card = cardDetails.value
  if (!card) return null
  return `${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)}`
})

/**
 * Where credit that has already been spent went. "The credit is gone" and
 * "the credit paid for something" look identical in a balance, and the
 * second is the one staff are usually trying to confirm.
 */
const appliedCreditNote = computed(() => {
  const applied = ledgerCredits.value.filter((c) => c.amount_cents < 0 && c.invoice_id)
  if (applied.length === 0) return null
  const total = applied.reduce((sum, c) => sum + Math.abs(c.amount_cents), 0)
  const refs = applied
    .map((c) => invoices.value.find((i) => i.id === c.invoice_id)?.invoice_number)
    .filter((n): n is string => !!n)
  if (refs.length === 0) return `${money(total)} ${t('of credit has been applied to charges.', 'de crédito se ha aplicado a cargos.')}`
  const shown = refs.slice(0, 2).join(', ')
  const more = refs.length > 2 ? ` ${t('and', 'y')} ${refs.length - 2} ${t('more', 'más')}` : ''
  return `${money(total)} ${t('of credit applied to', 'de crédito aplicado a')} ${shown}${more}.`
})

/** Bonos with sessions still on them -- what the patient already holds. */
// Since the summary card stopped listing bonos, this is only asked whether
// the patient has anything on account at all -- so a bono PracticeHub has
// closed does not count, the same way its sessions do not count as money in
// committedBonoCents. A closed bono and no credit reads "Nothing on account",
// which is what the figures beside it say.
const activePurchases = computed(() => purchases.value.filter((p) => !p.is_closed && p.sessions_total - p.sessions_used > 0))

function money(cents: number) {
  return formatEur(cents)
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="space-y-4">
    <!-- Three questions, three places. Owed now is a danger surface because
    it is the only one of the three that is a problem. -->
    <div class="grid gap-4 lg:grid-cols-3">
      <!-- 1. What do they owe right now -->
      <section
        aria-labelledby="money-owed"
        class="rounded-card border p-4 shadow-card"
        :class="outstandingCents > 0 ? 'border-danger-border bg-danger-bg' : 'border-line bg-surface'"
      >
        <h3 id="money-owed" class="text-[11px] font-semibold uppercase tracking-[.07em]" :class="outstandingCents > 0 ? 'text-danger-text' : 'text-ink-muted2'">
          {{ t('Owed now', 'Debe ahora') }}
        </h3>
        <p class="mt-1 tabular-nums text-[24px] font-semibold" :class="outstandingCents > 0 ? 'text-danger-text' : 'text-ink-700'">
          {{ money(outstandingCents) }}
        </p>
        <ul v-if="outstandingCents > 0 && owedReceipts.length" class="mt-2 space-y-1 text-[12.5px] text-danger-text" data-cy="owed-breakdown">
          <li v-for="r in owedReceipts.slice(0, OWED_SHOWN)" :key="r.id" class="flex items-baseline justify-between gap-3" data-cy="owed-receipt">
            <span class="min-w-0 truncate"><span class="tabular-nums">{{ r.number }}</span> · {{ formatShortDate(r.at) }}</span>
            <span class="shrink-0 tabular-nums">{{ money(r.leftCents) }}</span>
          </li>
          <li v-if="owedReceipts.length > OWED_SHOWN" class="text-danger-text/80">
            {{ t(`and ${owedReceipts.length - OWED_SHOWN} more`, `y ${owedReceipts.length - OWED_SHOWN} más`) }}
          </li>
          <li v-if="unallocatedCents > 0" class="flex items-baseline justify-between gap-3 border-t border-danger-border pt-1" data-cy="owed-unallocated">
            <span class="min-w-0">{{ t('Paid without a receipt to settle', 'Pagado sin recibo asignado') }}</span>
            <span class="shrink-0 tabular-nums">−{{ money(unallocatedCents) }}</span>
          </li>
        </ul>
        <p v-else-if="outstandingCents <= 0" class="mt-0.5 text-[12px] text-ink-muted2">{{ t('Nothing outstanding.', 'Nada pendiente.') }}</p>
        <div v-if="canTakePayments || canManagePackages" class="mt-3 flex flex-wrap gap-2">
          <UiBtn v-if="canTakePayments" variant="primary" size="sm" @click="activePanel === 'payment' ? (activePanel = null) : openTakePayment()">
            {{ t('Take payment', 'Cobrar') }}
          </UiBtn>
          <UiBtn v-if="canManagePackages" variant="secondary" size="sm" data-cy="sell-bono-open" @click="openSellBono">
            {{ t('Sell bono', 'Vender bono') }}
          </UiBtn>
          <UiBtn v-if="canTakePayments && hasProducts" variant="secondary" size="sm" data-cy="sell-product-open" @click="activePanel = activePanel === 'product' ? null : 'product'">
            {{ t('Sell product', 'Vender producto') }}
          </UiBtn>
        </div>
      </section>

      <!-- 2. What have they already got with us -->
      <section aria-labelledby="money-account" class="rounded-card border border-line bg-surface p-4 shadow-card">
        <h3 id="money-account" class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted2">
          {{ t('On account', 'En cuenta') }}
        </h3>
        <!-- Named, not just shown. "Available" is what this figure is called
             everywhere else in the app, and an unlabelled number invites the
             reader to guess which of the account's several totals it is. -->
        <p class="mt-1 tabular-nums text-[24px] font-semibold text-ink-900">{{ money(availableCents) }}</p>
        <p class="text-[11px] text-ink-muted2">{{ t('Available', 'Disponible') }}</p>
        <!-- A real definition list, not prose. These four are the figures
             other screens and specs address by name, and a sentence that
             merely contains the words is not the same contract. -->
        <dl class="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
          <div class="flex items-baseline gap-1.5">
            <dt class="text-[11px] text-ink-muted2">{{ t('Credit', 'Crédito') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ money(creditLedgerCents) }}</dd>
          </div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-[11px] text-ink-muted2">{{ t('In bonos', 'En bonos') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ money(committedBonoCents) }}</dd>
          </div>
        </dl>

        <!-- The bonos themselves are NOT listed here. This card used to
             repeat each one -- name, sessions left, progress bar, purchase
             date -- which was reasonable while the full Packages / bonos card
             sat below the whole account ledger. Now that the bonos card is
             directly underneath, the same bono appeared twice within a few
             hundred pixels, with two progress bars, and read as a bug.
             "In bonos" above is the part that belongs to a money summary;
             how many sessions are left is the card below's job. -->
        <!-- Not while money is paid ahead: "Nothing on account" above
             "Paid ahead 50,00 €" contradicted itself. -->
        <p v-if="activePurchases.length === 0 && creditLedgerCents === 0 && paidAheadCents === 0" class="mt-3 text-[12px] text-ink-faint">
          {{ t('Nothing on account.', 'Nada en cuenta.') }}
        </p>

        <!-- Credit that has already been spent says where it went, because
             "the credit is gone" and "the credit paid for something" look
             identical in a balance. -->
        <p v-if="appliedCreditNote" class="mt-2.5 border-t border-line-divider pt-2.5 text-[11.5px] text-ink-muted2">
          {{ appliedCreditNote }}
        </p>
        <!-- "Balance" sat here, and it was Owed now again with a minus sign --
             or, with credit beside a debt, a third figure agreeing with
             neither. What it alone carried was money paid ahead of any charge,
             so that stays, by name, when there is some. Lifetime is history. -->
        <dl class="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 border-t border-line-divider pt-2.5">
          <div v-if="paidAheadCents > 0" class="flex items-baseline gap-1.5" data-cy="money-paid-ahead">
            <dt class="text-[11px] text-ink-muted2">{{ t('Paid ahead', 'Pagado por adelantado') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ money(paidAheadCents) }}</dd>
          </div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-[11px] text-ink-muted2">{{ t('Lifetime', 'Total histórico') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ money(lifetimeCents) }}</dd>
          </div>
        </dl>

        <div v-if="canTakePayments" class="mt-3 flex flex-wrap gap-2">
          <UiBtn variant="secondary" size="sm" @click="activePanel = activePanel === 'credit' ? null : 'credit'">
            {{ t('Add credit', 'Añadir crédito') }}
          </UiBtn>
          <UiBtn variant="secondary" size="sm" data-cy="redeem-gift-open" @click="activePanel = activePanel === 'gift' ? null : 'gift'">
            {{ t('Redeem gift voucher', 'Canjear bono regalo') }}
          </UiBtn>
        </div>
      </section>

      <!-- 3. How do they pay -->
      <section aria-labelledby="money-how" class="rounded-card border border-line bg-surface p-4 shadow-card">
        <h3 id="money-how" class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted2">
          {{ t('How they pay', 'Cómo paga') }}
        </h3>
        <!-- Mono for the card's digits only: "No card on file" is prose. -->
        <p class="mt-1 text-[15px] font-normal text-ink-900" :class="cardLabel ? 'tabular-nums' : 'font-semibold'">
          {{ cardLabel ?? (hasCard ? t('Card on file', 'Tarjeta registrada') : t('No card on file', 'Sin tarjeta')) }}
        </p>
        <p class="mt-0.5 text-[12px] text-ink-muted2">
          <template v-if="cardExpiry">{{ t('Expires', 'Caduca') }} <span class="tabular-nums">{{ cardExpiry }}</span> · </template>
          {{ hasCard
            ? t('Charges and autopay can run against it.', 'Los cobros y el pago automático pueden usarla.')
            : t('Send the patient a link to add one.', 'Envía al paciente un enlace para añadirla.') }}
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <UiBtn variant="secondary" size="sm" @click="showCardModal = true">
            {{ hasCard ? t('Replace card', 'Sustituir tarjeta') : t('Add card', 'Añadir tarjeta') }}
          </UiBtn>
          <UiBtn variant="secondary" size="sm" :disabled="copyingCardLink" @click="copyCardLink">
            {{ copyingCardLink ? t('Copying…', 'Copiando…') : t('Copy card link', 'Copiar enlace de tarjeta') }}
          </UiBtn>
          <UiBtn v-if="hasCard" variant="secondary" size="sm" :disabled="removingCard" @click="removeCard">
            {{ removingCard ? t('Removing…', 'Eliminando…') : t('Remove card', 'Eliminar tarjeta') }}
          </UiBtn>
        </div>
        <div v-if="mandates.length" class="mt-3 border-t border-line-divider pt-3" data-cy="patient-direct-debit">
          <p class="text-[14px] font-normal text-ink-900">
            {{ t('Direct debit', 'Domiciliación') }}: <span class="tabular-nums">{{ mandateLabel }}</span>
          </p>
          <p v-if="(usableMandate ?? mandates[0])?.reference" class="mt-0.5 text-[12px] text-ink-muted2" data-cy="patient-direct-debit-reference">
            {{ t('Mandate reference', 'Referencia de la orden') }}: <span class="tabular-nums">{{ (usableMandate ?? mandates[0])!.reference }}</span>
          </p>
          <p class="mt-0.5 text-[12px] text-ink-muted2">
            {{ usableMandate
              ? t('Memberships can be collected from it.', 'Se pueden cobrar membresías con ella.')
              : t('No longer active: the patient would have to sign a new one.', 'Ya no está activa: el paciente tendría que firmar una nueva.') }}
          </p>
        </div>
        <div v-if="canSendDirectDebitLink" class="mt-3 border-t border-line-divider pt-3" data-cy="direct-debit-link">
          <template v-if="!mandates.length">
            <p class="text-[14px] font-semibold text-ink-900">{{ t('No direct debit', 'Sin domiciliación') }}</p>
          </template>
          <p class="mt-0.5 text-[12px] text-ink-muted2" data-cy="direct-debit-link-status">
            {{ pendingDdLink
              ? t(`Sign-up link sent ${new Date(pendingDdLink.created_at).toLocaleDateString(uiLocaleTag(lang), { day: 'numeric', month: 'short' })}, not signed yet.`, `Enlace enviado el ${new Date(pendingDdLink.created_at).toLocaleDateString(uiLocaleTag(lang), { day: 'numeric', month: 'short' })}, aún sin firmar.`)
              : t('Send the patient a link to set it up with their bank. Nothing to fill in here.', 'Envía al paciente un enlace para domiciliar el pago en su banco. Aquí no hay que rellenar nada.') }}
          </p>
          <div v-if="!directDebitLink" class="mt-2 flex flex-wrap gap-2">
            <UiBtn variant="secondary" size="sm" :disabled="ddLinkBusy === 'create'" data-cy="direct-debit-link-open" @click="openDirectDebitLink(false)">
              {{ ddLinkBusy === 'create' ? t('Creating…', 'Creando…') : pendingDdLink ? t('Show sign-up link', 'Ver enlace') : t('Direct debit link', 'Enlace de domiciliación') }}
            </UiBtn>
          </div>
          <div v-else class="mt-2 rounded-ctl border border-line-divider bg-surface-subtle p-2.5" data-cy="direct-debit-link-panel">
            <label :for="`${fieldId}-ddLink`" class="block text-[11px] text-ink-muted">{{ t('Sign-up link (GoCardless)', 'Enlace de alta (GoCardless)') }}</label>
            <input :id="`${fieldId}-ddLink`" :value="directDebitLink.url" readonly class="mt-0.5 w-full rounded-ctlSm border border-line-control bg-surface px-2 py-1 tabular-nums text-[12px]" data-cy="direct-debit-link-url" @focus="($event.target as HTMLInputElement).select()" />
            <div class="mt-2 flex flex-wrap gap-2">
              <UiBtn variant="secondary" size="sm" data-cy="direct-debit-link-copy" @click="copyDirectDebitLink">{{ t('Copy', 'Copiar') }}</UiBtn>
              <UiBtn variant="secondary" size="sm" :disabled="!!ddLinkBusy" data-cy="direct-debit-link-email" @click="sendDirectDebitLink('email')">
                {{ ddLinkBusy === 'email' ? t('Sending…', 'Enviando…') : t('Send by email', 'Enviar por email') }}
              </UiBtn>
              <UiBtn v-if="!contactBlocked" variant="secondary" size="sm" :disabled="!!ddLinkBusy" data-cy="direct-debit-link-whatsapp" @click="sendDirectDebitLink('whatsapp')">
                {{ ddLinkBusy === 'whatsapp' ? t('Sending…', 'Enviando…') : t('Send by WhatsApp', 'Enviar por WhatsApp') }}
              </UiBtn>
              <UiBtn variant="ghost" size="sm" :disabled="!!ddLinkBusy" :title="t('Closes this link and makes a new one', 'Anula este enlace y crea uno nuevo')" data-cy="direct-debit-link-new" @click="openDirectDebitLink(true)">
                {{ t('New link', 'Nuevo enlace') }}
              </UiBtn>
            </div>
          </div>
        </div>
        <PatientsInvoiceReminders :patient-id="patientId" :can-edit="can('patients_edit')" />
      </section>
    </div>

    <!-- The panels the cards above open. -->
    <div v-if="activePanel && canTakePayments" ref="actionPanel" class="scroll-mt-4 rounded-card border border-line bg-surface p-4 shadow-card">
      <div v-if="activePanel === 'product'" class="mt-4 border-t border-line-divider pt-4">
        <PatientsSellProduct :patient-id="patientId" @sold="onMoneyAdded" />
      </div>
      <div v-if="activePanel === 'gift'" class="mt-4 border-t border-line-divider pt-4">
        <PatientsRedeemGiftVoucher :patient-id="patientId" @redeemed="onMoneyAdded" />
      </div>
      <div v-if="activePanel === 'credit'" class="mt-4 border-t border-line-divider pt-4">
        <form class="flex flex-wrap items-end gap-2" @submit.prevent="addCredit">
          <div>
            <label :for="`${fieldId}-addCreditAmount`" class="block text-[11px] text-ink-muted">{{ t('Amount (€)', 'Importe (€)') }}</label>
            <input :id="`${fieldId}-addCreditAmount`" v-model="addCreditAmount" type="number" min="0" step="0.01" class="mt-0.5 w-24 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
          </div>
          <div>
            <label :for="`${fieldId}-addCreditMethod`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
            <select :id="`${fieldId}-addCreditMethod`" v-model="addCreditMethod" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]">
              <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
            </select>
          </div>
          <div>
            <label :for="`${fieldId}-addCreditDate`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
            <input :id="`${fieldId}-addCreditDate`" v-model="addCreditDate" type="date" :max="todayPaymentDate()" data-cy="add-credit-date" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
          </div>
          <div class="flex-1">
            <label :for="`${fieldId}-addCreditReason`" class="block text-[11px] text-ink-muted">{{ t('Reason', 'Motivo') }}</label>
            <input :id="`${fieldId}-addCreditReason`" v-model="addCreditReason" type="text" :placeholder="t('e.g. Birthday gift', 'p. ej. regalo de cumpleaños')" class="mt-0.5 w-full rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
          </div>
          <UiBtn variant="primary" size="sm" :disabled="!addCreditAmount || addingCredit" @click="addCredit">{{ addingCredit ? t('Adding…', 'Añadiendo…') : t('Add credit', 'Añadir crédito') }}</UiBtn>
        </form>

        <form v-if="spendableCreditCents > 0 && unpaidInvoices.length > 0" class="mt-3 flex flex-wrap items-end gap-2 border-t border-line-divider pt-3" @submit.prevent="applyCreditToInvoice">
          <div>
            <label :for="`${fieldId}-applyCreditInvoiceId`" class="block text-[11px] text-ink-muted">{{ t('Apply to receipt', 'Aplicar a recibo') }}</label>
            <select :id="`${fieldId}-applyCreditInvoiceId`" v-model="applyCreditInvoiceId" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]">
              <option value="" disabled>{{ t('Select receipt…', 'Seleccionar recibo…') }}</option>
              <option v-for="inv in unpaidInvoices" :key="inv.id" :value="inv.id">{{ inv.invoice_number }} ({{ money(inv.total_cents) }})</option>
            </select>
          </div>
          <div>
            <label :for="`${fieldId}-applyCreditAmount`" class="block text-[11px] text-ink-muted">{{ t('Amount (€)', 'Importe (€)') }}</label>
            <input :id="`${fieldId}-applyCreditAmount`" v-model="applyCreditAmount" type="number" min="0" step="0.01" class="mt-0.5 w-24 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
          </div>
          <UiBtn variant="secondary" size="sm" :disabled="!applyCreditInvoiceId || !applyCreditAmount || applyingCredit" @click="applyCreditToInvoice">
            {{ applyingCredit ? t('Applying…', 'Aplicando…') : t('Apply credit', 'Aplicar crédito') }}
          </UiBtn>
        </form>

        <p v-if="creditError" class="mt-2 text-[12px] text-danger-text">{{ creditError }}</p>
      </div>

      <div v-if="activePanel === 'payment'" class="mt-4 border-t border-line-divider pt-4">
        <form v-if="unpaidInvoices.length > 0" class="space-y-2" @submit.prevent="takePayment">
          <div>
            <label :for="`${fieldId}-paymentInvoiceId`" class="block text-[11px] text-ink-muted">{{ t('Receipt', 'Recibo') }}</label>
            <select :id="`${fieldId}-paymentInvoiceId`" v-model="paymentInvoiceId" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]">
              <option v-for="inv in unpaidInvoices" :key="inv.id" :value="inv.id">{{ inv.invoice_number }} ({{ money(inv.total_cents) }})</option>
            </select>
          </div>
          <div>
            <label :for="`${fieldId}-paymentDate`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
            <input :id="`${fieldId}-paymentDate`" v-model="paymentDate" type="date" :max="todayPaymentDate()" data-cy="take-payment-date" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
          </div>

          <!-- One row per payment method -- usually just one, but "+ split
               payment" adds another so a patient paying part cash, part card
               only needs a single "Record payment" click. -->
          <div v-for="(row, i) in paymentRows" :key="i" class="flex flex-wrap items-end gap-2">
            <div>
              <label :for="`${fieldId}-amount-${i}`" class="block text-[11px] text-ink-muted">{{ t('Amount (€)', 'Importe (€)') }}</label>
              <input :id="`${fieldId}-amount-${i}`" v-model="row.amount" type="number" min="0" step="0.01" class="mt-0.5 w-24 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
            </div>
            <div>
              <label :for="`${fieldId}-method-${i}`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
              <select :id="`${fieldId}-method-${i}`" v-model="row.method" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]">
                <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                <!-- Not one of the configured methods: this spends the
                     patient's own balance rather than taking money, so it is
                     offered separately and only when there is some. -->
                <option value="credit" :disabled="spendableCreditCents <= 0">
                  {{ t('Credit on account', 'Crédito en cuenta') }}
                  ({{ spendableCreditCents > 0 ? `${formatEur(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
                </option>
              </select>
            </div>
            <button
              v-if="paymentRows.length > 1"
              type="button"
              class="mb-1 text-[11.5px] text-ink-faint hover:text-danger-text"
              @click="removePaymentRow(i)"
            >
              {{ t('Remove', 'Quitar') }}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-3 pt-1">
            <button type="button" class="text-[11.5px] font-normal text-ink-muted hover:text-brand-text" @click="addPaymentRow">
              + {{ t('Split into another method', 'Dividir en otro método') }}
            </button>
            <span v-if="paymentRows.length > 1" class="text-[11.5px] text-ink-faint">{{ t('Total:', 'Total:') }} {{ money(paymentTotalCents) }}</span>
            <UiBtn variant="primary" size="sm" :disabled="!paymentInvoiceId || paymentTotalCents <= 0 || takingPayment" @click="takePayment">
              {{ takingPayment ? t('Recording…', 'Registrando…') : t('Record payment', 'Registrar pago') }}
            </UiBtn>
          </div>
        </form>
        <p v-else class="text-[12.5px] text-ink-faint">{{ t('No unpaid receipts to take a payment against.', 'No hay recibos pendientes contra los que registrar un pago.') }}</p>
        <p v-if="paymentError" class="mt-2 text-[12px] text-danger-text">{{ paymentError }}</p>
      </div>
    </div>

    <!-- Insurers, mutuas and companies this patient is covered by, and what
    they owe for the patient's visits. Never part of "Owed now" above. -->
    <PatientsThirdPartiesCard :patient-id="patientId" />

    <!-- Bonos and memberships first, then the ledger.

    These two are what the front desk reaches for at the counter -- how many
    sessions are left, is the membership still active -- and they sat under a
    ledger that grows a row per visit, so answering "how many left?" meant
    scrolling past a year of history every time. The ledger is the thing you
    go looking for; these are the things you glance at.

    They stay outside the sub-nav below because they belong to both halves of
    it: a bono is as relevant next to the receipts as it is next to the
    ledger. -->
    <div class="space-y-4">
      <!-- Packages / bonos -- always on screen, above the sub-nav. -->
      <div class="rounded-card border border-line bg-surface p-4 shadow-card">
        <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Bonos', 'Bonos') }}</p>
        <div v-if="packagesLoading" class="mt-3 space-y-3">
          <div v-for="i in 2" :key="i" class="rounded-ctl border border-line-divider p-3.5">
            <div class="flex items-center justify-between gap-2">
              <UiSkeleton class="h-3.5 w-32 rounded" />
              <UiSkeleton class="h-3 w-20 rounded" />
            </div>
            <UiSkeleton class="mt-2.5 h-[6px] w-full rounded-full" />
            <UiSkeleton class="mt-2 h-3 w-40 rounded" />
            <div class="mt-3 flex gap-1.5 border-t border-line-divider pt-3">
              <UiSkeleton class="h-[26px] w-24 rounded-ctl" />
              <UiSkeleton class="h-[26px] w-24 rounded-ctl" />
            </div>
          </div>
        </div>
        <template v-else>
        <!-- The sale first, then what they already have. It sat under the
        list, so a patient with a few bonos behind them pushed it off the
        screen, and a receptionist looking for "sell a bono" found Cobrar and
        Vender producto instead (19 Nov). "Vender bono" beside Cobrar brings
        the eye here too. -->
        <form v-if="canManagePackages" class="mt-3 flex flex-wrap items-end gap-2" data-cy="sell-package-form" @submit.prevent="sellPackage">
          <!-- In the clinic's order (Ajustes › Bonos › Orden), with a search. -->
          <PatientsBonoPicker ref="sellPicker" v-model="sellPackageId" :templates="packageTemplates" :money="money" />
          <div v-if="sellPackageId && sellOptions.length">
            <label :for="`${fieldId}-sellInstallments`" class="block text-[11px] text-ink-muted">{{ t('How it is paid', 'Forma de pago') }}</label>
            <select :id="`${fieldId}-sellInstallments`" v-model.number="sellInstallments" data-cy="sell-package-installments" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[12.5px]">
              <option :value="1">{{ t(`At once · ${money(sellTemplate!.price_cents)}`, `En un pago · ${money(sellTemplate!.price_cents)}`) }}</option>
              <option v-for="o in sellOptions" :key="o.installments" :value="o.installments">
                {{ installmentOptionLabel(o, money, t) }} · {{ money(optionTotalCents(o)) }}
              </option>
            </select>
          </div>
          <div v-if="sellPackageId && sellInstallments === 1 && sellDiscounting">
            <label :for="`${fieldId}-sellPrice`" class="block text-[11px] text-ink-muted">{{ t('Discounted price (€)', 'Precio con descuento (€)') }}</label>
            <input :id="`${fieldId}-sellPrice`" v-model="sellPrice" data-cy="sell-package-price" type="number" min="0" :max="(sellTemplate?.price_cents ?? 0) / 100" step="0.01" class="mt-0.5 w-24 rounded-ctlSm border border-line-control px-2 py-1 text-[12.5px]" />
          </div>
          <div v-if="sellPackageId">
            <label :for="`${fieldId}-sellAmountPaid`" class="block text-[11px] text-ink-muted">{{ t('Paid now (€)', 'Pagado ahora (€)') }}</label>
            <input :id="`${fieldId}-sellAmountPaid`" v-model="sellAmountPaid" type="number" min="0" step="0.01" class="mt-0.5 w-24 rounded-ctlSm border border-line-control px-2 py-1 text-[12.5px]" />
          </div>
          <div v-if="sellPackageId && Number(sellAmountPaid) > 0">
            <label :for="`${fieldId}-sellMethod`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
            <select :id="`${fieldId}-sellMethod`" v-model="sellMethod" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[12.5px]">
              <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
              <!--
                Always rendered, disabled when there is nothing spendable,
                rather than hidden. Hidden, paying from credit looked like
                something the app couldn't do at all: there was no way to tell
                "this patient has no credit" apart from "this isn't possible
                here", and with only three patients in the database holding an
                account_credits row, nobody ever saw it appear.
              -->
              <option value="credit" :disabled="spendableCreditCents <= 0">
                {{ t('Credit on account', 'Crédito en cuenta') }}
                ({{ spendableCreditCents > 0 ? `${formatEur(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
              </option>
            </select>
          </div>
          <UiBtn size="sm" variant="secondary" :disabled="!sellPackageId || sellingPackage || sellSpecialPriceInvalid" @click="sellPackage">{{ sellingPackage ? t('Selling…', 'Vendiendo…') : t('Sell', 'Vender') }}</UiBtn>
        </form>
        <button v-if="sellTemplate && sellInstallments === 1" type="button" class="mt-1.5 text-[11px] font-normal text-brand hover:underline" data-cy="sell-package-discount-toggle" @click="toggleSellDiscount">
          {{ sellDiscounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}
        </button>
        <p v-if="sellTemplate && sellSpecialPriceCents !== null" class="mt-1.5 text-[11.5px] font-normal" :class="sellSpecialPriceInvalid ? 'text-danger-text' : 'text-warning-text'" data-cy="sell-package-discount-note">
          {{
            sellSpecialPriceInvalid
              ? t(`The price can be lowered, not raised: at most ${money(sellTemplate.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${money(sellTemplate.price_cents)}.`)
              : t(`The bono will be sold for ${money(sellSpecialPriceCents)}, ${money(sellTemplate.price_cents - sellSpecialPriceCents)} off its ${money(sellTemplate.price_cents)}. To leave part of it owed, keep its price and lower "Paid now" instead.`, `El bono se venderá por ${money(sellSpecialPriceCents)}, con ${money(sellTemplate.price_cents - sellSpecialPriceCents)} de descuento sobre ${money(sellTemplate.price_cents)}. Para dejar parte pendiente, no pongas descuento: baja «Pagado ahora».`)
          }}
        </p>
        <p v-if="sellPackageId && sellInstallments > 1" class="mt-1.5 text-[11px] text-ink-faint" data-cy="sell-package-installments-note">
          {{ t('Each further plazo falls due once the sessions already paid for are used. Collect it from the bono, or put it on Stripe autopay.', 'Cada plazo siguiente vence al gastar las sesiones ya pagadas. Cóbralo desde el bono o prográmalo con el pago automático de Stripe.') }}
        </p>
        <p v-else-if="sellPackageId && Number(sellAmountPaid) > 0 && Number(sellAmountPaid) * 100 < sellTotalCents" class="mt-1.5 text-[11px] text-ink-faint">
          {{ t('Remaining balance can be scheduled via Stripe autopay after the sale.', 'El saldo restante se puede programar mediante el pago automático de Stripe después de la venta.') }}
        </p>
        <div class="mt-3 space-y-3">
          <!-- data-cy so the specs can scope to one bono's card by name;
               everything in here is styling classes otherwise. -->
          <div v-for="p in purchases" :key="p.id" data-cy="bono-card" class="rounded-ctl border border-line-divider p-3.5">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div class="flex min-w-0 items-center gap-2">
                <p class="truncate text-[13.5px] font-normal text-ink-800">{{ p.package_name }}</p>
                <UiPill v-if="bonoExpired(p)" tone="neutral" data-cy="bono-expired">{{ t('Expired', 'Caducado') }}</UiPill>
                <UiPill v-else-if="p.is_closed" tone="neutral">{{ t('Closed', 'Cerrado') }}</UiPill>
                <UiPill v-else-if="p.shared" tone="info">{{ p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido') }}</UiPill>
                <UiPill v-else-if="packageDueCents(p) > 0" tone="danger" data-cy="bono-owed">{{ money(packageDueCents(p)) }} {{ t('owed', 'pendiente') }}</UiPill>
                <!-- Sold in plazos, the ones paid so far, the next not due yet. -->
                <UiPill v-else-if="packageOwedCents(p) > 0" tone="info" data-cy="bono-up-to-date">{{ t('Up to date', 'Al corriente') }}</UiPill>
                <UiPill v-else tone="success">{{ t('Paid', 'Pagado') }}</UiPill>
              </div>
              <!-- Sessions left, and what they are worth. The line under the
              bar says what the bono COST, which is a different number -- both
              used to read "11/12 left" followed by an unlabelled euro figure,
              so the two were indistinguishable without reading this file. -->
              <p v-if="bonoExpired(p)" class="shrink-0 text-[12px] text-ink-muted2" data-cy="bono-expired-line">
                {{ t(`Expired on ${bonoDate(p.expires_at!)}`, `Caducado el ${bonoDate(p.expires_at!)}`) }}
                <template v-if="p.sessions_used < p.sessions_total">
                  <span class="px-1 text-ink-faint3">&middot;</span>
                  {{ t(`${p.sessions_total - p.sessions_used} unused`, `${p.sessions_total - p.sessions_used} sin usar`) }}
                </template>
              </p>
              <p v-else class="shrink-0 text-[12px] text-ink-muted2">
                <span class="font-normal text-ink-700">{{ p.sessions_total - p.sessions_used }}</span>
                {{ t('of', 'de') }} {{ p.sessions_total }} {{ t('sessions left', 'sesiones restantes') }}
                <!-- No "worth" figure on a closed bono: the sessions left on
                it are a fact about its counter, the euros are a claim about
                what the patient can spend, and PracticeHub says they cannot
                spend these. Printing both is how the two figures above came
                to disagree. -->
                <template v-if="!p.shared && !p.is_closed">
                  <span class="px-1 text-ink-faint3">&middot;</span>
                  {{ t('worth', 'valor') }}
                  <span class="font-normal text-ink-700">{{ money(packageRemainingValueCents(p)) }}</span>
                </template>
              </p>
            </div>

            <div class="mt-2.5 h-[6px] w-full overflow-hidden rounded-full bg-line-faint">
              <div class="h-full rounded-full" :class="bonoExpired(p) ? 'bg-ink-faint3' : 'bg-brand'" :style="{ width: `${Math.min(100, Math.round((p.sessions_used / p.sessions_total) * 100))}%` }" />
            </div>

            <!-- What the bono cost and how much of it has been paid. The
            session count is not repeated here: it is already stated above the
            bar, and printing it twice with a different amount beside it each
            time is what made this card unreadable. -->
            <p v-if="!p.shared" class="mt-2 text-[11.5px] text-ink-muted2">
              <template v-if="packageOwedCents(p) > 0">
                {{ money(p.price_cents - packageOwedCents(p)) }} {{ t('paid of', 'pagado de') }} {{ money(p.price_cents) }}
              </template>
              <template v-else>{{ money(p.price_cents) }} {{ t('paid in full', 'pagado en su totalidad') }}</template>
              <template v-if="packageInstallmentLine(p)">
                <span class="px-1 text-ink-faint3">&middot;</span>
                <span data-cy="bono-installments">{{ packageInstallmentLine(p) }}</span>
              </template>
              <template v-if="bonoExpiryNote(p)">
                <span class="px-1 text-ink-faint3">&middot;</span>
                <span data-cy="bono-expiry-note" :class="bonoExpiryNote(p)!.soon ? 'font-normal text-warning-text' : ''">{{ bonoExpiryNote(p)!.text }}</span>
              </template>
            </p>
            <p v-else class="mt-2 text-[11.5px] text-ink-muted2">
              {{ p.sessions_used }} {{ t('of', 'de') }} {{ p.sessions_total }} {{ t('used', 'usadas') }}
              <template v-if="bonoExpiryNote(p)">
                <span class="px-1 text-ink-faint3">&middot;</span>
                <span data-cy="bono-expiry-note" :class="bonoExpiryNote(p)!.soon ? 'font-normal text-warning-text' : ''">{{ bonoExpiryNote(p)!.text }}</span>
              </template>
            </p>

            <!-- One button row with a real hierarchy: the everyday action
            filled, the money action outlined, the rest quiet, destructive
            pushed to the far end. The old row was five bare text links in
            four different colors, which read as decoration rather than
            controls. -->
            <div class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line-divider pt-3">
              <!-- One button, and the dialog behind it asks which visit. It
              used to be two -- "Log session" for today and "Another date" for
              catching up -- and the second could not see the calendar, so it
              invented a visit beside the real one. -->
              <UiBtn
                v-if="canManagePackages"
                size="sm"
                variant="primary"
                data-cy="log-session-open"
                :disabled="!bonoUsable(p) || loggingSessionFor !== null"
                @click="openLogSession(p)"
              >
                {{ loggingSessionFor === p.id ? t('Logging…', 'Registrando…') : t('Log session', 'Registrar sesión') }}…
              </UiBtn>
              <!-- Everything below manages the PURCHASE itself (its invoice,
              who it's shared with, deleting it) -- only the owner's own card
              shows these. A beneficiary viewing a bono shared to them can
              draw a session from it, same as the owner, but shouldn't see
              actions that imply they bought or control it. -->
              <!-- Gated like the rest of the tab: anyone in the clinic can
              read a bono now (staff_see_bono_progress), so a card is no longer
              proof that whoever sees it may take money for it. -->
              <template v-if="!p.shared">
                <UiBtn v-if="canTakePayments && packageOwedCents(p) > 0" size="sm" variant="secondary" @click="collectOnPackage(p)">
                  {{ t('Take payment', 'Cobrar') }}…
                </UiBtn>
                <UiBtn v-if="canTakePayments" size="sm" variant="secondary" @click="toggleLinkPayment(p.id)">
                  {{ t('Link payment', 'Vincular pago') }}{{ linkedPaymentsFor(p).length ? ` (${linkedPaymentsFor(p).length})` : '' }}…
                </UiBtn>
                <UiBtn v-if="canManagePackages" size="sm" variant="secondary" data-cy="bono-expiry-open" @click="expiringBono = p">{{ bonoExpiryButton(p) }}…</UiBtn>
                <UiBtn v-if="bonoRefundPlanFor(p)" size="sm" variant="secondary" data-cy="bono-refund-open" @click="openBonoRefund(p)">{{ t('Refund', 'Reembolsar') }}…</UiBtn>
                <UiBtn v-if="canManagePackages" size="sm" variant="secondary" @click="toggleShares(p.id)">
                  {{ t('Share', 'Compartir') }}{{ shares[p.id]?.length ? ` (${shares[p.id].length})` : '' }}…
                </UiBtn>
                <UiIconBtn v-if="canManagePackages" icon="trash" tone="danger" class="ml-auto" data-cy="bono-delete" :label="t('Delete', 'Eliminar')" @click="deletePackagePurchase(p)" />
              </template>
            </div>

            <!-- A visit that happened and that nothing paid for is the thing
            that goes unnoticed: one patient's 15 Sep visit sat with no
            session and no receipt for nine days. Said here, on the card the
            fix starts from, rather than left for someone to go looking. -->
            <p
              v-if="unpaidVisits.length > 0 && bonoUsable(p)"
              data-cy="bono-unlogged-visits"
              class="mt-2.5 rounded-ctl bg-warning-bg px-2.5 py-2 text-[12px] text-warning-text"
            >
              {{
                unpaidVisits.length === 1
                  ? t(`1 visit has no session or payment: ${formatShortDate(unpaidVisits[0].starts_at)}.`, `1 visita no tiene sesión ni pago: ${formatShortDate(unpaidVisits[0].starts_at)}.`)
                  : t(`${unpaidVisits.length} visits have no session or payment.`, `${unpaidVisits.length} visitas no tienen sesión ni pago.`)
              }}
              <button v-if="canManagePackages" type="button" class="ml-1 font-normal underline" @click="openLogSession(p)">{{ t('Log it', 'Registrarla') }}</button>
            </p>

            <div v-if="openSharesPackageId === p.id" class="mt-2.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5">
              <ul v-if="shares[p.id]?.length" class="space-y-1">
                <li v-for="sp in shares[p.id]" :key="sp.id" class="flex items-center justify-between text-[11.5px] text-ink-600">
                  <span>{{ sp.first_name }} {{ sp.last_name }}</span>
                  <button type="button" :aria-label="t(`Stop sharing with ${sp.first_name}`, `Dejar de compartir con ${sp.first_name}`)" class="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-danger-text focus-visible:shadow-focus touch:h-10 touch:w-10" @click="removeShare(p.id, sp.id)"><UiCloseIcon /></button>
                </li>
              </ul>
              <div class="relative mt-1.5 max-w-sm">
                <input
                  v-model="shareSearch"
                  type="search"
                  autocomplete="off"
                  name="search"
                  data-1p-ignore
                  data-lpignore="true"
                  :placeholder="t('Search a patient to share with…', 'Buscar un paciente con quien compartir…')"
                  class="w-full rounded-ctlSm border border-line-control bg-surface px-2.5 py-1.5 text-[12px] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                />
                <ul v-if="shareResults.length" class="absolute z-10 mt-1 w-full rounded-ctlSm border border-line bg-surface shadow-popover">
                  <li
                    v-for="sp in shareResults"
                    :key="sp.id"
                    class="cursor-pointer px-2 py-1 text-[11.5px] text-ink-700 hover:bg-surface-subtle"
                    @click="addShare(p.id, sp)"
                  >
                    {{ sp.first_name }} {{ sp.last_name }}
                  </li>
                </ul>
              </div>
            </div>

            <div v-if="collectOnPackageId === p.id" class="mt-2.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5">
              <div class="flex flex-wrap items-end gap-2">
                <div>
                  <label :for="`${fieldId}-collectAmount-${p.id}`" class="block text-[11px] text-ink-muted">{{ t('Amount', 'Importe') }}</label>
                  <input :id="`${fieldId}-collectAmount-${p.id}`" v-model="collectAmount" type="number" step="0.01" min="0" class="bg-surface mt-0.5 w-28 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
                </div>
                <div>
                  <label :for="`${fieldId}-collectMethod-${p.id}`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
                  <select :id="`${fieldId}-collectMethod-${p.id}`" v-model="collectMethod" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]">
                    <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                    <option value="credit" :disabled="spendableCreditCents <= 0">
                      {{ t('Credit on account', 'Crédito en cuenta') }}
                      ({{ spendableCreditCents > 0 ? `${money(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
                    </option>
                  </select>
                </div>
                <div>
                  <label :for="`${fieldId}-collectDate-${p.id}`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
                  <input :id="`${fieldId}-collectDate-${p.id}`" v-model="collectDate" type="date" :max="todayPaymentDate()" data-cy="bono-collect-date" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
                </div>
                <UiBtn size="sm" variant="primary" :disabled="collectingPayment" @click="submitPackageCollection(p)">
                  {{ collectingPayment ? t('Recording…', 'Registrando…') : t('Record payment', 'Registrar pago') }}
                </UiBtn>
              </div>
              <p v-if="collectError" class="mt-1.5 text-[11.5px] text-danger-text">{{ collectError }}</p>
              <p class="mt-1.5 text-[11.5px] text-ink-faint">
                {{ t('Goes straight onto the bono — a factura is issued for it.', 'Va directamente al bono: se emite una factura por el importe.') }}
              </p>
            </div>

            <div v-if="openLinkPaymentId === p.id" class="mt-2.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5">
              <ul v-if="linkedPaymentsFor(p).length" class="space-y-1">
                <li v-for="pay in linkedPaymentsFor(p)" :key="pay.id" class="flex items-center justify-between text-[11.5px] text-ink-600">
                  <span>{{ money(pay.amount_cents) }} &middot; {{ methodLabel(pay.method) }} &middot; {{ formatShortDateYear(pay.paid_at) }}<template v-if="paidByOtherPatient(pay)"> &middot; {{ t('paid by', 'pagado por') }} {{ paidByOtherPatient(pay) }}</template></span>
                  <button type="button" class="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-danger-text focus-visible:shadow-focus touch:h-10 touch:w-10" :aria-label="t('Unlink this payment from the bono', 'Desvincular este pago del bono')" :title="t('Unlink', 'Desvincular')" @click="unlinkPayment(pay.id)"><UiCloseIcon /></button>
                </li>
              </ul>
              <div v-if="candidatePaymentsFor(p).length" class="mt-1.5 flex flex-wrap items-center gap-1.5">
                <select v-model="linkPaymentSelection" class="w-full max-w-sm rounded-ctlSm border border-line-control bg-surface px-2.5 py-1.5 text-[12px] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand">
                  <option value="" disabled>{{ t('Select a payment…', 'Selecciona un pago…') }}</option>
                  <option v-for="pay in candidatePaymentsFor(p)" :key="pay.id" :value="pay.id">
                    {{ money(pay.amount_cents) }} &middot; {{ methodLabel(pay.method) }} &middot; {{ formatShortDateYear(pay.paid_at) }} &middot; {{ invoiceNumberFor(pay.invoice_id) }}
                  </option>
                </select>
                <UiBtn size="sm" variant="primary" :disabled="!linkPaymentSelection || linkingPayment" @click="linkPaymentToPackage(p)">
                  {{ t('Link', 'Vincular') }}
                </UiBtn>
              </div>
              <p v-else-if="!linkedPaymentsFor(p).length" class="mt-1.5 text-[11.5px] text-ink-faint">
                {{ t('No unlinked payments to link.', 'No hay pagos sin vincular.') }}
              </p>
            </div>

            <!-- Autopay charges the CURRENT patient's own card to pay off
            this purchase -- meaningless from a beneficiary's view of a bono
            they didn't buy, so the whole block (including the "add a card"
            prompt) is owner-only, same as the button row above. -->
            <template v-if="!p.shared">
            <div v-if="scheduleForPackage(p.id)" class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="flex items-center gap-1.5 text-[11.5px] text-ink-600">
                {{ t('Autopay', 'Pago automático') }} <UiPill :tone="scheduleTone[scheduleForPackage(p.id)!.status] ?? 'neutral'">{{ scheduleStatusLabel(scheduleForPackage(p.id)!.status) }}</UiPill>
                {{ scheduleForPackage(p.id)!.installments_paid }}/{{ scheduleForPackage(p.id)!.installments_total }}
              </span>
              <UiBtn v-if="scheduleForPackage(p.id)!.status === 'active'" size="sm" variant="ghost" class="hover:text-danger-text" @click="cancelAutopay(scheduleForPackage(p.id)!.id)">
                {{ t('Cancel', 'Cancelar') }}
              </UiBtn>
            </div>
            <div v-else-if="hasCard" class="mt-2.5">
              <UiBtn v-if="autopayFormFor !== p.id" size="sm" variant="ghost" @click="openPackageAutopayForm(p)">
                {{ t('Set up autopay', 'Configurar pago automático') }}
              </UiBtn>
              <form v-else class="flex flex-wrap items-end gap-1.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5" @submit.prevent="setUpPackageAutopay(p)">
                <input v-model.number="autopayInstallments" type="number" min="1" :title="t('Installments', 'Plazos')" class="h-8 touch:h-11 w-14 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
                <input v-model.number="autopayIntervalCount" type="number" min="1" :title="t('Every', 'Cada')" class="h-8 touch:h-11 w-12 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
                <select v-model="autopayInterval" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]">
                  <option value="day">{{ t('day(s)', 'día(s)') }}</option>
                  <option value="week">{{ t('week(s)', 'semana(s)') }}</option>
                  <option value="month">{{ t('month(s)', 'mes(es)') }}</option>
                  <option value="year">{{ t('year(s)', 'año(s)') }}</option>
                </select>
                <input v-model.number="autopayAlreadyPaid" type="number" min="0" :title="t('Already paid', 'Ya pagado')" class="h-8 touch:h-11 w-14 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
                <UiBtn type="submit" size="sm" variant="primary" :disabled="settingUpAutopay">
                  {{ settingUpAutopay ? '…' : t('Start', 'Iniciar') }}
                </UiBtn>
                <UiBtn size="sm" variant="ghost" @click="autopayFormFor = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
                <p v-if="autopayError" class="w-full text-[11px] text-danger-text">{{ autopayError }}</p>
              </form>
            </div>
            <div v-else class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="text-[11.5px] text-ink-muted2">{{ t('No card on file. Add one to put the rest on autopay.', 'No hay tarjeta guardada. Añade una para pasar el resto a pago automático.') }}</span>
              <UiBtn size="sm" variant="secondary" @click="showCardModal = true">{{ t('Add card', 'Añadir tarjeta') }}</UiBtn>
            </div>
            </template>
          </div>
          <!-- Without either permission the database returns no bonos at all,
          so "none purchased" would be a claim about the patient that is
          really a fact about the role. -->
          <p v-if="purchases.length === 0" class="rounded-ctl border border-dashed border-line-control p-4 text-center text-[12.5px] text-ink-faint" data-cy="packages-empty">
            {{ canManagePackages ? t('No bonos bought yet.', 'Aún no ha comprado ningún bono.') : t('Your role does not include selling or editing bonos.', 'Tu rol no incluye vender ni editar bonos.') }}
          </p>
        </div>
        </template>
      </div>

      <!-- Memberships -->
      <div class="rounded-card border border-line bg-surface p-4 shadow-card">
        <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Memberships', 'Membresías') }}</p>
        <div v-if="membershipsLoading" class="mt-3 space-y-3">
          <div v-for="i in 2" :key="i" class="rounded-ctl border border-line-divider p-3">
            <div class="flex items-center justify-between gap-2">
              <UiSkeleton class="h-3.5 w-32 rounded" />
              <UiSkeleton class="h-4 w-14 rounded-pill" />
            </div>
            <UiSkeleton class="mt-2 h-3 w-44 rounded" />
          </div>
        </div>
        <template v-else>
        <div v-if="patientMemberships.length === 0" class="mt-3 rounded-ctl border border-dashed border-line-control p-4 text-center text-[12.5px] text-ink-faint">
          {{ t('No active memberships for this patient.', 'Este paciente no tiene membresías activas.') }}
        </div>
        <div v-else class="mt-3 space-y-3">
          <div v-for="m in patientMemberships" :key="m.id" class="rounded-ctl border border-line-divider p-3.5">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div class="flex min-w-0 items-center gap-2">
                <p class="truncate text-[13.5px] font-normal text-ink-800">{{ m.membership_name }}</p>
                <UiPill :tone="statusTone[m.status] ?? 'neutral'">{{ m.status }}</UiPill>
              </div>
              <p class="shrink-0 text-[11.5px] text-ink-muted2">
                <span class="font-normal text-ink-700">{{ money(m.price_cents) }}</span>/{{ t('period', 'periodo') }}
                <span class="px-1 text-ink-faint3">&middot;</span>
                {{ t('started', 'iniciada el') }} {{ formatShortDateYear(m.started_at) }}
              </p>
            </div>
            <div v-if="canManagePackages" class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line-divider pt-3">
              <UiBtn size="sm" variant="secondary" @click="logPayment(m, 'paid')">{{ t('Log payment', 'Registrar pago') }}</UiBtn>
              <UiBtn size="sm" variant="secondary" class="hover:border-danger-border hover:text-danger-text" @click="logPayment(m, 'failed')">{{ t('Log failed payment', 'Registrar pago fallido') }}</UiBtn>
              <select
                :value="m.status"
                class="ml-auto h-8 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[12.5px] text-ink-500 hover:border-line-controlHover focus:border-brand focus:outline-none"
                @change="setMembershipStatus(m, ($event.target as HTMLSelectElement).value)"
              >
                <option value="active">{{ t('active', 'activa') }}</option>
                <option value="paused">{{ t('paused', 'pausada') }}</option>
                <option value="cancelled">{{ t('cancelled', 'cancelada') }}</option>
              </select>
            </div>

            <div v-if="paymentsFor(m.id).length > 0" class="mt-2 flex flex-wrap gap-1.5">
              <UiPill v-for="pay in paymentsFor(m.id)" :key="pay.id" :tone="pay.status === 'paid' ? 'success' : 'danger'">
                <!-- The month in the staff member's language, and the status in
                     words: this printed the raw column, "paid" / "failed". -->
                {{ new Date(pay.period_start).toLocaleDateString(uiLocaleTag(lang), { month: 'short', year: 'numeric' }) }}: {{ pay.status === 'paid' ? t('paid', 'pagado') : t('failed', 'fallido') }}
              </UiPill>
            </div>

            <div v-if="scheduleForMembership(m.id)" class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-600">
                {{ scheduleProviders[scheduleForMembership(m.id)!.id] === 'gocardless' ? t('Direct debit', 'Domiciliación') : t('Autopay', 'Pago automático') }} <UiPill :tone="scheduleTone[scheduleForMembership(m.id)!.status] ?? 'neutral'">{{ scheduleStatusLabel(scheduleForMembership(m.id)!.status) }}</UiPill>
                {{ t('every', 'cada') }} {{ intervalLabel(scheduleForMembership(m.id)!.interval, scheduleForMembership(m.id)!.interval_count) }} &middot;
                {{ chargesForSchedule(scheduleForMembership(m.id)!.id) }} {{ t('charge(s)', 'cobro(s)') }}
                <template v-if="directDebitNextCharge[scheduleForMembership(m.id)!.id]">
                  &middot; <span data-cy="membership-next-charge">{{ t('next charge', 'próximo cobro') }} {{ new Date(`${directDebitNextCharge[scheduleForMembership(m.id)!.id]}T12:00:00`).toLocaleDateString(uiLocaleTag(lang), { day: 'numeric', month: 'short', year: 'numeric' }) }}</span>
                </template>
              </span>
              <UiBtn v-if="scheduleForMembership(m.id)!.status === 'active'" size="sm" variant="ghost" class="hover:text-danger-text" @click="cancelAutopay(scheduleForMembership(m.id)!.id)">
                {{ t('Cancel', 'Cancelar') }}
              </UiBtn>
            </div>
            <div v-else-if="hasCard || usableMandate" class="mt-2.5">
              <UiBtn v-if="autopayFormFor !== m.id" size="sm" variant="ghost" data-cy="membership-autopay-open" @click="openMembershipAutopayForm(m)">
                {{ t('Set up autopay', 'Configurar pago automático') }}
              </UiBtn>
              <form v-else class="flex flex-wrap items-end gap-1.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5" data-cy="membership-autopay-form" @submit.prevent="setUpMembershipAutopay(m)">
                <select v-if="hasCard && usableMandate" v-model="autopayMethod" :title="t('Collect by', 'Cobrar con')" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" data-cy="membership-autopay-method">
                  <option value="card">{{ t('Card', 'Tarjeta') }}</option>
                  <option value="direct_debit">{{ t('Direct debit', 'Domiciliación') }}</option>
                </select>
                <template v-if="autopayMethod === 'card'">
                  <input v-model.number="autopayIntervalCount" type="number" min="1" :title="t('Every', 'Cada')" class="h-8 touch:h-11 w-12 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
                  <select v-model="autopayInterval" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]">
                    <option value="day">{{ t('day(s)', 'día(s)') }}</option>
                    <option value="week">{{ t('week(s)', 'semana(s)') }}</option>
                    <option value="month">{{ t('month(s)', 'mes(es)') }}</option>
                    <option value="year">{{ t('year(s)', 'año(s)') }}</option>
                  </select>
                </template>
                <label class="flex flex-col gap-0.5 text-[11px] text-ink-muted2">
                  {{ t('First charge on or after', 'Primer cobro a partir del') }}
                  <input v-model="autopayStartDate" type="date" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" data-cy="membership-autopay-start" />
                </label>
                <span v-if="autopayPaidUntil && autopayStartDate === autopayPaidUntil" class="w-full text-[11.5px] text-ink-700" data-cy="membership-autopay-paid-until">
                  {{ t('Already paid up to that date, so autopay starts there and nothing is charged twice.', 'Ya está pagado hasta esa fecha: el pago automático empieza ahí y no se cobra dos veces.') }}
                </span>
                <span v-if="autopayMethod === 'card'" class="w-full text-[11.5px] text-ink-muted2">
                  {{ t('Leave the date empty to charge the card now.', 'Deja la fecha vacía para cobrar la tarjeta ahora.') }}
                </span>
                <template v-else>
                  <span class="w-full text-[11.5px] text-ink-muted2">
                    {{ t(`From ${mandateLabel}, every period the membership’s plan sets. Leave the date empty to start as soon as GoCardless allows. Coming from PracticeHub? Start it after PracticeHub’s last charge.`, `De ${mandateLabel}, cada periodo que marca el plan de la membresía. Deja la fecha vacía para empezar en cuanto GoCardless lo permita. ¿Viene de PracticeHub? Empieza después de su último cobro allí.`) }}
                  </span>
                  <label v-if="needsNoOtherConfirm" class="flex w-full items-start gap-1.5 text-[11.5px] text-ink-700" data-cy="membership-autopay-confirm-other">
                    <input v-model="confirmNoOther" type="checkbox" class="mt-0.5" />
                    {{ t('I have checked that nothing else (for example PracticeHub) is still collecting on this mandate.', 'He comprobado que nada más (por ejemplo, PracticeHub) sigue cobrando con esta domiciliación.') }}
                  </label>
                </template>
                <UiBtn type="submit" size="sm" variant="primary" :disabled="settingUpAutopay">
                  {{ settingUpAutopay ? '…' : t('Start', 'Iniciar') }}
                </UiBtn>
                <UiBtn size="sm" variant="ghost" @click="autopayFormFor = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
                <p v-if="autopayError" class="w-full text-[11px] text-danger-text">{{ autopayError }}</p>
              </form>
            </div>
            <div v-else class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="text-[11.5px] text-ink-muted2">
                {{ gocardlessConnected
                  ? t('No card or direct debit. Add a card, or send a direct debit link from How they pay, to put this membership on autopay.', 'Sin tarjeta ni domiciliación. Añade una tarjeta, o envía un enlace de domiciliación desde Cómo paga, para pasar esta membresía a pago automático.')
                  : t('No card on file. Add one to put this membership on autopay.', 'No hay tarjeta guardada. Añade una para pasar esta membresía a pago automático.') }}
              </span>
              <UiBtn size="sm" variant="secondary" @click="showCardModal = true">{{ t('Add card', 'Añadir tarjeta') }}</UiBtn>
            </div>
          </div>
        </div>
        <form v-if="canManagePackages" class="mt-3 flex flex-wrap items-end gap-2 border-t border-line-divider pt-3" data-cy="activate-membership-form" @submit.prevent="activateMembership">
          <select v-model="activateMembershipId" class="bg-surface w-full flex-1 rounded-ctl border border-line-control px-2.5 py-1.5 text-[12.5px] sm:max-w-xs">
            <option value="" disabled>{{ t('Activate a membership…', 'Activar una membresía…') }}</option>
            <option v-for="t in membershipTemplates" :key="t.id" :value="t.id">{{ t.name }} ({{ money(t.price_cents) }})</option>
          </select>
          <div v-if="activateMembershipId">
            <label :for="`${fieldId}-activateAmountPaid`" class="block text-[11px] text-ink-muted">{{ t('Paid now (€)', 'Pagado ahora (€)') }}</label>
            <input :id="`${fieldId}-activateAmountPaid`" v-model="activateAmountPaid" type="number" min="0" step="0.01" class="mt-0.5 w-24 rounded-ctlSm border border-line-control px-2 py-1 text-[12.5px]" />
          </div>
          <div v-if="activateMembershipId && Number(activateAmountPaid) > 0">
            <label :for="`${fieldId}-activateMethod`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
            <select :id="`${fieldId}-activateMethod`" v-model="activateMethod" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[12.5px]">
              <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
              <option value="credit" :disabled="spendableCreditCents <= 0">
                {{ t('Credit on account', 'Crédito en cuenta') }}
                ({{ spendableCreditCents > 0 ? `${formatEur(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
              </option>
            </select>
          </div>
          <UiBtn size="sm" variant="secondary" :disabled="!activateMembershipId || activatingMembership" @click="activateMembership">{{ activatingMembership ? t('Activating…', 'Activando…') : t('Activate', 'Activar') }}</UiBtn>
        </form>
        </template>
      </div>
    </div>

    <!-- One sub-nav, so the ledger gets the full width instead of sharing
    it with two cards nobody was reading at the same time. -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-chip-border">
      <nav class="flex gap-1 overflow-x-auto" :aria-label="t('Money sections', 'Secciones de dinero')">
        <button
          v-for="tab in [
            { key: 'ledger', label: t('Account ledger', 'Libro de cuenta') },
            { key: 'documents', label: t('Facturas & receipts', 'Facturas y recibos') },
          ]"
          :key="tab.key"
          type="button"
          class="h-9 shrink-0 px-3 text-[13px] outline-none focus-visible:shadow-focus"
          :class="
            subTab === tab.key
              ? 'font-semibold text-ink-700 shadow-[inset_0_-2px_0_rgb(var(--color-brand))]'
              : 'text-ink-muted hover:text-ink-600'
          "
          :aria-current="subTab === tab.key ? 'true' : undefined"
          @click="subTab = tab.key as typeof subTab"
        >
          {{ tab.label }}
        </button>
      </nav>
      <NuxtLink
        :to="`/billing?patient=${patientId}`"
        class="inline-flex shrink-0 items-center gap-0.5 pb-1 text-[12.5px] font-normal text-brand-text outline-none hover:underline focus-visible:shadow-focus"
      >
        {{ t('All paperwork in Billing', 'Toda la documentación en Facturación') }}
        <UiChevron dir="right" class="!h-3 !w-3" />
      </NuxtLink>
    </div>

    <!-- The rule behind a missing button. A factura carries no delete and no
    edit anywhere in this app, and an absence explains nothing on its own --
    so it is said once, next to the documents it governs. Enforced in the
    database too; this line is the explanation, not the guarantee. -->
    <p v-show="subTab === 'documents'" class="text-[11.5px] leading-[1.6] text-ink-faint">
      {{
        t(
          'Facturas are chain-signed fiscal records under VeriFactu and can never be edited or deleted — a mistake is corrected by issuing a factura rectificativa. Receipts are not fiscal documents and can still be removed.',
          'Las facturas son registros fiscales firmados en cadena conforme a VeriFactu y no se pueden editar ni eliminar: un error se corrige emitiendo una factura rectificativa. Los recibos no son documentos fiscales y sí se pueden eliminar.',
        )
      }}
    </p>

    <template v-if="subTab === 'ledger'">
    <!-- Account Ledger -->
    <div v-if="ledgerLoading" class="rounded-card border border-line bg-surface shadow-card">
      <div class="flex items-center justify-between border-b border-line-divider px-4 py-3">
        <UiSkeleton class="h-4 w-32 rounded" />
        <UiSkeleton class="h-4 w-4 rounded" />
      </div>
      <div class="space-y-3 p-4">
        <div v-for="i in 4" :key="i" class="flex items-center justify-between gap-4">
          <UiSkeleton class="h-3.5 w-16 rounded" />
          <UiSkeleton class="h-3.5 flex-1 rounded" />
          <UiSkeleton class="h-3.5 w-20 rounded" />
        </div>
      </div>
    </div>
    <!-- A failed load is shown as a failure, never as an empty ledger: see
         fetchLedger(). Retry rather than a reload, because the rest of the tab
         is fine and loadAll() is what has to run again. -->
    <div v-else-if="ledgerError" class="rounded-card border border-line bg-surface shadow-card">
      <div class="flex items-center justify-between border-b border-line-divider px-4 py-3">
        <h3 class="text-[13px] font-semibold text-ink-700">{{ t('Account ledger', 'Libro de cuenta') }}</h3>
      </div>
      <div class="p-8 text-center">
        <p class="text-[13px] text-danger-text">{{ t("This patient's account didn't load. Nothing has been lost.", 'La cuenta de este paciente no se ha cargado. No se ha perdido nada.') }}</p>
        <p class="mt-1 tabular-nums text-[11.5px] text-ink-faint">{{ ledgerError }}</p>
        <UiBtn variant="secondary" size="sm" class="mt-3" @click="loadAll({ silent: false })">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </div>
    </div>
    <PatientsAccountLedger
      v-else
      :patient-id="patientId"
      :invoices="invoices"
      :line-item-descriptions="lineItemDescriptions"
      :line-item-bono-ids="lineItemBonoIds"
      :payments="ledgerPayments"
      :bonos="purchases"
      :gocardless-payment-ids="gocardlessPaymentIds"
      :gocardless-payment-refs="gocardlessPaymentRefs"
      :credits="ledgerCredits"
      :package-sessions="ledgerPackageSessions"
      :shared-bono-draws="ledgerSharedBonoDraws"
      :spendable-credit-cents="spendableCreditCents"
      :outstanding-cents="outstandingCents"
      :sending-invoice-id="sendingInvoiceId"
      :send-result-invoice-id="sendResultInvoiceId"
      :send-result-message="sendResultMessage"
      :can-delete-invoices="can('financials_edit_all')"
      :can-delete-payments="can('financials_edit_all') && can('payments_allocate')"
      :can-change-payment-method="can('financials_edit_all') && can('payments_allocate')"
      :can-write-off="can('financials_edit_all')"
      :can-refund="can('financials_edit_all')"
      :bono-refund-payment-ids="bonoRefundPaymentIds"
      :can-take-payments="canTakePayments"
      :open-refund-for-invoice-id="props.refundInvoiceId ?? null"
      :contact-blocked="props.contactBlocked ?? false"
      @add-credit="activePanel = 'credit'"
      @take-payment="(target?: { invoiceId: string; amountCents: number }) => (target ? openTakePayment(target) : activePanel === 'payment' ? (activePanel = null) : openTakePayment())"
      @send-invoice="sendInvoiceEmail"
      @delete-invoice="(id: string) => { const inv = invoices.find((i) => i.id === id); if (inv) deleteInvoice(inv) }"
      @write-off-invoice="writeOffInvoice"
      @delete-payment="(p: { paymentId: string; invoiceId: string | null; amountCents: number }) => deletePayment(p.paymentId, p.invoiceId, p.amountCents)"
      @change-payment-method="(p: { paymentId: string; method: string }) => changePaymentMethod(p.paymentId, p.method)"
      @correct-payment-amount="(p: { paymentId: string; amountCents: number; reason: string }) => correctPaymentAmount(p.paymentId, p.amountCents, p.reason)"
      @change-payment-date="(p: { paymentId: string; paidOn: string }) => changePaymentDate(p.paymentId, p.paidOn)"
      @refund-invoice="(payload: { invoiceId: string | null; paymentId: string | null; amountCents: number; reason: string; method: string; restock: { productId: string; units: number }[] }) => createRefund(payload.invoiceId, payload.paymentId, payload.amountCents, payload.reason, payload.method, payload.restock)"
      @refund-bono="openBonoRefundForPayment"
      @credits-changed="onLedgerCreditsChanged"
    />
    </template>

    <!-- Stacked rather than side by side: each card carries a progress bar, a
    money breakdown and a row of actions, none of which fit legibly in half
    the width (and the old grid-cols-2 had no mobile fallback either). -->
    <div class="space-y-4">
      <!-- Facturas: what the patient has been given, as opposed to what they
      have been charged. Behind the sub-nav with the ledger, because both are
      history you go looking for rather than something you glance at. -->
      <div v-show="subTab === 'documents'" class="rounded-card border border-line bg-surface p-4 shadow-card">
        <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Facturas', 'Facturas') }}</p>
        <p class="mt-0.5 text-[12px] text-ink-muted2">
          {{ t('One for each payment received. The balance comes from the charges in the account ledger, not from these.', 'Una por cada pago recibido. El saldo sale de los cargos del libro de cuenta, no de estas.') }}
        </p>

        <p v-if="facturasMissingNif.length > 0" class="mt-2 rounded-ctl border border-amber-border bg-amber-bg px-2.5 py-1.5 text-[12px] text-amber-text">
          {{
            missingNifIsTutors
              ? t(
                  `${facturasMissingNif.length} of these are in the tutor's name and need their NIF (a valid Spanish DNI/NIE/NIF). Add or correct it on the tutor's record and they will pick it up.`,
                  `${facturasMissingNif.length} de estas van a nombre del tutor y necesitan su NIF (un DNI/NIE/NIF español válido). Añádelo o corrígelo en la ficha del tutor y se actualizarán solas.`,
                )
              : t(
                  `${facturasMissingNif.length} of these need the patient's NIF (a valid Spanish DNI/NIE/NIF). Add or correct it in the patient's details and they will pick it up.`,
                  `${facturasMissingNif.length} de estas necesitan el NIF del paciente (un DNI/NIE/NIF español válido). Añádelo o corrígelo en los datos del paciente y se actualizarán solas.`,
                )
          }}
        </p>

        <p v-if="facturas.length === 0" class="mt-3 text-[12.5px] text-ink-faint">
          {{ t('None yet — the next payment will issue one.', 'Ninguna todavía: el próximo pago generará una.') }}
        </p>
        <ul v-else class="mt-3 space-y-2">
          <li v-for="f in facturas" :key="f.id" class="flex flex-wrap items-baseline justify-between gap-2 rounded-ctl border border-line-divider p-3">
            <div class="min-w-0">
              <p class="tabular-nums text-[12.5px] font-normal text-ink-900">
                {{ f.number }}
                <span v-if="f.kind === 'simplified'" class="ml-1 rounded-ctlSm bg-chip-bg px-1.5 py-0.5 font-sans text-[11px] text-chip-text">
                  {{ t('simplified', 'simplificada') }}
                </span>
                <!-- Money going back, in a series of its own. Marked here so a
                     negative amount in this list reads as a correction rather
                     than as a sale somebody typed wrong. -->
                <span v-else-if="f.kind === 'rectificativa'" class="ml-1 rounded-ctlSm bg-amber-bg px-1.5 py-0.5 font-sans text-[11px] text-amber-text">
                  {{ t('rectifying', 'rectificativa') }}
                </span>
                <!--
                  Its payment has since been deleted. The document stays on the
                  series -- it was issued, and a correlative series cannot have
                  holes punched in it -- but it now documents money that is no
                  longer recorded, which needs resolving rather than ignoring.
                -->
                <span v-if="canAnnulFactura(f)" class="ml-1 rounded-ctlSm bg-warning-bg px-1.5 py-0.5 font-sans text-[11px] text-warning-text">
                  {{ t('payment removed', 'pago eliminado') }}
                </span>
                <!-- Resolved: a rectificativa now cancels it. -->
                <span
                  v-else-if="!f.payment_id && f.kind !== 'rectificativa'"
                  class="ml-1 rounded-ctlSm bg-chip-bg px-1.5 py-0.5 font-sans text-[11px] text-chip-text"
                >
                  {{ t('annulled', 'anulada') }}
                </span>
              </p>
              <p class="truncate text-[12.5px] text-ink-muted2">{{ f.description }}</p>
              <p v-if="f.recipient_patient_id && addresseeById.get(f.recipient_patient_id)" class="truncate text-[11.5px] text-ink-muted" data-cy="factura-addressee">{{ t('In the name of', 'A nombre de') }} {{ addresseeById.get(f.recipient_patient_id)!.name }}</p>
              <p class="text-[11.5px] text-ink-faint">{{ formatShortDateYear(f.issued_at) }}</p>
            </div>
            <div class="flex items-center gap-2">
              <span class="tabular-nums text-[13px]" :class="f.annulled_at ? 'text-ink-faint line-through' : 'text-ink-900'">{{ money(f.amount_cents) }}</span>
              <a
                :href="`/api/facturas/${f.id}/pdf`"
                target="_blank"
                rel="noopener"
                class="text-[12px] font-normal text-brand-text hover:text-brand-hover"
              >
                {{ t('PDF', 'PDF') }}
              </a>
              <button
                v-if="canAnnulFactura(f) && can('financials_edit_all') && can('payments_allocate')"
                type="button"
                data-cy="factura-annul"
                class="text-[12px] font-normal text-danger-text hover:opacity-80"
                @click="annullingFactura = f"
              >
                {{ t('Annul', 'Anular') }}
              </button>
              <span v-if="facturaSendResult[f.id]" class="text-[12px] text-ink-faint">{{ facturaSendResult[f.id] }}</span>
              <button
                v-else
                type="button"
                class="text-[12px] font-normal text-brand-text hover:text-brand-hover disabled:opacity-50"
                :disabled="sendingFacturaId === f.id"
                @click="sendFactura(f.id)"
              >
                {{ sendingFacturaId === f.id ? t('Sending…', 'Enviando…') : t('Send', 'Enviar') }}
              </button>
              <span v-if="whatsapp.results.value[f.id]" class="max-w-[220px] text-[12px]" :class="whatsapp.results.value[f.id]!.ok ? 'text-ink-faint' : 'text-danger-text'" data-cy="factura-whatsapp-result">{{ whatsapp.results.value[f.id]!.message }}</span>
              <span v-else :title="whatsapp.reason.value || undefined">
                <button
                  type="button"
                  data-cy="factura-send-whatsapp"
                  class="text-[12px] font-normal text-brand-text hover:text-brand-hover disabled:opacity-50"
                  :disabled="!whatsapp.canSend.value || whatsapp.sendingId.value === f.id"
                  @click="whatsapp.send('factura', f.id)"
                >
                  {{ whatsapp.sendingId.value === f.id ? t('Sending…', 'Enviando…') : t('WhatsApp', 'WhatsApp') }}
                </button>
              </span>
            </div>
          </li>
        </ul>
      </div>
    </div>

    <UiConfirmDialog
      v-if="annullingFactura"
      tone="danger"
      :title="t(`Annul ${annullingFactura.number}?`, `¿Anular ${annullingFactura.number}?`)"
      :confirm-label="annulMode === 'anulacion' ? t('Annul factura', 'Anular factura') : t('Issue rectifying factura', 'Emitir rectificativa')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="annulBusy"
      @confirm="confirmAnnulFactura"
      @cancel="annullingFactura = null; annulReason = ''; annulMode = 'anulacion'"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{
          t(
            'Use this only when the payment was recorded in error and no money was taken. If money went back to the patient, record a refund instead.',
            'Úsalo solo si el cobro se registró por error y no se cobró nada. Si se devolvió dinero al paciente, registra un reembolso.',
          )
        }}
      </p>
      <fieldset class="mt-3 space-y-2" data-cy="factura-annul-mode">
        <legend class="sr-only">{{ t('How to annul it', 'Cómo anularla') }}</legend>
        <label
          class="flex cursor-pointer gap-2.5 rounded-ctl border px-3 py-2.5"
          :class="annulMode === 'anulacion' ? 'border-brand bg-brand-tint' : 'border-line-control'"
        >
          <input v-model="annulMode" type="radio" value="anulacion" class="mt-0.5" data-cy="factura-annul-mode-anulacion" />
          <span class="text-[13px] leading-snug text-ink-700">
            <span class="block font-normal text-ink-900">{{ t('Annul it (recommended)', 'Anularla (recomendado)') }}</span>
            {{
              t(
                'The factura should never have been issued. An annulment record goes to the AEAT and the number stays on the series, marked annulled.',
                'La factura no debió emitirse. Se envía a la AEAT un registro de anulación y el número queda en la serie, marcado como anulado.',
              )
            }}
          </span>
        </label>
        <label
          class="flex cursor-pointer gap-2.5 rounded-ctl border px-3 py-2.5"
          :class="annulMode === 'rectificativa' ? 'border-brand bg-brand-tint' : 'border-line-control'"
        >
          <input v-model="annulMode" type="radio" value="rectificativa" class="mt-0.5" data-cy="factura-annul-mode-rectificativa" />
          <span class="text-[13px] leading-snug text-ink-700">
            <span class="block font-normal text-ink-900">{{ t('Issue a rectifying factura', 'Emitir una rectificativa') }}</span>
            {{
              t(
                `A rectifying factura for ${money(facturaOutstandingCents(annullingFactura))} that cancels it, as its own document in the R series.`,
                `Una factura rectificativa por ${money(facturaOutstandingCents(annullingFactura))} que la anula, como documento propio en la serie R.`,
              )
            }}
          </span>
        </label>
      </fieldset>
      <label class="mt-3 block text-[12.5px] font-normal text-ink-700">
        {{ annulMode === 'anulacion' ? t('Reason (kept with the factura)', 'Motivo (se guarda con la factura)') : t('Reason (on the rectifying factura)', 'Motivo (aparece en la rectificativa)') }}
        <input
          v-model="annulReason"
          type="text"
          data-cy="factura-annul-reason"
          class="mt-1 w-full rounded-ctl border border-line-control px-2.5 py-1.5 text-[13px] focus:border-brand focus:outline-none"
          :placeholder="t('payment recorded in error, no money was taken', 'cobro registrado por error, no se cobró nada')"
        />
      </label>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="pendingAsk"
      :tone="pendingAsk.tone"
      :title="pendingAsk.title"
      :confirm-label="pendingAsk.confirmLabel"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="askBusy"
      @confirm="answerAsk"
      @cancel="askBusy || (pendingAsk = null)"
    >
      <p v-for="(line, i) in pendingAsk.body" :key="i" class="text-[14px] leading-snug text-ink-700">{{ line }}</p>
    </UiConfirmDialog>

    <PatientsVoidBonoDialog
      v-if="voidingBono"
      :bono="voidingBono"
      :patient-id="patientId"
      :candidates="purchases"
      :can-change-payments="can('payments_allocate')"
      :can-delete-payments="can('financials_edit_all') && can('payments_allocate')"
      @done="onBonoVoided"
      @cancel="voidingBono = null"
    />

    <PatientsBonoExpiryDialog v-if="expiringBono" :bono="expiringBono" @done="onBonoExpiryChanged" @cancel="expiringBono = null" />

    <PatientsBonoRefundDialog v-if="refundingBono" :bono="refundingBono.bono" :plan="refundingBono.plan" @submit="onBonoRefund" @cancel="refundingBono = null" />

    <PatientsStripeCardModal
      v-if="showCardModal"
      :patient-id="patientId"
      @close="showCardModal = false"
      @saved="showCardModal = false; loadAll()"
    />

    <PatientsLogSessionDialog
      v-if="logDialogFor"
      :bono-name="logDialogFor.package_name"
      :sessions-used="logDialogFor.sessions_used"
      :sessions-total="logDialogFor.sessions_total"
      :per-session-cents="bonoVisitChargeCents(logDialogFor)"
      :charged-at-purchase="!!logDialogFor.charged_at_purchase"
      :visits="unloggedVisits"
      :covered-visits="coveredVisits"
      :booked-today="bookedToday"
      :loading="loadingUnlogged"
      :busy="loggingSessionFor !== null"
      @confirm="onLogSessionConfirm"
      @cancel="logDialogFor = null"
    />
  </div>
</template>
