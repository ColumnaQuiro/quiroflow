<script setup lang="ts">
import Papa from 'papaparse'
import { csvSafeRows } from '~/utils/csvSafe'
import { formatMoney } from '~/utils/money'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { IMPORTED_CSV_NAMES, importedCsvRows, type ImportedBlock, type ImportedRow } from '~/utils/importedInvoices'

// Informes › Facturas emitidas, under QuiroFlow's own: what the clinic invoiced
// in the program it had before, for the same period. One block per program,
// each with its total and its CSV, and in none of the figures above: another
// numbering, and no base or IVA on record. What was only a charge there is
// called that, and its list waits for a click. Nothing at all for a clinic
// that imported nothing in the period.
const props = defineProps<{ range: { from: string; to: string } }>()

const t = useT()
const authedFetch = useAuthedFetch()
const exportsBlocked = useExportsBlocked()
const logAccess = useAccessLog()
const { can } = usePermission()
const { title, caveat } = useImportedLabels()

const PAGE = 100
const blocks = ref<ImportedBlock[]>([])
const timeZone = ref(DEFAULT_CLINIC_TIMEZONE)
const failed = ref(false)
const openError = ref(false)
/** How many rows each block shows; a block of charges starts closed. */
const shown = ref<Record<string, number>>({})

let run = 0
async function load() {
  const mine = ++run
  failed.value = false
  openError.value = false
  if (!can('billing_access')) return
  try {
    const r = await authedFetch<{ timeZone: string; blocks: ImportedBlock[] }>('/api/reports/imported-invoices', { query: { from: props.range.from, to: props.range.to } })
    if (mine !== run) return
    blocks.value = r.blocks
    timeZone.value = r.timeZone
    shown.value = Object.fromEntries(r.blocks.map((b) => [b.key, b.kind === 'factura' ? PAGE : 0]))
  } catch {
    if (mine !== run) return
    // Not the period before's, under this one's dates.
    blocks.value = []
    failed.value = true
  }
}
watch(() => [props.range.from, props.range.to], load, { immediate: true })

const dateOf = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { timeZone: timeZone.value, day: '2-digit', month: '2-digit', year: 'numeric' })

function downloadCsv(b: ImportedBlock) {
  const csv = Papa.unparse(csvSafeRows(importedCsvRows([b], timeZone.value)), { delimiter: ';' })
  // The BOM tells Excel it is UTF-8, so the accents survive.
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  a.download = IMPORTED_CSV_NAMES[b.kind].replace('.csv', `-${(b.program ?? 'otro').toLowerCase()}-${props.range.from}-${props.range.to}.csv`)
  a.click()
  URL.revokeObjectURL(a.href)
  logAccess('export', null, { export: 'imported_invoices', program: b.program, kind: b.kind, rows: b.rows.length })
}

async function openOriginal(r: ImportedRow) {
  if (!r.file) return
  openError.value = false
  logAccess('file_viewed', r.patient_id, { file: `${r.number}.pdf` })
  try {
    await openWhenReady(async () => (await authedFetch<{ url: string }>('/api/reports/imported-original', { query: { file: r.file!.id } })).url)
  } catch {
    openError.value = true
  }
}

const th = 'px-3 py-2 text-left text-[12.5px] font-normal text-ink-muted'
const td = 'px-3 py-2 text-[13px] text-ink-700 whitespace-nowrap'
</script>

<template>
  <p v-if="failed" role="alert" class="mt-8 border-t border-line-divider pt-5 text-[13px] text-danger-text" data-cy="imported-failed">
    {{ t('The invoices from your previous program could not be loaded.', 'No se han podido cargar las facturas de tu programa anterior.') }}
    <UiBtn variant="link" tone="inherit" class="ml-2" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
  </p>
  <ReportsModule v-for="b in blocks" :key="b.key" class="mt-8" :title="title(b)" :description="caveat(b)" data-cy="imported-block" :data-key="b.key">
    <div class="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <p class="text-[13px] text-ink-muted">
        <span class="tabular-nums text-[19px] font-semibold text-ink-900" data-cy="imported-total">{{ formatMoney(b.totalCents) }}</span>
        <span class="ml-2" data-cy="imported-count"><ReportsImportedCount :block="b" /></span>
      </p>
      <div class="flex items-center gap-2" data-pdf-skip>
        <UiBtn v-if="!shown[b.key] && b.rows.length" variant="link" size="sm" data-cy="imported-show" @click="shown[b.key] = PAGE">{{ t('See the list', 'Ver la lista') }}</UiBtn>
        <UiBtn variant="secondary" size="sm" :disabled="exportsBlocked || !b.rows.length" data-cy="imported-csv" @click="downloadCsv(b)">{{ t('Download CSV', 'Descargar CSV') }}</UiBtn>
      </div>
    </div>
    <p v-if="openError" role="alert" class="mt-2 text-[13px] text-danger-text">{{ t('The original could not be opened.', 'No se ha podido abrir el original.') }}</p>

    <div v-if="shown[b.key]" class="mt-2 overflow-x-auto">
      <table class="w-full min-w-[560px]">
        <thead class="border-b border-line">
          <tr>
            <th :class="th">{{ t('Original number', 'Número original') }}</th>
            <th :class="th">{{ t('Date', 'Fecha') }}</th>
            <th :class="th">{{ t('Patient', 'Paciente') }}</th>
            <th :class="th" class="text-right">{{ t('Amount', 'Importe') }}</th>
            <th v-if="b.withoutOriginal !== null" :class="th" data-pdf-skip />
          </tr>
        </thead>
        <tbody class="divide-y divide-line-divider">
          <tr v-for="r in b.rows.slice(0, shown[b.key])" :key="r.id" data-cy="imported-row">
            <td :class="td" class="tabular-nums">
              {{ r.number }}
              <span v-if="r.voided" class="text-ink-muted"> · {{ t('annulled', 'anulada') }}</span>
              <span v-else-if="r.refund" class="text-ink-muted"> · {{ t('refund', 'devolución') }}</span>
            </td>
            <td :class="td" class="tabular-nums text-[12.5px]">{{ dateOf(r.issued_at) }}</td>
            <td :class="td"><NuxtLink :to="`/patients/${r.patient_id}?tab=billing`" class="block max-w-[260px] truncate hover:underline"><span class="pii">{{ r.patient || '—' }}</span></NuxtLink></td>
            <td :class="td" class="text-right tabular-nums text-ink-900">{{ formatMoney(r.cents) }}</td>
            <td v-if="b.withoutOriginal !== null" :class="td" class="text-right" data-pdf-skip>
              <button v-if="r.file" type="button" class="text-[12.5px] text-brand-text hover:underline" :aria-label="t(`Original PDF of ${r.number}`, `PDF original de ${r.number}`)" data-cy="imported-original" @click="openOriginal(r)">PDF</button>
              <span v-else class="text-ink-faint" :title="t('No original stored', 'Sin original guardado')">—</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="b.rows.length > shown[b.key]!" class="mt-3 flex items-center gap-3 text-[12.5px] text-ink-muted">
        <span>{{ t(`Showing ${shown[b.key]} of ${b.rows.length}`, `Se muestran ${shown[b.key]} de ${b.rows.length}`) }}</span>
        <UiBtn variant="link" size="sm" data-pdf-skip data-cy="imported-more" @click="shown[b.key]! += PAGE">{{ t('Show more', 'Ver más') }}</UiBtn>
      </div>
    </div>
  </ReportsModule>
</template>
