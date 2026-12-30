<script setup lang="ts">
import Papa from 'papaparse'
import { csvSafeRows } from '~/utils/csvSafe'
import { patientAge } from '~/utils/patientAge'
import { computePresetRange, STANDARD_PRESETS, type DateRange } from '~/composables/useDateRangePresets'
import type { Database } from '~/types/database.types'

type TableOrView = keyof Database['public']['Tables'] | keyof Database['public']['Views']

interface PatientRow {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  default_practitioner_id: string | null
  date_of_birth: string | null
  created_at: string
  status: string
  tags: string[]
  referral_source: string | null
  referred_by_patient_id: string | null
}
interface TeamMemberRow { id: string; full_name: string }
interface GeneratedExport {
  id: string
  dataTypeLabel: string
  filterSummary: string
  rowCount: number
  generatedAt: string
  blobUrl: string
  filename: string
}

const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const t = useT()
const { formatShortDateYear } = useDates()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const logAccess = useAccessLog()

// "Patients" and "Appointments" generate a file; the other data types mirror
// PracticeHub's own dropdown (matching its layout, per the QA request) but
// aren't wired to real exports yet, so picking one just disables the button
// rather than pretending to support it. Appointments come from the server
// (server/api/reports/visits-export), the same rows as visitas.csv in the
// Gestoría ZIP: name, DNI/NIE, who saw them and, with billing access, what
// was charged.
const EXPORTABLE = ['patients', 'appointments']
const DATA_TYPES = computed(() => [
  { value: 'patients', label: t('Patients', 'Pacientes') },
  { value: 'patient_logs', label: t('Patient Logs', 'Registros de pacientes') },
  { value: 'appointments', label: t('Appointments', 'Citas') },
  { value: 'care_plans', label: t('Care Plans', 'Planes de cuidados') },
  { value: 'treatment_notes', label: t('Treatment Notes', 'Notas de tratamiento') },
  { value: 'custom_form_responses', label: t('Custom Form Responses', 'Respuestas de formularios personalizados') },
  { value: 'file_attachments', label: t('File Attachments - List', 'Archivos adjuntos - Lista') },
])

const loading = ref(true)
const patients = ref<PatientRow[]>([])
const teamMembers = ref<TeamMemberRow[]>([])
const patientIdsWithPhone = ref<Set<string>>(new Set())
const phoneByPatient = ref<Map<string, string>>(new Map())
const patientIdsWithDataProtection = ref<Set<string>>(new Set())
const patientIdsWithConsent = ref<Set<string>>(new Set())
const patientIdsWithFutureAppointment = ref<Set<string>>(new Set())
// The day each patient first came (patient_first_visits: their earliest
// completed visit), as YYYY-MM-DD on this device's clock.
const firstVisitByPatient = ref<Map<string, string>>(new Map())
const balanceByPatient = ref<Map<string, number>>(new Map())
// patient_live_balances computes 3 correlated subqueries per patient row --
// fine for one patient (usePatientFinancialSummary) but 15-20s+ for an
// account's full patient list, so it's loaded lazily (on first need) rather
// than blocking this page's initial load for a filter/column that may not
// even be used this visit.
const balancesLoading = ref(false)
const balancesLoaded = ref(false)
const balancesFailed = ref(false)

async function fetchAllRows<T>(table: TableOrView, select: string, filter?: (q: any) => any, order = 'id'): Promise<T[]> {
  const PAGE_SIZE = 1000
  const rows: T[] = []
  for (let page = 0; ; page++) {
    // Supabase's .from() overloads split cleanly into "tables" and "views"
    // -- a variable that can be either (as this reusable helper's callers
    // need) can't satisfy either overload as a whole, so this one spot casts
    // through `any`; the generic <T> above is what actually keeps each call
    // site's result shape honest.
    let query = supabase.from(table as any).select(select)
    if (filter) query = filter(query)
    query = query.order(order).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
    // A refused page stops the whole export: what is missing would be written as
    // "no phone" or 0,00 €.
    const { data, error } = await query
    if (error) throw error
    rows.push(...((data as T[]) ?? []))
    if (!data || data.length < PAGE_SIZE) break
  }
  return rows
}

/** An instant as YYYY-MM-DD on this device's clock, which is how the date
 *  range below is written. */
function localDay(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// One row per patient who has ever completed a visit; paged like
// fetchAllRows, because PostgREST caps an RPC's rows the same way.
async function fetchFirstVisits() {
  const PAGE_SIZE = 1000
  const rows: { patient_id: string; first_visit_at: string }[] = []
  for (let page = 0; ; page++) {
    const { data, error } = await supabase.rpc('patient_first_visits').order('patient_id').range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE_SIZE) break
  }
  return rows
}

const failed = ref(false)
async function load() {
  loading.value = true
  failed.value = false
  try {
    await readAll()
  } catch {
    failed.value = true
  }
  loading.value = false
}
async function readAll() {

  const [patientRows, memberRows, contactRows, futureAppts, firstVisits] = await Promise.all([
    fetchAllRows<PatientRow>('patients', 'id, first_name, last_name, email, default_practitioner_id, date_of_birth, created_at, status, tags, referral_source, referred_by_patient_id'),
    teamDir.read().then((r) => {
      if (r.error) throw r.error
      return r.data ?? []
    }),
    fetchAllRows<{ patient_id: string; number: string; country_code: string }>('patient_contact_numbers', 'patient_id, number, country_code'),
    fetchAllRows<{ patient_id: string }>('appointments', 'patient_id', (q) => q.neq('status', 'cancelled').is('deleted_at', null).gt('starts_at', new Date().toISOString())),
    fetchFirstVisits(),
  ])
  patients.value = patientRows
  teamMembers.value = memberRows
  patientIdsWithPhone.value = new Set(contactRows.map((r) => r.patient_id))
  phoneByPatient.value = new Map(contactRows.map((r) => [r.patient_id, r.number]))
  patientIdsWithFutureAppointment.value = new Set(futureAppts.map((r) => r.patient_id))
  firstVisitByPatient.value = new Map(firstVisits.map((r) => [r.patient_id, localDay(r.first_visit_at)]))

  const { data: categoryTemplates, error: templatesError } = await supabase.from('doc_templates').select('id, category').not('category', 'is', null)
  if (templatesError) throw templatesError
  const dataProtectionTemplateIds = new Set((categoryTemplates ?? []).filter((t) => t.category === 'data_protection').map((t) => t.id))
  const consentTemplateIds = new Set((categoryTemplates ?? []).filter((t) => t.category === 'consent').map((t) => t.id))

  const completedDocs = await fetchAllRows<{ patient_id: string; template_id: string | null }>(
    'patient_docs',
    'patient_id, template_id',
    (q) => q.not('completed_at', 'is', null).not('template_id', 'is', null),
  )
  patientIdsWithDataProtection.value = new Set(completedDocs.filter((d) => d.template_id && dataProtectionTemplateIds.has(d.template_id)).map((d) => d.patient_id))
  patientIdsWithConsent.value = new Set(completedDocs.filter((d) => d.template_id && consentTemplateIds.has(d.template_id)).map((d) => d.patient_id))
}
onMounted(load)

async function ensureBalancesLoaded() {
  if (balancesLoaded.value || balancesLoading.value) return
  balancesLoading.value = true
  balancesFailed.value = false
  try {
    const rows = await fetchAllRows<{ patient_id: string; balance_cents: number }>('patient_live_balances', 'patient_id, balance_cents', undefined, 'patient_id')
    balanceByPatient.value = new Map(rows.map((r) => [r.patient_id, r.balance_cents]))
    balancesLoaded.value = true
  } catch {
    balancesFailed.value = true
  }
  balancesLoading.value = false
}

function label(p: PatientRow) {
  return fullNameOf(p)
}
const ageOf = (p: PatientRow) => patientAge(p.date_of_birth)
const memberById = computed(() => new Map(teamMembers.value.map((m) => [m.id, m.full_name])))
const nameById = computed(() => new Map(patients.value.map((p) => [p.id, label(p)])))

// -- Generate New Export -----------------------------------------------
const dataType = ref('patients')
const dateRange = ref<DateRange | null>(null)
// What the patients' date range reads: the day the record was created, or the
// day the patient first came. A clinic that imported its history has every
// old patient "created" on the import's day, so "new patients last month" is
// the first visit, not the created date.
const dateBasis = ref<'created' | 'first_visit'>('created')
const dateRangeOpen = ref(false)
const dateRangeRoot = ref<HTMLElement | null>(null)
useDismissOnOutside(dateRangeRoot, dateRangeOpen)
const customFrom = ref('')
const customTo = ref('')

function selectPreset(preset: (typeof STANDARD_PRESETS)[number]) {
  dateRange.value = computePresetRange(preset)
  dateRangeOpen.value = false
}
function applyCustomRange() {
  if (!customFrom.value || !customTo.value || customFrom.value > customTo.value) return
  dateRange.value = { from: customFrom.value, to: customTo.value }
  dateRangeOpen.value = false
}
function clearDateRange() {
  dateRange.value = null
  customFrom.value = ''
  customTo.value = ''
  dateRangeOpen.value = false
}
const dateRangeLabel = computed(() =>
  dateRange.value ? `${formatShortDateYear(dateRange.value.from)} – ${formatShortDateYear(dateRange.value.to)}` : t('Select date range…', 'Selecciona un periodo…'),
)

const filterMissingEmail = ref(false)
const filterMissingPhone = ref(false)
const filterMissingDataProtection = ref(false)
const filterMissingConsent = ref(false)
const filterMissingNextAppointment = ref(false)
const filterNeedsToPay = ref(false)
const filterAgeMin = ref('')
const filterAgeMax = ref('')

watch(filterNeedsToPay, (on) => {
  if (on) ensureBalancesLoaded()
})

const matchingPatients = computed(() => {
  let rows = patients.value
  if (dateRange.value && dateBasis.value === 'first_visit') {
    const { from, to } = dateRange.value
    rows = rows.filter((p) => {
      const day = firstVisitByPatient.value.get(p.id)
      return !!day && day >= from && day <= to
    })
  } else if (dateRange.value) {
    const { from, to } = dateRange.value
    rows = rows.filter((p) => {
      const day = localDay(p.created_at)
      return day >= from && day <= to
    })
  }
  if (filterMissingEmail.value) rows = rows.filter((p) => !p.email)
  if (filterMissingPhone.value) rows = rows.filter((p) => !patientIdsWithPhone.value.has(p.id))
  if (filterMissingDataProtection.value) rows = rows.filter((p) => !patientIdsWithDataProtection.value.has(p.id))
  if (filterMissingConsent.value) rows = rows.filter((p) => !patientIdsWithConsent.value.has(p.id))
  if (filterMissingNextAppointment.value) rows = rows.filter((p) => !patientIdsWithFutureAppointment.value.has(p.id))
  if (filterNeedsToPay.value) rows = rows.filter((p) => (balanceByPatient.value.get(p.id) ?? 0) < 0)
  const min = filterAgeMin.value ? parseInt(filterAgeMin.value, 10) : null
  const max = filterAgeMax.value ? parseInt(filterAgeMax.value, 10) : null
  if (min != null || max != null) {
    rows = rows.filter((p) => {
      const age = ageOf(p)
      if (age == null) return false
      if (min != null && age < min) return false
      if (max != null && age > max) return false
      return true
    })
  }
  return rows
})

const activeFilterLabels = computed(() => {
  const labels: string[] = []
  if (filterMissingEmail.value) labels.push(t('Missing email', 'Sin correo'))
  if (filterMissingPhone.value) labels.push(t('Missing phone', 'Sin teléfono'))
  if (filterMissingDataProtection.value) labels.push(t('Missing data protection form', 'Sin formulario de protección de datos'))
  if (filterMissingConsent.value) labels.push(t('Missing consent form', 'Sin formulario de consentimiento'))
  if (filterMissingNextAppointment.value) labels.push(t('Missing next appointment', 'Sin próxima cita'))
  if (filterNeedsToPay.value) labels.push(t('Needs to pay', 'Pendiente de pago'))
  if (filterAgeMin.value || filterAgeMax.value) labels.push(t(`Age ${filterAgeMin.value || '0'}–${filterAgeMax.value || '∞'}`, `Edad ${filterAgeMin.value || '0'}–${filterAgeMax.value || '∞'}`))
  return labels
})

const generatedExports = ref<GeneratedExport[]>([])
onUnmounted(() => {
  for (const e of generatedExports.value) URL.revokeObjectURL(e.blobUrl)
})

const exportError = ref('')
const authedFetch = useAuthedFetch()
// Appointments: every one of the period (with its status), or only the visits that took place.
const includeAllStatuses = ref(false)

function pushExport(csv: string, filename: string, rowCount: number, filterSummary: string) {
  const blobUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = blobUrl
  a.download = filename
  a.click()
  generatedExports.value.unshift({
    id: crypto.randomUUID(),
    dataTypeLabel: DATA_TYPES.value.find((d) => d.value === dataType.value)?.label ?? dataType.value,
    filterSummary,
    rowCount,
    generatedAt: new Date().toISOString(),
    blobUrl,
    filename,
  })
}

async function generateAppointmentsExport() {
  if (!dateRange.value) return
  const { from, to } = dateRange.value
  const r = await authedFetch<{ csv: string; count: number }>('/api/reports/visits-export', { method: 'POST', body: { from, to, allStatuses: includeAllStatuses.value } })
  logAccess('export', null, { export: 'appointments', from, to, rows: r.count })
  pushExport(
    r.csv,
    `citas-${from}-a-${to}-${generatedExports.value.length + 1}.csv`,
    r.count,
    [dateRangeLabel.value, includeAllStatuses.value ? t('All statuses', 'Todos los estados') : t('Attended only', 'Solo atendidas')].join(' · '),
  )
}

const generating = ref(false)
async function generateExport() {
  generating.value = true
  exportError.value = ''
  if (dataType.value === 'appointments') {
    try {
      await generateAppointmentsExport()
    } catch (e: any) {
      exportError.value = e?.data?.statusMessage ?? t("Couldn't generate the export.", 'No se ha podido generar la exportación.')
    } finally {
      generating.value = false
    }
    return
  }
  await ensureBalancesLoaded()
  // The Balance column and "needs to pay" read them: without them everyone
  // would be exported owing 0,00.
  if (!balancesLoaded.value) {
    exportError.value = t("Couldn't load the balances, so the export was not made.", 'No se han podido cargar los saldos, así que no se ha generado la exportación.')
    generating.value = false
    return
  }
  const rows = matchingPatients.value
  const csv = Papa.unparse(
    csvSafeRows(rows.map((p) => ({
      [t('First name', 'Nombre')]: p.first_name,
      [t('Last name', 'Apellidos')]: p.last_name ?? '',
      [t('Email', 'Correo electrónico')]: p.email ?? '',
      [t('Phone', 'Teléfono')]: phoneByPatient.value.get(p.id) ?? '',
      [t('Date of birth', 'Fecha de nacimiento')]: p.date_of_birth ?? '',
      [t('Age', 'Edad')]: ageOf(p) ?? '',
      [t('Practitioner', 'Profesional')]: p.default_practitioner_id ? (memberById.value.get(p.default_practitioner_id) ?? '') : t('Unassigned', 'Sin asignar'),
      [t('Origin', 'Origen')]: p.referral_source ?? '',
      [t('Referred by', 'Recomendado por')]: p.referred_by_patient_id ? (nameById.value.get(p.referred_by_patient_id) ?? '') : '',
      [t('First visit', 'Primera visita')]: firstVisitByPatient.value.get(p.id) ?? '',
      [t('Created', 'Fecha de alta')]: localDay(p.created_at),
      [withCurrencySymbol(t('Balance (€)', 'Saldo (€)'))]: ((balanceByPatient.value.get(p.id) ?? 0) / 100).toFixed(2).replace('.', ','),
      [t('Has next appointment', 'Tiene próxima cita')]: patientIdsWithFutureAppointment.value.has(p.id) ? t('Yes', 'Sí') : t('No', 'No'),
      [t('Data protection form signed', 'Formulario de protección de datos firmado')]: patientIdsWithDataProtection.value.has(p.id) ? t('Yes', 'Sí') : t('No', 'No'),
      [t('Consent form signed', 'Formulario de consentimiento firmado')]: patientIdsWithConsent.value.has(p.id) ? t('Yes', 'Sí') : t('No', 'No'),
      [t('Status', 'Estado')]: p.status,
      [t('Tags', 'Etiquetas')]: p.tags.join('; '),
      [t('ID', 'ID')]: p.id,
    }))),
    // Semicolons, a BOM and decimal commas, as every other export: what Excel opens in columns.
    { delimiter: ';' },
  )
  logAccess('export', null, { export: 'data_exports', rows: rows.length })
  pushExport(
    `\uFEFF${csv}`,
    `patients-export-${today.value}-${generatedExports.value.length + 1}.csv`,
    rows.length,
    [dateRange.value ? `${dateBasis.value === 'first_visit' ? t('First visit', 'Primera visita') : t('Created', 'Fecha de alta')}: ${dateRangeLabel.value}` : null, ...activeFilterLabels.value].filter(Boolean).join(' · ') || t('All patients', 'Todos los pacientes'),
  )
  generating.value = false
}

function redownload(exp: GeneratedExport) {
  const a = document.createElement('a')
  a.href = exp.blobUrl
  a.download = exp.filename
  a.click()
}

// What "Download PDF" reads: the sections below marked data-pdf-block,
// and the figure tiles (components/reports/Stat.vue).
const pdfRoot = ref<HTMLElement | null>(null)

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Data Exports', 'Exportaciones de datos')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Data Exports', 'Exportaciones de datos')" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <div v-if="loading" class="mx-auto max-w-3xl space-y-3 border-t border-line-divider pt-4">
        <UiSkeleton class="h-4 w-48 rounded-ctlSm" />
        <UiSkeleton class="h-3 w-64 rounded-ctlSm" />
        <UiSkeleton class="h-9 w-full max-w-xs rounded-ctl" />
      </div>

      <ReportsLoadFailed v-else-if="failed" class="mx-auto max-w-3xl" @retry="load" />
      <div v-else class="mx-auto max-w-3xl space-y-6">
        <div class="border-t border-line-divider pt-4">
          <h3 class="text-[15px] font-semibold text-ink-900">{{ t('Generate New Export', 'Generar nueva exportación') }}</h3>
          <p class="mt-0.5 text-[12.5px] text-ink-muted2">{{ t('Select the data type, date range, and any filters for your export.', 'Selecciona el tipo de datos, el periodo y los filtros para tu exportación.') }}</p>

          <div class="mt-4">
            <label :for="`${fieldId}-dataType`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Data Type', 'Tipo de datos') }}</label>
            <UiSelect :id="`${fieldId}-dataType`" v-model="dataType" data-cy="data-export-type" class="mt-1 w-full max-w-xs">
              <option v-for="dt in DATA_TYPES" :key="dt.value" :value="dt.value">{{ dt.label }}</option>
            </UiSelect>
            <p v-if="!EXPORTABLE.includes(dataType)" class="mt-1 text-[12px] text-warning-text">{{ t("This data type isn't available to export yet.", 'Este tipo de datos todavía no se puede exportar.') }}</p>
          </div>

          <div ref="dateRangeRoot" class="relative mt-4 max-w-xs">
            <template v-if="dataType === 'appointments'">
              <label class="block text-[12.5px] font-normal text-ink-600">{{ t('Appointment Date Range', 'Periodo de las citas') }}</label>
              <p class="mt-0.5 text-[11.5px] text-ink-faint2">{{ t('Required: the appointments on these days, up to a year', 'Obligatorio: las citas de esos días, hasta un año') }}</p>
            </template>
            <template v-else>
              <label :for="`${fieldId}-dateBasis`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Date Range', 'Periodo') }}</label>
              <UiSelect :id="`${fieldId}-dateBasis`" v-model="dateBasis" data-cy="data-export-date-basis" class="mt-1 w-full">
                <option value="created">{{ t('By the date the patient was created', 'Por la fecha de alta del paciente') }}</option>
                <option value="first_visit">{{ t('By the date of their first visit', 'Por la fecha de su primera visita') }}</option>
              </UiSelect>
              <p class="mt-1 text-[11.5px] text-ink-faint2">{{ dateBasis === 'first_visit' ? t('New patients: whose first completed visit falls in the period', 'Pacientes nuevos: su primera visita realizada cae en el periodo') : t('Imported patients are created on the day of the import', 'Los pacientes importados tienen de alta el día de la importación') }}</p>
            </template>
            <button
              data-cy="data-export-range"
              type="button"
              aria-haspopup="dialog"
              :aria-expanded="dateRangeOpen"
              class="mt-1 flex h-9 w-full items-center justify-between rounded-ctl border border-line-control bg-surface px-3 text-[13px] text-ink-700 hover:border-line-controlHover touch:h-11"
              @click="dateRangeOpen = !dateRangeOpen"
            >
              <span class="flex items-center gap-2">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" class="shrink-0 text-ink-faint">
                  <rect x="2" y="3" width="12" height="11" rx="1.3" />
                  <path d="M2 6.5h12M5 1.5v3M11 1.5v3" stroke-linecap="round" />
                </svg>
                {{ dateRangeLabel }}
              </span>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="shrink-0 text-ink-faint"><path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>

            <div v-if="dateRangeOpen" class="absolute left-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-ctl border border-line bg-surface p-2 shadow-popover">
              <button
                v-for="p in STANDARD_PRESETS"
                :key="p.label"
                type="button"
                class="block w-full rounded-ctlSm px-2 py-1.5 text-left text-[13px] text-ink-600 hover:bg-surface-subtle touch:py-2.5"
                @click="selectPreset(p)"
              >
                {{ t(p.label ?? '', p.labelEs ?? p.label ?? '') }}
              </button>
              <div class="mt-1 border-t border-line-divider pt-2">
                <p class="px-2 text-[13px] font-normal text-ink-muted">{{ t('Custom range', 'Periodo personalizado') }}</p>
                <div class="mt-1 flex items-center gap-1.5 px-2">
                  <UiInput v-model="customFrom" type="date" :max="customTo || undefined" size="sm" class="min-w-0 flex-1 !px-1.5 tabular-nums" />
                  <span class="shrink-0 text-ink-faint2">–</span>
                  <UiInput v-model="customTo" type="date" :min="customFrom || undefined" size="sm" class="min-w-0 flex-1 !px-1.5 tabular-nums" />
                </div>
                <UiBtn variant="primary" size="sm" class="mt-2 w-full" :disabled="!customFrom || !customTo" data-cy="data-export-range-apply" @click="applyCustomRange">
                  {{ t('Apply', 'Aplicar') }}
                </UiBtn>
                <UiBtn variant="ghost" size="sm" class="mt-1 w-full" @click="clearDateRange">
                  {{ t('Clear (all time)', 'Borrar (todo el tiempo)') }}
                </UiBtn>
              </div>
            </div>
          </div>

          <div v-if="dataType === 'appointments'" class="mt-5 border-t border-line-divider pt-4">
            <p class="text-[12.5px] font-normal text-ink-600">{{ t('Filters', 'Filtros') }}</p>
            <label class="mt-2 flex items-center gap-2 text-[13px] text-ink-700">
              <input v-model="includeAllStatuses" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" data-cy="data-export-all-statuses" />
              {{ t('Include cancelled, missed and unmarked appointments', 'Incluir citas canceladas, no asistidas y sin marcar') }}
            </label>
            <p class="mt-1 text-[11.5px] text-ink-faint2">{{ t('Otherwise only the visits that took place: completed, or checked in.', 'Si no, solo las visitas que se hicieron: completadas o con llegada registrada.') }}</p>
          </div>

          <div v-else class="mt-5 border-t border-line-divider pt-4">
            <p class="text-[12.5px] font-normal text-ink-600">{{ t('Filters', 'Filtros') }}</p>
            <div class="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
              <label class="flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="filterMissingEmail" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
                {{ t('Missing email', 'Sin correo') }}
              </label>
              <label class="flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="filterMissingPhone" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
                {{ t('Missing phone number', 'Sin número de teléfono') }}
              </label>
              <label class="flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="filterMissingDataProtection" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
                {{ t('Missing data protection form', 'Sin formulario de protección de datos') }}
              </label>
              <label class="flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="filterMissingConsent" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
                {{ t('Missing consent form', 'Sin formulario de consentimiento') }}
              </label>
              <label class="flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="filterMissingNextAppointment" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
                {{ t('Missing next appointment', 'Sin próxima cita') }}
              </label>
              <label class="flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="filterNeedsToPay" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
                {{ t('Patient needs to pay', 'El paciente tiene un pago pendiente') }}
                <span v-if="filterNeedsToPay && balancesLoading" class="text-[11.5px] text-ink-faint2">{{ t('(loading balances…)', '(cargando saldos…)') }}</span>
              </label>
            </div>
            <div class="mt-3 flex items-center gap-2">
              <label :for="`${fieldId}-filterAgeMin`" class="text-[13px] text-ink-700">{{ t('Age', 'Edad') }}</label>
              <UiInput :id="`${fieldId}-filterAgeMin`" v-model="filterAgeMin" type="number" min="0" :placeholder="t('Min', 'Mín.')" size="sm" class="w-20 tabular-nums" />
              <span class="text-ink-faint2">–</span>
              <UiInput v-model="filterAgeMax" type="number" min="0" :placeholder="t('Max', 'Máx.')" size="sm" class="w-20 tabular-nums" />
            </div>
          </div>

          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line-divider pt-4">
            <p v-if="exportError" role="alert" class="text-[12.5px] text-danger-text">{{ exportError }}</p>
            <p v-else-if="dataType === 'appointments'" class="text-[12.5px] text-ink-muted2">{{ dateRange ? t('Each row: date, patient, DNI/NIE, practitioner and what was charged.', 'Cada fila: fecha, paciente, DNI/NIE, profesional y lo cobrado.') : t('Choose the period first.', 'Elige primero el periodo.') }}</p>
            <p v-else class="text-[12.5px] text-ink-muted2" data-cy="data-export-count" :data-count="matchingPatients.length">{{ t(`${matchingPatients.length} patient${matchingPatients.length === 1 ? '' : 's'} match${matchingPatients.length === 1 ? 'es' : ''} right now`, `${matchingPatients.length} paciente${matchingPatients.length === 1 ? '' : 's'} coincide${matchingPatients.length === 1 ? '' : 'n'} ahora mismo`) }}</p>
            <UiBtn variant="primary" :disabled="!EXPORTABLE.includes(dataType) || (dataType === 'appointments' && !dateRange) || generating || exportsBlocked" data-cy="data-export-generate" @click="generateExport">{{ generating ? t('Generating…', 'Generando…') : t('Generate Export', 'Generar exportación') }}</UiBtn>
            <ExportTrialTip />
          </div>
        </div>

        <UiEmptyState
          v-if="generatedExports.length === 0"
          class="!py-0"
          :title="t('No exports generated', 'No se han generado exportaciones')"
          :description="t('To generate a data export, choose from the options above.', 'Para generar una exportación de datos, elige entre las opciones anteriores.')"
        >
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <ellipse cx="12" cy="5" rx="8" ry="3" />
              <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
              <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
            </svg>
          </template>
        </UiEmptyState>

        <div v-else class="border-t border-line-divider" data-pdf-block="image">
          <p class="border-b border-line-divider px-4 py-2.5 text-[12.5px] font-normal text-ink-600">{{ t('Generated this session', 'Generado en esta sesión') }}</p>
          <ul class="divide-y divide-line-row">
            <li v-for="exp in generatedExports" :key="exp.id" class="flex items-center justify-between gap-3 px-4 py-3">
              <div class="min-w-0">
                <p class="truncate text-[13px] font-normal text-ink-900">{{ exp.dataTypeLabel }} — {{ t(`${exp.rowCount} row${exp.rowCount === 1 ? '' : 's'}`, `${exp.rowCount} fila${exp.rowCount === 1 ? '' : 's'}`) }}</p>
                <p class="truncate text-[12px] text-ink-muted2">{{ exp.filterSummary }} · {{ new Date(exp.generatedAt).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' }) }}</p>
              </div>
              <UiBtn variant="ghost" size="sm" class="shrink-0" data-pdf-skip :disabled="exportsBlocked" @click="redownload(exp)">{{ t('Download CSV', 'Descargar CSV') }}</UiBtn>
            </li>
          </ul>
        </div>

        <div class="border-t border-line-divider pt-4" data-pdf-block="image">
          <h3 class="text-[13.5px] font-semibold text-ink-800">{{ t('Patients per practitioner', 'Pacientes por profesional') }}</h3>
          <ul class="mt-2 space-y-1.5">
            <li
              v-for="row in [...teamMembers.map((m) => ({ id: m.id, label: m.full_name })), { id: '__none', label: t('Unassigned', 'Sin asignar') }]
                .map((m) => ({ ...m, count: patients.filter((p) => (p.default_practitioner_id ?? '__none') === m.id).length }))
                .filter((r) => r.count > 0)
                .sort((a, b) => b.count - a.count)"
              :key="row.id"
              class="flex items-center justify-between text-[13px]"
            >
              <span class="text-ink-600">{{ row.label }}</span>
              <span class="tabular-nums font-normal text-ink-900">{{ row.count }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>
