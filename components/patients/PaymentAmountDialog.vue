<script setup lang="ts">
// Correcting the amount of a payment typed in wrongly -- 50 recorded, 40
// taken -- from the patient's ledger (AccountLedger). correct_payment_amount()
// changes the payment and, when a factura was issued for it, issues a
// rectificativa for the difference naming it. The factura itself is never
// edited: a fiscal record is corrected by another one, so the reason is
// required -- it is printed on the rectificativa.
// Every amount here is above zero (only such payments can be corrected).
import { formatMoney as money } from '~/utils/money'

const props = defineProps<{ currentCents: number }>()
const emit = defineEmits<{ save: [payload: { amountCents: number; reason: string }]; close: [] }>()

const t = useT()
const value = ref((props.currentCents / 100).toFixed(2))
const reason = ref('')

const cents = computed(() => {
  const n = Number(String(value.value).replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) : NaN
})
const valid = computed(() => cents.value > 0 && cents.value !== props.currentCents && reason.value.trim().length > 0)

function save() {
  if (!valid.value) return
  emit('save', { amountCents: cents.value, reason: reason.value.trim() })
}
</script>

<template>
  <UiModal :title="t('Correct payment amount', 'Corregir importe del pago')" size="sm" cy="payment-amount-modal" @close="emit('close')">
    <div class="flex flex-col gap-4">
      <p class="text-[13px] leading-snug text-ink-muted">
        {{
          t(
            'For a payment recorded with the wrong amount. If a factura was issued for it, a rectifying factura is issued for the difference; the original factura does not change. If money went back to the patient, record a refund instead.',
            'Para un pago registrado con un importe equivocado. Si se emitió factura, se emite una factura rectificativa por la diferencia; la factura original no cambia. Si se devolvió dinero al paciente, registra un reembolso.',
          )
        }}
      </p>
      <UiField :label="t(`Amount actually received (recorded: ${money(currentCents)})`, `Importe cobrado de verdad (registrado: ${money(currentCents)})`)">
        <UiInput v-model="value" type="number" min="0.01" step="0.01" data-cy="payment-amount-input" data-autofocus class="w-32" />
      </UiField>
      <UiField :label="t('Reason (on the rectifying factura)', 'Motivo (aparece en la rectificativa)')">
        <UiInput v-model="reason" type="text" maxlength="200" data-cy="payment-amount-reason" :placeholder="t('e.g. typed 50 instead of 40', 'p. ej. se registró 50 en vez de 40')" />
      </UiField>
      <p v-if="cents > 0 && cents !== currentCents" class="text-[13px] text-ink-muted">
        {{
          t(
            `Difference: ${cents > currentCents ? '+' : '−'}${money(Math.abs(cents - currentCents))}`,
            `Diferencia: ${cents > currentCents ? '+' : '−'}${money(Math.abs(cents - currentCents))}`,
          )
        }}
      </p>
    </div>
    <template #footer>
      <UiBtn @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="payment-amount-save" :disabled="!valid" @click="save">{{ t('Correct amount', 'Corregir importe') }}</UiBtn>
    </template>
  </UiModal>
</template>
