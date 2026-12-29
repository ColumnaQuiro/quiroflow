import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { recordOptOut } from '~/server/utils/smsSend'
import { OPTED_OUT_CODES, readTwilioRequest, smsConnectionByNumber } from '~/server/utils/twilioSms'

// What became of a text we sent (the StatusCallback of every send). Twilio
// takes a text before the phone network has seen it, so a wrong number, or a
// phone that said STOP, is only known here.
const STATUS: Record<string, string> = { sent: 'sent', delivered: 'delivered', undelivered: 'failed', failed: 'failed' }

// The reasons a person at the desk can do something about, in words. The
// Inbox shows them under the message.
const REASONS: Record<string, string> = {
  '21610': 'This phone replied STOP, so it cannot be texted',
  '30630': 'This phone replied STOP, so it cannot be texted',
  '30003': 'The phone is switched off or out of coverage',
  '30005': 'This number does not exist',
  '30006': 'This number is a landline, or cannot receive texts',
  '30007': 'The phone company blocked the message',
}

export default defineEventHandler(async (event) => {
  const params = await readTwilioRequest(event, '/api/sms/status')
  const status = STATUS[params.MessageStatus ?? '']
  const connection = await smsConnectionByNumber(event, params.From ?? '')
  // queued, sending; or a number no clinic has any more.
  if (!status || !params.MessageSid || !connection) return ''

  const supabase = serverSupabaseServiceRole<Database>(event)
  const code = status === 'failed' ? (params.ErrorCode ?? null) : null
  if (code && OPTED_OUT_CODES.has(code)) {
    const digits = (params.To ?? '').replace(/\D/g, '')
    if (digits) await recordOptOut(supabase, connection.account_id, digits, 'carrier')
  }
  // Forward only, and held for a moment when it beats the row it is about, as
  // WhatsApp's are (20261003134857_whatsapp_status_before_its_message.sql).
  const { error } = await supabase.rpc('record_whatsapp_status', {
    p_account_id: connection.account_id,
    p_wamid: params.MessageSid,
    p_status: status,
    p_error_code: code,
    p_error_message: code ? (REASONS[code] ?? 'The text was not delivered') : null,
  })
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not record the status' })
  return ''
})
