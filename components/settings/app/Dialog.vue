<script setup lang="ts">
// The dialog shell of Settings › App de pacientes: a title, what goes inside,
// and the buttons at the foot. White, one hairline, the safe button first in
// the reading order; Escape and the backdrop close it, focus stays inside
// (useFocusTrap), as UiConfirmDialog does.
const props = withDefaults(defineProps<{ title: string; width?: number }>(), { width: 520 })
const emit = defineEmits<{ close: [] }>()
const t = useT()

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
const titleId = `app-dialog-${Math.random().toString(36).slice(2, 9)}`
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-4 sm:items-center" v-backdrop-close="() => emit('close')">
    <div
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      class="flex max-h-full w-full flex-col overflow-hidden rounded-card border border-line bg-surface shadow-popover"
      :style="{ maxWidth: `${props.width}px` }"
    >
      <div class="flex items-start gap-3 px-6 pb-1 pt-6">
        <h2 :id="titleId" class="flex-1 text-[18px] font-medium tracking-tightTitle text-ink-900">{{ title }}</h2>
        <button type="button" class="-mr-2 -mt-1 inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11" :aria-label="t('Close', 'Cerrar')" data-cy="app-dialog-close" @click="emit('close')">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-6 pb-2 pt-3">
        <slot />
      </div>
      <div class="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 px-6 pb-6 pt-4">
        <p v-if="$slots.note" class="mr-auto min-w-[200px] flex-1 text-[13px] leading-snug text-ink-500"><slot name="note" /></p>
        <div class="flex gap-2"><slot name="footer" /></div>
      </div>
    </div>
  </div>
</template>
