import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { toE164Loose } from '~/utils/phone'
import { isUsNumber, plainSmsText, smsSegments } from '~/utils/smsText'
import { OPTED_OUT_CODES, sendTwilioSms, twilioConfigured } from './twilioSms'

// Who may be texted, and the one way a text leaves.
//
// A text goes out only when all of these hold: the clinic has an active
// number, the phone is a US or Canadian one, that phone has not answered
// STOP, and their record allows texts (patients.sms_consent_at: agreed to, or
// set by default, 20261230193000) -- or, for a person at the desk answering,
// they texted the clinic themselves.

type Client = SupabaseClient<Database>

/** The clinic's own number, when it can send from it. */
export async function activeSmsNumber(supabase: Client, accountId: string): Promise<string | null> {
  if (!twilioConfigured()) return null
  const { data } = await supabase.from('sms_connections').select('phone_number, status').eq('account_id', accountId).maybeSingle()
  return data?.status === 'active' ? data.phone_number : null
}

/** Whether this phone answered STOP to this clinic. Unreadable counts as yes: a text too few beats one after a STOP. */
export async function hasOptedOut(supabase: Client, accountId: string, digits: string): Promise<boolean> {
  const { data, error } = await supabase.from('sms_opt_outs').select('phone_number').eq('account_id', accountId).eq('phone_number', digits).limit(1)
  return Boolean(error) || (data?.length ?? 0) > 0
}

export async function recordOptOut(supabase: Client, accountId: string, digits: string, source: 'reply' | 'carrier'): Promise<void> {
  // The first one stands: when they stopped is the date that matters.
  const { error } = await supabase.from('sms_opt_outs').upsert({ account_id: accountId, phone_number: digits, source }, { onConflict: 'account_id,phone_number', ignoreDuplicates: true })
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not record the opt-out' })
}

/** The phone a patient is texted at: digits, no "+". Null when none of theirs is a US number. */
export async function patientSmsPhone(supabase: Client, patientId: string): Promise<string | null> {
  const { data } = await supabase.from('patient_contact_numbers').select('number, country_code, is_whatsapp').eq('patient_id', patientId).order('created_at')
  // Marked first, as the other senders choose; then in the order they were added.
  for (const n of [...(data ?? [])].sort((a, b) => Number(b.is_whatsapp) - Number(a.is_whatsapp))) {
    const digits = toE164Loose(n.number, n.country_code)
    if (digits && isUsNumber(digits)) return digits
  }
  return null
}

/** Where an automatic text to this patient would go, or null when it may not: no number, STOP, or their record does not allow texts. */
export async function automaticSmsPhone(supabase: Client, accountId: string, patientId: string): Promise<{ from: string; to: string } | null> {
  const from = await activeSmsNumber(supabase, accountId)
  if (!from) return null
  const { data: patient } = await supabase.from('patients').select('sms_consent_at').eq('id', patientId).eq('account_id', accountId).maybeSingle()
  if (!patient?.sms_consent_at) return null
  const to = await patientSmsPhone(supabase, patientId)
  if (!to || (await hasOptedOut(supabase, accountId, to))) return null
  return { from, to }
}

export interface OutgoingSms {
  accountId: string
  /** The clinic's number, with its "+" (activeSmsNumber). */
  from: string
  /** Digits, no "+". */
  to: string
  text: string
  patientId?: string | null
  leadId?: string | null
  appointmentId?: string | null
  purpose?: string | null
  /** Written and sent by the AI receptionist. */
  sentByAi?: boolean
}

/**
 * Sends a text and files it in the conversation. The caller has already asked
 * whether this phone may be texted. A phone the network says has stopped us
 * is recorded as stopped.
 */
export async function sendSms(supabase: Client, sms: OutgoingSms): Promise<{ sent: boolean; optedOut: boolean; messageId: string | null }> {
  const body = plainSmsText(sms.text)
  const result = await sendTwilioSms({ from: sms.from, to: `+${sms.to}`, body })
  const sent = Boolean(result.sid) && !result.errorCode
  const optedOut = OPTED_OUT_CODES.has(result.errorCode ?? '')
  if (optedOut) await recordOptOut(supabase, sms.accountId, sms.to, 'carrier')
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .insert({
      account_id: sms.accountId,
      patient_id: sms.patientId ?? null,
      lead_id: sms.leadId ?? null,
      appointment_id: sms.appointmentId ?? null,
      phone_number: sms.to,
      channel: 'sms',
      direction: 'outbound',
      wamid: result.sid,
      purpose: sms.purpose ?? null,
      ...(sms.sentByAi ? { sent_by_ai: true } : {}),
      body_preview: body,
      status: sent ? 'sent' : 'failed',
      error_code: result.errorCode,
      error_message: result.errorMessage,
      sms_segments: result.segments ?? smsSegments(body),
    })
    .select('id')
    .maybeSingle()
  // It has gone, so it is not an error to whoever sent it; but it is missing
  // from the conversation and from the month's count.
  if (error) console.error(`[sms] could not store message ${result.sid ?? '(not sent)'} of account ${sms.accountId}: ${error.message}`)
  return { sent, optedOut, messageId: data?.id ?? null }
}

/**
 * The receptionist's answer, to the number they texted from. Held to what a
 * person's text is (api/sms/send.post.ts), except that nobody is texted who
 * has not texted first. Throws when it does not go out: the caller keeps the
 * draft and tells a person.
 */
export async function sendReceptionistSms(supabase: Client, accountId: string, who: { patientId: string } | { leadId: string }, text: string): Promise<void> {
  const patientId = 'patientId' in who ? who.patientId : null
  const leadId = 'leadId' in who ? who.leadId : null
  if (patientId) {
    const { data: patient } = await supabase.from('patients').select('is_minor, do_not_contact').eq('id', patientId).eq('account_id', accountId).maybeSingle()
    if (!patient) throw new Error('patient not found')
    if (patient.do_not_contact) throw new Error('this patient is marked "do not contact"')
    if (patient.is_minor) throw new Error('this patient is under age: write to their guardian')
  }
  const theirs = supabase.from('whatsapp_messages').select('phone_number').eq('account_id', accountId).eq('channel', 'sms').eq('direction', 'inbound')
  const { data: wrote } = await (patientId ? theirs.eq('patient_id', patientId) : theirs.eq('lead_id', leadId!)).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const to = wrote?.phone_number
  if (!to || !isUsNumber(to)) throw new Error('there is no US mobile number to text')
  if (await hasOptedOut(supabase, accountId, to)) throw new Error('this person replied STOP')
  const from = await activeSmsNumber(supabase, accountId)
  if (!from) throw new Error('text messages are not switched on for this clinic')
  const result = await sendSms(supabase, { accountId, from, to, text, patientId, leadId, sentByAi: true })
  if (result.optedOut) throw new Error('this person replied STOP')
  if (!result.sent) throw new Error('the text could not be sent')
}
