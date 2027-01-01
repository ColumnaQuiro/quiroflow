<script setup lang="ts">
// Reports > Sent forms: every form sent to a patient, on which channel, and
// how far they have got with it. One component for the web page and the staff
// app's, a table from `sm` and a list on a phone. Hence no `~/` imports and no
// account store in here (the app has neither).
//
// Read from the sent_forms view (20270101190000), one row per form with its
// latest send, under the viewer's own patient and document scope.
import { computePresetRange, rangeBounds } from '../../composables/useDateRangePresets'
import { SENT_FORM_STATUSES, sentFormChannelLabel, sentFormEvents, sentFormIsLive, sentFormStatusLabel, sentFormStatusTab, sentFormTone, type SentFormEvent, type SentFormStatus } from '../../utils/sentForms'
import { toE164 } from '../../utils/phone'

interface Row {
  id: string
  patient_id: string
  patient_name: string
  title: string
  language: string | null
  public_token: string
  channel: string
  recipient: string | null
  sent_at: string
  status: SentFormStatus
}

const props = defineProps<{ clinicName: string; canSend: boolean }>()
/** The answers open in a page on the web and in a sheet in the app. */
const emit = defineEmits<{ answers: [docId: string] }>()

const PAGE = 50
const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()

const range = ref(computePresetRange({ days: 30 }))
const search = ref('')
const template = ref('')
const status = ref<SentFormStatus | ''>('')
const page = ref(0)
const rows = ref<Row[]>([])
const counts = ref<Partial<Record<SentFormStatus, number>>>({})
const loading = ref(true)
const loadError = ref(false)

const templates = ref<{ value: string; label: string }[]>([])
onMounted(async () => {
  const { data } = await supabase.from('doc_templates').select('id, title').is('translation_of', null).order('title')
  templates.value = (data ?? []).map((d) => ({ value: d.id, label: d.title }))
})
const templateOptions = computed(() => [{ value: '', label: t('All forms', 'Todos los formularios') }, ...templates.value])

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  loadError.value = false
  const { from, to } = rangeBounds(range.value)
  // or() is comma- and bracket-delimited, and % _ are wildcards: taken out of
  // what was typed rather than escaped. Both reads below get the same term.
  const term = search.value.trim().replace(/[,()%_*\\"]/g, ' ').trim()
  let q = supabase
    .from('sent_forms')
    .select('id, patient_id, patient_name, title, language, public_token, channel, recipient, sent_at, status')
    .gte('sent_at', from.toISOString())
    .lte('sent_at', to.toISOString())
  if (status.value) q = q.eq('status', status.value)
  if (template.value) q = q.eq('template_id', template.value)
  if (term) q = q.or(`patient_name.ilike.%${term}%,recipient.ilike.%${term}%`)
  const [list, totals] = await Promise.all([
    q.order('sent_at', { ascending: false }).order('id').range(page.value * PAGE, page.value * PAGE + PAGE - 1),
    supabase.rpc('sent_forms_counts', { p_from: from.toISOString(), p_to: to.toISOString(), p_template_id: template.value || undefined, p_search: term || undefined }),
  ])
  if (mine !== run) return
  loading.value = false
  if (list.error || totals.error) {
    loadError.value = true
    return
  }
  rows.value = list.data as Row[]
  counts.value = Object.fromEntries((totals.data ?? []).map((c) => [c.status, Number(c.total)]))
}
onMounted(load)
function reload() {
  if (page.value === 0) load()
  else page.value = 0
}
watch([range, template, status], reload)
watch(page, load)
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(reload, 300)
})
onBeforeUnmount(() => clearTimeout(searchTimer))

const everything = computed(() => Object.values(counts.value).reduce((sum, n) => sum + n, 0))
const tabs = computed(() => [
  { value: '' as const, label: t('All', 'Todos'), count: everything.value },
  ...SENT_FORM_STATUSES.map((s) => ({ value: s, label: sentFormStatusTab(s, t), count: counts.value[s] ?? 0 })),
])
const total = computed(() => (status.value ? (counts.value[status.value] ?? 0) : everything.value))
const shownFrom = computed(() => page.value * PAGE + 1)
const shownTo = computed(() => page.value * PAGE + rows.value.length)
const summary = computed(() => t(`Showing ${shownFrom.value}–${shownTo.value} of ${total.value}`, `Mostrando ${shownFrom.value}–${shownTo.value} de ${total.value}`))

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const day = (iso: string) => new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short' })
const when = (iso: string) => new Date(iso).toLocaleString(locale.value, { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })

/** The panel closes first: in the app the answers open in a sheet, which would sit behind it. */
function showAnswers(docId: string) {
  selected.value = null
  emit('answers', docId)
}

// One action per row: what there is left to do with it.
function actionLabel(r: Row) {
  if (r.status === 'completed') return t('View answers', 'Ver respuestas')
  return sentFormIsLive(r.status) && props.canSend ? t('Send again', 'Reenviar') : t('View history', 'Ver historial')
}
function act(r: Row) {
  if (r.status === 'completed') emit('answers', r.id)
  else if (sentFormIsLive(r.status) && props.canSend) startSend(r)
  else open(r)
}

// The detail: what happened to this form, and what can be done with it.
const selected = ref<Row | null>(null)
const events = ref<SentFormEvent[]>([])
const detailLoading = ref(false)
const detailError = ref(false)
async function open(r: Row) {
  copied.value = false
  events.value = []
  detailLoading.value = true
  await showDetail(r)
}
async function showDetail(r: Row) {
  selected.value = r
  detailError.value = false
  const [doc, sends] = await Promise.all([
    supabase.from('patient_docs').select('fields, first_opened_at, started_at, completed_at, completed_ip, cancelled_at, canceller:team_members!patient_docs_cancelled_by_fkey(full_name)').eq('id', r.id).maybeSingle(),
    supabase.from('patient_doc_sends').select('channel, sent_at, automatic, sender:team_members(full_name), rule:automation_rules(name)').eq('doc_id', r.id).order('sent_at'),
  ])
  if (selected.value?.id !== r.id) return
  detailLoading.value = false
  if (!doc.data || sends.error) {
    detailError.value = true
    return
  }
  const d = doc.data
  events.value = sentFormEvents(
    {
      ...d,
      completedByPatient: !!d.completed_ip,
      cancelledBy: d.canceller?.full_name ?? null,
      sends: (sends.data ?? []).map((s) => ({ channel: s.channel, sent_at: s.sent_at, automatic: s.automatic, sender: s.sender?.full_name ?? null, rule: s.rule?.name ?? null })),
    },
    t,
  )
}
// After something changed: the list, and the open detail from its new row.
async function refresh() {
  const id = selected.value?.id
  await load()
  if (!id) return
  const { data } = await supabase.from('sent_forms').select('id, patient_id, patient_name, title, language, public_token, channel, recipient, sent_at, status').eq('id', id).maybeSingle()
  if (data && selected.value?.id === id) await showDetail(data as Row)
}

// Send again, through the same dialog as the patient's record.
const sending = ref<{ row: Row; firstName: string | null; phone: string | null } | null>(null)
async function startSend(r: Row) {
  const [{ data: patient }, { data: phone }] = await Promise.all([
    supabase.from('patients').select('first_name').eq('id', r.patient_id).maybeSingle(),
    supabase.from('patient_contact_numbers').select('country_code, number').eq('patient_id', r.patient_id).order('created_at').limit(1).maybeSingle(),
  ])
  sending.value = { row: r, firstName: patient?.first_name ?? null, phone: phone ? toE164(phone.number, phone.country_code) : null }
}
function onSent() {
  sending.value = null
  refresh()
}

const recordSend = useDocSends()
const site = (useRuntimeConfig().public as { apiBase?: string }).apiBase
const copied = ref(false)
async function copyLink() {
  const r = selected.value
  if (!r) return
  try {
    await navigator.clipboard.writeText(`${site || window.location.origin}/doc/${r.public_token}`)
  } catch {
    showToast(t('The link could not be copied.', 'No se ha podido copiar el enlace.'), 'error')
    return
  }
  copied.value = true
  await recordSend(r.id, 'link')
  await refresh()
}

const cancelling = ref<Row | null>(null)
const cancelBusy = ref(false)
const user = useSupabaseUser()
async function cancelSend() {
  const r = cancelling.value
  if (!r || !user.value) return
  cancelBusy.value = true
  const { data: doc } = await supabase.from('patient_docs').select('account_id').eq('id', r.id).maybeSingle()
  const { data: me } = doc ? await supabase.from('team_members').select('id').eq('account_id', doc.account_id).eq('user_id', user.value.sub).maybeSingle() : { data: null }
  // Read back: row-level security refuses by changing nothing, and the
  // patient may have finished it while this was on screen.
  const { data: gone, error } = await supabase
    .from('patient_docs')
    .update({ cancelled_at: new Date().toISOString(), cancelled_by: me?.id ?? null })
    .eq('id', r.id)
    .is('completed_at', null)
    .is('cancelled_at', null)
    .select('id')
  cancelBusy.value = false
  cancelling.value = null
  if (error || !gone?.length) showToast(t('The form was not cancelled. It may have been completed meanwhile.', 'No se ha cancelado el envío. Puede que lo hayan completado mientras tanto.'), 'error')
  else showToast(t('Form cancelled', 'Envío cancelado'))
  await refresh()
}
</script>

<template>
  <div data-cy="sent-forms" :data-ready="loading ? undefined : 'true'">
    <div class="flex flex-wrap items-center gap-2">
      <UiInput v-model="search" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="t('Search by patient or recipient', 'Buscar por paciente o destinatario')" class="w-full sm:w-72" data-cy="sent-forms-search" />
      <UiTextSelect v-model="template" :options="templateOptions" :aria-label="t('Form', 'Formulario')" data-cy="sent-forms-template" />
      <UiDateRangeSelect v-model="range" />
    </div>

    <div role="group" :aria-label="t('Status', 'Estado')" class="mt-4 flex gap-6 overflow-x-auto border-b border-line [&::-webkit-scrollbar]:hidden">
      <button
        v-for="tab in tabs"
        :key="tab.value"
        type="button"
        :aria-pressed="status === tab.value"
        class="shrink-0 whitespace-nowrap border-b-2 py-2.5 text-[13.5px] outline-none focus-visible:shadow-focus touch:min-h-11"
        :class="status === tab.value ? 'border-brand text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
        :data-cy="`sent-forms-tab-${tab.value || 'all'}`"
        @click="status = tab.value"
      >
        {{ tab.label }} <span class="tabular-nums text-ink-muted">{{ tab.count }}</span>
      </button>
    </div>

    <p v-if="loadError" class="py-6 text-center text-[13.5px] text-danger-text" role="alert">
      {{ t("Couldn't load the forms.", 'No se han podido cargar los formularios.') }}
      <UiBtn variant="link" tone="inherit" class="ml-1" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>
    <template v-else>
      <div class="hidden overflow-x-auto sm:block">
        <table class="w-full min-w-[860px] text-left text-[13.5px]">
          <thead class="border-b border-line text-[13px] text-ink-muted">
            <tr>
              <th scope="col" class="py-2 pr-3 font-normal">{{ t('Patient', 'Paciente') }}</th>
              <th scope="col" class="px-3 py-2 font-normal">{{ t('Form', 'Formulario') }}</th>
              <th scope="col" class="px-3 py-2 font-normal">{{ t('Sent by', 'Enviado por') }}</th>
              <th scope="col" class="px-3 py-2 font-normal">{{ t('Status', 'Estado') }}</th>
              <th scope="col" class="px-3 py-2 font-normal">{{ t('Date', 'Fecha') }}</th>
              <th scope="col" class="py-2 pl-3 text-right font-normal">{{ t('Action', 'Acción') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <ReportsTableSkeletonRows v-if="loading" :cols="6" :rows="8" />
            <tr v-for="r in loading ? [] : rows" :key="r.id" class="hover:bg-surface-subtle" data-cy="sent-forms-row">
              <th scope="row" class="max-w-[200px] py-2.5 pr-3 font-normal">
                <button type="button" class="max-w-full truncate text-left text-ink-900 underline-offset-4 outline-none hover:underline focus-visible:shadow-focus" data-cy="sent-forms-open" @click="open(r)"><span class="pii">{{ r.patient_name || t('Patient', 'Paciente') }}</span></button>
              </th>
              <td class="max-w-[240px] truncate px-3 py-2.5 text-ink-800">{{ r.title }}</td>
              <td class="max-w-[280px] truncate px-3 py-2.5 text-ink-800">{{ sentFormChannelLabel(r.channel, t) }} <span class="pii text-ink-muted">{{ r.recipient }}</span></td>
              <td class="px-3 py-2.5"><UiPill :tone="sentFormTone(r.status)" class="whitespace-nowrap !text-[12.5px]" data-cy="sent-forms-status">{{ sentFormStatusLabel(r.status, t) }}</UiPill></td>
              <td class="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-muted">{{ when(r.sent_at) }}</td>
              <td class="whitespace-nowrap py-2.5 pl-3 text-right">
                <UiBtn variant="link" tone="ink" data-cy="sent-forms-action" @click="act(r)">{{ actionLabel(r) }}</UiBtn>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="loading" class="space-y-3 py-4 sm:hidden"><UiSkeleton v-for="n in 6" :key="n" class="h-10 w-full rounded-ctlSm" /></div>
      <ul v-else class="divide-y divide-line-divider sm:hidden">
        <li v-for="r in rows" :key="r.id">
          <button type="button" class="block w-full py-3 text-left active:bg-surface-subtle" data-cy="sent-forms-item" @click="open(r)">
            <span class="flex items-center justify-between gap-3">
              <span class="pii min-w-0 truncate text-[15px] text-ink-900">{{ r.patient_name || t('Patient', 'Paciente') }}</span>
              <UiPill :tone="sentFormTone(r.status)" class="shrink-0 !text-[12.5px]">{{ sentFormStatusLabel(r.status, t) }}</UiPill>
            </span>
            <span class="mt-1 flex justify-between gap-3 text-[13px] text-ink-muted">
              <span class="min-w-0 truncate">{{ r.title }} · {{ sentFormChannelLabel(r.channel, t) }}</span>
              <span class="shrink-0 tabular-nums">{{ day(r.sent_at) }}</span>
            </span>
          </button>
        </li>
      </ul>

      <p v-if="!loading && !rows.length" class="py-6 text-[13px] text-ink-muted" role="status" data-cy="sent-forms-empty">{{ t('No forms match.', 'Ningún formulario coincide.') }}</p>
      <p v-else-if="!loading && total <= PAGE" class="pt-3.5 text-[13px] tabular-nums text-ink-muted" role="status" data-cy="sent-forms-count">{{ summary }}</p>
      <UiPaginationFooter v-else-if="!loading" :page="page" :has-prev="page > 0" :has-next="shownTo < total" :summary="summary" @go-to-page="page = $event" />
    </template>

    <UiSheet v-if="selected" :title="selected.title" width="sm" cy="sent-form-detail" @close="selected = null">
      <p class="pii text-[13.5px] text-ink-muted">{{ selected.patient_name }}</p>
      <UiPill :tone="sentFormTone(selected.status)" class="mt-2.5 !text-[12.5px]" data-cy="sent-form-detail-status">{{ sentFormStatusLabel(selected.status, t) }}</UiPill>
      <h3 class="mt-7 text-[13px] text-ink-muted">{{ t('History', 'Historial') }}</h3>
      <div v-if="detailLoading" class="mt-3 space-y-3"><UiSkeleton v-for="n in 3" :key="n" class="h-9 w-full rounded-ctlSm" /></div>
      <p v-else-if="detailError" class="mt-3 text-[13.5px] text-danger-text" role="alert">{{ t("Couldn't load the history.", 'No se ha podido cargar el historial.') }}</p>
      <ul v-else class="mt-1 divide-y divide-line-divider" data-cy="sent-form-history">
        <li v-for="(e, i) in events" :key="i" class="flex justify-between gap-4 py-3 text-[13.5px] text-ink-900">
          <span class="min-w-0">{{ e.what }}<span v-if="e.who" class="mt-0.5 block text-[12.5px] text-ink-muted">{{ e.who }}</span></span>
          <span class="shrink-0 text-[13px] tabular-nums text-ink-muted">{{ when(e.at) }}</span>
        </li>
      </ul>
      <template v-if="selected.status !== 'cancelled'" #footer>
        <UiBtn v-if="selected.status === 'completed'" variant="primary" class="mr-auto" data-cy="sent-form-answers" @click="showAnswers(selected.id)">{{ t('View answers', 'Ver respuestas') }}</UiBtn>
        <template v-else>
          <UiBtn v-if="canSend" variant="primary" data-cy="sent-form-resend" @click="startSend(selected)">{{ t('Send again', 'Reenviar') }}</UiBtn>
          <UiBtn data-cy="sent-form-copy" @click="copyLink">{{ copied ? t('Copied', 'Copiado') : t('Copy link', 'Copiar enlace') }}</UiBtn>
          <UiBtn variant="link" tone="danger" class="ml-auto" data-cy="sent-form-cancel" @click="cancelling = selected">{{ t('Cancel form', 'Cancelar envío') }}</UiBtn>
        </template>
      </template>
    </UiSheet>

    <UiConfirmDialog
      v-if="cancelling"
      tone="brand"
      :title="t('Cancel this form?', '¿Cancelar este envío?')"
      :confirm-label="t('Cancel form', 'Cancelar envío')"
      :cancel-label="t('Back', 'Volver')"
      :busy="cancelBusy"
      @confirm="cancelSend"
      @cancel="cancelling = null"
    >
      <p class="text-[13.5px] leading-relaxed text-ink-700">{{ t(`The link will stop working and ${cancelling.patient_name} will no longer be able to fill in “${cancelling.title}”.`, `El enlace dejará de funcionar y ${cancelling.patient_name} ya no podrá rellenar «${cancelling.title}».`) }}</p>
    </UiConfirmDialog>

    <SendForm
      v-if="sending"
      :patient-id="sending.row.patient_id"
      :first-name="sending.firstName"
      :clinic-name="clinicName"
      :doc="sending.row"
      :phone-digits="sending.phone"
      @sent="onSent"
      @close="sending = null"
    />
  </div>
</template>
