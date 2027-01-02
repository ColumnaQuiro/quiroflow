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
const summary = computed(() => {
  const d = data.value
  if (!d || !d.total) return t('Nobody here', 'Nadie aquí')
  const from = (d.page - 1) * d.pageSize + 1
  const to = Math.min(d.total, d.page * d.pageSize)
  return t(`${from}–${to} of ${d.total}`, `${from}–${to} de ${d.total}`)
})

function day(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
}
function channelLabel(row: AudiencePatientRow) {
  if (row.channel === 'whatsapp') return 'WhatsApp'
  if (row.channel === 'email') return 'Email'
  if (row.channel === 'none') return t('No contact', 'Sin contacto')
  return '—'
}
function openRecord(id: string) {
  window.open(`/patients/${id}`, '_blank', 'noopener')
}
// «6 pacientes cumplen «3 meses sin venir»»: the same number as the group's.
const heading = computed(() => {
  const n = data.value?.counts.receive
  if (n === undefined) return t('Patients', 'Pacientes')
  const named = props.title
  if (n === 1) return named ? t(`1 patient meets "${named}"`, `1 paciente cumple «${named}»`) : t('1 patient meets it', '1 paciente lo cumple')
  return named ? t(`${n} patients meet "${named}"`, `${n} pacientes cumplen «${named}»`) : t(`${n} patients meet it`, `${n} pacientes lo cumplen`)
})
</script>

<template>
  <UiModal :title="heading" size="xl" flush data-test="audience-table" class="sm:h-[720px]" @close="emit('close')">
    <div class="flex h-full flex-col">
      <p class="-mt-2 px-6 pb-4 text-[14px] leading-normal text-ink-muted">{{ t('Today. They enter when you switch it on and, after that, each check adds whoever starts to qualify.', 'Hoy. Entran cuando la actives y, después, en cada revisión, quien empiece a cumplirlo.') }}</p>
      <div class="flex flex-wrap items-center gap-3 px-6 pb-3">
        <UiInput v-model="q" data-autofocus type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" class="w-full min-w-0 sm:w-[280px]" data-test="audience-table-search" :aria-label="t('Search patient', 'Buscar paciente')" :placeholder="t('Search patient', 'Buscar paciente')" />
        <UiPlainSelect v-model="tab" :label="t('Show', 'Mostrar')" :options="TABS.map((x) => ({ value: x.key, label: data ? `${say(x.label)} (${data.counts[x.key]})` : say(x.label) }))" data-test="audience-tab" />
      </div>

      <div class="min-h-0 flex-1 overflow-auto px-6" :aria-busy="loading">
        <p v-if="failed" class="py-6 text-[13px] text-danger-text" data-test="audience-table-error">
          {{ t('The list could not be loaded. Try again in a moment.', 'No se ha podido cargar la lista. Vuelve a intentarlo en un momento.') }}
          <UiBtn variant="link" tone="inherit" class="ml-1" @click="load">{{ t('Retry', 'Reintentar') }}</UiBtn>
        </p>
        <table v-else class="w-full border-collapse text-[14px]">
          <thead>
            <tr class="border-b border-line-divider text-left text-[13px] text-ink-muted">
              <th scope="col" class="py-2 pr-3 font-normal">{{ t('Patient', 'Paciente') }}</th>
              <th scope="col" class="whitespace-nowrap px-3 py-2 font-normal">{{ t('Last visit', 'Última visita') }}</th>
              <th scope="col" class="hidden px-3 py-2 font-normal sm:table-cell">{{ t('Visits', 'Visitas') }}</th>
              <th scope="col" class="hidden px-3 py-2 font-normal sm:table-cell">{{ t('Practitioner', 'Profesional') }}</th>
              <th v-if="tab === 'left_out'" scope="col" class="px-3 py-2 font-normal">{{ t('Why', 'Por qué') }}</th>
              <th scope="col" class="w-10 py-2"><span class="sr-only">{{ t('More', 'Más') }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data?.rows ?? []" :key="row.id" class="border-b border-line-divider" data-test="audience-row">
              <td class="py-2.5 pr-3"><NuxtLink :to="`/patients/${row.id}`" target="_blank" class="pii text-ink-900 hover:underline">{{ row.name }}</NuxtLink></td>
              <td class="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-muted">{{ day(row.lastVisitAt) }}</td>
              <td class="hidden px-3 py-2.5 tabular-nums text-ink-muted sm:table-cell">{{ row.visits }}</td>
              <td class="hidden whitespace-nowrap px-3 py-2.5 text-ink-muted sm:table-cell">{{ row.practitioner ?? '—' }}</td>
              <td v-if="tab === 'left_out'" class="px-3 py-2.5 text-ink-muted" data-test="audience-row-reason">{{ say(REASONS[row.reason]) }}</td>
              <td class="py-1 text-right">
                <UiMenu :name="row.name">
                  <UiMenuItem @select="openRecord(row.id)">{{ t('Open their record', 'Abrir su ficha') }}</UiMenuItem>
                  <div class="flex flex-col gap-0.5 border-t border-line-divider px-3 py-2.5 text-left text-[13px] leading-snug text-ink-muted">
                    <span>{{ t('Reaches them by:', 'Le llegará por:') }} {{ channelLabel(row) }}</span>
                    <span>{{ t('Next appointment:', 'Próxima cita:') }} {{ day(row.nextVisitAt) }}</span>
                    <span>{{ say(REASONS[row.reason]) }}</span>
                  </div>
                </UiMenu>
              </td>
            </tr>
            <tr v-if="data && !data.rows.length && !loading">
              <td colspan="6" class="py-8 text-center text-[13px] text-ink-muted">{{ q.trim() ? t('Nobody here matches the search.', 'Nadie de aquí coincide con la búsqueda.') : t('Nobody here.', 'Nadie aquí.') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="data && data.hidden > 0" class="py-3 text-[13px] text-ink-muted" data-test="audience-table-hidden">
          {{ t(`${data.hidden} more are counted but not shown: your role does not let you see their records.`, `${data.hidden} más cuentan pero no se muestran: tu rol no te deja ver sus fichas.`) }}
        </p>
      </div>
    </div>
    <template #footer>
      <span class="mr-auto inline-flex items-center gap-1">
        <UiBtn v-if="canExport" variant="link" tone="ink" size="lg" :disabled="exportsBlocked" data-test="audience-table-export" @click="emit('export')">{{ t('Export CSV', 'Exportar CSV') }}</UiBtn>
        <ExportTrialTip v-if="canExport" />
      </span>
      <UiPaginationFooter v-if="pages > 1" :page="page" :has-prev="page > 1" :has-next="page < pages" :summary="summary" @go-to-page="goToPage" />
    </template>
  </UiModal>
</template>
