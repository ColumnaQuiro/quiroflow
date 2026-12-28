<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { paymentRefusedMessage } from '../../utils/paymentReceipts'

// Activate a membership on the Billing tab: the patient_memberships row, and
// what was paid there and then (maybe less than the price -- the rest goes
// through autopay, which already has an "already paid" idea for exactly this).
// `activated` once the membership exists, whether or not the payment went
// through; a payment that failed is said under the form and in a toast.
const props = defineProps<{
  patientId: string
  spendableCreditCents: number
  creditLedgerCents: number
}>()
const emit = defineEmits<{ activated: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { fire } = useAutomations()
const { issueFactura } = useFacturas()
// Module-wide and loaded by the tab; shared, not fetched again here.
const { membershipTemplates } = useBillingTemplates()
const { methods: paymentMethods, ensureLoaded, defaultMethod } = usePaymentMethods()

const membershipId = ref('')
const { spendableCreditCents: spendableNow, creditLedgerCents: ledgerNow, refresh: refreshSummary } = usePatientFinancialSummary(() => props.patientId, { manual: true })
const amountPaid = ref('')
const method = ref<string>('cash')
const error = ref('')
const activating = ref(false)

// Whatever the clinic put first, rather than the hardcoded 'cash'.
onMounted(async () => {
  await ensureLoaded()
  method.value = defaultMethod.value
})
watch(membershipId, (id) => {
  const tpl = membershipTemplates.value.find((m) => m.id === id)
  amountPaid.value = tpl ? (tpl.price_cents / 100).toFixed(2) : ''
})

// Records what was actually collected at the point of sale. Same compound
// cash/card/other/credit handling as the take-payment and credit panels.
//
// Returns why it failed, or null. A payment the database refuses means nothing
// else is written: no credit drawn down (the D2 rule PatientsCreditPanel
// already follows) and no receipt left saying "paid".
async function recordSalePayment(description: string, amountCents: number, payMethod: string): Promise<string | null> {
  const { data: invoiceNumber, error: numberError } = await supabase.rpc('next_invoice_number', { p_account_id: store.accountId! })
  if (!invoiceNumber) return paymentRefusedMessage(numberError, t)

  const { data: invoice, error: invoiceError } = await supabase
    .from('invoices')
    .insert({ account_id: store.accountId!, patient_id: props.patientId, invoice_number: invoiceNumber, status: 'paid', total_cents: amountCents })
    .select('id')
    .single()
  if (!invoice) return paymentRefusedMessage(invoiceError, t)

  const { error: lineError } = await supabase.from('invoice_line_items').insert({ account_id: store.accountId!, invoice_id: invoice.id, description, quantity: 1, price_cents: amountCents })
  if (lineError) {
    // A receipt with no line says "paid" for nothing in particular. Written a
    // moment ago by this call and with no payment yet, so it comes back out.
    await supabase.from('invoices').delete().eq('id', invoice.id)
    return paymentRefusedMessage(lineError, t)
  }

  const { data: payment, error: paymentError } = await supabase
    .from('payments')
    .insert({
      account_id: store.accountId!,
      patient_id: props.patientId,
      invoice_id: invoice.id,
      amount_cents: amountCents,
      method: payMethod,
      ...(payMethod === 'credit' ? {} : { purpose: 'membership' as const }),
    })
    .select('id')
    .single()
  if (paymentError || !payment) {
    // The receipt above was raised as paid for this payment and nothing else;
    // left standing it is a charge marked settled by money that never came.
    // It was written a moment ago by this same call, has no payments and no
    // factura, so taking it back out is safe.
    await supabase.from('invoices').delete().eq('id', invoice.id)
    return paymentRefusedMessage(paymentError, t)
  }

  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = payMethod === 'credit' ? ledgerDrawCents(amountCents, ledgerNow.value) : 0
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
  } else if (payMethod !== 'credit') {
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

async function activate() {
  // Read again at the sale: the cached template may predate a price change.
  const cachedPlan = membershipTemplates.value.find((m) => m.id === membershipId.value)
  if (!cachedPlan) return
  const { data: freshPlan } = await supabase.from('memberships').select('id, name, price_cents').eq('id', cachedPlan.id).maybeSingle()
  const tpl = freshPlan ?? cachedPlan
  const amountCents = Math.round((parseFloat(amountPaid.value) || 0) * 100)
  error.value = ''
  activating.value = true
  // Read again: the credit may have been spent on another screen since.
  if (method.value === 'credit') await refreshSummary()
  if (method.value === 'credit' && amountCents > spendableNow.value) {
    error.value = t(`That is more than the ${formatMoney(spendableNow.value)} of credit available.`, `Supera los ${formatMoney(spendableNow.value)} de crédito disponibles.`)
    activating.value = false
    return
  }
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
    activating.value = false
    showToast(t('The membership was not created, and nothing was charged. Try again.', 'No se ha creado la membresía y no se ha cobrado nada. Inténtalo de nuevo.') + (membershipError?.message ? ` (${membershipError.message})` : ''), 'error')
    return
  }
  fire('membership.new_member', { patientId: props.patientId, membershipId: newMembership.id })
  const paymentProblem = amountCents > 0 ? await recordSalePayment(tpl.name, amountCents, method.value) : null
  activating.value = false
  if (paymentProblem) {
    error.value = paymentProblem
    showToast(paymentProblem, 'error', 10000)
  }
  membershipId.value = ''
  amountPaid.value = ''
  method.value = 'cash'
  emit('activated')
}

// Ties each visible <label> to the field under it (for/id).
const fieldId = useId()
</script>

<template>
  <div>
    <form class="mt-3 flex flex-wrap items-end gap-2 border-t border-line-divider pt-3" data-cy="activate-membership-form" @submit.prevent="activate">
      <UiSelect v-model="membershipId" size="sm" class="flex-1 sm:max-w-xs">
        <option value="" disabled>{{ t('Activate a membership…', 'Activar una membresía…') }}</option>
        <option v-for="m in membershipTemplates" :key="m.id" :value="m.id">{{ m.name }} ({{ formatMoney(m.price_cents) }})</option>
      </UiSelect>
      <div v-if="membershipId">
        <label :for="`${fieldId}-activateAmountPaid`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Paid now (€)', 'Pagado ahora (€)')) }}</label>
        <UiInput :id="`${fieldId}-activateAmountPaid`" v-model="amountPaid" type="number" min="0" step="0.01" size="sm" class="mt-0.5 w-24" />
      </div>
      <div v-if="membershipId && Number(amountPaid) > 0">
        <label :for="`${fieldId}-activateMethod`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
        <UiSelect :id="`${fieldId}-activateMethod`" v-model="method" size="sm" class="mt-0.5">
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
          <option value="credit" :disabled="spendableCreditCents <= 0">
            {{ t('Credit on account', 'Crédito en cuenta') }}
            ({{ spendableCreditCents > 0 ? `${formatMoney(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
          </option>
        </UiSelect>
      </div>
      <UiBtn size="sm" variant="secondary" :disabled="!membershipId || activating" @click="activate">{{ activating ? t('Activating…', 'Activando…') : t('Activate', 'Activar') }}</UiBtn>
    </form>
    <p v-if="error" class="mt-1.5 text-[12px] text-danger-text" data-cy="activate-membership-error">{{ error }}</p>
  </div>
</template>
