<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { sanitizeSearchToken, searchNameFilter } from '~/utils/searchText'

interface InvoiceRow {
  id: string
  patient_id: string | null
  invoice_number: string
  status: string
  total_cents: number
  created_at: string
  patients: { first_name: string; last_name: string | null } | null
}

type StatusFilter = 'all' | 'unpaid' | 'paid' | 'void'

const supabase = useSupabaseClient()
const route = useRoute()
const t = useT()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const { can } = usePermission()
const toast = useToast()

const statusFilter = ref<StatusFilter>('unpaid')
const invoices = ref<InvoiceRow[]>([])
const loading = ref(true)
// Null until counted: "· 0" on every chip while the counts were on their way
// read as an empty clinic.
const counts = ref<Record<StatusFilter, number> | null>(null)

// Same 25-per-page + 10-button cap as the Patients table. This list used to
// have no .range() at all, which meant "Paid" and "All" pulled every invoice
// the account has ever issued (3,278 on production) into one un-virtualised
// <ul> -- and still silently lost everything past Supabase's 1000-row cap.
const PAGE_SIZE = 25
const page = ref(1)
const totalCount = ref(0)
const totalPages = computed(() => Math.max(1, Math.ceil(totalCount.value / PAGE_SIZE)))

// Carried over from the invoice detail page's "Back to billing" link so the
// row the user just came from keeps its selected treatment on return --
// doesn't affect which rows are loaded, purely cosmetic.
const highlightId = computed(() => (route.query.highlight as string) || '')

// Search by patient or receipt number, and sort. With 599 unpaid receipts a
// list in date order alone left "who owes the most" and "find this one"
// to paging. The pills and the list both follow
// the search, as they follow the patient filter.
const search = ref('')
const appliedSearch = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, (q) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => (appliedSearch.value = q.trim()), 300)
})
// Patients whose name matches the search, worked out once per search.
const searchPatientIds = ref<string[]>([])
async function resolveSearch() {
  const q = appliedSearch.value
  if (!q) {
    searchPatientIds.value = []
    return
  }
  const { data } = await supabase.from('patients').select('id').or(searchNameFilter(sanitizeSearchToken(q))).limit(500)
  searchPatientIds.value = (data ?? []).map((p) => p.id)
}
type SortKey = 'newest' | 'oldest' | 'largest' | 'smallest'
const sort = ref<SortKey>('newest')
const SORTS = computed<{ value: SortKey; label: string }[]>(() => [
  { value: 'newest', label: t('Newest first', 'Más recientes') },
  { value: 'oldest', label: t('Oldest first', 'Más antiguos') },
  { value: 'largest', label: t('Largest amount', 'Mayor importe') },
  { value: 'smallest', label: t('Smallest amount', 'Menor importe') },
])
// The patient filter and the search, on any query over invoices.
function scoped<Q extends { eq: (c: string, v: string) => Q; ilike: (c: string, v: string) => Q; or: (f: string) => Q }>(q: Q): Q {
  let out = patientId.value ? q.eq('patient_id', patientId.value) : q
  const term = sanitizeSearchToken(appliedSearch.value).trim()
  if (term) {
    out = searchPatientIds.value.length
      ? out.or(`invoice_number.ilike.%${term}%,patient_id.in.(${searchPatientIds.value.join(',')})`)
      : out.ilike('invoice_number', `%${term}%`)
  }
  return out
}

// Narrows the whole page to one patient. Lives in the URL rather than in
// component state so a patient record can link straight here ("every receipt
// for this patient") and the result stays shareable and back-button safe.
const patientId = computed(() => (route.query.patient as string) || '')
const patientName = ref('')

function clearPatientFilter() {
  const query = { ...route.query }
  delete query.patient
  navigateTo({ path: route.path, query })
}

// One pill group: what is owed, what is paid, everything. Void receipts are
// the rare look-up, so they sit under the funnel (More filters) rather than
// as a fourth pill.
const FILTERS = computed<{ value: StatusFilter; label: string }[]>(() => [
  { value: 'unpaid', label: t('Unpaid', 'Impagadas') },
  { value: 'paid', label: t('Paid', 'Pagadas') },
  { value: 'all', label: t('All', 'Todas') },
])
const moreOpen = ref(false)
const moreRoot = ref<HTMLElement | null>(null)
useDismissOnOutside(moreRoot, moreOpen)
function pickVoid() {
  statusFilter.value = statusFilter.value === 'void' ? 'unpaid' : 'void'
  moreOpen.value = false
}

// Chips and pages can be clicked faster than a page of invoices comes back;
// only the newest request may fill the list.
let loadToken = 0
async function load() {
  const token = ++loadToken
  loading.value = true
  let query = scoped(supabase.from('invoices').select('id, patient_id, invoice_number, status, total_cents, created_at, patients(first_name, last_name)', { count: 'exact' }))
  if (sort.value === 'largest' || sort.value === 'smallest') query = query.order('total_cents', { ascending: sort.value === 'smallest' })
  query = query.order('created_at', { ascending: sort.value === 'oldest' }).order('id')
  if (statusFilter.value !== 'all') query = query.eq('status', statusFilter.value)

  const from = (page.value - 1) * PAGE_SIZE
  const { data, count } = await query.range(from, from + PAGE_SIZE - 1)
  if (token !== loadToken) return
  invoices.value = (data as unknown as InvoiceRow[]) ?? []
  totalCount.value = count ?? 0
  loading.value = false
}

// The chip counts and the filtered patient's name, in one request
// (billing_invoice_stats), under the same patient filter and search as the
// list. Counted by the database -- never tallied here from fetched rows, which
// is what once capped every chip at 1000 while production had 3,278 invoices.
// The function is handed the patients the search already resolved for the
// list, so a chip counting the whole account while the list shows one patient
// (or one search) cannot happen.
//
// It also returns the unpaid rows the header's "X outstanding across N
// receipts" line was summed from. That line is gone (the Unpaid pill and the
// red amounts say it), so they are not read.
let statsToken = 0
async function loadStats() {
  const token = ++statsToken
  const { data } = await supabase.rpc('billing_invoice_stats' as never, {
    p_patient_id: patientId.value || null,
    p_term: sanitizeSearchToken(appliedSearch.value).trim(),
    p_search_patient_ids: searchPatientIds.value,
  } as never)
  if (token !== statsToken) return
  const stats = (data ?? {}) as unknown as {
    counts?: Record<StatusFilter, number>
    patient?: { first_name: string; last_name: string | null } | null
  }
  counts.value = { all: stats.counts?.all ?? 0, unpaid: stats.counts?.unpaid ?? 0, paid: stats.counts?.paid ?? 0, void: stats.counts?.void ?? 0 }
  patientName.value = stats.patient ? fullNameOf(stats.patient) : ''
}

onMounted(() => {
  load()
  loadStats()
})
watch(statusFilter, () => {
  page.value = 1
  selected.value = new Set()
  load()
})
watch(sort, () => {
  page.value = 1
  load()
})
watch(appliedSearch, async () => {
  await resolveSearch()
  page.value = 1
  selected.value = new Set()
  counts.value = null
  load()
  loadStats()
})
watch(patientId, () => {
  page.value = 1
  counts.value = null
  load()
  loadStats()
})

function goToPage(p: number) {
  page.value = Math.min(Math.max(1, p), totalPages.value)
  selected.value = new Set()
  load()
}

// Unpaid receipts can be ticked and their patients sent a WhatsApp template
// together (BulkSendWhatsAppModal, as from Recalls) -- the same send and the
// same permission. Whoever has no phone, is a minor or asked not to be
// contacted is left out before the dialog opens, and counted.
const canRemind = computed(() => statusFilter.value === 'unpaid' && can('recalls_access'))
const selected = ref(new Set<string>())
function toggleSelected(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
const allOnPageSelected = computed(() => invoices.value.length > 0 && invoices.value.every((i) => selected.value.has(i.id)))
function toggleAllOnPage() {
  selected.value = allOnPageSelected.value ? new Set() : new Set(invoices.value.map((i) => i.id))
}
const remindTargets = ref<{ patientId: string; firstName: string }[] | null>(null)
const remindSkipped = ref(0)
async function openRemind() {
  const ids = [...new Set(invoices.value.filter((i) => selected.value.has(i.id) && i.patient_id).map((i) => i.patient_id!))]
  if (!ids.length) return
  const { data } = await supabase.from('patients').select('id, first_name, has_phone, is_minor, do_not_contact').in('id', ids)
  const reachable = (data ?? []).filter((p) => p.has_phone && !p.is_minor && !p.do_not_contact)
  remindSkipped.value = ids.length - reachable.length
  remindTargets.value = reachable.map((p) => ({ patientId: p.id, firstName: p.first_name }))
}
// Sent: the selection is done with, but the dialog stays to say who it did
// not reach. It used to close here, and a refused message was never seen.
function onReminded() {
  selected.value = new Set()
}
function closeRemind() {
  remindTargets.value = null
  remindSkipped.value = 0
}

// "1–25 of 460", for the footer.
const rangeSummary = computed(() => {
  const from = totalCount.value ? (page.value - 1) * PAGE_SIZE + 1 : 0
  const to = Math.min(page.value * PAGE_SIZE, totalCount.value)
  return t(`${from}–${to} of ${totalCount.value}`, `${from}–${to} de ${totalCount.value}`)
})

// Every receipt the filters, search and order leave, as a CSV -- not only the
// page on screen. Read 1000 at a time, the most PostgREST hands back at once.
const exporting = ref(false)
async function exportCsv() {
  if (exporting.value) return
  exporting.value = true
  try {
    const rows: InvoiceRow[] = []
    for (let from = 0; ; from += 1000) {
      let query = scoped(supabase.from('invoices').select('id, patient_id, invoice_number, status, total_cents, created_at, patients(first_name, last_name)'))
      if (sort.value === 'largest' || sort.value === 'smallest') query = query.order('total_cents', { ascending: sort.value === 'smallest' })
      query = query.order('created_at', { ascending: sort.value === 'oldest' }).order('id')
      if (statusFilter.value !== 'all') query = query.eq('status', statusFilter.value)
      const { data, error } = await query.range(from, from + 999)
      if (error) throw error
      rows.push(...((data as unknown as InvoiceRow[]) ?? []))
      if (!data || data.length < 1000) break
    }
    const { sheetCsv, saveSheetFile } = await import('~/utils/spreadsheetFile')
    const header = [t('Receipt', 'Recibo'), t('Date', 'Fecha'), t('Patient', 'Paciente'), t('Status', 'Estado'), t('Amount', 'Importe')]
    const body = rows.map((r) => [
      r.invoice_number,
      r.created_at.slice(0, 10),
      fullNameOf(r.patients),
      statusLabel(r.status),
      (r.total_cents / 100).toFixed(2).replace('.', ','),
    ])
    saveSheetFile(sheetCsv([header, ...body]), `${t('receipts', 'recibos')}-${today.value}.csv`)
  } catch (e) {
    toast.showToast(t('The receipts could not be exported: ', 'No se han podido exportar los recibos: ') + (e instanceof Error ? e.message : String(e)), 'error')
  } finally {
    exporting.value = false
  }
}

// In the interface language, with the year once it is not this one: sorted
// oldest first, "3 Mar" no longer says which March.
function formatDate(iso: string) {
  const d = new Date(iso)
  return d.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
}
// The receipt page's words ("Pendiente", capitalised), so a receipt does not
// read "impagado" in the list and "Pendiente" once opened.
function statusLabel(status: string) {
  const label = PATIENT_INVOICE_STATUS[status]?.label
  return label ? t(label[0], label[1]) : status
}

// Says which filter emptied the list. "No receipts yet." under Unpaid, on a
// clinic with 552 paid ones, claimed the clinic had never issued any.
const emptyState = computed(() => {
  if (appliedSearch.value) return { title: t('No receipts match this search.', 'Ningún recibo coincide con la búsqueda.'), description: t('Try a patient name or a receipt number.', 'Prueba con el nombre de un paciente o un número de recibo.') }
  if (patientId.value) return { title: t('No receipts for this patient.', 'Este paciente no tiene recibos.'), description: '' }
  if (statusFilter.value === 'unpaid') return { title: t('No unpaid receipts.', 'No hay recibos impagados.'), description: t('Receipts still waiting for payment will show here.', 'Aquí aparecerán los recibos pendientes de cobro.') }
  if (statusFilter.value === 'paid') return { title: t('No paid receipts.', 'No hay recibos pagados.'), description: '' }
  if (statusFilter.value === 'void') return { title: t('No void receipts.', 'No hay recibos anulados.'), description: '' }
  return { title: t('No receipts yet.', 'Todavía no hay recibos.'), description: '' }
})
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- No purple button here: a new receipt is the + in the top bar
         (AppNewMenu › New receipt), and /billing/new still works. -->
    <UiPageHeader :title="t('Billing', 'Facturación')">
      <UiBtn variant="ghost" @click="navigateTo('/settings/services')">{{ t('Services & products', 'Servicios y productos') }}</UiBtn>
      <UiBtn variant="ghost" data-cy="billing-third-parties" @click="navigateTo('/billing/third-parties')">{{ t('Third parties', 'Terceros') }}</UiBtn>
    </UiPageHeader>

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-4 sm:px-8 sm:pt-6">
      <!-- The active patient filter, as a removable chip. Shown above the
           status pills because it scopes them: with it on, "Unpaid 3" means
           three for this patient, not three for the clinic. -->
      <div v-if="patientId" class="mb-3 flex flex-wrap items-center gap-2">
        <span class="flex h-7 items-center gap-2 rounded-pill bg-chip-bg2 pl-3 pr-1.5 text-[12.5px] font-normal text-ink-900">
          <span class="pii">{{ patientName || t('This patient', 'Este paciente') }}</span>
          <button
            type="button"
            class="relative flex h-5 w-5 items-center justify-center rounded-full text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
            :aria-label="t('Show every patient', 'Mostrar todos los pacientes')"
            @click="clearPatientFilter"
          >
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3">
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </button>
        </span>
        <NuxtLink :to="`/patients/${patientId}`" class="text-[12.5px] font-normal text-ink-700 underline decoration-line-control underline-offset-[3px] hover:text-ink-900">
          {{ t('Open patient record', 'Abrir ficha del paciente') }}
        </NuxtLink>
      </div>

      <!-- Tool row: search, one pill group, one dropdown, the funnel for the
           rest, export. -->
      <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label class="relative min-w-0 flex-1 basis-56 sm:max-w-[280px]">
          <span class="sr-only">{{ t('Search receipts', 'Buscar recibos') }}</span>
          <svg width="14" height="14" viewBox="0 0 14 14" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden="true"><circle cx="6" cy="6" r="4.2" stroke="currentColor" stroke-width="1.4" fill="none" /><line x1="9.2" y1="9.2" x2="12" y2="12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
          <input
            v-model="search"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            data-cy="billing-search"
            :placeholder="t('Patient or receipt number', 'Paciente o número de recibo')"
            class="h-[34px] w-full rounded-ctl border border-line-control bg-surface pl-[34px] pr-3 text-[13px] text-ink-900 placeholder:text-ink-faint focus:border-ink-500 focus:outline-none touch:h-11"
          />
        </label>

        <div role="group" :aria-label="t('Status', 'Estado')" class="flex items-center gap-0.5" data-cy="billing-status">
          <button
            v-for="f in FILTERS"
            :key="f.value"
            type="button"
            :aria-pressed="statusFilter === f.value"
            class="flex h-[30px] items-center gap-1.5 rounded-pill px-3 text-[13px] outline-none focus-visible:shadow-focus touch:h-11"
            :class="statusFilter === f.value ? 'bg-chip-bg2 font-medium text-ink-900' : 'font-normal text-ink-600 hover:text-ink-900'"
            @click="statusFilter = f.value"
          >
            {{ f.label }}
            <span v-if="counts" class="text-[12px] font-normal tabular-nums text-ink-muted2">{{ counts[f.value] }}</span>
            <UiSkeleton v-else class="h-3 w-4 rounded-ctlSm" />
          </button>
        </div>

        <div class="ml-auto flex items-center gap-0.5">
          <UiTextSelect
            v-model="sort"
            :options="SORTS"
            default-value="newest"
            data-cy="billing-sort"
            :aria-label="t('Sort', 'Ordenar')"
          />
          <div ref="moreRoot" class="relative">
            <button
              type="button"
              data-cy="billing-more-filters"
              :aria-expanded="moreOpen"
              :aria-label="t('More filters', 'Más filtros')"
              :data-tip="moreOpen ? '' : t('More filters: void receipts', 'Más filtros: recibos anulados')"
              class="flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11"
              :class="statusFilter === 'void' ? 'bg-chip-bg2 text-ink-900' : ''"
              @click="moreOpen = !moreOpen"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3h11L9.2 8.2v4.3l-2.4 1V8.2z" /></svg>
            </button>
            <div v-if="moreOpen" class="absolute right-0 top-[calc(100%+6px)] z-30 w-60 rounded-card border border-line bg-surface p-1.5 shadow-popover">
              <button
                type="button"
                role="menuitemcheckbox"
                :aria-checked="statusFilter === 'void'"
                data-cy="billing-filter-void"
                class="flex w-full items-center gap-2 rounded-ctlSm px-2.5 py-2 text-left text-[13px] text-ink-700 hover:bg-surface-subtle"
                @click="pickVoid"
              >
                <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border" :class="statusFilter === 'void' ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control'" aria-hidden="true">
                  <svg v-if="statusFilter === 'void'" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.2 4 7l4-4.5" /></svg>
                </span>
                <span class="flex-1">{{ t('Only void receipts', 'Solo recibos anulados') }}</span>
                <span v-if="counts" class="text-[12px] tabular-nums text-ink-muted2">{{ counts.void }}</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            data-cy="billing-export"
            :disabled="exporting || exportsBlocked"
            :aria-label="exporting ? t('Exporting…', 'Exportando…') : t('Export receipts', 'Exportar recibos')"
            :data-tip="exporting ? t('Exporting…', 'Exportando…') : t('Export receipts', 'Exportar recibos')"
            class="flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus disabled:opacity-50 touch:h-11 touch:w-11"
            @click="exportCsv"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 10V2.25M4.75 5.25 8 2.25l3.25 3" />
              <path d="M2.75 10.5v1.75a1.5 1.5 0 0 0 1.5 1.5h7.5a1.5 1.5 0 0 0 1.5-1.5V10.5" />
            </svg>
          </button>
          <ExportTrialTip />
        </div>
      </div>

      <!-- Selecting unpaid receipts to remind their patients (openRemind). -->
      <div v-if="canRemind && !loading && invoices.length && selected.size" class="mt-4 flex min-h-10 items-center gap-3 text-[13px] text-ink-700" data-cy="billing-select-bar">
        <span class="flex-1">{{ t(`${selected.size} selected`, `${selected.size} seleccionados`) }}</span>
        <UiBtn variant="primary" size="sm" data-cy="billing-remind" @click="openRemind">{{ t('Send WhatsApp', 'Enviar WhatsApp') }}</UiBtn>
      </div>
      <p v-if="remindTargets && remindSkipped" role="status" class="mt-2 flex items-center gap-2 text-[13px] text-ink-700" data-cy="billing-remind-skipped">
        <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg>
        {{
          t(
            `${remindSkipped} ${remindSkipped === 1 ? 'patient is' : 'patients are'} left out: no phone, a minor, or asked not to be contacted.`,
            `${remindSkipped} ${remindSkipped === 1 ? 'paciente queda' : 'pacientes quedan'} fuera: sin teléfono, menor o no quiere ser contactado.`,
          )
        }}
      </p>

      <!-- Empty: one grey sentence that says which filter emptied the list. -->
      <p v-if="!loading && invoices.length === 0" class="mt-8 text-[13.5px] text-ink-muted2" data-cy="billing-empty">
        {{ emptyState.title }}<template v-if="emptyState.description"> {{ emptyState.description }}</template>
      </p>
      <template v-else>
        <div class="mt-5 overflow-x-auto">
          <table class="w-full min-w-[640px] border-collapse text-[13px]">
            <caption class="sr-only">{{ t('Receipts', 'Recibos') }}</caption>
            <thead>
              <tr class="border-b border-line-divider text-left text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">
                <th v-if="canRemind" scope="col" class="w-8 pb-2.5 pl-1 pr-2 font-medium">
                  <input
                    v-if="!loading && invoices.length"
                    type="checkbox"
                    class="h-[15px] w-[15px] accent-ink-900 touch:h-5 touch:w-5"
                    :checked="allOnPageSelected"
                    :aria-label="t('Select every receipt on this page', 'Seleccionar todos los recibos de esta página')"
                    data-cy="billing-select-page"
                    @change="toggleAllOnPage"
                  />
                </th>
                <th scope="col" class="w-[120px] px-3 pb-2.5 font-medium">{{ t('Receipt', 'Recibo') }}</th>
                <th scope="col" class="w-[110px] px-3 pb-2.5 font-medium">{{ t('Date', 'Fecha') }}</th>
                <th scope="col" class="px-3 pb-2.5 font-medium">{{ t('Patient', 'Paciente') }}</th>
                <th scope="col" class="w-[150px] px-3 pb-2.5 font-medium">{{ t('Status', 'Estado') }}</th>
                <th scope="col" class="w-[130px] px-3 pb-2.5 text-right font-medium">{{ t('Amount', 'Importe') }}</th>
              </tr>
            </thead>
            <tbody v-if="loading">
              <tr v-for="i in 6" :key="i" class="border-b border-line-row">
                <td v-if="canRemind" class="py-3 pl-1 pr-2" />
                <td v-for="c in 5" :key="c" class="px-3 py-3"><UiSkeleton class="h-3.5 rounded-ctlSm" :class="c === 3 ? 'w-40' : 'w-16'" /></td>
              </tr>
            </tbody>
            <tbody v-else>
              <tr
                v-for="invoice in invoices"
                :key="invoice.id"
                class="cursor-pointer border-b border-line-row transition-colors focus-within:bg-surface-subtle"
                :class="invoice.id === highlightId ? 'bg-surface-subtle' : 'hover:bg-surface-subtle'"
                data-cy="billing-row"
                @click="navigateTo(`/billing/${invoice.id}`)"
              >
                <td v-if="canRemind" class="py-2.5 pl-1 pr-2" @click.stop>
                  <input
                    type="checkbox"
                    class="h-[15px] w-[15px] accent-ink-900 touch:h-5 touch:w-5"
                    :checked="selected.has(invoice.id)"
                    :aria-label="t(`Select receipt ${invoice.invoice_number}`, `Seleccionar recibo ${invoice.invoice_number}`)"
                    data-cy="billing-row-select"
                    @change="toggleSelected(invoice.id)"
                  />
                </td>
                <td class="px-3 py-2.5 tabular-nums text-ink-muted2">{{ invoice.invoice_number }}</td>
                <td class="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-600">{{ formatDate(invoice.created_at) }}</td>
                <td class="max-w-0 px-3 py-2.5">
                  <NuxtLink :to="`/billing/${invoice.id}`" class="block truncate text-ink-900 outline-none hover:underline focus-visible:shadow-focus" @click.stop>
                    <span class="pii">{{ invoice.patients?.first_name }} {{ invoice.patients?.last_name }}</span>
                  </NuxtLink>
                </td>
                <!-- Status as a dot and a word: filled ink = paid, hollow =
                     still waiting, grey = void. -->
                <td class="px-3 py-2.5">
                  <span class="inline-flex items-center gap-2" :class="invoice.status === 'void' ? 'text-ink-muted2' : 'text-ink-700'">
                    <span
                      aria-hidden="true"
                      class="h-[7px] w-[7px] shrink-0 rounded-full"
                      :class="invoice.status === 'paid' ? 'bg-ink-900' : invoice.status === 'void' ? 'border border-ink-faint' : 'border-[1.5px] border-ink-700'"
                    />
                    {{ statusLabel(invoice.status) }}
                  </span>
                </td>
                <!-- Only money keeps colour: what is still owed, in soft red. -->
                <td class="px-3 py-2.5 text-right tabular-nums">
                  <span v-if="invoice.status === 'unpaid'" class="inline-block rounded-[6px] bg-danger-bg px-2 py-0.5 text-[12.5px] font-medium text-danger-text">{{ formatMoney(invoice.total_cents) }}</span>
                  <span v-else :class="invoice.status === 'void' || invoice.total_cents === 0 ? 'text-ink-muted2' : 'text-ink-900'">{{ formatMoney(invoice.total_cents) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <UiPaginationFooter
          v-if="!loading && totalPages > 1"
          class="mt-2"
          :page="page"
          :has-prev="page > 1"
          :has-next="page < totalPages"
          :summary="rangeSummary"
          @go-to-page="goToPage"
        />
      </template>
    </div>

    <BulkSendWhatsAppModal v-if="remindTargets?.length" :targets="remindTargets" @close="closeRemind" @sent="onReminded" />
  </div>
</template>
