<script setup lang="ts">
import { exerciseWeek } from '../../utils/exerciseWeek'
import { exerciseDoseLabel } from '../../utils/exerciseDose'
import type { AssignedExercise, PastExercise } from '../../composables/useStaffExercises'
import { exerciseInstructionsDraft, exerciseInstructionsFromDraft, type ExerciseInstructionsDraft } from '../../utils/exerciseInstructions'

// "Ejercicios en casa" on a patient's record, in the web app and the staff
// app: what they have been given, one line each with its picture, its dose
// and how the last week has gone (their ticks). "+ Asignar" opens
// ExercisesAssignPanel; the rest -- planning them by visit
// (ExercisesPatientSchedule), saving them as a programme for the next patient
// like them, what they did before, ending them all -- is in the ⋯.
//
// The #app slot is for whatever tells the clinician whether the patient will
// see it (the web record puts the app status there; patients without the app
// never see their exercises).
const props = defineProps<{ accountId: string; patientId: string; teamMemberId: string | null; patientName?: string | null }>()

const t = useT()
const { formatShortDate } = useDates()
const { assigned, library, loading, loadError, saving, error, load, assign, assignProgram, end, endAll, loadPast, update } = useStaffExercises({
  accountId: () => props.accountId,
  patientId: () => props.patientId,
  teamMemberId: () => props.teamMemberId,
})
// Programmes are the clinic's library: saving one needs exercises_manage.
const { can } = usePermission()
const notice = ref('')

// An exercise the patient already has: its note and dose change in place, the
// ticks stay, and the patient is told.
const editing = ref<AssignedExercise | null>(null)
const editDraft = ref<ExerciseInstructionsDraft>({ notes: '', sets: '', reps: '', frequency: '', progressive: false })
function startEdit(pe: AssignedExercise) {
  error.value = ''
  editDraft.value = exerciseInstructionsDraft(pe)
  editing.value = pe
}
async function saveEdit() {
  if (editing.value && (await update(editing.value.id, exerciseInstructionsFromDraft(editDraft.value)))) editing.value = null
}

const assigning = ref(false)
function openAssign() {
  notice.value = error.value = ''
  assigning.value = true
}
function closeAssign(text: string) {
  assigning.value = false
  notice.value = text
}
const had = computed(() => assigned.value.map((a) => a.exercises?.id).filter((id): id is string => !!id))

// "Guardar como programa": what this patient has now, with their doses.
const programs = useExercisePrograms({ accountId: () => props.accountId })
const savingAs = ref(false)
const savingProgram = ref(false)
const programName = ref('')
const programError = ref('')
async function saveAsProgram() {
  programError.value = ''
  const name = programName.value.trim()
  if (!name) {
    programError.value = t('Give the programme a name.', 'Pon un nombre al programa.')
    return
  }
  const items = assigned.value
    .filter((a) => a.exercises?.id)
    .map((a) => ({ exercise_id: a.exercises!.id, sets: a.sets, reps: a.reps, frequency: a.frequency, notes: a.notes, progressive: a.progressive }))
  savingProgram.value = true
  const result = await programs.save({ id: null, name, description: null, items })
  savingProgram.value = false
  if ('error' in result) {
    programError.value = t("Couldn't save it. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
    return
  }
  notice.value = t(`Saved as “${name}”.`, `Guardado como «${name}».`)
  savingAs.value = false
  programName.value = ''
}

// "Ver lo que hizo antes": the ones that ended.
const past = ref<PastExercise[] | null>(null)
const showPast = ref(false)
const pastFailed = ref(false)
async function openPast() {
  showPast.value = true
  past.value = null
  const rows = await loadPast()
  pastFailed.value = !rows
  past.value = rows ?? []
}

const endingAll = ref(false)
async function confirmEndAll() {
  if (await endAll()) endingAll.value = false
}

const schedule = ref<{ openNew: () => void; has: boolean } | null>(null)
const menu = computed(() => [
  ...(schedule.value?.has ? [] : [{ label: t('Schedule by visit', 'Programar por visitas'), action: () => schedule.value?.openNew(), cy: 'patient-schedule-new' }]),
  ...(assigned.value.length >= 2 && can('exercises_manage') ? [{ label: t('Save as a programme', 'Guardar como programa'), action: () => void ((savingAs.value = true), (notice.value = '')), cy: 'exercises-save-as-program' }] : []),
  { label: t('See what they did before', 'Ver lo que hizo antes'), action: openPast, cy: 'exercises-past' },
  ...(assigned.value.length ? [{ label: t('End them all', 'Finalizar todos'), action: () => void (endingAll.value = true), danger: true, divider: true, cy: 'exercises-end-all' }] : []),
])
const rowMenu = (pe: AssignedExercise) => [
  { label: t('Edit the note or the dose', 'Editar la nota o la dosis'), action: () => startEdit(pe), cy: `exercise-edit-${pe.id}` },
  { label: t('End', 'Finalizar'), action: () => void end(pe.id), danger: true, cy: `exercise-end-${pe.id}` },
]

const dose = (pe: Parameters<typeof exerciseDoseLabel>[0]) => exerciseDoseLabel(pe, t)
/** Where it came from: a patient type, or someone on the team and when. One of
 * a schedule says «Por visitas» instead. Ending one a type gave is remembered,
 * so updating the type does not put it back. */
function origin(pe: AssignedExercise): string {
  if (pe.source_type_id && pe.patient_types?.name) return t(`From the type ${pe.patient_types.name}`, `Del tipo ${pe.patient_types.name}`)
  if (pe.patient_schedule_id || !pe.team_members?.full_name) return ''
  const day = formatShortDate(pe.created_at)
  return t(`Assigned by ${pe.team_members.full_name} on ${day}`, `Asignado por ${pe.team_members.full_name} el ${day}`)
}
// Said once under the list when it is the same for all of them.
const sharedOrigin = computed(() => {
  const all = new Set(assigned.value.map(origin))
  return assigned.value.length > 1 && all.size === 1 ? [...all][0]! : ''
})
const week = (pe: AssignedExercise) => exerciseWeek(pe.patient_exercise_logs.map((l) => l.done_on))
const daysDone = (pe: AssignedExercise) => week(pe).filter((d) => d.done).length
</script>

<template>
  <section data-cy="staff-exercises">
    <div class="flex items-center gap-1">
      <h2 class="min-w-0 flex-1 text-[16px] font-medium text-ink-900">
        {{ t('Home exercises', 'Ejercicios en casa') }}<span v-if="!loading && assigned.length" class="font-normal text-ink-muted"> · {{ assigned.length }}</span>
      </h2>
      <UiBtn variant="ghost" size="sm" data-cy="exercises-assign-open" @click="openAssign"><span aria-hidden="true">+</span> {{ t('Assign', 'Asignar') }}</UiBtn>
      <UiMenu :label="t('More about their exercises', 'Más sobre sus ejercicios')" :items="menu" cy="exercises-menu" />
    </div>
    <div class="flex flex-wrap items-center gap-x-1.5 text-[13px] text-ink-muted">
      <ExercisesCareConsistency :patient-id="patientId" :followed="!!$slots.app" />
      <slot name="app" />
    </div>

    <div v-if="loading" class="mt-2"><div v-for="i in 2" :key="i" class="flex h-[60px] items-center gap-3.5 border-b border-line-row"><UiSkeleton class="h-9 w-16 rounded-ctlSm" /><UiSkeleton class="h-4 w-48 rounded-ctlSm" /></div></div>
    <p v-else-if="loadError" class="mt-2 text-[13px] text-danger-text">
      {{ t("Couldn't load them.", 'No se han podido cargar.') }}
      <UiBtn variant="link" inline class="ml-1" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>
    <ul v-else-if="assigned.length" class="mt-2">
      <li v-for="pe in assigned" :key="pe.id" class="flex min-h-[60px] items-center gap-3.5 border-b border-line-row py-2" data-cy="exercise-row">
        <ExercisesThumb :exercise="pe.exercises" class="h-9 w-16" />
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1.5">
          <div class="min-w-[180px] flex-1">
            <p class="text-[13.5px] text-ink-900">{{ pe.exercises?.name }}</p>
            <p class="text-[13px] text-ink-muted">
              <span data-cy="exercise-row-dose">{{ dose(pe) }}</span><template v-if="pe.patient_schedule_id"><template v-if="dose(pe)"> · </template><span data-cy="exercise-row-scheduled">{{ t('By visit', 'Por visitas') }}</span></template><template v-if="pe.notes"><template v-if="dose(pe) || pe.patient_schedule_id"> · </template>«<span class="whitespace-pre-line" data-cy="exercise-row-note">{{ pe.notes }}</span>»</template>
            </p>
            <p v-if="!sharedOrigin && origin(pe)" class="text-[12.5px] text-ink-muted" data-cy="exercise-row-origin">{{ origin(pe) }}</p>
          </div>
          <div class="flex items-center gap-2" :aria-label="t('Last seven days', 'Últimos siete días')">
            <span class="flex gap-[3px]" aria-hidden="true"><span v-for="d in week(pe)" :key="d.date" class="h-2.5 w-2.5 rounded-[3px]" :class="d.done ? 'bg-ink-900' : 'bg-chip-bg'" :data-done="d.done || undefined" :title="d.date" /></span>
            <span class="w-11 whitespace-nowrap text-[13px] tabular-nums text-ink-muted" data-cy="exercise-adherence">{{ t(`${daysDone(pe)} of 7`, `${daysDone(pe)} de 7`) }}</span>
          </div>
        </div>
        <UiMenu :name="pe.exercises?.name ?? ''" :items="rowMenu(pe)" cy="exercise-row-menu" />
      </li>
    </ul>
    <p v-else class="mt-1.5 text-[13px] text-ink-muted">{{ t('None assigned yet.', 'Aún no tiene ninguno.') }}</p>
    <p v-if="sharedOrigin" class="mt-2.5 text-[13px] text-ink-muted" data-cy="exercise-row-origin">{{ sharedOrigin }}</p>
    <p v-if="error && !assigning && !editing" role="alert" class="mt-2 text-[13px] text-danger-text">{{ error }}</p>
    <p v-if="notice" role="status" class="mt-2 text-[13px] text-ink-900" data-cy="exercises-notice">{{ notice }}</p>

    <!-- Kept mounted across the list's reloads, so what it just said stays on screen. -->
    <ExercisesPatientSchedule v-if="!loadError" ref="schedule" :account-id="accountId" :patient-id="patientId" :team-member-id="teamMemberId" :library="library" @changed="load" />

    <ExercisesAssignPanel v-if="assigning" :account-id="accountId" :team-member-id="teamMemberId" :patient-name="patientName" :library="library" :had="had" :saving="saving" :error="error" :assign="assign" :assign-program="assignProgram" @close="closeAssign" />

    <UiModal v-if="editing" size="md" :title="editing.exercises?.name ?? t('Edit the exercise', 'Editar el ejercicio')" :busy="saving" keep-on-backdrop cy="exercise-edit-form" @close="editing = null">
      <ExercisesInstructionsFields v-model="editDraft" />
      <p v-if="error" role="alert" class="mt-2 text-[13px] text-danger-text">{{ error }}</p>
      <template #footer>
        <UiBtn variant="ghost" :disabled="saving" @click="editing = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" :loading="saving" data-cy="exercise-edit-save" @click="saveEdit">{{ t('Save', 'Guardar') }}</UiBtn>
      </template>
    </UiModal>

    <UiModal v-if="savingAs" size="sm" :title="t('Save as a programme', 'Guardar como programa')" :busy="savingProgram" cy="exercises-program-form" @close="savingAs = false; programError = ''">
      <form id="save-as-program" @submit.prevent="saveAsProgram">
        <label class="flex flex-col gap-1.5 text-[13px] text-ink-muted" for="save-as-program-name">{{ t('Name', 'Nombre') }}<UiInput id="save-as-program-name" v-model="programName" class="w-full" :placeholder="t('e.g. Low back basics', 'p. ej. Lumbalgia básica')" data-cy="exercises-program-name" /></label>
        <p v-if="programError" role="alert" class="mt-2 text-[13px] text-danger-text">{{ programError }}</p>
      </form>
      <template #footer>
        <UiBtn variant="ghost" :disabled="savingProgram" @click="savingAs = false; programError = ''">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn type="submit" form="save-as-program" variant="primary" :loading="savingProgram" data-cy="exercises-program-save">{{ t('Save', 'Guardar') }}</UiBtn>
      </template>
    </UiModal>

    <UiModal v-if="showPast" size="md" :title="t('What they did before', 'Lo que hizo antes')" cy="exercises-past-list" @close="showPast = false">
      <div v-if="!past" class="flex flex-col gap-2"><UiSkeleton v-for="i in 3" :key="i" class="h-10 w-full rounded-ctlSm" /></div>
      <p v-else-if="pastFailed" role="alert" class="text-[13px] text-danger-text">{{ t("Couldn't load them.", 'No se han podido cargar.') }}</p>
      <p v-else-if="!past.length" class="text-[13px] text-ink-muted">{{ t('No exercise has ended yet.', 'Aún no ha terminado ninguno.') }}</p>
      <ul v-else>
        <li v-for="pe in past" :key="pe.id" class="flex min-h-[52px] items-center gap-3 border-b border-line-row py-2 text-[13px] last:border-b-0">
          <ExercisesThumb :exercise="pe.exercises" class="h-[27px] w-12" />
          <span class="min-w-0 flex-1"><span class="block text-ink-900">{{ pe.exercises?.name }}</span><span class="block text-[12.5px] text-ink-muted">{{ dose(pe) }}</span></span>
          <span class="shrink-0 text-right text-[12.5px] text-ink-muted"><span class="block">{{ formatShortDate(pe.created_at) }} – {{ formatShortDate(pe.ended_at) }}</span><span class="block">{{ pe.days === 1 ? t('1 day done', '1 día hecho') : t(`${pe.days} days done`, `${pe.days} días hechos`) }}</span></span>
        </li>
      </ul>
    </UiModal>

    <UiConfirmDialog v-if="endingAll" tone="danger" :title="assigned.length === 1 ? t('End their exercise?', '¿Finalizar su ejercicio?') : t(`End their ${assigned.length} exercises?`, `¿Finalizar sus ${assigned.length} ejercicios?`)" :confirm-label="t('End exercises', 'Finalizar ejercicios')" :cancel-label="t('Cancel', 'Cancelar')" :busy="saving" @confirm="confirmEndAll" @cancel="endingAll = false">
      {{ t('They leave the app. The days already ticked are kept.', 'Dejan de salir en su app. Los días que ha marcado se conservan.') }}
      <template v-if="schedule?.has">{{ t('The schedule by visit goes on: its next steps will still arrive.', 'La pauta por visitas sigue: sus próximos pasos le llegarán igual.') }}</template>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </UiConfirmDialog>
  </section>
</template>
