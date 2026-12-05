<script setup lang="ts">
// Moves a lead to another stage without dragging: a sheet from the bottom on
// a phone, a small dialog from sm up. Opened from a phone card's "Move" and
// from the stage in the lead drawer, which until now only named the stage --
// so a keyboard, or a finger, had no way to move a lead at all.
const props = defineProps<{
  name: string
  current: string
  stages: { key: string; title: string; count: number }[]
}>()
const emit = defineEmits<{ pick: [key: string]; close: [] }>()
const t = useT()

const panel = ref<HTMLElement | null>(null)
const currentTitle = computed(() => props.stages.find((s) => s.key === props.current)?.title ?? '')

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // The lead drawer under it closes on Escape unless someone already
  // handled the key (components/growth/LeadDrawer.vue): only this closes.
  e.preventDefault()
  emit('close')
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  nextTick(() => panel.value?.querySelector<HTMLElement>('[role=radio]:not([aria-checked=true])')?.focus())
})
onUnmounted(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="fixed inset-0 z-[60] flex items-end justify-center bg-scrim/40 sm:items-center sm:p-4" v-backdrop-close="() => emit('close')">
    <section
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Move to another stage', 'Mover a otra etapa')"
      data-test="lead-move-sheet"
      class="flex w-full flex-col rounded-t-[20px] bg-surface pb-[max(env(safe-area-inset-bottom),0.875rem)] shadow-drawer sm:max-w-sm sm:rounded-card sm:pb-3.5 sm:shadow-popover"
    >
      <div class="flex justify-center pt-2 sm:hidden" aria-hidden="true"><span class="h-1 w-9 rounded-full bg-line-controlHover" /></div>
      <div class="flex items-start justify-between gap-2 pb-2.5 pl-4 pr-2 pt-1.5 sm:pt-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Move to another stage', 'Mover a otra etapa') }}</h2>
          <p class="break-words text-[12.5px] text-ink-muted2">{{ name }} · {{ t(`now in ${currentTitle}`, `ahora en ${currentTitle}`) }}</p>
        </div>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" @click="emit('close')">
          <svg width="13" height="13" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
      </div>
      <div role="radiogroup" :aria-label="t('Stage', 'Etapa')" class="mx-4 overflow-hidden rounded-card border border-line">
        <button
          v-for="(stage, i) in stages"
          :key="stage.key"
          type="button"
          role="radio"
          :aria-checked="stage.key === current"
          :disabled="stage.key === current"
          :data-test="`lead-move-to-${stage.key}`"
          class="flex min-h-[50px] w-full items-center gap-3 px-3.5 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
          :class="[
            i < stages.length - 1 ? 'border-b border-line-divider' : '',
            stage.key === current ? 'bg-surface-subtle text-ink-muted' : stage.key === 'lost' ? 'text-danger-text hover:bg-surface-subtle' : 'text-ink-700 hover:bg-surface-subtle',
          ]"
          @click="emit('pick', stage.key)"
        >
          <span
            class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px]"
            :class="stage.key === current ? 'border-brand' : 'border-line-controlHover'"
            aria-hidden="true"
          ><span v-if="stage.key === current" class="h-2.5 w-2.5 rounded-full bg-brand" /></span>
          <span class="min-w-0 flex-1">{{ stage.title }}</span>
          <span v-if="stage.key === current" class="text-[12px]">{{ t('Current', 'Actual') }}</span>
          <span v-else class="tabular-nums text-[11.5px] text-ink-faint">{{ stage.count }}</span>
        </button>
      </div>
    </section>
  </div>
</template>
