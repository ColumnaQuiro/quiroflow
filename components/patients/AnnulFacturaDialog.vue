<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import type { PaymentOutcome } from '../../utils/corrections'

// Annul a factura from its own row (canvas «Corregir cobros y facturas», row
// 2). It used to need the payment removed first, from another tab, and then
// a choice between two fiscal procedures nobody at the desk can make. Now
// there is one question, the same as everywhere: what happened to the money.
//
//   * it was never taken -> the payment goes and the factura is annulled
//     with a registro de anulación;
//   * it was given back -> a refund, with its rectificativa.
//
// A factura whose payment was already removed has nothing to ask.
// What each answer does is the tab's (BillingTab annulFactura), because the
// refund is the same one its ledger records.
const props = defineProps<{
  factura: { number: string; description: string; amount_cents: number }
  /** Null: the payment was removed before. */
  payment: { text: string; method: string; notMadePossible: boolean; refundableCents: number; isBono: boolean } | null
  busy: boolean
  error: string
}>()
const emit = defineEmits<{ confirm: [payload: { choice: PaymentOutcome; method: string | null; reason: string }]; close: [] }>()

const t = useT()
const choice = ref<PaymentOutcome>(props.payment?.notMadePossible === false ? 'refunded' : 'not_made')
const method = ref<string>()
const reason = ref('')

const options = computed(() => {
  const pay = props.payment
  if (!pay) return []
  return [
    ...(pay.notMadePossible
      ? [
          {
            value: 'not_made',
            cy: 'outcome-not-made',
            label: t('The payment was not made', 'El pago no se hizo'),
            note: pay.isBono
              ? t('The payment is removed, the factura annulled and the bono is owed again.', 'Se quita el pago, se anula la factura y el bono vuelve a quedar pendiente.')
              : t('The payment is removed, the factura annulled and the receipt is owed again.', 'Se quita el pago, se anula la factura y el recibo vuelve a quedar pendiente.'),
          },
        ]
      : []),
    ...(pay.refundableCents > 0
      ? [
          {
            value: 'refunded',
            cy: 'outcome-refunded',
            label: t('The money was returned', 'Se ha devuelto el dinero'),
            note: t(`The refund is recorded and a rectifying factura issued for −${formatMoney(pay.refundableCents)}.`, `Se apunta la devolución y se emite una rectificativa de −${formatMoney(pay.refundableCents)}.`),
          },
        ]
      : []),
  ]
})

function confirm() {
  emit('confirm', { choice: choice.value, method: choice.value === 'refunded' ? (method.value ?? null) : null, reason: reason.value.trim() })
}
</script>

<template>
  <UiModal :title="t(`Annul ${factura.number}`, `Anular ${factura.number}`)" size="sm" cy="annul-factura-dialog" :busy="busy" @close="emit('close')">
    <div class="flex flex-col gap-3.5">
      <p class="-mt-2 text-[13px] leading-normal text-ink-muted" data-cy="factura-annul-subtitle">{{ payment ? payment.text : `${factura.description}, ${formatMoney(factura.amount_cents)}.` }}</p>
      <template v-if="payment">
        <p class="text-[13px] leading-normal text-ink-900">{{ t('What happened to the payment?', '¿Qué ha pasado con el pago?') }}</p>
        <UiRadioRows v-model="choice" :options="options" :label="t('What happened to the payment', 'Qué ha pasado con el pago')">
          <template #refunded><PatientsRefundMethodButtons v-model="method" :paid-with="payment.method" /></template>
        </UiRadioRows>
      </template>
      <UiField :label="t('Reason (optional)', 'Motivo (opcional)')">
        <UiInput v-model="reason" type="text" maxlength="200" data-cy="factura-annul-reason" :placeholder="t('Kept in the history', 'Se guarda en el historial')" />
      </UiField>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="factura-annul-confirm" :loading="busy" @click="confirm">{{ t('Annul factura', 'Anular factura') }}</UiBtn>
    </template>
  </UiModal>
</template>
