import { withMessagingTokens } from '~/server/utils/accountSecrets'
import { storedMessageText } from '~/server/utils/storedMessageText'

// Sending an Instagram DM as the clinic.
//
// Its own file rather than a branch inside whatsappSend.ts: the two look
// similar from a distance and are not the same API. Instagram uses the
// `recipient`/`message` envelope borrowed from Messenger, has no templates,
// and identifies people by IGSID rather than phone number. Folding them
// together would mean a function whose every line is an if.
//
// It is sent THROUGH THE PAGE: POST /me/messages with the Page token, which
// is Instagram messaging with Facebook Login. /{ig-user-id}/messages is the
// other flavour (Instagram Login, on graph.instagram.com), and Meta answers
// it here with "Unsupported post request. Object with ID ... does not
// support this operation" -- which is what every reply got until 28 Oct
// 2026, the first time one was sent through the platform app.

// Read per call from runtime config (NUXT_META_GRAPH_BASE_URL), never a
// constant: tests point it at a local stub, and a hard-coded host kept every
// send made from here out of reach of the e2e suite.
const graphBase = (): string => useRuntimeConfig().metaGraphBaseUrl

export interface InstagramAccount {
  instagram_user_id: string
  instagram_access_token: string
}

/**
 * Instagram's messaging window.
 *
 * 24 hours since the person last wrote, the same as WhatsApp's -- and the
 * same consequence, that a reply after it is refused. Kept separate from
 * isWithin24hWindow rather than shared, because they are the same number by
 * coincidence of policy and either platform could change theirs without the
 * other.
 */
export function instagramWindowOpen(lastInboundAt: string | null): boolean {
  if (!lastInboundAt) return false
  return Date.now() - new Date(lastInboundAt).getTime() < 24 * 60 * 60 * 1000
}

/**
 * Sends a text DM. Returns Instagram's message id, which is stored the same
 * way a wamid is so a delivery callback can find the row again.
 */
export async function sendInstagramText(account: InstagramAccount, recipientId: string, text: string): Promise<string | null> {
  // /me is the Page the token belongs to, so no Page id needs storing: the
  // token saved at connect time already names it.
  const response = await $fetch<{ message_id?: string }>(`${graphBase()}/me/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${account.instagram_access_token}` },
    body: {
      recipient: { id: recipientId },
      message: { text },
    },
  })
  return response.message_id ?? null
}

/**
 * Replies to a lead who wrote on Instagram, as the receptionist: the same
 * send the Inbox composer makes (server/api/instagram/send.post.ts), from a
 * service client and with no team member, recorded as sent by the AI.
 *
 * Until 5 Dec 2026 a lead's Instagram reply only ever became a draft. Two
 * leads who asked for a visit on a Friday -- one at 1:09, one at 19:30 --
 * had a correct draft each (the price, two times) and nobody sent either,
 * so both went the whole day without an answer.
 *
 * Throws when it cannot go: not connected, outside the 24-hour window, or
 * refused by Meta. The caller leaves the draft for a person then.
 */
export async function sendInstagramToLead(supabase: any, accountId: string, leadId: string, text: string, opts: { sentByAi?: boolean } = {}): Promise<string | null> {
  const { data: lead } = await supabase
    .from('leads')
    .select('external_id, patient_id')
    .eq('id', leadId)
    .eq('account_id', accountId)
    .eq('external_source', 'instagram')
    .is('deleted_at', null)
    .maybeSingle()
  const igsid = lead?.external_id as string | undefined
  if (!igsid) throw createError({ statusCode: 400, statusMessage: 'That lead did not come from Instagram, so there is no account to reply to.' })

  const { data: account } = await supabase.from('accounts').select('id, instagram_user_id, instagram_access_token').eq('id', accountId).maybeSingle()
  await withMessagingTokens(accountId, account)
  if (!account?.instagram_user_id || !account?.instagram_access_token) {
    throw createError({ statusCode: 400, statusMessage: 'Instagram is not connected. Connect it in Settings > Instagram & Messenger.' })
  }

  const { data: lastInbound } = await supabase
    .from('whatsapp_messages')
    .select('created_at')
    .eq('account_id', accountId)
    .eq('external_contact_id', igsid)
    .eq('direction', 'inbound')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!instagramWindowOpen(lastInbound?.created_at ?? null)) {
    throw createError({ statusCode: 400, statusMessage: 'More than 24 hours since they last wrote, so Instagram will not deliver a reply.' })
  }

  let messageId: string | null = null
  try {
    messageId = await sendInstagramText({ instagram_user_id: account.instagram_user_id, instagram_access_token: account.instagram_access_token }, igsid, text)
  } catch (err: any) {
    const detail = err?.data?.error?.message ?? err?.message ?? 'Unknown error'
    console.error('[instagram/send] the receptionist reply failed:', detail)
    throw createError({ statusCode: 502, statusMessage: `Instagram refused the message: ${detail}` })
  }

  // Recorded only after Meta accepted it, as the Inbox's own send does.
  await supabase.from('whatsapp_messages').insert({
    account_id: accountId,
    lead_id: leadId,
    patient_id: lead?.patient_id ?? null,
    channel: 'instagram',
    direction: 'outbound',
    status: 'sent',
    wamid: messageId,
    external_contact_id: igsid,
    body_preview: storedMessageText(text),
    ...(opts.sentByAi ? { sent_by_ai: true } : {}),
  })
  return messageId
}
