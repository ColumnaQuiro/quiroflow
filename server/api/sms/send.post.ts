import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { toE164Loose, whatsappDigits } from '~/utils/phone'
import { isUsNumber } from '~/utils/smsText'
import { activeSmsNumber, hasOptedOut, patientSmsPhone, sendSms } from '~/server/utils/smsSend'

// A text written by a person at the desk, from the Inbox.
//
// SMS has no 24-hour window: what decides is whether this person may be
// texted at all. They agreed to it, or they texted the clinic themselves,
// and they have not replied STOP since.
const MAX_TEXT = 1000

export default defineEventHandler(async (event) => {
  const body = await readBody<{ patientId?: string; leadId?: string; phoneNumber?: string; text?: string }>(event)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text) throw createError({ statusCode: 400, statusMessage: 'text is required' })
  if (text.length > MAX_TEXT) throw createError({ statusCode: 400, statusMessage: `Texts are limited to ${MAX_TEXT} characters` })
  if (!body.patientId && !body.leadId && !body.phoneNumber) throw createError({ statusCode: 400, statusMessage: 'patientId, leadId or phoneNumber is required' })

  // Their own session decides whose record they may write to, below.
  const { supabase, teamMember } = await requirePermission(event, 'inbox_access')
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)

  let to: string | null = null
  let agreed = false
  const leadId = body.patientId ? null : (body.leadId ?? null)
  if (body.patientId) {
    const { data: patient } = await supabase.from('patients').select('id, do_not_contact, is_minor, sms_consent_at').eq('id', body.patientId).eq('account_id', accountId).maybeSingle()
    if (!patient) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
    if (patient.do_not_contact) throw createError({ statusCode: 400, statusMessage: 'This patient has asked not to be contacted' })
    if (patient.is_minor) throw createError({ statusCode: 400, statusMessage: 'This patient is under age: write to their guardian' })
    agreed = Boolean(patient.sms_consent_at)
    to = await patientSmsPhone(service, patient.id)
  } else if (leadId) {
    const { data: lead } = await supabase.from('leads').select('id, phone').eq('id', leadId).eq('account_id', accountId).is('deleted_at', null).maybeSingle()
    if (!lead) throw createError({ statusCode: 404, statusMessage: 'Lead not found' })
    to = lead.phone ? toE164Loose(lead.phone, 'US') : null
  } else {
    to = whatsappDigits(body.phoneNumber!)
  }

  // The number they last texted from, where they have more than one.
  let theirs = service.from('whatsapp_messages').select('phone_number').eq('account_id', accountId).eq('channel', 'sms').eq('direction', 'inbound')
  theirs = body.patientId ? theirs.eq('patient_id', body.patientId) : leadId ? theirs.eq('lead_id', leadId) : theirs.eq('phone_number', to ?? '')
  const { data: wrote } = await theirs.order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (wrote?.phone_number) to = wrote.phone_number

  if (!to || !isUsNumber(to)) throw createError({ statusCode: 400, statusMessage: 'There is no US mobile number to text' })
  if (!agreed && !wrote) throw createError({ statusCode: 400, statusMessage: 'This person has not agreed to receive texts' })
  if (await hasOptedOut(service, accountId, to)) throw createError({ statusCode: 400, statusMessage: 'This person replied STOP. They can be texted again once they text START.' })
  const from = await activeSmsNumber(service, accountId)
  if (!from) throw createError({ statusCode: 400, statusMessage: 'Text messages are not switched on for this clinic' })

  const result = await sendSms(service, { accountId, from, to, text, patientId: body.patientId ?? null, leadId })
  if (result.optedOut) throw createError({ statusCode: 400, statusMessage: 'This person replied STOP. They can be texted again once they text START.' })
  if (!result.sent) throw createError({ statusCode: 502, statusMessage: 'The text could not be sent' })
  return { ok: true, messageId: result.messageId }
})
