<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import type { EditedTemplateResult } from '~/utils/whatsappTemplateDraft'
import { clampReminderDays, REMINDER_SEND_HOUR } from '~/utils/appointmentReminderDue'
import { DEFAULT_TEMPLATES, DEFAULT_TEMPLATE_GROUPS, defaultTemplateBody, type DefaultTemplate, type DefaultTemplateKey, type DefaultTemplateResult } from '~/utils/whatsappDefaultTemplates'
import { readWhatsappTemplateUses, type TemplateUse } from '~/utils/automationUses'
import { usPhoneDisplay } from '~/utils/smsText'
import { AUTO_MESSAGE_COLUMNS, autoMessageState, messagesUsingTemplates, type AutoMessageAccount, type ListedTemplate, type TemplateUses } from '~/utils/autoMessages'

// Settings › Mensajes («lujo y simplicidad», canvas 3, 11 Dec 2026): every
// message QuiroFlow sends on its own, as one row each -- to patients about
// their visits and deposits, and to the team -- with when it goes, by what,
// whether its WhatsApp template is ready, and a switch where it has one. A
// row opens a side panel with the rest (SettingsAutoMessagePanel). Below
// them, the clinic's own WhatsApp templates.
//
// It merges three pages: Mensajes (the switches, channels and emails),
// WhatsApp (the templates; the number itself is in Integraciones) and
// Avisos al equipo (who an alert goes to). The other two redirect here.
//
// Everything saves as it changes, with a discreet «Guardado».

const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
const t = useT()
const { showToast } = useToast()

const loading = ref(true)
const account = ref<AutoMessageAccount>({})
const hasToken = ref(false)
const number = ref<string | null>(null)
const connected = computed(() => !!(account.value.whatsapp_phone_number_id && account.value.whatsapp_business_account_id && hasToken.value))

const templates = ref<ListedTemplate[]>([])
const inReview = ref<ListedTemplate[]>([])
const templatesLoaded = ref(false)
const templatesFailed = ref(false)

/** Each automation step that sends a template, and whether its rule is a campaign. */
const automationUses = ref<TemplateUse[]>([])

async function load() {
  const tokens = useStaffFetch<{ whatsapp: boolean }>('/api/whatsapp/tokens').then(
    (x) => x.whatsapp,
    () => false,
  )
  const { data } = await supabase.from('accounts').select(AUTO_MESSAGE_COLUMNS.join(', ')).eq('id', store.accountId!).maybeSingle()
  account.value = (data ?? {}) as AutoMessageAccount
  hasToken.value = await tokens
  loading.value = false
  if (connected.value) {
    loadTemplates()
    loadAutomationUses()
    useStaffFetch<{ displayPhoneNumber: string | null }>('/api/whatsapp/connection').then(
      (s) => (number.value = s.displayPhoneNumber),
      () => {},
    )
  }
  openFromQuery()
}
onMounted(load)

// Text messages, for a US clinic with a number of its own: which one, and how
// many this month, which is what they are charged by.
const { connection: sms } = useClinicSms(() => store.accountId)
const smsUsage = ref<{ sent_messages: number; sent_segments: number; received_messages: number } | null>(null)
watch(sms, async (c) => {
  if (!c || !store.accountId) return
  const { data } = await supabase.rpc('sms_monthly_usage', { p_account_id: store.accountId })
  smsUsage.value = data?.[0] ?? null
})
const smsStatus = computed(() =>
  sms.value?.status === 'active' ? t('Active', 'Activo') : sms.value?.status === 'pending' ? t('Not switched on yet', 'Sin activar todavía') : t('Off', 'Apagado'),
)

async function loadTemplates() {
  templatesFailed.value = false
  try {
    const list = await useStaffFetch<{ templates: ListedTemplate[]; inReview?: ListedTemplate[] }>('/api/whatsapp/templates')
    templates.value = list.templates
    inReview.value = list.inReview ?? []
    templatesLoaded.value = true
  } catch {
    templatesFailed.value = true
  }
}

async function loadAutomationUses() {
  automationUses.value = await readWhatsappTemplateUses(supabase)
}

const uses = computed(() => {
  const out = new Map<string, TemplateUses>()
  const get = (name: string) => out.get(name) ?? (out.set(name, { messages: [], automations: 0, campaigns: 0 }), out.get(name)!)
  for (const [name, list] of messagesUsingTemplates(account.value)) get(name).messages.push(...list.map((d) => t(d.title.en, d.title.es)))
  const seen = new Set<string>()
  for (const u of automationUses.value) {
    const k = `${u.name}|${u.ruleId}`
    if (seen.has(k)) continue
    seen.add(k)
    if (u.campaign) get(u.name).campaigns++
    else get(u.name).automations++
  }
  return out
})

// --- saving ---------------------------------------------------------------------
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
/** Written at once and shown so; put back if the database refuses it. */
async function write(update: TablesUpdate<'accounts'>): Promise<boolean> {
  const before = { ...account.value }
  account.value = { ...account.value, ...(update as AutoMessageAccount) }
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('accounts').update(update).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    account.value = before
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saveState.value = 'saved'
  return true
}

// --- the rows -------------------------------------------------------------------------
const GROUP_LABEL = computed<Record<string, string>>(() => ({
  appointments: t('To patients · appointments', 'A los pacientes · citas'),
  payments: t('To patients · payments and deposits', 'A los pacientes · cobros y depósitos'),
  staff: t('To the team', 'Al equipo'),
}))
const groups = computed(() => DEFAULT_TEMPLATE_GROUPS.map((g) => ({ key: g.key, label: GROUP_LABEL.value[g.key] ?? t(g.label.en, g.label.es), rows: DEFAULT_TEMPLATES.filter((d) => d.group === g.key) })))

const stateOf = (d: DefaultTemplate) => autoMessageState(d, account.value, templates.value, inReview.value, templatesLoaded.value)
const isAppointment = (d: DefaultTemplate) => d.key === 'confirmation' || d.key === 'reminder'
const isAlert = (d: DefaultTemplate) => d.key === 'staff_booking' || d.key === 'staff_lead'
function enabledOf(d: DefaultTemplate) {
  if (d.key === 'confirmation') return account.value.appointment_confirmation_enabled ?? true
  if (d.key === 'reminder') return account.value.appointment_reminder_enabled ?? true
  return true
}
function setEnabled(d: DefaultTemplate, on: boolean) {
  write(d.key === 'confirmation' ? { appointment_confirmation_enabled: on } : { appointment_reminder_enabled: on })
}
function channelsOf(d: DefaultTemplate): string[] {
  if (d.key === 'confirmation') return account.value.appointment_confirmation_channels ?? ['whatsapp']
  if (d.key === 'reminder') return account.value.appointment_reminder_channels ?? ['whatsapp']
  if (isAlert(d)) {
    const a = alertOf(d)
    return [a.whatsapp ? 'whatsapp' : null, a.email ? 'email' : null].filter((x): x is string => !!x)
  }
  return ['whatsapp']
}
function alertOf(d: DefaultTemplate) {
  return d.key === 'staff_booking'
    ? { email: account.value.online_booking_notify_email?.trim() ?? '', whatsapp: account.value.online_booking_notify_whatsapp?.trim() ?? '' }
    : { email: account.value.new_lead_notify_email?.trim() ?? '', whatsapp: account.value.new_lead_notify_whatsapp?.trim() ?? '' }
}
const CHANNEL_WORD = computed<Record<string, string>>(() => ({ whatsapp: 'WhatsApp', sms: 'SMS', email: t('Email', 'Correo'), push: t('App', 'App') }))
function channelWords(d: DefaultTemplate) {
  const list = channelsOf(d)
  return list.length ? list.map((c) => CHANNEL_WORD.value[c] ?? c).join(' · ') : t('Nobody', 'Nadie')
}
/** When it goes, or for an alert, who receives it. */
function whenWords(d: DefaultTemplate) {
  if (d.key === 'reminder') {
    const days = clampReminderDays(account.value.appointment_reminder_days_before)
    const time = clockLabel(`${String(REMINDER_SEND_HOUR).padStart(2, '0')}:00`)
    return days === 1 ? t(`The day before, at ${time}`, `El día antes, a las ${time}`) : t(`${days} days before, at ${time}`, `${days} días antes, a las ${time}`)
  }
  if (isAlert(d)) {
    const a = alertOf(d)
    const who = [a.email, a.whatsapp].filter(Boolean).join(t(' and ', ' y '))
    return who ? t(`To ${who}`, `A ${who}`) : t('Nobody receives it yet', 'Todavía no lo recibe nadie')
  }
  return t(d.when.en, d.when.es)
}
const sendsWhatsApp = (d: DefaultTemplate) => channelsOf(d).includes('whatsapp')
function templateWords(d: DefaultTemplate) {
  if (!sendsWhatsApp(d)) return t('Not by WhatsApp', 'No va por WhatsApp')
  switch (stateOf(d)) {
    case 'approved':
      return t('Ready', 'Lista')
    case 'missing':
      return t('Not created: not sent', 'Sin crear: no sale')
    case 'unchosen':
      return t('At Meta, not chosen', 'En Meta, sin elegir')
    case 'review':
      return t('In review at Meta', 'En revisión en Meta')
    case 'rejected':
      return t('Rejected by Meta', 'Rechazada por Meta')
    case 'not_at_meta':
      return t('Not at Meta: not sent', 'No está en Meta: no sale')
    default:
      return connected.value ? t('Checking…', 'Comprobando…') : t('WhatsApp not connected', 'WhatsApp sin conectar')
  }
}
function templateDot(d: DefaultTemplate) {
  if (!sendsWhatsApp(d)) return 'bg-transparent'
  const s = stateOf(d)
  return s === 'approved' ? 'bg-success-accent' : s === 'review' || s === 'unknown' ? 'bg-toggle-off' : 'bg-warning-accent'
}

const ready = computed(() => DEFAULT_TEMPLATES.filter((d) => stateOf(d) === 'approved').length)
const missing = computed(() => DEFAULT_TEMPLATES.filter((d) => stateOf(d) === 'missing'))

// --- the panel ----------------------------------------------------------------------
const openKey = ref<DefaultTemplateKey | null>(null)
const opened = computed(() => DEFAULT_TEMPLATES.find((d) => d.key === openKey.value) ?? null)
// ?open= from links elsewhere (the setup checklist, an invoice, the old
// WhatsApp and Avisos al equipo pages), with the old pages' spellings too.
function openFromQuery() {
  const asked = String(route.query.open ?? '').replace('-', '_')
  const key = asked === 'staff_alerts' ? 'staff_booking' : asked
  if (DEFAULT_TEMPLATES.some((d) => d.key === key)) openKey.value = key as DefaultTemplateKey
}
function panelState(s: 'saving' | 'saved' | 'error') {
  saveState.value = s
}

// --- sending QuiroFlow's own to Meta ----------------------------------------------------
const sending = ref(false)
const sendError = ref('')
const results = ref<DefaultTemplateResult[] | null>(null)
async function sendMissing() {
  if (!missing.value.length || sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    const res = await useStaffFetch<{ results: DefaultTemplateResult[] }>('/api/whatsapp/default-templates', { method: 'POST', body: { templates: missing.value.map((d) => ({ key: d.key, bodies: { es: defaultTemplateBody(d, 'es'), en: defaultTemplateBody(d, 'en') } })) } })
    results.value = res.results
    await afterTemplatesChanged()
  } catch (e) {
    sendError.value = withServerDetail(t('Could not send them to Meta.', 'No se han podido enviar a Meta.'), e, t('Detail:', 'Detalle:'))
  } finally {
    sending.value = false
  }
}
const sentCount = computed(() => (results.value ?? []).filter((r) => r.created.length).length)
const failures = computed(() =>
  (results.value ?? []).flatMap((r) => {
    const d = DEFAULT_TEMPLATES.find((x) => x.key === r.key)
    return r.failed.map((f) => ({ key: `${r.key}.${f.language}`, title: d ? t(d.title.en, d.title.es) : r.name, language: f.language, problem: t(f.problem.en, f.problem.es) }))
  }),
)
// Sending one fills its column server-side: read them again.
async function afterTemplatesChanged() {
  const { data } = await supabase.from('accounts').select(AUTO_MESSAGE_COLUMNS.join(', ')).eq('id', store.accountId!).maybeSingle()
  if (data) account.value = data as AutoMessageAccount
  await loadTemplates()
}
const drafting = ref<DefaultTemplate | null>(null)
function draftSent(result: DefaultTemplateResult) {
  drafting.value = null
  results.value = [result]
  afterTemplatesChanged()
}

// --- the clinic's own templates: create, edit, delete ----------------------------------------
const ownNames = new Set(DEFAULT_TEMPLATES.map((d) => d.name))
const creating = ref(false)
const editing = ref<ListedTemplate | null>(null)
const notice = ref<{ cy: string; text: string } | null>(null)
function created(x: { name: string }) {
  creating.value = false
  notice.value = { cy: 'whatsapp-template-created', text: t(`“${x.name}” sent to Meta. It can be used once approved.`, `«${x.name}» enviada a Meta. Se puede usar en cuanto la apruebe.`) }
  loadTemplates()
}
function edited(x: EditedTemplateResult) {
  const before = editing.value
  editing.value = null
  // Meta reviews it again from now on; shown so at once.
  if (before) {
    templates.value = templates.value.filter((v) => v !== before)
    inReview.value = [...inReview.value.filter((v) => v !== before), { ...before, status: 'PENDING', rejectedReason: null }]
  }
  notice.value = { cy: 'whatsapp-template-edited', text: t(`“${x.name}” sent to Meta for review again.`, `«${x.name}» enviada otra vez a revisión en Meta.`) }
  loadTemplates()
}
const deleting = ref<ListedTemplate | null>(null)
const deleteBusy = ref(false)
const deleteError = ref('')
const deleteUses = ref<{ en: string; es: string }[]>([])
function askDelete(x: ListedTemplate) {
  deleteError.value = ''
  deleteUses.value = []
  deleting.value = x
}
async function confirmDelete() {
  const x = deleting.value
  if (!x?.id || deleteBusy.value) return
  deleteBusy.value = true
  deleteError.value = ''
  try {
    await useStaffFetch(`/api/whatsapp/templates/${encodeURIComponent(x.id)}`, { method: 'DELETE' })
    deleting.value = null
    notice.value = { cy: 'whatsapp-template-deleted', text: t(`“${x.name}” deleted at Meta.`, `«${x.name}» eliminada en Meta.`) }
    loadTemplates()
  } catch (err: any) {
    const list = err?.data?.data?.uses
    if (Array.isArray(list) && list.length) deleteUses.value = list
    else deleteError.value = withServerDetail(t('Could not delete the template.', 'No se pudo eliminar la plantilla.'), err, t('Detail:', 'Detalle:'))
  } finally {
    deleteBusy.value = false
  }
}

const hint = 'text-[13px] leading-snug text-ink-500'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Messages', 'Mensajes')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-10" data-cy="messages-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-start justify-between gap-4">
            <div class="flex flex-col gap-1.5">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Messages', 'Mensajes') }}</h2>
              <p :class="hint">{{ t('What QuiroFlow sends on its own, and the WhatsApp templates it sends with.', 'Lo que QuiroFlow envía solo y las plantillas de WhatsApp con las que lo envía.') }}</p>
            </div>
            <div v-if="!loading" class="flex items-center gap-1.5 text-[13.5px]" data-cy="messages-whatsapp-status">
              <template v-if="connected">
                <span class="h-[7px] w-[7px] rounded-full bg-success-accent" aria-hidden="true" />
                <span class="text-ink-700">{{ number ? t(`WhatsApp connected · ${number}`, `WhatsApp conectado · ${number}`) : t('WhatsApp connected', 'WhatsApp conectado') }}</span>
              </template>
              <template v-else>
                <span class="h-[7px] w-[7px] rounded-full bg-warning-accent" aria-hidden="true" />
                <span class="text-ink-700">{{ t('WhatsApp not connected', 'WhatsApp sin conectar') }}</span>
              </template>
              <UiIconBtn icon="external" size="md" to="/settings/integrations" :label="connected ? t('Open in Integrations', 'Abrir en Integraciones') : t('Connect in Integrations', 'Conectar en Integraciones')" data-cy="messages-integrations-link" />
            </div>
          </header>

          <template v-if="loading">
            <div v-for="i in 5" :key="i" class="flex min-h-[64px] items-center gap-3 border-t border-line-row py-2"><UiSkeleton class="h-4 w-56 rounded-ctlSm" /></div>
          </template>

          <template v-else>
            <!-- What QuiroFlow sends on its own -->
            <section class="flex flex-col gap-4" aria-labelledby="h-auto" data-cy="whatsapp-defaults">
              <div class="flex flex-wrap items-end justify-between gap-4">
                <div class="flex flex-col gap-1">
                  <h3 id="h-auto" class="text-[16px] font-medium text-ink-900">{{ t('What QuiroFlow sends on its own', 'Lo que QuiroFlow envía solo') }}</h3>
                  <p v-if="templatesLoaded" :class="hint" data-cy="whatsapp-defaults-count">
                    {{ t(`${ready} of ${DEFAULT_TEMPLATES.length} with their WhatsApp template ready`, `${ready} de ${DEFAULT_TEMPLATES.length} con su plantilla de WhatsApp lista`) }}
                  </p>
                  <p v-else-if="templatesFailed" class="flex items-center gap-3 text-[13px] text-ink-500" data-cy="whatsapp-templates-failed">
                    {{ t('Meta’s list of templates could not be read.', 'No se ha podido leer la lista de plantillas de Meta.') }}
                    <UiBtn variant="link" tone="ink" inline @click="loadTemplates">{{ t('Try again', 'Reintentar') }}</UiBtn>
                  </p>
                </div>
                <UiBtn v-if="connected && templatesLoaded && missing.length" variant="primary" :disabled="sending" data-cy="whatsapp-defaults-send-missing" @click="sendMissing">
                  {{ sending ? t('Sending…', 'Enviando…') : missing.length === 1 ? t('Send 1 to Meta', 'Enviar 1 a Meta') : t(`Send the ${missing.length} to Meta`, `Enviar las ${missing.length} a Meta`) }}
                </UiBtn>
              </div>

              <div v-if="sendError || results" class="flex flex-col gap-1 text-[13.5px]" aria-live="polite">
                <p v-if="sendError" class="text-danger-text" data-cy="whatsapp-defaults-error">{{ sendError }}</p>
                <p v-if="sentCount" class="text-ink-700" data-cy="whatsapp-defaults-sent">
                  {{ sentCount === 1 ? t('Sent to Meta. It is used as soon as it is approved, usually within minutes.', 'Enviada a Meta. Se usa en cuanto la aprueba, normalmente en unos minutos.') : t(`${sentCount} templates sent to Meta. Each is used as soon as it is approved, usually within minutes.`, `${sentCount} plantillas enviadas a Meta. Cada una se usa en cuanto la aprueba, normalmente en unos minutos.`) }}
                </p>
                <p v-for="f in failures" :key="f.key" class="text-danger-text" data-cy="whatsapp-defaults-failed">{{ f.title }} · {{ f.language }}: {{ f.problem }}</p>
              </div>

              <div v-for="g in groups" :key="g.key" class="flex flex-col">
                <h4 class="pb-1.5 pt-2 text-[13.5px] text-ink-500">{{ g.label }}</h4>
                <div
                  v-for="d in g.rows"
                  :key="d.key"
                  class="flex min-h-[64px] cursor-pointer items-center gap-3 border-t border-line-row py-2 last:border-b hover:bg-surface-subtle/50"
                  data-cy="whatsapp-default-row"
                  :data-default-key="d.key"
                  :data-state="stateOf(d)"
                  @click="openKey = d.key"
                >
                  <div class="flex min-w-0 flex-1 flex-col gap-0.5" :class="enabledOf(d) ? '' : 'opacity-50'">
                    <span class="text-[14.5px] text-ink-900">{{ t(d.title.en, d.title.es) }}</span>
                    <span class="text-[13px] leading-snug text-ink-500">{{ whenWords(d) }}</span>
                  </div>
                  <span class="hidden w-[150px] shrink-0 text-[13.5px] text-ink-500 md:block" data-cy="message-channels">{{ enabledOf(d) ? channelWords(d) : t('Off', 'Apagado') }}</span>
                  <span class="hidden w-[190px] shrink-0 items-center gap-[7px] text-[13.5px] text-ink-700 sm:flex" data-cy="whatsapp-default-status">
                    <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="templateDot(d)" aria-hidden="true" />
                    {{ templateWords(d) }}
                  </span>
                  <span class="flex w-11 shrink-0 justify-end" @click.stop>
                    <UiSwitch
                      v-if="isAppointment(d)"
                      :aria-label="t(`Send ${d.title.en}`, `Enviar ${d.title.es}`)"
                      :data-cy="`message-switch-${d.key}`"
                      :model-value="enabledOf(d)"
                      size="lg"
                      tone="ink"
                      @update:model-value="setEnabled(d, !enabledOf(d))"
                    />
                  </span>
                  <UiIconBtn icon="chevron-right" size="md" :label="t(`Open ${d.title.en}`, `Abrir ${d.title.es}`)" :title="t('Open', 'Abrir')" data-cy="message-open" @click.stop="openKey = d.key" />
                </div>
              </div>
            </section>

            <section v-if="sms" class="flex flex-col gap-4" aria-labelledby="h-sms" data-cy="sms-settings" :data-status="sms.status">
              <div class="flex flex-col gap-1">
                <h3 id="h-sms" class="text-[16px] font-medium text-ink-900">{{ t('Text messages', 'SMS') }}</h3>
                <p :class="hint">{{ t('Confirmations and reminders from the clinic’s own number. Replies arrive in the Inbox.', 'Confirmaciones y recordatorios desde el número de la clínica. Las respuestas llegan al Inbox.') }}</p>
              </div>
              <dl class="flex flex-col text-[14.5px]">
                <div class="flex min-h-[52px] items-center justify-between gap-4 border-t border-line-row py-2">
                  <dt class="text-ink-900">{{ t('Number', 'Número') }}</dt>
                  <dd class="flex items-center gap-[7px] text-[13.5px] text-ink-700">
                    <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="sms.status === 'active' ? 'bg-success-accent' : 'bg-toggle-off'" aria-hidden="true" />
                    {{ usPhoneDisplay(sms.phone_number) }} · {{ smsStatus }}
                  </dd>
                </div>
                <div v-if="smsUsage" class="flex min-h-[52px] items-center justify-between gap-4 border-y border-line-row py-2">
                  <dt class="flex flex-col gap-0.5 text-ink-900">
                    {{ t('This month', 'Este mes') }}
                    <span :class="hint">{{ t('Texts over 160 characters count as more than one.', 'Los de más de 160 caracteres cuentan como más de uno.') }}</span>
                  </dt>
                  <dd class="text-right text-[13.5px] text-ink-700" data-cy="sms-usage">{{ t(`${smsUsage.sent_segments} sent · ${smsUsage.received_messages} received`, `${smsUsage.sent_segments} enviados · ${smsUsage.received_messages} recibidos`) }}</dd>
                </div>
              </dl>
            </section>

            <p v-if="notice" class="text-[13.5px] text-ink-700" :data-cy="notice.cy" aria-live="polite">{{ notice.text }}</p>

            <SettingsWhatsAppCalendar :connected="connected" :save="write" />

            <SettingsWhatsAppOwnTemplates
              :templates="templates"
              :in-review="inReview"
              :uses="uses"
              :loaded="templatesLoaded"
              :connected="connected"
              :own-names="ownNames"
              @create="creating = true"
              @edit="editing = $event"
              @delete="askDelete"
            />
          </template>
        </div>
      </div>
    </div>

    <!-- Set aside while a draft or the template dialog is open over it: both
         are page-level and would otherwise sit under the teleported panel. -->
    <SettingsAutoMessagePanel
      v-if="opened && !drafting && !editing"
      :template="opened"
      :account="account"
      :templates="templates"
      :in-review="inReview"
      :loaded="templatesLoaded"
      :connected="connected"
      :sms="sms"
      @close="openKey = null"
      @write="write"
      @state="panelState"
      @draft="drafting = opened"
      @edit="editing = $event"
      @retry="loadTemplates"
    />
    <SettingsWhatsAppDefaultDraft v-if="drafting" :template="drafting" @close="drafting = null" @sent="draftSent" />
    <SettingsWhatsAppTemplateDialog v-if="creating" @close="creating = false" @created="created" />
    <SettingsWhatsAppTemplateDialog v-if="editing" :template="editing" @close="editing = null" @edited="edited" />
    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.name}” (${deleting.language})?`, `¿Eliminar «${deleting.name}» (${deleting.language})?`)"
      :confirm-label="deleteBusy ? t('Deleting…', 'Eliminando…') : t('Delete template', 'Eliminar plantilla')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deleteBusy"
      :disabled="deleteUses.length > 0"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t('It is deleted at Meta, in this language only, and cannot be recovered. Meta may not let the same name be used for a new template for up to 30 days.', 'Se elimina en Meta, solo en este idioma, y no se puede recuperar. Meta puede no dejar usar el mismo nombre en una plantilla nueva durante hasta 30 días.') }}
      </p>
      <div v-if="deleteUses.length" class="flex flex-col gap-1 text-[13px] text-warning-text" data-cy="whatsapp-template-delete-in-use">
        <strong class="font-medium">{{ t('It is still being sent from here. Choose another template there first:', 'Todavía se envía desde aquí. Elige otra plantilla ahí primero:') }}</strong>
        <span v-for="u in deleteUses" :key="u.en">· {{ t(u.en, u.es) }}</span>
      </div>
      <p v-if="deleteError" class="text-[13px] text-danger-text" data-cy="whatsapp-template-delete-error">{{ deleteError }}</p>
    </UiConfirmDialog>
    <SettingsSaveState :state="saveState" />
  </div>
</template>
