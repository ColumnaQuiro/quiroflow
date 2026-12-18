<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { recordBonoPayment } from '~/utils/bonoSale'
import { bonoCollectPrefillCents, installmentBeingPaid, type BonoOwedPosition } from '~/utils/bonoInstallments'
import { backdatedPaidAt, futurePaymentDateMessage, isFuturePaymentDate, todayPaymentDate } from '~/utils/paymentDate'

// Collecting the rest of a bono, from its card on the Billing tab. It used to
// raise an invoice for the outstanding amount and send the front desk to the
// account-level payment panel -- necessary back when a bono's debt WAS an
// invoice. It isn't: the debt is owed_cents, payments come off it directly
// (utils/bonoSale recordBonoPayment, attached to the bono, with its factura
// and any credit drawn down), and an invoice raised here would be a second
// charge for sessions already being charged per visit.
//
// `recorded(keepOpen)` after every attempt that reached the database: the tab
// reloads either way, and keeps the form open when it failed, with the reason
// said under it.
const props = defineProps<{
  patientId: string
  purchase: {
    id: string
    package_name: string
    price_cents: number
    sessions_total: number
    installments?: number | null
    installment_cents?: number | null
    installment_amounts?: number[] | null
  }
  owedCents: number
  position: BonoOwedPosition
  spendableCreditCents: number
  creditLedgerCents: number
}>()
const emit = defineEmits<{ recorded: [keepOpen: boolean] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { issueFactura } = useFacturas()
const { methods: paymentMethods } = usePaymentMethods()

// A bono in plazos is collected a plazo at a time (utils/bonoInstallments).
const amount = ref((bonoCollectPrefillCents(props.position) / 100).toFixed(2))
const method = ref<string>('cash')
const date = ref(todayPaymentDate())
const error = ref('')
const collecting = ref(false)

async function submit() {
  const amountCents = Math.round((parseFloat(amount.value) || 0) * 100)
  if (amountCents <= 0) return
  // Same cap the sale form applies: credit can only spend credit the patient
  // actually holds, never the value of the bono they are paying for.
  if (method.value === 'credit' && amountCents > props.spendableCreditCents) {
    error.value = t(`That is more than the ${formatMoney(props.spendableCreditCents)} of credit available.`, `Supera los ${formatMoney(props.spendableCreditCents)} de crédito disponibles.`)
    return
  }
  if (isFuturePaymentDate(date.value)) {
    error.value = futurePaymentDateMessage(t)
    return
  }
  error.value = ''
  collecting.value = true
  const { purchase } = props
  const problem = await recordBonoPayment(supabase, { issueFactura, t }, {
    accountId: store.accountId!,
    patientId: props.patientId,
    teamMemberId: store.teamMember?.id ?? null,
    packagePurchaseId: purchase.id,
    amountCents,
    method: method.value,
    description: purchase.package_name,
    bono: {
      priceCents: purchase.price_cents,
      sessionsTotal: purchase.sessions_total,
      installment: installmentBeingPaid(
        { installments: purchase.installments ?? null, installmentCents: purchase.installment_cents ?? null, installmentAmounts: purchase.installment_amounts ?? null },
        purchase.price_cents - props.owedCents,
        amountCents,
      ),
    },
    creditLedgerCents: props.creditLedgerCents,
    paidAt: backdatedPaidAt(date.value),
  })
  collecting.value = false
  if (problem) error.value = problem
  else amount.value = ''
  emit('recorded', !!problem)
}

// Ties each visible <label> to the field under it (for/id). The ids end in
// the bono's id, as they did on the tab: the specs find a bono's field by it.
const fieldId = useId()
</script>

<template>
  <div class="mt-2.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5">
    <div class="flex flex-wrap items-end gap-2">
      <div>
        <label :for="`${fieldId}-collectAmount-${purchase.id}`" class="block text-[11px] text-ink-muted">{{ t('Amount', 'Importe') }}</label>
        <input :id="`${fieldId}-collectAmount-${purchase.id}`" v-model="amount" type="number" step="0.01" min="0" class="bg-surface mt-0.5 w-28 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
      </div>
      <div>
        <label :for="`${fieldId}-collectMethod-${purchase.id}`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
        <select :id="`${fieldId}-collectMethod-${purchase.id}`" v-model="method" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]">
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
          <option value="credit" :disabled="spendableCreditCents <= 0">
            {{ t('Credit on account', 'Crédito en cuenta') }}
            ({{ spendableCreditCents > 0 ? `${formatMoney(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
          </option>
        </select>
      </div>
      <div>
        <label :for="`${fieldId}-collectDate-${purchase.id}`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
        <input :id="`${fieldId}-collectDate-${purchase.id}`" v-model="date" type="date" :max="todayPaymentDate()" data-cy="bono-collect-date" class="bg-surface mt-0.5 rounded-ctlSm border border-line-control px-2 py-1 text-[13px]" />
      </div>
      <UiBtn size="sm" variant="primary" :disabled="collecting" @click="submit">
        {{ collecting ? t('Recording…', 'Registrando…') : t('Record payment', 'Registrar pago') }}
      </UiBtn>
    </div>
    <p v-if="error" class="mt-1.5 text-[11.5px] text-danger-text">{{ error }}</p>
    <p class="mt-1.5 text-[11.5px] text-ink-faint">
      {{ t('Goes straight onto the bono — a factura is issued for it.', 'Va directamente al bono: se emite una factura por el importe.') }}
    </p>
  </div>
</template>
