<script setup lang="ts">
// Draws useConfirm()'s question on the web, mounted once in app.vue. The
// mobile app draws the same state with its own AppConfirmHost.
const { current, answer } = useConfirm()
const t = useT()
const text = ref('')
const inputEl = ref<HTMLInputElement | null>(null)
// UiConfirmDialog focuses its safe button on arrival; a question that asks
// for text moves focus on to the field instead.
watch(current, (req) => {
  text.value = req?.input?.value ?? ''
  if (req?.input) nextTick(() => inputEl.value?.focus())
}, { flush: 'post' })
function confirm() {
  if (current.value?.input && !text.value.trim()) return
  answer(true, current.value?.input ? text.value.trim() : undefined)
}
</script>

<template>
  <UiConfirmDialog
    v-if="current"
    :title="current.title"
    :confirm-label="current.confirmLabel"
    :cancel-label="current.cancelLabel || t('Cancel', 'Cancelar')"
    :tone="current.danger ? 'danger' : 'neutral'"
    :disabled="!!current.input && !text.trim()"
    data-cy="confirm-host"
    @confirm="confirm"
    @cancel="answer(false)"
  >
    <p v-if="current.body" class="whitespace-pre-line text-[14px] leading-relaxed text-ink-muted">{{ current.body }}</p>
    <label v-if="current.input" class="flex flex-col gap-1.5 text-[13px] text-ink-700">
      <span v-if="current.input.label">{{ current.input.label }}</span>
      <input
        ref="inputEl"
        v-model="text"
        :type="current.input.type ?? 'text'"
        :placeholder="current.input.placeholder"
        data-cy="confirm-host-input"
        autocomplete="off"
        class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        @keydown.enter.prevent="confirm"
      />
    </label>
  </UiConfirmDialog>
</template>
