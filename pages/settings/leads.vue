<script setup lang="ts">
import { centsToInput, parseEurosToCents } from '~/utils/appointmentTypes'
import type { TablesUpdate } from '~/types/database.types'

// Settings › Captación › Leads: how the Growth › Leads board moves and what a
// lead is worth, in rows that save as they change (canvas «Ajustes 9 ·
// Captación», 17 Dec 2026).
//
//   De dónde llegan   one row per Meta connection that brings leads in or
//                     reports on them, with its status and an icon that opens
//                     it in Settings › Integraciones. They are connected
//                     THERE (side panels); this page only says how they are.
//   El embudo         the six steps, numbered, each automatic or by hand.
//                     Booked and Showed follow the calendar on their own (the
//                     leads_follow_appointments trigger); Converted does too
//                     once the clinic says what makes a patient -- a number of
//                     attended visits, of one appointment type or any.
//   Valor por defecto what a lead with no figure of its own counts as on the
//                     board and the dashboard, which is every lead a Meta form
//                     sends.
//   Aviso al equipo   who is told when a lead arrives. Set in Comunicación ›
//                     Mensajes, beside the same alert for an online booking.
//
// The old card anchors (#h-fb-leads, #h-meta-ads, #h-meta-capi) go to the
// panel in Integraciones they became.

type ConnectionKey = 'leadAds' | 'metaAds' | 'metaConversions'
interface Connection {
  key: ConnectionKey
  label: string
  info: string
  /** Null while its read is out. */
  state: 'connected' | 'attention' | 'off' | null
  summary: string
}

const supabase = useSupabaseClient()
const typeDir = useAppointmentTypeDirectory()
const store = useAccountStore()
const route = useRoute()
const t = useT()
const { showToast } = useToast()

const OLD_ANCHORS: Record<string, ConnectionKey> = { 'h-fb-leads': 'leadAds', 'h-meta-ads': 'metaAds', 'h-meta-capi': 'metaConversions' }
onMounted(() => {
  const moved = OLD_ANCHORS[route.hash.replace(/^#/, '')]
  if (moved) navigateTo({ path: '/settings/integrations', query: { open: moved } }, { replace: true })
})

// --- the account's lead settings, saved as they change ---------------------------
const defaultValue = ref('')
const autoConvert = ref(false)
const convertAfter = ref(1)
const convertTypeId = ref('')
const alertEmail = ref('')
const alertWhatsapp = ref('')
const appointmentTypes = ref<{ id: string; name: string; archived_at: string | null }[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const [{ data }, { data: types }] = await Promise.all([
    supabase
      .from('accounts')
      .select('lead_default_value_cents, lead_convert_after_visits, lead_convert_appointment_type_id, new_lead_notify_email, new_lead_notify_whatsapp')
      .eq('id', store.accountId!)
      .maybeSingle(),
    typeDir.read(),
  ])
  defaultValue.value = centsToInput(data?.lead_default_value_cents)
  autoConvert.value = data?.lead_convert_after_visits != null
  convertAfter.value = data?.lead_convert_after_visits ?? 1
  convertTypeId.value = data?.lead_convert_appointment_type_id ?? ''
  alertEmail.value = data?.new_lead_notify_email?.trim() ?? ''
  alertWhatsapp.value = data?.new_lead_notify_whatsapp?.trim() ?? ''
  appointmentTypes.value = (types ?? []) as typeof appointmentTypes.value
  loading.value = false
}
onMounted(() => {
  load()
  loadConnections()
})

// Archived types stay listed only when one is the current choice, so the
// select never shows a blank for a saved setting.
const typeOptions = computed(() => appointmentTypes.value.filter((ty) => !ty.archived_at || ty.id === convertTypeId.value))

/** Writes these columns; false when refused. Read back: an update a policy refuses is not an error, it changes nothing. */
async function write(update: TablesUpdate<'accounts'>): Promise<boolean> {
  saveState.value = 'saving'
  const { data, error } = await supabase.from('accounts').update(update).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saveState.value = 'saved'
  return true
}

async function saveDefaultValue() {
  // Read as Spain writes it: "1.500" is fifteen hundred, not 1,50 €, and
  // "1.500,00" is the same amount rather than an error.
  const cents = parseEurosToCents(defaultValue.value)
  if (cents !== null && (!Number.isFinite(cents) || cents < 0)) {
    saveState.value = 'error'
    showToast(t('The default value has to be an amount in euros, or empty.', 'El valor por defecto tiene que ser un importe en euros, o quedar vacío.'), 'error')
    return
  }
  if (await write({ lead_default_value_cents: cents })) defaultValue.value = centsToInput(cents)
}

/** The three Converted settings together: on with its visits and type, or off. */
async function saveConvert() {
  const visits = Math.round(Number(convertAfter.value))
  if (autoConvert.value && (!Number.isFinite(visits) || visits < 1 || visits > 50)) {
    saveState.value = 'error'
    showToast(t('The number of visits has to be between 1 and 50.', 'El número de visitas tiene que estar entre 1 y 50.'), 'error')
    return
  }
  await write({
    lead_convert_after_visits: autoConvert.value ? visits : null,
    lead_convert_appointment_type_id: autoConvert.value && convertTypeId.value ? convertTypeId.value : null,
  })
}
function setAutoConvert(on: boolean) {
  autoConvert.value = on
  if (on && !(Number(convertAfter.value) >= 1)) convertAfter.value = 1
  saveConvert()
}

// --- the pipeline -------------------------------------------------------------------
// Lost is set by hand from any step and is not a step of its own here.
const STAGES = computed(() => [
  { key: 'new', name: t('New', 'Nuevo'), auto: true, info: t('When the enquiry arrives.', 'Cuando llega la solicitud.') },
  { key: 'contacted', name: t('Contacted', 'Contactado'), auto: false, info: t('Someone has spoken to them.', 'Alguien ha hablado con él.') },
  { key: 'qualified', name: t('Qualified', 'Cualificado'), auto: false, info: t('Worth a first visit.', 'Merece una primera visita.') },
  { key: 'booked', name: t('Booked', 'Reservado'), auto: true, info: t('An appointment is made, however it is booked. Matched by email or phone.', 'Se le reserva una cita, como sea. Se enlaza por email o teléfono.') },
  { key: 'showed', name: t('Showed', 'Asistió'), auto: true, info: t('Checked in, or the visit completed.', 'Check-in hecho, o la visita completada.') },
])

// --- who is told -----------------------------------------------------------------------
const alertWords = computed(() => {
  const parts = [alertEmail.value ? t(`by email to ${alertEmail.value}`, `por email a ${alertEmail.value}`) : null, alertWhatsapp.value ? t(`by WhatsApp to ${alertWhatsapp.value}`, `por WhatsApp a ${alertWhatsapp.value}`) : null].filter(Boolean)
  const who = parts.join(t(' and ', ' y '))
  return parts.length ? t(`When a lead arrives · ${who}`, `Cuando llega un lead · ${who}`) : t('Nobody is told yet', 'Todavía no se avisa a nadie')
})

// --- where they come from ------------------------------------------------------------
const connections = ref<Record<ConnectionKey, Pick<Connection, 'state' | 'summary'>>>({
  leadAds: { state: null, summary: '' },
  metaAds: { state: null, summary: '' },
  metaConversions: { state: null, summary: '' },
})
function setConnection(key: ConnectionKey, value: Pick<Connection, 'state' | 'summary'>) {
  connections.value = { ...connections.value, [key]: value }
}

// Each row is read on its own: one slow answer from Meta holds up only its row.
function loadConnections() {
  supabase
    .from('lead_ad_pages')
    .select('page_id, last_lead_at, last_synced_at, last_error, last_error_at')
    .eq('account_id', store.accountId!)
    .then(({ data, error }) => {
      if (error) return setConnection('leadAds', { state: null, summary: '' })
      const pages = data ?? []
      if (!pages.length) return setConnection('leadAds', { state: 'off', summary: t('Every form on your ads, as a lead', 'Cada formulario de tus anuncios, como lead') })
      // As Integraciones judges it: an error counts until a lead or a sync after it.
      const failing = pages.some((p) => p.last_error && p.last_error_at && ![p.last_lead_at, p.last_synced_at].some((at) => at && at > p.last_error_at!))
      setConnection('leadAds', { state: failing ? 'attention' : 'connected', summary: pages.length === 1 ? t('1 Page', '1 página') : t(`${pages.length} Pages`, `${pages.length} páginas`) })
    })
  useStaffFetch<{ adAccountId: string | null; hasToken: boolean; name: string | null; currency: string | null; error: string | null }>('/api/meta/ads')
    .then((s) => {
      if (!s.adAccountId || !s.hasToken) return setConnection('metaAds', { state: 'off', summary: t('For the cost per lead', 'Para el coste por lead') })
      const wrong = Boolean(s.error || (s.currency && s.currency !== 'EUR'))
      setConnection('metaAds', { state: wrong ? 'attention' : 'connected', summary: s.name ?? t('Ad account connected', 'Cuenta publicitaria conectada') })
    })
    .catch(() => setConnection('metaAds', { state: null, summary: '' }))
  useStaffFetch<{ datasetId: string | null; hasToken: boolean; lastError: string | null }>('/api/meta/conversions')
    .then((s) => {
      const summary = t('Tells Meta who became a patient', 'Avisa a Meta de quién se hizo paciente')
      if (!s.datasetId) return setConnection('metaConversions', { state: 'off', summary })
      setConnection('metaConversions', { state: !s.hasToken || s.lastError ? 'attention' : 'connected', summary })
    })
    .catch(() => setConnection('metaConversions', { state: null, summary: '' }))
}

const sources = computed<Connection[]>(() => [
  {
    key: 'leadAds',
    label: t('Meta lead forms', 'Formularios de Meta'),
    info: t('Every form on your Facebook and Instagram ads arrives here within seconds and starts your new-lead automations.', 'Cada formulario de tus anuncios de Facebook e Instagram llega aquí en segundos y pone en marcha tus automatizaciones de nuevos leads.'),
    ...connections.value.leadAds,
  },
  {
    key: 'metaAds',
    label: t('Meta Ads spend', 'Gasto en Meta Ads'),
    info: t('Growth reads what you spend on ads each month, so cost per lead and per new patient fill themselves in. Read-only: it creates no ads and spends no money.', 'Crecimiento lee lo que gastas en anuncios cada mes, para que el coste por lead y por paciente nuevo se rellenen solos. Solo lectura: no crea anuncios ni gasta dinero.'),
    ...connections.value.metaAds,
  },
  {
    key: 'metaConversions',
    label: t('Conversions API', 'API de conversiones'),
    info: t('Tells Meta which leads booked, came and became patients, so your ads look for more people like them. Sent every 15 minutes, with email and phone encrypted.', 'Le dice a Meta qué leads reservaron, vinieron y se hicieron pacientes, para que tus anuncios busquen más personas como ellas. Se envía cada 15 minutos, con el email y el teléfono cifrados.'),
    ...connections.value.metaConversions,
  },
])
const stateWords = computed(() => ({ connected: t('Connected', 'Conectado'), attention: t('Check', 'Revisar'), off: t('Not connected', 'Sin conectar') }))

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const hint = 'text-[14px] text-ink-500'
const group = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
const chip = 'inline-flex h-6 items-center gap-1.5 rounded-ctlSm bg-surface-subtle px-2 text-[13px] text-ink-700'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Leads', 'Leads')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="leads-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Leads', 'Leads') }}</h2>
            <UiInfoTip :text="t('How enquiries move along Growth › Leads, what each is worth and where they come from. Saved as you change it.', 'Cómo avanzan las solicitudes en Crecimiento › Leads, cuánto vale cada una y de dónde llegan. Se guarda solo.')" />
          </header>

          <!-- Where they come from: connected in Integraciones, said here -->
          <section aria-labelledby="h-lead-sources" data-cy="lead-sources">
            <h3 id="h-lead-sources" :class="group">
              {{ t('Where they come from', 'De dónde llegan') }}
              <UiInfoTip :text="t('The connections are made in Settings › Integrations. Here you only see whether they are there.', 'Las conexiones se hacen en Ajustes › Integraciones. Aquí solo ves si están.')" />
            </h3>
            <div class="border-b border-line-row">
              <div v-for="c in sources" :key="c.key" :class="row" :data-cy="`lead-source-${c.key}`" :data-state="c.state ?? undefined">
                <span :class="labelCol">{{ c.label }} <UiInfoTip :text="c.info" /></span>
                <div class="flex min-w-0 flex-1 items-center gap-2.5">
                  <UiSkeleton v-if="!c.state" class="h-[14px] w-[160px] rounded-ctlSm" />
                  <span v-else class="min-w-0 truncate" :class="hint">{{ c.summary }}</span>
                  <span class="flex-1" />
                  <span v-if="c.state" class="flex shrink-0 items-center gap-[7px] text-[14px]" :class="c.state === 'off' ? 'text-ink-500' : 'text-ink-900'" data-cy="lead-source-status">
                    <span class="h-[7px] w-[7px] rounded-full" :class="c.state === 'connected' ? 'bg-ink-900' : c.state === 'attention' ? 'bg-warning-accent' : 'bg-toggle-off'" aria-hidden="true" />
                    {{ stateWords[c.state] }}
                  </span>
                  <NuxtLink
                    :to="{ path: '/settings/integrations', query: { open: c.key } }"
                    :class="iconBtn"
                    :aria-label="c.state === 'off' ? t('Connect in Integrations', 'Conectar en Integraciones') : t('Open in Integrations', 'Abrir en Integraciones')"
                    :title="c.state === 'off' ? t('Connect in Integrations', 'Conectar en Integraciones') : t('Open in Integrations', 'Abrir en Integraciones')"
                    :data-cy="`lead-source-open-${c.key}`"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>
                  </NuxtLink>
                </div>
              </div>
            </div>
          </section>

          <template v-if="loading">
            <UiSkeleton v-for="i in 2" :key="i" class="h-40 w-full rounded-card" />
          </template>
          <template v-else>
            <!-- The pipeline: six numbered steps, the automatic ones filled in -->
            <section aria-labelledby="h-pipe">
              <h3 id="h-pipe" :class="group">
                {{ t('The pipeline', 'El embudo') }}
                <UiInfoTip :text="t('Leads only move forward, never out of Lost, and only for appointments on or after the day the lead came in. Lost is set by hand, from any step.', 'Los leads solo avanzan, nunca salen de Perdido, y solo cuentan las citas del día en que llegó o posteriores. Perdido se marca a mano, desde cualquier paso.')" />
              </h3>
              <ol class="border-b border-line-row" data-cy="lead-stages">
                <li v-for="(s, i) in STAGES" :key="s.key" :data-stage="s.key" :data-auto="s.auto ? 'true' : 'false'" class="relative flex min-h-[56px] items-center gap-4 border-t border-line-row py-2">
                  <span v-if="i > 0" class="absolute left-[11.25px] top-[-1px] h-[calc(50%+1px)] w-[1.5px] bg-line-control" aria-hidden="true" />
                  <span class="absolute bottom-0 left-[11.25px] h-1/2 w-[1.5px] bg-line-control" aria-hidden="true" />
                  <span
                    class="relative z-[1] inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[12px] font-semibold"
                    :class="s.auto ? 'border-ink-900 bg-ink-900 text-surface' : 'border-ink-faint3 bg-surface text-ink-700'"
                    aria-hidden="true"
                  >{{ i + 1 }}</span>
                  <span class="flex w-[180px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900">{{ s.name }} <UiInfoTip :text="s.info" /></span>
                  <span class="flex-1">
                    <span :class="chip">
                      <svg v-if="s.auto" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                      <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 4-6 8-6s8 2 8 6" /></svg>
                      {{ s.auto ? t('Automatic', 'Automático') : t('By hand', 'A mano') }}
                    </span>
                  </span>
                </li>
                <!-- Converted: by hand, or on its own after the visits the clinic says -->
                <li data-stage="converted" :data-auto="autoConvert ? 'true' : 'false'" class="relative flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2">
                  <span class="absolute left-[11.25px] top-[-1px] h-[calc(50%+1px)] w-[1.5px] bg-line-control" aria-hidden="true" />
                  <span
                    class="relative z-[1] inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[12px] font-semibold"
                    :class="autoConvert ? 'border-ink-900 bg-ink-900 text-surface' : 'border-ink-faint3 bg-surface text-ink-700'"
                    aria-hidden="true"
                  >{{ STAGES.length + 1 }}</span>
                  <span class="flex w-[180px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900">
                    {{ t('Converted', 'Convertido') }}
                    <UiInfoTip :text="t('Off: Converted is set by hand. On: a lead moves there by itself once they have attended the visits you say.', 'Off: Convertido se marca a mano. On: pasa solo cuando haya asistido a las visitas que digas.')" />
                  </span>
                  <div v-if="autoConvert" class="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-[14px] text-ink-500">
                    <span>{{ t('After', 'Tras') }}</span>
                    <input v-model.number="convertAfter" type="number" min="1" max="50" :aria-label="t('Attended visits', 'Visitas asistidas')" :class="[inputClass, 'w-16 text-right']" data-test="convert-after" @change="saveConvert" />
                    <span>{{ t('visits of', 'visitas de') }}</span>
                    <select v-model="convertTypeId" :aria-label="t('Appointment type', 'Tipo de cita')" :class="[inputClass, 'min-w-[220px]']" data-test="convert-type" @change="saveConvert">
                      <option value="">{{ t('any appointment type', 'cualquier tipo de cita') }}</option>
                      <option v-for="ty in typeOptions" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
                    </select>
                  </div>
                  <span v-else class="flex-1">
                    <span :class="chip">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 4-6 8-6s8 2 8 6" /></svg>
                      {{ t('By hand', 'A mano') }}
                    </span>
                  </span>
                  <UiSwitch tone="ink" :model-value="autoConvert" :aria-label="t('Convert automatically', 'Convertir automáticamente')" data-test="auto-convert-toggle" @update:model-value="setAutoConvert" />
                </li>
              </ol>
            </section>

            <section :aria-label="t('Value and alerts', 'Valor y avisos')" class="border-b border-line-row">
              <div :class="row">
                <span :class="labelCol">
                  <label for="lead-value">{{ t('Default value', 'Valor por defecto') }}</label>
                  <UiInfoTip :text="t('What a lead is worth when it has no value of its own (leads from Meta forms never do). Used on the board’s totals; a value set on a lead always wins.', 'Lo que vale un lead sin valor propio (los de los formularios de Meta nunca lo tienen). Se usa en los totales del tablero; el valor de un lead siempre prevalece.')" />
                </span>
                <span class="flex items-center gap-2.5" :class="hint">
                  <input id="lead-value" v-model="defaultValue" inputmode="decimal" :placeholder="t('None', 'Ninguno')" :class="[inputClass, 'w-[120px] text-right']" data-test="default-lead-value" @change="saveDefaultValue" />
                  {{ currencySymbol() }}
                </span>
              </div>
              <div :class="row" data-cy="lead-alerts-moved">
                <span :class="labelCol">
                  {{ t('Team alert', 'Aviso al equipo') }}
                  <UiInfoTip :text="t('Who is told is set in Communication › Messages, beside the alert for an online booking.', 'A quién se avisa está en Comunicación › Mensajes, junto al aviso de una reserva online.')" />
                </span>
                <div class="flex min-w-0 flex-1 items-center gap-2.5">
                  <span class="min-w-0 break-words" :class="hint" data-cy="lead-alert-who">{{ alertWords }}</span>
                  <span class="flex-1" />
                  <NuxtLink
                    to="/settings/messages?open=staff_lead"
                    :class="iconBtn"
                    :aria-label="t('Open in Communication › Messages', 'Abrir en Comunicación › Mensajes')"
                    :title="t('Open in Communication › Messages', 'Abrir en Comunicación › Mensajes')"
                    data-cy="leads-team-alerts-link"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>
                  </NuxtLink>
                </div>
              </div>
            </section>
          </template>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>
