<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { correctionErrorText, type PaymentOutcome } from '../../utils/corrections'

// «Regalar bono» (canvas «Corregir cobros y facturas», 26 Dec 2026): the
// price goes to 0 and the sessions stay. With a payment on it there is one
// question -- was it never made, or was the money given back -- because the
// factura is corrected differently: annulled, or rectified. gift_bono() does
// it all or nothing.
const props = defineProps<{
  bono: { id: string; package_name: string; price_cents: number; sessions_total: number; sessions_used: number }
  /** Money on it still to be explained; null when there is none. */
  payment: { text: string; cents: number; count: number; method: string; facturaNumbers: string[]; notMadePossible: boolean } | null
  /** Paid out of credit: it goes back to the account. */
  creditCents: number
}>()
const emit = defineEmits<{ done: []; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const choice = ref<PaymentOutcome>(props.payment?.notMadePossible === false ? 'refunded' : 'not_made')
const method = ref<string>()
const reason = ref('')
const busy = ref(false)
const error = ref('')

const left = Math.max(0, props.bono.sessions_total - props.bono.sessions_used)
const subtitle = computed(() => {
  const price = t(`It goes from ${formatMoney(props.bono.price_cents)} to ${formatMoney(0)}.`, `Pasa de ${formatMoney(props.bono.price_cents)} a ${formatMoney(0)}.`)
  if (left === 0) return price
  return `${price} ${left === 1 ? t('It keeps the session that is left.', 'Conserva la sesión que queda.') : t(`It keeps the ${left} sessions left.`, `Conserva las ${left} sesiones que quedan.`)}`
})

const options = computed(() => {
  const pay = props.payment
  if (!pay) return []
  const numbers = pay.facturaNumbers.join(', ')
  const many = pay.count > 1
  return [
    ...(pay.notMadePossible
      ? [
          {
            value: 'not_made',
            cy: 'outcome-not-made',
            label: many ? t('The payments were not made', 'Los pagos no se hicieron') : t('The payment was not made', 'El pago no se hizo'),
            note: numbers
              ? many
                ? t(`The payments are removed and ${numbers} annulled.`, `Se quitan los pagos y se anulan las facturas ${numbers}.`)
                : t(`The payment is removed and factura ${numbers} annulled.`, `Se quita el pago y se anula la factura ${numbers}.`)
              : many
                ? t('The payments are removed.', 'Se quitan los pagos.')
                : t('The payment is removed.', 'Se quita el pago.'),
          },
        ]
      : []),
    {
      value: 'refunded',
      cy: 'outcome-refunded',
      label: t('The money was returned', 'Se ha devuelto el dinero'),
      note: numbers
        ? t(`The refund is recorded and a rectifying factura issued for −${formatMoney(pay.cents)}.`, `Se apunta la devolución y se emite una rectificativa de −${formatMoney(pay.cents)}.`)
        : t('The refund is recorded.', 'Se apunta la devolución.'),
    },
  ]
})

async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const { error: e } = await supabase.rpc('gift_bono', {
    p_bono_id: props.bono.id,
    p_payment: choice.value,
    p_method: choice.value === 'refunded' ? method.value : undefined,
    p_reason: reason.value.trim() || undefined,
  })
  busy.value = false
  if (e) {
    error.value = correctionErrorText(e, t)
    return
  }
  emit('done')
}
</script>

<template>
  <UiModal :title="t(`Gift ${bono.package_name}`, `Regalar ${bono.package_name}`)" size="sm" cy="gift-bono-dialog" :busy="busy" @close="emit('close')">
    <div class="flex flex-col gap-3.5">
      <p class="-mt-2 text-[13px] leading-normal text-ink-muted">{{ subtitle }}</p>
      <template v-if="payment">
        <p class="text-[13px] leading-normal text-ink-900" data-cy="gift-bono-payment">{{ payment.text }}</p>
        <UiRadioRows v-model="choice" :options="options" :label="t('What happened to the payment', 'Qué ha pasado con el pago')">
          <template #refunded><PatientsRefundMethodButtons v-model="method" :paid-with="payment.method" /></template>
        </UiRadioRows>
      </template>
      <p v-if="creditCents > 0" class="text-[12.5px] leading-normal text-ink-muted">{{ t(`The ${formatMoney(creditCents)} of credit used on it goes back to the account.`, `Los ${formatMoney(creditCents)} de saldo que se usaron vuelven a la cuenta.`) }}</p>
      <UiField :label="t('Reason (optional)', 'Motivo (opcional)')">
        <UiInput v-model="reason" type="text" maxlength="200" data-cy="gift-bono-reason" :placeholder="t('Kept in the history', 'Se guarda en el historial')" />
      </UiField>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="gift-bono-confirm" :loading="busy" @click="save">{{ t('Gift bono', 'Regalar bono') }}</UiBtn>
    </template>
  </UiModal>
</template>
