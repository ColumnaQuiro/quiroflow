<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { settleInvoiceIfCovered } from '../../utils/settleInvoice'
import { backdatedPaidAt, futurePaymentDateMessage, isFuturePaymentDate, todayPaymentDate } from '../../utils/paymentDate'
import { paymentRefusedMessage } from '../../utils/paymentReceipts'
import { receiptCoveredElsewhereCents } from '../../utils/owing'
import { creditTheExcess, paymentRowsOf, splitAtDue } from '../../utils/paymentExcess'
import { receiptRefusal } from '../../utils/receiptNow'

// Take a payment against an unpaid receipt (cash/card/credit, optionally split
// across several methods in one go -- e.g. part cash, part card), on the
// Billing tab. It opens on `target` -- from a ledger row's Collect button, that
// receipt and what is still open on it, which is less than its total once part
// of it has been paid -- or on the first unpaid receipt. `taken` once the money
// is recorded; `keepOpen` when the credit could not be drawn down, so its
// message stays on screen, or when more was paid than the receipt owed: the
// rest is now the patient's credit, and PatientsExcessCreditNotice says so in
// place of the form. The tab reloads either way.
const props = defineProps<{
  patientId: string
  /** Every receipt, for what a payment settles. */
  invoices: { id: string; invoice_number: string; total_cents: number }[]
  unpaidInvoices: { id: string; invoice_number: string; total_cents: number }[]
  /** The ledger's payments, for what money naming no receipt already paid of one. */
  payments: { invoice_id: string | null; amount_cents: number }[]
  /** What is really owed on each unpaid receipt (utils/owing owedByInvoice). */
  owedOnReceipt: Map<string, number>
  spendableCreditCents: number
  creditLedgerCents: number
  target?: { invoiceId: string; amountCents: number } | null
}>()
const emit = defineEmits<{ taken: [keepOpen: boolean] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { issueFactura } = useFacturas()
const { methods: paymentMethods, ensureLoaded, defaultMethod } = usePaymentMethods()

const { spendableCreditCents: spendableNow, creditLedgerCents: ledgerNow, refresh: refreshSummary } = usePatientFinancialSummary(() => props.patientId, { manual: true })

const invoiceId = ref('')
const taking = ref(false)
const error = ref('')
const date = ref(todayPaymentDate())
const { rows, reset, addRow, removeRow, centsOf, totalCents, creditCents } = useSplitPayment('cash', computed(() => paymentMethods.value.map((m) => m.key)))

// The receipt and amount it opens on. The receipts may still be loading --
// the sidebar's "Charge" button opens this as the tab mounts -- so it starts
// as soon as there is one.
let started = false
function start() {
  const target = props.target ?? null
  const chosen = (target && props.unpaidInvoices.find((i) => i.id === target.invoiceId)) || props.unpaidInvoices[0]
  if (!chosen) return
  started = true
  invoiceId.value = chosen.id
  const cents = target && chosen.id === target.invoiceId ? target.amountCents : (props.owedOnReceipt.get(chosen.id) ?? chosen.total_cents)
  reset(cents ? (cents / 100).toFixed(2) : '', defaultMethod.value)
}
start()
watch(
  () => props.unpaidInvoices.length,
  () => {
    if (!started) start()
  },
)
// Then whatever the clinic put first, rather than the hardcoded 'cash'.
onMounted(async () => {
  await ensureLoaded()
  for (const row of rows.value) if (row.method !== 'credit') row.method = defaultMethod.value
})

// What the receipt takes and what is left over, said before it is recorded.
const dueCents = computed(() => props.owedOnReceipt.get(invoiceId.value) ?? props.invoices.find((i) => i.id === invoiceId.value)?.total_cents ?? 0)
const split = computed(() => splitAtDue(rows.value.map((r) => ({ method: r.method, cents: centsOf(r) })), dueCents.value))

const leftOverCents = ref(0)

async function takePayment() {
  const invoice = props.invoices.find((i) => i.id === invoiceId.value)
  if (!invoice) return
  const taken = split.value
  if (totalCents.value <= 0) return
  // Read before the payment lands and the ledger reloads.
  const coveredCents = receiptCoveredElsewhereCents(invoice, props.payments, props.owedOnReceipt.get(invoice.id))
  error.value = ''
  // Capped by what is spendable, not by the raw balance. A balance carries
  // prepaid bono money -- pay 264 for a bono and the balance reads 264 until
  // visits draw it down -- and that money is not spendable twice: it buys the
  // sessions. Offering it here as "credit on account" would let it be spent
  // again while the counter still holds the visits, which is exactly the
  // double-count migration 0161 removed. spendableCreditCents is that rule
  // written down (utils/owing spendableCreditOf).
  if (creditCents.value > 0 && creditCents.value > props.spendableCreditCents) {
    error.value = t(`That is more than the ${formatMoney(props.spendableCreditCents)} of credit available.`, `Supera los ${formatMoney(props.spendableCreditCents)} de crédito disponibles.`)
    return
  }
  if (taken.creditOver) {
    error.value = t(`Credit can only pay the ${formatMoney(dueCents.value)} still owed on this receipt.`, `El saldo a favor solo puede pagar los ${formatMoney(dueCents.value)} pendientes de este recibo.`)
    return
  }
  if (isFuturePaymentDate(date.value)) {
    error.value = futurePaymentDateMessage(t)
    return
  }
  const paidAt = backdatedPaidAt(date.value)
  taking.value = true
  // Again from the database: it may have been paid, or the credit spent, on
  // another screen since this one opened (utils/receiptNow).
  if (creditCents.value > 0) await refreshSummary()
  const refusal = creditCents.value > spendableNow.value
    ? t(`That is more than the ${formatMoney(spendableNow.value)} of credit available.`, `Supera los ${formatMoney(spendableNow.value)} de crédito disponibles.`)
    : await receiptRefusal(supabase, invoice.id, taken.receipt.reduce((sum, r) => sum + r.cents, 0), t)
  if (refusal) {
    error.value = refusal
    taking.value = false
    emit('taken', true)
    return
  }

  const { data: insertedPayments, error: insertError } = await supabase
    .from('payments')
    .insert(paymentRowsOf(taken, { accountId: store.accountId!, patientId: props.patientId, invoiceId: invoice.id, paidAt }))
    .select('id, amount_cents, method, invoice_id')
  // One insert for every row, so it is all or nothing: nothing was taken,
  // and the panel stays open with the reason rather than closing as if it
  // had been.
  if (insertError || !insertedPayments?.length) {
    error.value = paymentRefusedMessage(insertError, t)
    taking.value = false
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
      purpose: p.invoice_id ? 'visit' : 'on_account',
    })
  }
  const excessProblem = await creditTheExcess(supabase, insertedPayments, { accountId: store.accountId!, patientId: props.patientId, teamMemberId: store.teamMember?.id ?? null })
  const creditRows = taken.receipt.filter((r) => r.method === 'credit')
  let creditRowError: { message: string } | null = null
  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = ledgerDrawCents(creditRows.reduce((sum, r) => sum + r.cents, 0), ledgerNow.value)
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

  taking.value = false
  if (creditRowError) error.value = t('The payment was recorded but the credit could not be drawn down', 'El pago se registró, pero no se pudo descontar el crédito') + `: ${creditRowError.message}`
  if (excessProblem) error.value = t('The payment was recorded but the credit could not be added', 'El pago se registró, pero no se pudo añadir el crédito') + `: ${excessProblem}`
  else leftOverCents.value = taken.accountCents
  emit('taken', !!creditRowError || taken.accountCents > 0)
}

// Ties each visible <label> to the field under it (for/id).
const fieldId = useId()
</script>

<template>
  <div>
    <PatientsExcessCreditNotice v-if="leftOverCents > 0" :patient-id="patientId" :cents="leftOverCents" @close="emit('taken', false)" />
    <form v-else-if="unpaidInvoices.length > 0" class="space-y-2" @submit.prevent="takePayment">
      <div>
        <label :for="`${fieldId}-paymentInvoiceId`" class="block text-[11px] text-ink-muted">{{ t('Receipt', 'Recibo') }}</label>
        <UiSelect :id="`${fieldId}-paymentInvoiceId`" v-model="invoiceId" size="sm" class="mt-0.5">
          <option v-for="inv in unpaidInvoices" :key="inv.id" :value="inv.id">{{ inv.invoice_number }} ({{ formatMoney(inv.total_cents) }})</option>
        </UiSelect>
      </div>
      <div>
        <label :for="`${fieldId}-paymentDate`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
        <UiInput :id="`${fieldId}-paymentDate`" v-model="date" type="date" :max="todayPaymentDate()" data-cy="take-payment-date" size="sm" class="mt-0.5" />
      </div>

      <!-- One row per payment method -- usually just one, but "+ split
           payment" adds another so a patient paying part cash, part card
           only needs a single "Record payment" click. -->
      <div v-for="(row, i) in rows" :key="i" class="flex flex-wrap items-end gap-2">
        <div>
          <label :for="`${fieldId}-amount-${i}`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
          <UiInput :id="`${fieldId}-amount-${i}`" v-model="row.amount" type="number" min="0" step="0.01" size="sm" class="mt-0.5 w-24" />
        </div>
        <div>
          <label :for="`${fieldId}-method-${i}`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
          <UiSelect :id="`${fieldId}-method-${i}`" v-model="row.method" size="sm" class="mt-0.5">
            <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
            <!-- Not one of the configured methods: this spends the
                 patient's own balance rather than taking money, so it is
                 offered separately and only when there is some. -->
            <option value="credit" :disabled="spendableCreditCents <= 0">
              {{ t('Credit on account', 'Crédito en cuenta') }}
              ({{ spendableCreditCents > 0 ? `${formatMoney(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
            </option>
          </UiSelect>
        </div>
        <UiBtn v-if="rows.length > 1" variant="link" tone="muted" size="sm" class="mb-1" @click="removeRow(i)">
          {{ t('Remove', 'Quitar') }}
        </UiBtn>
      </div>

      <p v-if="split.accountCents > 0 && !split.creditOver" class="text-[12px] text-ink-muted" data-cy="payment-excess">
        {{ t(`${formatMoney(dueCents)} pays this receipt and ${formatMoney(split.accountCents)} stays as the patient’s credit.`, `${formatMoney(dueCents)} pagan este recibo y ${formatMoney(split.accountCents)} quedan como saldo a favor.`) }}
      </p>
      <div class="flex flex-wrap items-center gap-3 pt-1">
        <UiBtn variant="link" tone="muted" size="sm" @click="addRow">
          + {{ t('Split into another method', 'Dividir en otro método') }}
        </UiBtn>
        <span v-if="rows.length > 1" class="text-[11.5px] text-ink-faint">{{ t('Total:', 'Total:') }} {{ formatMoney(totalCents) }}</span>
        <UiBtn variant="primary" size="sm" :disabled="!invoiceId || totalCents <= 0 || taking" @click="takePayment">
          {{ taking ? t('Recording…', 'Registrando…') : t('Record payment', 'Registrar pago') }}
        </UiBtn>
      </div>
    </form>
    <p v-else class="text-[12.5px] text-ink-faint">{{ t('No unpaid receipts to take a payment against.', 'No hay recibos pendientes contra los que registrar un pago.') }}</p>
    <p v-if="error" class="mt-2 text-[12px] text-danger-text">{{ error }}</p>
  </div>
</template>
