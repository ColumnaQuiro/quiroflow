import { sendInstagramText, instagramWindowOpen } from '~/server/utils/instagramSend'
import { clearLeadHandover } from '~/server/utils/inboxSend'
import { storedMessageText } from '~/server/utils/storedMessageText'

// Replying to an Instagram DM from the Inbox.
//
// Its own route rather than a branch in whatsapp/inbox-send. That route's
// whole body is phone numbers -- E.164 formatting, patient contact numbers,
// lead phones, templates for outside the window -- and none of it means
// anything here. Instagram has no templates and no phone: a recipient is an
// IGSID, and outside the 24h window there is no approved-template escape
// hatch, only a refusal.
//
// What it does share is the message row, so the Inbox reads both channels
// from one table and the thread interleaves correctly.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ recipientId?: string; leadId?: string; text?: string }>(event)

  let leadId = body?.leadId?.trim()
  let recipientId = body?.recipientId?.trim()
  const text = body?.text?.trim()
  if (!recipientId && !leadId) throw createError({ statusCode: 400, statusMessage: 'recipientId or leadId is required' })
  if (!text) throw createError({ statusCode: 400, statusMessage: 'text is required' })

  const { supabase, teamMember } = await requirePermission(event, 'inbox_access')

  // A DM from somebody with no patient record shows in the Inbox as their
  // LEAD conversation, not as a plain message thread -- that is what becoming
  // a lead does -- and the lead composer knows the lead, not the IGSID. It is
  // stored as external_id, put there when the lead was made from the DM.
  if (!recipientId && leadId) {
    const { data: lead } = await supabase
      .from('leads')
      .select('external_id')
      .eq('id', leadId)
      .eq('account_id', teamMember.account_id)
      .eq('external_source', 'instagram')
      .is('deleted_at', null)
      .maybeSingle()
    if (!lead?.external_id) {
      throw createError({ statusCode: 400, statusMessage: 'That lead did not come from Instagram, so there is no account to reply to.' })
    }
    recipientId = lead.external_id
  }
  if (!recipientId) throw createError({ statusCode: 400, statusMessage: 'recipientId is required' })

  // The other way round: addressed by IGSID alone, as the Inbox composers
  // did, the reply still belongs to the lead every inbound DM from that IGSID
  // is filed under (instagramWebhook.ts -> leadForInstagramSender). Without
  // it the row has no lead_id, the lead's thread -- which reads by lead_id --
  // never shows it, and the Inbox draws it as a second, separate "Instagram
  // user" chat beside the real one. That is what happened on 21 Nov 2026: a
  // practitioner answered a lead from Instagram and the answer landed in a
  // chat of its own. Resolved here rather than only in the callers because
  // installed app builds keep sending recipientId alone until they update.
  if (!leadId) {
    const { data: lead } = await supabase
      .from('leads')
      .select('id')
      .eq('account_id', teamMember.account_id)
      .eq('external_source', 'instagram')
      .eq('external_id', recipientId)
      .is('deleted_at', null)
      .maybeSingle()
    leadId = lead?.id
  }

  const { data: account } = await supabase
    .from('accounts')
    .select('id, instagram_user_id, instagram_access_token')
    .eq('id', teamMember.account_id)
    .maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)
  if (!account?.instagram_user_id || !account?.instagram_access_token) {
    throw createError({ statusCode: 400, statusMessage: 'Instagram is not connected. Connect it in Settings > Instagram & Messenger.' })
  }

  // The window is checked here rather than left to Meta because the refusal
  // is worth explaining. Instagram's own error for this is a numeric code,
  // and somebody who has just typed a reply deserves to be told why it
  // cannot go rather than shown it.
  const { data: lastInbound } = await supabase
    .from('whatsapp_messages')
    .select('created_at')
    .eq('account_id', teamMember.account_id)
    .eq('external_contact_id', recipientId)
    .eq('direction', 'inbound')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!instagramWindowOpen(lastInbound?.created_at ?? null)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'More than 24 hours since they last wrote, so Instagram will not deliver a reply. They have to message again first.',
    })
  }

  let messageId: string | null = null
  try {
    messageId = await sendInstagramText(
      { instagram_user_id: account.instagram_user_id, instagram_access_token: account.instagram_access_token },
      recipientId,
      text,
    )
  } catch (err: any) {
    // Meta's message names the actual problem -- an expired token, a
    // recipient who blocked the account -- and replacing it with "send
    // failed" costs whoever has to fix it the only clue they had.
    const detail = err?.data?.error?.message ?? err?.message ?? 'Unknown error'
    console.error('[instagram/send] failed:', detail)
    throw createError({ statusCode: 502, statusMessage: `Instagram refused the message: ${detail}` })
  }

  // Recorded only after Meta accepted it. A row written first and a send that
  // failed afterwards is a thread showing a reply the person never received.
  const { error: insertError } = await supabase.from('whatsapp_messages').insert({
    account_id: teamMember.account_id,
    // Carried so the reply appears in the lead's own thread, which reads
    // messages by lead_id -- without it the answer vanishes from the
    // conversation it was written in.
    lead_id: leadId ?? null,
    channel: 'instagram',
    direction: 'outbound',
    status: 'sent',
    wamid: messageId,
    external_contact_id: recipientId,
    body_preview: storedMessageText(text),
  })
  if (insertError?.code === '23505' && messageId) {
    // Meta's echo of this very message got here first and was stored as
    // written in the Instagram app (instagramWebhook.ts, storeInstagramEcho).
    // It was written here: take the row back, so the thread does not label
    // an Inbox reply "From Instagram".
    await supabase
      .from('whatsapp_messages')
      .update({ origin: null, lead_id: leadId ?? null })
      .eq('account_id', teamMember.account_id)
      .eq('wamid', messageId)
  } else if (insertError) {
    // Sent all the same, so not an error to the person who sent it -- but a
    // reply missing from the thread is worth a line somebody can find.
    console.error(`[instagram/send] sent ${messageId ?? '(no id)'} but could not record it: ${insertError.message}`)
  }
  // A person answered: a handover on this lead is resolved (inboxSend.ts).
  if (leadId) await clearLeadHandover(supabase, teamMember.account_id, leadId)

  return { ok: true, messageId }
})
