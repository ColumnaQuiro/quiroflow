<script setup lang="ts">
import { Bar } from 'vue-chartjs'
import { chartColor } from '~/utils/chartSetup'
import { computePresetRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'

const supabase = useSupabaseClient()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()

interface AppointmentRow { starts_at: string; status: string }

const range = ref(computePresetRange({ months: 1 }))
// reports_own_only: pinned to the viewer, with the picker hidden (useOwnScope).
const { reportsPractitionerId } = useOwnScope()
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
const loading = ref(true)
const failed = ref(false)
const rows = ref<AppointmentRow[]>([])

// A range or filter picked while this is in flight starts another run; only
// the latest may write, or a slow earlier answer lands over the newer one.
let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  const { from, to } = rangeBounds(range.value)
  const result = await fetchAllRows<AppointmentRow>((f, t) => {
    // Deleted appointments are gone everywhere else in the app -- the
    // calendar, Statistics, report pages -- and were still counted here.
    let query = supabase.from('appointments').select('starts_at, status').is('deleted_at', null).gte('starts_at', from.toISOString()).lte('starts_at', to.toISOString())
    if (practitionerFilter.value) query = query.eq('practitioner_id', practitionerFilter.value)
    if (clinicFilter.value) query = query.eq('clinic_id', clinicFilter.value)
    return query.order('id').range(f, t)
  }).catch(() => null)
  if (mine !== run) return
  if (!result) {
    failed.value = true
    loading.value = false
    return
  }
  rows.value = result
  loading.value = false
}
onMounted(() => {
  load()
  loadFilterOptions()
})
watch([range, practitionerFilter, clinicFilter], load)

const SHIFTS = computed(() => [
  { key: 'morning', label: t('Morning (before 12pm)', 'Mañana (antes de las 12h)'), test: (h: number) => h < 12 },
  { key: 'afternoon', label: t('Afternoon (12–4pm)', 'Tarde (12–16h)'), test: (h: number) => h >= 12 && h < 16 },
  { key: 'evening', label: t('Evening (4pm+)', 'Noche (a partir de las 16h)'), test: (h: number) => h >= 16 },
])

const shiftStats = computed(() => {
  return SHIFTS.value.map((shift) => {
    const inShift = rows.value.filter((r) => shift.test(new Date(r.starts_at).getHours()))
    const completed = inShift.filter((r) => r.status === 'completed').length
    const noShow = inShift.filter((r) => r.status === 'no_show').length
    const cancelled = inShift.filter((r) => r.status === 'cancelled').length
    const booked = inShift.filter((r) => r.status === 'booked').length
    const total = inShift.length
    const finished = completed + noShow // completed or definitively didn't show
    return {
      ...shift,
      total,
      completed,
      noShow,
      cancelled,
      booked,
      showRate: finished === 0 ? null : Math.round((completed / finished) * 100),
    }
  })
})

const shiftChartData = computed(() => ({
  labels: SHIFTS.value.map((s) => s.label),
  datasets: [
    { label: t('Completed', 'Completadas'), data: shiftStats.value.map((s) => s.completed), backgroundColor: chartColor('ink-900') },
    { label: t('No-show', 'No presentado'), data: shiftStats.value.map((s) => s.noShow), backgroundColor: chartColor('danger-text') },
    { label: t('Cancelled', 'Canceladas'), data: shiftStats.value.map((s) => s.cancelled), backgroundColor: chartColor('chart-cancelled') },
    { label: t('Booked (upcoming)', 'Reservadas (próximas)'), data: shiftStats.value.map((s) => s.booked), backgroundColor: chartColor('chart-projected') },
  ],
}))
const shiftChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } },
  plugins: { legend: { position: 'bottom' as const } },
}

// 8:00 to 20:00, stretched to the earliest and latest visit there is.
const hours = computed(() => {
  const seen = rows.value.map((r) => new Date(r.starts_at).getHours())
  const first = seen.reduce((a, h) => Math.min(a, h), 8)
  const last = seen.reduce((a, h) => Math.max(a, h), 19)
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
})
const hourLabels = computed(() => hours.value.map((h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`))
const byHour = computed(() => {
  const counts = hours.value.map(() => 0)
  for (const r of rows.value) counts[new Date(r.starts_at).getHours() - hours.value[0]!]!++
  return counts
})
const hourChartData = computed(() => ({
  labels: hourLabels.value,
  datasets: [{ label: t('Appointments', 'Citas'), data: byHour.value, backgroundColor: chartColor('ink-900') }],
}))
const hourChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
  plugins: { legend: { display: false } },
}

// What "Download PDF" reads: the sections below marked data-pdf-block,
// and the figure tiles (components/reports/Stat.vue).
const pdfRoot = ref<HTMLElement | null>(null)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Appointment Distribution', 'Distribución de citas')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Appointment Distribution', 'Distribución de citas')" :range="range" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <div class="flex flex-wrap items-center gap-2">
        <UiDateRangeSelect v-model="range" />
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" :locked-to="reportsPractitionerId" v-model:clinic-id="clinicFilter" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <ReportsLoadFailed v-if="failed" @retry="load" />
      <div v-else>

      <div class="mt-4 grid grid-cols-1 gap-y-5 border-b border-line-divider pb-6 sm:grid-cols-3">
        <ReportsStat v-for="s in shiftStats" :key="s.key" :label="s.label" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ s.total }}</p>
          <p class="text-[12px] text-ink-faint2">
            {{ s.showRate === null ? t('No completed history yet', 'Sin historial de citas completadas') : t(`${s.showRate}% show-up rate`, `${s.showRate}% de tasa de asistencia`) }}
          </p>
        </ReportsStat>
      </div>

      <ReportsModule class="mt-4" :title="t('By shift, by outcome', 'Por turno, por resultado')" :loading="loading" chart-height="h-72">
        <div class="mt-3 h-72"><Bar :data="shiftChartData" :options="shiftChartOptions" /></div>
      </ReportsModule>

      <ReportsModule class="mt-4" :title="t('By hour of day', 'Por hora del día')" :loading="loading">
        <div class="mt-3 h-64"><Bar :data="hourChartData" :options="hourChartOptions" /></div>
      </ReportsModule>
      </div>
    </div>
  </div>
</template>
