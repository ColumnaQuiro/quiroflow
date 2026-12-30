<script setup lang="ts">
import { computePresetRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'
import { flowBuckets, flowReport, formatFlowMinutes, type FlowStage, type FlowVisit } from '~/utils/patientFlowStats'

// Patient Flow: how long a patient is in the clinic (arrival -> processed)
// and how punctually they arrive, from the arrival the front desk marks on
// the calendar («Marcar la llegada») and the time the visit was processed.
// Only visits whose arrival somebody marked count -- a clinic that does not
// mark arrivals sees "not used yet" rather than zeros. Visits marked «En
// consulta» (an optional step since 10 Dec 2026; retired 6-10 Dec, with "Pasa
// a cobro") show their wait, delay and session, in cards that appear only
// when there are such visits in the range. The arithmetic, and how a forgotten stamp is
// kept out of the averages, is utils/patientFlowStats.ts.
const supabase = useSupabaseClient()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()

const range = ref(computePresetRange({ months: 1 }))
const { reportsPractitionerId } = useOwnScope()
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
const loading = ref(true)
const failed = ref(false)
const rows = ref<FlowVisit[]>([])
const completedTotal = ref(0)

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  const { from, to } = rangeBounds(range.value)
  const read = await Promise.all([
    fetchAllRows<FlowVisit>((f, tt) => {
      let q = supabase
        .from('appointments')
        .select('starts_at, practitioner_id, checked_in_at, flow_with_practitioner_at, flow_checkout_at, completed_at')
        .is('deleted_at', null)
        .neq('status', 'cancelled')
        .not('checked_in_at', 'is', null)
        .gte('starts_at', from.toISOString())
        .lte('starts_at', to.toISOString())
      if (practitionerFilter.value) q = q.eq('practitioner_id', practitionerFilter.value)
      if (clinicFilter.value) q = q.eq('clinic_id', clinicFilter.value)
      return q.order('id').range(f, tt)
    }),
    // The denominator for "how much of the clinic uses the flow".
    (() => {
      let q = supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .is('deleted_at', null)
        .eq('status', 'completed')
        .gte('starts_at', from.toISOString())
        .lte('starts_at', to.toISOString())
      if (practitionerFilter.value) q = q.eq('practitioner_id', practitionerFilter.value)
      if (clinicFilter.value) q = q.eq('clinic_id', clinicFilter.value)
      return q
    })(),
  ]).catch(() => null)
  if (mine !== run) return
  if (!read || read[1].error) {
    failed.value = true
    loading.value = false
    return
  }
  const [result, completed] = read
  rows.value = result
  completedTotal.value = completed.count ?? 0
  loading.value = false
}
onMounted(() => {
  load()
  loadFilterOptions()
})
watch([range, practitionerFilter, clinicFilter], load)

const report = computed(() => flowReport(rows.value))
const coverage = computed(() => (completedTotal.value ? Math.min(1, report.value.tracked / completedTotal.value) : null))

// The stay is always there; the wait, delay and session only while the range
// holds visits marked «En consulta», the only ones that have them.
const STAGES = computed<{ key: FlowStage; title: string; hint: string }[]>(() => [
  { key: 'stay', title: t('In the clinic', 'En la clínica'), hint: t('Arrival → processed', 'Llegada → procesada') },
  ...(report.value.formerSteps
    ? [
        { key: 'wait' as const, title: t('Waiting', 'Espera'), hint: t('Checked in → with the practitioner', 'Llegada → con el profesional') },
        { key: 'delay' as const, title: t('Running late', 'Retraso'), hint: t('Booked time → with the practitioner', 'Hora de la cita → con el profesional') },
        { key: 'session' as const, title: t('In session', 'En consulta'), hint: t('With the practitioner → processed', 'Con el profesional → procesada') },
      ]
    : []),
])
const stage = ref<FlowStage>('stay')
watch(STAGES, (list) => {
  if (!list.some((s) => s.key === stage.value)) stage.value = 'stay'
})
// A stay is a whole visit, not a wait: no green / amber / red for it.
const toned = (key: FlowStage) => key === 'wait' || key === 'delay'

// Green / amber / red the way a front desk would read a wait.
function tone(m: number | null) {
  if (m === null) return 'neutral'
  return m < 10 ? 'good' : m < 20 ? 'fair' : 'poor'
}
const TONE_CLASS: Record<string, string> = {
  good: 'border-success-border bg-success-bg',
  fair: 'border-warning-border bg-warning-bg',
  poor: 'border-danger-border bg-danger-bg',
  neutral: 'border-line bg-surface',
}

const practitionerName = (id: string | null) => practitioners.value.find((p) => p.id === id)?.name ?? t('No practitioner', 'Sin profesional')
const pct = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`)
const arrivalLabel = computed(() => {
  const m = report.value.stages.arrival.median
  if (m === null) return '–'
  const r = Math.round(m)
  return r === 0 ? t('on time', 'puntuales') : r < 0 ? t(`${-r} min early`, `${-r} min antes`) : t(`${r} min late`, `${r} min tarde`)
})

const pdfRoot = ref<HTMLElement | null>(null)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Patient Flow', 'Flujo de pacientes')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Patient Flow', 'Flujo de pacientes')" :range="range" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="patient-flow" :data-ready="loading ? undefined : 'true'">
      <div class="flex flex-wrap items-center gap-2">
        <UiDateRangeSelect v-model="range" />
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" :locked-to="reportsPractitionerId" v-model:clinic-id="clinicFilter" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <ReportsLoadFailed v-if="failed" @retry="load" />
      <div v-else>

      <p v-if="!loading && report.tracked === 0" class="mt-4 text-[13.5px] text-ink-muted2" data-cy="patient-flow-empty">
        {{
          t(
            'No visits with their arrival marked in this period. The report fills in as the front desk marks arrivals on the calendar (Mark arrival, in the calendar settings).',
            'No hay visitas con la llegada marcada en este periodo. El informe se llena cuando recepción marca las llegadas en el calendario («Marcar la llegada», en los ajustes del calendario).',
          )
        }}
      </p>

      <div class="mt-4 grid grid-cols-2 gap-y-5 border-b border-line-divider pb-6 lg:grid-cols-4">
        <ReportsStat :label="t('Visits tracked', 'Visitas registradas')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="flow-tracked">{{ report.tracked }}</p>
          <p class="text-[12px] text-ink-faint2">{{ coverage === null ? '' : t(`${pct(coverage)} of completed visits`, `${pct(coverage)} de las visitas completadas`) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Average time in the clinic', 'Tiempo medio en la clínica')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="flow-stay">{{ formatFlowMinutes(report.stages.stay.average) }}</p>
          <p class="text-[12px] text-ink-faint2">{{ t(`median ${formatFlowMinutes(report.stages.stay.median)} · arrival → processed`, `mediana ${formatFlowMinutes(report.stages.stay.median)} · llegada → procesada`) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Arrive on time', 'Llegan a su hora')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="flow-on-time">{{ pct(report.onTime) }}</p>
          <p class="text-[12px] text-ink-faint2">{{ t('no more than 5 min after the booked time', 'como mucho 5 min después de la hora de la cita') }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Patients arrive', 'Los pacientes llegan')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="flow-arrival">{{ arrivalLabel }}</p>
          <p class="text-[12px] text-ink-faint2">{{ t('median, against the booked time', 'mediana, respecto a la hora de la cita') }}</p>
        </ReportsStat>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <ReportsModule :title="t('The visit, stage by stage', 'La visita, etapa por etapa')" :description="t('Average minutes in each stage. Green under 10, amber under 20, red beyond.', 'Minutos medios en cada etapa. Verde por debajo de 10, ámbar por debajo de 20, rojo por encima.')" :loading="loading" chart-height="h-40">
          <div class="mt-3 grid grid-cols-1 gap-3" :class="STAGES.length > 1 ? 'sm:grid-cols-2' : ''">
            <button
              v-for="s in STAGES"
              :key="s.key"
              type="button"
              class="rounded-card border px-3 py-4 text-left transition"
              :class="[TONE_CLASS[toned(s.key) ? tone(report.stages[s.key].average) : 'neutral'], stage === s.key ? 'ring-2 ring-brand/50' : '']"
              :aria-pressed="stage === s.key"
              :data-cy="`flow-stage-${s.key}`"
              @click="stage = s.key"
            >
              <p class="text-[12.5px] font-normal text-ink-800">{{ s.title }}</p>
              <p class="mt-1 tabular-nums text-[20px] font-semibold text-ink-900">{{ formatFlowMinutes(report.stages[s.key].average) }}</p>
              <p class="mt-0.5 text-[11.5px] text-ink-muted">{{ s.hint }}</p>
              <p class="mt-1 text-[11px] text-ink-faint2">{{ t(`${report.stages[s.key].count} visits`, `${report.stages[s.key].count} visitas`) }}</p>
            </button>
          </div>
          <p v-if="report.formerSteps" class="mt-2.5 text-[11.5px] text-ink-faint2" data-cy="flow-former-steps">
            {{ t('Waiting, running late and in session come from visits marked "In session" (calendar settings › Clinic).', 'Espera, retraso y en consulta salen de las visitas marcadas «En consulta» (ajustes del calendario › De la clínica).') }}
          </p>
        </ReportsModule>

        <ReportsModule :title="t('How long, how often', 'Cuánto y con qué frecuencia')" :description="STAGES.find((s) => s.key === stage)?.title" :loading="loading" skeleton="list" :rows="5">
          <div class="mt-3 space-y-2.5" data-cy="flow-distribution">
            <div v-for="(b, i) in flowBuckets(stage)" :key="b.key" class="flex items-center gap-3 text-[12.5px]">
              <span class="w-[4.5rem] shrink-0 whitespace-nowrap text-ink-muted">{{ b.key }} min</span>
              <div class="h-2 flex-1 overflow-hidden rounded-pill bg-chip-bg"><div class="h-full rounded-pill bg-brand" :style="{ width: `${Math.round(report.stages[stage].buckets[i] * 100)}%` }" /></div>
              <span class="w-10 shrink-0 text-right tabular-nums text-ink-700">{{ pct(report.stages[stage].count ? report.stages[stage].buckets[i] : null) }}</span>
            </div>
          </div>
        </ReportsModule>
      </div>

      <ReportsModule v-if="!reportsPractitionerId" class="mt-4" :title="t('By practitioner', 'Por profesional')" :loading="loading" skeleton="list">
        <div class="mt-2 overflow-x-auto">
          <table class="w-full min-w-[520px] text-[13px]" data-cy="flow-by-practitioner">
            <thead class="text-left text-[12.5px] font-normal text-ink-muted">
              <tr>
                <th class="py-2 pr-3">{{ t('Practitioner', 'Profesional') }}</th>
                <th class="py-2 pr-3 text-right">{{ t('Visits', 'Visitas') }}</th>
                <th class="py-2 pr-3 text-right">{{ t('In the clinic', 'En la clínica') }}</th>
                <template v-if="report.formerSteps">
                  <th class="py-2 pr-3 text-right">{{ t('Wait', 'Espera') }}</th>
                  <th class="py-2 pr-3 text-right">{{ t('Late', 'Retraso') }}</th>
                  <th class="py-2 text-right">{{ t('Session', 'Consulta') }}</th>
                </template>
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <tr v-if="!report.byPractitioner.length"><td :colspan="report.formerSteps ? 6 : 3" class="py-4 text-center text-ink-faint">{{ t('Nothing tracked yet.', 'Aún no hay nada registrado.') }}</td></tr>
              <tr v-for="p in report.byPractitioner" :key="p.practitionerId ?? 'none'">
                <td class="py-2 pr-3 text-ink-900">{{ practitionerName(p.practitionerId) }}</td>
                <td class="py-2 pr-3 text-right tabular-nums text-ink-700">{{ p.visits }}</td>
                <td class="py-2 pr-3 text-right tabular-nums text-ink-700">{{ formatFlowMinutes(p.stay) }}</td>
                <template v-if="report.formerSteps">
                  <td class="py-2 pr-3 text-right tabular-nums text-ink-700">{{ formatFlowMinutes(p.wait) }}</td>
                  <td class="py-2 pr-3 text-right tabular-nums text-ink-700">{{ formatFlowMinutes(p.delay) }}</td>
                  <td class="py-2 text-right tabular-nums text-ink-700">{{ formatFlowMinutes(p.session) }}</td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>
      </ReportsModule>
      </div>
    </div>
  </div>
</template>
