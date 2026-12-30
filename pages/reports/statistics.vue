<script setup lang="ts">
import { Line } from 'vue-chartjs'
import { chartColor } from '~/utils/chartSetup'
import { computePresetRange } from '~/composables/useDateRangePresets'
import { readReportStatisticsRows, reportStatisticsDelta as delta, useReportStatistics, type ReportStatisticsAppointment, type ReportStatisticsType } from '~/composables/useReportStatistics'

const supabase = useSupabaseClient()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()

const range = ref(computePresetRange({ months: 1 }))
// reports_own_only: pinned to the viewer, with the picker hidden (useOwnScope).
const { reportsPractitionerId } = useOwnScope()
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
// Everything on this page -- counts, rates and PVA -- comes from the
// appointments alone, so there is one load and one flag.
const appointmentsLoading = ref(true)
// Every appointment, all-time and every status. All-time because the funnel
// metrics need each patient's full history to find the step after the one
// in range; every status because the tiles report what was attended against
// what is still booked, which is the difference the clinic sees when they
// compare this page with their calendar.
const allAppointments = ref<ReportStatisticsAppointment[]>([])
const types = ref<ReportStatisticsType[]>([])

// None of this depends on the date range -- it is every appointment there has
// ever been -- so it is fetched once, and changing the range only re-computes.
// It used to be refetched on every range change, which is the whole table
// again each time, page by page in series.
//
// One request (report_statistics_rows) for the appointments and their types;
// see readReportStatisticsRows.
const failed = ref(false)
async function loadAppointments() {
  appointmentsLoading.value = true
  failed.value = false
  const rows = await readReportStatisticsRows(supabase).catch(() => null)
  if (!rows) {
    failed.value = true
    appointmentsLoading.value = false
    return
  }
  allAppointments.value = rows.appointments
  types.value = rows.types
  appointmentsLoading.value = false
}

onMounted(() => {
  loadAppointments()
  loadFilterOptions()
})

// Every count, rate and PVA on the page, the same figures the app shows.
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
})

const trendChartData = computed(() => ({
  labels: trendLabels.value,
  datasets: [
    {
      label: t('Conversion to 3rd visit', 'Conversión a 3ª visita'),
      data: trendRates.value.map((r) => r.conversion),
      borderColor: chartColor('brand'),
      backgroundColor: chartColor('brand'),
      tension: 0.3,
      yAxisID: 'pct',
      spanGaps: true,
    },
    {
      label: t('Retention post-revision', 'Retención tras revisión'),
      data: trendRates.value.map((r) => r.retention),
      borderColor: chartColor('success-accent'),
      backgroundColor: chartColor('success-accent'),
      tension: 0.3,
      yAxisID: 'pct',
      spanGaps: true,
    },
    {
      label: t('Overall retention', 'Retención global'),
      data: trendRates.value.map((r) => r.overall),
      borderColor: chartColor('info-accent'),
      backgroundColor: chartColor('info-accent'),
      tension: 0.3,
      yAxisID: 'pct',
      spanGaps: true,
    },
    {
      label: t('PVA (visits per new patient)', 'PVA (visitas por paciente nuevo)'),
      data: trendRates.value.map((r) => (r.pva === null ? null : Number(r.pva.toFixed(1)))),
      borderColor: chartColor('warning-accent'),
      backgroundColor: chartColor('warning-accent'),
      borderDash: [5, 4],
      tension: 0.3,
      yAxisID: 'pva',
      spanGaps: true,
    },
  ],
}))

// Two axes on purpose: three of these are percentages and one is a count, and
// forcing them onto one scale would flatten whichever is smaller into the
// floor. PVA is dashed so it reads as the odd one out.
const trendChartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index' as const, intersect: false },
  scales: {
    pct: { type: 'linear' as const, position: 'left' as const, beginAtZero: true, max: 100, ticks: { callback: (v: number | string) => `${v}%` } },
    pva: { type: 'linear' as const, position: 'right' as const, beginAtZero: true, grid: { drawOnChartArea: false } },
  },
  plugins: { legend: { position: 'bottom' as const } },
}

// What "Download PDF" reads: the sections below marked data-pdf-block,
// and the figure tiles (components/reports/Stat.vue).
const pdfRoot = ref<HTMLElement | null>(null)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Statistics', 'Estadísticas')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Statistics', 'Estadísticas')" :range="range" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <p v-if="!appointmentsLoading && unclassifiedTypeNames.length > 0" class="rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text">
        {{ t(
          `Not counted anywhere below, because they have no stage yet: ${unclassifiedTypeNames.join(', ')}. Tag them in`,
          `No se cuentan en nada de lo de abajo, porque todavía no tienen etapa: ${unclassifiedTypeNames.join(', ')}. Asígnala en`,
        ) }}
        <NuxtLink to="/settings/appointment-types" class="font-normal underline">{{ t('Settings → Appointment Types', 'Ajustes → Tipos de cita') }}</NuxtLink>.
      </p>

      <div class="mt-4 flex flex-wrap items-center gap-2 first:mt-0">
        <UiDateRangeSelect v-model="range" />
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" :locked-to="reportsPractitionerId" v-model:clinic-id="clinicFilter" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <ReportsLoadFailed v-if="failed" @retry="loadAppointments" />
      <div v-else>

      <p class="mt-4 text-[12px] text-ink-faint2">
        {{ t('Counts attended visits. Compared with the same dates a month earlier:', 'Cuenta visitas atendidas. Comparado con las mismas fechas del mes anterior:') }}
        {{ previousRangeLabel }}
      </p>

      <div class="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div v-for="tile in tiles" :key="tile.key" class="border-line-divider sm:border-l sm:px-6 sm:first:border-l-0 sm:first:pl-0" :aria-busy="appointmentsLoading || undefined">
          <template v-if="appointmentsLoading">
            <div class="flex items-center tabular-nums text-[23px]" aria-hidden="true">&#8203;<UiSkeleton class="h-[23px] w-12 rounded-ctlSm" /></div>
            <p class="text-[12px] text-ink-muted2">{{ tile.label }}</p>
            <UiSkeleton class="mt-2 h-3 w-20 rounded-ctlSm" />
          </template>
          <template v-else>
            <p class="tabular-nums text-[23px] font-semibold text-ink-900">{{ tile.value }}</p>
            <p class="text-[12px] text-ink-muted2">{{ tile.label }}</p>
            <p v-if="delta(tile.value, tile.previous)" class="mt-1 text-[11.5px]" :class="delta(tile.value, tile.previous)!.up ? 'text-success-text' : 'text-danger-text'">
              <ReportsTrendArrow :up="delta(tile.value, tile.previous)!.up" /> <span class="tabular-nums">{{ delta(tile.value, tile.previous)!.pct }}%</span> <span class="text-ink-faint2">{{ t(`vs ${tile.previous}`, `vs ${tile.previous}`) }}</span>
            </p>
            <p v-else class="mt-1 text-[11.5px] text-ink-faint2">{{ t(`vs ${tile.previous} before`, `vs ${tile.previous} antes`) }}</p>
            <p v-if="tile.booked || tile.missed" class="mt-1 text-[11px] text-ink-faint2">
              <span v-if="tile.booked">{{ t(`+${tile.booked} booked`, `+${tile.booked} reservadas`) }}</span>
              <span v-if="tile.booked && tile.missed"> · </span>
              <span v-if="tile.missed">{{ t(`${tile.missed} cancelled or no-show`, `${tile.missed} canceladas o no presentadas`) }}</span>
            </p>
          </template>
        </div>
        <div class="border-line-divider sm:border-l sm:px-6 sm:first:border-l-0 sm:first:pl-0" :aria-busy="appointmentsLoading || undefined">
          <div v-if="appointmentsLoading" class="flex items-center tabular-nums text-[23px]" aria-hidden="true">&#8203;<UiSkeleton class="h-[23px] w-20 rounded-ctlSm" /></div>
          <p v-else data-test="stats-pva" class="tabular-nums text-[23px] font-semibold text-ink-900">{{ pva !== null ? pva.toFixed(1) : '—' }}</p>
          <p class="text-[12px] text-ink-muted2">{{ t('PVA (visits / new patient)', 'PVA (visitas / paciente nuevo)') }}</p>
          <p v-if="!appointmentsLoading" data-test="stats-pva-parts" class="mt-1 text-[11.5px] text-ink-faint2">
            {{ pvaPartsLabel }}
          </p>
        </div>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-y-5 border-b border-line-divider pb-6 sm:grid-cols-3">
        <ReportsStat :label="t('Conversion to 3rd visit', 'Conversión a 3ª visita')" :loading="appointmentsLoading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ conversionToAdjustment ? `${conversionToAdjustment.pct}%` : '—' }}</p>
          <p v-if="conversionToAdjustment" class="text-[12px] text-ink-faint2">
            {{ t(
              `${conversionToAdjustment.converted} of ${conversionToAdjustment.reached} patients given their report came to a chiropractic adjustment`,
              `${conversionToAdjustment.converted} de ${conversionToAdjustment.reached} pacientes que recibieron su informe vinieron a un ajuste quiropráctico`,
            ) }}
          </p>
          <p v-else class="text-[12px] text-ink-faint2">{{ t('No reports given this period.', 'No se ha entregado ningún informe en este periodo.') }}</p>
          <p v-if="previousConversionToAdjustment" class="mt-1 text-[11.5px] text-ink-faint2">
            {{ t(`Previous period: ${previousConversionToAdjustment.pct}%`, `Periodo anterior: ${previousConversionToAdjustment.pct}%`) }}
          </p>
        </ReportsStat>
        <ReportsStat :label="t('Retention post-revision', 'Retención tras revisión')" :loading="appointmentsLoading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ retentionToMaintenance ? `${retentionToMaintenance.pct}%` : '—' }}</p>
          <p v-if="retentionToMaintenance" class="text-[12px] text-ink-faint2">
            {{ t(
              `${retentionToMaintenance.converted} of ${retentionToMaintenance.reached} patients at revision 1 went on to a maintenance visit`,
              `${retentionToMaintenance.converted} de ${retentionToMaintenance.reached} pacientes en revisión 1 pasaron a una visita de mantenimiento`,
            ) }}
          </p>
          <p v-else class="text-[12px] text-ink-faint2">{{ t('No revision 1 visits this period.', 'No hay visitas de revisión 1 en este periodo.') }}</p>
          <p v-if="previousRetentionToMaintenance" class="mt-1 text-[11.5px] text-ink-faint2">
            {{ t(`Previous period: ${previousRetentionToMaintenance.pct}%`, `Periodo anterior: ${previousRetentionToMaintenance.pct}%`) }}
          </p>
        </ReportsStat>
        <ReportsStat :label="t('Overall retention', 'Retención global')" :loading="appointmentsLoading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ retentionRate !== null ? `${retentionRate}%` : '—' }}</p>
          <p class="text-[12px] text-ink-faint2">{{ t('Of patients seen this period, % also seen before it', 'Del total de pacientes atendidos en este periodo, % también atendidos antes') }}</p>
        </ReportsStat>
      </div>

      <ReportsModule
        class="mt-4"
        :title="t('Month by month', 'Mes a mes')"
        :description="t(
          'The three rates and PVA, one point per month, over the last 12 months. Not affected by the date range above.',
          'Las tres tasas y el PVA, un punto por mes, durante los últimos 12 meses. No depende del rango de fechas de arriba.',
        )"
        :loading="appointmentsLoading"
        chart-height="h-80"
      >
        <div class="mt-3 h-80"><Line :data="trendChartData" :options="trendChartOptions" /></div>
      </ReportsModule>

      <p class="mt-4 text-[12px] text-ink-faint2">
        {{ t('Package/bono sales are tracked separately — see', 'Las ventas de bonos/paquetes se controlan aparte — consulta') }}
        <NuxtLink to="/reports/debtors" class="underline hover:text-ink-600">{{ t('Debtors', 'Deudores') }}</NuxtLink> {{ t('and', 'y') }}
        <NuxtLink to="/reports/memberships" class="underline hover:text-ink-600">{{ t('Memberships', 'Membresías') }}</NuxtLink>.
      </p>
      </div>
    </div>
  </div>
</template>
