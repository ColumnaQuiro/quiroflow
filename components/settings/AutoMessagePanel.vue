<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import type { ExistingTemplate } from '~/utils/whatsappTemplateDraft'
import { templateEditBlocker, templateRejectionReason } from '~/utils/whatsappTemplateDraft'
import { languageServes } from '~/utils/whatsappTemplateBody'
import { clampReminderDays, MAX_REMINDER_DAYS, REMINDER_SEND_HOUR } from '~/utils/appointmentReminderDue'
import { defaultTemplateBody, defaultTemplatePreview, type DefaultTemplate } from '~/utils/whatsappDefaultTemplates'
import { normalizeNotifyEmail, normalizeNotifyWhatsapp } from '~/utils/notifyContacts'
import type { ClinicSms } from '~/composables/useClinicSms'
import { appointmentSms, usPhoneDisplay } from '~/utils/smsText'
import { autoMessageState, humanTemplateName, type AutoMessageAccount, type ListedTemplate } from '~/utils/autoMessages'

// One message QuiroFlow sends on its own, opened from its row in Settings ›
// Mensajes (canvas 3, «Panel recordatorio»): when it goes, by what, the
// WhatsApp template it uses and where that stands at Meta, the email when
// Correo is ticked, and what the person receives.
//
// It gathers what was spread over three pages: the switch, the channels and
// the email were on Mensajes, the template and what fills its blanks on
// WhatsApp › Plantillas, and who receives an alert on Avisos al equipo.
//
// Saved as it changes, through the page (`write`), which shows «Guardado».
// The drafts and the template dialog are the page's too: they outlive the
// panel when it is closed under them.

const props = defineProps<{
  template: DefaultTemplate
  account: AutoMessageAccount
  templates: ListedTemplate[]
  inReview: ListedTemplate[]
  /** Meta's list has been read: "not there" means something. */
  loaded: boolean
  connected: boolean
  /** The clinic has a number to text from (US clinics). */
  sms: ClinicSms | null
}>()
const emit = defineEmits<{
  close: []
  write: [update: TablesUpdate<'accounts'>]
  draft: []
  edit: [template: ListedTemplate]
  state: [state: 'saving' | 'saved' | 'error']
  retry: []
}>()
const t = useT()
const store = useAccountStore()
const { showToast } = useToast()

const d = computed(() => props.template)
const key = computed(() => d.value.key)
const isAppointment = computed(() => key.value === 'confirmation' || key.value === 'reminder')
const isAlert = computed(() => key.value === 'staff_booking' || key.value === 'staff_lead')

// --- on or off, and by what ------------------------------------------------
const enabledColumn = computed(() => (key.value === 'confirmation' ? 'appointment_confirmation_enabled' : 'appointment_reminder_enabled'))
const channelsColumn = computed(() => (key.value === 'confirmation' ? 'appointment_confirmation_channels' : 'appointment_reminder_channels'))
const enabled = computed(() => props.account[enabledColumn.value] ?? true)
const channels = computed<string[]>(() => props.account[channelsColumn.value] ?? ['whatsapp'])
function setEnabled(on: boolean) {
  emit('write', { [enabledColumn.value]: on })
}
type Channel = 'sms' | 'whatsapp' | 'email' | 'push'
const CHANNELS = computed<{ key: Channel; label: string }[]>(() => [
  ...(props.sms ? [{ key: 'sms' as const, label: t('Text message', 'SMS') }] : []),
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: t('Email', 'Correo') },
  { key: 'push', label: t('Patient app', 'App del paciente') },
])
function toggleChannel(c: Channel, on: boolean) {
  const next = on ? [...new Set([...channels.value, c])] : channels.value.filter((x) => x !== c)
  emit('write', { [channelsColumn.value]: next })
}

// --- when --------------------------------------------------------------------
const REMINDER_DAY_CHOICES = Array.from({ length: MAX_REMINDER_DAYS }, (_, i) => i + 1)
const reminderSendTime = computed(() => clockLabel(`${String(REMINDER_SEND_HOUR).padStart(2, '0')}:00`))
const reminderDays = computed(() => clampReminderDays(props.account.appointment_reminder_days_before))
function reminderDaysLabel(days: number) {
  return days === 1 ? t('The day before', 'El día antes') : t(`${days} days before`, `${days} días antes`)
}
function setReminderDays(event: Event) {
  emit('write', { appointment_reminder_days_before: clampReminderDays(Number((event.target as HTMLSelectElement).value)) })
}

// --- who receives an alert ------------------------------------------------------
const alertColumns = computed(() =>
  key.value === 'staff_booking'
    ? ({ email: 'online_booking_notify_email', whatsapp: 'online_booking_notify_whatsapp' } as const)
    : ({ email: 'new_lead_notify_email', whatsapp: 'new_lead_notify_whatsapp' } as const),
)
const alertEmail = ref('')
const alertWhatsapp = ref('')
// One watcher each, so saving one field never resets what is being typed in the other.
watch(
  () => [key.value, props.account[alertColumns.value.email]],
  () => (alertEmail.value = props.account[alertColumns.value.email] ?? ''),
  { immediate: true },
)
watch(
  () => [key.value, props.account[alertColumns.value.whatsapp]],
  () => (alertWhatsapp.value = props.account[alertColumns.value.whatsapp] ?? ''),
  { immediate: true },
)
// Only the field that changed: the settings guard asks for the permission
// of every column an update changes.
function saveAlertEmail() {
  const value = normalizeNotifyEmail(alertEmail.value)
  if (value === undefined) {
    showToast(t('That is not an email address.', 'Eso no es una dirección de correo.'), 'error')
    return
  }
  if ((value ?? '') === (props.account[alertColumns.value.email] ?? '')) return
  emit('write', { [alertColumns.value.email]: value })
}
function saveAlertWhatsapp() {
  const value = normalizeNotifyWhatsapp(alertWhatsapp.value, store.defaultPhoneCountry)
  if (value === undefined) {
    showToast(t('That is not a phone number.', 'Eso no es un número de teléfono.'), 'error')
    return
  }
  alertWhatsapp.value = value ?? ''
  if ((value ?? '') === (props.account[alertColumns.value.whatsapp] ?? '')) return
  emit('write', { [alertColumns.value.whatsapp]: value })
}

// --- the WhatsApp template -------------------------------------------------------
const sendsWhatsApp = computed(() => (isAppointment.value ? channels.value.includes('whatsapp') : isAlert.value ? !!alertWhatsapp.value.trim() : true))
const chosenName = computed(() => (d.value.columns ? (props.account[d.value.columns.name] ?? '').trim() : d.value.name))
const chosenLanguage = computed(() => (d.value.columns ? props.account[d.value.columns.language] || 'es' : 'es'))
const state = computed(() => autoMessageState(d.value, props.account, props.templates, props.inReview, props.loaded))
const approvedVariants = computed(() => props.templates.filter((x) => x.name === chosenName.value))
const reviewVariants = computed(() => props.inReview.filter((x) => x.name === chosenName.value))
const chosen = computed(() => props.templates.find((x) => x.name === chosenName.value && x.language === chosenLanguage.value) ?? approvedVariants.value[0] ?? null)
const isOwnDefault = computed(() => chosenName.value === d.value.name)

const statusWords = computed(() => {
  switch (state.value) {
    case 'approved':
      return t('Ready', 'Lista')
    case 'missing':
      return t('Not created: not sent', 'Sin crear: no sale')
    case 'unchosen':
      return t('At Meta, not chosen: not sent', 'En Meta, sin elegir: no sale')
    case 'review':
      return t('In review at Meta', 'En revisión en Meta')
    case 'rejected': {
      const reason = reviewVariants.value.find((x) => x.rejectedReason)?.rejectedReason
      const why = reason ? templateRejectionReason(reason) : null
      return why ? t(`Rejected: ${why.en}`, `Rechazada: ${why.es}`) : t('Rejected by Meta', 'Rechazada por Meta')
    }
    case 'not_at_meta':
      return t('Not at Meta: not sent', 'No está en Meta: no sale')
    default:
      return props.connected ? t('Meta’s list could not be read', 'No se ha podido leer la lista de Meta') : t('WhatsApp is not connected', 'WhatsApp no está conectado')
  }
})
const statusDot = computed(() => (state.value === 'approved' ? 'bg-success-accent' : state.value === 'review' || state.value === 'unknown' ? 'bg-toggle-off' : 'bg-warning-accent'))
const languages = computed(() => [...new Set(approvedVariants.value.map((x) => x.language))].join(', '))

/** The variant Edit opens: the Spanish one when there is one. */
const editable = computed<ListedTemplate | null>(() => {
  const pool = state.value === 'approved' ? approvedVariants.value : state.value === 'rejected' ? reviewVariants.value.filter((x) => x.status === 'REJECTED') : []
  const pick = pool.find((x) => x.language === 'es') ?? pool[0] ?? null
  return pick && !templateEditBlocker(pick) ? pick : null
})

// "Usar otra": any approved template of the clinic's, by the words it says.
const choosingOther = ref(false)
const options = computed(() => [...props.templates].sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language)))
const chosenValue = computed(() => (chosenName.value ? `${chosenName.value}|${chosenLanguage.value}` : ''))
function choose(event: Event) {
  if (!d.value.columns) return
  const [name = '', language = 'es'] = (event.target as HTMLSelectElement).value.split('|')
  emit('write', { [d.value.columns.name]: name || null, [d.value.columns.language]: name ? language : 'es' })
}
function useOwnAtMeta() {
  if (!d.value.columns) return
  const pick = props.templates.filter((x) => x.name === d.value.name).find((x) => x.language === 'es') ?? props.templates.find((x) => x.name === d.value.name)
  emit('write', { [d.value.columns.name]: d.value.name, [d.value.columns.language]: pick?.language ?? 'es' })
}
// The receipt goes in the template's document header; one without it is
// refused at send time, so it is said here, where it is chosen.
const lacksDocumentHeader = computed(() => key.value === 'invoice' && !!chosen.value && chosen.value.mediaHeaderFormat !== 'DOCUMENT')

// --- what fills each blank, and the same message in other languages --------------
// Only for the two messages filled from an appointment; saved per template at
// Meta's side of QuiroFlow (PUT /api/whatsapp/template-fields) as it changes.
type Link = { name: string; language: string }
const fields = ref<(string | null)[]>([])
const links = ref<Link[]>([])
watch(
  chosen,
  (tpl) => {
    fields.value = [...(tpl?.sendValues?.body ?? [])]
    links.value = [...(tpl?.sendValues?.translations ?? [])]
  },
  { immediate: true },
)
async function saveFields(body?: (string | null)[], translations?: Link[]) {
  const tpl = chosen.value
  if (!tpl) return
  emit('state', 'saving')
  try {
    await useStaffFetch('/api/whatsapp/template-fields', {
      method: 'PUT',
      body: { name: tpl.name, language: tpl.language, ...(body ? { body } : {}), ...(translations ? { translations } : {}) },
    })
    tpl.sendValues = { ...(tpl.sendValues ?? {}), ...(body ? { body } : {}), ...(translations ? { translations } : {}) } as ListedTemplate['sendValues']
    emit('state', 'saved')
  } catch (e) {
    emit('state', 'error')
    showToast(withServerDetail(t('Could not save what fills the template.', 'No se ha podido guardar qué rellena la plantilla.'), e, t('Detail:', 'Detalle:')), 'error')
  }
}
function setFields(value: (string | null)[]) {
  fields.value = value
  saveFields(value)
}
const otherLanguages = computed(() => {
  const tpl = chosen.value
  if (!tpl) return []
  const covered = props.templates.filter((x) => x.name === tpl.name).map((x) => x.language)
  return props.templates.filter((x) => x.name !== tpl.name && !covered.some((l) => languageServes(x.language, l) || languageServes(l, x.language)))
})
const isLinked = (tpl: ExistingTemplate) => links.value.some((l) => l.name === tpl.name && l.language === tpl.language)
function toggleLink(tpl: ExistingTemplate, on: boolean) {
  // One template per language: ticking another in a language replaces it.
  const rest = links.value.filter((l) => !(l.name === tpl.name && l.language === tpl.language) && l.language !== tpl.language)
  links.value = on ? [...rest, { name: tpl.name, language: tpl.language }] : rest
  saveFields(undefined, links.value)
}

// --- the email ---------------------------------------------------------------------
const emailColumns = computed(() =>
  key.value === 'confirmation' ? ({ subject: 'email_confirmation_subject', body: 'email_confirmation_body' } as const) : ({ subject: 'email_reminder_subject', body: 'email_reminder_body' } as const),
)
const emailSubject = ref('')
const emailBody = ref('')
watch(
  () => key.value,
  () => {
    if (!isAppointment.value) return
    emailSubject.value = props.account[emailColumns.value.subject] ?? ''
    emailBody.value = props.account[emailColumns.value.body] ?? ''
  },
  { immediate: true },
)
function saveSubject() {
  if (emailSubject.value.trim() === (props.account[emailColumns.value.subject] ?? '')) return
  emit('write', { [emailColumns.value.subject]: emailSubject.value.trim() || null })
}
let bodyTimer: ReturnType<typeof setTimeout> | undefined
watch(emailBody, (html) => {
  clearTimeout(bodyTimer)
  bodyTimer = setTimeout(() => {
    if (html.trim() === (props.account[emailColumns.value.body] ?? '')) return
    emit('write', { [emailColumns.value.body]: html.trim() || null })
  }, 800)
})
onBeforeUnmount(() => {
  // Leaving within the wait still saves what was typed.
  if (bodyTimer) {
    clearTimeout(bodyTimer)
    if (isAppointment.value && emailBody.value.trim() !== (props.account[emailColumns.value.body] ?? '')) emit('write', { [emailColumns.value.body]: emailBody.value.trim() || null })
  }
})
// The editor's HTML with nothing typed in it ("<p><br></p>") is not empty.
const hasText = (html: string) => html.replace(/<[^>]*>|&nbsp;/g, '').trim() !== ''
// An email with no subject or body sends nothing (appointmentNotifications needs both).
const emailIncomplete = computed(() => isAppointment.value && channels.value.includes('email') && (!emailSubject.value.trim() || !hasText(emailBody.value)))

const MERGE_FIELDS = computed(() => [
  { key: 'first_name', label: t('First name', 'Nombre') },
  { key: 'last_name', label: t('Last name', 'Apellidos') },
  { key: 'next_appointment', label: t('Appointment date', 'Fecha de la cita') },
  { key: 'appointment_type_name', label: t('Appointment type', 'Tipo de cita') },
  { key: 'practitioner_name', label: t('Practitioner', 'Profesional') },
  { key: 'clinic_name', label: t('Clinic name', 'Nombre de la clínica') },
  { key: 'clinic_address', label: t('Clinic address', 'Dirección de la clínica') },
  { key: 'clinic_phone', label: t('Clinic phone', 'Teléfono de la clínica') },
  { key: 'video_link', label: t('Video call link', 'Enlace de la videoconsulta') },
])
const SAMPLE: Record<string, string> = {
  first_name: 'Lucía',
  last_name: 'Martín',
  next_appointment: '9 de octubre de 2026, 17:30',
  appointment_type_name: 'Ajuste',
  practitioner_name: 'Laura G.',
  clinic_name: store.accountName || 'Clínica',
  clinic_address: 'Calle Colón 12',
  clinic_phone: '+34 960 000 000',
  video_link: 'https://app.quiroflow.com/v/ejemplo',
}
function sample(text: string) {
  if (!import.meta.client) return text
  const doc = new DOMParser().parseFromString(text, 'text/html')
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'))
  doc.querySelectorAll('div, p, li, h1, h2, h3').forEach((b) => b.before('\n'))
  const plain = (doc.body.textContent ?? '').replace(/^\n+/, '')
  return plain.replace(/\{\{(\w+)\}\}/g, (_, k: string) => SAMPLE[k] ?? '')
}

// --- what is received ----------------------------------------------------------------
// QuiroFlow's own text with its samples while that is the one used (or still
// to be created); the chosen template's own words otherwise.
const whatsappPreview = computed(() => {
  if (chosen.value && !isOwnDefault.value) return chosen.value.bodyText
  const body = chosen.value?.bodyText ?? defaultTemplateBody(d.value, 'es')
  return defaultTemplatePreview(body, d.value, 'es', chosen.value ? (chosen.value.sendValues ?? {}) : null)
})
// The text itself (utils/smsText.ts), with a visit tomorrow at 10:30. It is
// the wording the phone companies approved with the number, so it is shown
// and not edited.
const supabase = useSupabaseClient()
const smsClinic = ref<{ name: string; phone: string | null } | null>(null)
onMounted(async () => {
  if (!props.sms || !store.accountId) return
  const { data } = await supabase.from('clinics').select('name, phone').eq('account_id', store.accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle()
  smsClinic.value = data
})
const smsPreview = computed(() => {
  const clinic = smsClinic.value
  const at = new Date()
  at.setUTCDate(at.getUTCDate() + 1)
  at.setUTCHours(10, 30, 0, 0)
  return appointmentSms(key.value === 'confirmation' ? 'confirmation' : 'reminder', { clinicName: clinic?.name || store.accountName, clinicPhone: clinic?.phone ?? null, startsAt: at.toISOString(), timeZone: 'UTC' })
})
const receiver = computed(() => (isAlert.value ? t('the team', 'el equipo') : 'Lucía'))

const hint = 'text-[13px] leading-snug text-ink-500'
const label = 'text-[14.5px] text-ink-900'
const row = 'flex flex-col gap-2 border-t border-line-row pt-4'
</script>

<template>
  <SettingsSidePanel :title="t(d.title.en, d.title.es)" cy="message-panel" @close="emit('close')">
    <template v-if="isAppointment" #actions>
      <UiSwitch :model-value="enabled" tone="ink" :aria-label="t('Send this message', 'Enviar este mensaje')" data-cy="messages-enabled" @update:model-value="setEnabled" />
    </template>

    <div :class="row" :data-default-key="d.key">
      <span :class="label">{{ t('When', 'Cuándo') }}</span>
      <template v-if="key === 'reminder'">
        <label class="flex flex-wrap items-center gap-2 text-[14px] text-ink-500">
          <select id="reminder-days" :value="reminderDays" data-cy="reminder-days" :class="UI_CONTROL_CLASS" @change="setReminderDays">
            <option v-for="n in REMINDER_DAY_CHOICES" :key="n" :value="n">{{ reminderDaysLabel(n) }}</option>
          </select>
          {{ t(`at ${reminderSendTime}`, `a las ${reminderSendTime}`) }}
        </label>
        <span :class="hint">{{ t('A day’s reminders all go out together, in clinic time. A patient’s record can set their own.', 'Los recordatorios de un día salen todos juntos, en hora de la clínica. En la ficha de un paciente se puede fijar otra antelación.') }}</span>
      </template>
      <span v-else :class="hint">{{ t(d.when.en, d.when.es) }}</span>
    </div>

    <!-- Who an alert goes to: leave a field empty to send nothing that way. -->
    <div v-if="isAlert" :class="row" data-cy="team-alert-recipients">
      <span :class="label">{{ t('Who receives it', 'Quién lo recibe') }}</span>
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
        {{ t('Email', 'Correo') }}
        <UiInput v-model="alertEmail" type="email" autocomplete="off" :data-cy="key === 'staff_booking' ? 'booking-notify-email' : 'lead-notify-email'" :placeholder="t('reception@yourclinic.com', 'recepcion@tuclinica.com')" @change="saveAlertEmail" />
      </label>
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
        WhatsApp
        <UiInput v-model="alertWhatsapp" type="tel" autocomplete="off" :data-cy="key === 'staff_booking' ? 'booking-notify-whatsapp' : 'lead-notify-whatsapp'" placeholder="600 000 000" @change="saveAlertWhatsapp" />
      </label>
      <span :class="hint">{{ t('Leave a field empty to send nothing that way.', 'Deja un campo vacío para no avisar por esa vía.') }}</span>
    </div>

    <div v-if="isAppointment" :class="row">
      <span :class="label">{{ t('Send by', 'Enviar por') }}</span>
      <div class="flex flex-wrap gap-x-6 gap-y-2">
        <label v-for="c in CHANNELS" :key="c.key" class="flex items-center gap-2 text-[14px] text-ink-900">
          <input type="checkbox" class="h-4 w-4 accent-ink-900" :checked="channels.includes(c.key)" :data-cy="`channel-${c.key}`" @change="toggleChannel(c.key, ($event.target as HTMLInputElement).checked)" />
          {{ c.label }}
        </label>
      </div>
      <span :class="hint">{{ t('The app only reaches patients who have it, so it adds to WhatsApp and email rather than replacing them.', 'La app solo llega a quien la tiene, así que se suma a WhatsApp y al correo en lugar de sustituirlos.') }}</span>
      <span v-if="channels.includes('sms')" :class="hint" data-cy="sms-channel-note">
        {{
          sms?.status === 'active'
            ? t('Text messages go to every patient with a US mobile number, except those who replied STOP or have them unticked on their record. Those get another of the ticked ones.', 'Los SMS llegan a todos los pacientes con móvil de EE. UU., salvo a quien respondió STOP o los tiene desmarcados en su ficha. A esos les llega por otra de las vías marcadas.')
            : t('Text messages start once the clinic’s number is switched on.', 'Los SMS empezarán a salir cuando se active el número de la clínica.')
        }}
      </span>
    </div>

    <!-- The WhatsApp template -->
    <div v-if="sendsWhatsApp" :class="row" data-cy="message-template">
      <div class="flex flex-wrap items-center gap-3">
        <span :class="[label, 'flex-1']">{{ t('WhatsApp template', 'Plantilla de WhatsApp') }}</span>
        <span class="flex items-center gap-[7px] text-[13.5px] text-ink-700" data-cy="whatsapp-default-status">
          <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="statusDot" aria-hidden="true" />
          {{ statusWords }}
        </span>
      </div>
      <span v-if="state === 'approved'" :class="hint">{{ chosen ? humanTemplateName(chosen.name) : '' }}{{ languages ? ` · ${languages}` : '' }}</span>
      <p v-if="state === 'missing' && isAppointment && enabled" role="alert" class="text-[13px] leading-snug text-warning-text" data-cy="messages-whatsapp-no-template" :data-missing="channels.some((c) => c !== 'whatsapp') ? 'whatsapp' : 'nothing'">
        {{
          channels.some((c) => c !== 'whatsapp')
            ? t('Without an approved template this message does not go out by WhatsApp.', 'Sin una plantilla aprobada, este mensaje no sale por WhatsApp.')
            : t('Without an approved template this message is not sent to anyone.', 'Sin una plantilla aprobada, este mensaje no se envía a nadie.')
        }}
      </p>
      <p v-if="lacksDocumentHeader" class="text-[13px] leading-snug text-warning-text" data-cy="whatsapp-template-no-document">
        {{ t('This template has no document header, so the PDF cannot go with it and every send is refused. Choose one with a document header.', 'Esta plantilla no tiene cabecera de documento, así que el PDF no puede ir con ella y cada envío se rechaza. Elige una con cabecera de documento.') }}
      </p>
      <p v-if="state === 'unknown' && connected" class="flex flex-wrap items-center gap-3 text-[13px] text-ink-500">
        {{ t('Its status shows once Meta answers.', 'Su estado se verá cuando Meta responda.') }}
        <UiBtn variant="link" tone="ink" inline data-cy="templates-retry" @click="emit('retry')">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>

      <div class="flex flex-wrap items-center gap-2 pt-1">
        <UiBtn v-if="state === 'missing' && connected && loaded" data-cy="whatsapp-default-action" @click="emit('draft')">{{ t('Review draft', 'Revisar borrador') }}</UiBtn>
        <UiBtn v-else-if="state === 'unchosen'" data-cy="whatsapp-default-use" @click="useOwnAtMeta">{{ t('Use this one', 'Usar esta') }}</UiBtn>
        <UiBtn v-else-if="editable" data-cy="whatsapp-default-action" @click="emit('edit', editable)">
          {{ state === 'rejected' ? t('Review and resend', 'Revisar y reenviar') : t('Edit', 'Editar') }}
        </UiBtn>
        <UiBtn v-if="d.columns && loaded && templates.length" variant="link" tone="ink" size="lg" :aria-expanded="choosingOther" data-cy="whatsapp-use-other" @click="choosingOther = !choosingOther">
          {{ t('Use another', 'Usar otra') }}
        </UiBtn>
      </div>
      <label v-if="choosingOther && d.columns" class="flex flex-col gap-1.5 text-[13px] text-ink-500" :data-template-use="key">
        {{ t('Template', 'Plantilla') }}
        <select :value="chosenValue" data-cy="whatsapp-template-select" :class="UI_CONTROL_CLASS" @change="choose">
          <option value="">{{ t('None', 'Ninguna') }}</option>
          <option v-if="chosenValue && !templates.some((x) => `${x.name}|${x.language}` === chosenValue)" :value="chosenValue">{{ humanTemplateName(chosenName) }} · {{ chosenLanguage }} · {{ t('not approved', 'sin aprobar') }}</option>
          <option v-for="x in options" :key="`${x.name}|${x.language}`" :value="`${x.name}|${x.language}`">{{ humanTemplateName(x.name) }} · {{ x.language }} — {{ x.bodyText.slice(0, 60) }}{{ x.bodyText.length > 60 ? '…' : '' }}</option>
        </select>
      </label>

      <!-- What fills each blank, for the two messages filled from an appointment. -->
      <template v-if="isAppointment && chosen">
        <SettingsWhatsAppTemplateFields :name="chosen.name" :language="chosen.language" :body-text="chosen.bodyText" :slots="chosen.sendValues?.slots" :model-value="fields" @update:model-value="setFields" />
        <fieldset v-if="otherLanguages.length" class="flex flex-col gap-1.5" data-cy="whatsapp-template-languages">
          <legend class="pb-1 text-[13px] text-ink-500">{{ t('For patients in another language, send instead:', 'A los pacientes de otro idioma, enviar en su lugar:') }}</legend>
          <label v-for="x in otherLanguages" :key="`${x.name}|${x.language}`" class="flex items-center gap-2 text-[13.5px] text-ink-900">
            <input type="checkbox" class="h-4 w-4 accent-ink-900" :checked="isLinked(x)" @change="toggleLink(x, ($event.target as HTMLInputElement).checked)" />
            {{ humanTemplateName(x.name) }} · {{ x.language }}
          </label>
        </fieldset>
      </template>
    </div>

    <!-- The email, only while Correo is ticked. -->
    <div v-if="isAppointment && channels.includes('email')" :class="row">
      <span :class="label">{{ t('Email', 'Correo') }}</span>
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
        {{ t('Subject', 'Asunto') }}
        <UiInput v-model="emailSubject" type="text" data-cy="email-subject" :placeholder="key === 'confirmation' ? t('E.g. Your appointment is confirmed', 'Ej. Tu cita está confirmada') : t('E.g. See you tomorrow', 'Ej. Te esperamos mañana')" @change="saveSubject" />
      </label>
      <div class="flex flex-col gap-1.5">
        <span class="text-[13px] text-ink-500">{{ t('Message', 'Mensaje') }}</span>
        <AutomationsRichTextEditor v-model="emailBody" :variables="MERGE_FIELDS" />
      </div>
      <p v-if="emailIncomplete" class="text-[13px] text-warning-text" data-cy="messages-email-incomplete">
        {{ t('Without a subject and a message the email is not sent.', 'Sin asunto y mensaje, el correo no se envía.') }}
      </p>
    </div>

    <!-- What is received -->
    <figure v-if="sendsWhatsApp && (isAppointment ? enabled : true)" class="flex flex-col gap-2 border-t border-line-row pt-4" data-cy="whatsapp-preview">
      <figcaption :class="hint">{{ t(`What ${receiver} receives by WhatsApp`, `Lo que recibe ${receiver} por WhatsApp`) }}</figcaption>
      <div class="flex rounded-ctl bg-surface-page p-4">
        <p class="max-w-[400px] whitespace-pre-line rounded-[4px_12px_12px_12px] bg-surface px-3 py-2.5 text-[13.5px] leading-snug text-ink-900">{{ whatsappPreview }}</p>
      </div>
    </figure>
    <figure v-if="isAppointment && enabled && channels.includes('sms')" class="flex flex-col gap-2 border-t border-line-row pt-4" data-cy="sms-preview">
      <figcaption :class="hint">{{ sms ? t(`What Lucía receives by text message, from ${usPhoneDisplay(sms.phone_number)}`, `Lo que recibe Lucía por SMS, desde el ${usPhoneDisplay(sms.phone_number)}`) : '' }}</figcaption>
      <div class="flex rounded-ctl bg-surface-page p-4">
        <p class="max-w-[400px] whitespace-pre-line rounded-[4px_12px_12px_12px] bg-surface px-3 py-2.5 text-[13.5px] leading-snug text-ink-900">{{ smsPreview }}</p>
      </div>
    </figure>
    <figure v-if="isAppointment && channels.includes('email')" class="flex flex-col gap-2 border-t border-line-row pt-4" data-cy="email-preview">
      <figcaption :class="hint">{{ t('What Lucía receives by email', 'Lo que recibe Lucía por correo') }}</figcaption>
      <div class="flex flex-col gap-2 rounded-ctl border border-line bg-surface p-3.5 text-[13px] leading-relaxed text-ink-700">
        <strong class="text-[13.5px] text-ink-900">{{ sample(emailSubject) || t('(no subject)', '(sin asunto)') }}</strong>
        <span class="whitespace-pre-line">{{ sample(emailBody) || t('(empty message)', '(mensaje vacío)') }}</span>
      </div>
    </figure>
  </SettingsSidePanel>
</template>
