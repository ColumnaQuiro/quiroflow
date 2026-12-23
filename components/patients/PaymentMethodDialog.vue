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
</script>

<template>
  <UiModal :title="t('Change payment method', 'Cambiar método de pago')" size="sm" cy="payment-method-modal" @close="emit('close')">
    <div class="flex flex-col gap-4">
      <p class="text-[13px] leading-snug text-ink-muted">
        {{
          t(
            'For a payment recorded with the wrong method. The amount, date and receipt stay as they are; the change is logged with your name.',
            'Para un pago registrado con el método equivocado. El importe, la fecha y el recibo no cambian; el cambio queda registrado con tu nombre.',
          )
        }}
      </p>
      <UiField :label="t('Paid with', 'Pagado con')">
        <UiSelect v-model="choice" data-cy="payment-method-select" data-autofocus>
          <option v-if="!paymentMethods.some((m) => m.key === current)" :value="current" disabled>{{ current }}</option>
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
        </UiSelect>
      </UiField>
    </div>
    <template #footer>
      <UiBtn @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="payment-method-save" :disabled="!choice || choice === current" @click="save">{{ t('Save', 'Guardar') }}</UiBtn>
    </template>
  </UiModal>
</template>
