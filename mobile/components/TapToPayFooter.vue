<script setup lang="ts">
// Above the checkout sheet's button (components/VisitCheckoutSheet.vue): what
// Tap to Pay is doing -- setting up, preparing, waiting for the card,
// processing, approved (Tap to Pay on iPhone App Requirements 3.9.1,
// 5.7-5.9) -- and, after a card that was not approved, a receipt of it for
// the patient (5.10). Why picking it did not work shows here too.
const props = defineProps<{ tap: ReturnType<typeof useCheckoutTapToPay> }>()
const t = useT()
const tap = props.tap
</script>

<template>
  <div v-if="tap.status.value" class="flex items-center gap-2 px-1 pb-2" role="status" data-cy="tap-to-pay-status">
    <div class="min-w-0 flex-1">
      <p class="text-[14px] text-ink-900">{{ tap.status.value }}</p>
      <TapToPayProgress v-if="tap.preparing.value" :value="tap.configuring.value" :label="t('Preparing Tap to Pay…', 'Preparando Tap to Pay…')" class="mt-2" />
    </div>
    <button v-if="tap.waiting.value" type="button" class="h-11 shrink-0 px-2 text-[14px] text-ink-600" @click="tap.cancel()">{{ t('Cancel', 'Cancelar') }}</button>
  </div>
  <div v-else-if="tap.hint.value || tap.notApproved.value" class="flex items-center gap-2 px-1 pb-2" role="status" data-cy="tap-to-pay-hint">
    <p class="min-w-0 flex-1 text-[13px] text-ink-900">{{ tap.hint.value }}</p>
    <button
      v-if="tap.notApproved.value"
      type="button"
      class="h-11 shrink-0 px-2 text-[14px] text-ink-700 underline decoration-line-control underline-offset-4 disabled:opacity-50"
      :disabled="tap.sendingReceipt.value"
      data-cy="tap-to-pay-declined-receipt"
      @click="tap.sendNotApprovedReceipt()"
    >
      {{ tap.sendingReceipt.value ? t('Sending…', 'Enviando…') : t('Send the patient a receipt', 'Enviar recibo al paciente') }}
    </button>
  </div>
</template>
