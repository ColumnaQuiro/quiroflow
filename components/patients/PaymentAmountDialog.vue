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

const fieldId = useId()
const titleId = useId()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
</script>

<template>
  <div class="fixed inset-0 z-20 flex items-center justify-center bg-scrim/40 p-4" data-cy="payment-amount-backdrop" v-backdrop-close="() => emit('close')">
    <div ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" class="max-h-full w-full max-w-sm overflow-y-auto rounded-card border border-line bg-surface p-4 shadow-popover" data-cy="payment-amount-modal">
      <p :id="titleId" class="text-[13.5px] font-semibold text-ink-700">{{ t('Correct payment amount', 'Corregir importe del pago') }}</p>
      <p class="mt-1 text-[12px] text-ink-faint">
        {{
          t(
            'For a payment recorded with the wrong amount. If a factura was issued for it, a rectifying factura is issued for the difference; the original factura does not change. If money went back to the patient, record a refund instead.',
            'Para un pago registrado con un importe equivocado. Si se emitió factura, se emite una factura rectificativa por la diferencia; la factura original no cambia. Si se devolvió dinero al paciente, registra un reembolso.',
          )
        }}
      </p>
      <div class="mt-3">
        <label :for="`${fieldId}-value`" class="block text-[11px] text-ink-muted">
          {{ t(`Amount actually received (recorded: ${money(currentCents)})`, `Importe cobrado de verdad (registrado: ${money(currentCents)})`) }}
        </label>
        <input
          :id="`${fieldId}-value`"
          v-model="value"
          type="number"
          min="0.01"
          step="0.01"
          data-cy="payment-amount-input"
          class="mt-0.5 w-32 rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]"
        />
      </div>
      <div class="mt-3">
        <label :for="`${fieldId}-reason`" class="block text-[11px] text-ink-muted">{{ t('Reason (on the rectifying factura)', 'Motivo (aparece en la rectificativa)') }}</label>
        <input
          :id="`${fieldId}-reason`"
          v-model="reason"
          type="text"
          maxlength="200"
          data-cy="payment-amount-reason"
          :placeholder="t('e.g. typed 50 instead of 40', 'p. ej. se registró 50 en vez de 40')"
          class="mt-0.5 w-full rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]"
        />
      </div>
      <p v-if="cents > 0 && cents !== currentCents" class="mt-2 text-[12px] text-ink-muted">
        {{
          t(
            `Difference: ${cents > currentCents ? '+' : '−'}${money(Math.abs(cents - currentCents))}`,
            `Diferencia: ${cents > currentCents ? '+' : '−'}${money(Math.abs(cents - currentCents))}`,
          )
        }}
      </p>
      <div class="mt-4 flex items-center justify-end gap-2">
        <button type="button" class="text-[12.5px] text-ink-faint hover:text-ink-muted" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</button>
        <UiBtn variant="primary" size="sm" data-cy="payment-amount-save" :disabled="!valid" @click="save">
          {{ t('Correct amount', 'Corregir importe') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
