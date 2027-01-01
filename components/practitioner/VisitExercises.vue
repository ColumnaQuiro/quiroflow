<script setup lang="ts">
import { exerciseDoseLabel } from '../../utils/exerciseDose'
import type { AssignedExercise } from '../../composables/useStaffExercises'
import { exerciseInstructionsDraft, exerciseInstructionsFromDraft, type ExerciseInstructionsDraft } from '../../utils/exerciseInstructions'

// "Ejercicios en su app" under Plan in Mi Día's note: what the patient has on
// their app now, a line each. Tapping one changes its note or dose ("hazlo de
// pie"), keeping its ticks and telling the patient; the × takes it away.
// "+ Ejercicio" opens the record's own panel (ExercisesAssignPanel) and
// "Pauta por visitas" the history panel on Ejercicios, where schedules live
// (ExercisesStaff). Same reads and writes as the record's exercises
// (useStaffExercises), so both stay in step.
const props = defineProps<{ accountId: string; patientId: string; teamMemberId: string | null; editable: boolean }>()
const emit = defineEmits<{ plan: [] }>()
const t = useT()

const { assigned, library, loading, saving, error, assign, assignProgram, end, update } = useStaffExercises({
  accountId: () => props.accountId,
  patientId: () => props.patientId,
  teamMemberId: () => props.teamMemberId,
})

// "(de su tipo, Lumbalgia)": where they came from, when a patient type brought them.
const fromType = computed(() => [...new Set(assigned.value.map((a) => a.patient_types?.name).filter((x): x is string => !!x))].join(', '))

const adding = ref(false)
const notice = ref('')
const had = computed(() => assigned.value.map((a) => a.exercises?.id).filter((id): id is string => !!id))
function openAdd() {
  error.value = notice.value = ''
  adding.value = true
}
function closeAdd(text: string) {
  adding.value = false
  notice.value = text
}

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
  <div class="mt-1" data-cy="visit-exercises">
    <p class="flex items-center gap-1 text-[13px] text-ink-muted">
      {{ t('Exercises on their app', 'Ejercicios en su app') }}<template v-if="assigned.length"> · {{ assigned.length }}</template>
      <UiInfoTip :text="fromType ? t(`They came with their type, ${fromType}. What you change here reaches their app at once.`, `Le llegaron con su tipo, ${fromType}. Lo que cambies aquí le llega a la app al momento.`) : t('What you change here reaches their app at once.', 'Lo que cambies aquí le llega a la app al momento.')" />
    </p>
    <UiSkeleton v-if="loading" class="mt-2 h-4 w-48 rounded-ctlSm" />
    <ul v-else-if="assigned.length">
      <li v-for="a in assigned" :key="a.id" class="group flex min-h-10 items-center gap-2 border-b border-line-row text-[13px] touch:min-h-11" data-cy="visit-exercise">
        <button v-if="editable" type="button" class="min-w-0 flex-1 rounded-ctl py-2 text-left outline-none focus-visible:shadow-focus" :title="t('Edit the note or the dose', 'Editar la nota o la dosis')" :aria-label="t(`Edit ${a.exercises?.name ?? ''}`, `Editar ${a.exercises?.name ?? ''}`)" data-cy="visit-exercise-edit" @click="openEdit(a)">
          <span class="text-ink-900">{{ a.exercises?.name }}</span><span v-if="exerciseDoseLabel(a, t)" class="text-ink-muted"> · {{ exerciseDoseLabel(a, t) }}</span>
        </button>
        <span v-else class="min-w-0 flex-1 py-2"><span class="text-ink-900">{{ a.exercises?.name }}</span><span v-if="exerciseDoseLabel(a, t)" class="text-ink-muted"> · {{ exerciseDoseLabel(a, t) }}</span></span>
        <UiIconBtn v-if="editable" icon="close" class="shrink-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0" :label="t(`Take ${a.exercises?.name ?? ''} off their app`, `Quitar ${a.exercises?.name ?? ''} de su app`)" data-cy="visit-exercise-remove" @click="end(a.id)" />
      </li>
    </ul>
    <div v-if="editable" class="flex items-center gap-2.5 pt-2.5">
      <UiBtn variant="link" tone="ink" class="!no-underline" data-cy="visit-exercise-add" @click="openAdd"><span aria-hidden="true">+</span> {{ t('Exercise', 'Ejercicio') }}</UiBtn>
      <span class="h-3 w-px bg-line" aria-hidden="true" />
      <UiBtn variant="link" tone="ink" class="!no-underline" data-cy="visit-exercise-plan" @click="emit('plan')">{{ t('Schedule by visit', 'Pauta por visitas') }}</UiBtn>
    </div>
    <p v-if="error && !adding && !editing" role="alert" class="pt-2 text-[13px] text-danger-text">{{ error }}</p>
    <p v-if="notice" role="status" class="pt-2 text-[13px] text-ink-900">{{ notice }}</p>

    <ExercisesAssignPanel v-if="adding" :account-id="accountId" :team-member-id="teamMemberId" :library="library" :had="had" :saving="saving" :error="error" :assign="assign" :assign-program="assignProgram" @close="closeAdd" />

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
