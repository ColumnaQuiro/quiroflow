<script setup lang="ts">
import { OUTCOMES, say } from '~/utils/automationCatalog'
import { stepTitle } from '~/utils/automationDescribe'
import { HISTORY_DAYS, historyByDay, isHistoryFailure, type HistoryItem, type HistoryResponse, type HistoryShow } from '~/utils/automationHistory'
import { runDetailText } from '~/utils/automationRunDetail'
import { serverMessage } from '~/utils/serverMessage'
import { NuxtLink } from '#components'

// History: what this automation did, newest first and by day -- people
// entering, waiting, taking a path, and every message it sent -- with the
// period's totals above it. What failed can be put right from its own line.

const b = useBuilder()
const t = useT()
const { preference } = useLang()

const days = ref('30')
const q = ref('')
const show = ref<HistoryShow>('all')
const data = ref<HistoryResponse | null>(null)
const loading = ref(true)
const error = ref('')

let token = 0
async function load() {
  if (!b.ruleId.value) return
  const mine = ++token
  loading.value = true
  error.value = ''
  try {
    const res = await useStaffFetch<HistoryResponse>(`/api/automations/${b.ruleId.value}/history`, { query: { days: days.value, q: q.value.trim() || undefined } })
    if (mine === token) data.value = res
  } catch (e) {
    if (mine === token) error.value = serverMessage(e) ?? t('Could not load the history.', 'No se ha podido cargar el historial.')
  } finally {
    if (mine === token) loading.value = false
  }
}
onMounted(load)
watch(days, load)
let timer: ReturnType<typeof setTimeout> | undefined
watch(q, () => {
  clearTimeout(timer)
  timer = setTimeout(load, 250)
})
onBeforeUnmount(() => clearTimeout(timer))

// ---- the totals

const stats = computed(() => {
  const s = data.value?.stats
  if (!s) return []
  // A flow that only sends has no runs: "0 entered" over its messages would be wrong.
  const runs = s.entered > 0 || s.finished > 0 || (!s.whatsappSent && !s.emailSent)
  return [
    { key: 'entered', n: s.entered, label: t('entered', 'entraron'), on: runs },
    { key: 'whatsapp', n: s.whatsappSent, label: t('WhatsApp sent', 'WhatsApp enviados'), on: s.whatsappSent > 0 },
    { key: 'read', n: s.whatsappRead, label: t('read', 'leídos'), on: s.whatsappSent > 0 },
    { key: 'email', n: s.emailSent, label: t('emails sent', 'emails enviados'), on: s.emailSent > 0 },
    { key: 'opened', n: s.emailOpened, label: t('opened', 'abiertos'), on: s.emailSent > 0 },
    { key: 'finished', n: s.finished, label: t('finished', 'terminaron'), on: runs },
    { key: 'failed', n: s.failed, label: t('with a failure', 'con fallo'), on: s.failed > 0 },
  ].filter((x) => x.on)
})

// ---- the lines

const SHOW = computed<{ value: HistoryShow; label: string; cy: string }[]>(() => [
  { value: 'all', label: t('Everything', 'Todo'), cy: 'history-show-all' },
  { value: 'messages', label: t('Messages', 'Mensajes'), cy: 'history-show-messages' },
  { value: 'steps', label: t('Steps', 'Pasos'), cy: 'history-show-steps' },
  { value: 'failed', label: t('Failures', 'Fallos'), cy: 'history-show-failed' },
])
const shown = computed(() =>
  (data.value?.items ?? []).filter((i) =>
    show.value === 'messages' ? i.kind !== 'event' : show.value === 'steps' ? i.kind === 'event' : show.value === 'failed' ? isHistoryFailure(i.outcome) : true,
  ),
)
const tag = computed(() => uiLocaleTag(preference.value))
const dayOf = (iso: string) => new Date(iso).toLocaleDateString(tag.value, { day: 'numeric', month: 'short' })
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(tag.value, { hour: '2-digit', minute: '2-digit' })
const groups = computed(() => historyByDay(shown.value, dayOf))

const outcomeLabel = (i: HistoryItem) => say(t, OUTCOMES[i.outcome] ?? [i.outcome, i.outcome])
/** What the line is about: the message, the step, or the run itself ("Terminó"). */
const stepOf = (i: HistoryItem) => {
  if (i.kind !== 'event') return `${i.kind === 'whatsapp' ? 'WhatsApp' : 'Email'} ${i.label ?? ''}`.trim()
  // The step by the name the flow gives it; its stored label once it is gone.
  const step = i.stepId ? b.stepsById.value.get(i.stepId) : undefined
  return step ? stepTitle(t, step, b.lookup.value) : (i.label ?? outcomeLabel(i))
}
/** What came of it. A run's own line has said its outcome already. */
function resultOf(i: HistoryItem) {
  const own = i.kind === 'event' && !i.label
  return [own ? null : outcomeLabel(i), i.detail ? runDetailText(t, i.detail, tag.value) : null].filter(Boolean).join(' · ')
}
const personLink = (i: HistoryItem) => (i.patientId ? `/patients/${i.patientId}` : i.leadId ? `/growth/leads?lead=${i.leadId}` : undefined)

// ---- putting a failure right

const retrying = ref<string | null>(null)
const retryError = ref('')
async function retry(i: HistoryItem) {
  retrying.value = i.runId
  retryError.value = ''
  try {
    await useStaffFetch(`/api/automations/runs/${i.runId}/retry`, { method: 'POST' })
  } catch (e) {
    retryError.value = serverMessage(e) ?? t('Could not retry it.', 'No se ha podido reintentar.')
  } finally {
    retrying.value = null
  }
  await load()
}
defineExpose({ reload: load })
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto bg-surface p-4 sm:px-8 sm:py-6" data-test="history">
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap items-center gap-2">
        <UiInput v-model="q" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" class="w-full min-w-0 sm:w-[260px]" :placeholder="t('Search person', 'Buscar persona')" :aria-label="t('Search person', 'Buscar persona')" data-test="history-search" />
        <UiFilterPanel :label="t('Filter', 'Filtrar')" :count="show === 'all' ? 0 : 1" :match-line="t(`${shown.length} lines`, `${shown.length} líneas`)" cy="history-filter" @clear="show = 'all'">
          <UiFilterRow :label="t('Show', 'Mostrar')"><UiFilterOptions v-model="show" :label="t('Show', 'Mostrar')" :options="SHOW" /></UiFilterRow>
        </UiFilterPanel>
        <UiSelect v-model="days" class="ml-auto w-auto min-w-0" :aria-label="t('Period', 'Periodo')" data-test="history-days">
          <option v-for="d in HISTORY_DAYS" :key="d" :value="String(d)">{{ t(`Last ${d} days`, `Últimos ${d} días`) }}</option>
        </UiSelect>
      </div>

      <p v-if="data && !data.canReadWhatsApp" class="text-[13px] text-ink-muted">{{ t('WhatsApp messages need Inbox access. An owner can turn it on for your role.', 'Los mensajes de WhatsApp necesitan acceso a la Bandeja. Un propietario puede activarlo para tu rol.') }}</p>
      <p v-if="error" class="text-[13px] text-danger-text" role="alert">
        {{ error }} <UiBtn variant="link" tone="inherit" @click="load">{{ t('Retry', 'Reintentar') }}</UiBtn>
      </p>
      <div v-else-if="!data" class="flex animate-pulse flex-col gap-3" aria-hidden="true">
        <div v-for="i in 6" :key="i" class="h-9 rounded-ctl bg-surface-subtle" />
      </div>
      <template v-else>
        <dl class="flex flex-wrap gap-x-14 gap-y-4 border-b border-line-divider pb-5" data-test="history-stats">
          <div v-for="s in stats" :key="s.key" class="flex flex-col-reverse gap-0.5" :data-test="`history-stat-${s.key}`">
            <dt class="text-[13px] text-ink-muted">{{ s.label }}</dt>
            <dd class="text-[24px] font-semibold leading-tight tabular-nums" :class="s.key === 'failed' ? 'text-danger-text' : 'text-ink-900'">{{ s.n }}</dd>
          </div>
        </dl>
        <p v-if="retryError" class="text-[13px] text-danger-text" role="alert">{{ retryError }}</p>

        <p v-if="!shown.length" class="py-10 text-center text-[14px] text-ink-muted" data-test="history-empty">
          {{ q.trim() || show !== 'all' ? t('Nothing matches.', 'Nada coincide.') : t('Nothing in these days. What this automation does appears here as it happens.', 'Nada en estos días. Lo que haga esta automatización aparecerá aquí.') }}
        </p>
        <section v-for="g in groups" :key="g.day" :aria-busy="loading">
          <h3 class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ g.day }}</h3>
          <ol class="flex flex-col">
            <li
              v-for="i in g.items"
              :key="`${i.kind}-${i.id}`"
              class="grid grid-cols-[52px_minmax(0,1fr)] items-baseline gap-x-4 gap-y-0.5 border-b border-line-divider py-2.5 text-[14px] md:grid-cols-[52px_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_auto]"
              :data-test="`history-${i.kind}`"
            >
              <time :datetime="i.at" class="tabular-nums text-ink-muted">{{ timeOf(i.at) }}</time>
              <component :is="personLink(i) ? NuxtLink : 'span'" :to="personLink(i)" class="pii truncate text-ink-900" :class="personLink(i) ? 'hover:underline' : ''">{{ i.person ?? '—' }}</component>
              <span class="col-start-2 truncate text-ink-900 md:col-start-auto">{{ stepOf(i) }}</span>
              <span class="col-start-2 md:col-start-auto [overflow-wrap:anywhere]" :class="isHistoryFailure(i.outcome) ? 'text-danger-text' : 'text-ink-muted'">{{ resultOf(i) }}</span>
              <span class="col-start-2 flex items-center gap-3 md:col-start-auto">
                <template v-if="isHistoryFailure(i.outcome)">
                  <UiBtn v-if="i.patientId && i.kind !== 'event'" variant="link" tone="ink" :to="`/patients/${i.patientId}`" data-test="history-fix">{{ i.kind === 'email' ? t('Correct the email', 'Corregir email') : t('Correct the number', 'Corregir número') }}</UiBtn>
                  <UiBtn v-if="i.canRetry" size="sm" :loading="retrying === i.runId" data-test="history-retry" @click="retry(i)">{{ t('Retry', 'Reintentar') }}</UiBtn>
                </template>
              </span>
            </li>
          </ol>
        </section>
        <p v-if="data.truncated" class="text-[13px] text-ink-muted">{{ t('The latest are shown. Search a person or choose fewer days to see the rest.', 'Se ven los últimos. Busca una persona o elige menos días para ver el resto.') }}</p>
      </template>
    </div>
  </div>
</template>
