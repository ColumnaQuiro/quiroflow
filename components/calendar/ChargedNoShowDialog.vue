<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { correctionErrorText, paidWithPhrase, type PaymentOutcome } from '../../utils/corrections'

// «No vino» on a visit already marked done and charged (canvas «Corregir
// cobros y facturas», row 4). It took four steps in three screens: remove the
// payment, undo the visit, mark the miss, annul the factura.
// mark_visit_no_show() does them together; what the desk has to say is only
// what happened to the money, when there is any.
const props = defineProps<{ appointmentId: string; firstName: string; startsAt: string }>()
const emit = defineEmits<{ done: []; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const { formatShortDate } = useDates()
const { labelFor, ensureLoaded } = usePaymentMethods()

interface Money { cents: number; count: number; method: string; facturaNumbers: string[]; processor: boolean }
const money = ref<Money | null>(null)
const loading = ref(true)
const choice = ref<PaymentOutcome>('not_made')
const method = ref<string>()
const busy = ref(false)
const error = ref('')

// What was paid for the visit itself. Products sold with it (a line with a
// service_id) were handed over, so they and their part of the money stay.
async function load() {
  loading.value = true
  const { data: receipts, error: e } = await supabase
    .from('invoices')
    .select('id, total_cents, status, is_refund, invoice_line_items(price_cents, quantity, service_id, package_purchase_id), payments!payments_invoice_id_fkey(id, amount_cents, method, stripe_payment_intent_id, stripe_invoice_id, gocardless_payment_id)')
    .eq('appointment_id', props.appointmentId)
  if (e) {
    error.value = e.message
    loading.value = false
    return
  }
  await ensureLoaded()
  let cents = 0
  const paid: { id: string; method: string; processor: boolean }[] = []
  for (const r of receipts ?? []) {
    if (r.status === 'void' || r.is_refund) continue
    const received = (r.payments ?? []).filter((p) => p.amount_cents > 0)
    const kept = (r.invoice_line_items ?? []).filter((l) => l.service_id && !l.package_purchase_id).reduce((sum, l) => sum + l.price_cents * l.quantity, 0)
    // Credit and write-offs are not money: they come back on their own.
    const real = received.filter((p) => p.method !== 'credit' && p.method !== 'write_off')
    cents += Math.max(0, Math.min(real.reduce((sum, p) => sum + p.amount_cents, 0), received.reduce((sum, p) => sum + p.amount_cents, 0) - kept))
    paid.push(...real.map((p) => ({ id: p.id, method: p.method, processor: !!p.stripe_payment_intent_id || !!p.stripe_invoice_id || !!p.gocardless_payment_id })))
  }
  if (cents > 0 && paid.length) {
    const { data: facturas } = await supabase.from('facturas').select('number').in('payment_id', paid.map((p) => p.id)).is('annulled_at', null).neq('kind', 'rectificativa')
    money.value = { cents, count: paid.length, method: paid[0]!.method, facturaNumbers: (facturas ?? []).map((f) => f.number), processor: paid.some((p) => p.processor) }
    if (money.value.processor) choice.value = 'refunded'
  }
  loading.value = false
}
onMounted(load)

const paidText = computed(() => {
  const m = money.value
  if (!m) return ''
  const how = paidWithPhrase(m.method, labelFor(m.method), t)
  return m.count === 1
    ? t(`The visit has a payment of ${formatMoney(m.cents)} ${how}. What happened to it?`, `La visita tiene un pago de ${formatMoney(m.cents)} ${how}. ¿Qué ha pasado con él?`)
    : t(`The visit has ${m.count} payments, ${formatMoney(m.cents)} in all. What happened to them?`, `La visita tiene ${m.count} pagos, ${formatMoney(m.cents)} en total. ¿Qué ha pasado con ellos?`)
})
const options = computed(() => {
  const m = money.value
  if (!m) return []
  const numbers = m.facturaNumbers.join(', ')
  return [
    ...(m.processor
      ? []
      : [
          {
            value: 'not_made',
            cy: 'outcome-not-made',
            label: t('The payment was not made', 'El pago no se hizo'),
            note: numbers ? t(`The payment is removed and factura ${numbers} annulled.`, `Se quita el pago y se anula la factura ${numbers}.`) : t('The payment is removed.', 'Se quita el pago.'),
          },
        ]),
    {
      value: 'refunded',
      cy: 'outcome-refunded',
      label: t('The money was returned', 'Se ha devuelto el dinero'),
      note: numbers
        ? t(`The refund is recorded and a rectifying factura issued for −${formatMoney(m.cents)}.`, `Se apunta la devolución y se emite una rectificativa de −${formatMoney(m.cents)}.`)
        : t('The refund is recorded.', 'Se apunta la devolución.'),
    },
    { value: 'credit', cy: 'outcome-credit', label: t('Leave it as credit', 'Dejar como saldo a favor'), note: t('The payment stays on their account for the next visit.', 'El pago se queda en su cuenta para la próxima visita.') },
  ]
})

async function save() {
  if (busy.value || loading.value) return
  busy.value = true
  error.value = ''
  const { error: e } = await supabase.rpc('mark_visit_no_show', {
    p_appointment_id: props.appointmentId,
    p_payment: choice.value,
    p_method: choice.value === 'refunded' ? method.value : undefined,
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
  <UiModal :title="t(`${firstName} did not come on ${formatShortDate(startsAt)}`, `${firstName} no vino el ${formatShortDate(startsAt)}`)" size="sm" cy="charged-no-show-dialog" :busy="busy" @close="emit('close')">
    <div class="flex flex-col gap-3.5">
      <p class="-mt-2 text-[13px] leading-normal text-ink-muted">{{ t('The visit is undone. If it used a bono session, it goes back to the bono.', 'Se deshace la visita. Si gastó una sesión de bono, vuelve al bono.') }}</p>
      <template v-if="money">
        <p class="text-[13px] leading-normal text-ink-900">{{ paidText }}</p>
        <UiRadioRows v-model="choice" :options="options" :label="t('What happened to the payment', 'Qué ha pasado con el pago')">
          <template #refunded><PatientsRefundMethodButtons v-model="method" :paid-with="money.method" /></template>
        </UiRadioRows>
      </template>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="charged-no-show-confirm" :loading="busy" :disabled="loading" @click="save">{{ t('Mark as no-show', 'Marcar «No vino»') }}</UiBtn>
    </template>
  </UiModal>
</template>
