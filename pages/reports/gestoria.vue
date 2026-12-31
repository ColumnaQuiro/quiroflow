<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { quarterBounds, type IvaLine } from '~/utils/gestoriaExport'
import type { ImportedBlockSummary } from '~/utils/importedInvoices'

// Informes > Gestoría: a quarter (or a month) of facturas for the clinic's
// accountant, in one download -- the libro registro de facturas expedidas,
// the IVA summary by rate (exempt services next to products at 21/10/4 %),
// the money in by payment method, the visits (who was seen, with their DNI,
// and what each visit was charged: most visits raise no factura, so this is
// what documents the rest of the income), and optionally every factura's PDF.
// The figures on screen are the ZIP's (server/api/reports/gestoria-export).
const t = useT()
const exportsBlocked = useExportsBlocked()
const store = useAccountStore()
const authedFetch = useAuthedFetch()
const { labelFor, ensureLoaded } = usePaymentMethods()
const { title: importedTitle, caveat: importedCaveat } = useImportedLabels()
const logAccess = useAccessLog()
// The export is refused without "Charge and issue receipts" (billing_access, the
// route's guard); say so rather than showing the refusal as a load error.
const { can } = usePermission()
const canExport = computed(() => can('billing_access'))

const now = new Date()
const year = ref(now.getFullYear())
const quarter = ref<number | null>(Math.floor(now.getMonth() / 3) + 1)
const month = ref('')
// Only a whole YYYY-MM counts. A browser without a month picker (Safari on a
// Mac) shows a plain text box, and whatever is typed there arrives as is:
// something like "12/2026" made Date.UTC NaN and toISOString threw (Sentry
// JAVASCRIPT-NUXT-3Z), taking the page down. Until it reads as a month, the
// quarter stays the period.
const pickedMonth = computed(() => (/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value) ? month.value : ''))

const range = computed(() => {
  if (pickedMonth.value) {
    const [y, m] = pickedMonth.value.split('-').map(Number)
    return { from: `${pickedMonth.value}-01`, to: new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10) }
  }
  return quarterBounds(year.value, quarter.value ?? 1)
})
const periodLabel = computed(() => (pickedMonth.value ? new Date(`${pickedMonth.value}-15T12:00:00Z`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${t('Q', 'T')}${quarter.value} ${year.value}`))

interface VisitsPreview { attended: number; unmarked: number; missingDniCount: number; missingDni: { patientId: string; name: string; visits: number }[] }
interface Preview { count: number; taxName?: string; iva: { lines: IvaLine[]; total: IvaLine }; byMethod: { method: string; count: number; cents: number }[]; pdfParts: number; imported: ImportedBlockSummary[]; originalParts: number; visits: VisitsPreview }
const preview = ref<Preview | null>(null)
// IVA, or IGIC in the Canaries. Absent from a server older than this screen.
const taxName = computed(() => preview.value?.taxName ?? 'IVA')
const loading = ref(false)
const error = ref('')
let run = 0
async function load() {
  if (!canExport.value) return
  const mine = ++run
  loading.value = true
  error.value = ''
  try {
    const p = await authedFetch<Preview>('/api/reports/gestoria-export', { method: 'POST', body: { ...range.value, preview: true } })
    if (mine === run) preview.value = p
  } catch (e: any) {
    if (mine === run) {
      // Not the figures of the period before, under this one's name.
      preview.value = null
      error.value = e?.data?.statusMessage ?? t("Couldn't load the period.", 'No se ha podido cargar el periodo.')
    }
  } finally {
    if (mine === run) loading.value = false
  }
}
onMounted(() => {
  ensureLoaded()
  load()
})
watch(range, load)
function pickQuarter(q: number) {
  month.value = ''
  quarter.value = q
}

// The book and summaries in one ZIP; the PDFs in parts (each made within
// one request), one button per part: QuiroFlow's own, and the originals of
// the program the clinic had before.
type Download = 'book' | `pdf-${number}` | `original-${number}`
const downloading = ref<Download | null>(null)
async function download(what: Download) {
  downloading.value = what
  error.value = ''
  const n = Number(what.split('-')[1])
  const part = what === 'book' ? {} : what.startsWith('pdf-') ? { pdfPart: n } : { originalsPart: n }
  try {
    const r = await authedFetch<{ url: string; count: number; visits?: number; imported?: number; missing?: string[] }>('/api/reports/gestoria-export', { method: 'POST', body: { ...range.value, ...part } })
    // visitas.csv names every patient seen, with their DNI: an export of
    // patient data, as Exportaciones de datos is. So are the imported
    // invoices and their originals.
    if (what === 'book') logAccess('export', null, { export: 'gestoria', from: range.value.from, to: range.value.to, visits: r.visits ?? 0, imported: r.imported ?? 0 })
    else if (what.startsWith('original-')) logAccess('export', null, { export: 'gestoria_originals', from: range.value.from, to: range.value.to, rows: r.count })
    if (r.missing?.length) error.value = t(`These originals could not be read and are not in the ZIP: ${r.missing.join(', ')}`, `Estos originales no se han podido leer y no están en el ZIP: ${r.missing.join(', ')}`)
    window.location.href = r.url
  } catch (e: any) {
    error.value = e?.data?.statusMessage ?? t("Couldn't make the download.", 'No se ha podido preparar la descarga.')
  } finally {
    downloading.value = null
  }
}
// Nothing to hand over: no facturas, here or in the program before, and no visits in the period.
const nothingToDownload = computed(() => !preview.value?.count && !preview.value?.visits.attended && !preview.value?.imported.some((b) => b.count))
const th = 'px-3 py-2 text-left text-[12.5px] font-normal text-ink-muted'
const td = 'border-t border-line-row px-3 py-2.5 text-[13.5px] text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Accountant', 'Gestoría')">
      <ReportsBackLink />
    </UiPageHeader>
    <div v-if="!canExport" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <ReportsNoPermission :reason="t('This report needs the “Charge and issue receipts” permission.', 'Este informe necesita el permiso «Cobrar y hacer recibos».')" />
    </div>
    <div v-else data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="gestoria" :data-ready="loading ? undefined : 'true'">
      <div class="mx-auto flex max-w-[860px] flex-col gap-4">
        <div class="flex flex-wrap items-center gap-2">
          <UiSelect v-model.number="year" :aria-label="t('Year', 'Año')" data-cy="gestoria-year">
            <option v-for="y in [now.getFullYear() - 1, now.getFullYear()]" :key="y" :value="y">{{ y }}</option>
          </UiSelect>
          <UiBtn v-for="q in [1, 2, 3, 4]" :key="q" size="sm" :variant="!pickedMonth && quarter === q ? 'primary' : 'secondary'" :data-cy="`gestoria-q${q}`" @click="pickQuarter(q)">{{ t('Q', 'T') }}{{ q }}</UiBtn>
          <span class="text-[13px] text-ink-muted">{{ t('or a month', 'o un mes') }}</span>
          <UiInput v-model="month" type="month" :aria-label="t('Month', 'Mes')" data-cy="gestoria-month" />
        </div>

        <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>

        <section class="overflow-hidden border-t border-line-divider">
          <div class="flex items-baseline justify-between px-4 pt-3.5">
            <h2 class="text-[15px] font-semibold capitalize tracking-tightTitle text-ink-900">{{ periodLabel }}</h2>
            <span class="whitespace-nowrap text-[13px] text-ink-muted" data-cy="gestoria-count"><span class="tabular-nums">{{ preview?.count ?? (error ? '–' : 0) }}</span> {{ t('facturas', 'facturas') }}</span>
          </div>
          <!-- Scrolls inside the card on a phone: five money columns do not fit
          in 343px, and the card clips what overflows it. -->
          <div class="overflow-x-auto">
          <table class="mt-2 w-full min-w-[480px] border-collapse" data-cy="gestoria-iva">
            <thead><tr><th :class="th">{{ taxName }}</th><th :class="th" class="text-right">{{ t('Facturas', 'Facturas') }}</th><th :class="th" class="text-right">{{ t('Base', 'Base imponible') }}</th><th :class="th" class="text-right">{{ taxName === 'IVA' ? t('IVA', 'Cuota IVA') : t(taxName, `Cuota ${taxName}`) }}</th><th :class="th" class="text-right">{{ t('Total', 'Total') }}</th></tr></thead>
            <tbody>
              <tr v-for="l in preview?.iva.lines ?? []" :key="l.key" data-cy="gestoria-iva-line" :data-key="l.key">
                <td :class="td">{{ l.label }}</td>
                <td :class="td" class="text-right tabular-nums">{{ l.count }}</td>
                <td :class="td" class="text-right tabular-nums">{{ formatMoney(l.baseCents) }}</td>
                <td :class="td" class="text-right tabular-nums">{{ formatMoney(l.cuotaCents) }}</td>
                <td :class="td" class="text-right tabular-nums">{{ formatMoney(l.totalCents) }}</td>
              </tr>
              <tr v-if="preview && preview.iva.lines.length" class="bg-surface-subtle font-normal">
                <td :class="td">{{ t('Total', 'Total') }}</td>
                <td :class="td" class="text-right tabular-nums">{{ preview.iva.total.count }}</td>
                <td :class="td" class="text-right tabular-nums">{{ formatMoney(preview.iva.total.baseCents) }}</td>
                <td :class="td" class="text-right tabular-nums" data-cy="gestoria-iva-total">{{ formatMoney(preview.iva.total.cuotaCents) }}</td>
                <td :class="td" class="text-right tabular-nums">{{ formatMoney(preview.iva.total.totalCents) }}</td>
              </tr>
              <tr v-if="preview && !preview.iva.lines.length"><td :class="td" colspan="5" class="text-ink-muted">{{ t('No facturas in this period.', 'No hay facturas en este periodo.') }}</td></tr>
            </tbody>
          </table>
          </div>
          <p class="border-t border-line-row px-4 py-2.5 text-[12px] text-ink-muted">{{ t('Net of rectificativas (refunds), which go in with negative amounts.', 'Neto de rectificativas (devoluciones), que entran con importes negativos.') }}</p>
        </section>

        <!-- What the clinic invoiced in the program it had before: its own
        totals, never in the IVA above. -->
        <section v-for="b in preview?.imported ?? []" :key="b.key" class="border-t border-line-divider pt-4" data-cy="gestoria-imported" :data-key="b.key">
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="text-[14.5px] font-semibold tracking-tightTitle text-ink-900">{{ importedTitle(b) }}</h2>
            <span class="whitespace-nowrap text-[14.5px] tabular-nums text-ink-900" data-cy="gestoria-imported-total">{{ formatMoney(b.totalCents) }}</span>
          </div>
          <p class="mt-1 text-[13px] text-ink-700"><ReportsImportedCount :block="b" /></p>
          <p class="mt-1 text-[13px] text-ink-muted">{{ importedCaveat(b) }}</p>
        </section>

        <section v-if="preview?.byMethod.length" class="border-t border-line-divider pt-4" data-cy="gestoria-methods">
          <h2 class="text-[14.5px] font-semibold tracking-tightTitle text-ink-900">{{ t('Money in by method', 'Cobros por forma de pago') }}</h2>
          <div v-for="m in preview.byMethod" :key="m.method" class="flex justify-between border-b border-line-divider py-2 text-[13.5px] last:border-b-0">
            <span>{{ labelFor(m.method) }} <span class="text-ink-muted">· <span class="tabular-nums">{{ m.count }}</span></span></span><span class="tabular-nums">{{ formatMoney(m.cents) }}</span>
          </div>
        </section>

        <!-- The visits: what documents the income no factura covers. Says
        what the file will be missing before the accountant has to. -->
        <section v-if="preview" class="flex flex-col gap-2.5 border-t border-line-divider pt-4" data-cy="gestoria-visits">
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="text-[14.5px] font-semibold tracking-tightTitle text-ink-900">{{ t('Visits', 'Visitas') }}</h2>
            <span class="whitespace-nowrap text-[13px] text-ink-muted" data-cy="gestoria-visits-count"><span class="tabular-nums">{{ preview.visits.attended }}</span> {{ t('attended', 'atendidas') }}</span>
          </div>
          <p class="text-[13px] text-ink-muted">{{ t('Every visit that took place, with the patient\'s name and DNI/NIE, who saw them and what was charged (or the bono it used), in visitas.csv inside the ZIP.', 'Cada visita atendida, con el nombre y el DNI/NIE del paciente, quién le atendió y qué se cobró (o el bono que gastó), en visitas.csv dentro del ZIP.') }}</p>
          <p v-if="preview.visits.unmarked" class="rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[13px] text-warning-text" data-cy="gestoria-visits-unmarked">
            {{ t(`${preview.visits.unmarked} past appointments are still "Booked" and are not in the file. Mark the ones that took place as completed in the calendar.`, `${preview.visits.unmarked} citas pasadas siguen como «Reservada» y no entran en el archivo. Marca como completadas las que se hicieron, desde la agenda.`) }}
          </p>
          <div v-if="preview.visits.missingDniCount" class="rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[13px] text-warning-text" data-cy="gestoria-visits-missing-dni">
            <p>{{ t(`${preview.visits.missingDniCount} patients seen in this period have no DNI/NIE on their record; their rows will have it blank.`, `${preview.visits.missingDniCount} pacientes atendidos en este periodo no tienen DNI/NIE en su ficha; sus filas saldrán sin él.`) }}</p>
            <ul class="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
              <li v-for="p in preview.visits.missingDni" :key="p.patientId">
                <NuxtLink :to="`/patients/${p.patientId}`" class="font-normal underline-offset-2 hover:underline" data-cy="gestoria-missing-dni-patient"><span class="pii">{{ p.name || t('No name', 'Sin nombre') }}</span></NuxtLink>
                <span class="text-ink-muted"> · <span class="tabular-nums">{{ p.visits }}</span></span>
              </li>
              <li v-if="preview.visits.missingDniCount > preview.visits.missingDni.length" class="text-ink-muted">{{ t(`and ${preview.visits.missingDniCount - preview.visits.missingDni.length} more`, `y ${preview.visits.missingDniCount - preview.visits.missingDni.length} más`) }}</li>
            </ul>
          </div>
        </section>

        <section class="flex flex-col gap-2.5 border-t border-line-divider pt-4">
          <h2 class="text-[14.5px] font-semibold tracking-tightTitle text-ink-900">{{ t('Download for the accountant', 'Descargar para la gestoría') }}</h2>
          <p class="text-[13px] text-ink-muted">{{ taxName === 'IVA' ? t('A ZIP with the facturas book (libro registro de facturas expedidas), the IVA summary, the payments and the visits, as CSV files that open in Excel; and, if they want them, the facturas themselves as PDF.', 'Un ZIP con el libro registro de facturas expedidas, el resumen de IVA, los cobros y las visitas, en CSV que se abren en Excel; y, si las quieren, las facturas en PDF.') : t(`A ZIP with the facturas book (libro registro de facturas expedidas), the ${taxName} summary, the payments and the visits, as CSV files that open in Excel; and, if they want them, the facturas themselves as PDF.`, `Un ZIP con el libro registro de facturas expedidas, el resumen de ${taxName}, los cobros y las visitas, en CSV que se abren en Excel; y, si las quieren, las facturas en PDF.`) }}</p>
          <UiBtn variant="primary" class="self-start" :disabled="downloading !== null || nothingToDownload || exportsBlocked" data-cy="gestoria-download" @click="download('book')">{{ downloading === 'book' ? t('Preparing…', 'Preparando…') : t('Download ZIP', 'Descargar ZIP') }}</UiBtn>
          <ExportTrialTip class="self-start" />
          <div v-if="preview?.pdfParts" class="flex flex-wrap items-center gap-2 border-t border-line-divider pt-2.5">
            <span class="text-[13px] text-ink-700">{{ t('The facturas as PDF', 'Las facturas en PDF') }}<template v-if="preview.pdfParts > 1"> · {{ t(`in ${preview.pdfParts} parts`, `en ${preview.pdfParts} partes`) }}</template></span>
            <UiBtn v-for="n in preview.pdfParts" :key="n" size="sm" :disabled="downloading !== null || exportsBlocked" :data-cy="`gestoria-pdfs-${n}`" @click="download(`pdf-${n - 1}`)">{{ downloading === `pdf-${n - 1}` ? t('Preparing…', 'Preparando…') : preview.pdfParts > 1 ? t(`Part ${n}`, `Parte ${n}`) : t('Download PDFs', 'Descargar PDF') }}</UiBtn>
          </div>
          <p v-if="preview?.imported.some((b) => b.count)" class="text-[13px] text-ink-muted" data-cy="gestoria-imported-files">{{ t('What came from your previous program goes in the ZIP in a CSV of its own.', 'Lo que viene de tu programa anterior va en el ZIP en su propio CSV.') }}</p>
          <div v-if="preview?.originalParts" class="flex flex-wrap items-center gap-2 border-t border-line-divider pt-2.5">
            <span class="text-[13px] text-ink-700">{{ t('The original PDFs from your previous program', 'Los PDF originales de tu programa anterior') }}<template v-if="preview.originalParts > 1"> · {{ t(`in ${preview.originalParts} parts`, `en ${preview.originalParts} partes`) }}</template></span>
            <UiBtn v-for="n in preview.originalParts" :key="n" size="sm" :disabled="downloading !== null || exportsBlocked" :data-cy="`gestoria-originals-${n}`" @click="download(`original-${n - 1}`)">{{ downloading === `original-${n - 1}` ? t('Preparing…', 'Preparando…') : preview.originalParts > 1 ? t(`Part ${n}`, `Parte ${n}`) : t('Download originals', 'Descargar originales') }}</UiBtn>
          </div>
        </section>

        <!-- The team's month for the payslips: owners only, as Personal is. -->
        <section v-if="store.isOwner" class="flex flex-col gap-3" data-cy="gestoria-staff">
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('For the payslips', 'Para las nóminas') }}</h2>
          <StaffGestoriaPack />
        </section>
      </div>
    </div>
  </div>
</template>
