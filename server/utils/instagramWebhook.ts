import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { webhookMayActOnAccount, type WebhookAuth } from '~/server/utils/whatsappWebhookAuth'
import { notifyInboxTeamMembers } from '~/server/utils/pushNotifications'
import { leadForInstagramSender } from '~/server/utils/instagramLeads'
import { refreshInstagramPhoto } from '~/server/utils/instagramPhoto'
import { personAnsweredLead } from '~/server/utils/whatsappCoexistence'
import { storedMessageText } from '~/server/utils/storedMessageText'

// Instagram DMs arriving on the shared webhook.
//
// Same endpoint and same signature check as WhatsApp -- one Meta app, one app
// secret, two products -- but a different payload: messages hang off
// entry[].messaging[] rather than entry[].changes[], the sender is an IGSID
// rather than a phone number, and there are no delivery statuses.
//
// Kept out of webhook.post.ts's loop rather than folded into it. That loop is
// built around value.metadata.phone_number_id, and every line of it would
// need an `if` to serve both.

export interface InstagramMessagingEvent {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: {
    mid?: string
    text?: string
    /** Set on the clinic's own messages echoed back to us. */
    is_echo?: boolean
    attachments?: { type?: string }[]
  }
}

interface InstagramEntry {
  id?: string
  messaging?: InstagramMessagingEvent[]
}

/**
 * Records every Instagram message in these entries.
 *
 * Returns how many events could not be verified, so the caller can answer
 * 401 and have Meta redeliver rather than dropping them silently -- the same
 * decision the WhatsApp path makes, for the same reason.
 */
export async function handleInstagramEntries(
  supabase: SupabaseClient<Database>,
  entries: InstagramEntry[],
  auth: WebhookAuth,
  rawBody: Buffer,
): Promise<{ stored: number; unverified: number }> {
  let stored = 0
  let unverified = 0
  // One log line per shared id per delivery, not one per DM in it.
  const alreadyReported = new Set<string>()
  // Whose photo to look at once every message is stored, by lead.
  const photosOf = new Map<string, () => Promise<void>>()

  for (const entry of entries) {
    for (const event of entry.messaging ?? []) {
      // The clinic's own outgoing messages come back as echoes, with sender
      // and recipient the other way round: the clinic sent it, the person
      // received it. They used to be skipped, which was right for a reply
      // written in the Inbox (already stored when it was sent) and wrong for
      // one written in the Instagram app: that reply was never stored at all,
      // the thread read as if nobody had answered, and the conversation sat
      // in "needs reply" and then "expiring" for someone who had been
      // answered (6 Dec 2026). Now both are stored once -- see
      // storeInstagramEcho.
      const isEcho = !!event.message?.is_echo
      // The person on the other side of the conversation.
      const senderId = isEcho ? event.recipient?.id : event.sender?.id
      // The clinic's Instagram account -- which clinic this is for. Taken
      // from the payload and then verified, never trusted: the same order the
      // WhatsApp path uses for phone_number_id.
      const igUserId = isEcho ? event.sender?.id : event.recipient?.id
      if (!senderId || !igUserId) continue

      // Deliberately not .maybeSingle(), for the reason the WhatsApp path
      // gives in webhook.post.ts: it returns NULL for two matching rows just
      // as it does for none, so two accounts sharing an Instagram id used to
      // land in the unknown-id skip below -- DMs stopping for BOTH clinics
      // with nothing logged. accounts_instagram_user_id_key now makes two
      // rows impossible; this stays because "impossible" is what was believed
      // before, and an index can be dropped or left out of a restore without
      // announcing itself.
      const { data: matches, error: lookupError } = await supabase
        .from('accounts')
        .select('id, instagram_user_id, instagram_access_token')
        .eq('instagram_user_id', igUserId)
        .limit(2)
      for (const match of matches ?? []) await withMessagingTokens(match.id, match)
      if (lookupError) {
        console.error(`[instagram] could not look up the account for Instagram id ${igUserId}: ${lookupError.message}`)
        continue
      }
      if (matches.length > 1) {
        if (!alreadyReported.has(igUserId)) {
          alreadyReported.add(igUserId)
          console.error(
            `[instagram] Instagram id ${igUserId} is claimed by ${matches.length} accounts (${matches.map((a) => a.id).join(', ')}). ` +
              'Dropping this DM: there is no way to tell which clinic it belongs to. Instagram DMs are DOWN for every account sharing it ' +
              'until one of them is cleared -- accounts_instagram_user_id_key should have prevented this, so check it still exists.',
          )
        }
        continue
      }
      const account = matches[0]
      // A silent skip rather than an error: an id we do not know is not ours
      // to answer for, and saying so would tell a forger which ids exist.
      if (!account) continue

      if (!(await webhookMayActOnAccount(auth, account.id, rawBody, supabase))) {
        console.error(`[instagram] rejected an unverified webhook for account ${account.id} (${auth.kind} auth).`)
        unverified++
        continue
      }

      // An attachment with no text is still a message somebody sent, and a
      // thread that silently skips it reads as if they said nothing.
      const preview = instagramPreview(event)
      if (!preview) continue

      if (isEcho) {
        if (await storeInstagramEcho(supabase, account.id, senderId, event, preview)) stored++
        continue
      }

      // Somebody asking a question on Instagram is a lead by every
      // definition this product uses, so they become one -- which is what
      // puts them on the board, in the funnel, in the dashboard's channel
      // table, and in front of the receptionist, all of which work per lead.
      //
      // Before the message is stored, so the row carries the lead from the
      // start: attaching it afterwards would leave a window where the Inbox
      // shows a message belonging to nobody.
      const leadId = await leadForInstagramSender(supabase, account.id, senderId, account.instagram_access_token)

      const { error } = await supabase.from('whatsapp_messages').insert({
        account_id: account.id,
        lead_id: leadId,
        channel: 'instagram',
        direction: 'inbound',
        status: 'received',
        // Instagram's own message id, in the column that already holds the
        // channel's id and is uniquely indexed -- so a redelivery, which Meta
        // does whenever we answer anything but 200, stores nothing twice.
        wamid: event.message?.mid ?? null,
        external_contact_id: senderId,
        body_preview: storedMessageText(preview),
      })

      // A duplicate is the expected outcome of a redelivery, not a problem:
      // the unique index did its job. Anything else is worth knowing about.
      // Either way the push below is not sent: it announces a message
      // arriving, and a redelivery used to buzz every phone on the team a
      // second time for one that already had.
      if (error) {
        if (error.code !== '23505') console.error('[instagram] could not store a message:', error.message)
        continue
      }
      stored++

      await notifyInboxTeamMembers(supabase, account.id, 'Instagram', preview.slice(0, 120), {
        channel: 'instagram',
        key: leadId ? `lead:${leadId}` : senderId,
      })
      if (leadId) photosOf.set(leadId, () => refreshInstagramPhoto(supabase, account.id, leadId, senderId, account.instagram_access_token))
    }
  }

  // Last, so a slow picture never holds up a message or its notification.
  await Promise.all([...photosOf.values()].map((refresh) => refresh()))

  return { stored, unverified }
}

/** What a message says, or what it carried when it says nothing. */
function instagramPreview(event: InstagramMessagingEvent): string {
  const text = (event.message?.text ?? '').trim()
  const attachment = event.message?.attachments?.[0]?.type
  return text || (attachment ? `(${attachment})` : '')
}

/**
 * Stores something the clinic sent to `contactId` on Instagram, as reported
 * by its echo. Returns whether a row was written.
 *
 * Every message the clinic sends is echoed, wherever it was written:
 *
 * - In the Inbox (instagram/send.post.ts): already stored under the same
 *   message id, so the lookup below, or the unique index on `wamid` if the
 *   echo and the send race, stores nothing. If the echo wins the race, the
 *   send route's own insert takes the row back as an Inbox message.
 * - In the Instagram app, on the phone or the web: stored here, marked
 *   origin 'business_app' (written outside QuiroFlow, in the channel's own
 *   app -- the thread labels it "From Instagram").
 *
 * Only for somebody who is already a lead, which everyone who has written to
 * the clinic is (leadForInstagramSender). A DM the clinic starts with anyone
 * else -- a supplier, a friend, another business -- is the clinic's own
 * Instagram, not a conversation the Inbox has, and stored without a lead it
 * would show as a chat with "Instagram user". No lead is created for it,
 * no push is sent and the receptionist is not woken: the clinic wrote it.
 *
 * Writing to a lead from the app IS a person taking over, exactly as writing
 * from the WhatsApp Business app is: the receptionist stops handling the
 * lead, or a handover waiting for a person is resolved (personAnsweredLead).
 */
export async function storeInstagramEcho(
  supabase: SupabaseClient<Database>,
  accountId: string,
  contactId: string,
  event: InstagramMessagingEvent,
  preview: string,
): Promise<boolean> {
  const mid = event.message?.mid
  if (!mid) return false

  const { data: existing } = await supabase.from('whatsapp_messages').select('id').eq('wamid', mid).limit(1).maybeSingle()
  if (existing) return false

  const { data: lead } = await supabase
    .from('leads')
    .select('id')
    .eq('account_id', accountId)
    .eq('external_source', 'instagram')
    .eq('external_id', contactId)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle()
  if (!lead) return false

  const { error } = await supabase.from('whatsapp_messages').insert({
    account_id: accountId,
    lead_id: lead.id,
    channel: 'instagram',
    direction: 'outbound',
    status: 'sent',
    sent_by_ai: false,
    origin: 'business_app',
    wamid: mid,
    external_contact_id: contactId,
    body_preview: storedMessageText(preview),
    // When it was sent, not when Meta told us: a redelivery can come hours
    // later, and the thread is ordered by this.
    ...(sentAt(event.timestamp) ? { created_at: sentAt(event.timestamp)! } : {}),
  })
  if (error) {
    // 23505: the Inbox stored it first, between the lookup and here.
    if (error.code !== '23505') console.error(`[instagram] could not store a message the clinic sent (${mid}) for account ${accountId}: ${error.message}`)
    return false
  }

  await personAnsweredLead(supabase, accountId, lead.id, 'Replied from the Instagram app')
  return true
}

/**
 * Meta's event time as ISO. Messenger-platform timestamps are milliseconds;
 * a value small enough to be seconds is read as seconds rather than as a
 * date in January 1970.
 */
function sentAt(timestamp: number | undefined): string | null {
  if (!timestamp || !Number.isFinite(timestamp)) return null
  return new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp).toISOString()
}
