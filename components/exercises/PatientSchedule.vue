<script setup lang="ts">
import { cleanSteps, copySteps, fromDraftSteps, nextDraftStep, scheduleProgress, scheduleStepTitle, sortSteps, stepsProblemMessage, toDraftSteps, type DraftScheduleStep, type ScheduleStep } from '../../utils/exerciseSchedule'
import type { ExerciseRow } from '../../composables/useStaffExercises'

// A patient's exercises by visit, under "Ejercicios en casa" on their record
// (web and staff app): a clinic schedule copied for them and adjusted, whose
// steps each reach the patient when they attend that visit -- given by the
// database when it is saved and by the same-day cron after that (the
// exercise_schedules migration). Visits count from a date, which starts as
// the beginning of their current care plan, so editing the plan later does
// not restart the count.
const props = defineProps<{
  accountId: string
  patientId: string
  teamMemberId: string | null
  /** The library's current exercises, to pick from. */
  library: ExerciseRow[]
}>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const { formatShortDate } = useDates()
const today = useClinicToday()
const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()
const { schedule, attended, loading, save, end } = usePatientExerciseSchedule({ accountId: () => props.accountId, patientId: () => props.patientId })
const { programs, load: loadPrograms } = useExercisePrograms({ accountId: () => props.accountId })
const { templates, load: loadTemplates } = useExerciseSchedules({ accountId: () => props.accountId, teamMemberId: () => props.teamMemberId })

// Names for every exercise a step holds, archived ones too.
const names = ref<Record<string, string>>({})
async function loadNames(steps: ScheduleStep[]) {
  const ids = [...new Set(steps.flatMap((s) => s.items.map((i) => i.exercise_id)))].filter((id) => !(id in names.value) && !props.library.some((e) => e.id === id))
  for (const e of props.library) names.value[e.id] = e.name
  if (!ids.length) return
  const { data } = await supabase.from('exercises').select('id, name').in('id', ids)
  for (const e of (data as { id: string; name: string }[] | null) ?? []) names.value[e.id] = e.name
}
watch(schedule, (s) => s && loadNames(s.steps), { immediate: true })
const nameOf = (id: string) => names.value[id] ?? props.library.find((e) => e.id === id)?.name ?? '…'

const progress = computed(() => (schedule.value ? scheduleProgress(schedule.value.steps, attended.value) : null))
const steps = computed(() => (schedule.value ? sortSteps(schedule.value.steps) : []))

// --- setting one up or editing it ----------------------------------------

const editing = ref<{ id: string | null; scheduleId: string | null; name: string; countsFrom: string; steps: DraftScheduleStep[] } | null>(null)
const templateId = ref('')
const saving = ref(false)
const formError = ref('')
const notice = ref('')
const confirmEnd = ref(false)

/** The start of their current care plan, or today: where visits are counted from. */
async function planStart(): Promise<string> {
  const { data } = await supabase.from('care_plans').select('started_at').eq('patient_id', props.patientId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  return (data as { started_at: string } | null)?.started_at ?? today.value
}

async function openNew() {
  formError.value = notice.value = ''
  templateId.value = ''
  void loadTemplates()
  void loadPrograms()
  editing.value = { id: null, scheduleId: null, name: '', countsFrom: await planStart(), steps: [nextDraftStep([])] }
}
function openEdit() {
  const s = schedule.value
  if (!s) return
  formError.value = notice.value = ''
  void loadPrograms()
  editing.value = { id: s.id, scheduleId: s.schedule_id, name: s.name, countsFrom: s.counts_from, steps: toDraftSteps(s.steps) }
}
watch(templateId, (id) => pickTemplate(id))
function pickTemplate(id: string) {
  const tpl = templates.value.find((x) => x.id === id)
  if (!editing.value || editing.value.id) return
  if (!tpl) {
    // Back to "Blank".
    editing.value.scheduleId = null
    editing.value.steps = [nextDraftStep([])]
    return
  }
  editing.value.scheduleId = tpl.id
  editing.value.name = tpl.name
  editing.value.steps = toDraftSteps(copySteps(tpl.steps))
  loadNames(tpl.steps)
}

async function submit() {
  const d = editing.value
  if (!d) return
  formError.value = ''
  if (!d.name.trim()) {
    formError.value = t('Give it a name.', 'Ponle un nombre.')
    return
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.countsFrom)) {
    formError.value = t('Choose the date to count visits from.', 'Elige desde qué fecha se cuentan las visitas.')
    return
  }
  const cleaned = cleanSteps(fromDraftSteps(d.steps))
  if ('problem' in cleaned) {
    formError.value = stepsProblemMessage(cleaned.problem, t)
    return
  }
  saving.value = true
  const result = await save({ id: d.id, scheduleId: d.scheduleId, name: d.name, countsFrom: d.countsFrom, steps: cleaned.steps })
  saving.value = false
  if ('error' in result) {
    formError.value = t("Couldn't save it. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
    return
  }
  editing.value = null
  if (result.added.length) {
    // One push for what this gave now ("Nuevos ejercicios para casa"); never holds this up.
    authedFetch('/api/exercises/notify-assigned', { method: 'POST', body: { patientExerciseIds: result.added } }).catch(() => {})
    notice.value = result.added.length === 1 ? t('1 exercise given now: they have reached its visit.', '1 ejercicio asignado ya: ha llegado a su visita.') : t(`${result.added.length} exercises given now: they have reached their visit.`, `${result.added.length} ejercicios asignados ya: ha llegado a su visita.`)
  }
  emit('changed')
}

async function stop() {
  confirmEnd.value = false
  if (await end()) emit('changed')
}

const visitsLine = computed(() => {
  const s = schedule.value
  if (!s || attended.value === null) return ''
  const day = formatShortDate(s.counts_from.slice(0, 10))
  return attended.value === 1 ? t(`1 visit since ${day}`, `1 visita desde el ${day}`) : t(`${attended.value} visits since ${day}`, `${attended.value} visitas desde el ${day}`)
})
const fieldId = useId()
// Started from the ⋯ of «Ejercicios en casa», which hides that while there is one.
defineExpose({ openNew, has: computed(() => !!schedule.value) })
</script>

<template>
  <div data-cy="patient-schedule">
    <div v-if="!loading && schedule" class="mt-5">
      <div class="flex items-center gap-1">
        <p class="min-w-0 flex-1 text-[13px] text-ink-900">
          {{ t('By visit', 'Por visitas') }}: <span data-cy="patient-schedule-name">{{ schedule.name }}</span>
          <span class="text-ink-muted" data-cy="patient-schedule-visits">
            <template v-if="visitsLine"> · {{ visitsLine }}</template>
            <template v-if="progress?.next">
              <template v-if="progress.visitsToNext === 0"> · {{ t('next step is being given', 'el siguiente paso se está asignando') }}</template>
              <template v-else-if="progress.visitsToNext !== null"> · {{ t(`next step at visit ${progress.next.from_visit}`, `siguiente paso en la visita ${progress.next.from_visit}`) }}</template>
            </template>
            <template v-else> · {{ t('every step given', 'todos los pasos asignados') }}</template>
          </span>
        </p>
        <UiMenu :name="schedule.name" :items="[{ label: t('Edit', 'Editar'), action: openEdit, cy: 'patient-schedule-edit' }, { label: t('Stop', 'Detener'), action: () => void (confirmEnd = true), danger: true, cy: 'patient-schedule-end' }]" cy="patient-schedule-menu" />
      </div>
      <ol>
        <li v-for="s in steps" :key="s.id" class="flex gap-2 border-b border-line-row py-2 text-[13px]" data-cy="patient-schedule-step">
          <span class="w-3.5 shrink-0 text-ink-900" aria-hidden="true">{{ s.applied_at ? '✓' : '' }}</span>
          <span class="min-w-0">
            <span :class="s.applied_at ? 'text-ink-muted' : 'text-ink-900'">{{ scheduleStepTitle(s, t) }}</span>
            <span v-if="s.applied_at" class="sr-only">{{ t('(given)', '(asignado)') }}</span>
            <span class="text-ink-muted">: {{ s.keep_previous ? t('adds ', 'añade ') : '' }}{{ s.items.map((i) => nameOf(i.exercise_id)).join(' · ') }}</span>
          </span>
        </li>
      </ol>
    </div>
    <p v-if="notice" role="status" class="mt-2 text-[13px] text-ink-900" data-cy="patient-schedule-notice">{{ notice }}</p>

    <UiSheet v-if="editing" width="lg" :title="editing.id ? t('Edit the schedule', 'Editar la pauta') : t('Schedule by visit', 'Programar por visitas')" :busy="saving" keep-on-backdrop cy="patient-schedule-form" @close="editing = null">
      <div class="grid grid-cols-[130px_minmax(0,1fr)] items-center gap-y-2 border-b border-line pb-3 text-[13px]">
        <template v-if="!editing.id && templates.length">
          <label :for="`${fieldId}-tpl`" class="text-ink-muted">{{ t('Start from', 'Partir de') }}</label>
          <UiSelect :id="`${fieldId}-tpl`" v-model="templateId" class="w-full max-w-[360px]" data-cy="patient-schedule-template">
            <option value="">{{ t('Blank', 'En blanco') }}</option>
            <option v-for="tpl in templates" :key="tpl.id" :value="tpl.id">{{ tpl.name }}</option>
          </UiSelect>
        </template>
        <label :for="`${fieldId}-name`" class="text-ink-muted">{{ t('Name', 'Nombre') }}</label>
        <UiInput :id="`${fieldId}-name`" v-model="editing.name" size="sm" class="w-full max-w-[360px]" :placeholder="t('e.g. Low back pain by visit', 'p. ej. Lumbalgia por fases')" data-cy="patient-schedule-name-input" />
        <span class="flex items-center gap-1 text-ink-muted">
          <label :for="`${fieldId}-from`">{{ t('Visits since', 'Visitas desde') }}</label>
          <UiInfoTip :text="t('Visits they attend (completed or checked in) from that day count. A step reaches them once they attend its visit; one already reached is given when you save.', 'Cuentan las visitas a las que acude (completadas o con llegada registrada) desde ese día. Cada paso le llega cuando acude a su visita; si ya la ha pasado, se asigna al guardar.')" />
        </span>
        <UiDateInput :id="`${fieldId}-from`" v-model="editing.countsFrom" class="w-full max-w-[170px]" data-cy="patient-schedule-from" />
      </div>
      <ExercisesScheduleSteps v-model="editing.steps" :exercises="library" :names="names" :programs="programs" />
      <template #footer>
        <p v-if="formError" role="alert" class="w-full text-[13px] text-danger-text">{{ formError }}</p>
        <UiBtn variant="ghost" :disabled="saving" @click="editing = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" :loading="saving" data-cy="patient-schedule-save" @click="submit">{{ t('Save', 'Guardar') }}</UiBtn>
      </template>
    </UiSheet>

    <UiConfirmDialog
      v-if="confirmEnd"
      :title="t('Stop this schedule?', '¿Detener esta pauta?')"
      :confirm-label="t('Stop schedule', 'Detener pauta')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="stop"
      @cancel="confirmEnd = false"
    >
      {{ t('No more steps will be given. The exercises it has already given stay; remove any you no longer want from the list.', 'No se asignarán más pasos. Los ejercicios que ya ha asignado se quedan; quita de la lista los que ya no quieras.') }}
    </UiConfirmDialog>
  </div>
</template>
