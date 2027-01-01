<script setup lang="ts">
import type { Json } from '~/types/database.types'
import type { PatientSelection } from '~/composables/usePatientTypes'
import { EXERCISE_OVERVIEW_COLUMNS, emptyExerciseOverviewForm, exerciseOverviewCount, exerciseOverviewFilters, parseExerciseOverviewColumns, type ExerciseOverviewColumn, type ExerciseOverviewShow } from '~/utils/exerciseOverview'
import { EXERCISE_REGION_OPTIONS } from '~/utils/exerciseTranslations'

// The Exercises section's first tab: every active patient with their home
// exercises, their types and how their last seven days went, so a clinic can
// see who has nothing, who is not doing them, and act on many at once
// instead of opening records one by one.
//
// The list is patients_matching with the section's own filters
// (utils/exerciseOverview.ts), paged by PostgREST like the Patients list; the
// row details come from patient_exercise_overview for the page shown. A
// selection is either the rows ticked or "all N that match", which the bulk
// functions read back from the same filters.
const t = useT()
const { formatShortDate } = useDates()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { can } = usePermission()
const { showToast } = useToast()
const types = usePatientTypes()
onMounted(types.load)

const PAGE = 50
const page = ref(0)
const q = ref('')
const appliedQ = ref('')
let qTimer: ReturnType<typeof setTimeout> | undefined
watch(q, (v) => {
  clearTimeout(qTimer)
  qTimer = setTimeout(() => (appliedQ.value = v.trim()), 300)
})
const form = reactive(emptyExerciseOverviewForm())
const show = ref<ExerciseOverviewShow>('')
const clinicId = computed(() => store.currentClinicId ?? null)
const programs = useExercisePrograms({ accountId: () => store.accountId })
onMounted(programs.load)
const team = useTeamDirectory()

// Everything but which exercises they have: what the group beside the search
// counts against, so each one says how many it would show.
const baseFilters = computed(() => exerciseOverviewFilters(form, appliedQ.value))
const filters = computed(() => (show.value ? { ...baseFilters.value, exercises: show.value } : baseFilters.value))

// In sight (canvas «Ejercicios», 1 Jan 2027): everyone, with exercises, and
// not doing them. The rest is under the funnel, "without exercises" included.
const GROUPS = computed(() => [
  { value: '', label: t('Everyone', 'Todos'), count: stats.value?.patients ?? null, cy: 'overview-exercises-any' },
  { value: 'yes', label: t('With exercises', 'Con ejercicios'), count: stats.value?.with_exercises ?? null, cy: 'overview-exercises-yes' },
  { value: 'low', label: t('Not doing them', 'No los hacen'), count: lowCount.value, cy: 'overview-exercises-low' },
])
const STAT_CY: Record<string, string> = { '': 'overview-stat-patients', yes: 'overview-stat-with', low: 'overview-stat-low' }
const filterCount = computed(() => exerciseOverviewCount(form) + (show.value === 'no' ? 1 : 0))
const withoutCount = computed(() => (stats.value ? stats.value.patients - stats.value.with_exercises : null))
function clearFilters() {
  Object.assign(form, emptyExerciseOverviewForm())
  if (show.value === 'no') show.value = ''
}

const chips = computed(() => {
  const out: { key: string; label: string; clear: () => void }[] = []
  const add = (key: string, on: unknown, label: string, clear: () => void) => on && out.push({ key, label, clear })
  const member = (id: string) => team.all.value.find((m) => m.id === id)?.full_name ?? '…'
  for (const id of form.types) add(`type:${id}`, true, types.byId.value.get(id)?.name ?? '…', () => (form.types = form.types.filter((x) => x !== id)))
  add('practitioner', form.practitioner, member(form.practitioner), () => (form.practitioner = ''))
  add('app', form.app, form.app === 'yes' ? t('Uses the app', 'Usa la app') : t('No app', 'Sin app'), () => (form.app = ''))
  add('no', show.value === 'no', t('Without exercises', 'Sin ejercicios'), () => (show.value = ''))
  add('done', form.done, form.done === 'high' ? t('80% or more', '80 % o más') : form.done === 'mid' ? t('50–80%', '50–80 %') : t('Under 50%', 'Menos del 50 %'), () => (form.done = ''))
  add('silent', form.silentDays, t(`Nothing ticked for ${form.silentDays} days`, `${form.silentDays} días sin marcar`), () => (form.silentDays = ''))
  add('since', form.sinceVisit, form.sinceVisit === 'yes' ? t('Done since the last visit', 'Hechos desde la última visita') : t('Not done since the last visit', 'Sin hacer desde la última visita'), () => (form.sinceVisit = ''))
  add('program', form.program, programs.programs.value.find((p) => p.id === form.program)?.name ?? '…', () => (form.program = ''))
  for (const r of EXERCISE_REGION_OPTIONS.filter((o) => form.regions.includes(o.key))) add(`region:${r.key}`, true, t(r.label[0], r.label[1]), () => (form.regions = form.regions.filter((x) => x !== r.key)))
  add('schedule', form.schedule, form.schedule === 'yes' ? t('With a schedule', 'Con pauta') : t('Without a schedule', 'Sin pauta'), () => (form.schedule = ''))
  add('by', form.assignedBy, t(`Assigned by ${member(form.assignedBy)}`, `Asignados por ${member(form.assignedBy)}`), () => (form.assignedBy = ''))
  const from = form.lastVisitFrom ? formatShortDate(form.lastVisitFrom) : '…'
  const to = form.lastVisitTo ? formatShortDate(form.lastVisitTo) : '…'
  add('visit', form.lastVisitFrom || form.lastVisitTo, `${t('Last visit', 'Última visita')}: ${from} – ${to}`, () => (form.lastVisitFrom = form.lastVisitTo = ''))
  add('next', form.futureAppointment, form.futureAppointment === 'yes' ? t('Next visit booked', 'Con próxima cita') : t('No next visit', 'Sin próxima cita'), () => (form.futureAppointment = ''))
  return out
})

// Chosen behind the columns icon and kept in this browser.
const COLUMNS_KEY = 'quiroflow:exercises:columns'
const columns = ref<string[]>([...EXERCISE_OVERVIEW_COLUMNS])
onMounted(() => {
  try {
    columns.value = parseExerciseOverviewColumns(localStorage.getItem(COLUMNS_KEY))
  } catch {
    // No storage (private mode): the defaults.
  }
  watch(columns, (next) => {
    try {
      localStorage.setItem(COLUMNS_KEY, JSON.stringify(next))
    } catch {
      // Not kept; the choice still holds for this visit.
    }
  })
})
const columnOptions = computed(() => [
  { key: 'type', label: t('Type', 'Tipo') },
  { key: 'exercises', label: t('Exercises', 'Ejercicios') },
  { key: 'week', label: t('Last 7 days', 'Últimos 7 días') },
  { key: 'lastVisit', label: t('Last visit', 'Última visita') },
])
const shows = (c: ExerciseOverviewColumn) => columns.value.includes(c)

interface Row {
  id: string
  first_name: string
  last_name: string | null
  active_count: number
  exercise_names: string[]
  schedule_name: string | null
  done_days: string[]
  has_app: boolean
  type_ids: string[]
  last_visit: string | null
}
const rows = ref<Row[]>([])
const total = ref(0)
const loading = ref(true)
const loadError = ref(false)
const stats = ref<{ patients: number; with_exercises: number; adherence_pct: number | null } | null>(null)
const lowCount = ref<number | null>(null)

async function load() {
  loading.value = true
  const [{ data, count, error }, statsRes, lowRes] = await Promise.all([
    supabase
      .rpc('patients_matching', { p_filters: filters.value as Json, p_clinic_id: clinicId.value ?? undefined }, { count: 'exact' })
      .select('id, first_name, last_name')
      .order('last_name', { ascending: true, nullsFirst: false })
      .order('first_name')
      .range(page.value * PAGE, page.value * PAGE + PAGE - 1),
    supabase.rpc('patient_exercise_overview_stats', { p_filters: baseFilters.value as Json, p_clinic_id: clinicId.value as string }),
    supabase
      .rpc('patients_matching', { p_filters: { ...baseFilters.value, exercises: 'low' } as Json, p_clinic_id: clinicId.value ?? undefined }, { count: 'exact', head: true })
      .select('id'),
  ])
  if (error) {
    loadError.value = true
    loading.value = false
    return
  }
  loadError.value = false
  total.value = count ?? 0
  stats.value = (statsRes.data as typeof stats.value) ?? null
  lowCount.value = lowRes.error ? null : (lowRes.count ?? 0)
  const base = (data ?? []) as { id: string; first_name: string; last_name: string | null }[]
  const { data: detail } = base.length ? await supabase.rpc('patient_exercise_overview', { p_patient_ids: base.map((p) => p.id) }) : { data: [] }
  const byId = new Map(((detail ?? []) as (Omit<Row, 'id' | 'first_name' | 'last_name'> & { patient_id: string })[]).map((d) => [d.patient_id, d]))
  rows.value = base.map((p) => {
    const d = byId.get(p.id)
    return {
      ...p,
      active_count: d?.active_count ?? 0,
      exercise_names: d?.exercise_names ?? [],
      schedule_name: d?.schedule_name ?? null,
      done_days: d?.done_days ?? [],
      has_app: d?.has_app ?? false,
      type_ids: d?.type_ids ?? [],
      last_visit: d?.last_visit ?? null,
    }
  })
  loading.value = false
}
watch([filters, clinicId], () => {
  clearSelection()
  // Back to the first page reloads by itself (the watch below).
  if (page.value !== 0) page.value = 0
  else load()
}, { deep: true })
watch(page, load)
onMounted(load)

// --- the last seven days, oldest first ---
const week = computed(() => {
  const out: string[] = []
  const today = new Date()
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
  }
  return out
})

// --- selection ---
const selected = ref(new Set<string>())
const allMatching = ref(false)
const pageAll = computed(() => rows.value.length > 0 && rows.value.every((r) => selected.value.has(r.id)))
function toggle(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
  allMatching.value = false
}
function togglePage() {
  selected.value = pageAll.value ? new Set() : new Set(rows.value.map((r) => r.id))
  allMatching.value = false
}
function clearSelection() {
  selected.value = new Set()
  allMatching.value = false
}
const selectionCount = computed(() => (allMatching.value ? total.value : selected.value.size))
const selection = computed<PatientSelection>(() =>
  allMatching.value ? { filters: filters.value, clinicId: clinicId.value } : { patientIds: [...selected.value] },
)

// --- bulk actions ---
const dialog = ref<'' | 'assign' | 'type' | 'end'>('')
const busy = ref(false)
function done(summary: string) {
  dialog.value = ''
  showToast(summary)
  clearSelection()
  load()
  types.load()
}
async function endAll() {
  if (!store.accountId) return
  busy.value = true
  const who = selection.value
  const { data, error } = await supabase.rpc('end_exercises_for_patients', {
    p_account_id: store.accountId,
    p_patient_ids: ('patientIds' in who ? who.patientIds : null) as string[],
    p_filters: ('filters' in who ? who.filters : null) as Json,
    p_clinic_id: ('filters' in who ? who.clinicId : null) as string,
  })
  busy.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  done(t(`${data} exercises ended`, `${data} ejercicios finalizados`))
}

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE)))
const typesOf = (r: Row) => r.type_ids.map((id) => types.byId.value.get(id)).filter((x) => !!x)
</script>

<template>
  <div data-cy="exercises-overview" :data-ready="loading ? undefined : 'true'">
    <div class="flex flex-wrap items-center gap-2">
      <ExercisesListSearch v-model="q" :placeholder="t('Search patients', 'Buscar pacientes')" data-cy="overview-search" />
      <ExercisesOverviewFilters v-model:show="show" :form="form" :count="filterCount" :match-count="total" :without-count="withoutCount" :programs="programs.programs.value" :types="types.active.value" @clear="clearFilters" />
      <UiFilterOptions v-model="show" :label="t('Exercises', 'Ejercicios')" :options="GROUPS" class="sm:ml-2">
        <template #after="{ option }"><span class="tabular-nums text-[12px] font-normal text-ink-muted" :data-cy="STAT_CY[option.value]">{{ option.count ?? '' }}</span></template>
      </UiFilterOptions>
      <UiColumnsMenu v-model="columns" class="ml-auto" :fixed="t('Patient', 'Paciente')" :options="columnOptions" :defaults="EXERCISE_OVERVIEW_COLUMNS" />
    </div>
    <UiFilterChips :filters="chips" class="mt-2.5" @clear="clearFilters" />

    <div class="mt-2 overflow-x-auto">
      <table class="w-full min-w-[720px] table-fixed text-[13px]">
        <thead>
          <tr class="h-9 border-b border-line text-left text-[12.5px] text-ink-muted">
            <th class="w-7 font-normal"><input type="checkbox" class="block h-[15px] w-[15px] accent-ink-900" :checked="pageAll" :aria-label="t('Select this page', 'Seleccionar esta página')" data-cy="overview-select-page" @change="togglePage" /></th>
            <th class="w-[250px] pr-3 font-normal">{{ t('Patient', 'Paciente') }}</th>
            <th v-if="shows('type')" class="w-[170px] pr-3 font-normal">{{ t('Type', 'Tipo') }}</th>
            <th v-if="shows('exercises')" class="pr-4 font-normal">{{ t('Exercises', 'Ejercicios') }}</th>
            <th v-if="shows('week')" class="w-[150px] font-normal">{{ t('Last 7 days', 'Últimos 7 días') }}</th>
            <th v-if="shows('lastVisit')" class="w-[100px] font-normal">{{ t('Last visit', 'Última visita') }}</th>
          </tr>
        </thead>
        <tbody v-if="loading && !rows.length">
          <tr v-for="i in 8" :key="i" class="h-11 border-b border-line-divider"><td colspan="6"><UiSkeleton class="h-3.5 w-full rounded-ctlSm" /></td></tr>
        </tbody>
        <tbody v-else-if="loadError">
          <tr><td colspan="6" class="px-4 py-8 text-center text-ink-muted">{{ t("The patients couldn't be loaded.", 'No se han podido cargar los pacientes.') }} <UiBtn variant="link" tone="ink" inline @click="load">{{ t('Retry', 'Reintentar') }}</UiBtn></td></tr>
        </tbody>
        <tbody v-else-if="rows.length === 0">
          <tr><td colspan="6" class="px-4 py-8 text-center text-ink-muted">{{ t('No patient matches these filters.', 'Ningún paciente cumple estos filtros.') }}</td></tr>
        </tbody>
        <tbody v-else :class="loading && 'opacity-60'">
          <tr v-for="r in rows" :key="r.id" class="h-11 border-b border-line-row" data-cy="overview-row">
            <td><input type="checkbox" class="block h-[15px] w-[15px] accent-ink-900" :checked="allMatching || selected.has(r.id)" :aria-label="t(`Select ${r.first_name}`, `Seleccionar a ${r.first_name}`)" data-cy="overview-row-select" @change="toggle(r.id)" /></td>
            <td class="truncate pr-3">
              <NuxtLink :to="`/patients/${r.id}?tab=clinical`" class="text-[13.5px] text-ink-900 hover:underline" data-cy="overview-row-name"><span class="pii">{{ r.first_name }} {{ r.last_name }}</span></NuxtLink>
              <span v-if="!r.has_app" class="text-ink-muted"> · {{ t('no app', 'sin app') }}</span>
            </td>
            <td v-if="shows('type')" class="pr-3">
              <span v-if="typesOf(r).length" class="flex items-center gap-1.5 text-ink-800" :data-tip="typesOf(r).length > 1 ? typesOf(r).map((x) => x.name).join(', ') : undefined">
                <span class="h-2 w-2 shrink-0 rounded-full" :style="{ background: PATIENT_TYPE_DOT[typesOf(r)[0]!.color] }" aria-hidden="true" />
                <span class="truncate">{{ typesOf(r)[0]!.name }}</span>
                <span v-if="typesOf(r).length > 1" class="text-ink-muted">+{{ typesOf(r).length - 1 }}</span>
              </span>
            </td>
            <td v-if="shows('exercises')" class="truncate pr-4 text-ink-800" data-cy="overview-row-exercises" :data-tip="r.schedule_name ? `${t('Schedule', 'Pauta')}: ${r.schedule_name}` : undefined">
              <template v-if="r.active_count">{{ r.exercise_names.slice(0, 3).join(', ') }}<span v-if="r.active_count > 3" class="text-ink-muted"> +{{ r.active_count - 3 }}</span></template>
            </td>
            <td v-if="shows('week')">
              <span v-if="r.active_count > 0" class="flex items-center gap-2">
                <span class="inline-flex gap-[3px]" role="img" :aria-label="t(`${r.done_days.length} of the last 7 days`, `${r.done_days.length} de los últimos 7 días`)">
                  <i v-for="d in week" :key="d" class="block h-2.5 w-2.5 rounded-[3px]" :class="r.done_days.includes(d) ? 'bg-ink-900' : 'bg-line-control'" />
                </span>
                <span class="tabular-nums text-ink-800">{{ percentDone(r.done_days.length, 7) }}%</span>
              </span>
            </td>
            <td v-if="shows('lastVisit')" class="text-ink-800">{{ r.last_visit ? formatShortDate(r.last_visit) : '' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="totalPages > 1" class="mt-3 flex items-center justify-end gap-1 text-[13px] text-ink-muted">
      <span class="mr-1 tabular-nums">{{ page + 1 }} / {{ totalPages }}</span>
      <UiIconBtn icon="chevron-left" size="md" :label="t('Previous', 'Anterior')" :disabled="page === 0" :data-tip="t('Previous', 'Anterior')" @click="page--" />
      <UiIconBtn icon="chevron-right" size="md" :label="t('Next', 'Siguiente')" :disabled="page + 1 >= totalPages" :data-tip="t('Next', 'Siguiente')" @click="page++" />
    </div>

    <div v-if="selectionCount > 0" class="pointer-events-none sticky bottom-5 z-30 mt-4 flex justify-center">
      <ExercisesSelectionBar
        class="pointer-events-auto"
        :count="selectionCount"
        :matching-total="!allMatching && pageAll && total > rows.length ? total : null"
        :can-type="can('patients_edit')"
        @select-all="allMatching = true"
        @assign="dialog = 'assign'"
        @end="dialog = 'end'"
        @type="dialog = 'type'"
        @clear="clearSelection"
      />
    </div>

    <ExercisesBulkAssignDialog v-if="dialog === 'assign'" :selection="selection" :count="selectionCount" @done="done" @cancel="dialog = ''" />
    <PatientsTypeAssignDialog v-if="dialog === 'type'" :selection="selection" :count="selectionCount" @done="done" @cancel="dialog = ''" />
    <UiConfirmDialog
      v-if="dialog === 'end'"
      :title="t(`End the exercises of ${selectionCount} patients?`, `¿Finalizar los ejercicios de ${selectionCount} pacientes?`)"
      :confirm-label="t('End exercises', 'Finalizar ejercicios')"
      :cancel-label="t('Cancel', 'Cancelar')"
      tone="danger"
      :busy="busy"
      @confirm="endAll"
      @cancel="dialog = ''"
    >
      <p class="text-[13px] text-ink-700">
        {{ t('Every exercise they have on stops showing in their app. Nothing is deleted: their ticked days stay in their history.', 'Todos los ejercicios que tienen dejan de verse en su app. No se borra nada: los días marcados siguen en su historial.') }}
      </p>
    </UiConfirmDialog>
  </div>
</template>
