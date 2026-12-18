<script setup lang="ts">
// Changing the method of a payment recorded with the wrong one, from the
// patient's ledger (AccountLedger). The amount, date and receipt stay as they
// are; the ledger saves the change (changePaymentMethod).
const props = defineProps<{ current: string }>()
const emit = defineEmits<{ save: [method: string]; close: [] }>()

const t = useT()
const { methods: paymentMethods, ensureLoaded } = usePaymentMethods()
ensureLoaded()

const choice = ref(props.current)
function save() {
  if (!choice.value || choice.value === props.current) return
  emit('save', choice.value)
}

const fieldId = useId()
const titleId = useId()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
</script>

<template>
  <div class="fixed inset-0 z-20 flex items-center justify-center bg-scrim/40 p-4" v-backdrop-close="() => emit('close')">
    <div ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" class="max-h-full w-full max-w-sm overflow-y-auto rounded-card border border-line bg-surface p-4 shadow-popover" data-cy="payment-method-modal">
      <p :id="titleId" class="text-[13.5px] font-semibold text-ink-700">{{ t('Change payment method', 'Cambiar método de pago') }}</p>
      <p class="mt-1 text-[12px] text-ink-faint">
        {{
          t(
            'For a payment recorded with the wrong method. The amount, date and receipt stay as they are; the change is logged with your name.',
            'Para un pago registrado con el método equivocado. El importe, la fecha y el recibo no cambian; el cambio queda registrado con tu nombre.',
          )
        }}
      </p>
      <div class="mt-3">
        <label :for="`${fieldId}-choice`" class="block text-[11px] text-ink-muted">{{ t('Paid with', 'Pagado con') }}</label>
        <select :id="`${fieldId}-choice`" v-model="choice" data-cy="payment-method-select" class="bg-surface mt-0.5 w-full rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]">
          <option v-if="!paymentMethods.some((m) => m.key === current)" :value="current" disabled>{{ current }}</option>
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
        </select>
      </div>
      <div class="mt-4 flex items-center justify-end gap-2">
        <button type="button" class="text-[12.5px] text-ink-faint hover:text-ink-muted" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</button>
        <UiBtn variant="primary" size="sm" data-cy="payment-method-save" :disabled="!choice || choice === current" @click="save">
          {{ t('Save', 'Guardar') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
