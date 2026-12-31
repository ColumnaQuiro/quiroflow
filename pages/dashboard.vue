<script setup lang="ts">
import { computePresetRange, getWeekRange } from '~/composables/useDateRangePresets'
import type { DateRange } from '~/composables/useDateRangePresets'
import type { AsyncComponentLoader, Component } from 'vue'
import { widgetDef, NEXT_SIZE, PANEL_COVERED_TYPES } from '~/utils/dashboardWidgets'
import DashboardWidgetLoading from '~/components/dashboard/WidgetLoading.vue'

// <component :is="'StringName'"> doesn't resolve Nuxt's auto-imported
// components at runtime -- auto-import only rewrites literal tags found in
// templates at build time. A local map is needed for dynamic-by-string
// resolution.
//
// Each widget is its own chunk, fetched when a layout first shows it. They
// were fifteen static imports, so every visit downloaded and parsed all of
// them -- the charts among them -- for a layout that shows eleven or fewer.
// Only the widgets a person can still add are here: the rest became the
// Panel's own block (PANEL_COVERED_TYPES).
// Not suspensible: the page's own <Suspense> would otherwise take the wait
// over and the frame would sit empty; this way it holds a skeleton until the
// widget arrives and draws its own. A chunk that fails to load reaches
// WidgetFrame like any widget error, with its "Try again".
const widget = (loader: AsyncComponentLoader) => defineAsyncComponent({ loader, loadingComponent: DashboardWidgetLoading, delay: 0, suspensible: false })
const WIDGET_COMPONENTS: Record<string, Component> = {
  DashboardVisitsByTypeWidget: widget(() => import('~/components/dashboard/VisitsByTypeWidget.vue')),
  DashboardTotalPatientsWidget: widget(() => import('~/components/dashboard/TotalPatientsWidget.vue')),
  DashboardAppointmentDistributionMiniWidget: widget(() => import('~/components/dashboard/AppointmentDistributionMiniWidget.vue')),
  DashboardStatisticsMiniWidget: widget(() => import('~/components/dashboard/StatisticsMiniWidget.vue')),
  DashboardMembershipsMiniWidget: widget(() => import('~/components/dashboard/MembershipsMiniWidget.vue')),
  DashboardUpcomingVisitsMiniWidget: widget(() => import('~/components/dashboard/UpcomingVisitsMiniWidget.vue')),
  DashboardMonthlyGoalsWidget: widget(() => import('~/components/dashboard/MonthlyGoalsWidget.vue')),
}

// Only widgets that actually read the dateRange prop get the period beside
// their title: memberships_mini and upcoming_visits_mini count the calendar
// month (and their rows say so), so a date range above them was a claim about
// figures it did not describe.
const PERIOD_SCOPED_TYPES = new Set(['appointment_distribution_mini', 'statistics_mini', 'visits_by_type'])

const store = useAccountStore()
const { practitioners, load: loadFilterOptions } = useReportFilterOptions()
const { widgets, loaded, load: loadLayout, save, add, remove, setSize, reorder } = useDashboardLayout()
const t = useT()
const { formatShortDate } = useDates()
const { preference: lang } = useLang()

const editing = ref(false)

// dashboard_scope. /dashboard stays reachable whatever it says -- it is where
// everyone lands after signing in, and where a refused route sends people --
// so the scope decides what is ON it rather than whether it opens:
//   'own'  -- every widget pinned to the viewer's own figures, the picker
//             hidden, and the two widgets that cannot be narrowed to one
//             practitioner (money owed on bonos, membership revenue) left out.
//   'none' -- no figures at all, and a sentence saying why.
// The route rule for /dashboard never ran (the middleware skips it to avoid
// a redirect loop), so until now 'none' only hid the sidebar link.
const { dashboardMode, dashboardPractitionerId } = useOwnScope()
const CLINIC_WIDE_WIDGETS = new Set(['debtors_mini', 'memberships_mini'])
const practitionerFilter = ref(dashboardPractitionerId.value ?? '')
// An owner-only widget left in a layout (a role changed since) is not shown.
const widgetTitle = (type: string) => {
  const def = widgetDef(type)
  return def ? t(def.label, def.labelEs) : type
}
const ownerAllowed = (type: string) => !widgetDef(type)?.ownerOnly || store.isOwner
// The Panel's own block (figures, chart, "Para mirar", "Por profesional")
// replaced the widgets that said the same things; a saved layout that still
// names them does not draw them twice. See PANEL_COVERED_TYPES.
const visibleWidgets = computed(() =>
  (dashboardMode.value === 'own' ? widgets.value.filter((w) => !CLINIC_WIDE_WIDGETS.has(w.type)) : widgets.value).filter((w) => ownerAllowed(w.type) && !PANEL_COVERED_TYPES.has(w.type)),
)
const hiddenTypes = computed(() => (dashboardMode.value === 'own' ? [...CLINIC_WIDE_WIDGETS] : []))

// The period every figure on the Panel describes. A week and a month run to
// their end, so the visits still to come in them are counted; the money
// compares only the part that has happened (usePanelFigures).
type PeriodKey = 'today' | 'week' | 'last7' | 'last30' | 'month' | 'lastMonth'
const DEFAULT_PERIOD: PeriodKey = 'week'
// A string, not PeriodKey: it is a <select>'s v-model.
const period = ref<string>(DEFAULT_PERIOD)
function wholeMonth(): DateRange {
  const now = new Date()
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { from: computePresetRange({ months: 1 }).from, to: `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}` }
}
function rangeFor(key: string): DateRange {
  if (key === 'today') return computePresetRange({})
  if (key === 'week') return getWeekRange()
  if (key === 'last7') return computePresetRange({ days: 7 })
  if (key === 'last30') return computePresetRange({ days: 30 })
  if (key === 'month') return wholeMonth()
  return computePresetRange({ lastMonth: true })
}
const range = computed<DateRange>(() => rangeFor(period.value))
const periodOptions = computed(() => [
  { value: 'today', label: t('Today', 'Hoy') },
  { value: 'week', label: t('This week', 'Esta semana') },
  { value: 'last7', label: t('Last 7 days', 'Últimos 7 días') },
  { value: 'last30', label: t('Last 30 days', 'Últimos 30 días') },
  { value: 'month', label: t('This month', 'Este mes') },
  { value: 'lastMonth', label: t('Last month', 'Mes pasado') },
])
// The period inside a sentence ("visitas esta semana"), and the one before it.
const periodPhrase = computed(() => {
  if (period.value === 'today') return t('today', 'hoy')
  if (period.value === 'week') return t('this week', 'esta semana')
  if (period.value === 'last7') return t('in the last 7 days', 'en los últimos 7 días')
  if (period.value === 'last30') return t('in the last 30 days', 'en los últimos 30 días')
  if (period.value === 'month') return t('this month', 'este mes')
  return t('last month', 'el mes pasado')
})
const previousPhrase = computed(() => {
  if (period.value === 'today') return t('this point yesterday', 'ayer a estas alturas')
  if (period.value === 'week') return t('this point last week', 'la semana pasada a estas alturas')
  if (period.value === 'last7') return t('the 7 days before', 'los 7 días anteriores')
  if (period.value === 'last30') return t('the 30 days before', 'los 30 días anteriores')
  if (period.value === 'month') return t('this point last month', 'el mes pasado a estas alturas')
  return t('the month before', 'el mes anterior')
})
const chartTitle = computed(() => {
  if (period.value === 'today') return t('Visits today', 'Visitas hoy')
  if (period.value === 'week') return t('Visits this week', 'Visitas esta semana')
  if (period.value === 'last7') return t('Visits in the last 7 days', 'Visitas en los últimos 7 días')
  if (period.value === 'last30') return t('Visits in the last 30 days', 'Visitas en los últimos 30 días')
  if (period.value === 'month') return t('Visits this month', 'Visitas este mes')
  return t('Visits last month', 'Visitas el mes pasado')
})
const practitionerOptions = computed(() => [{ value: '', label: t('All practitioners', 'Todos los profesionales') }, ...practitioners.value.map((p) => ({ value: p.id, label: p.name }))])
const practitionerNames = computed(() => new Map(practitioners.value.map((p) => [p.id, p.name])))

const selectedPractitioner = computed(() => practitionerFilter.value || undefined)
const panel = usePanelFigures(range, selectedPractitioner, period)
const { figures, loading: figuresLoading, failed: figuresFailed } = panel

onMounted(() => {
  loadLayout()
  loadFilterOptions()
})

const draggedIndex = ref<number | null>(null)
function onDragStart(index: number) {
  draggedIndex.value = index
}
// Indexes in the rendered list are not indexes in the saved layout once
// "own" leaves widgets out, so a drag maps back through the widget's id.
function onDragOver(index: number) {
  if (draggedIndex.value === null || draggedIndex.value === index) return
  const from = widgets.value.findIndex((w) => w.id === visibleWidgets.value[draggedIndex.value!]?.id)
  const to = widgets.value.findIndex((w) => w.id === visibleWidgets.value[index]?.id)
  if (from >= 0 && to >= 0) reorder(from, to)
  draggedIndex.value = index
}

// Not before the saved layout has arrived. On a first visit in this browser
// (no cached copy) `widgets` is still empty while it loads, so a widget added
// then went onto an empty layout -- and load() answering a moment later
// replaced it with the stored or default one, taking the new widget with it.
// The button is disabled until then too; this is the floor under that.
async function toggleEditing() {
  if (!loaded.value) return
  if (editing.value) await save()
  editing.value = !editing.value
}

function onAddWidget(type: string) {
  add(type)
  save()
}

function onRemoveWidget(id: string) {
  remove(id)
  save()
}

function onCycleSize(id: string, currentSize: 'sm' | 'md' | 'lg') {
  setSize(id, NEXT_SIZE[currentSize])
  save()
}

// The keyboard and touch way to do what a drag does; saved with "Done", as a
// drag is.
function onMove(index: number, delta: -1 | 1) {
  const from = widgets.value.findIndex((w) => w.id === visibleWidgets.value[index]?.id)
  const to = widgets.value.findIndex((w) => w.id === visibleWidgets.value[index + delta]?.id)
  if (from >= 0 && to >= 0) reorder(from, to)
}

const widgetProps = computed(() => ({
  dateRange: range.value,
  practitionerId: selectedPractitioner.value,
}))

// Both of the strings below describe the viewer's own clock -- what time of
// day it is for them, and what day it is where they are. The server only has
// its own timezone, so it cannot know either, and computing them inside a
// plain computed() meant SSR and the browser could disagree.
//
// useState is what keeps that from being a hydration mismatch: the server's
// value travels in the payload, so the client's FIRST render is byte-identical
// to the server's, and onMounted then re-resolves against the viewer's real
// timezone and locale. A plain ref('') would also have hydrated cleanly, but
// at the cost of rendering the heading empty until mount.
function greetingBucket(hour: number) {
  if (hour < 12) return 'morning' as const
  if (hour < 18) return 'afternoon' as const
  return 'evening' as const
}
// The bucket, not the finished sentence -- storing the translated string would
// freeze it in whichever language the payload was built with.
const bucket = useState('dashboard-greeting', () => greetingBucket(new Date().getHours()))
onMounted(() => {
  bucket.value = greetingBucket(new Date().getHours())
})
const greeting = computed(() => {
  if (bucket.value === 'morning') return t('Good morning', 'Buenos días')
  if (bucket.value === 'afternoon') return t('Good afternoon', 'Buenas tardes')
  return t('Good evening', 'Buenas noches')
})
const firstName = computed(() => store.teamMember?.full_name?.split(' ')[0] ?? '')
// es-ES / en-GB rather than `undefined`, which means "whatever locale this
// runtime defaults to" -- Node's ICU during SSR and the viewer's browser
// locale after it. That disagreement rendered "Monday, September 14" on the
// server against "Monday 14 September" on the client, one hydration mismatch
// per dashboard load. en-GB because it is the day-month order the rest of the
// app writes dates in.
const dateLocale = computed(() => uiLocaleTag(lang.value))

// Same payload-then-correct treatment as the greeting. Worth stressing that
// the timezone half of this is a correctness bug, not just a cosmetic one: a
// clinic far enough from the server's timezone was told the wrong day
// outright, not merely a differently punctuated one.
function formatToday(locale: string) {
  return new Date().toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' })
}
// In the viewer's language from the first render: en-GB here showed a Spanish
// clinic "Sunday 8 November" until the page mounted.
const todayLabel = useState('dashboard-today', () => formatToday(dateLocale.value))
onMounted(() => {
  todayLabel.value = formatToday(dateLocale.value)
})

// Safe to format synchronously: these are plain days, which every timezone
// reads as the same one; only the wording varies.
function widgetMeta(type: string): string | undefined {
  if (!PERIOD_SCOPED_TYPES.has(type)) return undefined
  if (range.value.from === range.value.to) return formatShortDate(range.value.from)
  return `${formatShortDate(range.value.from)} – ${formatShortDate(range.value.to)}`
}
</script>

<template>
  <!-- The Panel: figures only. White, hairlines, no cards; today's
       appointments live in Mi día. data-figures-region is what the
       report-figures specs read. -->
  <div class="flex h-full flex-col overflow-y-auto bg-surface" data-figures-region>
    <DashboardSampleDataBanner @cleared="panel.load()" />
    <DashboardTwoFactorNotice />
    <div class="flex flex-col gap-7 px-4 pb-12 pt-6 sm:px-10 sm:pt-[30px]">
      <header class="flex flex-wrap items-baseline gap-x-3.5 gap-y-2">
        <h1 class="text-[24px] font-semibold tracking-[-0.015em] text-ink-900">{{ firstName ? `${greeting}, ${firstName}` : greeting }}</h1>
        <p class="text-[13px] text-ink-muted2">{{ todayLabel }}</p>
        <div v-if="dashboardMode !== 'none'" class="flex items-center gap-0.5 self-center sm:ml-auto">
          <DashboardGhostSelect v-model="period" :label="t('Period', 'Periodo')" :options="periodOptions" :default-value="DEFAULT_PERIOD" data-cy="dashboard-period" />
          <span v-if="dashboardPractitionerId" data-cy="report-own-only" class="inline-flex h-8 items-center px-2.5 text-[13px] text-ink-500 touch:h-11">
            {{ t('Only your own figures', 'Solo tus datos') }}
          </span>
          <DashboardGhostSelect v-else v-model="practitionerFilter" :label="t('Practitioner', 'Profesional')" :options="practitionerOptions" default-value="" data-cy="report-practitioner-filter" />
          <UiIconBtn
            size="md"
            :active="editing"
            :label="editing ? t('Done', 'Hecho') : t('Choose what shows', 'Elegir qué se ve')"
            :aria-pressed="editing"
            :disabled="!loaded"
            data-cy="dashboard-choose"
            @click="toggleEditing"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2.5" y="2.5" width="4.5" height="5" rx="1" />
              <rect x="9" y="2.5" width="4.5" height="3" rx="1" />
              <rect x="2.5" y="9.5" width="4.5" height="4" rx="1" />
              <rect x="9" y="7.5" width="4.5" height="6" rx="1" />
            </svg>
          </UiIconBtn>
        </div>
      </header>

      <p v-if="dashboardMode === 'none'" class="text-[13px] text-ink-muted2" data-cy="dashboard-none" data-ready="true">
        <span class="font-medium text-ink-900">{{ t('No figures on your dashboard', 'Tu panel no muestra cifras') }}.</span>
        {{ t("Your role does not include the dashboard's figures. Everything else your role allows is in the menu.", 'Tu rol no incluye las cifras del panel. Todo lo demás que tu rol permite está en el menú.') }}
      </p>
      <template v-else>
        <DashboardFirstSteps v-if="store.isOwner && !editing" class="empty:hidden" />
        <DashboardAddWidgetPicker v-if="editing" :existing-types="[...widgets.map((w) => w.type), ...hiddenTypes]" @add="onAddWidget" />

        <p v-if="figuresFailed" role="alert" class="flex items-center gap-2 text-[13px] text-ink-900" data-cy="panel-figures-error">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
          {{ t("Couldn't load the figures", 'No se han podido cargar las cifras') }} ·
          <UiBtn variant="link" tone="inherit" @click="panel.load()">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </p>
        <template v-else>
          <DashboardPanelFigures :figures="figures" :loading="figuresLoading" :period-phrase="periodPhrase" :previous-phrase="previousPhrase" />

          <div class="flex flex-col gap-10 lg:flex-row lg:gap-14">
            <div class="flex min-w-0 flex-1 flex-col gap-8">
              <section class="flex flex-col gap-4">
                <div class="flex flex-wrap items-baseline gap-x-2.5">
                  <h2 class="text-[14px] font-semibold text-ink-900">{{ chartTitle }}</h2>
                  <p class="text-[12.5px] text-ink-muted2">{{ t('cancelled ones do not count', 'las canceladas no cuentan') }}</p>
                </div>
                <DashboardVisitsChart :days="figures?.days ?? []" :loading="figuresLoading || !figures" :locale="dateLocale" />
              </section>
              <DashboardWatchList :practitioner-id="selectedPractitioner" :own-scope="dashboardMode === 'own'" />
            </div>
            <DashboardByPractitioner class="lg:w-[360px] lg:shrink-0" :rows="figures?.byPractitioner ?? []" :names="practitionerNames" :loading="figuresLoading || !figures" :period-phrase="periodPhrase" />
          </div>
        </template>

        <div v-if="loaded && visibleWidgets.length > 0" class="grid grid-cols-12 gap-x-10 gap-y-8">
          <DashboardWidgetFrame
            v-for="(w, i) in visibleWidgets"
            :key="w.id"
            :title="widgetTitle(w.type)"
            :meta="widgetMeta(w.type)"
            :size="w.size"
            :editing="editing"
            :index="i"
            :is-first="i === 0"
            :is-last="i === visibleWidgets.length - 1"
            @move="onMove(i, $event)"
            @remove="onRemoveWidget(w.id)"
            @cycle-size="onCycleSize(w.id, w.size)"
            @drag-start="onDragStart"
            @drag-over="onDragOver"
          >
            <template v-if="w.type === 'visits_by_type'" #actions="{ frame }">
              <ReportsPdfButton :target="frame" :title="widgetTitle(w.type)" :range="range" :practitioner-id="selectedPractitioner" class="-my-2 -mr-2" />
            </template>
            <component :is="WIDGET_COMPONENTS[widgetDef(w.type)?.component ?? '']" v-bind="widgetProps" />
          </DashboardWidgetFrame>
        </div>
      </template>
    </div>
  </div>
</template>
