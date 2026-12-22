<script setup lang="ts">
import { exerciseDoseLabel } from '../../utils/exerciseDose'
import { normalizeSearchTerm } from '../../utils/searchText'
import type { AssignedExercise } from '../../composables/useStaffExercises'
import { exerciseInstructionsDraft, exerciseInstructionsFromDraft, type ExerciseInstructionsDraft } from '../../utils/exerciseInstructions'

// "Ejercicios en su app" under Plan in Mi Día's note: what the patient has
// on their app now, each with × to take it away, "+ Añadir ejercicio" (a
// small window: the clinic's library, sets and reps) and "o una pauta",
// which opens the history panel on Ejercicios where programmes and schedules
// by visit live (ExercisesStaff). Tapping an exercise's name changes its note
// or dose ("hazlo de pie"), keeping its ticks and telling the patient. Same
// reads and writes as the record's exercises (useStaffExercises), so both
// stay in step.
const props = defineProps<{ accountId: string; patientId: string; teamMemberId: string | null; editable: boolean }>()
const emit = defineEmits<{ plan: [] }>()
const t = useT()

const { assigned, library, loading, saving, error, assign, end, update } = useStaffExercises({
  accountId: () => props.accountId,
  patientId: () => props.patientId,
  teamMemberId: () => props.teamMemberId,
})

// "(de su tipo, Lumbalgia)": where they came from, when a patient type brought them.
const fromType = computed(() => [...new Set(assigned.value.map((a) => a.patient_types?.name).filter((x): x is string => !!x))].join(', '))

const adding = ref(false)
const query = ref('')
const pickedId = ref<string | null>(null)
const sets = ref('')
const reps = ref('')
const had = computed(() => new Set(assigned.value.map((a) => a.exercises?.id).filter(Boolean)))
const matches = computed(() => {
  const q = normalizeSearchTerm(query.value.trim())
  return library.value.filter((e) => !had.value.has(e.id) && (!q || normalizeSearchTerm(e.name).includes(q))).slice(0, 8)
})
function openAdd() {
  query.value = ''
  pickedId.value = null
  sets.value = ''
  reps.value = ''
  adding.value = true
}
async function confirmAdd() {
  if (!pickedId.value) return
  const n = Number.parseInt(sets.value, 10)
  const ok = await assign({ exerciseId: pickedId.value, sets: Number.isFinite(n) && n > 0 ? n : null, reps: reps.value.trim() || null, frequency: null, notes: null })
  if (ok) adding.value = false
}
const searchId = useId()

const editing = ref<AssignedExercise | null>(null)
const editDraft = ref<ExerciseInstructionsDraft>({ notes: '', sets: '', reps: '', frequency: '', progressive: false })
function openEdit(a: AssignedExercise) {
  error.value = ''
  editDraft.value = exerciseInstructionsDraft(a)
  editing.value = a
}
async function confirmEdit() {
  if (!editing.value) return
  if (await update(editing.value.id, exerciseInstructionsFromDraft(editDraft.value))) editing.value = null
}
</script>

<template>
  <div class="mt-0.5 flex flex-wrap items-center gap-1.5" data-cy="visit-exercises">
    <span class="mr-1 text-[12.5px] text-ink-muted2">
      {{ t('Exercises on their app', 'Ejercicios en su app') }}<template v-if="fromType"> <span class="text-ink-faint">{{ t(`(from their type, ${fromType})`, `(de su tipo, ${fromType})`) }}</span></template>:
    </span>
    <span v-if="loading" class="text-[12.5px] text-ink-faint">…</span>
    <template v-else>
      <span v-if="!assigned.length" class="text-[12.5px] text-ink-faint">{{ t('none', 'ninguno') }}</span>
      <span
        v-for="a in assigned"
        :key="a.id"
        class="inline-flex h-[30px] min-w-0 max-w-full items-center gap-1 rounded-pill bg-surface-subtle pl-3 pr-1 text-[12.5px] text-ink-800"
        data-cy="visit-exercise"
      >
        <button
          v-if="editable"
          type="button"
          class="min-w-0 truncate text-left hover:text-ink-900 hover:underline hover:decoration-line-control hover:underline-offset-[3px]"
          :title="t('Edit the note or the dose', 'Editar la nota o la dosis')"
          :aria-label="t(`Edit ${a.exercises?.name ?? ''}`, `Editar ${a.exercises?.name ?? ''}`)"
          data-cy="visit-exercise-edit"
          @click="openEdit(a)"
        >{{ a.exercises?.name }}<template v-if="exerciseDoseLabel(a, t)"> · {{ exerciseDoseLabel(a, t) }}</template></button>
        <span v-else class="min-w-0 truncate">{{ a.exercises?.name }}<template v-if="exerciseDoseLabel(a, t)"> · {{ exerciseDoseLabel(a, t) }}</template></span>
        <button
          v-if="editable"
          type="button"
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted2 hover:bg-surface-subtle2 hover:text-ink-900"
          :title="t('Take it off their app', 'Quitarlo de su app')"
          :aria-label="t(`Take ${a.exercises?.name ?? ''} off their app`, `Quitar ${a.exercises?.name ?? ''} de su app`)"
          data-cy="visit-exercise-remove"
          @click="end(a.id)"
        >
          <svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke-linecap="round" /></svg>
        </button>
      </span>
    </template>
    <template v-if="editable">
      <button type="button" class="ml-1 text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="visit-exercise-add" @click="openAdd">{{ t('+ Add exercise', '+ Añadir ejercicio') }}</button>
      <button type="button" class="text-[12.5px] text-ink-muted2 underline decoration-line-control underline-offset-[3px] hover:text-ink-900" data-cy="visit-exercise-plan" @click="emit('plan')">{{ t('or a programme', 'o una pauta') }}</button>
    </template>
    <p v-if="error && !adding && !editing" role="alert" class="w-full text-[12.5px] text-ink-900">{{ error }}</p>

    <UiConfirmDialog
      v-if="adding"
      :title="t('Add an exercise', 'Añadir un ejercicio')"
      :confirm-label="saving ? t('Adding…', 'Añadiendo…') : t('Add', 'Añadir')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="saving"
      :disabled="!pickedId"
      @confirm="confirmAdd"
      @cancel="adding = false"
    >
      <label :for="searchId" class="sr-only">{{ t('Search the library', 'Buscar en la biblioteca') }}</label>
      <input
        :id="searchId"
        v-model="query"
        type="search"
        :placeholder="t('Search the library', 'Buscar en la biblioteca')"
        class="h-9 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand touch:h-11"
        data-cy="visit-exercise-search"
      />
      <ul class="flex max-h-[240px] flex-col overflow-y-auto">
        <li v-for="e in matches" :key="e.id">
          <button
            type="button"
            class="flex w-full items-center rounded-ctlSm px-2.5 py-2 text-left text-[13.5px]"
            :class="pickedId === e.id ? 'bg-brand-tint text-brand-text' : 'text-ink-800 hover:bg-surface-subtle'"
            :aria-pressed="pickedId === e.id"
            data-cy="visit-exercise-option"
            @click="pickedId = e.id"
          >{{ e.name }}</button>
        </li>
        <li v-if="!matches.length" class="px-2.5 py-2 text-[13px] text-ink-muted2">{{ t('Nothing in the library matches.', 'Nada de la biblioteca coincide.') }}</li>
      </ul>
      <div class="flex gap-3">
        <label class="flex flex-1 flex-col gap-1 text-[12.5px] text-ink-700">
          {{ t('Sets', 'Series') }}
          <input v-model="sets" inputmode="numeric" class="h-9 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none touch:h-11" data-cy="visit-exercise-sets" />
        </label>
        <label class="flex flex-1 flex-col gap-1 text-[12.5px] text-ink-700">
          {{ t('Reps', 'Repeticiones') }}
          <input v-model="reps" class="h-9 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none touch:h-11" data-cy="visit-exercise-reps" />
        </label>
      </div>
      <p v-if="error" role="alert" class="text-[12.5px] text-ink-900">{{ error }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="editing"
      :title="editing.exercises?.name ?? t('Edit the exercise', 'Editar el ejercicio')"
      :confirm-label="saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="saving"
      @confirm="confirmEdit"
      @cancel="editing = null"
    >
      <ExercisesInstructionsFields v-model="editDraft" />
      <p v-if="error" role="alert" class="text-[12.5px] text-ink-900">{{ error }}</p>
    </UiConfirmDialog>
  </div>
</template>
