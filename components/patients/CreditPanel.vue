<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { settleInvoiceIfCovered } from '../../utils/settleInvoice'
import { backdatedPaidAt, futurePaymentDateMessage, isFuturePaymentDate, todayPaymentDate } from '../../utils/paymentDate'
import { paymentRefusedMessage } from '../../utils/paymentReceipts'
import { receiptRefusal } from '../../utils/receiptNow'

// The Billing tab's credit panel: money handed over to keep on account, and
// credit already there put towards an unpaid receipt. `added` after money was
// taken (`keepOpen` when the credit row itself failed, so its message stays on
// screen); `applied` after credit went to a receipt. The tab reloads on both.
const props = defineProps<{
  patientId: string
  unpaidInvoices: { id: string; invoice_number: string; total_cents: number }[]
  spendableCreditCents: number
  creditLedgerCents: number
}>()
const emit = defineEmits<{ added: [keepOpen: boolean]; applied: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { issueFactura } = useFacturas()
const { methods: paymentMethods, ensureLoaded, defaultMethod } = usePaymentMethods()

const { spendableCreditCents: spendableNow, creditLedgerCents: ledgerNow, refresh: refreshSummary } = usePatientFinancialSummary(() => props.patientId, { manual: true })

const addAmount = ref('')
const addReason = ref('')
const addMethod = ref<string>('cash')
// The day the money came in -- today unless the desk is writing down a
// payment it forgot to record at the time. See utils/paymentDate.
const addDate = ref(todayPaymentDate())
const adding = ref(false)
const applyInvoiceId = ref('')
const applyAmount = ref('')
const applying = ref(false)
const error = ref('')

// Whatever the clinic put first, rather than the hardcoded 'cash'.
onMounted(async () => {
  await ensureLoaded()
  addMethod.value = defaultMethod.value
})

async function addCredit() {
  const amountCents = Math.round((parseFloat(addAmount.value) || 0) * 100)
  if (amountCents <= 0) return
  if (isFuturePaymentDate(addDate.value)) {
    error.value = futurePaymentDateMessage(t)
    return
  }
  const paidAt = backdatedPaidAt(addDate.value)
  error.value = ''
  adding.value = true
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
      method: addMethod.value,
      purpose: 'on_account' as const,
      ...(paidAt ? { paid_at: paidAt } : {}),
    })
    .select('id')
    .single()
  // No payment, no credit: the credit row restates the payment, and written
  // alone it is money the patient never handed over.
  if (paymentError || !creditPayment) {
    error.value = paymentRefusedMessage(paymentError, t)
    adding.value = false
    return
  }
  const { error: creditRowError } = await supabase.from('account_credits').insert({
    account_id: store.accountId!,
    patient_id: props.patientId,
    amount_cents: amountCents,
    reason: addReason.value || null,
    method: addMethod.value,
    // The row restates the payment above rather than adjusting anything, and
    // says so -- otherwise the balance counts the same euros twice, once as
    // money in and once as credit. See the column comment.
    payment_id: creditPayment.id,
    created_by: store.teamMember?.id ?? null,
  })
  // The money did arrive, so its factura is still issued below; the credit
  // row failing is reported rather than hidden.
  if (creditRowError) error.value = t('The payment was recorded but the credit could not be added', 'El pago se registró, pero no se pudo añadir el crédito') + `: ${creditRowError.message}`
  await issueFactura({
    accountId: store.accountId!,
    patientId: props.patientId,
    paymentId: creditPayment.id,
    amountCents,
    purpose: 'on_account',
  })
  addAmount.value = ''
  addReason.value = ''
  addMethod.value = 'cash'
  addDate.value = todayPaymentDate()
  adding.value = false
  emit('added', !!creditRowError)
}

async function applyCredit() {
  const invoice = props.unpaidInvoices.find((i) => i.id === applyInvoiceId.value)
  if (!invoice) return
  const amountCents = Math.round((parseFloat(applyAmount.value) || 0) * 100)
  if (amountCents <= 0 || amountCents > props.spendableCreditCents) {
    error.value = t(
      `Enter an amount above 0, up to the ${formatMoney(props.spendableCreditCents)} available.`,
      `Escribe un importe mayor que 0 y de hasta ${formatMoney(props.spendableCreditCents)}, lo disponible.`,
    )
    return
  }
  error.value = ''
  applying.value = true
  // Again from the database: the credit may have been spent, or the receipt
  // paid, on another screen since this one opened. It also stops more credit
  // going on a receipt than it owes (utils/receiptNow).
  await refreshSummary()
  const refusal = amountCents > spendableNow.value
    ? t(`That is more than the ${formatMoney(spendableNow.value)} of credit available.`, `Supera los ${formatMoney(spendableNow.value)} de crédito disponibles.`)
    : await receiptRefusal(supabase, invoice.id, amountCents, t)
  if (refusal) {
    error.value = refusal
    applying.value = false
    emit('applied')
    return
  }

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
    error.value = paymentRefusedMessage(paymentError, t)
    applying.value = false
    return
  }
  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = ledgerDrawCents(amountCents, ledgerNow.value)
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
  if (creditRowError) error.value = t('The payment was recorded but the credit could not be drawn down', 'El pago se registró, pero no se pudo descontar el crédito') + `: ${creditRowError.message}`

  // It throws when its write is refused, which left this form stuck on
  // "applying" with the ledger never reloaded.
  try {
    await settleInvoiceIfCovered(supabase, invoice.id)
  } catch (err: any) {
    showToast(t('The payment was recorded, but the receipt could not be marked as paid.', 'El pago se ha registrado, pero no se ha podido marcar el recibo como pagado.') + (err?.message ? ` (${err.message})` : ''), 'error', 10000)
  }

  applyInvoiceId.value = ''
  applyAmount.value = ''
  applying.value = false
  emit('applied')
}

// Ties each visible <label> to the field under it (for/id).
const fieldId = useId()
</script>

<template>
  <div>
    <form class="flex flex-wrap items-end gap-2" @submit.prevent="addCredit">
      <div>
        <label :for="`${fieldId}-addCreditAmount`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
        <UiInput :id="`${fieldId}-addCreditAmount`" v-model="addAmount" type="number" min="0" step="0.01" size="sm" class="mt-0.5 w-24" />
      </div>
      <div>
        <label :for="`${fieldId}-addCreditMethod`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
        <UiSelect :id="`${fieldId}-addCreditMethod`" v-model="addMethod" size="sm" class="mt-0.5">
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
        </UiSelect>
      </div>
      <div>
        <label :for="`${fieldId}-addCreditDate`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
        <UiInput :id="`${fieldId}-addCreditDate`" v-model="addDate" type="date" :max="todayPaymentDate()" data-cy="add-credit-date" size="sm" class="mt-0.5" />
      </div>
      <div class="flex-1">
        <label :for="`${fieldId}-addCreditReason`" class="block text-[11px] text-ink-muted">{{ t('Reason', 'Motivo') }}</label>
        <UiInput :id="`${fieldId}-addCreditReason`" v-model="addReason" type="text" :placeholder="t('e.g. Birthday gift', 'p. ej. regalo de cumpleaños')" size="sm" class="mt-0.5 w-full" />
      </div>
      <UiBtn variant="primary" size="sm" :disabled="!addAmount || adding" @click="addCredit">{{ adding ? t('Adding…', 'Añadiendo…') : t('Add credit', 'Añadir crédito') }}</UiBtn>
    </form>

    <form v-if="spendableCreditCents > 0 && unpaidInvoices.length > 0" class="mt-3 flex flex-wrap items-end gap-2 border-t border-line-divider pt-3" @submit.prevent="applyCredit">
      <div>
        <label :for="`${fieldId}-applyCreditInvoiceId`" class="block text-[11px] text-ink-muted">{{ t('Apply to receipt', 'Aplicar a recibo') }}</label>
        <UiSelect :id="`${fieldId}-applyCreditInvoiceId`" v-model="applyInvoiceId" size="sm" class="mt-0.5">
          <option value="" disabled>{{ t('Select receipt…', 'Seleccionar recibo…') }}</option>
          <option v-for="inv in unpaidInvoices" :key="inv.id" :value="inv.id">{{ inv.invoice_number }} ({{ formatMoney(inv.total_cents) }})</option>
        </UiSelect>
      </div>
      <div>
        <label :for="`${fieldId}-applyCreditAmount`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
        <UiInput :id="`${fieldId}-applyCreditAmount`" v-model="applyAmount" type="number" min="0" step="0.01" size="sm" class="mt-0.5 w-24" />
      </div>
      <UiBtn variant="secondary" size="sm" :disabled="!applyInvoiceId || !applyAmount || applying" @click="applyCredit">
        {{ applying ? t('Applying…', 'Aplicando…') : t('Apply credit', 'Aplicar crédito') }}
      </UiBtn>
    </form>

    <p v-if="error" class="mt-2 text-[12px] text-danger-text">{{ error }}</p>
  </div>
</template>
