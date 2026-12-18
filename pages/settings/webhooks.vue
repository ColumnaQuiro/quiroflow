<script setup lang="ts">
import type { Tables } from '~/types/database.types'

// Settings › Desarrolladores › Webhooks, under Developers beside API & Tokens
// and gated the same way (developers_access): a webhook's secret and the
// stream of patient events it receives are the same kind of grant as a token.
// Delivery goes through the HTTP outbox (20261217210650), which records what
// each endpoint answered on webhook_deliveries.
//
// «Lujo y simplicidad» (canvas «Ajustes 10», 18 Dec 2026): one endpoint per
// row -- its address, its events in words, the last delivery and a switch --
// and a side panel for the rest: address and events (saved as they change),
// the signing secret, what was sent, and «Eliminar endpoint» at the bottom.
// A new endpoint is made in the same panel with «Añadir endpoint», since it
// cannot exist without an https address and one event.

type Webhook = Tables<'webhooks'>
// status, response_status, attempts, last_error and delivered_at came with
// the HTTP outbox; the generated types predate them. Null on every delivery
// pg_net sent, which never reported back.
// Spelled out rather than Tables<'webhook_deliveries'> & {...}: the Json
// payload in a ref'd intersection is too deep for vue-tsc in the template.
type Delivery = {
  id: string
  created_at: string
  event_type: string
  payload: unknown
  status?: 'pending' | 'done' | 'failed' | null
  response_status?: number | null
  last_error?: string | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const EVENT_GROUPS = computed(() => [
  {
    label: t('Patients', 'Pacientes'),
    events: [
      { value: 'patient.created', label: t('created', 'creado') },
      { value: 'patient.updated', label: t('changed', 'cambiado') },
      { value: 'patient.deleted', label: t('deleted', 'eliminado') },
    ],
  },
  {
    label: t('Appointments', 'Citas'),
    events: [
      { value: 'appointment.created', label: t('created', 'creada') },
      { value: 'appointment.updated', label: t('changed', 'cambiada') },
      { value: 'appointment.deleted', label: t('deleted', 'eliminada') },
      { value: 'appointment.checked_in', label: t('arrived', 'llegó') },
    ],
  },
  {
    label: t('Receipts', 'Recibos'),
    events: [{ value: 'invoice.paid', label: t('paid', 'pagado') }],
  },
])

/** «Citas: creada, cambiada, eliminada · Recibos: pagado». */
function eventWords(events: string[]) {
  const parts: string[] = []
  for (const g of EVENT_GROUPS.value) {
    const chosen = g.events.filter((e) => events.includes(e.value)).map((e) => e.label)
    if (chosen.length) parts.push(`${g.label}: ${chosen.join(', ')}`)
  }
  const known = new Set(EVENT_GROUPS.value.flatMap((g) => g.events.map((e) => e.value)))
  parts.push(...events.filter((e) => !known.has(e)))
  return parts.join(' · ')
}

const webhooks = ref<Webhook[]>([])
const lastDelivery = ref<Record<string, Delivery | null>>({})
const loading = ref(true)

async function load() {
  const { data } = await supabase.from('webhooks').select('*').order('created_at', { ascending: false })
  webhooks.value = data ?? []
  loading.value = false
  loadLastDeliveries()
}
onMounted(load)

// The newest delivery of each endpoint, one small read each: a clinic has
// a handful of endpoints, and the index is (webhook_id, created_at desc).
async function loadLastDeliveries() {
  const results = await Promise.all(
    webhooks.value.map((w) => supabase.from('webhook_deliveries').select('*').eq('webhook_id', w.id).order('created_at', { ascending: false }).limit(1)),
  )
  lastDelivery.value = Object.fromEntries(webhooks.value.map((w, i) => [w.id, ((results[i]?.data ?? [])[0] as Delivery | undefined) ?? null]))
}

// «hace 2 h», «hace 3 días».
function ago(iso: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return t('just now', 'ahora mismo')
  if (minutes < 60) return t(`${minutes} min ago`, `hace ${minutes} min`)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(`${hours} h ago`, `hace ${hours} h`)
  const days = Math.floor(hours / 24)
  return days === 1 ? t('1 day ago', 'hace 1 día') : t(`${days} days ago`, `hace ${days} días`)
}

/** What the far end answered: its status code, «pendiente», «falló», or nothing for an old pg_net send. */
function outcome(d: Delivery): { text: string; failed: boolean } | null {
  if (d.response_status) return { text: String(d.response_status), failed: d.response_status >= 400 || d.status === 'failed' }
  if (d.status === 'pending') return { text: t('pending', 'pendiente'), failed: false }
  if (d.status === 'failed') return { text: t('failed', 'falló'), failed: true }
  return null
}

function lastWords(w: Webhook) {
  const d = lastDelivery.value[w.id]
  if (d === undefined) return ''
  if (!d) return t('Nothing sent yet', 'Nada enviado aún')
  const o = outcome(d)
  return t(`Last sent ${ago(d.created_at)}`, `Último envío ${ago(d.created_at)}`) + (o ? ` · ${o.text}` : '')
}

// --- the panel ------------------------------------------------------------------
const panel = ref<'new' | string | null>(null)
const open = computed(() => (panel.value && panel.value !== 'new' ? (webhooks.value.find((w) => w.id === panel.value) ?? null) : null))
const url = ref('')
const selectedEvents = ref<string[]>([])
const saving = ref(false)
const error = ref('')
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

function openNew() {
  panel.value = 'new'
  url.value = ''
  selectedEvents.value = []
  error.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="webhook-url"]')?.focus())
}
function openEdit(w: Webhook) {
  panel.value = w.id
  url.value = w.url
  selectedEvents.value = [...w.events]
  error.value = ''
  revealed.value = false
  copied.value = false
  openPayload.value = null
  loadDeliveries(w)
}
function closePanel() {
  panel.value = null
  deliveries.value = null
}

function validUrl(value: string) {
  return /^https:\/\/\S+$/i.test(value)
}
const URL_ERROR = computed(() => t('Enter the full https:// address of the endpoint.', 'Introduce la dirección https:// completa del endpoint.'))
const EVENTS_ERROR = computed(() => t('Choose at least one event.', 'Elige al menos un evento.'))

async function create() {
  error.value = ''
  const target = url.value.trim()
  if (!validUrl(target)) {
    error.value = URL_ERROR.value
    return
  }
  if (selectedEvents.value.length === 0) {
    error.value = EVENTS_ERROR.value
    return
  }
  saving.value = true
  const { error: saveError } = await supabase.from('webhooks').insert({ account_id: store.accountId!, url: target, events: selectedEvents.value, created_by: store.teamMember?.id ?? null })
  saving.value = false
  if (saveError) {
    error.value = saveError.message
    return
  }
  closePanel()
  await load()
}

/** Saves one endpoint's columns as they change; false when refused. */
async function write(w: Webhook, update: Partial<Pick<Webhook, 'url' | 'events' | 'enabled'>>): Promise<boolean> {
  saveState.value = 'saving'
  const { data, error: updateError } = await supabase.from('webhooks').update(update).eq('id', w.id).select('id')
  if (updateError || !data?.length) {
    saveState.value = 'error'
    showToast(updateError?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  Object.assign(w, update)
  saveState.value = 'saved'
  return true
}

async function saveUrl() {
  const w = open.value
  if (!w) return
  error.value = ''
  const target = url.value.trim()
  if (target === w.url) return
  if (!validUrl(target)) {
    error.value = URL_ERROR.value
    return
  }
  if (!(await write(w, { url: target }))) url.value = w.url
}

async function saveEvents() {
  const w = open.value
  if (!w) return
  error.value = ''
  if (selectedEvents.value.length === 0) {
    // An endpoint with no events would never be sent anything: keep the last one.
    error.value = EVENTS_ERROR.value
    selectedEvents.value = [...w.events]
    return
  }
  if (!(await write(w, { events: [...selectedEvents.value] }))) selectedEvents.value = [...w.events]
}

function toggleEnabled(w: Webhook, on: boolean) {
  write(w, { enabled: on })
}

// Asked in an in-app dialog rather than confirm().
const deleting = ref<Webhook | null>(null)
async function confirmDelete() {
  const w = deleting.value
  if (!w) return
  const { error: deleteError } = await supabase.from('webhooks').delete().eq('id', w.id)
  if (deleteError) {
    showToast(deleteError.message, 'error')
    return
  }
  deleting.value = null
  closePanel()
  await load()
}

const revealed = ref(false)
const copied = ref(false)
async function copySecret(w: Webhook) {
  await navigator.clipboard.writeText(w.secret)
  copied.value = true
}

const deliveries = ref<Delivery[] | null>(null)
const openPayload = ref<string | null>(null)
async function loadDeliveries(w: Webhook) {
  deliveries.value = null
  const { data } = await supabase.from('webhook_deliveries').select('*').eq('webhook_id', w.id).order('created_at', { ascending: false }).limit(20)
  if (panel.value === w.id) deliveries.value = (data ?? []) as Delivery[]
}

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
// «Hoy, 10:12», «Ayer, 19:05», «14 dic, 09:02».
function when(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const day = Math.floor((startOfToday.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  if (day <= 0) return t(`Today, ${time}`, `Hoy, ${time}`)
  if (day === 1) return t(`Yesterday, ${time}`, `Ayer, ${time}`)
  return `${d.toLocaleDateString(locale.value, { day: 'numeric', month: 'short' })}, ${time}`
}

function rowMenu(w: Webhook) {
  return [
    { label: t('Open', 'Abrir'), action: () => openEdit(w), cy: 'webhook-menu-open' },
    { label: t('Delete endpoint', 'Eliminar endpoint'), action: () => { deleting.value = w }, danger: true, cy: 'webhook-menu-delete' },
  ]
}

const hint = 'text-[14px] text-ink-500'
const label = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Webhooks', 'Webhooks')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="webhooks-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Webhooks', 'Webhooks') }}</h2>
              <UiInfoTip :text="t('QuiroFlow sends a POST to your address the moment something happens, so another system can react without asking every few minutes.', 'QuiroFlow envía un POST a tu dirección en cuanto pasa algo, para que otro sistema reaccione sin preguntar cada pocos minutos.')" />
            </div>
            <UiBtn variant="primary" data-cy="webhook-new" :disabled="panel === 'new'" @click="openNew">{{ t('Add endpoint', 'Añadir endpoint') }}</UiBtn>
          </header>

          <section :aria-label="t('Endpoints', 'Endpoints')" class="border-b border-line-row">
            <div v-if="loading" class="flex flex-col gap-2 border-t border-line-row py-4">
              <UiSkeleton class="h-4 w-72 rounded-ctlSm" />
              <UiSkeleton class="h-3 w-48 rounded-ctlSm" />
            </div>
            <p v-else-if="webhooks.length === 0" class="border-t border-line-row py-5" :class="hint" data-cy="webhooks-empty">{{ t('No endpoints yet.', 'Aún no hay endpoints.') }}</p>
            <template v-else>
              <div v-for="w in webhooks" :key="w.id" class="flex min-h-[64px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-row py-2.5" :data-enabled="w.enabled ? 'true' : 'false'" data-cy="webhook-row">
                <button type="button" class="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left" data-cy="webhook-open" @click="openEdit(w)">
                  <span class="max-w-full break-all text-[14.5px] hover:underline" :class="w.enabled ? 'text-ink-900' : 'text-ink-500'">{{ w.url }}</span>
                  <span class="text-[13px] text-ink-500" data-cy="webhook-events">{{ eventWords(w.events) }}</span>
                </button>
                <span class="text-[13.5px] text-ink-500" data-cy="webhook-last">{{ lastWords(w) }}</span>
                <UiSwitch tone="ink" :model-value="w.enabled" :aria-label="t(`Sending to ${w.url}`, `Enviar a ${w.url}`)" data-cy="webhook-enabled" @update:model-value="(on: boolean) => toggleEnabled(w, on)" />
                <UiMenu :label="t('More', 'Más')" :items="rowMenu(w)" cy="webhook-menu" />
              </div>
            </template>
          </section>
        </div>
      </div>
    </div>

    <!-- Adding an endpoint -->
    <SettingsSidePanel v-if="panel === 'new'" :title="t('Add an endpoint', 'Añadir un endpoint')" cy="webhook-panel" @close="closePanel">
      <form class="flex flex-col gap-7" data-cy="webhook-form" @submit.prevent="create">
        <label class="flex flex-col">
          <span :class="label">{{ t('Address', 'Dirección') }}</span>
          <input v-model="url" type="url" data-cy="webhook-url" placeholder="https://example.com/webhooks/quiroflow" :class="inputClass" />
        </label>
        <fieldset>
          <legend :class="label">{{ t('Send when', 'Enviar cuando') }}</legend>
          <div class="border-b border-line-row">
            <div v-for="g in EVENT_GROUPS" :key="g.label" class="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-row py-3">
              <span class="w-[110px] shrink-0 text-[14.5px] text-ink-900">{{ g.label }}</span>
              <label v-for="e in g.events" :key="e.value" class="inline-flex cursor-pointer items-center gap-2 text-[14px] text-ink-700">
                <input v-model="selectedEvents" type="checkbox" :value="e.value" :data-event="e.value" class="h-4 w-4 rounded accent-ink-900" />
                {{ e.label }}
              </label>
            </div>
          </div>
        </fieldset>
        <p v-if="error" class="text-[13px] text-danger-text" data-cy="webhook-error">{{ error }}</p>
        <div>
          <UiBtn variant="primary" type="submit" data-cy="webhook-save" :disabled="saving">{{ saving ? t('Saving…', 'Guardando…') : t('Add endpoint', 'Añadir endpoint') }}</UiBtn>
        </div>
      </form>
    </SettingsSidePanel>

    <!-- One endpoint: saved as it changes -->
    <SettingsSidePanel v-else-if="open" :title="t('Endpoint', 'Endpoint')" cy="webhook-panel" @close="closePanel">
      <label class="flex flex-col">
        <span :class="label">{{ t('Address', 'Dirección') }}</span>
        <input v-model="url" type="url" data-cy="webhook-url" :class="inputClass" @change="saveUrl" />
      </label>

      <fieldset>
        <legend :class="label">{{ t('Send when', 'Enviar cuando') }}</legend>
        <div class="border-b border-line-row">
          <div v-for="g in EVENT_GROUPS" :key="g.label" class="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-row py-3">
            <span class="w-[110px] shrink-0 text-[14.5px] text-ink-900">{{ g.label }}</span>
            <label v-for="e in g.events" :key="e.value" class="inline-flex cursor-pointer items-center gap-2 text-[14px] text-ink-700">
              <input v-model="selectedEvents" type="checkbox" :value="e.value" :data-event="e.value" class="h-4 w-4 rounded accent-ink-900" @change="saveEvents" />
              {{ e.label }}
            </label>
          </div>
        </div>
      </fieldset>
      <p v-if="error" class="-mt-4 text-[13px] text-danger-text" data-cy="webhook-error">{{ error }}</p>

      <div>
        <span :class="label">
          {{ t('Signing secret', 'Secreto de firma') }}
          <UiInfoTip :text="t('Each POST carries X-QuiroFlow-Event and X-QuiroFlow-Signature: an HMAC-SHA256 of the body with this secret, in hex. Check it to know the request comes from QuiroFlow.', 'Cada POST lleva X-QuiroFlow-Event y X-QuiroFlow-Signature: un HMAC-SHA256 del cuerpo con este secreto, en hexadecimal. Compruébalo para saber que viene de QuiroFlow.')" />
        </span>
        <div class="flex items-center gap-1 border-y border-line-row py-2">
          <code class="min-w-0 flex-1 break-all font-mono text-[13px] text-ink-700" data-cy="webhook-secret">{{ revealed ? open.secret : '•'.repeat(32) }}</code>
          <button type="button" :class="iconBtn" :aria-label="revealed ? t('Hide', 'Ocultar') : t('Show', 'Mostrar')" :title="revealed ? t('Hide', 'Ocultar') : t('Show', 'Mostrar')" data-cy="webhook-secret-reveal" @click="revealed = !revealed">
            <svg v-if="revealed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-3.2 4M6.2 6.2C3.9 7.9 2.5 12 2.5 12S6 19 12 19a9.6 9.6 0 0 0 4.2-.9" /></svg>
            <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" /><circle cx="12" cy="12" r="3" /></svg>
          </button>
          <button type="button" :class="iconBtn" :aria-label="copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')" :title="copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')" data-cy="webhook-secret-copy" @click="copySecret(open)">
            <svg v-if="copied" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
            <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></svg>
          </button>
        </div>
      </div>

      <div data-cy="webhook-log">
        <span :class="label">{{ t('What was sent', 'Lo enviado') }}</span>
        <div class="border-b border-line-row">
          <p v-if="!deliveries" class="border-t border-line-row py-3"><UiSkeleton class="h-3 w-48 rounded-ctlSm" /></p>
          <p v-else-if="deliveries.length === 0" class="border-t border-line-row py-3" :class="hint">{{ t('Nothing sent yet.', 'Aún no se ha enviado nada.') }}</p>
          <template v-else>
            <div v-for="d in deliveries" :key="d.id" class="border-t border-line-row">
              <button type="button" class="grid min-h-[40px] w-full grid-cols-[100px_minmax(0,1fr)_auto] items-center gap-x-3 py-1.5 text-left text-[14px] hover:bg-surface-subtle" :aria-expanded="openPayload === d.id" @click="openPayload = openPayload === d.id ? null : d.id">
                <span class="whitespace-nowrap text-ink-500">{{ when(d.created_at) }}</span>
                <span class="min-w-0 truncate font-mono text-[13px] text-ink-900">{{ d.event_type }}</span>
                <span v-if="outcome(d)" class="inline-flex items-center gap-[7px] tabular-nums text-ink-900" data-cy="webhook-delivery-status">
                  <span class="h-[7px] w-[7px] rounded-full" :class="outcome(d)!.failed ? 'bg-danger-text' : 'bg-ink-900'" aria-hidden="true" />
                  {{ outcome(d)!.text }}
                </span>
                <span v-else />
              </button>
              <div v-if="openPayload === d.id" class="pb-3">
                <p v-if="d.last_error" class="pb-2 text-[13px] text-danger-text">{{ d.last_error }}</p>
                <pre class="max-h-[280px] overflow-auto rounded-ctl bg-surface-subtle p-3 text-[12px] text-ink-900">{{ JSON.stringify(d.payload, null, 2) }}</pre>
              </div>
            </div>
          </template>
        </div>
      </div>

      <div class="flex items-center border-t border-line-row pt-4">
        <span class="flex-1" />
        <UiBtn variant="ghost" class="!text-danger-text" data-cy="webhook-delete" @click="deleting = open">{{ t('Delete endpoint', 'Eliminar endpoint') }}</UiBtn>
      </div>
    </SettingsSidePanel>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t('Delete this endpoint?', '¿Eliminar este endpoint?')"
      :confirm-label="t('Delete endpoint', 'Eliminar endpoint')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="break-all text-[14px] leading-snug text-ink-700">{{ t(`Nothing more is sent to ${deleting.url}, and its log goes with it.`, `No se envía nada más a ${deleting.url}, y su registro se elimina con él.`) }}</p>
    </UiConfirmDialog>

    <SettingsSaveState :state="saveState" />
  </div>
</template>
