import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { isWithin24hWindow, sendWhatsAppTyping } from '~/server/utils/whatsappSend'

// "Typing…" on the patient's phone while somebody answers them in the app's
// Inbox. Tied by WhatsApp to the message being answered, which it also marks
// as read (sendWhatsAppTyping): asked for only once a person has started
// writing, so the blue ticks still mean somebody is on it.
//
// Never worth an error on screen: with nothing to answer, or a refusal from
// Meta, it says so in the response and the person goes on writing.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ messageId?: string }>(event)
  if (!body?.messageId) throw createError({ statusCode: 400, statusMessage: 'messageId is required' })

  const { supabase, teamMember } = await requireAnyPermission(event, ['inbox_access', 'leads_access', 'communication_config'])
  const { data: message } = await supabase
    .from('whatsapp_messages')
    .select('wamid, channel, direction, created_at, patient_id, lead_id')
    .eq('id', body.messageId)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  if (!message) throw createError({ statusCode: 404, statusMessage: 'Message not found' })
  if (message.patient_id || !message.lead_id) await requirePermission(event, 'inbox_access')
  if (!message.wamid || message.channel !== 'whatsapp' || message.direction !== 'inbound' || !isWithin24hWindow(message.created_at)) return { shown: false }

  const { data: account } = await serverSupabaseServiceRole<Database>(event)
    .from('accounts')
    .select('id, whatsapp_phone_number_id, whatsapp_access_token')
    .eq('id', teamMember.account_id)
    .maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)
  if (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token) return { shown: false }

  try {
    await sendWhatsAppTyping({ whatsapp_phone_number_id: account.whatsapp_phone_number_id, whatsapp_access_token: account.whatsapp_access_token }, message.wamid)
    return { shown: true }
  } catch (err) {
    console.warn('[whatsapp] typing indicator refused:', (err as { data?: { error?: { message?: string } } })?.data?.error?.message ?? (err as Error)?.message)
    return { shown: false }
  }
})
