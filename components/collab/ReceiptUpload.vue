<script setup lang="ts">
// «Subir»: a file picker drawn as a link, with how far the file has gone.
const props = defineProps<{ paymentIds: string[]; patientId: string | null }>()
const emit = defineEmits<{ done: [] }>()
const t = useT()
const { showToast } = useToast()
const { attach, progress } = usePaymentReceipts()
async function onChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const why = await attach(props.paymentIds, props.patientId, file)
  if (why) showToast(why, 'error')
  else emit('done')
}
</script>

<template>
  <span v-if="progress !== null" class="shrink-0 text-[13px] tabular-nums text-ink-muted" role="status">{{ progress }}%</span>
  <label v-else class="inline-flex shrink-0 cursor-pointer items-center rounded-ctlSm text-[13.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] focus-within:shadow-focus hover:text-ink-900 touch:min-h-[44px]">
    {{ t('Upload', 'Subir') }}
    <input type="file" class="sr-only" :accept="RECEIPT_ACCEPT" data-cy="receipt-upload" @change="onChange" />
  </label>
</template>
