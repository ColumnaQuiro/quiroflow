<script setup lang="ts">
import type { AudienceSource } from '~/composables/useAudiencePatients'
import type { AudiencePatientRow, AudiencePatientsResponse, AudienceReason, AudienceTab } from '~/utils/automationAudienceList'

// "Pacientes de esta automatización": everyone behind the group's count, by
// tab -- who will receive it, by which channel, who has no way to be
// reached, and who the conditions match but the send leaves out, with why.
// The rows come from audience-patients, the same computation as the count,
// so "Lo recibirán" is always that number.
//
// Opening it is recorded in the access log (Settings › Activity log): it
// shows a list of patients' names and visits. Opening one of them from here
// is recorded again, by the record itself.

type Pair = readonly [string, string]

const props = withDefaults(defineProps<{ source: AudienceSource; title?: string; canExport?: boolean }>(), { title: undefined, canExport: true })
const emit = defineEmits<{ close: []; export: [] }>()
const t = useT()
const exportsBlocked = useExportsBlocked()
const say = (p: Pair) => t(p[0], p[1])
const { preference } = useLang()
const locale = computed(() => uiLocaleTag(preference.value))
const logAccess = useAccessLog()
const { fetchPage } = useAudiencePatients(() => props.source)

const TABS: { key: AudienceTab; label: Pair }[] = [
  { key: 'receive', label: ['Will receive it', 'Lo recibirán'] },
  { key: 'whatsapp', label: ['By WhatsApp', 'Por WhatsApp'] },
  { key: 'email', label: ['By email', 'Por email'] },
  { key: 'no_contact', label: ['No way to reach them', 'Sin contacto'] },
  { key: 'left_out', label: ['Left out', 'Se quedan fuera'] },
]
const REASONS: Record<AudienceReason, Pair> = {
  filters: ['Meets the conditions', 'Cumple las condiciones'],
  audience: ['In the list or segment', 'Está en la lista o segmento'],
  picked: ['Chosen by hand', 'Elegido a mano'],
  do_not_contact: ['Marked "do not contact"', 'Marcado «no contactar»'],
  minor: ['A minor', 'Menor de edad'],
  not_consented: ['No marketing consent', 'Sin consentimiento comercial'],
}

const tab = ref<AudienceTab>('receive')
const q = ref('')
const page = ref(1)
const PAGE_SIZE = 25
const data = ref<AudiencePatientsResponse | null>(null)
const loading = ref(false)
const failed = ref(false)
let token = 0
let logged = false

async function load() {
  const mine = ++token
  loading.value = true
  failed.value = false
  try {
    const res = await fetchPage({ tab: tab.value, q: q.value, page: page.value, pageSize: PAGE_SIZE })
    if (mine !== token) return
    data.value = res
    page.value = res.page
    if (!logged) {
      logged = true
      logAccess('record_opened', null, { view: 'automation_audience', patients: res.counts.receive, left_out: res.counts.left_out })
    }
  } catch {
    if (mine === token) failed.value = true
  } finally {
    if (mine === token) loading.value = false
  }
}
onMounted(load)
watch(tab, () => {
  page.value = 1
  load()
})
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(q, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    load()
  }, 250)
})
onBeforeUnmount(() => clearTimeout(searchTimer))
function goToPage(p: number) {
  page.value = p
  load()
}

const pages = computed(() => (data.value ? Math.max(1, Math.ceil(data.value.total / PAGE_SIZE)) : 1))
const visiblePages = computed(() => {
  const n = pages.value
  const start = Math.max(1, Math.min(page.value - 4, n - 9))
  return Array.from({ length: Math.min(n, 10) }, (_, i) => start + i)
})
const summary = computed(() => {
  const d = data.value
  if (!d || !d.total) return t('Nobody here', 'Nadie aquí')
  const from = (d.page - 1) * d.pageSize + 1
  const to = Math.min(d.total, d.page * d.pageSize)
  return t(`${from}–${to} of ${d.total} · Opening a record is logged in the access log`, `${from}–${to} de ${d.total} · Abrir una ficha queda en el registro de accesos`)
})

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
const searchInput = ref<HTMLInputElement | null>(null)
onMounted(() => nextTick(() => searchInput.value?.focus()))

const headers = computed(() => [
  t('Patient', 'Paciente'),
  t('Reaches them by', 'Le llegará por'),
  t('Last visit', 'Última visita'),
  t('Last appointment', 'Última cita'),
  t('Next appointment', 'Próxima cita'),
  t('Usual practitioner', 'Profesional habitual'),
  t('Marketing', 'Comerciales'),
  tab.value === 'left_out' ? t('Why they are left out', 'Por qué se queda fuera') : t('Why they are in', 'Por qué está'),
])
function day(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
}
function channelLabel(row: AudiencePatientRow) {
  if (row.channel === 'whatsapp') return 'WhatsApp'
  if (row.channel === 'email') return 'Email'
  if (row.channel === 'none') return t('No contact', 'Sin contacto')
  return '—'
}
function channelClass(row: AudiencePatientRow) {
  if (row.channel === 'whatsapp') return 'bg-success-bg text-success-text'
  if (row.channel === 'email') return 'bg-brand-tint text-brand-text'
  if (row.channel === 'none') return 'bg-warning-bg text-warning-text'
  return 'bg-chip-bg text-chip-text'
}
function marketingLabel(row: AudiencePatientRow) {
  if (!row.marketing.length) return t('No', 'No')
  return row.marketing.map((c) => (c === 'whatsapp' ? 'WhatsApp' : c === 'email' ? 'Email' : c)).join(' · ')
}
const titleId = `audience-${Math.random().toString(36).slice(2, 9)}`
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-2 sm:items-center sm:p-6" v-backdrop-close="() => emit('close')">
    <div
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      data-test="audience-table"
      class="flex max-h-full w-full max-w-[1140px] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-popover sm:h-[800px]"
    >
      <div class="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
        <div class="flex min-w-0 flex-col gap-1">
          <h2 :id="titleId" class="text-[18px] font-semibold text-ink-900">{{ title ?? t('Patients in this automation', 'Pacientes de esta automatización') }}</h2>
          <p class="text-[12.5px] text-ink-muted">
            <strong class="tabular-nums text-ink-900" data-test="audience-table-count">{{ data ? data.counts.receive : '…' }}</strong>
            {{ t('will receive it today · worked out from the conditions, right now', 'lo recibirán hoy · calculado con las condiciones, ahora mismo') }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <ExportTrialTip v-if="canExport" />
          <UiBtn v-if="canExport" size="sm" :disabled="exportsBlocked" data-test="audience-table-export" @click="emit('export')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16" /></svg>
            {{ t('Export', 'Exportar') }}
          </UiBtn>
          <button type="button" class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('Close', 'Cerrar')" data-test="audience-table-close" @click="emit('close')"><UiCloseIcon /></button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2.5 px-5 pb-3.5">
        <label class="flex h-9 w-full items-center gap-2 rounded-ctl border border-line-control bg-surface px-3 sm:w-[280px] touch:h-11">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-muted" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input
            ref="searchInput"
            v-model="q"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            data-test="audience-table-search"
            :aria-label="t('Search patient', 'Buscar paciente')"
            :placeholder="t('Search by name, phone or email', 'Buscar por nombre, teléfono o email')"
            class="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-ink-900 outline-none"
          />
        </label>
        <div v-glide role="tablist" :aria-label="t('Filter', 'Filtrar')" class="flex flex-wrap gap-1.5">
          <button
            v-for="tb in TABS"
            :key="tb.key"
            type="button"
            role="tab"
            :aria-selected="tab === tb.key"
            :data-test="`audience-tab-${tb.key}`"
            class="inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-ctl border px-3 text-[12.5px] font-normal touch:h-11"
            :class="tab === tb.key ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line bg-surface text-ink-700 hover:border-line-controlHover'"
            @click="tab = tb.key"
          >
            {{ say(tb.label) }}
            <span class="tabular-nums text-[12px]">{{ data ? data.counts[tb.key] : '…' }}</span>
          </button>
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-auto border-t border-line" :aria-busy="loading">
        <p v-if="failed" class="px-5 py-6 text-[13px] text-danger-text" data-test="audience-table-error">
          {{ t('The list could not be loaded. Try again in a moment.', 'No se ha podido cargar la lista. Vuelve a intentarlo en un momento.') }}
          <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Retry', 'Reintentar') }}</button>
        </p>
        <table v-else class="w-full border-collapse text-[13px]">
          <thead>
            <tr class="bg-surface-subtle text-left">
              <th v-for="h in headers" :key="h" scope="col" class="whitespace-nowrap border-b border-line px-3 py-2 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ h }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data?.rows ?? []" :key="row.id" class="border-b border-line/60" data-test="audience-row">
              <td class="whitespace-nowrap px-3 py-2.5"><NuxtLink :to="`/patients/${row.id}`" target="_blank" class="font-normal text-ink-900 hover:underline">{{ row.name }}</NuxtLink></td>
              <td class="whitespace-nowrap px-3 py-2.5"><span class="inline-flex h-[22px] items-center rounded-pill px-2 text-[12px] font-normal" :class="channelClass(row)">{{ channelLabel(row) }}</span></td>
              <td class="whitespace-nowrap px-3 py-2.5 tabular-nums text-[12.5px]">{{ day(row.lastVisitAt) }}</td>
              <td class="whitespace-nowrap px-3 py-2.5">{{ row.lastType ?? '—' }}</td>
              <td class="whitespace-nowrap px-3 py-2.5 tabular-nums text-[12.5px]" :class="row.nextVisitAt ? '' : 'text-ink-muted'">{{ day(row.nextVisitAt) }}</td>
              <td class="whitespace-nowrap px-3 py-2.5">{{ row.practitioner ?? '—' }}</td>
              <td class="whitespace-nowrap px-3 py-2.5">{{ marketingLabel(row) }}</td>
              <td class="whitespace-nowrap px-3 py-2.5 text-ink-muted" data-test="audience-row-reason">{{ say(REASONS[row.reason]) }}</td>
            </tr>
            <tr v-if="data && !data.rows.length && !loading">
              <td colspan="8" class="px-5 py-8 text-center text-[13px] text-ink-muted">{{ q.trim() ? t('Nobody here matches the search.', 'Nadie de aquí coincide con la búsqueda.') : t('Nobody in this tab.', 'Nadie en esta pestaña.') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="data && data.hidden > 0" class="px-5 py-3 text-[12px] text-ink-muted" data-test="audience-table-hidden">
          {{ t(`${data.hidden} more are counted but not shown: your role does not let you see their records.`, `${data.hidden} más cuentan pero no se muestran: tu rol no te deja ver sus fichas.`) }}
        </p>
      </div>

      <UiPaginationFooter :page="page" :visible-pages="visiblePages" :has-prev="page > 1" :has-next="page < pages" :summary="summary" @go-to-page="goToPage" />
    </div>
  </div>
</template>
