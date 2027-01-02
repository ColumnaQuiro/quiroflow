<script setup lang="ts">
// Exámenes, on the phone: the web's pages/reports/exams.vue, with the same
// reads and the same count (composables/useExamReport.ts). The four columns
// become a row: the patient, the exam and its date under the name, and the
// adjustments since on the right. The sort is a picker beside the filters.
// Exports as CSV through the share sheet; Excel and PDF are the web's.
import { computePresetRange } from '../../../composables/useDateRangePresets'
import type { ExamSortKey, ExamStage } from '../../../utils/examReport'
import { sheetCsv } from '../../../utils/sheetCsv'
import { shareReportFile, shareReportMessage } from '../../utils/shareReportFile'

definePageMeta({ layout: 'practitioner' })

const PATH = '/reports/exams'
const t = useT()
const { canOpen, context, reportsPractitionerId } = useReportAccess()
const { shown } = usePrivacyMode()
const { showToast } = useToast()
const logAccess = useAccessLog()
const exportsBlocked = useExportsBlocked()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const seesPatients = computed(() => !!context.value && (context.value.isOwner || context.value.permissions.patients_scope !== 'none'))

const range = ref(computePresetRange({ days: 30 }))
const pickedPractitioner = ref('')
// reports_own_only pins it to the viewer, whatever the filter says.
const practitionerId = computed(() => reportsPractitionerId.value ?? pickedPractitioner.value)
const clinicId = ref('')
const { rows, loading, failed, load, timeZone, stage, stages, sortKey, descending, columns, examDate, sheet, fileName } = useExamReport({ range, practitionerId, clinicId })

const ready = computed(() => canOpen(PATH) && seesPatients.value)
watch([ready, range, practitionerId, clinicId, timeZone], () => { if (ready.value) load() }, { immediate: true, deep: true })
onMounted(loadFilterOptions)

const stageOptions = computed(() => stages.value.filter((s) => s.id).map((s) => ({ id: s.id as string, name: s.label })))
const stageModel = computed({ get: () => stage.value as string, set: (v: string) => { stage.value = v as '' | ExamStage } })
const sortOptions = computed(() => [{ id: 'adjustments', name: t('Most adjustments', 'Más ajustes') }])
const sortModel = computed({
  get: () => (sortKey.value === 'adjustments' ? 'adjustments' : ''),
  set: (v: string) => {
    sortKey.value = (v || 'date') as ExamSortKey
    descending.value = true
  },
})

const limit = ref(50)
watch(rows, () => { limit.value = 50 })

const sharing = ref(false)
async function exportCsv() {
  if (sharing.value) return
  sharing.value = true
  try {
    const result = await shareReportFile(sheetCsv(sheet()), fileName('csv'), 'text/csv', t('Exams', 'Exámenes'))
    if (result.ok) logAccess('export', null, { export: 'exams_csv', from: range.value.from, to: range.value.to, rows: rows.value.length })
    const said = shareReportMessage(result, t)
    if (said) showToast(said, result.ok ? 'success' : 'error')
  } finally {
    sharing.value = false
  }
}
</script>

<template>
  <ReportScreen :title="t('Exams', 'Exámenes')" :path="PATH">
    <template #actions>
      <button v-if="seesPatients" type="button" class="h-11 shrink-0 px-2 text-[15px] text-ink-700 disabled:opacity-40" :disabled="loading || failed || !rows.length || exportsBlocked || sharing" data-cy="exams-export" @click="exportCsv">{{ t('Export', 'Exportar') }}</button>
    </template>
    <template #filters>
      <ReportRangePicker v-model="range" />
      <ReportSelect v-model="stageModel" :options="stageOptions" :all-label="t('Both exam types', 'Ambos tipos')" :label="columns.type" data-cy="exams-stage" />
      <ReportSelect v-model="sortModel" :options="sortOptions" :all-label="t('Newest first', 'Más recientes')" :label="t('Sort by', 'Ordenar por')" data-cy="exams-sort" />
      <ReportPeopleFilters v-model:practitioner-id="pickedPractitioner" v-model:clinic-id="clinicId" :practitioners="practitioners" :clinics="clinics" :locked-to="reportsPractitionerId" />
    </template>
    <p v-if="!seesPatients" class="py-4 text-center text-[13.5px] text-ink-muted">{{ t("Your role doesn't include patients.", 'Tu rol no incluye los pacientes.') }}</p>
    <p v-else-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <ReportsModule v-else :title="columns.adjustments" :loading="loading" skeleton="list" :rows="6">
      <p v-if="!rows.length" class="py-4 text-center text-[13.5px] text-ink-faint" data-cy="exams-empty">{{ t('No exams in this period.', 'No hay exámenes en este periodo.') }}</p>
      <ul v-else class="mt-1" data-cy="exams-list">
        <ReportRow v-for="r in rows.slice(0, limit)" :key="r.id" :to="`/patients/${r.patientId}`" :title="shown(r.patientName)" :subtitle="`${r.typeName} · ${examDate(r.startsAt)}`" :value="String(r.adjustments)" />
      </ul>
      <button v-if="rows.length > limit" type="button" class="h-11 w-full text-[13.5px] text-brand-text" @click="limit += 50">{{ t('Show more', 'Ver más') }}</button>
    </ReportsModule>
  </ReportScreen>
</template>
