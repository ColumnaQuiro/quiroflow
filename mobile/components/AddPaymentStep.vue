<script setup lang="ts">
// «Añadir un pago» while it is open in the visit's sheet (VisitCheckoutSheet):
// the form in place of the visit, and the sheet's one button saving it.
const props = defineProps<{ pay: ReturnType<typeof useAddPayment> }>()
const t = useT()
const { error, saving, canSave, saveLabel, cancel, save } = props.pay
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
    <div class="flex min-h-11 items-center justify-between gap-3 pb-2 pt-3">
      <h3 class="text-[17px] font-semibold text-ink-900">{{ t('Add a payment', 'Añadir un pago') }}</h3>
      <button type="button" class="flex h-11 items-center text-[14px] text-ink-700 underline decoration-line-control underline-offset-4 disabled:opacity-50" :disabled="saving" data-cy="add-payment-back" @click="cancel()">{{ t('Back', 'Volver') }}</button>
    </div>
    <CalendarAddPaymentForm :pay="pay" touch />
  </div>
  <div class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
    <p v-if="error" role="alert" class="px-1 pb-2 text-[13px] text-ink-900" data-cy="visit-checkout-error">{{ error }}</p>
    <button type="button" class="flex h-[52px] w-full items-center justify-center rounded-[12px] bg-brand px-4 text-[16px] font-medium text-brand-on disabled:opacity-60" :disabled="!canSave" data-cy="add-payment-save" @click="save()">
      <span class="min-w-0">{{ saving ? t('One moment…', 'Un momento…') : saveLabel }}</span>
    </button>
  </div>
</template>
