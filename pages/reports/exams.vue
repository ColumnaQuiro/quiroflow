<script setup lang="ts">
import { computePresetRange } from '~/composables/useDateRangePresets'
import type { ExamSortKey } from '~/utils/examReport'

// Reports › Exams: each exam done in the period and the adjustments since
// (canvas of 1 Jan 2027, asked for by a US clinic for its weekly scorecard).
// What counts as an exam and as an adjustment: utils/examReport.ts.
const t = useT()
const { scope } = usePermission()
const logAccess = useAccessLog()
const exportsBlocked = useExportsBlocked()
const { reportsPractitionerId } = useOwnScope()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const seesPatients = computed(() => scope('patients_scope') !== 'none')

const range = ref(computePresetRange({ days: 30 }))
const practitionerId = ref(reportsPractitionerId.value ?? '')
const clinicId = ref('')
const { rows, loading, failed, load, timeZone, stage, stages, sortKey, descending, sortBy, columns, examDate, sheet, fileName } = useExamReport({ range, practitionerId, clinicId })

function read() {
  if (seesPatients.value) load()
}
onMounted(() => {
  loadFilterOptions()
  read()
})
// The clinic's clock arrives after the page does, and moves the day's edges.
watch([range, practitionerId, clinicId, timeZone], read, { deep: true })

const ariaSort = (key: ExamSortKey) => (sortKey.value !== key ? 'none' : descending.value ? 'descending' : 'ascending')
const arrow = (key: ExamSortKey) => (sortKey.value !== key ? '' : descending.value ? '↓' : '↑')
const countLabel = computed(() => (rows.value.length === 1 ? t('1 exam', '1 examen') : t(`${rows.value.length} exams`, `${rows.value.length} exámenes`)))

function logExport(format: string) {
  logAccess('export', null, { export: `exams_${format}`, from: range.value.from, to: range.value.to, rows: rows.value.length })
}
const toast = useToast()
async function saveSheet(format: 'xlsx' | 'csv') {
  try {
    const { sheetXlsx, saveSheetFile } = await import('~/utils/spreadsheetFile')
    const blob = format === 'xlsx' ? await sheetXlsx(sheet(), t('Exams', 'Exámenes')) : (await import('~/utils/sheetCsv')).sheetCsv(sheet())
    saveSheetFile(blob, fileName(format))
    logExport(format)
  } catch (e) {
    console.error('[exams report] export', e)
    toast.showToast(t('The file could not be made. Try again.', 'No se ha podido crear el archivo. Vuelve a intentarlo.'), 'error')
  }
}
const pdfRoot = ref<HTMLElement | null>(null)
const pdfExtra = computed(() => (stage.value ? [stages.value.find((s) => s.id === stage.value)?.label ?? ''] : []))

const th = 'px-3 py-2 text-left text-[13px] font-normal text-ink-muted'
const sortBtn = 'whitespace-nowrap py-1 text-[13px] font-normal text-ink-muted hover:text-ink-900 touch:py-3'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Exams', 'Exámenes')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton v-if="seesPatients" v-slot="{ download, busy }" :target="pdfRoot" :title="t('Exams', 'Exámenes')" :range="range" :practitioner-id="practitionerId || null" :clinic-id="clinicId || null" :extra="pdfExtra" @busy="(on) => on && logExport('pdf')">
          <ReportsExportMenu
            :disabled="loading || failed || !rows.length || exportsBlocked"
            :loading="busy"
            :items="[
              { label: 'Excel', cy: 'exams-export-xlsx', action: () => saveSheet('xlsx') },
              { label: 'CSV', cy: 'exams-export-csv', action: () => saveSheet('csv') },
              { label: 'PDF', cy: 'exams-export-pdf', action: download },
            ]"
          />
        </ReportsPdfButton>
      </div>
    </UiPageHeader>

    <div v-if="!seesPatients" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <ReportsNoPermission :reason="t('This report lists patients, and your role does not see patients.', 'Este informe lista pacientes y tu rol no ve pacientes.')" />
    </div>

    <div v-else ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="exams-report" :data-ready="loading ? undefined : 'true'">
      <div class="flex flex-wrap items-center gap-2" data-pdf-skip>
        <UiDateRangeSelect v-model="range" />
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerId" v-model:clinic-id="clinicId" :locked-to="reportsPractitionerId" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <div role="group" :aria-label="columns.type" class="mt-3 flex gap-5 overflow-x-auto border-b border-line sm:gap-[22px]" data-pdf-skip>
        <button
          v-for="s in stages"
          :key="s.id"
          type="button"
          :aria-pressed="stage === s.id"
          :data-cy="`exams-stage-${s.id || 'both'}`"
          class="flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-0.5 text-[13.5px] touch:h-11"
          :class="stage === s.id ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
          @click="stage = s.id"
        >
          {{ s.label }}
          <span v-if="!loading && !failed" class="text-[12px] font-normal tabular-nums text-ink-muted">{{ s.count }}</span>
        </button>
      </div>

      <ReportsLoadFailed v-if="failed" @retry="read" />
      <section v-else data-pdf-block="table" :data-pdf-title="t('Exams', 'Exámenes')">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[640px]" data-cy="exams-table">
            <thead class="border-b border-line">
              <tr>
                <th scope="col" :class="th" :aria-sort="ariaSort('date')">
                  <!-- ui-primitives-ok: a column's heading, which sorts it -->
                  <button type="button" :class="sortBtn" data-cy="exams-sort-date" @click="sortBy('date')">{{ columns.date }}<span aria-hidden="true" class="ml-1" data-pdf-skip>{{ arrow('date') }}</span></button>
                </th>
                <th scope="col" :class="th">{{ columns.type }}</th>
                <th scope="col" :class="th">{{ columns.name }}</th>
                <th scope="col" :class="th" class="!text-right" :aria-sort="ariaSort('adjustments')">
                  <!-- ui-primitives-ok: a column's heading, which sorts it -->
                  <button type="button" :class="sortBtn" data-cy="exams-sort-adjustments" @click="sortBy('adjustments')">{{ columns.adjustments }}<span aria-hidden="true" class="ml-1" data-pdf-skip>{{ arrow('adjustments') }}</span></button>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <ReportsTableSkeletonRows v-if="loading" :cols="4" :rows="8" />
              <template v-else>
                <tr v-for="r in rows" :key="r.id" class="hover:bg-surface-subtle" data-cy="exams-row">
                  <td class="whitespace-nowrap px-3 py-2.5 text-[13.5px] tabular-nums text-ink-muted">{{ examDate(r.startsAt) }}</td>
                  <td class="px-3 py-2.5 text-[13.5px] text-ink-700">{{ r.typeName }}</td>
                  <td class="px-3 py-2.5 text-[13.5px]"><NuxtLink :to="`/patients/${r.patientId}`" class="text-ink-900 hover:underline"><span class="pii">{{ r.patientName }}</span></NuxtLink></td>
                  <td class="px-3 py-2.5 text-right text-[13.5px] tabular-nums text-ink-900" data-cy="exams-adjustments">{{ r.adjustments }}</td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p v-if="!loading" class="mt-3.5 px-3 text-[13px] text-ink-muted" role="status" data-cy="exams-count">{{ rows.length ? countLabel : t('No exams in this period.', 'No hay exámenes en este periodo.') }}</p>
      </section>
    </div>
  </div>
</template>
