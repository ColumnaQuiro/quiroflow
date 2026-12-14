import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { whatsappDigits } from '~/utils/phone'
import { isReactionEmoji, reactableMessage } from '~/utils/whatsappInbound'
import { isWithin24hWindow, sendWhatsAppReaction } from '~/server/utils/whatsappSend'

// The clinic reacting to a WhatsApp message from the Inbox (web, lead threads
// and the staff app): sent through the Cloud API as a real WhatsApp reaction,
// so the patient sees it on the message on their phone, and recorded on the
// row as clinic_reaction -- the same column a reaction made from the
// WhatsApp Business app lands in (storeBusinessAppEcho). An empty emoji takes
// it back.
//
// A reaction is a free-form message: only inside the 24h window, like any
// reply typed in the composer.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ messageId?: string; emoji?: string }>(event)
  const emoji = typeof body?.emoji === 'string' ? body.emoji.trim() : null
  if (!body?.messageId || emoji === null) throw createError({ statusCode: 400, statusMessage: 'messageId and emoji are required' })
  if (emoji !== '' && !isReactionEmoji(emoji)) throw createError({ statusCode: 400, statusMessage: 'A reaction is one emoji' })

  // Somebody who answers leads but not the Inbox reacts in a lead's thread;
  // a patient's message needs the Inbox, as a reply to it would.
  const { supabase, teamMember } = await requireAnyPermission(event, ['inbox_access', 'leads_access', 'communication_config'])
  const { data: message } = await supabase
    .from('whatsapp_messages')
    .select('id, account_id, wamid, phone_number, channel, status, body_preview, media_type, created_at, patient_id, lead_id, clinic_reaction')
    .eq('id', body.messageId)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  if (!message) throw createError({ statusCode: 404, statusMessage: 'Message not found' })
  if (message.patient_id || !message.lead_id) await requirePermission(event, 'inbox_access')
  if (!message.wamid || !message.phone_number || !reactableMessage(message)) {
    throw createError({ statusCode: 400, statusMessage: 'This message cannot be reacted to on WhatsApp' })
  }
  if ((message.clinic_reaction ?? '') === emoji) return { success: true, reaction: emoji || null }

  const to = whatsappDigits(message.phone_number)
  const { data: lastInbound } = await supabase
    .from('whatsapp_messages')
    .select('created_at')
    .eq('account_id', teamMember.account_id)
    .in('phone_number', [to, `+${to}`])
    .eq('direction', 'inbound')
    .eq('channel', 'whatsapp')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!isWithin24hWindow(lastInbound?.created_at ?? null)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'More than 24h since this patient last messaged you -- WhatsApp only allows reactions inside that window.',
    })
  }

  const { data: account } = await supabase
    .from('accounts')
    .select('id, whatsapp_phone_number_id, whatsapp_access_token')
    .eq('id', teamMember.account_id)
    .maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)
  if (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token) {
    throw createError({ statusCode: 400, statusMessage: 'WhatsApp is not connected. Connect it in Settings > Integrations.' })
  }

  try {
    await sendWhatsAppReaction(
      { whatsapp_phone_number_id: account.whatsapp_phone_number_id, whatsapp_access_token: account.whatsapp_access_token },
      to,
      message.wamid,
      emoji,
    )
  } catch (err: any) {
    const metaError = err?.data?.error
    const metaMessage = metaError ? [metaError.message, metaError.error_data?.details].filter(Boolean).join(' -- ') : null
    throw createError({ statusCode: 502, statusMessage: metaMessage ?? 'WhatsApp reaction failed' })
  }

  // Written with the service role after the guard (attributed to the caller):
  // a staff role may read the thread without an update grant on its rows.
  const admin = serverSupabaseServiceRole<Database>(event)
  await admin.from('whatsapp_messages').update({ clinic_reaction: emoji || null }).eq('id', message.id).eq('account_id', teamMember.account_id)
  return { success: true, reaction: emoji || null }
})
