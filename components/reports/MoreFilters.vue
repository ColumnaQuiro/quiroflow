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
// The panel hangs from the funnel's left edge; on a phone, where the funnel
// sits to the right, it moves back by whatever would run off the screen.
const panel = ref<HTMLElement | null>(null)
const left = ref(0)
watch(open, async (on) => {
  left.value = 0
  if (!on) return
  await nextTick()
  if (panel.value) left.value = Math.min(0, window.innerWidth - 16 - panel.value.getBoundingClientRect().right)
})
const tip = computed(() => (props.hint ? `${t('More filters', 'Más filtros')}: ${props.hint}` : t('More filters', 'Más filtros')))
</script>

<template>
  <div ref="root" class="relative" data-pdf-skip>
    <UiIconBtn
      icon="filter"
      size="md"
      :active="active"
      data-cy="report-more-filters"
      :aria-expanded="open"
      :label="t('More filters', 'Más filtros')"
      :data-tip="open ? '' : tip"
      @click="open = !open"
    />
    <div v-if="open" ref="panel" :style="{ left: `${left}px` }" class="absolute top-[calc(100%+6px)] z-30 flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-card border border-line bg-surface p-2 shadow-popover" data-cy="report-more-filters-panel">
      <slot />
    </div>
  </div>
</template>
