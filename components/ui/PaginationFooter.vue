<script setup lang="ts">
// Shared visual shell for every paginated table's footer -- patients and
// recalls independently grew their own Previous/Next bar (recalls later
// added numbered page buttons, patients never did), so the two looked and
// behaved differently even though both are "a table with pages." Each
// caller still computes its own `hasNext`/`hasPrev` (patients has an exact
// total; recalls only knows "is there a next page" -- see its own comments on
// why), this component only owns how that state renders.
//
// Since the «lujo y simplicidad» pass (7 Dec 2026) it is the summary on the
// left and two icon buttons, ‹ and ›, named on hover -- no grey band, no row
// of numbered buttons. `visiblePages` is still accepted from callers that
// pass it, and no longer drawn.
defineProps<{
  page: number
  visiblePages?: number[]
  hasPrev: boolean
  hasNext: boolean
  summary: string
}>()
const emit = defineEmits<{ goToPage: [page: number] }>()
const t = useT()
const btn =
  'flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent touch:h-11 touch:w-11'
</script>

<template>
  <div class="flex items-center gap-1 px-1 py-1.5 text-[12.5px] text-ink-muted2" data-cy="pagination">
    <span class="flex-1 tabular-nums">{{ summary }}</span>
    <button
      type="button"
      :disabled="!hasPrev"
      :aria-label="t('Previous page', 'Página anterior')"
      :data-tip="t('Previous', 'Anterior')"
      data-cy="pagination-prev"
      :class="btn"
      @click="emit('goToPage', page - 1)"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <button
      type="button"
      :disabled="!hasNext"
      :aria-label="t('Next page', 'Página siguiente')"
      :data-tip="t('Next', 'Siguiente')"
      data-cy="pagination-next"
      :class="btn"
      @click="emit('goToPage', page + 1)"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
  </div>
</template>
