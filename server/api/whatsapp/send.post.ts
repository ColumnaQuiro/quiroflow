import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { toE164, toE164Loose } from '~/utils/phone'
import { findPatientIdsByPhone, pickInboundPatientId } from '~/server/utils/whatsappOwner'
import { isAnswered } from '~/server/utils/reminderAnswers'
import { templateMediaFile } from '~/server/utils/whatsappTemplateMedia'
import { templateForm } from '~/server/utils/whatsappTemplateForms'
import { patientFormCopy } from '~/server/utils/runAutomationActions'
import { resolveTemplateVariant } from '~/server/utils/appointmentNotifications'
import { fillTemplateComponents } from '~/server/utils/whatsappTemplateFill'
import { formButtonIndex } from '~/utils/whatsappTemplateSend'

// Sends via Meta's WhatsApp Business Cloud API directly. Business-initiated
// messages like recalls and confirmations require a pre-approved template
// (Meta blocks free-form text outside a 24h customer-service window), so
// this fills in a template's {{n}} variable slots rather than sending
// arbitrary text.
export default defineEventHandler(async (event) => {
  const body = await readBody<{
    /** Either a patient, or -- from the Inbox, for a number no patient has
     *  yet -- the bare number the conversation is with. */
    patientId?: string
    phoneNumber?: string
    /** A lead's own thread in the Growth Inbox, past WhatsApp's 24h window. */
    leadId?: string
    templateName: string
    templateLanguage: string
    variables: string[]
    headerFormat?: 'IMAGE' | 'DOCUMENT' | 'VIDEO' | 'LOCATION'
    attachmentFileId?: string
    /** Attach the file the template was created with in QuiroFlow, instead of one of the patient's. */
    templateMedia?: boolean
    location?: { latitude: number; longitude: number; name: string; address: string }
    appointmentId?: string
    /** A person writing to this one patient (their record, their Inbox
     *  thread), not a recall or a list: reaches "do not contact" too. */
    personal?: boolean
    /** One of many from the bulk sender (components/send/Bulk.vue): a list, not a person speaking to them. */
    bulk?: boolean
  }>(event)

  if ((!body?.patientId && !body?.phoneNumber && !body?.leadId) || !body?.templateName || !body?.templateLanguage) {
    throw createError({ statusCode: 400, statusMessage: 'patientId (or phoneNumber, or leadId), templateName and templateLanguage are required' })
  }

  // A bare number is only ever an Inbox conversation, so it takes the
  // Inbox's permission; a patient send keeps the one it always had; a lead
  // takes the one a free-form reply to a lead does (whatsapp/inbox-send):
  // "See leads", or "Communication and Growth", which includes it.
  const { supabase, teamMember } = await (body.patientId
    ? requirePermission(event, 'recalls_access')
    : body.leadId
      ? requireAnyPermission(event, ['leads_access', 'communication_config'])
      : requirePermission(event, 'inbox_access'))

  const { data: account } = await supabase
    .from('accounts')
    .select(
      'whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_access_token, whatsapp_confirmation_template_name, whatsapp_reminder_template_name, whatsapp_recall_template_name, default_phone_country',
    )
    .eq('id', teamMember.account_id)
    .maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)
  if (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token) {
    throw createError({ statusCode: 400, statusMessage: 'WhatsApp is not connected. Connect it in Settings > Integrations.' })
  }

  const admin = serverSupabaseServiceRole<Database>(event)
  let to: string | null
  // Whose thread the row is filed in, when that is not body.patientId: a
  // converted lead's patient, or the patient who owns a bare number. As in
  // inboxSend -- without it the template was filed under nobody, and showed
  // as a conversation of its own with just the number.
  let ownerPatientId: string | null = null
  // For a heading or a link the template fills with their name.
  let firstName: string | null = null
  if (body.patientId) {
    const { data: patient } = await supabase.from('patients').select('id, first_name, is_minor, do_not_contact').eq('id', body.patientId).maybeSingle()
    if (!patient) {
      throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
    }
    // "Do not contact" stops what goes out without a person choosing this
    // patient -- recalls, lists, bulk sends, which call this route one
    // patient at a time and so cannot be told apart from a single send by
    // anything but the flag. A person writing to them from their record or
    // their thread says `personal`. Opt-in rather than opt-out: a new bulk
    // caller that forgets the flag still respects the patient's wish.
    if (patient.is_minor || (patient.do_not_contact && !body.personal)) {
      throw createError({ statusCode: 400, statusMessage: 'This patient cannot be contacted (under age or marked do not contact).' })
    }
    firstName = patient.first_name ?? null

    const { data: numbers } = await supabase
      .from('patient_contact_numbers')
      .select('number, country_code, is_whatsapp')
      .eq('patient_id', body.patientId)
      // Oldest first, so a patient with two numbers is always sent to the
      // same one rather than to whichever the query returned first.
      .order('created_at')
    const target = numbers?.find((n) => n.is_whatsapp) ?? numbers?.[0]
    if (!target) {
      throw createError({ statusCode: 400, statusMessage: 'This patient has no phone number on file' })
    }
    to = toE164(target.number, target.country_code)
    if (!to) {
      throw createError({ statusCode: 400, statusMessage: 'This patient\'s phone number could not be formatted for WhatsApp' })
    }
  } else if (body.leadId) {
    // Past the 24h window a lead can only be reached with a template, and
    // the lead's thread reads strictly by lead_id -- so the row below carries
    // it, or the template went out and never appeared in their thread. The
    // number is resolved as inboxSend resolves it for a free-form reply to a
    // lead: stored as international digits with no "+", hence Loose.
    const { data: lead } = await supabase
      .from('leads')
      .select('id, phone, patient_id, full_name')
      .eq('id', body.leadId)
      .eq('account_id', teamMember.account_id)
      .is('deleted_at', null)
      .maybeSingle()
    if (!lead) throw createError({ statusCode: 404, statusMessage: 'Lead not found' })
    if (!lead.phone) throw createError({ statusCode: 400, statusMessage: 'This lead has no phone number to send to' })
    to = toE164Loose(`+${lead.phone}`, account.default_phone_country ?? 'ES')
    if (!to) throw createError({ statusCode: 400, statusMessage: "This lead's phone number could not be formatted for WhatsApp" })
    ownerPatientId = lead.patient_id
    firstName = (lead.full_name ?? '').trim().split(/\s+/)[0] || null
  } else {
    // Meta takes digits; the message is recorded under the number exactly as
    // the conversation has it (below), so it lands in the same thread.
    to = (body.phoneNumber ?? '').replace(/\D/g, '') || null
    if (!to || to.length < 8) {
      throw createError({ statusCode: 400, statusMessage: 'That phone number could not be formatted for WhatsApp' })
    }
    const owners = await findPatientIdsByPhone(admin, teamMember.account_id, to)
    ownerPatientId = await pickInboundPatientId(admin, teamMember.account_id, to, owners)
  }

  let components: Record<string, unknown>[] = []

  // The template as Meta has it, to fill whatever this send does not name
  // (fillTemplateComponents) and to find the form button by its place.
  // Best-effort: with Meta unreachable the send goes as built, as before.
  const live = account.whatsapp_business_account_id
    ? await resolveTemplateVariant(account.whatsapp_business_account_id, account.whatsapp_access_token, body.templateName, body.templateLanguage, body.templateLanguage)
        .then((v) => (v && v.language === body.templateLanguage ? v.template : null))
        .catch(() => null)
    : null

  if (body.headerFormat === 'LOCATION' && body.location) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'location',
          location: {
            latitude: body.location.latitude,
            longitude: body.location.longitude,
            name: body.location.name,
            address: body.location.address,
          },
        },
      ],
    })
  } else if (body.headerFormat && body.templateMedia) {
    // The guide or picture the template was made with. Looked up here by the
    // template's own name rather than taken as a path from the browser, so a
    // send can only ever attach a file of this clinic's templates.
    const media = await templateMediaFile(admin, teamMember.account_id, body.templateName, body.templateLanguage)
    if (media) {
      const { data: signed } = await admin.storage.from('whatsapp-media').createSignedUrl(media.path, 60 * 60 * 24)
      if (signed?.signedUrl) {
        const key = body.headerFormat.toLowerCase()
        components.push({ type: 'header', parameters: [{ type: key, [key]: { link: signed.signedUrl, ...(key === 'document' ? { filename: media.filename } : {}) } }] })
      }
    }
  } else if (body.headerFormat && body.attachmentFileId) {
    const { data: file } = await supabase
      .from('patient_files')
      .select('storage_path')
      .eq('id', body.attachmentFileId)
      .maybeSingle()
    if (file?.storage_path) {
      const { data: signed } = await supabase.storage
        .from('patient-files')
        .createSignedUrl(file.storage_path, 60 * 60 * 24)
      if (signed?.signedUrl) {
        const key = body.headerFormat.toLowerCase()
        components.push({ type: 'header', parameters: [{ type: key, [key]: { link: signed.signedUrl } }] })
      }
    }
  }

  // Meta refuses a template with an empty slot or a missing media header as
  // "(#131008) Required parameter is missing" -- after the patient lookup,
  // as a 502 that names neither. Say which, before asking Meta at all.
  const emptySlot = (body.variables ?? []).findIndex((v) => !String(v ?? '').trim())
  if (emptySlot !== -1) {
    throw createError({ statusCode: 400, statusMessage: `Fill in {{${emptySlot + 1}}} before sending: WhatsApp refuses a template with an empty variable.` })
  }

  if (body.variables?.length) {
    components.push({ type: 'body', parameters: body.variables.map((v) => ({ type: 'text', text: v })) })
  }

  // A template made in QuiroFlow with a form button: its link ends in the
  // token of the patient's own copy of that form, made here for this send.
  // Without it Meta refuses the send outright (131008), so a template that
  // opens a form goes only to someone with a patient record to hold the copy.
  const formId = await templateForm(admin, teamMember.account_id, body.templateName, body.templateLanguage)
  let formToken: string | null = null
  // Made by this send, so its to take back if the send is refused. One the
  // patient already had may hold answers.
  let formCreated = false
  if (formId) {
    const formPatientId = body.patientId ?? ownerPatientId
    if (!formPatientId) {
      throw createError({ statusCode: 400, statusMessage: 'This template opens a form, and a form can only be sent to a patient. Add them as a patient first.' })
    }
    const { data: formPatient } = await admin
      .from('patients')
      .select('id, first_name, last_name, email, date_of_birth, address, city, postal_code, country, national_id, occupation, gender, emergency_contact, preferred_language')
      .eq('id', formPatientId)
      .eq('account_id', teamMember.account_id)
      .maybeSingle()
    const copy = formPatient ? await patientFormCopy(admin, teamMember.account_id, formPatient, formId) : null
    formToken = copy?.token ?? null
    formCreated = copy?.created ?? false
    if (!formToken) throw createError({ statusCode: 400, statusMessage: 'The form this template opens could not be prepared for this patient.' })
    // Where the form button sits among the template's buttons; an older
    // template made with the form button alone has it first.
    const index = Math.max(0, formButtonIndex(live))
    components.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: formToken }] })
  }

  // Whatever else the template needs -- a heading, its file or place, a
  // link's end, a code -- from what the creator kept with it.
  const filled = await fillTemplateComponents(admin, teamMember.account_id, live, components, { firstName, phone: to })
  components = filled.components
  const discardForm = async () => {
    if (formToken && formCreated) await admin.from('patient_docs').delete().eq('public_token', formToken).eq('account_id', teamMember.account_id)
  }
  if (!components.some((c) => c.type === 'header') && (filled.missing.some((m) => m.startsWith('header')) || (!live && body.headerFormat))) {
    await discardForm()
    const format = (live?.components?.find((c: any) => c.type === 'HEADER')?.format ?? body.headerFormat ?? '').toUpperCase()
    throw createError({
      statusCode: 400,
      statusMessage: format === 'LOCATION' ? 'This template needs a location.' : format === 'TEXT' ? 'This template needs its heading filled.' : `This template needs a ${format.toLowerCase()} attached.`,
    })
  }
  if (filled.missing.length) {
    await discardForm()
    throw createError({ statusCode: 400, statusMessage: `This template has a part QuiroFlow cannot fill (${filled.missing.join(', ')}). Edit it in Settings > Messages.` })
  }

  const url: string = `${useRuntimeConfig().metaGraphBaseUrl}/${account.whatsapp_phone_number_id}/messages`
  let wamid: string | null = null
  try {
    const response = await $fetch<{ messages?: { id: string }[] }>(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
      body: {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: { name: body.templateName, language: { code: body.templateLanguage }, components },
      },
    })
    // Meta's own message ID -- the only way to later correlate a delivery
    // status or a reply (via the webhook) back to this specific send.
    wamid = response?.messages?.[0]?.id ?? null
  } catch (err: any) {
    // The copy made for a send that never went out would sit on their record
    // as a form they were sent.
    await discardForm()
    await noteRefusedWhatsAppSend(account.whatsapp_phone_number_id, err)
    // error_data.details is where Meta says WHICH parameter; the message
    // alone is a category ("Required parameter is missing").
    const metaMessage = err?.data?.error?.message
    const metaDetails = err?.data?.error?.error_data?.details
    throw createError({
      statusCode: 502,
      statusMessage: metaMessage ? (metaDetails ? `${metaMessage}: ${metaDetails}` : metaMessage) : 'WhatsApp send failed',
    })
  }

  if (formToken) await recordDocSends(admin, { accountId: teamMember.account_id, tokens: [formToken], channel: 'whatsapp', to, sentBy: teamMember.id })

  const purpose =
    body.templateName === account.whatsapp_confirmation_template_name
      ? 'confirmation'
      : body.templateName === account.whatsapp_reminder_template_name
        ? 'reminder'
        : body.templateName === account.whatsapp_recall_template_name
          ? 'recall'
          : 'other'

  await Promise.all([
    // The contact log belongs to a patient; a bare number has none yet.
    body.patientId && supabase.from('contact_log').insert({
      account_id: teamMember.account_id,
      patient_id: body.patientId,
      appointment_id: body.appointmentId ?? null,
      action: 'sent_whatsapp',
      note: `Template: ${body.templateName}${body.variables?.length ? ` (${body.variables.join(', ')})` : ''}`,
      created_by: teamMember.id,
    }),
    supabase.from('whatsapp_messages').insert({
      account_id: teamMember.account_id,
      patient_id: body.patientId ?? ownerPatientId,
      lead_id: body.patientId ? null : (body.leadId ?? null),
      appointment_id: body.appointmentId ?? null,
      phone_number: body.patientId || body.leadId ? to : body.phoneNumber,
      wamid,
      purpose,
      template_name: body.templateName,
      // Somebody of the clinic chose this template for this person: they are
      // speaking, and the receptionist leaves the answer to them
      // (autoReplyHeldBack). A "Sí" to the desk's "proponer_cita" was answered
      // by the receptionist with two other times (10 Dec 2026). The bulk
      // sender is a list, like a campaign, and stays unmarked.
      origin: body.bulk ? null : 'team',
      status: 'sent',
    }),
  ])

  // Reminder counts the same as confirmation here: both templates carry the
  // Confirmar/Cambiar/Cancelar buttons, so a hand-sent reminder has to mark
  // the appointment too, or it shows as neither confirmed nor awaiting a
  // reply. Skip if already confirmed or marked to change, so a nudge
  // doesn't undo that.
  if ((purpose === 'confirmation' || purpose === 'reminder') && body.appointmentId) {
    const { data: current } = await supabase.from('appointments').select('confirmation_status').eq('id', body.appointmentId).maybeSingle()
    if (!current || !isAnswered(current)) {
      await supabase.from('appointments').update({ confirmation_status: 'pending' }).eq('id', body.appointmentId)
    }
  }

  return { success: true }
})
