<script setup lang="ts">
// A funnel and the wide panel it opens, one row per filter (the look of the
// patient list's components/patients/FilterPanel.vue, canvas «Lista de
// pacientes», B). With filters on, the icon becomes a pill with how many.
// The rows are UiFilterRow, the choices UiFilterOptions.
const props = defineProps<{
  /** What it filters: "Filter patients". */
  label: string
  /** Filters on, for the pill. */
  count: number
  /** "5 patients match", on the panel's first line. */
  matchLine: string
  /** data-cy prefix: `${cy}-toggle`, `${cy}-panel`, `${cy}-clear`. */
  cy?: string
}>()
const emit = defineEmits<{ clear: [] }>()
const t = useT()

const open = defineModel<boolean>('open', { default: false })
const root = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))
const prefix = computed(() => props.cy ?? 'filters')
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      v-if="count > 0"
      type="button"
      :data-cy="`${prefix}-toggle`"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="t(`${label}: ${count} on`, `${label}: ${count} puestos`)"
      :data-tip="label"
      class="flex h-[34px] items-center gap-1.5 rounded-pill pl-2.5 pr-3 text-[13px] tabular-nums text-ink-900 outline-none focus-visible:shadow-focus touch:h-11"
      :class="open ? 'bg-line-divider' : 'bg-chip-bg2 hover:bg-line-divider'"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
      {{ count }}
    </button>
    <UiIconBtn v-else icon="filter" size="md" :label="label" :data-cy="`${prefix}-toggle`" :aria-expanded="open" aria-haspopup="dialog" :data-tip="label" @click="open = !open" />

    <section
      v-if="open"
      role="dialog"
      :aria-label="label"
      :data-cy="`${prefix}-panel`"
      class="absolute left-0 top-[calc(100%+6px)] z-40 flex max-h-[min(720px,calc(100vh-220px))] w-[620px] max-w-[calc(100vw-2rem)] flex-col rounded-card border border-line bg-surface text-[13px] text-ink-800 shadow-popover max-sm:-left-2"
    >
      <p class="shrink-0 border-b border-line-divider px-5 py-2.5 text-right text-[12.5px] tabular-nums text-ink-muted" aria-live="polite">{{ matchLine }}</p>
      <div class="min-h-0 flex-1 overflow-y-auto px-5 [&>*:last-child]:border-b-0"><slot /></div>
      <div class="shrink-0 border-t border-line-divider px-5 py-2.5">
        <UiBtn variant="link" tone="muted" :data-cy="`${prefix}-clear`" :disabled="count === 0" @click="emit('clear')">{{ t('Clear all', 'Quitar todo') }}</UiBtn>
      </div>
    </section>
  </div>
</template>
