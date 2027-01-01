<script setup lang="ts">
// The funnel of Ejercicios › Pacientes (canvas «Ejercicios», 1 Jan 2027):
// who the patient is, and how their exercises go. Binds the page's form in
// place; the page reloads on any change.
import type { ExerciseOverviewForm, ExerciseOverviewShow } from '~/utils/exerciseOverview'
import type { PatientType } from '~/composables/usePatientTypes'
import { EXERCISE_REGION_OPTIONS } from '~/utils/exerciseTranslations'

const props = defineProps<{
  form: ExerciseOverviewForm
  count: number
  matchCount: number
  /** Patients with nothing on, beside "Without exercises". */
  withoutCount: number | null
  programs: { id: string; name: string }[]
  types: PatientType[]
}>()
const emit = defineEmits<{ clear: [] }>()
const show = defineModel<ExerciseOverviewShow>('show', { required: true })
const t = useT()
const team = useTeamDirectory()
onMounted(() => team.ensureLoaded())

const ANY = computed(() => t('Any', 'Cualquiera'))
const matchLine = computed(() => (props.matchCount === 1 ? t('1 patient matches', '1 paciente coincide') : t(`${props.matchCount} patients match`, `${props.matchCount} pacientes coinciden`)))
const typeOptions = computed(() => props.types.map((ty) => ({ value: ty.id, label: ty.name, dot: PATIENT_TYPE_DOT[ty.color] })))
const practitioners = computed(() => [{ value: '', label: t('Any practitioner', 'Cualquier profesional') }, ...team.practitioners.value.map((m) => ({ value: m.id, label: m.full_name }))])
const assigners = computed(() => [{ value: '', label: ANY.value }, ...team.active.value.map((m) => ({ value: m.id, label: m.full_name }))])
const programOptions = computed(() => [{ value: '', label: t('Any programme', 'Cualquier programa') }, ...props.programs.map((p) => ({ value: p.id, label: p.name }))])
</script>

<template>
  <UiFilterPanel :label="t('Filter patients', 'Filtrar pacientes')" :count="count" :match-line="matchLine" cy="overview-filters" @clear="emit('clear')">
    <UiFilterRow :label="t('Patient type', 'Tipo de paciente')">
      <UiFilterOptions v-if="typeOptions.length" v-model="form.types" :label="t('Patient type', 'Tipo de paciente')" :options="typeOptions" cy="overview-type-filter" />
      <UiBtn v-else variant="link" tone="ink" to="/exercises?section=types">{{ t('No patient types yet', 'Aún no hay tipos de paciente') }}</UiBtn>
    </UiFilterRow>
    <UiFilterRow :label="t('Practitioner', 'Profesional')">
      <PatientsFilterSelect v-model="form.practitioner" :label="t('Practitioner', 'Profesional')" :options="practitioners" data-cy="overview-filter-practitioner" />
    </UiFilterRow>
    <UiFilterRow :label="t('Patient app', 'App del paciente')">
      <UiFilterOptions v-model="form.app" :label="t('Patient app', 'App del paciente')" cy="overview-filter-app" :options="[{ value: '', label: ANY }, { value: 'yes', label: t('Uses it', 'La usa') }, { value: 'no', label: t('Does not', 'No la usa') }]" />
    </UiFilterRow>
    <UiFilterRow :label="t('Exercises', 'Ejercicios')">
      <UiFilterOptions
        v-model="show"
        :label="t('Exercises', 'Ejercicios')"
        :options="[
          { value: '', label: ANY },
          { value: 'yes', label: t('Has some', 'Tiene') },
          { value: 'no', label: t('Without exercises', 'Sin ejercicios'), cy: 'overview-exercises-no' },
        ]"
      >
        <template #after="{ option }">
          <span v-if="option.value === 'no'" class="tabular-nums text-[12px] font-normal text-ink-muted" data-cy="overview-stat-without">{{ withoutCount ?? '' }}</span>
        </template>
      </UiFilterOptions>
    </UiFilterRow>
    <UiFilterRow :label="t('Last 7 days', 'Cumplimiento')">
      <UiFilterOptions
        v-model="form.done"
        :label="t('Last 7 days', 'Cumplimiento')"
        cy="overview-filter-done"
        :options="[
          { value: '', label: ANY },
          { value: 'high', label: t('80% or more', '80 % o más') },
          { value: 'mid', label: t('50–80%', '50–80 %') },
          { value: 'low', label: t('Under 50%', 'Menos del 50 %') },
        ]"
      />
    </UiFilterRow>
    <UiFilterRow :label="t('Nothing ticked for', 'Sin marcar desde')">
      <UiFilterOptions
        v-model="form.silentDays"
        :label="t('Nothing ticked for', 'Sin marcar desde')"
        cy="overview-filter-silent"
        :options="[
          { value: '', label: ANY },
          { value: '3', label: t('3 days', '3 días') },
          { value: '7', label: t('7 days', '7 días') },
          { value: '14', label: t('14 days', '14 días') },
        ]"
      />
    </UiFilterRow>
    <UiFilterRow :label="t('Since the last visit', 'Desde la última visita')">
      <UiFilterOptions
        v-model="form.sinceVisit"
        :label="t('Since the last visit', 'Desde la última visita')"
        cy="overview-filter-since"
        :options="[
          { value: '', label: ANY },
          { value: 'yes', label: t('Has done them', 'Los ha hecho') },
          { value: 'no', label: t('Has not done them', 'No los ha hecho') },
        ]"
      />
    </UiFilterRow>
    <UiFilterRow :label="t('Programme', 'Programa')">
      <PatientsFilterSelect v-model="form.program" :label="t('Programme', 'Programa')" :options="programOptions" data-cy="overview-filter-program" />
      <UiInfoTip :text="t('Patients who have every exercise in the programme.', 'Los pacientes que tienen todos los ejercicios del programa.')" />
    </UiFilterRow>
    <UiFilterRow :label="t('Body area', 'Zona del cuerpo')">
      <UiFilterOptions v-model="form.regions" :label="t('Body area', 'Zona del cuerpo')" cy="overview-filter-region" :options="EXERCISE_REGION_OPTIONS.map((r) => ({ value: r.key, label: t(r.label[0], r.label[1]) }))" />
    </UiFilterRow>
    <UiFilterRow :label="t('Schedule by visit', 'Pauta por visita')">
      <UiFilterOptions v-model="form.schedule" :label="t('Schedule by visit', 'Pauta por visita')" cy="overview-filter-schedule" :options="[{ value: '', label: ANY }, { value: 'yes', label: t('With one', 'Con pauta') }, { value: 'no', label: t('Without one', 'Sin pauta') }]" />
    </UiFilterRow>
    <UiFilterRow :label="t('Assigned by', 'Asignados por')">
      <PatientsFilterSelect v-model="form.assignedBy" :label="t('Assigned by', 'Asignados por')" :options="assigners" data-cy="overview-filter-assigned-by" />
    </UiFilterRow>
    <UiFilterRow :label="t('Last visit', 'Última visita')">
      <UiDateInput v-model="form.lastVisitFrom" size="sm" :aria-label="t('Last visit from', 'Última visita desde')" />
      <span class="text-ink-muted">–</span>
      <UiDateInput v-model="form.lastVisitTo" size="sm" :aria-label="t('Last visit to', 'Última visita hasta')" />
    </UiFilterRow>
    <UiFilterRow :label="t('Next visit', 'Próxima cita')">
      <UiFilterOptions v-model="form.futureAppointment" :label="t('Next visit', 'Próxima cita')" cy="overview-filter-next" :options="[{ value: '', label: ANY }, { value: 'yes', label: t('Booked', 'Con cita') }, { value: 'no', label: t('Not booked', 'Sin cita') }]" />
    </UiFilterRow>
  </UiFilterPanel>
</template>
