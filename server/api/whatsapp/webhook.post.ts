import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { adFromReferral, inboundNonTextBody, inboundSenderPhone, reactionOn, skipReaction, type InboundNonTextMessage, type InboundReferral } from '~/utils/whatsappInbound'
import { whatsappSentAt } from '~/utils/receptionistAutoReply'
import { downloadMetaMedia, extensionForMimeType, type MediaKind } from '~/server/utils/whatsappSend'
import { notifyInboxTeamMembers } from '~/server/utils/pushNotifications'
import { automationEvent } from '~/server/utils/automationEngine'
import type { InstagramMessagingEvent } from '~/server/utils/instagramWebhook'
import { leadForWhatsAppSender, recordWhatsAppAd } from '~/server/utils/whatsappLeads'
import { receptionistDraftsFor } from '~/server/utils/receptionist'
import { findLeadIdByPhone, findPatientIdsByPhone, pickInboundPatientId } from '~/server/utils/whatsappOwner'
import { afterUnattendedCancellation } from '~/server/utils/unattendedCancellation'
import { applyRecallReply } from '~/server/utils/recallReplies'
import { declinesOnlyARecall, recallReplyIntent } from '~/utils/recallReply'
import { calendarForOtherDay, calendarForRecall, calendarForReminder, receiveCalendarReply } from '~/server/utils/whatsappCalendarSend'
import { answerEarlierVisitTap } from '~/server/utils/earlierVisitOffers'
import { appointmentReplyIntent } from '~/utils/appointmentReply'
import { cancellationReasonFromRowId } from '~/utils/cancellationReason'
import { slotFromRowId } from '~/utils/receptionistConversion'
import { findLastCancelledVisit, recordCancellationReason } from '~/server/utils/cancellationReasons'
import { applyReaction, importWhatsAppHistory, storeBusinessAppEcho, type CoexistenceMessage, type HistoryChunk } from '~/server/utils/whatsappCoexistence'
import { storedMessageText } from '~/server/utils/storedMessageText'
import { applyAccountUpdate } from '~/server/utils/whatsappDisconnections'
import type { MetaAccountUpdate } from '~/utils/whatsappDisconnection'

// Meta's ongoing webhook: delivers both outbound message status updates
// (sent/delivered/read/failed) and inbound replies from patients, in the
// same payload shape, one account's callbacks at a time identified by
// phone_number_id. There's no Supabase session here -- Meta calls this
// directly -- so it authenticates as service role and resolves the account
// itself rather than relying on a signed-in team member.

interface MetaStatus {
  id: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  errors?: { code: number; title: string; error_data?: { details?: string } }[]
}
interface MetaMedia {
  id: string
  mime_type: string
  caption?: string
  filename?: string
}
interface MetaMessage {
  id: string
  // The sender's number, bare E.164 digits. Optional because it has started
  // arriving without one -- most likely a sender with a WhatsApp username,
  // whom Meta identifies by a business-scoped user id instead; see the guard
  // in the message loop.
  from?: string
  type: string
  // Seconds since the epoch, when the sender sent it (whatsapp_messages.sent_at).
  timestamp?: string
  text?: { body: string }
  button?: { text: string }
  interactive?: { button_reply?: { id?: string; title: string }; list_reply?: { id?: string; title: string }; type?: string; nfm_reply?: { response_json?: string } }
  image?: MetaMedia
  video?: MetaMedia
  audio?: MetaMedia
  document?: MetaMedia
  sticker?: MetaMedia
  reaction?: InboundNonTextMessage['reaction']
  location?: InboundNonTextMessage['location']
  contacts?: InboundNonTextMessage['contacts']
  // The message this one replies to: set on a quick-reply button's tap, and
  // on a reply the patient quoted.
  context?: { id?: string }
  // The ad they came from, on the first message sent from an ad that opens
  // WhatsApp (adFromReferral).
  referral?: InboundReferral
}

interface MetaChangeValue {
  metadata?: { phone_number_id: string }
  statuses?: MetaStatus[]
  messages?: MetaMessage[]
  // Sent alongside an inbound message, and the only name we will ever get for
  // a stranger -- there is no profile endpoint to ask afterwards the way
  // Instagram has one.
  contacts?: { wa_id: string; profile?: { name?: string } }[]
  // Coexistence only -- a number also on the WhatsApp Business app (field
  // smb_message_echoes): what the clinic sent from the phone.
  message_echoes?: CoexistenceMessage[]
  // Coexistence only (field history): the phone's past chats, shared once.
  history?: HistoryChunk[]
}

const MEDIA_KINDS: MediaKind[] = ['image', 'video', 'audio', 'document', 'sticker']

function replyText(msg: MetaMessage): string {
  return msg.button?.text ?? msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? msg.text?.body ?? ''
}

// Did the patient ANSWER the question, or just write a sentence we read an
// intent out of? A tap on the reminder's own buttons is the answer itself --
// Meta sends it back as a button/list reply carrying that button's title.
// Free text is an inference, and a weaker claim: it settles a question still
// open, but it does not overturn an answer the patient already gave (see the
// update below). That is what saves the two people who tried to TAKE BACK an
// accidental tap: "Perdon!! Le di a cambiar cita sin querer" and "Me he
// confundido al cambiar" both re-flagged the very thing they apologised for,
// leaving no wording that could undo it.
function isButtonReply(msg: MetaMessage): boolean {
  return Boolean(msg.button?.text || msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title)
}

// How far along a message is. 'failed' is not on this ladder: it is terminal,
// and nothing that arrives after it -- a late 'sent' in particular -- may
// replace it or clear the error it recorded.
const STATUS_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 }

/**
 * The stored statuses a callback reporting `incoming` may overwrite, or null
 * when it should be ignored outright.
 *
 * Forward only: sent < delivered < read. A failure replaces anything short of
 * 'read' -- a message the recipient has read was delivered, whatever arrives
 * afterwards -- and nothing replaces a failure. Statuses we do not track
 * ('deleted', 'warning', whatever Meta adds next) are ignored rather than
 * written over one we do.
 */
function statusesThisMayReplace(incoming: string): string[] | null {
  if (incoming === 'failed') return Object.keys(STATUS_RANK).filter((s) => s !== 'read')
  const rank = STATUS_RANK[incoming]
  if (!rank) return null
  return Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s]! < rank)
}

async function alreadyStored(supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>, wamid: string): Promise<boolean> {
  const { data } = await supabase.from('whatsapp_messages').select('id').eq('wamid', wamid).limit(1).maybeSingle()
  return Boolean(data)
}

// Which appointment is a Confirmar/Cambiar/Cancelar reply about?
//
// This used to be a single query for "the earliest-starting appointment with
// confirmation_status = 'pending'", which had two problems. It silently
// no-opped whenever nothing had set that flag yet -- an automation-rule
// reminder sent days before the built-in one, for instance -- throwing away
// a real confirmation the patient had just sent. And ordering every
// appointment ever by starts_at ascending, with no lower bound and no
// deleted/cancelled filter, meant one stale 'pending' row from months back
// would soak up replies meant for next week's visit.
//
// So: anchor on the appointment the most recent outbound message to this
// patient actually referenced, since that's literally what they're replying
// to, and only fall back to scanning upcoming appointments if that message
// carried no appointment (a free-text inbox reply, say).
// Whether a patient's message replies to a recall. A button tap or a quoted
// reply names the message it answers; anything else answers whatever was
// sent to them last -- a recall, or the receptionist's question, or the
// front desk's.
async function answersRecall(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  patientIds: string[],
  msg: MetaMessage,
): Promise<boolean> {
  if (msg.context?.id) {
    const { data: quoted } = await supabase.from('whatsapp_messages').select('purpose').eq('wamid', msg.context.id).limit(1).maybeSingle()
    if (quoted) return quoted.purpose === 'recall'
  }
  if (patientIds.length === 0) return false
  const { data: last } = await supabase
    .from('whatsapp_messages')
    .select('purpose')
    .in('patient_id', patientIds)
    .eq('direction', 'outbound')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return last?.purpose === 'recall'
}

async function resolveRepliedAppointment(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  patientIds: string[],
  // The message they replied to, when Meta says: a button tap always carries
  // it. On a phone shared by a family, two reminders arrive minutes apart; a
  // tap on Tuesday's "Cancelar" anchored on whichever was sent LAST and
  // cancelled the other visit. The quoted reminder is the visit they meant.
  quotedWamid?: string | null,
): Promise<{ id: string; patient_id: string; confirmation_status: string | null } | null> {
  if (quotedWamid) {
    const { data: quoted } = await supabase.from('whatsapp_messages').select('appointment_id').eq('wamid', quotedWamid).limit(1).maybeSingle()
    if (quoted?.appointment_id) {
      const { data: meant } = await supabase
        .from('appointments')
        .select('id, patient_id, status, confirmation_status')
        .eq('id', quoted.appointment_id)
        .is('deleted_at', null)
        .maybeSingle()
      // A reminder for a visit already cancelled or had is answered by nobody
      // here: never fall through to another visit of theirs.
      if (!meant || meant.status !== 'booked' || !patientIds.includes(meant.patient_id)) return null
      return { id: meant.id, patient_id: meant.patient_id, confirmation_status: meant.confirmation_status }
    }
  }
  const { data: lastOutbound } = await supabase
    .from('whatsapp_messages')
    .select('appointment_id')
    .in('patient_id', patientIds)
    .eq('direction', 'outbound')
    .not('appointment_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (lastOutbound?.appointment_id) {
    const { data: anchored } = await supabase
      .from('appointments')
      .select('id, patient_id, status, confirmation_status')
      .eq('id', lastOutbound.appointment_id)
      .is('deleted_at', null)
      .maybeSingle()
    // Only honour the anchor while the appointment is still live -- a reply
    // to a reminder for something since cancelled shouldn't resurrect it.
    if (anchored && anchored.status === 'booked') {
      return { id: anchored.id, patient_id: anchored.patient_id, confirmation_status: anchored.confirmation_status }
    }
  }

  // Fallback: the soonest appointment still ahead of them. A small grace
  // window back from now keeps a reply sent just after the start time (or
  // while the webhook was retrying) attached to that same visit.
  const graceCutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
  const { data: upcoming } = await supabase
    .from('appointments')
    .select('id, patient_id, confirmation_status')
    .in('patient_id', patientIds)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .gte('starts_at', graceCutoff)
    .order('starts_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return upcoming ?? null
}

export default defineEventHandler(async (event) => {
  const supabase = serverSupabaseServiceRole<Database>(event)

  // Raw bytes, not readBody(): Meta's signature is an HMAC over exactly what
  // was sent, so parsing and re-encoding first would invalidate it. Everything
  // below works from this same Buffer.
  const rawBody = await readRawBody(event, false)
  if (!rawBody) {
    throw createError({ statusCode: 400, statusMessage: 'Empty request body.' })
  }

  // Who is this? Established before a byte of the payload is believed. Until
  // this change there was no answer -- anyone who knew a clinic's
  // whatsapp_phone_number_id could cancel a patient's appointment here.
  const auth = await resolveWebhookAuth(event)
  if (!auth) {
    throw createError({
      statusCode: 401,
      statusMessage:
        'Unauthenticated. Either let Meta post directly (it signs with X-Hub-Signature-256, and Settings > Integrations > WhatsApp > Set up by hand needs your Meta App Secret), or have your forwarder send an API token with the whatsapp:webhook scope.',
    })
  }

  // Counted so the response can say "I did not take this", rather than
  // answering 200 and dropping it. See the throw at the end of the handler.
  let unverified = 0

  let body: {
    object?: string
    entry?: {
      id?: string
      /** When Meta raised it, in seconds. */
      time?: number
      changes?: { field?: string; value?: MetaChangeValue }[]
      /** Instagram's shape: messages hang off the entry, not off a change. */
      messaging?: InstagramMessagingEvent[]
    }[]
  }
  try {
    body = JSON.parse(rawBody.toString('utf8'))
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Body is not valid JSON.' })
  }

  // Instagram arrives on this same endpoint, signed by the same app with the
  // same secret -- one Meta app, two products -- but in a different shape:
  // entry[].messaging[] rather than entry[].changes[], an IGSID instead of a
  // phone number, and no statuses. Handled in its own pass rather than
  // threaded through the loop below, which is built around
  // value.metadata.phone_number_id and would need an `if` on every line.
  if (body.object === 'instagram') {
    const handled = await handleInstagramEntries(supabase, body.entry ?? [], auth, rawBody)
    if (handled.unverified > 0) {
      throw createError({
        statusCode: 401,
        statusMessage: `Could not verify ${handled.unverified} Instagram event(s).`,
      })
    }
    return { success: true }
  }

  // Facebook lead ads: a Page a clinic connected in Settings > Leads. Its own
  // pass for the same reason as Instagram -- an entry per Page, changes keyed
  // by `field`, and nothing about a phone number.
  //
  // A lead that could be verified but not filed (Meta refused the read, the
  // insert failed) still answers 200: it is recorded on the Page and the
  // catch-up sync retries it. A non-200 would only make Meta redeliver the
  // same notification on its own schedule, and after enough of those Meta
  // disables the subscription -- every later lead lost to save this one.
  //
  // Messenger DMs to the same Page arrive as object 'page' too, under
  // entry[].messaging[] rather than entry[].changes[]. Each pass reads only
  // its own half of an entry, so both run over the whole delivery.
  if (body.object === 'page') {
    const handled = await handleLeadgenEntries(supabase, (body.entry ?? []) as LeadgenEntry[], auth, rawBody, getRequestURL(event).origin)
    const messenger = await handleMessengerEntries(supabase, body.entry ?? [], auth, rawBody)
    if (handled.unverified + messenger.unverified > 0) {
      throw createError({
        statusCode: 401,
        statusMessage: `Could not verify ${handled.unverified} lead notification(s) and ${messenger.unverified} Messenger message(s).`,
      })
    }
    return { success: true }
  }

  // Which phone number ids this delivery has already complained about. A
  // single POST can carry several changes for one number, and one unroutable
  // number should read as one problem rather than as a burst.
  const alreadyReported = new Set<string>()

  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      // About the Business Account, not a number: there is no phone_number_id
      // to route by, only the account's id on the entry. It is how Meta says
      // a clinic's number has been cut off, and why.
      if (change.field === 'account_update') {
        if (!entry.id) continue
        const { data: owners, error: ownersError } = await supabase.from('accounts').select('id, whatsapp_phone_number_id').eq('whatsapp_business_account_id', entry.id)
        if (ownersError) {
          // Not a 200: Meta delivers it again, and the reason is not lost.
          throw createError({ statusCode: 500, statusMessage: ownersError.message })
        }
        for (const owner of owners) {
          if (await webhookMayActOnAccount(auth, owner.id, rawBody, supabase)) {
            await applyAccountUpdate(supabase, owner, change.value as MetaAccountUpdate | undefined, entry.time)
          } else {
            unverified++
          }
        }
        continue
      }

      const value = change.value
      const phoneNumberId = value?.metadata?.phone_number_id
      if (!phoneNumberId) continue

      // Deliberately not .maybeSingle(). That returns NULL for two matching
      // rows just as it does for none, so two accounts sharing a phone number
      // id used to land in the same `if (!account) continue` as an unknown
      // number -- inbound WhatsApp stopping dead for BOTH clinics with nothing
      // logged, no failed request, and each one's Settings > WhatsApp page
      // still showing a correct configuration. There was no symptom to notice.
      //
      // accounts_whatsapp_phone_number_id_key now makes two rows impossible,
      // so the branch below should never be taken. It stays because "cannot
      // happen" is exactly what was believed before, and the cost of being
      // wrong a second time is silence again: an index can be dropped, a
      // restore can omit it, and neither announces itself. Two rows is a
      // routing question this code cannot answer, so it refuses to guess.
      const { data: matches, error: lookupError } = await supabase
        .from('accounts')
        .select('id, whatsapp_phone_number_id, whatsapp_access_token')
        .eq('whatsapp_phone_number_id', phoneNumberId)
        .limit(2)
      for (const match of matches ?? []) await withMessagingTokens(match.id, match)

      if (lookupError) {
        console.error(`[whatsapp] could not look up the account for phone number id ${phoneNumberId}: ${lookupError.message}`)
        continue
      }
      if (matches.length > 1) {
        if (!alreadyReported.has(phoneNumberId)) {
          alreadyReported.add(phoneNumberId)
          console.error(
            `[whatsapp] phone number id ${phoneNumberId} is claimed by ${matches.length} accounts (${matches.map((a) => a.id).join(', ')}). ` +
              'Dropping this delivery: there is no way to tell which clinic it belongs to. Inbound WhatsApp is DOWN for every account sharing it ' +
              'until one of them is cleared -- accounts_whatsapp_phone_number_id_key should have prevented this, so check it still exists.',
          )
        }
        continue
      }
      const account = matches[0]
      if (!account) {
        // Meta only delivers for WABAs this app is subscribed to, so a number
        // we cannot place is a real misconfiguration -- a clinic that changed
        // its number in Settings, or a subscription outliving the connection
        // that created it -- and the messages are being lost meanwhile.
        if (!alreadyReported.has(phoneNumberId)) {
          alreadyReported.add(phoneNumberId)
          console.warn(
            `[whatsapp] no account has phone number id ${phoneNumberId}. Dropping this delivery -- ` +
              'the number connected in Settings > Integrations may not match the one Meta is sending from.',
          )
        }
        continue
      }

      // The authorisation decision, and on the signature path the verification
      // itself -- it needs the account to know which secret to check against.
      // Locating the account from the body is not trusting the body: nothing
      // below this line runs unless the proof holds for this specific clinic.
      if (!(await webhookMayActOnAccount(auth, account.id, rawBody, supabase))) {
        console.error(
          `[whatsapp] rejected an unverified webhook for account ${account.id} (${auth.kind} auth). ` +
            'On the signature path this usually means no Meta App Secret is stored (Settings > Integrations > WhatsApp > Set up by hand).',
        )
        unverified++
        continue
      }

      for (const status of value?.statuses ?? []) {
        // Only ever forward. Meta does not promise to deliver callbacks in
        // the order they happened, and redelivers any it thinks we missed,
        // so writing each one as it arrives let a late 'delivered' turn a
        // 'read' back into two grey ticks, and a late 'sent' clear a
        // failure -- status and reason both -- leaving a thread showing a
        // message as on its way that never arrived. See statusesThisMayReplace.
        // 'sent' replaces nothing: it is where every outbound row starts.
        const replaceable = statusesThisMayReplace(status.status)
        if (!replaceable?.length) continue

        // error_data.details carries the actual reason behind a generic
        // title like "Media upload error" (e.g. which mime type/constraint
        // was violated) -- appending it is the difference between a
        // diagnosable failure and a guess next time one happens.
        const error = status.errors?.[0]
        const errorMessage = error ? [error.title, error.error_data?.details].filter(Boolean).join(' -- ') : null
        // Through record_whatsapp_status rather than a plain update, because
        // the row may not exist YET: every sender asks Meta first and stores
        // the row with the wamid it gets back, and a fast refusal (131026,
        // 131047) can beat that insert here -- for a media reply, by a whole
        // storage upload. A plain update matched nothing, and the insert that
        // followed wrote 'sent' over a message that had already failed. The
        // function applies the same forward-only rule as above, and holds a
        // status for an unknown wamid briefly so the insert picks it up
        // (20261003134857_whatsapp_status_before_its_message.sql).
        const { error: updateError } = await supabase.rpc('record_whatsapp_status', {
          p_account_id: account.id,
          p_wamid: status.id,
          p_status: status.status,
          p_error_code: error?.code != null ? String(error.code) : null,
          p_error_message: errorMessage,
        })
        if (updateError) console.error(`[whatsapp] could not record status ${status.status} for ${status.id}: ${updateError.message}`)
      }

      // Keyed by wa_id, because a batch can carry messages from more than one
      // sender and the names must not be crossed over.
      const profileNames = new Map((value?.contacts ?? []).map((c) => [c.wa_id, c.profile?.name?.trim() || null]))

      for (const msg of value?.messages ?? []) {
        // A redelivery of something already stored: nothing to do, and no
        // reason to download its media again or look anybody up. Only a
        // shortcut -- two copies arriving at once both get past it, which is
        // what the insert's own duplicate check below is for.
        if (await alreadyStored(supabase, msg.id)) continue
        // A reaction is shown on the message it reacts to, as on the patient's
        // phone: a new emoji replaces theirs, an empty one (taken back) clears
        // it. Not a message, so nothing below runs -- no push, no "Replied",
        // nothing for the receptionist to answer. One about a message we do
        // not have still becomes the "Ha reaccionado con" line below.
        const reaction = reactionOn(msg)
        if (reaction && (await applyReaction(supabase, account.id, reaction, 'contact'))) continue
        // A reaction being taken back from a message we do not have: nothing.
        if (skipReaction(msg)) continue

        // Everything below -- the patient or lead it belongs to, the stored
        // row, the push, the receptionist's reply -- is keyed by the sender's
        // phone number. Since 18 Dec 2026 some messages arrive without one
        // (most likely a sender with a WhatsApp username, whom Meta now
        // identifies by a business-scoped user id), and reading it threw inside
        // phoneMatches: the webhook answered 500, Meta redelivered the whole
        // batch, and every message after this one in it was lost with it.
        // Until those senders are supported, skip the one message, say so,
        // and let the rest of the batch through.
        const from = inboundSenderPhone(msg)
        if (!from) {
          console.error(
            `[whatsapp] skipped inbound message ${msg.id} for account ${account.id}: it carries no sender phone number ` +
              '(a WhatsApp username sender, known only by a business-scoped user id), which the inbox cannot file yet.',
          )
          continue
        }

        // The calendar closing on their phone (whatsappCalendarSend.ts).
        if (await receiveCalendarReply(event, account.id, msg, from, whatsappSentAt(msg.timestamp))) continue

        const patientIds = await findPatientIdsByPhone(supabase, account.id, from)
        // One of them, chosen by a fixed rule rather than by whichever row
        // the query returned first -- which for a family phone was usually a
        // child's record. See chooseInboundOwner (utils/inboundOwner.ts).
        const patientId = await pickInboundPatientId(supabase, account.id, from, patientIds)
        // Three ways to belong to somebody, in descending confidence: a
        // patient, a lead already on the board, or nobody -- which used to
        // mean the message attached to nothing and the person who sent it
        // was never recorded as having asked. That last case now creates the
        // lead, the way an Instagram DM already does.
        const fromAd = adFromReferral(msg.referral)
        const leadId = patientId
          ? null
          : ((await findLeadIdByPhone(supabase, account.id, from))
            ?? (await leadForWhatsAppSender(supabase, account.id, from, profileNames.get(from) ?? null, fromAd)))
        // Written down before the receptionist reads the lead, which is what
        // makes it offer the ad's price rather than the regular one: the
        // form behind the same ad can arrive half an hour later.
        if (leadId && fromAd) await recordWhatsAppAd(supabase, account.id, leadId, fromAd)
        const mediaKind = MEDIA_KINDS.includes(msg.type as MediaKind) ? (msg.type as MediaKind) : null
        const media = mediaKind ? msg[mediaKind] : undefined

        const insert: Database['public']['Tables']['whatsapp_messages']['Insert'] = {
          account_id: account.id,
          patient_id: patientId,
          lead_id: leadId,
          phone_number: from,
          wamid: msg.id,
          direction: 'inbound',
          status: 'received',
          body_preview: null,
          // When they sent it, which is not when it reached us for the burst
          // WhatsApp delivers right after a number is connected (deliveredLate).
          sent_at: whatsappSentAt(msg.timestamp),
          // The message they quoted, drawn above theirs in the Inbox.
          reply_to_wamid: msg.context?.id ?? null,
        }

        if (mediaKind && media && account.whatsapp_access_token) {
          try {
            const { buffer, mimeType } = await downloadMetaMedia(
              { whatsapp_phone_number_id: account.whatsapp_phone_number_id!, whatsapp_access_token: account.whatsapp_access_token },
              media.id,
            )
            const ext = extensionForMimeType(mimeType)
            const path = `${account.id}/${msg.id}.${ext}`
            await supabase.storage.from('whatsapp-media').upload(path, buffer, { contentType: mimeType, upsert: true })
            insert.media_type = mediaKind
            insert.media_storage_path = path
            insert.media_mime_type = mimeType
            insert.media_filename = media.filename ?? null
            insert.body_preview = storedMessageText(media.caption)
          } catch {
            // Best-effort -- still record that a media message arrived even
            // if the download failed, rather than dropping it silently.
            insert.media_type = mediaKind
            insert.body_preview = storedMessageText(media.caption) ?? '(media download failed)'
          }
        } else {
          // Text and buttons; otherwise a reaction, a location, a contact or
          // a type the API does not pass on -- each of which used to be an
          // empty bubble.
          const text = replyText(msg) || inboundNonTextBody(msg) || ''
          insert.body_preview = storedMessageText(text) || null
        }

        const { error: insertError } = await supabase.from('whatsapp_messages').insert(insert)

        // Everything below is a consequence of this message arriving, so it
        // happens once, when the message is first stored -- never on Meta's
        // redelivery of it. A redelivery fails here on the unique wamid, and
        // that error used to go unread: the lead's "Replied" event, the push,
        // the automations and the reply classification all ran again, and a
        // repeated "Cancelar" -- its appointment already cancelled by the
        // first -- fell through to the patient's NEXT booked visit and
        // cancelled that as well.
        //
        // Any other failure stops the side effects too: acting on a message
        // the inbox does not have (and that a retry may yet store, and then
        // act on) is how the same thing happens twice.
        if (insertError) {
          if (insertError.code !== '23505') {
            console.error(`[whatsapp] could not store inbound message ${msg.id} for account ${account.id}: ${insertError.message}`)
          }
          continue
        }

        // A lead writing back is the thing the whole acquisition funnel is
        // trying to cause, and until now it left no trace anywhere except an
        // unattributed row. Recorded on the lead's own timeline so the drawer
        // shows it.
        if (leadId) {
          await supabase.from('lead_events').insert({
            account_id: account.id,
            lead_id: leadId,
            kind: 'conversation',
            title: 'Replied',
            detail: insert.body_preview?.slice(0, 500) ?? null,
          })
          // A lead the AI is handling stays the AI's when the receptionist
          // will draft for it: this message is precisely what the drafting
          // tick looks for, and it only looks at 'handling'. Lifting every
          // such lead to 'needs_human' on arrival -- which this did, from
          // before the receptionist drafted anything -- meant the one event
          // that should produce a draft was the one that guaranteed none
          // ever would, for every WhatsApp lead in every clinic.
          //
          // When nothing will draft (switched off, or Growth lapsed), it goes
          // to a person, since otherwise nobody is reading it. The tick hands
          // over too, when the model cannot answer. Only from 'handling', so
          // a lead a person already took over stays where they put it.
          if (!(await receptionistDraftsFor(supabase, account.id))) {
            await supabase
              .from('leads')
              .update({ ai_state: 'needs_human' })
              .eq('id', leadId)
              .eq('ai_state', 'handling')
          }
        }

        let senderName = from
        if (patientId) {
          const { data: patient } = await supabase.from('patients').select('first_name, last_name').eq('id', patientId).maybeSingle()
          if (patient) senderName = `${patient.first_name} ${patient.last_name ?? ''}`.trim()
        } else if (leadId) {
          const { data: lead } = await supabase.from('leads').select('full_name').eq('id', leadId).maybeSingle()
          if (lead?.full_name) senderName = lead.full_name
        }
        await notifyInboxTeamMembers(supabase, account.id, senderName, insert.body_preview ?? 'New message', {
          type: 'whatsapp_message',
          // The Inbox's own conversation key: a lead's row is keyed
          // lead:<id>, so a notification opens that row and finds its owner.
          key: patientId ?? (leadId ? `lead:${leadId}` : from),
        })

        // "No, gracias" / BAJA / STOP, or "Más adelante": the recall
        // templates' own buttons, and the words people type to mean them.
        // Applied before the automations see the reply, so a decline ends
        // the sequence outright rather than letting its "replied" branch
        // carry on. Patients only: a lead has no do-not-contact flag, and
        // its drips already stop on the reply itself.
        // "No, gracias" only when it answers a recall: said to the
        // receptionist or the desk it answers them (utils/recallReply.ts).
        const reply = replyText(msg)
        // A reason tapped from the list the receptionist sends after
        // cancelling a first visit (utils/cancellationReason.ts): recorded
        // here, whatever the receptionist then makes of it, and read as
        // nothing else -- "Reservaré más adelante" is not a recall's "Más
        // adelante", and "Prefiero otro día u hora" is not a reminder's
        // "Cambiar".
        const tappedReason = cancellationReasonFromRowId(msg.interactive?.list_reply?.id)
        if (tappedReason && patientId) {
          const visit = await findLastCancelledVisit(supabase, account.id, patientId)
          if (visit) await recordCancellationReason(supabase, account.id, patientId, visit, tappedReason)
        }
        // "Sí, adelantar" / "No, me quedo con la mía" on the offer of an
        // earlier first visit (earlierVisitOffers.ts), answered there. Read
        // as nothing else: its "Sí" is not the reminder's Confirmar, and its
        // "No" not a recall's decline.
        // A time tapped under the receptionist's offer, or its "Otro día"
        // (utils/receptionistConversion.ts): an answer to that offer and to
        // nothing else -- the receptionist books it on its next tick. "Otro
        // día" is not a reminder's "Cambiar cita", nor a recall's decline.
        const tappedSlot = slotFromRowId(msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id)
        // "Otro día": the calendar, at once. Where it cannot be sent, the
        // receptionist answers on her next tick, as she does the times.
        if (tappedSlot === 'other' && patientId) await calendarForOtherDay(event, supabase, account.id, patientId, reply)
        const earlierAnswered = patientId && !tappedReason && !tappedSlot ? await answerEarlierVisitTap(event, supabase, account.id, patientId, reply, msg.context?.id ?? null) : false
        const answeredElsewhere = earlierAnswered || Boolean(tappedReason) || Boolean(tappedSlot)
        const recallIntent = patientId && !answeredElsewhere
          ? recallReplyIntent(reply, declinesOnlyARecall(reply) ? await answersRecall(supabase, patientIds, msg) : true)
          : null
        if (recallIntent && patientId) {
          await applyRecallReply(supabase, account.id, patientId, recallIntent, reply)
        }

        // A reply is what a wait_until "whatsapp.replied" waits for, and what
        // a rule set to exit on a reply exits on. After the message is stored,
        // so a branch asking "replied since the start?" already sees it.
        if (patientId || leadId) {
          await automationEvent(supabase, account.id, patientId ? { patientId } : { leadId }, 'whatsapp.replied', getRequestURL(event).origin)
        }

        const intent = appointmentReplyIntent(replyText(msg), { button: isButtonReply(msg) })
        if (intent && patientIds.length > 0 && !answeredElsewhere) {
          const appt = await resolveRepliedAppointment(supabase, patientIds, msg.context?.id ?? null)
          // An answer already on record is only overturned by another
          // deliberate tap, never by a later sentence we merely read an
          // intent out of. Patients carry on writing after they answer --
          // about their email address, to thank reception, to take back a
          // mis-tap -- and any of that outranking their own Confirmar is
          // how a confirmed appointment silently became "wants to
          // reschedule" on the calendar. Staff see every inbound message in
          // the inbox regardless, so nothing is lost by leaving the flag
          // alone and letting a person decide.
          const alreadyAnswered = appt?.confirmation_status === 'confirmed' || appt?.confirmation_status === 'reschedule_requested'
          if (appt && (!alreadyAnswered || isButtonReply(msg))) {
            if (intent === 'cancelled') {
              // 'cancelled' isn't a confirmation_status value (that column
              // only tracks pending/confirmed/reschedule_requested) -- a
              // cancellation reply cancels the appointment itself, same
              // field the in-app cancel flow uses, minus any cancellation
              // fee (that's a staff judgment call made from a confirm()
              // dialog elsewhere, not something to apply automatically off
              // an inbound message).
              // Written as the patient, whose tap it was.
              await patientServiceClient(event).from('appointments').update({ status: 'cancelled' }).eq('id', appt.id)
              // No staff session on a Meta webhook call, so this can't go
              // through fire.post.ts (requireTeamMember-gated): the
              // practitioner told, appointment.cancelled automations run,
              // and the freed slot offered to the waitlist, as one helper
              // the AI receptionist's cancellation shares.
              await afterUnattendedCancellation(supabase, getRequestURL(event).origin, account.id, appt.id, appt.patient_id)
            } else {
              await supabase.from('appointments').update({ confirmation_status: intent }).eq('id', appt.id)
              // "Cambiar" tapped: the calendar, to move it themselves. The
              // visit stays marked until they do, so one who does not is
              // still on somebody's list.
              if (intent === 'reschedule_requested' && isButtonReply(msg) && patientId) await calendarForReminder(event, supabase, account.id, patientId, appt)
            }
          }
        }
        // The recall's other button, the one that says yes.
        if (patientId && intent !== 'cancelled' && !recallIntent && !answeredElsewhere && isButtonReply(msg) && (await answersRecall(supabase, patientIds, msg))) {
          await calendarForRecall(event, supabase, account.id, patientId)
        }
      }

      // A number shared with the WhatsApp Business app (Coexistence), after
      // the same verification as everything above. Neither pushes, runs an
      // automation or wakes the receptionist; the only thing an echo changes
      // beyond its own row is a lead the AI was handling, which a person
      // writing from the phone takes over. See whatsappCoexistence.ts.
      for (const echo of value?.message_echoes ?? []) {
        await storeBusinessAppEcho(supabase, account, echo)
      }
      for (const chunk of value?.history ?? []) {
        const { imported, skippedThreads } = await importWhatsAppHistory(supabase, account.id, chunk)
        if (imported || skippedThreads) {
          console.info(`[whatsapp] account ${account.id}: imported ${imported} message(s) of chat history; ${skippedThreads} conversation(s) with nobody QuiroFlow knows left out.`)
        }
      }
    }
  }

  // A message we could not verify must not be answered with 200.
  //
  // It used to be: the change was skipped, the handler returned success, and
  // Meta -- told the delivery worked -- never sent it again. The message was
  // gone, with nothing to see anywhere. No error, no row, no retry. The only
  // trace was a console line nobody reads until something is already missing.
  //
  // 401 instead, so Meta retries with backoff for up to 7 days. That turns
  // every transient cause -- an app secret not yet saved, a deploy mid-flight,
  // a clock skew -- from lost messages into late ones. Replays are safe:
  // whatsapp_messages.wamid is uniquely indexed, so a redelivery of something
  // already stored inserts nothing -- and does nothing else either, since
  // every side effect of a message waits on its insert succeeding.
  //
  // The cost is an oracle: a forged request naming a phone_number_id we know
  // gets 401, an unknown one gets 200, so the difference reveals which
  // clinics are here. That is worth it. Nothing in the payload is acted on
  // without a valid signature either way, and silently losing a patient's
  // message is the worse failure -- which is not hypothetical, it is what
  // sent us looking.
  if (unverified > 0) {
    throw createError({
      statusCode: 401,
      statusMessage: `Could not verify ${unverified} change(s). Check the Meta App Secret (Settings > Integrations > WhatsApp > Set up by hand), or the forwarder's API token.`,
    })
  }

  return { success: true }
})
