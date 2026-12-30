<script setup lang="ts">
import Papa from 'papaparse'
import { computePresetRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'
import { normalizeSearchTerm } from '~/utils/searchText'
import { formatMoney } from '~/utils/money'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { facturaBookRows, ivaSummary, KIND_ES, taxNameOf, type GestoriaFactura } from '~/utils/gestoriaExport'

// Reports › Facturas emitidas: every factura issued in a period, on screen --
// number, date, recipient, base, IVA and total -- with the totals and the IVA
// by rate above, and the list as a CSV. Gestoría is the quarter's ZIP for the
// accountant; this is the clinic's own look at what it has issued, for any
// range, searchable, each one opening its PDF.
//
// The figures are utils/gestoriaExport.ts's, the same as the Gestoría page and
// its ZIP: a rectificativa counts with its negative amounts, so the totals are
// net of refunds. The CSV is the same libro registro (facturaBookRows).
//
// A factura's recipient is frozen on it when it was full (recipient_name);
// a simplified one leaves it null and reads the patient, as the PDF does.

const supabase = useSupabaseClient()
const t = useT()
const exportsBlocked = useExportsBlocked()
const { labelFor, ensureLoaded } = usePaymentMethods()
const logAccess = useAccessLog()
const { timeZone } = useAccountTimeZone()

interface FacturaRow {
  id: string
  number: string
  kind: string
  issued_at: string
  description: string | null
  amount_cents: number
  tax_base_cents: number | null
  tax_rate_bp: number | null
  tax_amount_cents: number | null
  tax_exemption_code: string | null
  tax_type: string
  recipient_name: string | null
  recipient_nif: string | null
  rectifies_factura_id: string | null
  rectification_type: string | null
  rectified_base_cents: number | null
  rectified_tax_cents: number | null
  annulled_at: string | null
  patient_id: string
  patients: { first_name: string; last_name: string | null; national_id: string | null } | null
  payments: { method: string } | null
  factura_records: {
    environment: string
    sequence: number
    factura_record_submissions: { status: string; attempt: number; error_code: string | null; error_message: string | null }[]
  }[]
}

// Where a factura stands with the AEAT (canvas 2: Settings › VeriFactu points
// here for the ones waiting). Read from its newest registro and that
// registro's last attempt: 'Correcto' and 'AceptadoConErrores' are the AEAT
// holding it, 'Incorrecto' a refusal with its reason, anything else -- queued,
// in flight, never reached the AEAT, not sent yet -- still to go. A factura
// with no registro at all was issued with VeriFactu off: nothing to say.
type AeatState = 'accepted' | 'pending' | 'rejected' | null
function aeatOf(r: FacturaRow): { state: AeatState; reason: string | null; test: boolean } {
  const record = [...(r.factura_records ?? [])].sort((a, b) => b.sequence - a.sequence)[0]
  if (!record) return { state: null, reason: null, test: false }
  const last = [...(record.factura_record_submissions ?? [])].sort((a, b) => b.attempt - a.attempt)[0]
  const test = record.environment !== 'production'
  if (last?.status === 'Correcto' || last?.status === 'AceptadoConErrores') return { state: 'accepted', reason: last.status === 'AceptadoConErrores' ? [last.error_code, last.error_message].filter(Boolean).join(' · ') || null : null, test }
  if (last?.status === 'Incorrecto') return { state: 'rejected', reason: [last.error_code, last.error_message].filter(Boolean).join(' · ') || null, test }
  return { state: 'pending', reason: last?.status === 'transport_error' ? last.error_message : null, test }
}

const range = ref(computePresetRange({ months: 1 }))
const rows = ref<FacturaRow[]>([])
const numberById = ref(new Map<string, string>())
const loading = ref(true)
const failed = ref(false)
const kind = ref<'' | 'full' | 'simplified' | 'rectificativa'>('')
const search = ref('')
// One payment method at a time ("solo los Bizum"): the list, the totals, the
// IVA by rate and the CSV all narrow with it, so the gestoría can be handed
// the facturas paid by one method on their own. Every factura is still issued
// and still in the series; this only chooses what is looked at.
const method = ref('')
// Informes › Facturas?aeat=pending is where Settings › VeriFactu sends "N waiting".
const route = useRoute()
const aeat = ref<'' | 'accepted' | 'pending' | 'rejected'>(['accepted', 'pending', 'rejected'].includes(String(route.query.aeat)) ? (route.query.aeat as 'accepted' | 'pending' | 'rejected') : '')

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const { from, to } = rangeBounds(range.value)
    const data = await fetchAllRows<FacturaRow>((f, tt) =>
      supabase
        .from('facturas')
        .select('id, number, kind, issued_at, description, amount_cents, tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code, tax_type, recipient_name, recipient_nif, rectifies_factura_id, rectification_type, rectified_base_cents, rectified_tax_cents, annulled_at, patient_id, patients(first_name, last_name, national_id), payments(method), factura_records(environment, sequence, factura_record_submissions(status, attempt, error_code, error_message))')
        .gte('issued_at', from.toISOString())
        .lt('issued_at', to.toISOString())
        .order('issued_at', { ascending: false })
        .order('number', { ascending: false })
        .order('id')
        .range(f, tt) as any,
    )
    await ensureLoaded()
    // The number a rectificativa corrects, when that factura is from before
    // the period.
    const known = new Map(data.map((r) => [r.id, r.number]))
    const missing = [...new Set(data.map((r) => r.rectifies_factura_id).filter((id): id is string => !!id && !known.has(id)))]
    if (missing.length) {
      const { data: more } = await supabase.from('facturas').select('id, number').in('id', missing)
      for (const r of more ?? []) known.set(r.id, r.number)
    }
    if (mine !== run) return
    rows.value = data
    numberById.value = known
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
watch(range, load, { immediate: true })

const recipientOf = (r: FacturaRow) => r.recipient_name || fullNameOf(r.patients)
const nifOf = (r: FacturaRow) => r.recipient_nif || (r.kind === 'full' ? (r.patients?.national_id ?? '') : '')

function asGestoria(r: FacturaRow): GestoriaFactura {
  return {
    number: r.number,
    kind: r.kind,
    issued_at: r.issued_at,
    description: r.description,
    amount_cents: r.amount_cents,
    tax_base_cents: r.tax_base_cents,
    tax_rate_bp: r.tax_rate_bp,
    tax_amount_cents: r.tax_amount_cents,
    tax_exemption_code: r.tax_exemption_code,
    tax_type: r.tax_type,
    recipient_name: recipientOf(r) || null,
    recipient_nif: nifOf(r) || null,
    rectifies_number: r.rectifies_factura_id ? (numberById.value.get(r.rectifies_factura_id) ?? null) : null,
    payment_method: r.payments?.method ? labelFor(r.payments.method) : null,
    annulled_at: r.annulled_at,
    rectification_type: r.rectification_type,
    rectified_base_cents: r.rectified_base_cents,
    rectified_tax_cents: r.rectified_tax_cents,
  }
}

const filtered = computed(() => {
  // Accents folded on both sides, as every patient search does: "Jose" finds
  // a factura made out to José.
  const q = normalizeSearchTerm(search.value.trim())
  return rows.value.filter((r) => {
    if (kind.value && r.kind !== kind.value) return false
    if (aeat.value && aeatOf(r).state !== aeat.value) return false
    if (method.value && r.payments?.method !== method.value) return false
    if (!q) return true
    return [r.number, recipientOf(r), nifOf(r), r.description ?? ''].some((s) => normalizeSearchTerm(s).includes(q))
  })
})
// IVA, or IGIC in the Canaries: what the facturas on screen carry.
const { taxType } = useFacturaTaxType(() => useAccountStore().accountId)
const taxName = computed(() => taxNameOf(filtered.value, taxType.value))
const summary = computed(() => ivaSummary(filtered.value.map(asGestoria)))
const kindCount = (k: string) => rows.value.filter((r) => r.kind === k).length
const aeatStates = computed(() => new Map(rows.value.map((r) => [r.id, aeatOf(r)])))
const hasAeat = computed(() => [...aeatStates.value.values()].some((a) => a.state))
const aeatCount = (s: AeatState) => [...aeatStates.value.values()].filter((a) => a.state === s).length
const AEAT_LABEL = computed<Record<string, string>>(() => ({ accepted: t('Accepted', 'Aceptada'), pending: t('Pending', 'Pendiente'), rejected: t('Rejected', 'Rechazada') }))
function aeatTitle(r: FacturaRow) {
  const a = aeatStates.value.get(r.id)
  if (!a?.state) return undefined
  return [a.reason, a.test ? t('Test environment', 'Entorno de pruebas') : null].filter(Boolean).join(' · ') || undefined
}
const AEAT_FILTERS = ['pending', 'rejected', 'accepted'] as const
// The methods the period's facturas were paid by, most used first. The chosen
// one stays listed after a range change leaves it with nothing, so the select
// never shows a value it has no option for.
const methodCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const r of rows.value) if (r.payments?.method) counts.set(r.payments.method, (counts.get(r.payments.method) ?? 0) + 1)
  if (method.value && !counts.has(method.value)) counts.set(method.value, 0)
  return [...counts.entries()].map(([m, count]) => ({ method: m, count })).sort((a, b) => b.count - a.count || labelFor(a.method).localeCompare(labelFor(b.method)))
})

const dateOf = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { timeZone: timeZone.value || DEFAULT_CLINIC_TIMEZONE, day: '2-digit', month: '2-digit', year: 'numeric' })
const KIND_LABEL = computed<Record<string, string>>(() => ({ full: t('Full', 'Completa'), simplified: t('Simplified', 'Simplificada'), rectificativa: t('Corrective', 'Rectificativa') }))
const rateOf = (r: FacturaRow) => (r.tax_exemption_code ? t('Exempt', 'Exenta') : `${((r.tax_rate_bp ?? 0) / 100).toLocaleString('es-ES')} %`)

function downloadCsv() {
  const csv = Papa.unparse(facturaBookRows(filtered.value.map(asGestoria), timeZone.value || DEFAULT_CLINIC_TIMEZONE), { delimiter: ';' })
  // The BOM tells Excel it is UTF-8, so the accents survive.
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `facturas-emitidas-${method.value ? `${method.value}-` : ''}${range.value.from}-${range.value.to}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
  logAccess('export', null, { export: 'facturas_issued', rows: filtered.value.length })
}

const pdfRoot = ref<HTMLElement | null>(null)
const th = 'px-3 py-2 text-left text-[12.5px] font-normal text-ink-muted'
const td = 'px-3 py-2 text-[13px] text-ink-700 whitespace-nowrap'
const KINDS = ['full', 'simplified', 'rectificativa'] as const
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Issued facturas', 'Facturas emitidas')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Issued facturas', 'Facturas emitidas')" :range="range" :practitioner-id="null" :clinic-id="null" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="facturas-report" :data-ready="loading ? undefined : 'true'">
      <div class="flex flex-wrap items-center gap-2">
        <UiDateRangeSelect v-model="range" />
        <UiBtn variant="secondary" size="sm" :disabled="loading || !filtered.length || exportsBlocked" data-pdf-skip data-cy="facturas-csv" @click="downloadCsv">{{ t('Download CSV', 'Descargar CSV') }}</UiBtn>
        <ExportTrialTip data-pdf-skip />
      </div>

      <p v-if="failed" class="mt-4 rounded-card border border-danger-border bg-danger-bg px-4 py-3 text-[13.5px] text-danger-text">
        {{ t('The report could not be loaded.', 'No se ha podido cargar el informe.') }}
        <UiBtn variant="link" tone="inherit" class="ml-2" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>

      <div class="mt-4 grid grid-cols-2 gap-y-5 border-b border-line-divider pb-6 lg:grid-cols-4">
        <ReportsStat :label="t('Facturas', 'Facturas')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="facturas-count">{{ summary.total.count }}</p>
          <p v-if="kindCount('rectificativa')" class="text-[12px] text-ink-faint2">{{ t(`${kindCount('rectificativa')} corrective`, `${kindCount('rectificativa')} rectificativas`) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Tax base', 'Base imponible')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="facturas-base">{{ formatMoney(summary.total.baseCents) }}</p>
        </ReportsStat>
        <ReportsStat :label="taxName" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="facturas-iva">{{ formatMoney(summary.total.cuotaCents) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Total', 'Total')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="facturas-total">{{ formatMoney(summary.total.totalCents) }}</p>
          <p class="text-[12px] text-ink-faint2">{{ t('net of corrective facturas', 'descontadas las rectificativas') }}</p>
        </ReportsStat>
      </div>

      <ReportsModule v-if="summary.lines.length > 1" class="mt-4" :title="taxName === 'IVA' ? t('By IVA rate', 'Por tipo de IVA') : t(`By ${taxName} rate`, `Por tipo de ${taxName}`)" :loading="loading" skeleton="list" :rows="3">
        <div class="mt-2 overflow-x-auto">
          <table class="w-full min-w-[480px]" data-cy="facturas-iva-lines">
            <thead class="border-b border-line bg-surface-subtle">
              <tr>
                <th :class="th">{{ t('Rate', 'Tipo') }}</th>
                <th :class="th">{{ t('Facturas', 'Facturas') }}</th>
                <th :class="th">{{ t('Base', 'Base') }}</th>
                <th :class="th">{{ taxName }}</th>
                <th :class="th">{{ t('Total', 'Total') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <tr v-for="l in summary.lines" :key="l.key">
                <td :class="td">{{ l.label }}</td>
                <td :class="td">{{ l.count }}</td>
                <td :class="td">{{ formatMoney(l.baseCents) }}</td>
                <td :class="td">{{ formatMoney(l.cuotaCents) }}</td>
                <td :class="td">{{ formatMoney(l.totalCents) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </ReportsModule>

      <ReportsModule class="mt-4" :title="t('Facturas', 'Facturas')" :loading="loading" skeleton="list" :rows="8">
        <div class="mt-2 flex flex-wrap items-center gap-1.5" data-pdf-skip>
          <button
            type="button"
            class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal touch:h-11"
            :class="!kind ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500'"
            :aria-pressed="!kind"
            @click="kind = ''"
          >
            {{ t(`All · ${rows.length}`, `Todas · ${rows.length}`) }}
          </button>
          <template v-for="k in KINDS" :key="k">
            <button
              v-if="kindCount(k)"
              type="button"
              class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal touch:h-11"
              :class="kind === k ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500'"
              :aria-pressed="kind === k"
              :data-cy="`facturas-kind-${k}`"
              @click="kind = k"
            >
              {{ KIND_LABEL[k] }} · {{ kindCount(k) }}
            </button>
          </template>
          <UiInput
            v-model="search"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            :placeholder="t('Number, name, NIF…', 'Número, nombre, NIF…')"
            size="sm" class="w-full sm:ml-auto sm:w-56"
            data-cy="facturas-search"
          />
          <UiSelect
            v-if="hasAeat"
            v-model="aeat"
            data-cy="facturas-aeat-filter"
            :aria-label="t('AEAT status', 'Estado en la AEAT')"
            size="sm"
          >
            <option value="">{{ t('AEAT: all', 'AEAT: todas') }}</option>
            <option v-for="a in AEAT_FILTERS" :key="a" :value="a">{{ AEAT_LABEL[a] }} · {{ aeatCount(a) }}</option>
          </UiSelect>
          <UiSelect
            v-if="methodCounts.length > 1 || method"
            v-model="method"
            data-cy="facturas-method-filter"
            :aria-label="t('Payment method', 'Forma de pago')"
            size="sm"
          >
            <option value="">{{ t('Payment method: all', 'Forma de pago: todas') }}</option>
            <option v-for="m in methodCounts" :key="m.method" :value="m.method">{{ labelFor(m.method) }} · {{ m.count }}</option>
          </UiSelect>
        </div>

        <p v-if="!filtered.length" class="mt-4 text-[13px] text-ink-muted" data-cy="facturas-empty">{{ t('No facturas in this period.', 'No hay facturas en este periodo.') }}</p>
        <div v-else class="mt-2 overflow-x-auto">
          <table class="w-full min-w-[860px]">
            <thead class="border-b border-line bg-surface-subtle">
              <tr>
                <th :class="th">{{ t('Number', 'Número') }}</th>
                <th :class="th">{{ t('Date', 'Fecha') }}</th>
                <th :class="th">{{ t('Type', 'Tipo') }}</th>
                <th :class="th">{{ t('Recipient', 'Destinatario') }}</th>
                <th :class="th">NIF</th>
                <th :class="th">{{ t('Base', 'Base') }}</th>
                <th :class="th">{{ taxName }}</th>
                <th :class="th">{{ t('Total', 'Total') }}</th>
                <th :class="th">{{ t('Payment', 'Pago') }}</th>
                <th v-if="hasAeat" :class="th">AEAT</th>
                <th :class="th" data-pdf-skip />
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <tr v-for="r in filtered" :key="r.id" data-cy="facturas-row" :data-kind="r.kind">
                <td :class="td" class="tabular-nums">{{ r.number }}</td>
                <td :class="td" class="tabular-nums text-[12.5px]">{{ dateOf(r.issued_at) }}</td>
                <td :class="td">
                  {{ KIND_LABEL[r.kind] ?? KIND_ES[r.kind] ?? r.kind }}
                  <span v-if="r.rectifies_factura_id && numberById.get(r.rectifies_factura_id)" class="tabular-nums text-[12.5px] text-ink-muted"> · {{ r.rectification_type === 'S' ? t(`replaces ${numberById.get(r.rectifies_factura_id)}`, `sustituye a ${numberById.get(r.rectifies_factura_id)}`) : numberById.get(r.rectifies_factura_id) }}</span>
                  <!-- Annulled with a registro de anulación: on the series, in no total. -->
                  <UiPill v-if="r.annulled_at" data-cy="facturas-row-annulled" class="ml-1">{{ t('annulled', 'anulada') }}</UiPill>
                </td>
                <td :class="td">
                  <!-- The ellipsis on the link, not the cell: a table cell ignores
                  max-width, so the name was clipped mid-letter instead. -->
                  <NuxtLink :to="`/patients/${r.patient_id}?tab=billing`" class="block max-w-[220px] truncate hover:underline" :title="recipientOf(r) || undefined"><span class="pii">{{ recipientOf(r) || '—' }}</span></NuxtLink>
                </td>
                <td :class="td" class="tabular-nums">{{ nifOf(r) }}</td>
                <td :class="[td, r.annulled_at && 'line-through text-ink-faint']" class="tabular-nums">{{ formatMoney(r.tax_base_cents ?? r.amount_cents) }}</td>
                <td :class="[td, r.annulled_at && 'line-through text-ink-faint']" class="tabular-nums">{{ formatMoney(r.tax_amount_cents ?? 0) }} <span class="text-ink-muted">{{ rateOf(r) }}</span></td>
                <td :class="[td, r.annulled_at ? 'line-through text-ink-faint' : 'text-ink-900']" class="tabular-nums font-normal">{{ formatMoney(r.amount_cents) }}</td>
                <td :class="td" data-cy="facturas-row-method">{{ r.payments?.method ? labelFor(r.payments.method) : '—' }}</td>
                <td v-if="hasAeat" :class="td" data-cy="facturas-row-aeat" :data-aeat="aeatStates.get(r.id)?.state ?? ''" :title="aeatTitle(r)">
                  <span v-if="aeatStates.get(r.id)?.state" class="inline-flex items-center gap-1.5" :class="aeatStates.get(r.id)?.state === 'rejected' ? 'text-danger-text' : aeatStates.get(r.id)?.state === 'pending' ? 'text-ink-500' : 'text-ink-700'">
                    <span class="h-[6px] w-[6px] rounded-full" :class="aeatStates.get(r.id)?.state === 'rejected' ? 'bg-danger-text' : aeatStates.get(r.id)?.state === 'pending' ? 'bg-warning-accent' : 'bg-success-accent'" aria-hidden="true" />
                    {{ AEAT_LABEL[aeatStates.get(r.id)!.state!] }}
                  </span>
                  <span v-else class="text-ink-faint">—</span>
                </td>
                <td :class="td" data-pdf-skip>
                  <a :href="`/api/facturas/${r.id}/pdf`" target="_blank" rel="noopener" class="text-[12.5px] font-normal text-brand-text hover:underline">PDF</a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </ReportsModule>

      <!-- What the clinic issued before QuiroFlow: apart, in no figure above. -->
      <ReportsImportedInvoices :range="range" :tax-name="taxName" />
    </div>
  </div>
</template>
