<script setup lang="ts">
import type { UiMenuItemDef } from '../../components/ui/Menu.vue'
import type { FacturaAnnulQuestion, FacturaPerson, FacturaRow } from '../../types/patientFacturas'
import { bonoCardExpiryNote, bonoIsExpired, bonoLocalToday } from '../../utils/bonoExpiry'
import { sortBonos } from '../../utils/bonoOrder'
import { bonoOwedCents } from '../../utils/bonoOwed'
import { correctionErrorText, paidWithPhrase } from '../../utils/corrections'
import { issuesFacturas } from '../../utils/facturaRegion'
import { formatMoney } from '../../utils/money'
import { fullNameOf } from '../../utils/people'
import { amountCorrectedText, bonoMoneyOf, bonoPaidLine, facturaAnnulQuestionOf, giftBonoPayment, paymentAmountCorrectable } from '../../utils/moneyCorrections'
import { onAccountShareCents } from '../../utils/paymentRefund'
import { facturaBehindRefund, writeRefund } from '../../utils/recordRefund'
import type { PatientLedger } from '../../composables/usePatientFinancialSummary'

// Pagos, under the summary: the patient's bonos, payments and facturas one by
// one, each with what puts it right behind its ⋯ -- gift or swap a bono,
// correct an amount, annul or correct a factura (canvas «Corregir cobros y
// facturas»). The questions, their wording and what they write are the web's
// own dialogs and utils/moneyCorrections; only the lists are the app's.
const props = defineProps<{
  patientId: string
  /** Goes up when money was taken on this screen, to read it all again. */
  version: number
}>()

const t = useT()
const supabase = useSupabaseClient()
const { context, can } = usePractitionerContext()
const { showToast } = useToast()
const { formatShortDate, formatShortDateYear } = useDates()
const { labelFor: methodName, ensureLoaded: ensureMethods } = usePaymentMethods()
const { packageTemplates, ensureLoaded: ensureTemplates } = useBillingTemplates()
const { issueRectificativa } = useFacturas()
const region = useMoneyRegion()
const summary = usePatientFinancialSummary(() => props.patientId, { manual: true })

// The web's rules (BillingTab): the database checks them again.
const canManageBonos = computed(() => can('packages_edit') || can('billing_config'))
const canCorrectMoney = computed(() => can('financials_edit_all') && can('payments_allocate'))

const loading = ref(true)
const loadError = ref('')
const ledger = shallowRef<PatientLedger | null>(null)
const facturas = ref<FacturaRow[]>([])
const facturaPatient = ref<FacturaPerson | null>(null)
const addressees = ref(new Map<string, FacturaPerson>())
const gocardlessPaymentIds = ref<string[]>([])

async function load() {
  const [read, docs, collected] = await Promise.all([
    summary.refreshWithDetail(),
    supabase.rpc('patient_facturas' as never, { p_patient_id: props.patientId } as never),
    supabase.from('payments').select('id').eq('patient_id', props.patientId).not('gocardless_payment_id', 'is', null),
    ensureMethods(),
    ensureTemplates(),
  ])
  // Half of it would offer the wrong thing: a payment that looks unrefunded,
  // a factura with no payment behind it.
  if (!read.ledger || docs.error || collected.error) {
    loadError.value = t('Could not load the payments.', 'No se han podido cargar los pagos.')
    loading.value = false
    return
  }
  const found = (docs.data ?? {}) as unknown as { patient: FacturaPerson | null; facturas: FacturaRow[] | null; addressees: (FacturaPerson & { id: string })[] | null }
  loadError.value = ''
  ledger.value = read.ledger
  facturaPatient.value = found.patient
  facturas.value = issuesFacturas(region.value) ? (found.facturas ?? []) : []
  addressees.value = new Map((found.addressees ?? []).map((p) => [p.id, p]))
  gocardlessPaymentIds.value = (collected.data ?? []).map((p) => p.id)
  loading.value = false
}
onMounted(load)
watch(() => props.version, load)

const moneyLedger = computed(() => ({
  invoices: ledger.value?.invoices ?? [],
  payments: ledger.value?.payments ?? [],
  creditPaymentIds: new Set((ledger.value?.account_credits ?? []).map((c) => c.payment_id).filter((id): id is string => !!id)),
  gocardlessPaymentIds: gocardlessPaymentIds.value,
  facturas: facturas.value,
}))
const words = { t, methodName, formatShortDate, formatShortDateYear }

// -- Bonos -------------------------------------------------------------------
// Their own, and the ones a relative shares with them: those are the owner's
// to correct, on the owner's record.
type Bono = PatientLedger['package_purchases'][number] & { ownerName?: string }
const bonos = computed<Bono[]>(() =>
  sortBonos([
    ...(ledger.value?.package_purchases ?? []),
    ...(ledger.value?.package_shares ?? []).flatMap(({ package_purchases: b }) => (b ? [{ ...b, payments: [], ownerName: fullNameOf(b.patients) }] : [])),
  ]),
)
const today = bonoLocalToday()
const bonoDay = (day: string) => formatShortDateYear(`${day}T12:00:00`)
const invoiceOf = (id: string | null) => moneyLedger.value.invoices.find((i) => i.id === id) ?? null
function owedOn(b: Bono): number {
  const payments = new Map([...moneyLedger.value.payments, ...b.payments].map((p) => [p.id, p]))
  return bonoOwedCents({
    purchaseId: b.id,
    invoiceId: b.invoice_id,
    priceCents: b.price_cents,
    owedCents: b.owed_cents,
    bonoExternalReference: b.external_reference ?? null,
    invoice: invoiceOf(b.invoice_id),
    payments: [...payments.values()],
  })
}
const bonoRows = computed(() =>
  bonos.value.map((bono) => {
    const shared = bono.ownerName !== undefined
    const paid = bonoMoneyOf(bono.payments, moneyLedger.value)
    const owed = owedOn(bono)
    const expired = bonoIsExpired(bono, today)
    const over = bono.is_closed || expired
    const expiry = expired ? t(`Expired on ${bonoDay(bono.expires_at!)}`, `Caducado el ${bonoDay(bono.expires_at!)}`) : over ? '' : bonoCardExpiryNote(bono, today, t, bonoDay)?.text
    return {
      bono,
      paid,
      line: `${t(`${bono.sessions_used} of ${bono.sessions_total} sessions used`, `${bono.sessions_used} de ${bono.sessions_total} sesiones usadas`)} · ${formatMoney(bono.price_cents)}`,
      expiry,
      status: shared ? t(`Shared by ${bono.ownerName}`, `Compartido por ${bono.ownerName}`) : owed > 0 && !over ? t(`${formatMoney(owed)} is still to be paid`, `Quedan ${formatMoney(owed)} por cobrar`) : bonoPaidLine(bono, paid, words),
      correctable: canManageBonos.value && !shared && !bono.gifted_at && !bono.is_closed,
    }
  }),
)
type BonoRow = (typeof bonoRows.value)[number]
const gifting = ref<BonoRow | null>(null)
const swapping = ref<BonoRow | null>(null)
const giftPayment = computed(() => (gifting.value ? giftBonoPayment(gifting.value.paid, moneyLedger.value, words) : null))
const bonoMenu = (row: BonoRow): UiMenuItemDef[] => [
  { label: t('Gift bono', 'Regalar bono'), action: () => { gifting.value = row }, cy: 'bono-gift' },
  { label: t('Swap for another bono', 'Cambiar por otro bono'), action: () => { swapping.value = row }, cy: 'bono-swap' },
]
async function onBonoDone(message: string) {
  gifting.value = null
  swapping.value = null
  showToast(message)
  await load()
}

// -- Payments ----------------------------------------------------------------
type Payment = PatientLedger['payments'][number]
const paymentRows = computed(() =>
  [...moneyLedger.value.payments]
    .sort((a, b) => b.paid_at.localeCompare(a.paid_at))
    .map((payment) => {
      const refund = payment.amount_cents < 0
      const bono = bonoOf(payment.package_purchase_id)
      const what = refund ? t('Refund', 'Devolución') : (bono?.name ?? invoiceOf(payment.invoice_id)?.invoice_number ?? t('Payment on account', 'Pago a cuenta'))
      return {
        payment,
        what,
        line: `${formatShortDateYear(payment.paid_at)}, ${paidWithPhrase(payment.method, methodName(payment.method), t)}`,
        correctable: canCorrectMoney.value && !gocardlessPaymentIds.value.includes(payment.id) && paymentAmountCorrectable(payment, moneyLedger.value),
      }
    }),
)
/** The bono a payment went to: theirs, or a relative's shared with them. */
function bonoOf(id: string | null): { name: string; priceCents: number; owedCents: number; own: boolean } | null {
  const bono = bonos.value.find((b) => b.id === id)
  return bono ? { name: bono.package_name, priceCents: bono.price_cents, owedCents: owedOn(bono), own: bono.ownerName === undefined } : null
}
const correcting = ref<{ payment: Payment; hasFactura: boolean; bono: { name: string; priceCents: number; owedCents: number; priceEditable: boolean } | null } | null>(null)
const correctingBusy = ref(false)
function openCorrectAmount(payment: Payment) {
  const bono = bonoOf(payment.package_purchase_id)
  correcting.value = {
    payment,
    hasFactura: facturas.value.some((f) => f.payment_id === payment.id && f.kind !== 'rectificativa' && !f.annulled_at),
    bono: bono ? { ...bono, priceEditable: canManageBonos.value && bono.own } : null,
  }
}
async function correctAmount({ amountCents, bono }: { amountCents: number; bono: 'price' | 'owed' | null }) {
  const payment = correcting.value?.payment
  if (!payment || correctingBusy.value) return
  correctingBusy.value = true
  const { data, error } = await supabase.rpc('correct_payment_amount', { p_payment_id: payment.id, p_amount_cents: amountCents, p_bono: bono ?? undefined })
  correctingBusy.value = false
  correcting.value = null
  if (error) {
    showToast(`${t('The amount was not corrected', 'No se ha corregido el importe')}: ${correctionErrorText(error, t)}`, 'error', 10000)
    return
  }
  await load()
  const receipt = invoiceOf(payment.invoice_id)
  const reopened = receipt?.status === 'unpaid' ? receipt.invoice_number : null
  showToast(amountCorrectedText(amountCents, data as string | null, reopened, t), 'success', reopened ? 10000 : 5000)
}

// -- Facturas ----------------------------------------------------------------
const annulQuestion = (f: FacturaRow) => facturaAnnulQuestionOf(f, moneyLedger.value)
// «Se ha devuelto el dinero» on a visit's or a loose payment: the refund the
// web's Dinero tab records (createRefund), all of what is left on the payment.
// Worked out again from the database, because the cap is what stops the same
// money being returned twice.
async function refundFactura(asked: FacturaAnnulQuestion, method: string, reason: string): Promise<boolean> {
  const accountId = context.value?.accountId
  await load()
  const payment = moneyLedger.value.payments.find((p) => p.id === asked.pay.id)
  const factura = facturas.value.find((f) => f.payment_id === asked.pay.id && f.kind !== 'rectificativa')
  const now = factura ? annulQuestion(factura) : null
  if (!accountId || loadError.value || !payment || now?.refundableCents !== asked.refundableCents) return false
  const amountCents = asked.refundableCents
  const surplusCents = summary.balanceCents.value - summary.creditLedgerCents.value - summary.bonoValueCents.value
  const invoice = invoiceOf(payment.invoice_id)
  const written = await writeRefund(supabase, {
    accountId,
    patientId: props.patientId,
    invoice,
    paymentId: payment.id,
    amountCents,
    chargeCorrectionCents: amountCents - (invoice ? 0 : onAccountShareCents(amountCents, surplusCents)),
    method,
    reason,
  })
  if ('error' in written) return false
  const corrected = await facturaBehindRefund(supabase, { paymentId: payment.id, invoiceId: null })
  await issueRectificativa({ accountId, patientId: props.patientId, paymentId: written.paymentId, amountCents, rectifiesFacturaId: corrected?.id ?? null, rectifiesNumber: corrected?.number ?? null, reason })
  return true
}
async function openPdf(f: FacturaRow) {
  try {
    const blob = await useStaffFetch<Blob>(`/api/facturas/${f.id}/pdf`, { responseType: 'blob' })
    const result = await shareReportFile(blob, `${f.number}.pdf`, 'application/pdf')
    const note = shareReportMessage(result, t)
    if (note) showToast(note, result.ok ? 'success' : 'error')
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? t("Couldn't load the factura's PDF.", 'No se ha podido cargar el PDF de la factura.'), 'error')
  }
}

// A ⋯ on the last line opens its menu under the tab bar: bring it into view,
// once it has slid to its place (measured mid-way it comes out short).
// Caught on the way down (capture), as UiMenu stops the click; so a frame later.
async function showMenu(event: MouseEvent) {
  const item = (event.target as HTMLElement).closest('li')
  await new Promise(requestAnimationFrame)
  const menu = item?.querySelector('[role=menu]')
  if (!menu) return
  await Promise.allSettled(menu.getAnimations().map((a) => a.finished))
  menu.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

// The newest few of each: a patient of years has hundreds of payments.
const FEW = 5
const allBonos = ref(false)
const allPayments = ref(false)
const cardClass = 'rounded-card border border-line bg-surface shadow-card px-3.5 pb-1.5 pt-3'
const moreClass = 'flex h-11 w-full items-center border-t border-line-divider text-[13px] font-normal text-ink-700'
</script>

<template>
  <div class="flex flex-col gap-3" data-cy="patient-money-detail" @click.capture="showMenu">
    <UiSkeleton v-if="loading" class="h-32 rounded-card" />
    <p v-else-if="loadError" class="rounded-card border border-line bg-surface px-3.5 py-3 text-[13px] text-danger-text" data-cy="patient-money-detail-error">
      {{ loadError }} <button type="button" class="underline underline-offset-[3px]" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <template v-else>
      <section v-if="bonoRows.length" :class="cardClass" data-cy="patient-bono-list">
        <h2 class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ t('Bonos bought', 'Bonos comprados') }}</h2>
        <ul>
          <li v-for="row in allBonos ? bonoRows : bonoRows.slice(0, FEW)" :key="row.bono.id" class="flex items-start gap-2 border-t border-line-divider py-2.5" data-cy="bono-row">
            <div class="min-w-0 flex-1">
              <p class="break-words text-[14px] leading-normal text-ink-900">{{ row.bono.package_name }}</p>
              <p class="text-[12.5px] leading-normal tabular-nums text-ink-muted">{{ row.line }}</p>
              <p class="text-[12.5px] leading-normal text-ink-muted" data-cy="bono-status">{{ row.status }}<template v-if="row.expiry">, {{ row.expiry }}</template></p>
            </div>
            <UiMenu v-if="row.correctable" class="-mr-2" :name="row.bono.package_name" :items="bonoMenu(row)" cy="bono-menu" />
          </li>
        </ul>
        <button v-if="!allBonos && bonoRows.length > FEW" type="button" :class="moreClass" data-cy="bonos-show-all" @click="allBonos = true">{{ t(`Show all (${bonoRows.length})`, `Ver todos (${bonoRows.length})`) }}</button>
      </section>

      <section v-if="paymentRows.length" :class="cardClass" data-cy="patient-payment-list">
        <h2 class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ t('Payments', 'Pagos') }}</h2>
        <ul>
          <li v-for="row in allPayments ? paymentRows : paymentRows.slice(0, FEW)" :key="row.payment.id" class="flex items-start gap-2 border-t border-line-divider py-2.5" data-cy="payment-row">
            <div class="min-w-0 flex-1">
              <p class="break-words text-[14px] leading-normal text-ink-900">{{ row.what }}</p>
              <p class="text-[12.5px] leading-normal text-ink-muted">{{ row.line }}</p>
            </div>
            <span class="shrink-0 text-[14px] leading-normal tabular-nums text-ink-900" data-cy="payment-row-amount">{{ formatMoney(row.payment.amount_cents) }}</span>
            <UiMenu v-if="row.correctable" class="-my-1.5 -mr-2" :name="row.what" :items="[{ label: t('Correct amount', 'Corregir importe'), action: () => openCorrectAmount(row.payment), cy: 'payment-correct-amount' }]" cy="payment-menu" />
            <span v-else class="-mr-2 w-11 shrink-0" />
          </li>
        </ul>
        <button v-if="!allPayments && paymentRows.length > FEW" type="button" :class="moreClass" data-cy="payments-show-all" @click="allPayments = true">{{ t(`Show all (${paymentRows.length})`, `Ver todos (${paymentRows.length})`) }}</button>
      </section>

      <section v-if="facturas.length" :class="cardClass" data-cy="patient-factura-list">
        <PatientsFacturasPanel list :few="FEW" :patient-id="patientId" :facturas="facturas" :patient="facturaPatient" :addressees="addressees" :annul-question="annulQuestion" :refund="refundFactura" :open-pdf="openPdf" @changed="load" />
      </section>
    </template>

    <PatientsGiftBonoDialog v-if="gifting" :bono="gifting.bono" :payment="giftPayment" :credit-cents="gifting.paid.creditCents" @done="onBonoDone(t('Bono gifted.', 'Bono regalado.'))" @close="gifting = null" />
    <PatientsSwapBonoDialog
      v-if="swapping"
      :bono="swapping.bono"
      :templates="packageTemplates"
      :paid-cents="swapping.paid.cents + swapping.paid.creditCents"
      :paid-with="swapping.paid.standing[0]?.x.method ?? null"
      :has-facturas="issuesFacturas(region)"
      @done="onBonoDone(t('Bono swapped.', 'Bono cambiado.'))"
      @close="swapping = null"
    />
    <PatientsPaymentAmountDialog v-if="correcting" :current-cents="correcting.payment.amount_cents" :has-factura="correcting.hasFactura" :bono="correcting.bono" :busy="correctingBusy" @save="correctAmount" @close="correcting = null" />
  </div>
</template>
