import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { notifyInboxTeamMembers } from '~/server/utils/pushNotifications'
import { recordOptOut, sendSms } from '~/server/utils/smsSend'
import { downloadTwilioMedia, readTwilioRequest, smsConnectionByNumber } from '~/server/utils/twilioSms'
import { findLeadIdByPhone, findPatientIdsByPhone, pickInboundPatientId } from '~/server/utils/whatsappOwner'
import { receptionistDraftsFor } from '~/server/utils/receptionist'
import { leadForWhatsAppSender } from '~/server/utils/whatsappLeads'
import { extensionForMimeType } from '~/server/utils/whatsappSend'
import { helpSms, smsKeyword, smsSegments } from '~/utils/smsText'

// A text somebody sent to a clinic's number. Set as the number's incoming
// message webhook in Twilio: POST https://app.quiroflow.com/api/sms/webhook
//
// It is filed in the Inbox and a person is told, always. A text never changes
// an appointment by itself: "CANCEL" is one of the words that mean "no more
// texts", so it cannot also mean the visit, and whoever reads it decides.
const MAX_MEDIA = 5

export default defineEventHandler(async (event) => {
  const params = await readTwilioRequest(event, '/api/sms/webhook')
  setHeader(event, 'content-type', 'text/xml')
  // Nothing for Twilio to answer with: our own texts are sent apart, so that
  // each is stored and counted.
  const done = '<Response></Response>'

  const from = (params.From ?? '').replace(/\D/g, '')
  const connection = await smsConnectionByNumber(event, params.To ?? '')
  if (!connection || !from || !params.MessageSid) return done
  const accountId = connection.account_id
  const supabase = serverSupabaseServiceRole<Database>(event)

  const text = (params.Body ?? '').trim()
  const keyword = smsKeyword(text)
  // Before anything else can go wrong: this is the one thing that must not be lost.
  if (keyword === 'stop') await recordOptOut(supabase, accountId, from, 'reply')
  if (keyword === 'start') {
    const { error } = await supabase.from('sms_opt_outs').delete().eq('account_id', accountId).eq('phone_number', from)
    if (error) throw createError({ statusCode: 500, statusMessage: 'Could not record the opt-in' })
  }

  const patientId = await pickInboundPatientId(supabase, accountId, from, await findPatientIdsByPhone(supabase, accountId, from))
  let leadId = patientId ? null : await findLeadIdByPhone(supabase, accountId, from, 'US')
  const answers = await receptionistDraftsFor(supabase, accountId)
  // A stranger the receptionist will answer becomes a lead, as on WhatsApp: it
  // answers per lead. STOP, START and HELP are not an enquiry.
  if (!patientId && !leadId && !keyword && answers) leadId = await leadForWhatsAppSender(supabase, accountId, from, null, null, 'sms')

  const row = {
    account_id: accountId,
    patient_id: patientId,
    lead_id: leadId,
    phone_number: from,
    channel: 'sms',
    direction: 'inbound',
    status: 'received',
  }
  const files = await receiveMedia(supabase, accountId, params)
  const { error } = await supabase.from('whatsapp_messages').insert({
    ...row,
    wamid: params.MessageSid,
    body_preview: text || (files.length ? null : '(empty message)'),
    sms_segments: Number(params.NumSegments) || smsSegments(text) || 1,
    ...files[0],
  })
  // Twilio sent it twice: everything below already happened.
  if (error?.code === '23505') return done
  if (error) {
    console.error(`[sms] could not store inbound message ${params.MessageSid} for account ${accountId}: ${error.message}`)
    throw createError({ statusCode: 500, statusMessage: 'Could not store the message' })
  }
  // The rest of the photos, a bubble each. Part of the same text, so they add nothing to the count.
  for (const [i, file] of files.slice(1).entries()) {
    await supabase.from('whatsapp_messages').insert({ ...row, wamid: `${params.MessageSid}:${i + 1}`, sms_segments: 0, ...file })
  }

  let senderName = params.From ?? from
  if (patientId) {
    const { data: patient } = await supabase.from('patients').select('first_name, last_name').eq('id', patientId).maybeSingle()
    if (patient) senderName = `${patient.first_name} ${patient.last_name ?? ''}`.trim()
  } else if (leadId) {
    const { data: lead } = await supabase.from('leads').select('full_name').eq('id', leadId).maybeSingle()
    if (lead?.full_name) senderName = lead.full_name
    await supabase.from('lead_events').insert({ account_id: accountId, lead_id: leadId, kind: 'conversation', title: 'Replied', detail: text.slice(0, 500) || null })
    // Nobody is going to draft an answer: a lead it was handling is a person's now.
    if (!answers) await supabase.from('leads').update({ ai_state: 'needs_human' }).eq('id', leadId).eq('ai_state', 'handling')
  }
  await notifyInboxTeamMembers(supabase, accountId, senderName, text || 'SMS', {
    // What the app opens the Inbox for; the released versions know this one.
    type: 'whatsapp_message',
    key: patientId ?? (leadId ? `lead:${leadId}` : from),
  })

  if (keyword === 'help' && connection.status === 'active') {
    const { data: clinic } = await supabase.from('clinics').select('name, phone').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle()
    await sendSms(supabase, {
      accountId,
      from: connection.phone_number,
      to: from,
      text: helpSms({ name: clinic?.name ?? connection.accounts?.name ?? '', phone: clinic?.phone ?? null }),
      patientId,
      leadId,
    })
  }
  return done
})

/** Photos and files, kept with the Inbox's others. One that cannot be fetched is still shown as having arrived. */
async function receiveMedia(supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>, accountId: string, params: Record<string, string>) {
  const files: { media_type: string; media_storage_path?: string; media_mime_type?: string; body_preview?: string }[] = []
  for (let i = 0; i < Math.min(Number(params.NumMedia) || 0, MAX_MEDIA); i++) {
    const declared = params[`MediaContentType${i}`] ?? ''
    const kind = (mime: string) => (['image', 'video', 'audio'].includes(mime.split('/')[0]!) ? mime.split('/')[0]! : 'document')
    try {
      const { buffer, mimeType } = await downloadTwilioMedia(params[`MediaUrl${i}`] ?? '')
      const path = `${accountId}/${params.MessageSid}-${i}.${extensionForMimeType(mimeType)}`
      const { error } = await supabase.storage.from('whatsapp-media').upload(path, buffer, { contentType: mimeType, upsert: true })
      if (error) throw error
      files.push({ media_type: kind(mimeType), media_storage_path: path, media_mime_type: mimeType })
    } catch (err) {
      console.error(`[sms] could not keep file ${i} of ${params.MessageSid}:`, (err as Error)?.message ?? err)
      files.push({ media_type: kind(declared), ...(params.Body?.trim() ? {} : { body_preview: '(media download failed)' }) })
    }
  }
  return files
}
