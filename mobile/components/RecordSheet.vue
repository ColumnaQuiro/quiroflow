<script setup lang="ts">
// The sheets of the patient's record: AppSheet framed, with a title and a
// close at the top, what it holds scrolling under them, and its buttons held
// at the bottom above the home indicator. In <body>, so a sheet opened from
// inside a scrolling tab is not drawn under what surrounds it.
defineOptions({ inheritAttrs: false })
withDefaults(
  defineProps<{ title: string; sub?: string; cy?: string; tall?: boolean; stacked?: boolean; as?: 'div' | 'form'; width?: 480 | 520 | 640 }>(),
  { sub: undefined, cy: undefined, tall: false, stacked: false, as: 'div', width: 480 },
)
const emit = defineEmits<{ close: [] }>()
const t = useT()
// The keyboard covers the screen without shortening it (capacitor.config.ts),
// so what sits at the bottom clears it.
const { keyboardHeight } = useKeyboardInset()
const clear = (px: string) => ({ paddingBottom: keyboardHeight.value ? `${keyboardHeight.value + 12}px` : `max(env(safe-area-inset-bottom), ${px})` })
</script>

<template>
  <Teleport to="body">
    <AppSheet v-bind="$attrs" :label="title" framed no-swipe-back :tall="tall" :stacked="stacked" :as="as" :width="width" :cy="cy" @close="emit('close')">
      <div class="flex shrink-0 items-start gap-2 pl-5 pr-2">
        <div class="min-w-0 flex-1 pb-1 pt-2">
          <h2 class="break-words text-[18px] font-semibold leading-tight tracking-[-0.01em] text-ink-900">{{ title }}</h2>
          <p v-if="sub" class="pt-0.5 text-[13px] text-ink-muted">{{ sub }}</p>
        </div>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" data-cy="record-sheet-close" @click="emit('close')">
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
        </button>
      </div>
      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-2 [&>*]:shrink-0" :style="$slots.footer ? 'padding-bottom: 1rem' : clear('1.25rem')">
        <slot />
      </div>
      <div v-if="$slots.footer" class="flex shrink-0 flex-col gap-2 border-t border-line-divider px-5 pt-3" :style="clear('1rem')">
        <slot name="footer" />
      </div>
      <template #after><slot name="after" /></template>
    </AppSheet>
  </Teleport>
</template>
