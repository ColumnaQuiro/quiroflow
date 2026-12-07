<script setup lang="ts">
// The funnel («Más filtros») on a report's tool row: whatever narrows the
// report beyond its period and practitioner -- the clinic, a channel, a
// stage. Only drawn by a report that has such a filter, and grey when one of
// them is not on its default, so a narrowed report never looks like the
// whole clinic's.
const props = defineProps<{
  /** Something inside is set away from its default. */
  active?: boolean
  /** Named on hover: "More filters: clinic, channel". */
  hint?: string
}>()
const t = useT()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)
const tip = computed(() => (props.hint ? `${t('More filters', 'Más filtros')}: ${props.hint}` : t('More filters', 'Más filtros')))
</script>

<template>
  <div ref="root" class="relative" data-pdf-skip>
    <button
      type="button"
      data-cy="report-more-filters"
      :aria-expanded="open"
      :aria-label="t('More filters', 'Más filtros')"
      :data-tip="open ? '' : tip"
      class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-600 outline-none transition-colors hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11"
      :class="active ? 'bg-chip-bg2 text-ink-900' : ''"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3h11L9.2 8.2v4.3l-2.4 1V8.2z" /></svg>
    </button>
    <div v-if="open" class="absolute left-0 top-[calc(100%+6px)] z-30 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-card border border-line bg-surface p-2 shadow-popover" data-cy="report-more-filters-panel">
      <slot />
    </div>
  </div>
</template>
