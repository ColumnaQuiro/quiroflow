<script setup lang="ts">
import { visitMarkerLabel } from '~/utils/carePlanVisitMarkers'
import { readPhaseChange } from '~/utils/carePlanPhases'

// Plan-aware counterpart to pages/recalls.vue -- same "who's overdue, let me
// message them" shape, but scoped to patients actively on a care plan
// (care_plan_continuity_alerts) rather than a flat days-since-last-visit
// threshold. Deliberately reuses SendWhatsAppModal.vue rather than
// duplicating recalls.vue's messaging UI.
//
// Then the plans' re-exam visits booked ahead as some other appointment type
// than the plan asks for (care_plan_marked_visits): the review that a
// reschedule pushed onto an ordinary slot, with the fix one click away.
//
// Then the patients about to change frequency (care_plan_phase_changes): a
// plan that queued its next phase at another cadence -- "2 a week, then 1 a
// week" -- whose current phase ends at the next booked visit or has at most
// one left. The next phase starts by itself, but the visits after it are
// still to be booked at the new cadence, and any already booked beyond it
// were booked at the old one.
//
// Below it, the patients who have stopped doing their home exercises
// (exercise_adherence_alerts): the same kind of "someone is falling off
// their treatment", and the same action.
interface AlertRow {
  patient_id: string
  first_name: string
  last_name: string | null
  email: string | null
  preferred_language: string | null
  care_plan_name: string | null
  frequency_value: number
  frequency_unit: 'week' | 'month'
  visits_per_period: number | null
  /** null: a plan with no end, so nothing remaining either. */
  total_visits: number | null
  visits_remaining: number | null
  completed_in_plan: number
  last_appointment_at: string
  due_date: string
  days_overdue: number
  default_practitioner_id: string | null
}

interface ExerciseAlertRow {
  patient_id: string
  first_name: string
  last_name: string | null
  preferred_language: string | null
  active_exercises: number
  last_done_on: string | null
  days_without: number
}

interface MarkerMismatchRow {
  appointment_id: string
  patient_id: string
  starts_at: string
  visit_number: number
  label: string
  expected_appointment_type_id: string
  expected_type_name: string
  booked_type_name: string | null
  patient_name: string
}

interface PhaseChangeRow {
  patient_id: string
  patient_name: string
  care_plan_name: string
  from_cadence: string
  to_cadence: string
  total_visits: number
  completed_in_plan: number
  last_visit_starts_at: string | null
  booked_after_last: number
}

const supabase = useSupabaseClient()
const t = useT()

const rows = ref<AlertRow[]>([])
const exerciseRows = ref<ExerciseAlertRow[]>([])
const markerRows = ref<MarkerMismatchRow[]>([])
const markerError = ref('')
const phaseRows = ref<PhaseChangeRow[]>([])
const phaseLoadError = ref(false)
const fixing = ref<string | null>(null)
const loading = ref(true)
// A failed read is said, with a way to try again. It used to land in the
// empty branch: "No care plans behind schedule" on a list that never arrived.
const loadError = ref(false)
const messagingPatientId = ref<string | null>(null)

// Silent after a message goes out: the list is already on screen, and
// swapping it for skeleton rows to drop one patient was a jump for nothing.
async function load(opts: { silent?: boolean } = {}) {
  if (!opts.silent) loading.value = true
  const [{ data, error }, { data: exercises, error: exercisesError }] = await Promise.all([
    supabase.from('care_plan_continuity_alerts').select('*').order('days_overdue', { ascending: false }),
    supabase
      .from('exercise_adherence_alerts')
      .select('patient_id, first_name, last_name, preferred_language, active_exercises, last_done_on, days_without')
      .order('days_without', { ascending: false }),
  ])
  loadError.value = !!(error || exercisesError)
  if (loadError.value) console.error('[care-plan-alerts] load error', error ?? exercisesError)
  rows.value = (data as AlertRow[]) ?? []
  exerciseRows.value = (exercises as ExerciseAlertRow[] | null) ?? []
  await Promise.all([loadMarkerMismatches(), loadPhaseChanges()])
  loading.value = false
}

// From the start of today: a re-exam already seen as the wrong type is
// history, and nothing here can change it.
async function loadMarkerMismatches() {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const { data } = await supabase.rpc('care_plan_marked_visits', { p_from: today.toISOString() })
  const wrong = (data ?? []).filter((m) => m.mismatch && m.status === 'booked' && m.expected_appointment_type_id)
  if (wrong.length === 0) {
    markerRows.value = []
    return
  }
  const typeIds = [...new Set(wrong.map((m) => m.appointment_type_id).filter((id): id is string => !!id))]
  const [{ data: patients }, { data: types }] = await Promise.all([
    supabase.from('patients').select('id, first_name, last_name').in('id', [...new Set(wrong.map((m) => m.patient_id))]),
    typeIds.length ? supabase.from('appointment_types').select('id, name').in('id', typeIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ])
  const nameOf = new Map((patients ?? []).map((p) => [p.id, patientName(p)]))
  const typeOf = new Map((types ?? []).map((ty) => [ty.id, ty.name]))
  markerRows.value = wrong
    .map((m) => ({
      appointment_id: m.appointment_id,
      patient_id: m.patient_id,
      starts_at: m.starts_at,
      visit_number: m.visit_number,
      label: visitMarkerLabel(m, t),
      expected_appointment_type_id: m.expected_appointment_type_id!,
      expected_type_name: m.expected_type_name ?? '',
      booked_type_name: m.appointment_type_id ? (typeOf.get(m.appointment_type_id) ?? null) : null,
      patient_name: nameOf.get(m.patient_id) ?? '',
    }))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
}

// The names are read here, under the page's own policies: the function
// returns ids and the plan's numbers only.
async function loadPhaseChanges() {
  const { data, error } = await supabase.rpc('care_plan_phase_changes')
  phaseLoadError.value = !!error
  if (error) console.error('[care-plan-alerts] phase changes', error)
  const changes = (data ?? []).map((r) => ({ r, next: readPhaseChange(r.next_phase) })).filter((x) => x.next)
  if (changes.length === 0) {
    phaseRows.value = []
    return
  }
  const { data: patients } = await supabase.from('patients').select('id, first_name, last_name').in('id', changes.map((x) => x.r.patient_id))
  const nameOf = new Map((patients ?? []).map((p) => [p.id, patientName(p)]))
  phaseRows.value = changes
    // A patient this caller cannot read is not listed with a blank name.
    .filter((x) => nameOf.has(x.r.patient_id))
    .map(({ r, next }) => ({
      patient_id: r.patient_id,
      patient_name: nameOf.get(r.patient_id) ?? '',
      care_plan_name: r.care_plan_name,
      from_cadence: carePlanCadenceLabel(r, t),
      to_cadence: carePlanCadenceLabel(next!, t),
      total_visits: r.total_visits,
      completed_in_plan: r.completed_in_plan,
      last_visit_starts_at: r.last_visit_starts_at,
      booked_after_last: r.booked_after_last,
    }))
    // Soonest first; a last visit not booked yet is the most urgent of all.
    .sort((a, b) => (a.last_visit_starts_at ?? '').localeCompare(b.last_visit_starts_at ?? ''))
}

async function fixMarker(row: MarkerMismatchRow) {
  markerError.value = ''
  fixing.value = row.appointment_id
  const { error } = await supabase.from('appointments').update({ appointment_type_id: row.expected_appointment_type_id }).eq('id', row.appointment_id)
  fixing.value = null
  if (error) {
    markerError.value = t("Couldn't change the type. Open the visit in the calendar.", 'No se ha podido cambiar el tipo. Abre la cita en el calendario.')
    return
  }
  await loadMarkerMismatches()
}
function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
onMounted(() => load())

function patientName(row: { first_name: string; last_name: string | null }) {
  return `${row.first_name} ${row.last_name ?? ''}`.trim()
}
function cadenceLabel(row: AlertRow) {
  return carePlanCadenceLabel(row, t)
}
function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short' })
}
function openMessage(row: { patient_id: string }) {
  messagingPatientId.value = row.patient_id
}
function onSent() {
  messagingPatientId.value = null
  load({ silent: true })
}
// The shared empty state, drawn inside each table's own card: its border and
// shadow would otherwise put a card inside a card.
const INSET_EMPTY = '!py-0 [&>div]:max-w-none [&>div]:gap-3 [&>div]:border-0 [&>div]:py-7 [&>div]:shadow-none'
const messagingRow = computed(() => [...rows.value, ...exerciseRows.value].find((r) => r.patient_id === messagingPatientId.value) ?? null)
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Care Plan Alerts', 'Alertas de plan de cuidados')" :meta="loading || loadError ? undefined : `${rows.length} ${t('behind schedule', 'con retraso')}`" />

    <div class="flex-1 overflow-y-auto bg-surface-page px-4 pb-10 pt-[18px] sm:px-6">
      <p class="mb-4 text-[13px] text-ink-muted2">
        {{
          t(
            "Patients on an active care plan whose next visit is overdue by the plan's own cadence, with no future appointment booked.",
            'Pacientes con un plan de cuidados activo cuya próxima visita está retrasada según la cadencia del propio plan, sin ninguna cita futura reservada.',
          )
        }}
      </p>

      <div class="overflow-x-auto rounded-card border border-line bg-surface shadow-card">
        <UiEmptyState
          v-if="!loading && loadError"
          :title="t(`Couldn't load the alerts`, 'No se han podido cargar las alertas')"
          :description="t('The connection dropped or the server took too long to answer. Nothing has been changed.', 'Se ha cortado la conexión o el servidor ha tardado demasiado en responder. No se ha cambiado nada.')"
          :class="INSET_EMPTY"
          data-cy="care-plan-alerts-load-error"
        >
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
          </template>
          <template #actions>
            <UiBtn @click="load()">{{ t('Try again', 'Reintentar') }}</UiBtn>
          </template>
        </UiEmptyState>
        <UiEmptyState v-else-if="!loading && rows.length === 0" :title="t('No care plans behind schedule', 'Ningún plan de cuidados retrasado')" :class="INSET_EMPTY" data-cy="care-plan-alerts-empty">
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          </template>
        </UiEmptyState>
        <table v-else class="w-full min-w-[640px] text-[13px]">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">
            <tr>
              <th class="px-3 py-2">{{ t('Patient', 'Paciente') }}</th>
              <th class="px-3 py-2">{{ t('Plan', 'Plan') }}</th>
              <th class="px-3 py-2">{{ t('Progress', 'Progreso') }}</th>
              <th class="px-3 py-2">{{ t('Last visit', 'Última visita') }}</th>
              <th class="px-3 py-2">{{ t('Due', 'Vencía') }}</th>
              <th class="px-3 py-2">{{ t('Overdue by', 'Retraso') }}</th>
              <th class="px-3 py-2" />
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <template v-if="loading">
              <tr v-for="i in 4" :key="i">
                <td class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-28 rounded-ctlSm" /></td>
                <td class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-24 rounded-ctlSm" /></td>
                <td class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-20 rounded-ctlSm" /></td>
                <td class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-16 rounded-ctlSm" /></td>
                <td class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-16 rounded-ctlSm" /></td>
                <td class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-16 rounded-ctlSm" /></td>
                <td class="px-3 py-2.5" />
              </tr>
            </template>
            <tr v-for="row in loading ? [] : rows" :key="row.patient_id">
              <td class="px-3 py-2">
                <NuxtLink :to="`/patients/${row.patient_id}`" class="whitespace-nowrap font-normal text-ink-900 hover:text-brand-text">{{ patientName(row) }}</NuxtLink>
              </td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.care_plan_name }} · {{ cadenceLabel(row) }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.total_visits === null ? t(`${row.completed_in_plan} · no end`, `${row.completed_in_plan} · sin fin`) : `${row.completed_in_plan} / ${row.total_visits}` }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ formatDate(row.last_appointment_at) }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ formatDate(row.due_date) }}</td>
              <!-- Amber, as a long lapse is on Recalls: red is money there, and
                   DESIGN.md keeps it for errors, debts and cancellations. -->
              <td class="px-3 py-2">
                <UiPill tone="warning" class="whitespace-nowrap">{{ row.days_overdue }} {{ t('days', 'días') }}</UiPill>
              </td>
              <td class="px-3 py-2 text-right">
                <UiBtn size="sm" data-cy="care-plan-alert-message" @click="openMessage(row)">{{ t('Message', 'Mensaje') }}</UiBtn>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ t('Re-exams booked as the wrong type', 'Revisiones reservadas con otro tipo') }}</h2>
      <p class="mb-4 text-[13px] text-ink-muted2">
        {{
          t(
            "Upcoming visits that the patient's care plan marks as a re-exam with its own appointment type, booked as another type -- usually after a reschedule moved the visits around.",
            'Próximas visitas que el plan del paciente marca como revisión con su propio tipo de cita, reservadas con otro tipo: normalmente porque al reprogramar se han movido las visitas.',
          )
        }}
      </p>
      <p v-if="markerError" role="alert" class="mb-3 rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ markerError }}</p>
      <div class="overflow-x-auto rounded-card border border-line bg-surface shadow-card" data-cy="marker-mismatches">
        <UiEmptyState v-if="!loading && markerRows.length === 0" :title="t('Every upcoming re-exam is booked as its plan says', 'Todas las próximas revisiones están reservadas como dice su plan')" :class="INSET_EMPTY">
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          </template>
        </UiEmptyState>
        <table v-else class="w-full min-w-[640px] text-[13px]">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">
            <tr>
              <th class="px-3 py-2">{{ t('Patient', 'Paciente') }}</th>
              <th class="px-3 py-2">{{ t('When', 'Cuándo') }}</th>
              <th class="px-3 py-2">{{ t('Visit', 'Visita') }}</th>
              <th class="px-3 py-2">{{ t('Booked as', 'Reservada como') }}</th>
              <th class="px-3 py-2">{{ t('Plan says', 'El plan dice') }}</th>
              <th class="px-3 py-2" />
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-if="loading">
              <td colspan="6" class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-40 rounded-ctlSm" /></td>
            </tr>
            <tr v-for="row in loading ? [] : markerRows" :key="row.appointment_id" data-cy="marker-mismatch-row">
              <td class="px-3 py-2">
                <NuxtLink :to="`/patients/${row.patient_id}`" class="whitespace-nowrap font-normal text-ink-900 hover:text-brand-text">{{ row.patient_name }}</NuxtLink>
              </td>
              <td class="px-3 py-2 text-ink-muted2">{{ formatDateTime(row.starts_at) }}</td>
              <td class="px-3 py-2 text-ink-muted2">
                <span class="inline-flex items-center gap-1"><CalendarVisitMarkerIcon class="text-brand-text" />{{ row.visit_number }} · {{ row.label }}</span>
              </td>
              <td class="px-3 py-2"><UiPill tone="warning" class="whitespace-nowrap">{{ row.booked_type_name ?? t('No type', 'Sin tipo') }}</UiPill></td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.expected_type_name }}</td>
              <td class="px-3 py-2 text-right">
                <UiBtn size="sm" :disabled="fixing === row.appointment_id" data-cy="marker-mismatch-fix" @click="fixMarker(row)">
                  {{ t(`Change to ${row.expected_type_name}`, `Cambiar a ${row.expected_type_name}`) }}
                </UiBtn>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ t('Changing frequency', 'Cambian de frecuencia') }}</h2>
      <p class="mb-4 text-[13px] text-ink-muted2">
        {{
          t(
            'Patients whose care plan phase is about to end and whose next phase has a different frequency. The next phase starts by itself after the last visit; book the visits after it at the new frequency.',
            'Pacientes cuya fase del plan está a punto de terminar y cuya siguiente fase tiene otra frecuencia. La nueva fase empieza sola tras la última visita; las citas siguientes hay que reservarlas con la nueva frecuencia.',
          )
        }}
      </p>
      <p v-if="!loading && phaseLoadError" role="alert" class="mb-3 rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text" data-cy="phase-changes-error">
        {{ t("Couldn't load the patients changing frequency.", 'No se han podido cargar los pacientes que cambian de frecuencia.') }}
      </p>
      <div v-if="loading || !phaseLoadError" class="overflow-x-auto rounded-card border border-line bg-surface shadow-card" data-cy="phase-changes">
        <UiEmptyState v-if="!loading && phaseRows.length === 0" :title="t('Nobody is about to change frequency', 'Nadie está a punto de cambiar de frecuencia')" :class="INSET_EMPTY">
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          </template>
        </UiEmptyState>
        <table v-else class="w-full min-w-[640px] text-[13px]">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">
            <tr>
              <th class="px-3 py-2">{{ t('Patient', 'Paciente') }}</th>
              <th class="px-3 py-2">{{ t('Frequency', 'Frecuencia') }}</th>
              <th class="px-3 py-2">{{ t('Progress', 'Progreso') }}</th>
              <th class="px-3 py-2">{{ t('Last visit of the phase', 'Última visita de la fase') }}</th>
              <th class="px-3 py-2">{{ t('Booked after it', 'Reservadas después') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-if="loading">
              <td colspan="5" class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-40 rounded-ctlSm" /></td>
            </tr>
            <tr v-for="row in loading ? [] : phaseRows" :key="row.patient_id" data-cy="phase-change-row">
              <td class="px-3 py-2">
                <NuxtLink :to="`/patients/${row.patient_id}?tab=clinical`" class="whitespace-nowrap font-normal text-ink-900 hover:text-brand-text">{{ row.patient_name }}</NuxtLink>
              </td>
              <td class="px-3 py-2 text-ink-muted2">
                <span class="whitespace-nowrap">{{ row.from_cadence }} → <span class="font-normal text-ink-900">{{ row.to_cadence }}</span></span>
              </td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.completed_in_plan }} / {{ row.total_visits }}</td>
              <td class="px-3 py-2 text-ink-muted2">
                <span v-if="row.last_visit_starts_at" class="inline-flex items-center gap-1 whitespace-nowrap"><CalendarVisitMarkerIcon class="text-brand-text" />{{ formatDateTime(row.last_visit_starts_at) }}</span>
                <UiPill v-else tone="warning" class="whitespace-nowrap">{{ t('Not booked', 'Sin reservar') }}</UiPill>
              </td>
              <td class="px-3 py-2 text-ink-muted2">
                <UiPill v-if="row.booked_after_last > 0" tone="warning" class="whitespace-nowrap" data-cy="phase-change-booked-after">
                  {{ row.booked_after_last === 1 ? t('1 at the old frequency', '1 con la frecuencia anterior') : t(`${row.booked_after_last} at the old frequency`, `${row.booked_after_last} con la frecuencia anterior`) }}
                </UiPill>
                <template v-else>{{ t('None', 'Ninguna') }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ t('Home exercises not being done', 'Ejercicios en casa sin hacer') }}</h2>
      <p class="mb-4 text-[13px] text-ink-muted2">
        {{ t('Patients with the app and home exercises who have not ticked any for 5 days or more.', 'Pacientes con la app y ejercicios en casa que llevan 5 días o más sin marcar ninguno.') }}
      </p>
      <!-- Not drawn on a failed read: the error above already says so, and an
           empty table here would read as "nobody". -->
      <div v-if="loading || !loadError" class="overflow-x-auto rounded-card border border-line bg-surface shadow-card" data-cy="exercise-alerts">
        <UiEmptyState v-if="!loading && exerciseRows.length === 0" :title="t('Everyone with exercises is keeping up', 'Todos los que tienen ejercicios los están haciendo')" :class="INSET_EMPTY">
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          </template>
        </UiEmptyState>
        <table v-else class="w-full min-w-[560px] text-[13px]">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">
            <tr>
              <th class="px-3 py-2">{{ t('Patient', 'Paciente') }}</th>
              <th class="px-3 py-2">{{ t('Exercises', 'Ejercicios') }}</th>
              <th class="px-3 py-2">{{ t('Last ticked', 'Último marcado') }}</th>
              <th class="px-3 py-2">{{ t('Without', 'Sin hacer') }}</th>
              <th class="px-3 py-2" />
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-if="loading">
              <td colspan="5" class="px-3 py-2.5"><UiSkeleton class="h-3.5 w-40 rounded-ctlSm" /></td>
            </tr>
            <tr v-for="row in loading ? [] : exerciseRows" :key="row.patient_id" data-cy="exercise-alert-row">
              <td class="px-3 py-2">
                <NuxtLink :to="`/patients/${row.patient_id}?tab=clinical`" class="whitespace-nowrap font-normal text-ink-900 hover:text-brand-text">{{ patientName(row) }}</NuxtLink>
              </td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.active_exercises }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.last_done_on ? formatDate(`${row.last_done_on}T12:00:00Z`) : t('Never', 'Nunca') }}</td>
              <td class="px-3 py-2">
                <UiPill tone="warning" class="whitespace-nowrap">{{ row.days_without }} {{ t('days', 'días') }}</UiPill>
              </td>
              <td class="px-3 py-2 text-right">
                <UiBtn size="sm" data-cy="exercise-alert-message" @click="openMessage(row)">{{ t('Message', 'Mensaje') }}</UiBtn>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <SendWhatsAppModal
      v-if="messagingRow"
      :patient-id="messagingRow.patient_id"
      :patient-first-name="messagingRow.first_name"
      :patient-preferred-language="messagingRow.preferred_language ?? undefined"
      @close="messagingPatientId = null"
      @sent="onSent"
    />
  </div>
</template>
