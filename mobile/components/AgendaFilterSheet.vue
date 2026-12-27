<script setup lang="ts">
// The agenda's filter, as the web's toolbar funnel (6 Dec 2026): the day's
// counters, one at a time. "No vino" is in the gear's «Qué citas se ven»
// since 14 Dec, as on the web.
defineProps<{ counters: { key: string; label: string; n: number }[]; active: string | null; total: number }>()
const emit = defineEmits<{ pick: [key: string | null]; close: [] }>()
const t = useT()
const row = 'flex min-h-12 w-full items-center gap-3 border-b border-line-row px-4 text-left text-[14.5px]'
</script>

<template>
  <AppSheet framed :width="400" cy="agenda-filter-sheet" class="pb-[max(env(safe-area-inset-bottom),1rem)]" :label="t('Filter visits', 'Filtrar citas')" @close="emit('close')">
    <p class="px-4 pb-2 pt-1 text-[17px] font-semibold text-ink-900">{{ t('Filter visits', 'Filtrar citas') }}</p>
    <button type="button" role="menuitemradio" :aria-checked="!active" :class="[row, !active ? 'text-brand-text' : 'text-ink-900']" data-cy="agenda-filter-all" @click="emit('pick', null)">
      <span class="flex-1">{{ t('All visits', 'Todas las citas') }}</span>
      <span class="tabular-nums text-[13px] text-ink-muted">{{ total }}</span>
    </button>
    <button v-for="c in counters" :key="c.key" type="button" role="menuitemradio" :aria-checked="active === c.key" :class="[row, active === c.key ? 'bg-brand-tint text-brand-text' : 'text-ink-900']" :data-cy="`agenda-counter-${c.key}`" @click="emit('pick', c.key)">
      <span class="flex-1">{{ c.label }}</span>
      <span class="tabular-nums text-[13px]" :class="active === c.key ? '' : 'text-ink-muted'">{{ c.n }}</span>
    </button>
  </AppSheet>
</template>
