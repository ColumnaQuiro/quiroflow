<script setup lang="ts">
import type { DraftScheduleItem } from '../../utils/exerciseSchedule'
import type { PickableExercise } from '../../utils/exerciseLibrary'
import type { UiMenuItemDef } from '../ui/Menu.vue'

// One exercise with its dose, as it is edited everywhere a dose is set: a
// programme, a step of a schedule, and assigning on a patient's record.
// Picture, name, sets × reps and how often in a line; the note, "progressive",
// the order and taking it out are in the ⋯.
const props = defineProps<{
  exercise: PickableExercise | null | undefined
  /** data-cy prefix: `${cy}`, `${cy}-sets`, `-reps`, `-frequency`, `-notes`, `-menu`. */
  cy: string
  /** With a handle to drag, and up / down in the menu. */
  sortable?: boolean
  first?: boolean
  last?: boolean
  /** The only one there is: it cannot be taken out. */
  fixed?: boolean
}>()
// The row's own object, edited in place by the form that holds the list.
const item = defineModel<DraftScheduleItem>('item', { required: true })
const emit = defineEmits<{ remove: []; move: [by: 1 | -1]; grab: []; drop: [] }>()

const t = useT()
const frequencies = computed(() => [t('Daily', 'A diario'), t('Twice a day', 'Dos veces al día'), t('Every other day', 'Cada dos días'), t('3 times a week', '3 veces por semana'), t('Once a week', 'Una vez por semana')])
const listId = useId()
const noteOpen = ref(!!item.value.notes)
const noteInput = ref<{ focus: () => void } | null>(null)
function toggleNote() {
  if (noteOpen.value) item.value.notes = ''
  noteOpen.value = !noteOpen.value
  if (noteOpen.value) nextTick(() => noteInput.value?.focus())
}
const name = computed(() => props.exercise?.name ?? '?')
const menu = computed<UiMenuItemDef[]>(() => [
  {
    label: item.value.progressive ? t('With sets and reps', 'Con series y repeticiones') : t('Progressive, no fixed number', 'Progresivo, sin número fijo'),
    action: () => void (item.value.progressive = !item.value.progressive),
    cy: `${props.cy}-progressive`,
  },
  { label: noteOpen.value ? t('Remove the note', 'Quitar la nota') : t('Add a note', 'Añadir una nota'), action: toggleNote, cy: `${props.cy}-note` },
  ...(props.sortable && !props.first ? [{ label: t('Move up', 'Subir'), action: () => emit('move', -1) }] : []),
  ...(props.sortable && !props.last ? [{ label: t('Move down', 'Bajar'), action: () => emit('move', 1) }] : []),
  ...(props.fixed ? [] : [{ label: t('Take it out', 'Quitar'), action: () => emit('remove'), danger: true, divider: true, cy: `${props.cy}-remove` }]),
])
</script>

<template>
  <li class="border-b border-line-row py-2" :data-cy="cy">
    <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2 sm:flex-nowrap">
      <span v-if="sortable" draggable="true" class="hidden cursor-grab text-ink-faint3 hover:text-ink-muted sm:block" aria-hidden="true" @dragstart="emit('grab')" @dragend="emit('drop')">
        <svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor"><circle cx="1.5" cy="1.5" r="1" /><circle cx="6.5" cy="1.5" r="1" /><circle cx="1.5" cy="6" r="1" /><circle cx="6.5" cy="6" r="1" /><circle cx="1.5" cy="10.5" r="1" /><circle cx="6.5" cy="10.5" r="1" /></svg>
      </span>
      <ExercisesThumb :exercise="exercise" class="h-[27px] w-12" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[13px] text-ink-900" :data-cy="`${cy}-name`">{{ name }}</span>
        <span v-if="exercise?.archived_at" class="block text-[12px] text-ink-muted">{{ t('archived', 'archivado') }}</span>
      </span>
      <span class="order-last flex w-full items-center gap-2 pl-[58px] sm:order-none sm:w-auto sm:pl-0">
        <span v-if="item.progressive" class="w-[168px] text-[13px] text-ink-muted">{{ t('Progressive', 'Progresivo') }}</span>
        <template v-else>
          <UiInput v-model="item.sets" size="sm" inputmode="numeric" class="w-11 text-center" :aria-label="t(`Sets of ${name}`, `Series de ${name}`)" :data-cy="`${cy}-sets`" />
          <span class="text-[12px] text-ink-muted" aria-hidden="true">×</span>
          <UiInput v-model="item.reps" size="sm" class="w-[86px] sm:w-[100px]" :aria-label="t(`Reps or time of ${name}`, `Repeticiones o tiempo de ${name}`)" :data-cy="`${cy}-reps`" />
        </template>
        <UiInput v-model="item.frequency" size="sm" :list="listId" class="min-w-0 flex-1 sm:w-[150px] sm:flex-none" :placeholder="t('How often', 'Frecuencia')" :aria-label="t(`How often ${name}`, `Frecuencia de ${name}`)" :data-cy="`${cy}-frequency`" />
        <datalist :id="listId"><option v-for="f in frequencies" :key="f" :value="f" /></datalist>
      </span>
      <UiMenu :name="name" :items="menu" :cy="`${cy}-menu`" />
    </div>
    <UiInput v-if="noteOpen" ref="noteInput" v-model="item.notes" size="sm" maxlength="500" class="ml-[58px] mt-2 w-[calc(100%-58px)]" :placeholder="t('Note for the patient', 'Nota para el paciente')" :aria-label="t(`Note for ${name}`, `Nota de ${name}`)" :data-cy="`${cy}-notes`" />
  </li>
</template>
