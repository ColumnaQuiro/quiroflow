<script setup lang="ts">
// A panel that slides in from the right over a settings page (canvas 3:
// one message's settings, «Configurar a mano»). 560px on a desktop, the
// whole screen on a phone. What is in it saves as it changes, like the page
// under it, so it has a close button and nothing else to confirm.
//
// Focus is kept inside while it is open and Escape closes it (useFocusTrap);
// a click on the dimmed page behind closes it too.
const props = defineProps<{ title: string; cy?: string }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
const titleId = `panel-${Math.random().toString(36).slice(2, 9)}`
onMounted(() => panel.value?.focus())
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-40 bg-scrim/10" aria-hidden="true" @click="emit('close')" />
    <aside
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      :data-cy="props.cy"
      class="fixed inset-y-0 right-0 z-50 flex w-full flex-col overflow-y-auto border-l border-line bg-surface shadow-popover outline-none sm:w-[560px]"
    >
      <div class="sticky top-0 z-10 flex items-center gap-3 bg-surface px-6 pb-3 pt-5 sm:px-7">
        <h2 :id="titleId" class="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink-900">{{ props.title }}</h2>
        <slot name="actions" />
        <button
          type="button"
          data-cy="side-panel-close"
          class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
          :aria-label="t('Close', 'Cerrar')"
          :title="t('Close', 'Cerrar')"
          @click="emit('close')"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div class="flex flex-1 flex-col gap-7 px-6 pb-10 pt-2 sm:px-7">
        <slot />
      </div>
    </aside>
  </Teleport>
</template>
