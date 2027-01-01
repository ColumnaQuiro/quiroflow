<script setup lang="ts">
// What can be done with the patients ticked in Ejercicios › Pacientes: the
// patient list's dark bar (components/patients/SelectionBar.vue) with this
// section's actions on it.
const props = defineProps<{
  count: number
  /** "All N" can be offered: the whole page is ticked and more match. */
  matchingTotal: number | null
  canType: boolean
}>()
const emit = defineEmits<{ selectAll: []; assign: []; end: []; type: []; clear: [] }>()
const t = useT()
const countLabel = computed(() => (props.count === 1 ? t('1 selected', '1 seleccionado') : t(`${props.count} selected`, `${props.count} seleccionados`)))
const btn = 'flex h-[34px] shrink-0 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] text-surface outline-none hover:bg-surface/10 focus-visible:shadow-focus touch:h-11'
</script>

<template>
  <div
    role="region"
    :aria-label="t('Selected patients', 'Pacientes seleccionados')"
    data-cy="overview-bulk-bar"
    class="flex max-w-full items-center gap-1 overflow-x-auto rounded-card bg-ink-900 py-1.5 pl-4 pr-1.5 shadow-popover [scrollbar-width:none]"
  >
    <span class="shrink-0 whitespace-nowrap text-[13px] font-medium text-surface" data-cy="overview-selection-count">{{ countLabel }}</span>
    <span aria-hidden="true" class="mx-2 h-5 w-px shrink-0 bg-surface/20" />
    <button type="button" :class="btn" data-cy="overview-bulk-assign" @click="emit('assign')">{{ t('Assign exercises', 'Asignar ejercicios') }}</button>
    <button type="button" :class="btn" data-cy="overview-bulk-end" @click="emit('end')">{{ t('End exercises', 'Finalizar ejercicios') }}</button>
    <button v-if="canType" type="button" :class="btn" data-cy="overview-bulk-type" @click="emit('type')">{{ t('Patient type', 'Tipo de paciente') }}</button>
    <button v-if="matchingTotal !== null" type="button" :class="btn" class="text-surface/70" data-cy="overview-select-all-matching" @click="emit('selectAll')">{{ t(`Select all ${matchingTotal}`, `Seleccionar los ${matchingTotal}`) }}</button>
    <button type="button" :class="btn" :aria-label="t('Clear the selection', 'Deseleccionar')" :data-tip="t('Clear the selection', 'Deseleccionar')" @click="emit('clear')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M18 6 6 18M6 6l12 12" /></svg>
    </button>
  </div>
</template>
