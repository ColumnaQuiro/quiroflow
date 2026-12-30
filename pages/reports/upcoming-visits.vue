<script setup lang="ts">
import { Bar } from 'vue-chartjs'
import { chartColor } from '~/utils/chartSetup'

const supabase = useSupabaseClient()
const t = useT()
const { reportsPractitionerId } = useOwnScope()

interface AppointmentRow { starts_at: string; status: string }

const monthOffset = ref(0)
const loading = ref(true)
const rows = ref<AppointmentRow[]>([])
const prevMonthCount = ref(0)

function monthStart(offset: number) {
  const d = new Date()
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  d.setMonth(d.getMonth() + offset)
  return d
}
function daysInMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

const rangeStart = computed(() => monthStart(monthOffset.value))
const rangeEnd = computed(() => addMonths(rangeStart.value, 1))
const monthLabel = computed(() => rangeStart.value.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'long', year: 'numeric' }))

// Clicking through months quickly starts a run per click; only the latest
// may write, or a slow earlier answer shows the wrong month's figures.
let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  const prevStart = addMonths(rangeStart.value, -1)

  // Every page of them: one read stops at 1,000 rows, and a busy clinic's
  // month was shown as exactly that many. An eliminated visit is not one.
  let current_ = supabase
    .from('appointments')
    .select('starts_at, status')
    .is('deleted_at', null)
    .gte('starts_at', rangeStart.value.toISOString())
    .lt('starts_at', rangeEnd.value.toISOString())
  let previous = supabase
    .from('appointments')
    .select('*', { count: 'exact', head: true })
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .gte('starts_at', prevStart.toISOString())
    .lt('starts_at', rangeStart.value.toISOString())
  // reports_own_only: this report has no practitioner picker to pin, so the
  // restriction goes straight onto both counts.
  if (reportsPractitionerId.value) {
    current_ = current_.eq('practitioner_id', reportsPractitionerId.value)
    previous = previous.eq('practitioner_id', reportsPractitionerId.value)
  }
  const byStart = current_.order('starts_at').order('id')
  let current: AppointmentRow[]
  let prevCount: number | null
  try {
    ;[current, { count: prevCount }] = await Promise.all([fetchAllRows<AppointmentRow>((from, to) => byStart.range(from, to)), previous])
  } catch (e) {
    if (mine !== run) return
    console.error('upcoming visits: could not be read', e)
    useToast().showToast(t('The visits could not be loaded. Try again.', 'No se han podido cargar las visitas. Vuelve a intentarlo.'), 'error')
    loading.value = false
    return
  }
  if (mine !== run) return

  rows.value = current
  prevMonthCount.value = prevCount ?? 0
  loading.value = false
}
onMounted(load)
watch(monthOffset, load)

// A cancelled or missed visit is not one that will be seen: it stays in the
// day chart, in its own colour, and out of every figure.
const counted = computed(() => rows.value.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show'))
const totalCount = computed(() => counted.value.length)
const changePct = computed(() => {
  if (prevMonthCount.value === 0) return null
  return Math.round(((totalCount.value - prevMonthCount.value) / prevMonthCount.value) * 100)
})

const byDay = computed(() => {
  const n = daysInMonth(rangeStart.value)
  const scheduled = new Array(n).fill(0)
  const cancelledNoShow = new Array(n).fill(0)
  for (const r of rows.value) {
    const day = new Date(r.starts_at).getDate() - 1
    if (r.status === 'cancelled' || r.status === 'no_show') cancelledNoShow[day]++
    else scheduled[day]++
  }
  return { labels: Array.from({ length: n }, (_, i) => String(i + 1)), scheduled, cancelledNoShow }
})

const dayChartData = computed(() => ({
  labels: byDay.value.labels,
  datasets: [
    { label: t('Kept', 'Mantenidas'), data: byDay.value.scheduled, backgroundColor: chartColor('ink-900') },
    { label: t('Cancelled / No-show', 'Canceladas / No presentado'), data: byDay.value.cancelledNoShow, backgroundColor: chartColor('chart-cancelled') },
  ],
}))
const dayChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } },
  plugins: { legend: { position: 'bottom' as const } },
}

const WEEKDAY_LABELS = computed(() => [
  t('Mon', 'lun'),
  t('Tue', 'mar'),
  t('Wed', 'mié'),
  t('Thu', 'jue'),
  t('Fri', 'vie'),
  t('Sat', 'sáb'),
  t('Sun', 'dom'),
])
const byWeekday = computed(() => {
  const counts = new Array(7).fill(0)
  for (const r of counted.value) {
    const jsDay = new Date(r.starts_at).getDay() // 0=Sun
    const idx = jsDay === 0 ? 6 : jsDay - 1
    counts[idx]++
  }
  return counts
})
const weekdayChartData = computed(() => ({
  labels: WEEKDAY_LABELS.value,
  datasets: [{ label: t('Appointments', 'Citas'), data: byWeekday.value, backgroundColor: chartColor('ink-900') }],
}))
const weekdayChartOptions = {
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
    <UiPageHeader :title="t('Upcoming Visits', 'Próximas visitas')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Upcoming Visits', 'Próximas visitas')" :extra="[monthLabel]" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <p class="text-[13px] text-ink-muted2">
        {{ t('Use it to gauge ad spend, spot maintenance-retention gaps, and predict how the month will close.', 'Úsalo para calibrar el gasto en publicidad, detectar huecos de retención de mantenimiento y predecir cómo cerrará el mes.') }}
      </p>

      <div class="mt-4 flex items-center gap-2">
        <UiBtn size="sm" class="touch:h-11 touch:w-11" :aria-label="t('Previous month', 'Mes anterior')" @click="monthOffset--"><UiChevron dir="left" /></UiBtn>
        <!-- A floor on the width, so the arrows stay put while the month's
        name changes length under them. -->
        <span class="min-w-[8.5rem] text-center text-[13px] font-normal capitalize text-ink-700">{{ monthLabel }}</span>
        <UiBtn size="sm" class="touch:h-11 touch:w-11" :aria-label="t('Next month', 'Mes siguiente')" @click="monthOffset++"><UiChevron dir="right" /></UiBtn>
        <UiBtn v-if="monthOffset !== 0" variant="ghost" size="sm" class="touch:h-11" @click="monthOffset = 0">{{ t('Today', 'Hoy') }}</UiBtn>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-y-5 border-b border-line-divider pb-6 sm:grid-cols-3">
        <ReportsStat :label="t('Total this month', 'Total este mes')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ totalCount }}</p>
        </ReportsStat>
        <ReportsStat :label="t('vs. previous month', 'vs. mes anterior')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold" :class="!changePct ? 'text-ink-900' : changePct < 0 ? 'text-danger-text' : 'text-success-text'">
            {{ changePct === null ? '—' : `${changePct > 0 ? '+' : ''}${changePct}%` }}
          </p>
        </ReportsStat>
        <ReportsStat :label="t('Daily average', 'Media diaria')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ (totalCount / daysInMonth(rangeStart)).toFixed(1) }}</p>
        </ReportsStat>
      </div>

      <ReportsModule class="mt-4" :title="t('By day of month', 'Por día del mes')" :loading="loading" chart-height="h-72">
        <div class="mt-3 h-72"><Bar :data="dayChartData" :options="dayChartOptions" /></div>
      </ReportsModule>

      <ReportsModule
        class="mt-4"
        :title="t('By day of week', 'Por día de la semana')"
        :description="t('Which weekdays fill up fastest — useful for staffing and ad scheduling.', 'Qué días de la semana se llenan más rápido — útil para la plantilla y la publicidad.')"
        :loading="loading"
      >
        <div class="mt-3 h-64"><Bar :data="weekdayChartData" :options="weekdayChartOptions" /></div>
      </ReportsModule>
    </div>
  </div>
</template>
