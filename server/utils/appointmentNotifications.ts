import { toE164 } from '~/utils/phone'
import { NOT_CHANGE_REQUESTED } from '~/utils/changeRequest'
import { channelsForPatient } from '~/utils/channels'
import { onlineBookingAlert } from '~/utils/onlineBookingAlert'
import { templateDateParts } from '~/utils/templateDate'
import { regionalLocale } from '~/utils/uiLanguage'
import { clockHourOptions } from '~/utils/regionalClock'
import { accountRegion, type AccountRegion } from '~/utils/money'
import { valuesInSlots } from '~/utils/whatsappTemplateSlots'
import { appointmentBodyVariables, fillBody, languageServes, translationFor } from '~/utils/whatsappTemplateBody'
import type { TemplateSendValues } from '~/utils/whatsappTemplateDraft'
import { isAnswered } from './reminderAnswers'
import { sendResendEmail } from './resend'
import { sendWhatsAppTemplate, sendWhatsAppText } from './whatsappSend'
import { fillTemplateComponents, templateSendValues } from './whatsappTemplateFill'
import { sendPushToPatients } from './pushNotifications'
import { contactableTutor, tutorEmailNote } from './minorTutor'
import { automaticSmsPhone, sendSms } from './smsSend'
import { appointmentSms } from '~/utils/smsText'
import type { SendChannel } from '~/utils/sendRoutes'

// The server runs in UTC, so formatting a UTC Date with toLocaleString and no
// timeZone renders the UTC wall-clock time, not the clinic's -- a booking at
// 16:00 Madrid time (CEST, UTC+2) would render as "14:00" in a confirmation/
// reminder message. Each message is formatted in its own clinic's timezone
// (clinics.timezone, set on the clinic's settings page); this is only the
// fallback for an appointment whose clinic could not be read.
const CLINIC_TIMEZONE = 'Europe/Madrid'

// Automatic appointment confirmation/reminder sends (Settings > Communication
// > General). Deliberately its own small module rather than routed through
// runAutomationActions.ts's runActionsList: unlike a staff-built automation
// rule, a confirmation send also needs to flip appointments.confirmation_status
// to 'pending' (the same thing the manual send in whatsapp/send.post.ts does)
// and log to contact_log, neither of which the generic automation runner does.
// Kept in server/utils/*.ts so it auto-imports into server routes per Nitro
// convention, same as requirePermission.ts and runAutomationActions.ts.

/**
 * Whose phone and email the patient-facing messages use. The patient's own,
 * or for a minor their tutor's (minorTutor.ts) -- the message still names the
 * minor, since it is their appointment, but reaches the adult responsible.
 */
interface MessageRecipient {
  /** The patient record whose numbers are used and whose thread the message is filed in. */
  patientId: string
  email: string | null
  preferredLanguage: string | null
  isTutor: boolean
}

interface AppointmentContext {
  id: string
  accountId: string
  patientId: string
  startsAt: string
  practitionerName: string
  appointmentTypeName: string
  patientFirstName: string
  patientLastName: string | null
  patientPhone: string | null
  /** Who the messages about this appointment go to; null when nobody may be told. */
  recipient: MessageRecipient | null
  /** The patient's own channel for each message (utils/channels.ts). */
  confirmationChannel: string | null
  reminderChannel: string | null
  clinicName: string
  clinicAddress: string | null
  clinicPhone: string | null
  clinicEmail: string | null
  clinicTimezone: string
  /** The account's region (accounts.region): a US clinic's dates and times are written month first, on a 12-hour clock. */
  region: AccountRegion
  /** An online visit's link, /v/<code> (video_visits); null for a visit at the clinic. */
  videoUrl: string | null
}

async function loadAppointmentContext(supabase: any, appointmentId: string): Promise<AppointmentContext | null> {
  const { data } = await supabase
    .from('appointments')
    .select(
      'id, account_id, patient_id, starts_at, team_members(full_name), appointment_types(name, visit_mode), video_visits(join_code), patients(first_name, last_name, email, preferred_language, is_minor, do_not_contact, confirmation_channel, reminder_channel), clinics(name, address, phone, email, timezone), accounts(region)',
    )
    .eq('id', appointmentId)
    // A deleted appointment is never messaged about. "Eliminar cita" only sets
    // deleted_at (status stays 'booked'), so every sender that found one by id
    // -- the reminder and hours-before crons, the confirmation catch-up --
    // used to message the patient about an appointment the clinic had
    // removed. Refused here as well as filtered in each query, so a caller
    // that forgets the filter still sends nothing.
    .is('deleted_at', null)
    .maybeSingle()
  if (!data || !data.patients) return null

  // Nobody, for a do-not-contact patient or a minor with no tutor to tell.
  let recipient: MessageRecipient | null = null
  if (!data.patients.do_not_contact) {
    if (!data.patients.is_minor) {
      recipient = { patientId: data.patient_id, email: data.patients.email ?? null, preferredLanguage: data.patients.preferred_language ?? null, isTutor: false }
    } else {
      const tutor = await contactableTutor(supabase, data.patient_id)
      if (tutor) recipient = { patientId: tutor.id, email: tutor.email, preferredLanguage: tutor.preferredLanguage ?? data.patients.preferred_language ?? null, isTutor: true }
    }
  }

  const { data: numbers } = await supabase.from('patient_contact_numbers').select('number, country_code, is_whatsapp').eq('patient_id', data.patient_id)
  const preferredNumber = numbers?.find((n: any) => n.is_whatsapp) ?? numbers?.[0]
  const patientPhone = preferredNumber ? (toE164(preferredNumber.number, preferredNumber.country_code) ?? preferredNumber.number) : null

  return {
    id: data.id,
    accountId: data.account_id,
    patientId: data.patient_id,
    startsAt: data.starts_at,
    practitionerName: data.team_members?.full_name ?? '',
    appointmentTypeName: data.appointment_types?.name ?? '',
    patientFirstName: data.patients.first_name ?? '',
    patientLastName: data.patients.last_name ?? null,
    patientPhone,
    recipient,
    confirmationChannel: data.patients.confirmation_channel ?? null,
    reminderChannel: data.patients.reminder_channel ?? null,
    clinicName: data.clinics?.name ?? '',
    clinicAddress: data.clinics?.address ?? null,
    clinicPhone: data.clinics?.phone ?? null,
    clinicEmail: data.clinics?.email ?? null,
    clinicTimezone: data.clinics?.timezone || CLINIC_TIMEZONE,
    region: accountRegion(data.accounts?.region),
    videoUrl: videoUrlOf(data),
  }
}

// One-to-one on appointment_id, so PostgREST may embed an object or a list.
function videoUrlOf(data: { appointment_types?: { visit_mode?: string } | null; video_visits?: { join_code?: string } | { join_code?: string }[] | null }): string | null {
  if (data.appointment_types?.visit_mode !== 'online') return null
  const video = Array.isArray(data.video_visits) ? data.video_visits[0] : data.video_visits
  return video?.join_code ? `https://app.quiroflow.com/v/${video.join_code}` : null
}

function mergeText(template: string, ctx: AppointmentContext, escape = false): string {
  const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const wrap = (s: string) => (escape ? escapeHtml(s) : s)
  const appointmentDate = new Date(ctx.startsAt).toLocaleString(regionalLocale('es-ES', ctx.region), { day: 'numeric', month: 'long', year: 'numeric', ...clockHourOptions(ctx.region), minute: '2-digit', timeZone: ctx.clinicTimezone })
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (key === 'first_name') return wrap(ctx.patientFirstName)
    if (key === 'last_name') return wrap(ctx.patientLastName ?? '')
    if (key === 'next_appointment') return wrap(appointmentDate)
    if (key === 'practitioner_name') return wrap(ctx.practitionerName)
    if (key === 'appointment_type_name') return wrap(ctx.appointmentTypeName)
    if (key === 'clinic_name') return wrap(ctx.clinicName)
    if (key === 'clinic_address') return wrap(ctx.clinicAddress ?? '')
    if (key === 'clinic_phone') return wrap(ctx.clinicPhone ?? '')
    if (key === 'video_link') return wrap(ctx.videoUrl ?? '')
    return ''
  })
}

interface MetaTemplateComponent {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS'
  format?: string
  text?: string
}
interface MetaTemplate {
  name: string
  language: string
  components: MetaTemplateComponent[]
}

// A template name isn't unique on its own -- Meta approves one language
// variant at a time under the same name (e.g. "appointment_reminder" in
// es/en/fr, as seen in Settings > WhatsApp's own template list), so sending
// in the patient's own language means picking the right *variant*, not just
// resending the account's stored default. Same fallback order
// SendWhatsAppModal.vue already uses for a manual send: exact language match,
// then a locale-prefix match (e.g. patient 'en' against template 'en_US'),
// then the account's configured default language, then whatever's left.
// Exported for leadNotifications.ts, which needs the same "what does this
// approved template's body actually look like" answer before it can fill in
// {{1}}, {{2}}…
export async function resolveTemplateVariant(
  businessAccountId: string,
  accessToken: string,
  templateName: string,
  accountDefaultLanguage: string,
  patientPreferredLanguage: string | null,
): Promise<{ language: string; bodyText: string; template: MetaTemplate } | null> {
  // Every page, and APPROVED only. The first 100 templates were all it read,
  // and a variant's status was never asked: with the patient's language
  // preferred (and 'es' the default for everyone), a REJECTED or PAUSED 'es'
  // variant was picked over the approved one the clinic chose in Settings,
  // and Meta refused every send.
  const all: (MetaTemplate & { status?: string })[] = []
  // metaGraphBaseUrl, as whatsappTemplates.ts reads the same list: a stub in
  // tests, graph.facebook.com/v21.0 everywhere else.
  let url: string | null = `${useRuntimeConfig().metaGraphBaseUrl}/${businessAccountId}/message_templates`
  let params: Record<string, string | number> | undefined = { fields: 'name,language,components,status', limit: 100, name: templateName }
  for (let page = 0; url && page < 20; page++) {
    const response: { data?: (MetaTemplate & { status?: string })[]; paging?: { next?: string } } = await $fetch(url, {
      params,
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    all.push(...(response.data ?? []))
    url = response.paging?.next ?? null
    params = undefined
  }
  const candidates: MetaTemplate[] = all.filter((t) => t.name === templateName && (!t.status || t.status === 'APPROVED'))
  if (candidates.length === 0) return null

  const match: MetaTemplate =
    (patientPreferredLanguage && candidates.find((t: MetaTemplate) => t.language === patientPreferredLanguage)) ||
    (patientPreferredLanguage && candidates.find((t: MetaTemplate) => t.language.split('_')[0] === patientPreferredLanguage)) ||
    candidates.find((t: MetaTemplate) => t.language === accountDefaultLanguage) ||
    candidates[0]

  return { language: match.language, bodyText: match.components.find((c: MetaTemplateComponent) => c.type === 'BODY')?.text ?? '', template: match }
}

// Meta template variables are positional ({{1}}, {{2}}...), not named merge
// tags. What each one carries is what the clinic chose for this template in
// Settings > WhatsApp (TemplateSendValues.body); a template nobody chose for
// is filled in the order every template was filled before that existed --
// name, date, time, type, practitioner (utils/whatsappTemplateBody.ts).
// Meta rejects a template send outright (error 131008) if any parameter is
// an empty string, so a slot whose real value is empty, e.g. an appointment
// with no practitioner assigned, falls back to the patient's first name.
// Date and time are written in the variant's own language (templateDate.ts).
// The name is the patient's even when the message goes to a minor's tutor:
// it is what tells the parent whose appointment this is ("Hola Lucía, te
// recordamos tu cita..." on the parent's phone), and the approved templates
// have no slot for a second name.
function resolveWhatsAppVariables(bodyText: string, ctx: AppointmentContext, language: string, values: TemplateSendValues | null): string[] {
  const { date, weekdayDate, time } = templateDateParts(ctx.startsAt, language, ctx.clinicTimezone, ctx.region)
  return appointmentBodyVariables(
    bodyText,
    {
      first_name: ctx.patientFirstName,
      last_name: ctx.patientLastName,
      date,
      weekday_date: weekdayDate,
      time,
      appointment_type: ctx.appointmentTypeName,
      practitioner: ctx.practitionerName,
      clinic_name: ctx.clinicName,
      clinic_address: ctx.clinicAddress,
      clinic_phone: ctx.clinicPhone,
      video_link: ctx.videoUrl,
    },
    values?.body,
    values?.slots,
  )
}

/**
 * The template to send this patient: the one chosen in Settings, in their
 * language when Meta has it under that name; otherwise, when the clinic
 * linked a template of another name for their language, that one. Null when
 * Meta's list could not be read -- the send then goes as chosen, as it always
 * did.
 */
async function pickAppointmentTemplate(
  supabase: any,
  account: { whatsapp_business_account_id: string | null; whatsapp_access_token: string },
  accountId: string,
  templateName: string,
  templateLanguage: string,
  patientLanguage: string | null,
): Promise<{ name: string; language: string; bodyText: string; template: MetaTemplate; values: TemplateSendValues | null } | null> {
  const wabaId = account.whatsapp_business_account_id ?? ''
  const variant = await resolveTemplateVariant(wabaId, account.whatsapp_access_token, templateName, templateLanguage, patientLanguage)
  const chosenValues = await templateSendValues(supabase, accountId, templateName, templateLanguage).catch(() => null)

  if (patientLanguage && !(variant && languageServes(variant.language, patientLanguage))) {
    const link = translationFor(chosenValues?.translations, patientLanguage)
    if (link) {
      const linked = await resolveTemplateVariant(wabaId, account.whatsapp_access_token, link.name, link.language, patientLanguage).catch(() => null)
      if (linked && languageServes(linked.language, patientLanguage)) {
        const values = await templateSendValues(supabase, accountId, link.name, linked.language).catch(() => null)
        return { name: link.name, language: linked.language, bodyText: linked.bodyText, template: linked.template, values }
      }
    }
  }
  if (!variant) return null
  // Another language under the same name is the same message, with the same
  // blanks: what the clinic said for the chosen one holds unless that variant
  // has its own. Which blanks were taken out is each variant's own, never the
  // other's: the Spanish one can go without the type while the English keeps it.
  const own = variant.language === templateLanguage ? chosenValues : await templateSendValues(supabase, accountId, templateName, variant.language).catch(() => null)
  const values = variant.language === templateLanguage ? own : { ...(own ?? chosenValues), body: own?.body ?? chosenValues?.body, slots: own?.slots }
  return { name: templateName, language: variant.language, bodyText: variant.bodyText, template: variant.template, values }
}

// Same positional-placeholder approach as resolveWhatsAppVariables above,
// but for the staff-facing "new online booking" notification -- patient
// name/phone first since that's what staff actually need to act on it,
// then when/with whom.
function resolveStaffNotifyVariables(bodyText: string, ctx: AppointmentContext, patientName: string, language: string, order: number[] | undefined): string[] {
  const { date: dateOnly, time: timeOnly } = templateDateParts(ctx.startsAt, language, ctx.clinicTimezone, ctx.region)
  const guesses = [patientName, ctx.patientPhone ?? '', dateOnly, timeOnly, ctx.practitionerName, ctx.appointmentTypeName]
  const slots = new Set<string>()
  for (const m of bodyText.matchAll(/\{\{(\d+)\}\}/g)) slots.add(m[1])
  return valuesInSlots(guesses, slots.size, order).map((v) => v || patientName)
}

async function sendWhatsApp(
  supabase: any,
  ctx: AppointmentContext,
  recipient: MessageRecipient,
  purpose: 'confirmation' | 'reminder',
  templateName: string,
  templateLanguage: string,
): Promise<boolean> {
  const { data: account } = await supabase
    .from('accounts')
    .select('whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_access_token')
    .eq('id', ctx.accountId)
    .maybeSingle()
  await withMessagingTokens(ctx.accountId, account)
  if (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token) return false

  const { data: numbers } = await supabase
    .from('patient_contact_numbers')
    .select('number, country_code, is_whatsapp')
    .eq('patient_id', recipient.patientId)
  const target = numbers?.find((n: any) => n.is_whatsapp) ?? numbers?.[0]
  if (!target) return false
  const to = toE164(target.number, target.country_code)
  if (!to) return false

  let sentName = templateName
  let resolvedLanguage = templateLanguage
  let bodyText = ''
  let template: MetaTemplate | null = null
  let sendValues: TemplateSendValues | null = null
  try {
    const picked = await pickAppointmentTemplate(supabase, account, ctx.accountId, templateName, templateLanguage, recipient.preferredLanguage)
    if (picked) {
      sentName = picked.name
      resolvedLanguage = picked.language
      bodyText = picked.bodyText
      template = picked.template
      sendValues = picked.values
    }
  } catch {
    // Best-effort: fall back to the account's stored default language/variable
    // count (1 slot, first_name) rather than failing the send outright.
  }
  const variables = resolveWhatsAppVariables(bodyText, ctx, resolvedLanguage, sendValues)
  // The body is what this has always sent. Anything else the template has
  // (a heading, the clinic's place, a link, a code) comes from what the
  // creator kept with it; a template with only a body gains nothing here.
  const { components } = await fillTemplateComponents(supabase, ctx.accountId, template, [{ type: 'body', parameters: variables.map((v) => ({ type: 'text', text: v })) }], {
    firstName: ctx.patientFirstName,
    phone: to,
  }).catch(() => ({ components: [{ type: 'body', parameters: variables.map((v) => ({ type: 'text', text: v })) }] }))

  let wamid: string | null = null
  let status = 'sent'
  let errorMessage: string | null = null
  try {
    const response = await $fetch<{ messages?: { id: string }[] }>(`${useRuntimeConfig().metaGraphBaseUrl}/${account.whatsapp_phone_number_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
      body: {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: { name: sentName, language: { code: resolvedLanguage }, components },
      },
    })
    wamid = response?.messages?.[0]?.id ?? null
  } catch (e: any) {
    status = 'failed'
    errorMessage = e?.data?.error?.message ?? e?.message ?? 'Unknown error'
    await noteRefusedWhatsAppSend(account.whatsapp_phone_number_id, e)
  }

  await Promise.all([
    supabase.from('contact_log').insert({
      account_id: ctx.accountId,
      patient_id: ctx.patientId,
      appointment_id: ctx.id,
      action: 'sent_whatsapp',
      note: `Template: ${sentName} (automatic ${purpose}${recipient.isTutor ? ', sent to the tutor' : ''})`,
      created_by: null,
    }),
    // Filed under whoever it went to: a minor's goes in the tutor's thread,
    // which is where their reply arrives (the webhook files a family phone
    // under the adult) and where staff can answer it -- a minor's thread
    // refuses to send. appointment_id still names the minor's visit, so a
    // Confirmar/Cancelar reply anchors to it (resolveRepliedAppointment).
    supabase.from('whatsapp_messages').insert({
      account_id: ctx.accountId,
      patient_id: recipient.patientId,
      appointment_id: ctx.id,
      phone_number: to,
      wamid,
      purpose,
      template_name: sentName,
      // What the patient read, so the Inbox shows the message and not only
      // a template name -- and a wrong blank is visible without a phone.
      body_preview: bodyText ? fillBody(bodyText, variables) : null,
      status,
      error_message: errorMessage,
    }),
  ])

  // A reminder asks the patient to confirm just as much as the initial
  // confirmation send does (both templates carry the same Confirm/Cambiar/
  // Cancelar reply options), so both mark the appointment 'pending' on the
  // way out -- that's what surfaces it as "unconfirmed" on the calendar
  // while we wait for a reply. Skip only if the patient already confirmed or
  // asked to change it, so a message sent after that answer doesn't wipe it. The same guard exists on the automation-rule send path in
  // runAutomationActions.ts.
  if (status === 'sent') {
    const { data: current } = await supabase.from('appointments').select('confirmation_status').eq('id', ctx.id).maybeSingle()
    if (!current || !isAnswered(current)) {
      await supabase.from('appointments').update({ confirmation_status: 'pending' }).eq('id', ctx.id)
    }
  }
  return status === 'sent'
}

// Where the appointment is and how to reach it, under the clinic's own text:
// the location's name, address, phone and email from its settings page, each
// only when filled in. Nothing at all when none are.
function clinicFooter(ctx: AppointmentContext): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const lines: string[] = []
  if (ctx.clinicName) lines.push(`<strong style="color:#1F1F2B;">${esc(ctx.clinicName)}</strong>`)
  // A video visit has no address to go to.
  if (ctx.clinicAddress && !ctx.videoUrl) lines.push(esc(ctx.clinicAddress).replace(/\n/g, '<br>'))
  const reach = [
    ctx.clinicPhone ? `<a href="tel:${esc(ctx.clinicPhone.replace(/\s+/g, ''))}" style="color:#4F46E5;">${esc(ctx.clinicPhone)}</a>` : '',
    ctx.clinicEmail ? `<a href="mailto:${esc(ctx.clinicEmail)}" style="color:#4F46E5;">${esc(ctx.clinicEmail)}</a>` : '',
  ].filter(Boolean)
  if (reach.length) lines.push(reach.join(' · '))
  // A name alone says nothing the email above has not already said.
  if (!ctx.clinicAddress && reach.length === 0) return ''
  return `<div style="padding:16px 32px 24px;border-top:1px solid #E4E4EA;font-size:13px;line-height:1.6;color:#6B6B78;">${lines.join('<br>')}</div>`
}

// An online visit's email carries its link even when the clinic's text was
// written for visits at the clinic and has no {{video_link}}: without it the
// patient has no way in.
function videoBlock(ctx: AppointmentContext, body: string, recipient: MessageRecipient): string {
  if (!ctx.videoUrl || body.includes('{{video_link}}')) return ''
  const en = (recipient.preferredLanguage ?? 'es').startsWith('en')
  const url = ctx.videoUrl.replace(/"/g, '&quot;')
  const lead = en ? 'This is a video call. Join it from this link, from your phone or computer:' : 'Es una videoconsulta. Entra desde este enlace, con el móvil o el ordenador:'
  const button = en ? 'Join the video call' : 'Entrar a la videoconsulta'
  return `<p style="margin:20px 0 10px;">${lead}</p><p style="margin:0;"><a href="${url}" style="display:inline-block;padding:11px 20px;border-radius:10px;background:#18181B;color:#FFFFFF;text-decoration:none;font-weight:500;">${button}</a></p>`
}

async function sendEmail(ctx: AppointmentContext, recipient: MessageRecipient, subject: string, body: string): Promise<boolean> {
  if (!recipient.email) return false
  const note = recipient.isTutor ? tutorEmailNote(ctx.patientFirstName, recipient.preferredLanguage) : ''
  const html = `
    <div style="background:#F4F4F6;padding:40px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:14px;border:1px solid #E4E4EA;overflow:hidden;">
        <div style="padding:24px 32px 32px;font-size:14px;line-height:1.6;color:#4A4A57;">${note}${mergeText(body, ctx, true)}${videoBlock(ctx, body, recipient)}</div>${clinicFooter(ctx)}
      </div>
    </div>
  `
  await sendResendEmail({ to: recipient.email, subject: mergeText(subject, ctx), html, accountId: ctx.accountId })
  return true
}

// sendWhatsApp's own test for a number to send to: any saved one will do.
async function hasContactNumber(supabase: any, patientId: string): Promise<boolean> {
  const { data } = await supabase.from('patient_contact_numbers').select('id').eq('patient_id', patientId).limit(1)
  return (data?.length ?? 0) > 0
}

interface CommunicationSettings {
  enabled: boolean
  channels: string[]
  emailSubject: string | null
  emailBody: string | null
  whatsappTemplateName: string | null
  whatsappTemplateLanguage: string
  /** The channel the desk picked for this one message ("por SMS ▾"). In place of the patient's own, never past a STOP or a missing template. */
  chosen?: SendChannel
}

async function sendForPurpose(supabase: any, appointmentId: string, purpose: 'confirmation' | 'reminder', settings: CommunicationSettings): Promise<boolean> {
  if (!settings.enabled) return false
  const ctx = await loadAppointmentContext(supabase, appointmentId)
  // Nobody to tell: a do-not-contact patient, or a minor without a tutor who
  // can be contacted. A minor with one is told through them.
  const recipient = ctx?.recipient
  if (!ctx || !recipient) return false

  // Where a text may go: the recipient's phone, once they have agreed and not
  // answered STOP (smsSend.ts). A tutor's own agreement, for a minor.
  const smsPhone = settings.chosen === 'sms' || (!settings.chosen && settings.channels.includes('sms')) ? await automaticSmsPhone(supabase, ctx.accountId, recipient.patientId) : null

  // The patient's own channel for this message, out of what the clinic has on
  // and set up (utils/channels.ts). "None" stops here: nothing, push included.
  const channels = settings.chosen ? [settings.chosen, ...settings.channels.filter((c) => c === 'push')] : channelsForPatient(
    settings.channels.filter((c) => (c === 'whatsapp' ? !!settings.whatsappTemplateName : c === 'email' ? !!(settings.emailSubject && settings.emailBody) : true)),
    purpose === 'reminder' ? ctx.reminderChannel : ctx.confirmationChannel,
    { whatsapp: await hasContactNumber(supabase, recipient.patientId), email: !!recipient.email, sms: !!smsPhone },
  )
  if (!channels.length) return false

  let sent = false
  if (channels.includes('sms') && smsPhone) {
    try {
      // Filed under whoever it went to, as WhatsApp's is. It asks for no
      // answer, so it does not leave the visit waiting for one.
      const text = appointmentSms(purpose, { clinicName: ctx.clinicName, clinicPhone: ctx.clinicPhone, startsAt: ctx.startsAt, timeZone: ctx.clinicTimezone, videoUrl: ctx.videoUrl })
      const result = await sendSms(supabase, { accountId: ctx.accountId, ...smsPhone, text, patientId: recipient.patientId, appointmentId: ctx.id, purpose })
      if (result.sent) sent = true
    } catch {
      // Best-effort: a failed channel shouldn't block the other one.
    }
  }
  if (channels.includes('whatsapp') && settings.whatsappTemplateName) {
    try {
      // Only what reached someone counts. A patient with no number, WhatsApp
      // not connected, or Meta refusing the send used to be recorded as
      // "sent" -- shown on the appointment, and starting the cooldown that
      // then held back the confirmation of the patient's next booking.
      if (await sendWhatsApp(supabase, ctx, recipient, purpose, settings.whatsappTemplateName, settings.whatsappTemplateLanguage)) sent = true
    } catch {
      // Best-effort: a failed channel shouldn't block the other one.
    }
  }
  if (channels.includes('email') && settings.emailSubject && settings.emailBody) {
    try {
      if (await sendEmail(ctx, recipient, settings.emailSubject, settings.emailBody)) sent = true
    } catch {
      // Best-effort, same as above.
    }
  }
  // Push reaches only patients who have the app and have signed in, so it
  // is an addition to whatsapp/email rather than a replacement -- a clinic
  // that ticks push alone would silently stop reminding everyone else.
  //
  // The body is built here rather than from a template because there is no
  // template to honour: unlike WhatsApp (Meta-approved templates) and email
  // (a subject/body the clinic writes), push has no per-clinic copy yet, so
  // it reuses the same merge fields the email body would have had.
  //
  // Not for a minor. Their tutor's app shows the tutor's own visits, so a
  // "tap to confirm" push about the child's would open onto a list without
  // it; the tutor hears by WhatsApp and email instead.
  if (channels.includes('push') && !recipient.isTutor) {
    try {
      // The clinic's clock, as the email and WhatsApp paths use: on the
      // server this ran in UTC, so a 17:30 Madrid visit said 15:30.
      const when = new Date(ctx.startsAt).toLocaleString(regionalLocale('es-ES', ctx.region), { weekday: 'long', day: 'numeric', month: 'long', ...clockHourOptions(ctx.region), minute: '2-digit', timeZone: ctx.clinicTimezone })
      const result = await sendPushToPatients(supabase, ctx.accountId, [ctx.patientId], {
        title: purpose === 'reminder' ? 'Recordatorio de cita' : 'Cita confirmada',
        // A reminder asks, as the WhatsApp one does: tapping it opens the
        // visits screen, where "Confirmar asistencia" records the answer.
        body: `${ctx.appointmentTypeName}${ctx.videoUrl ? ' (videoconsulta)' : ''} · ${when}${ctx.practitionerName ? ` · ${ctx.practitionerName}` : ''}${purpose === 'reminder' ? '. Toca para confirmar tu asistencia.' : ''}`,
        data: { type: `appointment_${purpose}`, key: ctx.id },
      })
      // Only counts as sent if it actually reached a device. Otherwise a
      // patient without the app would have their reminder marked delivered
      // and the WhatsApp/email cron would not retry.
      if (result.delivered > 0) sent = true
    } catch {
      // Best-effort, same as above.
    }
  }
  return sent
}

// One confirmation per patient per booking sitting, not one per appointment.
// Reception books a patient's next block of visits while they stand at the
// desk, and every one of those bookings fired its own template: one patient
// was sent four in four minutes for four different dates, four template
// fees, all telling them the same thing -- that they had just booked.
//
// Keyed off other appointments for the same patient rather than the booking
// call, because those four came from four separate saves a minute apart, not
// one batched loop, so nothing in the caller could have collapsed them.
// Per-appointment reminders are unaffected: they run from their own crons on
// their own schedule, close to the appointment itself, which is where a
// patient with several visits booked actually wants one each.
const CONFIRMATION_COOLDOWN_MINUTES = 10

/**
 * Claims the automatic confirmation of a booking made without staff (booking
 * page, patient app, API): true for exactly one caller, false for every
 * later one, so a repeated request sends nothing. See the migration that
 * added auto_confirmation_claimed_at.
 */
export async function claimAutomaticConfirmation(supabase: any, appointmentId: string): Promise<boolean> {
  const { data } = await supabase
    .from('appointments')
    .update({ auto_confirmation_claimed_at: new Date().toISOString() })
    .eq('id', appointmentId)
    .is('auto_confirmation_claimed_at', null)
    .select('id')
  return (data?.length ?? 0) > 0
}

/**
 * Claims an appointment's reminder for the time it is at: true for exactly
 * one caller. Conditional on `startsAt` as the caller read it, because a
 * reschedule clears the claim (see the migration that added
 * reminder_claimed_at) -- a claim against the old time would otherwise land
 * on the new one, with a verdict worked out for the old.
 */
export async function claimAppointmentReminder(supabase: any, appointmentId: string, startsAt: string): Promise<boolean> {
  const { data } = await supabase
    .from('appointments')
    .update({ reminder_claimed_at: new Date().toISOString() })
    .eq('id', appointmentId)
    .eq('starts_at', startsAt)
    .is('reminder_claimed_at', null)
    // Marked "Quiere cambiar" since the cron read it.
    .or(NOT_CHANGE_REQUESTED)
    .select('id')
  return (data?.length ?? 0) > 0
}

/**
 * Claims the clinic's "new online booking" alert: true for exactly one caller.
 * The booking endpoint, the confirmation endpoint and the cron's catch-up all
 * offer it, so whichever reaches a booking first alerts and the rest send
 * nothing. See the migration that added staff_alert_claimed_at.
 */
export async function claimStaffAlert(supabase: any, appointmentId: string): Promise<boolean> {
  const { data } = await supabase
    .from('appointments')
    .update({ staff_alert_claimed_at: new Date().toISOString() })
    .eq('id', appointmentId)
    .is('staff_alert_claimed_at', null)
    .select('id')
  return (data?.length ?? 0) > 0
}

/**
 * What a confirmation of this visit says by text and by email, for the desk
 * to read before sending it by hand. The email is the clinic's own, without
 * its formatting.
 */
export async function confirmationWords(supabase: any, accountId: string, appointmentId: string): Promise<{ sms: string; email: string } | null> {
  const [ctx, { data: account }] = await Promise.all([
    loadAppointmentContext(supabase, appointmentId),
    supabase.from('accounts').select('email_confirmation_body').eq('id', accountId).maybeSingle(),
  ])
  if (!ctx || ctx.accountId !== accountId) return null
  const email = mergeText(account?.email_confirmation_body ?? '', ctx)
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { sms: appointmentSms('confirmation', { clinicName: ctx.clinicName, clinicPhone: ctx.clinicPhone, startsAt: ctx.startsAt, timeZone: ctx.clinicTimezone, videoUrl: ctx.videoUrl }), email }
}

export async function sendAppointmentConfirmation(supabase: any, accountId: string, appointmentId: string, chosen?: SendChannel, again = false): Promise<boolean> {
  const { data: thisAppt } = await supabase.from('appointments').select('patient_id').eq('id', appointmentId).maybeSingle()
  // `again`: a person pressing Send on this one visit, not a run of bookings.
  if (thisAppt?.patient_id && !again) {
    const since = new Date(Date.now() - CONFIRMATION_COOLDOWN_MINUTES * 60_000).toISOString()
    const { data: justConfirmed } = await supabase
      .from('appointments')
      .select('id')
      .eq('patient_id', thisAppt.patient_id)
      .neq('id', appointmentId)
      .gte('confirmation_sent_at', since)
      .limit(1)
    if (justConfirmed && justConfirmed.length > 0) return false
  }

  const { data: account } = await supabase
    .from('accounts')
    .select('appointment_confirmation_enabled, appointment_confirmation_channels, email_confirmation_subject, email_confirmation_body, whatsapp_confirmation_template_name, whatsapp_confirmation_template_language')
    .eq('id', accountId)
    .maybeSingle()
  if (!account) return false

  const sent = await sendForPurpose(supabase, appointmentId, 'confirmation', {
    // Picked by hand, it goes even where the automatic one is off.
    enabled: account.appointment_confirmation_enabled || !!chosen,
    channels: account.appointment_confirmation_enabled ? (account.appointment_confirmation_channels ?? []) : [],
    chosen,
    emailSubject: account.email_confirmation_subject,
    emailBody: account.email_confirmation_body,
    whatsappTemplateName: account.whatsapp_confirmation_template_name,
    whatsappTemplateLanguage: account.whatsapp_confirmation_template_language ?? 'es',
  })
  if (sent) await supabase.from('appointments').update({ confirmation_sent_at: new Date().toISOString() }).eq('id', appointmentId)
  return sent
}

// Pings the clinic itself (Settings > Online Booking > General) whenever a
// patient books online -- separate from sendAppointmentConfirmation above,
// which messages the patient. Best-effort throughout: an unreachable
// notify address/number, or the WhatsApp free-form 24h window being closed,
// shouldn't affect the booking that already succeeded.
export async function notifyStaffOfOnlineBooking(supabase: any, accountId: string, appointmentId: string): Promise<void> {
  // The practitioner's phone, whatever the clinic set up for email and
  // WhatsApp below (staffPush.ts; their own Avisos decide).
  await pushAppointmentEvent(supabase, appointmentId, 'booked_online')
  const { data: account } = await supabase
    .from('accounts')
    .select(
      'online_booking_notify_email, online_booking_notify_whatsapp, whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_access_token, online_booking_notify_whatsapp_template_name, online_booking_notify_whatsapp_template_language',
    )
    .eq('id', accountId)
    .maybeSingle()
  await withMessagingTokens(accountId, account)
  if (!account?.online_booking_notify_email && !account?.online_booking_notify_whatsapp) return

  const ctx = await loadAppointmentContext(supabase, appointmentId)
  if (!ctx) return

  const patientName = [ctx.patientFirstName, ctx.patientLastName].filter(Boolean).join(' ')
  const alert = onlineBookingAlert({
    patientFirstName: ctx.patientFirstName,
    patientLastName: ctx.patientLastName,
    patientPhone: ctx.patientPhone,
    practitionerName: ctx.practitionerName,
    appointmentTypeName: ctx.appointmentTypeName,
    startsAt: ctx.startsAt,
    timeZone: ctx.clinicTimezone,
    region: ctx.region,
  })
  const summary = alert.summary

  if (account.online_booking_notify_email) {
    try {
      await sendResendEmail({ to: account.online_booking_notify_email, subject: alert.subject, html: alert.html, accountId })
    } catch {
      // Best-effort, see comment above.
    }
  }

  if (account.online_booking_notify_whatsapp && account.whatsapp_phone_number_id && account.whatsapp_access_token) {
    const whatsappAccount = { whatsapp_phone_number_id: account.whatsapp_phone_number_id, whatsapp_access_token: account.whatsapp_access_token }
    try {
      if (account.online_booking_notify_whatsapp_template_name) {
        // A template send works regardless of the 24h free-form window --
        // the free-text send below only reaches the clinic if that number
        // has messaged the WhatsApp business number recently.
        let templateLanguage = account.online_booking_notify_whatsapp_template_language ?? 'es'
        let bodyText = ''
        let template: MetaTemplate | null = null
        try {
          const variant = await resolveTemplateVariant(account.whatsapp_business_account_id ?? '', account.whatsapp_access_token, account.online_booking_notify_whatsapp_template_name, templateLanguage, null)
          if (variant) {
            bodyText = variant.bodyText
            templateLanguage = variant.language
            template = variant.template
          }
        } catch {
          // Best-effort: bodyText stays '', so no {{n}} placeholders are
          // detected below and the template sends with no body variables.
        }
        const kept = await templateSendValues(supabase, accountId, account.online_booking_notify_whatsapp_template_name, templateLanguage).catch(() => null)
        await sendWhatsAppTemplate(
          whatsappAccount,
          account.online_booking_notify_whatsapp,
          account.online_booking_notify_whatsapp_template_name,
          templateLanguage,
          resolveStaffNotifyVariables(bodyText, ctx, patientName, templateLanguage, kept?.slots),
          undefined,
          async (components) => (await fillTemplateComponents(supabase, accountId, template, components, { firstName: patientName, phone: account.online_booking_notify_whatsapp })).components,
        )
      } else {
        await sendWhatsAppText(whatsappAccount, account.online_booking_notify_whatsapp, summary)
      }
    } catch {
      // Best-effort -- with no template configured, the likeliest failure
      // is the notify number not having messaged the clinic's WhatsApp
      // number in the last 24h, which the settings screen calls out as a
      // WhatsApp platform rule.
    }
  }
}

export async function sendAppointmentReminder(supabase: any, accountId: string, appointmentId: string): Promise<void> {
  const { data: account } = await supabase
    .from('accounts')
    .select('appointment_reminder_enabled, appointment_reminder_channels, email_reminder_subject, email_reminder_body, whatsapp_reminder_template_name, whatsapp_reminder_template_language')
    .eq('id', accountId)
    .maybeSingle()
  if (!account) return

  const sent = await sendForPurpose(supabase, appointmentId, 'reminder', {
    enabled: account.appointment_reminder_enabled,
    channels: account.appointment_reminder_channels ?? [],
    emailSubject: account.email_reminder_subject,
    emailBody: account.email_reminder_body,
    whatsappTemplateName: account.whatsapp_reminder_template_name,
    whatsappTemplateLanguage: account.whatsapp_reminder_template_language ?? 'es',
  })
  if (sent) await supabase.from('appointments').update({ reminder_sent_at: new Date().toISOString() }).eq('id', appointmentId)
}

/**
 * A series booked in one go -- "Repetir" in the booking panel, most often a
 * care plan's visits -- tells the patient once, not once per visit.
 *
 * The first visit gets the clinic's usual confirmation (its approved
 * WhatsApp template, email and push, as a single booking does); then the
 * whole list of dates goes out once, on the clinic's own confirmation
 * channels: by email, by push to the app, and by WhatsApp only as a
 * free-form message inside the 24h window -- a business-initiated WhatsApp
 * needs a Meta-approved template, and no template can carry a list of
 * dates, so outside the window the template for the first visit is what
 * WhatsApp gets. `sendWhatsAppList` is that free-form send, supplied by the
 * caller (the Inbox's own send, with its window check and message row).
 *
 * Best-effort throughout, like every confirmation: the bookings are made.
 */
export async function sendSeriesConfirmation(
  supabase: any,
  accountId: string,
  appointmentIds: string[],
  sendWhatsAppList?: (patientId: string, text: string) => Promise<void>,
  chosen?: SendChannel,
): Promise<{ first: boolean; list: string[] }> {
  const out = { first: false, list: [] as string[] }
  const { data: appts } = await supabase.from('appointments').select('id, starts_at').in('id', appointmentIds).order('starts_at')
  const rows = (appts as { id: string; starts_at: string }[] | null) ?? []
  if (!rows.length) return out

  out.first = await sendAppointmentConfirmation(supabase, accountId, rows[0].id, chosen)
  if (rows.length < 2) return out

  const { data: account } = await supabase.from('accounts').select('appointment_confirmation_enabled, appointment_confirmation_channels').eq('id', accountId).maybeSingle()
  if (!account?.appointment_confirmation_enabled && !chosen) return out
  const ctx = await loadAppointmentContext(supabase, rows[0].id)
  const recipient = ctx?.recipient
  if (!ctx || !recipient) return out
  // The list goes where the first visit's confirmation went: the patient's
  // channel, or nowhere for "None". Not by text, which a list of dates does
  // not fit in: somebody on SMS gets theirs by email.
  const on: string[] = account?.appointment_confirmation_enabled ? (account.appointment_confirmation_channels ?? []) : []
  const channels: string[] = chosen
    ? [chosen === 'sms' ? 'email' : chosen, ...on.filter((c) => c === 'push')]
    : channelsForPatient(on, ctx.confirmationChannel, {
        whatsapp: await hasContactNumber(supabase, recipient.patientId),
        email: !!recipient.email,
      })

  const when = (iso: string, long: boolean) =>
    new Date(iso).toLocaleString(regionalLocale('es-ES', ctx.region), { weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short', ...clockHourOptions(ctx.region), minute: '2-digit', timeZone: ctx.clinicTimezone })
  const lines = rows.map((r) => when(r.starts_at, true))
  // To a tutor it says whose they are.
  const intro = recipient.isTutor
    ? `Hola, estas son las ${rows.length} próximas citas de ${ctx.patientFirstName} en ${ctx.clinicName}:`
    : `Hola ${ctx.patientFirstName}, estas son tus ${rows.length} próximas citas en ${ctx.clinicName}:`

  if (channels.includes('email') && recipient.email) {
    try {
      const html = `
    <div style="background:#F4F4F6;padding:40px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:14px;border:1px solid #E4E4EA;overflow:hidden;">
        <div style="padding:24px 32px 32px;font-size:14px;line-height:1.6;color:#4A4A57;">
          <p>${escapeHtml(intro)}</p>
          <ul style="padding-left:18px;">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
        </div>${clinicFooter(ctx)}
      </div>
    </div>`
      const subject = recipient.isTutor ? `Próximas citas de ${ctx.patientFirstName} en ${ctx.clinicName}` : `Tus próximas citas en ${ctx.clinicName}`
      await sendResendEmail({ to: recipient.email, subject, html, accountId })
      out.list.push('email')
    } catch {
      // Best-effort.
    }
  }
  if (channels.includes('push') && !recipient.isTutor) {
    try {
      const short = rows.slice(0, 4).map((r) => when(r.starts_at, false))
      const result = await sendPushToPatients(supabase, accountId, [ctx.patientId], {
        title: `Tus ${rows.length} próximas citas`,
        body: `${short.join(' · ')}${rows.length > 4 ? '…' : ''}`,
        data: { type: 'appointment_confirmation', key: rows[0].id },
      })
      if (result.delivered > 0) out.list.push('push')
    } catch {
      // Best-effort.
    }
  }
  if (channels.includes('whatsapp') && sendWhatsAppList) {
    try {
      await sendWhatsAppList(recipient.patientId, `${intro}\n${lines.map((l) => `• ${l}`).join('\n')}`)
      out.list.push('whatsapp')
    } catch {
      // Outside the 24h window, or no WhatsApp: the first visit's template
      // already went.
    }
  }
  return out
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
