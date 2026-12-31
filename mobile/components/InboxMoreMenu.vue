<script setup lang="ts">
// The Inbox list's «···»: choosing several conversations and the filters,
// beside the search. How many filters are on shows on the button itself.
defineProps<{ filters: number }>()
const emit = defineEmits<{ select: []; filters: [] }>()
const t = useT()
const open = ref(false)
// Drawn over the whole app, under the button: inside the Inbox's folding head
// it would be cut where the head ends (composables/useFoldingHead.ts).
const button = ref<HTMLElement | null>(null)
const at = ref({ top: '0px', right: '0px' })
watch(open, (now) => {
  const r = now ? button.value?.getBoundingClientRect() : null
  if (r) at.value = { top: `${r.bottom + 4}px`, right: `${window.innerWidth - r.right}px` }
}, { flush: 'sync' })
function pick(run: () => void) {
  open.value = false
  run()
}
const item = 'flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle'
</script>

<template>
  <div class="relative shrink-0">
    <button ref="button" type="button" class="relative flex h-11 w-11 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :class="open ? 'bg-surface-subtle' : ''" aria-haspopup="menu" :aria-expanded="open" :aria-label="filters ? t(`More options. Filters, ${filters} on`, `Más opciones. Filtros, ${filters} activos`) : t('More options', 'Más opciones')" data-cy="inbox-more" @click="open = !open">
      <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
      <span v-if="filters" class="absolute right-0.5 top-0.5 text-[11px] font-semibold tabular-nums text-brand-text" aria-hidden="true">{{ filters }}</span>
    </button>
    <Teleport v-if="open" to="body">
      <div class="fixed inset-0 z-[60]" aria-hidden="true" @click="open = false" />
      <div role="menu" class="fixed z-[61] w-64 overflow-hidden rounded-card border border-line bg-surface py-1 shadow-popover" :style="at">
        <button type="button" role="menuitem" :class="item" data-cy="inbox-select" @click="pick(() => emit('select'))">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-700" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="5" /><path d="M8.5 12.2l2.4 2.4 4.6-5" /></svg>
          {{ t('Select', 'Seleccionar') }}
        </button>
        <button type="button" role="menuitem" :class="item" data-cy="inbox-filters-open" @click="pick(() => emit('filters'))">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="shrink-0 text-ink-700" aria-hidden="true"><path d="M3 5.5h14M5.5 10h9M8 14.5h4" /></svg>
          <span class="flex-1">{{ t('Filters', 'Filtros') }}</span>
          <span v-if="filters" class="text-[13px] tabular-nums text-ink-muted">{{ filters }}</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>
