<script setup lang="ts">
import type { ExerciseProgram } from '../../composables/useExercisePrograms'
import type { ExerciseScheduleTemplate } from '../../composables/useExerciseSchedules'
import type { AutoSaveOutcome } from '../../composables/useAutoSave'
import { cleanSteps, fromDraftSteps, nextDraftStep, stepsProblemMessage, toDraftSteps, type ScheduleStep } from '../../utils/exerciseSchedule'
import type { PickableExercise } from '../../utils/exerciseLibrary'
import type { UiMenuItemDef } from '../ui/Menu.vue'

// One of the clinic's schedules by visit, in a panel: an existing one saves
// itself, a new one is created with its button (as ExercisesProgramPanel).
const props = defineProps<{
  schedule: ExerciseScheduleTemplate | null
  exercises: PickableExercise[]
  programs: ExerciseProgram[]
  menu: UiMenuItemDef[]
  save: (s: { id: string | null; name: string; description: string | null; steps: ScheduleStep[] }) => Promise<{ id: string } | { error: string }>
}>()
const emit = defineEmits<{ close: [] }>()

const t = useT()
const form = reactive({
  name: props.schedule?.name ?? '',
  description: props.schedule?.description ?? '',
  steps: props.schedule ? toDraftSteps(props.schedule.steps) : [nextDraftStep([])],
})
const snapshot = () => JSON.stringify(form)
const stored = ref(snapshot())
const dirty = () => snapshot() !== stored.value

function problem(): string | null {
  if (!form.name.trim()) return t('Give the schedule a name.', 'Pon un nombre a la pauta.')
  const cleaned = cleanSteps(fromDraftSteps(form.steps))
  return 'problem' in cleaned ? stepsProblemMessage(cleaned.problem, t) : null
}
async function write(): Promise<AutoSaveOutcome> {
  const json = snapshot()
  const cleaned = cleanSteps(fromDraftSteps(form.steps))
  if ('problem' in cleaned) return { ok: false, state: 'held', message: stepsProblemMessage(cleaned.problem, t) }
  const result = await props.save({ id: props.schedule?.id ?? null, name: form.name, description: form.description, steps: cleaned.steps })
  if ('error' in result) return { ok: false, state: 'error', message: result.error }
  stored.value = json
  return { ok: true }
}
const auto = useAutoSave({ source: snapshot, ready: () => !!props.schedule, dirty, hold: problem, save: write, delay: () => 700 })

const creating = ref(false)
const formError = ref('')
async function create() {
  formError.value = problem() ?? ''
  if (formError.value || creating.value) return
  creating.value = true
  const outcome = await write()
  creating.value = false
  if (outcome.ok) emit('close')
  else formError.value = outcome.message ?? ''
}
const asking = ref(false)
async function close() {
  if (props.schedule) await auto.flush()
  if (dirty()) asking.value = true
  else emit('close')
}
</script>

<template>
  <UiSheet width="lg" :title="schedule ? form.name || schedule.name : t('New schedule', 'Nueva pauta')" :busy="creating" :keep-on-backdrop="!schedule" cy="schedule-form" @close="close">
    <template v-if="schedule" #actions>
      <UiAutoSaveStatus :state="auto.state.value" :message="auto.message.value" @retry="auto.flush()" />
      <UiMenu :name="schedule.name" :items="menu" cy="schedule-form-menu" />
    </template>
    <div class="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-y-2 border-b border-line pb-3 text-[13px]">
      <label for="schedule-name" class="text-ink-muted">{{ t('Name', 'Nombre') }}</label>
      <UiInput id="schedule-name" v-model="form.name" size="sm" class="w-full max-w-[360px]" :placeholder="t('e.g. Low back pain by visit', 'p. ej. Lumbalgia por fases')" data-cy="schedule-name" />
      <span class="flex items-center gap-1 text-ink-muted"><label for="schedule-description">{{ t('What for', 'Para qué') }}</label> <UiInfoTip :text="t('Only the team sees it.', 'Solo lo ve el equipo.')" /></span>
      <UiInput id="schedule-description" v-model="form.description" size="sm" class="w-full max-w-[360px]" data-cy="schedule-description" />
    </div>
    <p class="pt-3 text-[13px] text-ink-muted">{{ t("Each step starts at that visit. It is chosen on the patient's record, and adjusted there.", 'Cada paso empieza en esa visita. Se elige en la ficha y allí se ajusta.') }}</p>
    <ExercisesScheduleSteps v-model="form.steps" :exercises="exercises" :programs="programs" />
    <p v-if="formError" role="alert" class="pt-3 text-[13px] text-danger-text">{{ formError }}</p>
    <template v-if="!schedule" #footer>
      <UiBtn variant="ghost" :disabled="creating" @click="close">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="creating" data-cy="schedule-save" @click="create">{{ t('Create schedule', 'Crear pauta') }}</UiBtn>
    </template>
  </UiSheet>
  <UiConfirmDialog v-if="asking" tone="danger" :title="t('Leave without saving?', '¿Salir sin guardar?')" :confirm-label="t('Leave', 'Salir')" :cancel-label="t('Keep editing', 'Seguir editando')" @confirm="emit('close')" @cancel="asking = false">
    {{ problem() ?? t('The last changes are not saved.', 'Los últimos cambios no están guardados.') }}
  </UiConfirmDialog>
</template>
