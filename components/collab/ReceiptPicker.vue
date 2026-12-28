<script setup lang="ts">
// «+ Adjuntar justificante» at the checkout, web and app: a link, and once
// chosen, the file's name with a cross to take it off.
defineProps<{ file: File | null; progress: number | null; error?: string; disabled?: boolean }>()
const emit = defineEmits<{ choose: [file: File | null] }>()
const t = useT()
function onChange(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0] ?? null
  // Emptied now, so the same file can be chosen again.
  input.value = ''
  if (f) emit('choose', f)
}
</script>

<template>
  <div class="flex flex-col gap-1" data-cy="checkout-receipt">
    <div v-if="file" class="flex min-h-[28px] items-center gap-2 text-[13px] text-ink-900 touch:min-h-[44px]">
      <span class="min-w-0 flex-1 truncate" data-cy="checkout-receipt-name">{{ file.name }}</span>
      <span v-if="progress !== null" class="shrink-0 tabular-nums text-ink-muted">{{ progress }}%</span>
      <UiIconBtn v-else icon="close" :label="t('Remove the receipt', 'Quitar el justificante')" :disabled="disabled" data-cy="checkout-receipt-off" @click="emit('choose', null)" />
    </div>
    <label v-else class="inline-flex min-h-[28px] cursor-pointer items-center self-start text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] focus-within:shadow-focus hover:text-ink-900 touch:min-h-[44px]">
      {{ t('+ Attach a receipt', '+ Adjuntar justificante') }}
      <input type="file" class="sr-only" :accept="RECEIPT_ACCEPT" :disabled="disabled" data-cy="checkout-receipt-input" @change="onChange" />
    </label>
    <p v-if="error" role="alert" class="text-[12.5px] text-danger-text" data-cy="checkout-receipt-error">{{ error }}</p>
  </div>
</template>
