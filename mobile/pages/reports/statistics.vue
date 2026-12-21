<script setup lang="ts">
// Estadísticas, on the phone: the web's pages/reports/statistics.vue with the
// same data logic -- one all-time load of appointments and appointment types,
// then every count, rate and PVA computed from it by the same code as the web
// (composables/useReportStatistics), so a tile here is the tile there.
// Reshaped for a phone: the nine figure tiles and the three rates are
// ReportsStat cards two to a row (three on an iPad),
// and the twelve-month trend keeps its two-axis line chart, a little taller
// than other report charts because its four-series legend sits underneath.
// Left out: the PDF button (no PDF on the app yet) and the link to
// Settings → Appointment Types, which is web-only -- the warning about untagged
// types still names them and says where to tag them.
import { Line } from 'vue-chartjs'
import '../../../utils/chartSetup'
import { computePresetRange, type DateRange } from '../../../composables/useDateRangePresets'
import { readReportStatisticsRows, reportStatisticsDelta as delta, useReportStatistics, type ReportStatisticsAppointment, type ReportStatisticsType } from '../../../composables/useReportStatistics'
import { useReportFilterOptions } from '../../../composables/useReportFilterOptions'

definePageMeta({ layout: 'practitioner' })


const supabase = useSupabaseClient()

const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()
const { canOpen, context, reportsPractitionerId } = useReportAccess()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))

const range = ref<DateRange>(computePresetRange({ months: 1 }))
// reports_own_only: pinned to the viewer, with the picker hidden
// (useReportAccess stands in for the web's useOwnScope).
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
// Everything on this page -- counts, rates and PVA -- comes from the
// appointments alone, so there is one load and one flag.
const appointmentsLoading = ref(true)
const failed = ref(false)
// Every appointment, all-time and every status. All-time because the funnel
// metrics need each patient's full history to find the step after the one
// in range; every status because the tiles report what was attended against
// what is still booked, which is the difference the clinic sees when they
// compare this page with their calendar.
const allAppointments = ref<ReportStatisticsAppointment[]>([])
const types = ref<ReportStatisticsType[]>([])

// None of this depends on the date range -- it is every appointment there has
// ever been -- so it is fetched once, and changing the range only re-computes.
// One request (report_statistics_rows), as on the web; it was a count and a
// page per thousand appointments, plus the types.
async function loadAppointments() {
  appointmentsLoading.value = true
  failed.value = false
  try {
    const rows = await readReportStatisticsRows(supabase)
    allAppointments.value = rows.appointments
    types.value = rows.types
  } catch {
    failed.value = true
  }
  appointmentsLoading.value = false
}

// Only once the role is known to include it: a refused read would come back
// empty and read as a clinic with no visits.
watch(
  () => !!context.value && canOpen('/reports/statistics'),
  (ok) => {
    if (!ok) return
    if (reportsPractitionerId.value) practitionerFilter.value = reportsPractitionerId.value
    loadAppointments()
    loadFilterOptions()
  },
  { immediate: true },
)

// Every count, rate and PVA on the page, the same figures the web shows.
const {
  tiles,
  conversionToAdjustment,
  retentionToMaintenance,
  previousConversionToAdjustment,
  previousRetentionToMaintenance,
  retentionRate,
  pva,
  pvaPartsLabel,
  previousRangeLabel,
  trendLabels,
  trendRates,
  unclassifiedTypeNames,
} = useReportStatistics({
  appointments: allAppointments,
  types,
  range,
  practitionerId: practitionerFilter,
  clinicId: clinicFilter,
  t,
  locale,
})

const trendChartData = computed(() => ({
  labels: trendLabels.value,
  datasets: [
    {
      label: t('Conversion to 3rd visit', 'Conversión a 3ª visita'),
      data: trendRates.value.map((r) => r.conversion),
      borderColor: '#6366f1',
      backgroundColor: '#6366f1',
      tension: 0.3,
      yAxisID: 'pct',
      spanGaps: true,
    },
    {
      label: t('Retention post-revision', 'Retención tras revisión'),
      data: trendRates.value.map((r) => r.retention),
      borderColor: '#22c55e',
      backgroundColor: '#22c55e',
      tension: 0.3,
      yAxisID: 'pct',
      spanGaps: true,
    },
    {
      label: t('Overall retention', 'Retención global'),
      data: trendRates.value.map((r) => r.overall),
      borderColor: '#0ea5e9',
      backgroundColor: '#0ea5e9',
      tension: 0.3,
      yAxisID: 'pct',
      spanGaps: true,
    },
    {
      label: t('PVA (visits per new patient)', 'PVA (visitas por paciente nuevo)'),
      data: trendRates.value.map((r) => (r.pva === null ? null : Number(r.pva.toFixed(1)))),
      borderColor: '#f59e0b',
      backgroundColor: '#f59e0b',
      borderDash: [5, 4],
      tension: 0.3,
      yAxisID: 'pva',
      spanGaps: true,
    },
  ],
}))

// Two axes on purpose: three of these are percentages and one is a count, and
// forcing them onto one scale would flatten whichever is smaller into the
// floor. PVA is dashed so it reads as the odd one out. Legend boxes are
// smaller than Chart.js's default so the four entries take two lines on a
// phone rather than four.
const trendChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index' as const, intersect: false },
  scales: {
    pct: { type: 'linear' as const, position: 'left' as const, beginAtZero: true, max: 100, ticks: { callback: (v: number | string) => `${v}%` } },
    pva: { type: 'linear' as const, position: 'right' as const, beginAtZero: true, grid: { drawOnChartArea: false } },
  },
  plugins: { legend: { position: 'bottom' as const, labels: { boxWidth: 12, font: { size: 11 } } } },
}

// Named, not just counted. An untagged type is invisible to every metric on
// this page, and "2 appointment types aren't tagged" gives no clue which --
// when the untagged ones are the revision types, the revision and retention
// figures both read zero while the clinic runs revisions every week.
</script>

<template>
  <ReportScreen :title="t('Statistics', 'Estadísticas')" path="/reports/statistics" :description="t('Visit-type counts, conversion, and retention', 'Recuentos por tipo de visita, conversión y retención')">
    <template #filters>
      <ReportRangePicker v-model="range" />
      <ReportPeopleFilters v-model:practitioner-id="practitionerFilter" v-model:clinic-id="clinicFilter" :locked-to="reportsPractitionerId" :practitioners="practitioners" :clinics="clinics" />
    </template>

    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert" data-cy="report-statistics-error">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="loadAppointments">{{ t('Try again', 'Reintentar') }}</button>
    </p>

    <p v-if="!appointmentsLoading && !failed && unclassifiedTypeNames.length > 0" class="rounded-card border border-warning-border bg-warning-bg px-3.5 py-3 text-[13px] leading-snug text-warning-text" data-cy="report-statistics-untagged">
      {{ t(
        `Not counted anywhere below, because they have no stage yet: ${unclassifiedTypeNames.join(', ')}. Tag them in Settings → Appointment Types, on the web.`,
        `No se cuentan en nada de lo de abajo, porque todavía no tienen etapa: ${unclassifiedTypeNames.join(', ')}. Asígnala en Ajustes → Tipos de cita, en la web.`,
      ) }}
    </p>

    <p class="px-1 text-[12px] text-ink-faint2">
      {{ t('Counts attended visits. Compared with the same dates a month earlier:', 'Cuenta visitas atendidas. Comparado con las mismas fechas del mes anterior:') }}
      {{ previousRangeLabel }}
    </p>

    <div class="grid grid-cols-2 gap-3 md:grid-cols-3" data-cy="report-statistics-tiles">
      <ReportsStat v-for="tile in tiles" :key="tile.key" :label="tile.label" :loading="appointmentsLoading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" :data-cy="`report-statistics-${tile.key}`">{{ tile.value }}</p>
        <p v-if="delta(tile.value, tile.previous)" class="mt-1 text-[11.5px]" :class="delta(tile.value, tile.previous)!.up ? 'text-success-text' : 'text-danger-text'">
          {{ delta(tile.value, tile.previous)!.up ? '▲' : '▼' }} {{ delta(tile.value, tile.previous)!.pct }}%
          <span class="text-ink-faint2">{{ t(`vs ${tile.previous}`, `vs ${tile.previous}`) }}</span>
        </p>
        <p v-else class="mt-1 text-[11.5px] text-ink-faint2">{{ t(`vs ${tile.previous} before`, `vs ${tile.previous} antes`) }}</p>
        <p v-if="tile.booked || tile.missed" class="mt-1 text-[11px] text-ink-faint2">
          <span v-if="tile.booked">{{ t(`+${tile.booked} booked`, `+${tile.booked} reservadas`) }}</span>
          <span v-if="tile.booked && tile.missed"> · </span>
          <span v-if="tile.missed">{{ t(`${tile.missed} cancelled`, `${tile.missed} canceladas`) }}</span>
        </p>
      </ReportsStat>
      <ReportsStat :label="t('PVA (visits / new patient)', 'PVA (visitas / paciente nuevo)')" :loading="appointmentsLoading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="report-statistics-pva">{{ pva !== null ? pva.toFixed(1) : '—' }}</p>
        <p class="mt-1 text-[11.5px] text-ink-faint2" data-cy="report-statistics-pva-parts">{{ pvaPartsLabel }}</p>
      </ReportsStat>
    </div>

    <div class="grid grid-cols-1 gap-3 md:grid-cols-3" data-cy="report-statistics-rates">
      <ReportsStat :label="t('Conversion to 3rd visit', 'Conversión a 3ª visita')" :loading="appointmentsLoading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="report-statistics-conversion">{{ conversionToAdjustment ? `${conversionToAdjustment.pct}%` : '—' }}</p>
        <p v-if="conversionToAdjustment" class="text-[12.5px] leading-snug text-ink-faint2">
          {{ t(
            `${conversionToAdjustment.converted} of ${conversionToAdjustment.reached} patients given their report came to a chiropractic adjustment`,
            `${conversionToAdjustment.converted} de ${conversionToAdjustment.reached} pacientes que recibieron su informe vinieron a un ajuste quiropráctico`,
          ) }}
        </p>
        <p v-else class="text-[12.5px] text-ink-faint2">{{ t('No reports given this period.', 'No se ha entregado ningún informe en este periodo.') }}</p>
        <p v-if="previousConversionToAdjustment" class="mt-1 text-[11.5px] text-ink-faint2">
          {{ t(`Previous period: ${previousConversionToAdjustment.pct}%`, `Periodo anterior: ${previousConversionToAdjustment.pct}%`) }}
        </p>
      </ReportsStat>
      <ReportsStat :label="t('Retention post-revision', 'Retención tras revisión')" :loading="appointmentsLoading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="report-statistics-retention-revision">{{ retentionToMaintenance ? `${retentionToMaintenance.pct}%` : '—' }}</p>
        <p v-if="retentionToMaintenance" class="text-[12.5px] leading-snug text-ink-faint2">
          {{ t(
            `${retentionToMaintenance.converted} of ${retentionToMaintenance.reached} patients at revision 1 went on to a maintenance visit`,
            `${retentionToMaintenance.converted} de ${retentionToMaintenance.reached} pacientes en revisión 1 pasaron a una visita de mantenimiento`,
          ) }}
        </p>
        <p v-else class="text-[12.5px] text-ink-faint2">{{ t('No revision 1 visits this period.', 'No hay visitas de revisión 1 en este periodo.') }}</p>
        <p v-if="previousRetentionToMaintenance" class="mt-1 text-[11.5px] text-ink-faint2">
          {{ t(`Previous period: ${previousRetentionToMaintenance.pct}%`, `Periodo anterior: ${previousRetentionToMaintenance.pct}%`) }}
        </p>
      </ReportsStat>
      <ReportsStat :label="t('Overall retention', 'Retención global')" :loading="appointmentsLoading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="report-statistics-retention-overall">{{ retentionRate !== null ? `${retentionRate}%` : '—' }}</p>
        <p class="text-[12.5px] leading-snug text-ink-faint2">{{ t('Of patients seen this period, % also seen before it', 'Del total de pacientes atendidos en este periodo, % también atendidos antes') }}</p>
      </ReportsStat>
    </div>

    <ReportsModule
      :title="t('Month by month', 'Mes a mes')"
      :description="t(
        'The three rates and PVA, one point per month, over the last 12 months. Not affected by the date range above.',
        'Las tres tasas y el PVA, un punto por mes, durante los últimos 12 meses. No depende del rango de fechas de arriba.',
      )"
      :loading="appointmentsLoading"
      chart-height="h-72"
    >
      <div class="mt-3 h-72" data-cy="report-statistics-trend"><Line :data="trendChartData" :options="trendChartOptions" /></div>
    </ReportsModule>

    <p class="px-1 text-[12px] leading-snug text-ink-faint2">
      {{ t('Package/bono sales are tracked separately — see', 'Las ventas de bonos/paquetes se controlan aparte — consulta') }}
      <NuxtLink to="/reports/debtors" class="underline">{{ t('Debtors', 'Deudores') }}</NuxtLink> {{ t('and', 'y') }}
      <NuxtLink to="/reports/memberships" class="underline">{{ t('Memberships', 'Membresías') }}</NuxtLink>.
    </p>
  </ReportScreen>
</template>
