<script setup lang="ts">
import type { Json } from '../../types/database.types'
import { countPatientFilters, emptyFilterForm, formToFilters } from '../../utils/patientFilters'
// The patients list: the Patients tab on a phone, and the left column of the
// record on a wide iPad (pages/patients/[id].vue), with the open one marked.
defineProps<{ selectedId?: string }>()

interface Patient {
  id: string
  first_name: string
  last_name: string | null
  status: string
  photo_storage_path: string | null
}

const supabase = useSupabaseClient()
const t = useT()
const { preference: lang } = useLang()
const locale = computed(() => uiLocaleTag(lang.value))
const { context, clinics } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)

// Who the list shows, as on the web's Patients page: Active (the default),
// Inactive and Everyone -- `patients.status`, which the desk sets by hand
// (utils/patientActivity.ts; until 20 Dec 2026 it was Active/Inactive by the
// diary, plus Archived).
type View = 'active' | 'inactive' | 'all'
const view = useState<View>('staff-patient-status', () => 'active')
const VIEWS = computed<{ value: View; label: string }[]>(() => [
  { value: 'active', label: t('Active', 'Activos') },
  { value: 'inactive', label: t('Inactive', 'Inactivos') },
  { value: 'all', label: t('Everyone', 'Todos') },
])
// Scanning a bono pass at the desk (usePassScan).
const passScan = usePassScan()
// Kept across remounts: on a wide iPad this list sits inside the record page,
// which Nuxt rebuilds for every patient tapped -- the search used to clear
// itself on each tap.
const search = useState('staff-patient-search', () => '')
// The web's filters, on the same form (StaffPatientFilters). Kept across
// remounts like the search, and across every clinic unless one is picked.
const filterForm = useState('staff-patient-filters', emptyFilterForm)
const filters = computed(() => formToFilters(filterForm.value))
const filterCount = computed(() => countPatientFilters(filters.value))
const filtering = ref(false)
const patients = ref<Patient[]>([])
const loading = ref(true)
const loadError = ref(false)
// The Patients tab is kept alive: back on it, the list is where it was left,
// and re-read in case someone was added or renamed meanwhile.
const listBox = ref<HTMLElement | null>(null)
useKeptAlive({ scrollers: [listBox], onReturn: () => load({ silent: true }) })
const adding = ref(false)
// A new patient opens straight on their record, where booking is one tap.
function created(p: { id: string }) {
  adding.value = false
  navigateTo(`/patients/${p.id}`)
}

// The same search as the web's Patients page: patients_matching, where every
// word must match the accent-folded name, the email, the DNI or a phone
// number -- and a search that is only a number is reduced to its digits, so
// "612 34 56 78", "612345678" and "+34 612 345 678" pasted from WhatsApp all
// find the patient however the number was stored. The app used to read
// search_name alone, so a phone number found nobody.
//
// As on the web, a search finds the patient whatever their status unless
// Inactive is picked: in Active, someone marked inactive would otherwise be
// missing with nothing on screen saying why (their row says "Inactive").
// Every clinic the person can see, as this list always showed. Only the
// newest search's answer is kept.
let run = 0
async function load(opts: { silent?: boolean } = {}) {
  const mine = ++run
  if (!opts.silent) loading.value = true
  loadError.value = false
  const q = search.value.trim()
  const status = view.value === 'all' || (q && view.value === 'active') ? 'any' : view.value
  const { data, error } = await supabase
    .rpc('patients_matching', { p_filters: { ...filters.value, q, status, clinic: filters.value.clinic ?? 'all' } as unknown as Json })
    .select('id, first_name, last_name, status, photo_storage_path')
    .order('first_name')
    .limit(100)
  if (mine !== run) return
  if (error) loadError.value = true
  else patients.value = (data as Patient[] | null) ?? []
  loading.value = false
  loadSummary(mine)
  if (!opts.silent || !today.value.length) loadToday()
}
onMounted(() => load())
watch(view, () => load())
watch(() => JSON.stringify(filters.value), () => load())

// One grey line under each name: the next visit, else the last one, read from
// the same summary the web's list uses (patient_list_visit_summary).
const summary = ref<Record<string, { last: string | null; next: string | null }>>({})
async function loadSummary(mine: number) {
  const ids = patients.value.map((p) => p.id)
  if (!ids.length) return
  const { data } = await supabase.rpc('patient_list_visit_summary', { p_patient_ids: ids })
  if (mine !== run || !data) return
  summary.value = Object.fromEntries((data as { patient_id: string; last_visit_at: string | null; next_visit_at: string | null }[]).map((r) => [r.patient_id, { last: r.last_visit_at, next: r.next_visit_at }]))
}
function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString(locale.value, { ...clockHourOptions(), minute: '2-digit', timeZone: tz.value })
}
function lineFor(id: string): string | null {
  const s = summary.value[id]
  if (!s) return null
  if (s.next) {
    const when = new Date(s.next)
    const day = clinicDateOf(when, tz.value) === clinicDateOf(new Date(), tz.value)
      ? t('today', 'hoy')
      : when.toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz.value })
    const at = `${day} · ${timeOf(s.next)}`
    return t(`Next: ${at}`, `Próxima: ${at}`)
  }
  if (s.last) {
    const when = new Date(s.last)
    const sameYear = when.getFullYear() === new Date().getFullYear()
    const date = when.toLocaleDateString(locale.value, sameYear ? { day: 'numeric', month: 'long', timeZone: tz.value } : { month: 'long', year: 'numeric', timeZone: tz.value })
    return t(`Last visit ${date}`, `Última visita: ${date}`)
  }
  return t('No visits yet', 'Sin visitas todavía')
}

// Today's patients first, in the order they come, so the desk finds whoever
// is at the counter without typing: from an hour ago on, the next six at
// most, so a full day does not push the list off the screen (everyone is in
// it below anyway). Only on the plain list: a search, a filter or the Inactive view is
// a different question.
interface TodayRow { id: string; starts_at: string; patient: Patient; type: string | null }
const today = ref<TodayRow[]>([])
const showToday = computed(() => !search.value.trim() && !filterCount.value && (view.value === 'all' || view.value === 'active') && today.value.length > 0)
async function loadToday() {
  const clinicId = context.value?.clinicId
  if (!clinicId) return
  const now = new Date()
  const day = clinicDateOf(now, tz.value)
  const from = new Date(Math.max(startOfLocalDate(day, tz.value).getTime(), now.getTime() - 3600000))
  const { data } = await supabase
    .from('appointments')
    .select('id, starts_at, patient_id, appointment_types(name), patients(id, first_name, last_name, status, photo_storage_path)')
    .eq('clinic_id', clinicId)
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .not('patient_id', 'is', null)
    .gte('starts_at', from.toISOString())
    .lt('starts_at', startOfLocalDate(nextDate(day), tz.value).toISOString())
    .order('starts_at')
  const seen = new Set<string>()
  today.value = ((data ?? []) as unknown as { id: string; starts_at: string; patient_id: string; appointment_types: { name: string } | null; patients: Patient | null }[])
    .filter((a) => a.patients && !seen.has(a.patient_id) && seen.add(a.patient_id))
    .slice(0, 6)
    .map((a) => ({ id: a.id, starts_at: a.starts_at, patient: a.patients as Patient, type: a.appointment_types?.name ?? null }))
}
watch(() => context.value?.clinicId, (id) => { if (id) loadToday() })

let debounceTimer: ReturnType<typeof setTimeout>
watch(search, () => {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => load(), 300)
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface">
    <!-- The head (assets/css/main.css): title, scan and new as ink icons, and
         the search on a grey fill. -->
    <div class="qf-plane qf-lip shrink-0 pl-5 pr-2 pt-3">
      <div class="mb-2 flex min-h-11 items-center gap-0.5">
        <!-- No big title on a tab's own screen (8 Dec 2026). -->
        <h1 class="sr-only">{{ t('Patients', 'Pacientes') }}</h1>
        <span class="flex-1" />
        <!-- A bono pass's QR: straight to today's visit, or the record
        (usePassScan). Only in the app, where there is a camera to ask for. -->
        <button
          v-if="passScan.available"
          type="button"
          class="flex h-11 w-11 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle disabled:opacity-60"
          :title="t('Scan', 'Escanear')"
          :aria-label="t('Scan', 'Escanear')"
          :disabled="passScan.scanning.value"
          data-cy="patients-scan"
          @click="passScan.scan()"
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M2.5 8h11" /></svg>
        </button>
        <button type="button" class="flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full text-[14px] tabular-nums text-ink-900 active:bg-surface-subtle" :class="filterCount ? 'bg-chip-bg px-3.5' : ''" :title="t('Filter patients', 'Filtrar pacientes')" :aria-label="filterCount ? t(`Filter patients: ${filterCount} on`, `Filtrar pacientes: ${filterCount} puestos`) : t('Filter patients', 'Filtrar pacientes')" data-cy="patients-filter" @click="filtering = true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
          <template v-if="filterCount">{{ filterCount }}</template>
        </button>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full text-ink-900 active:bg-surface-subtle" :title="t('New patient', 'Nuevo paciente')" :aria-label="t('New patient', 'Nuevo paciente')" data-cy="patients-new" @click="adding = true">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        </button>
      </div>
      <input
        v-model="search"
        :aria-label="t('Name, phone, email or ID', 'Nombre, teléfono, correo o DNI')"
        type="search"
        autocomplete="off"
        name="search"
        data-1p-ignore
        data-lpignore="true"
        :placeholder="t('Name, phone, email or ID', 'Nombre, teléfono, correo o DNI')"
        class="mr-3 block h-10 w-[calc(100%-0.75rem)] rounded-[10px] border-0 bg-surface-subtle px-3 text-[16px] text-ink-900 placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-brand/30"
      />
      <p v-if="passScan.error.value" role="alert" class="mt-2 text-[12.5px] text-danger-text" data-cy="patients-scan-error">{{ passScan.error.value }}</p>
      <div v-glide role="tablist" :aria-label="t('Status', 'Estado')" class="-ml-2 mt-2 flex gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-cy="patients-views">
        <button
          v-for="v in VIEWS"
          :key="v.value"
          type="button"
          role="tab"
          :aria-selected="view === v.value"
          class="h-9 shrink-0 whitespace-nowrap rounded-pill px-3.5 text-[14px]"
          :class="view === v.value ? 'bg-chip-bg font-medium text-ink-900' : 'font-normal text-ink-700'"
          :data-cy="`patients-view-${v.value}`"
          @click="view = v.value"
        >
          {{ v.label }}
        </button>
      </div>
    </div>

    <AppSkeletonList v-if="loading && patients.length === 0" avatar :rows="8" class="flex-1" />
    <div v-else-if="loadError && patients.length === 0" class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center" data-cy="patients-load-error">
      <p class="text-sm text-danger-text">{{ t('Could not load the patients.', 'No se han podido cargar los pacientes.') }}</p>
      <AppButton @click="load()">{{ t('Try again', 'Reintentar') }}</AppButton>
    </div>
    <div v-else-if="patients.length === 0" class="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center text-sm text-ink-muted">
      <p>{{ t('No patients found.', 'No se encontraron pacientes.') }}</p>
      <button v-if="filterCount" type="button" class="min-h-11 text-ink-900 underline decoration-line-control underline-offset-4" data-cy="patients-filters-clear" @click="filterForm = emptyFilterForm()">{{ t('Clear the filters', 'Quitar los filtros') }}</button>
    </div>

    <div v-else ref="listBox" class="flex-1 overflow-y-auto">
      <template v-if="showToday">
        <h2 class="px-5 pb-1 pt-4 text-[13px] font-normal text-ink-muted">{{ t('Today at the clinic', 'Hoy en la clínica') }}</h2>
        <ul class="border-b border-line-divider pb-1" data-cy="patients-today">
          <li v-for="a in today" :key="a.id">
            <NuxtLink :to="`/patients/${a.patient.id}`" class="flex items-center gap-3.5 px-5 py-2.5 active:bg-surface-subtle" :class="a.patient.id === selectedId ? 'bg-brand-tint' : ''">
              <PatientsAvatar :first-name="a.patient.first_name" :last-name="a.patient.last_name" :photo-path="a.patient.photo_storage_path" :size="38" tone="muted" />
              <span class="flex min-w-0 flex-col">
                <span class="truncate text-[16px] font-normal text-ink-900">{{ a.patient.first_name }} {{ a.patient.last_name ?? '' }}</span>
                <span class="truncate text-[13px] tabular-nums text-ink-muted">{{ timeOf(a.starts_at) }}<template v-if="a.type"> · {{ a.type }}</template></span>
              </span>
            </NuxtLink>
          </li>
        </ul>
        <h2 class="px-5 pb-1 pt-4 text-[13px] font-normal text-ink-muted">{{ VIEWS.find((v) => v.value === view)?.label }}</h2>
      </template>
      <NuxtLink
        v-for="p in patients"
        :key="p.id"
        :to="`/patients/${p.id}`"
        class="flex items-center gap-3.5 border-b border-line-row px-5 py-2.5 active:bg-surface-subtle"
        :class="p.id === selectedId ? 'bg-brand-tint' : ''"
        :aria-current="p.id === selectedId ? 'page' : undefined"
      >
        <PatientsAvatar :first-name="p.first_name" :last-name="p.last_name" :photo-path="p.photo_storage_path" :size="38" tone="muted" />
        <span class="flex min-w-0 flex-col">
          <span class="truncate text-[16px] font-normal" :class="p.status === 'inactive' ? 'text-ink-muted' : 'text-ink-900'">{{ p.first_name }} {{ p.last_name ?? '' }}<span v-if="p.status === 'inactive' && view !== 'inactive'" class="text-[13px] text-ink-faint"> · {{ t('Inactive', 'Inactivo') }}</span></span>
          <span v-if="lineFor(p.id)" class="truncate text-[13px] tabular-nums text-ink-muted">{{ lineFor(p.id) }}</span>
        </span>
      </NuxtLink>
      <p v-if="patients.length >= 100" class="px-4 py-3 text-center text-[12.5px] text-ink-muted" data-cy="patients-capped">
        {{ t('Showing the first 100. Search to find anyone else.', 'Se muestran los 100 primeros. Busca para encontrar a cualquier otro.') }}
      </p>
    </div>
    <StaffPatientFilters v-if="filtering" :form="filterForm" :clinics="clinics" :found="loading ? null : patients.length" :capped="patients.length >= 100" :count="filterCount" @clear="filterForm = emptyFilterForm()" @close="filtering = false" />
    <NewPatientSheet v-if="adding" :initial-name="search" @created="created" @close="adding = false" />
  </div>
</template>
