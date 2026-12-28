import type { H3Event } from 'h3'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { toE164, toE164Loose, whatsappDigits } from '~/utils/phone'
import { sanitizeStorageFilename } from '~/utils/storageFilename'
import { isWithin24hWindow, sendWhatsAppChoices, sendWhatsAppFlow, sendWhatsAppText, sendWhatsAppMedia, uploadMediaToMeta, type MediaKind, type WhatsAppChoices, type WhatsAppFlow } from '~/server/utils/whatsappSend'
import { findLeadIdByPhone, findPatientIdsByPhone, pickInboundPatientId } from '~/server/utils/whatsappOwner'
import type { requirePermission } from '~/server/utils/requirePermission'
import { storedMessageText } from '~/server/utils/storedMessageText'

// What the Inbox composer's send does, for any caller that has already
// checked the sender may use the Inbox: free-form text or one attachment,
// only ever within WhatsApp's 24h customer-service window (business-initiated
// messages outside that window still have to go through /api/whatsapp/send
// with a pre-approved template -- see that file's comment for why).
//
// Moved here unchanged from /api/whatsapp/inbox-send so a patient's file can
// be sent into their chat (/api/patients/files/[id]/send-protected) through
// the same window check, the same Meta error surfacing and the same message
// row the Inbox reads, rather than a second copy of all three.

export interface InboxSendParams {
  patientId?: string
  phoneNumber?: string
  /** Stamps the message onto a lead's thread as well as the phone's. */
  leadId?: string
  text?: string
  mediaBuffer?: Buffer
  mediaMimeType?: string
  mediaFilename?: string
  mediaKind?: MediaKind
  caption?: string
  /** The message this one answers (whatsapp_messages.id), quoted above it on their phone. */
  replyToMessageId?: string
  /**
   * With `text`: choices to tap under it (a WhatsApp list). The thread keeps
   * them as lines under the text, which is how the team -- and the
   * receptionist, reading the conversation back -- sees what was offered.
   */
  choices?: WhatsAppChoices
  /** With `text`: a button under it that opens the calendar (whatsappCalendarSend.ts). */
  flow?: WhatsAppFlow
  /** Sent by the AI receptionist on its own (receptionistSend.ts), not a person. */
  sentByAi?: boolean
  /** Sent unprompted by the clinic (a booking confirmation), not a reply: refused for "do not contact". */
  notification?: boolean
}

type Access = Pick<Awaited<ReturnType<typeof requirePermission>>, 'supabase' | 'teamMember'>

export async function sendInboxMessage(event: H3Event, { supabase, teamMember }: Access, params: InboxSendParams) {
  const { data: account } = await supabase
    .from('accounts')
    .select('id, whatsapp_phone_number_id, whatsapp_access_token, default_phone_country')
    .eq('id', teamMember.account_id)
    .maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)
  if (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token) {
    throw createError({ statusCode: 400, statusMessage: 'WhatsApp is not connected. Connect it in Settings > Integrations.' })
  }
  const waAccount = { whatsapp_phone_number_id: account.whatsapp_phone_number_id, whatsapp_access_token: account.whatsapp_access_token }

  let to = params.phoneNumber ?? ''

  // A lead reply resolves its number here rather than in a route of its own,
  // so it inherits everything below: the WhatsApp configuration check, the
  // 24h customer-service window, Meta's error surfacing, and the message row
  // the Inbox reads. A parallel lead-reply endpoint would have had to
  // reimplement all four, and would have drifted from them the first time
  // one changed.
  // A converted lead's patient: a reply from the lead's thread still belongs
  // in the patient's thread, which conversion folded the lead's into.
  let leadPatientId: string | null = null
  if (params.leadId) {
    const { data: lead } = await supabase
      .from('leads')
      .select('id, phone, patient_id')
      .eq('id', params.leadId)
      .eq('account_id', teamMember.account_id)
      .is('deleted_at', null)
      .maybeSingle()
    if (!lead) throw createError({ statusCode: 404, statusMessage: 'Lead not found' })
    if (!lead.phone) throw createError({ statusCode: 400, statusMessage: 'This lead has no phone number to reply to' })
    // Loose, not toE164 -- and this is the second time the difference has
    // cost a working feature. A lead's phone is stored the way it arrived:
    // Meta's lead ads and WhatsApp's own webhook both strip the "+", so it
    // sits as "34617948363". toE164 sees no "+" and no "00", treats it as a
    // local number, and prepends Spain's dial code again -- "3434617948363",
    // which is not anybody, so every reply to every lead was refused by
    // Meta. toE164Loose recognises a number that already starts with the
    // country's dial code and leaves it alone.
    //
    // But that recognition only works for the account's OWN dial code, and a
    // lead's phone can belong to any country -- whatsappLeads.ts stores it as
    // already-international digits with no ambiguity to resolve, which is
    // exactly what prepending "+" back on before calling toE164Loose tells
    // it. Passed bare, a non-Spanish number ("5491131571300", Argentina)
    // doesn't start with the account's dial code either, so it fell through
    // to toE164 and got "34" prepended anyway -- "345491131571300", which
    // matched no row in whatsapp_messages, so the 24h window check found no
    // last-inbound message and refused every reply to a foreign lead as
    // "more than 24h" regardless of how recently they had written in.
    const e164 = toE164Loose(`+${lead.phone}`, account.default_phone_country ?? 'ES')
    if (!e164) throw createError({ statusCode: 400, statusMessage: "This lead's phone number could not be formatted for WhatsApp" })
    to = e164
    leadPatientId = lead.patient_id
  }

  if (params.patientId) {
    const { data: patient } = await supabase.from('patients').select('id, is_minor, do_not_contact').eq('id', params.patientId).maybeSingle()
    if (!patient) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
    if (patient.is_minor) {
      throw createError({ statusCode: 400, statusMessage: 'This patient cannot be contacted (under age or marked do not contact).' })
    }
    // "Do not contact" is about what the clinic sends on its own initiative
    // -- campaigns, recalls, reminders, automations -- not about answering a
    // person who has just written in. A reply only ever goes out inside the
    // 24h window below, so the patient opened this conversation themselves.
    // Refusing it left a patient who asked to stop the reminders unable to
    // get an answer to "what times do you have on Wednesday?", from a person
    // or from the receptionist. A notification the clinic sends unprompted
    // (a booking confirmation) still respects the flag.
    if (patient.do_not_contact && params.notification) {
      throw createError({ statusCode: 400, statusMessage: 'This patient cannot be contacted (under age or marked do not contact).' })
    }
    // A reply goes back to the number they wrote from. It used to go to
    // "the WhatsApp number, else the first one", read in no particular order
    // -- so a patient with a work and a personal phone, writing from the
    // second, was answered on the first. And the 24h check below looked at
    // that first number, where they had not written, so the reply was
    // refused as outside the window while their message sat unanswered.
    // WhatsApp's window belongs to the number, so the number they last wrote
    // from is the only one a free-form reply can go to anyway.
    const { data: lastFromThem } = await supabase
      .from('whatsapp_messages')
      .select('phone_number')
      .eq('account_id', account.id)
      .eq('patient_id', params.patientId)
      .eq('direction', 'inbound')
      .eq('channel', 'whatsapp')
      .not('phone_number', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (lastFromThem?.phone_number) {
      to = whatsappDigits(lastFromThem.phone_number)
    } else {
      // They have never written: the window check below refuses this anyway,
      // and the number is only named in its message. Oldest first, so the
      // choice is at least the same one every time.
      const { data: numbers } = await supabase
        .from('patient_contact_numbers')
        .select('number, country_code, is_whatsapp')
        .eq('patient_id', params.patientId)
        .order('created_at')
      const target = numbers?.find((n) => n.is_whatsapp) ?? numbers?.[0]
      if (!target) throw createError({ statusCode: 400, statusMessage: 'This patient has no phone number on file' })
      const e164 = toE164(target.number, target.country_code)
      if (!e164) throw createError({ statusCode: 400, statusMessage: "This patient's phone number could not be formatted for WhatsApp" })
      to = e164
    }
  }

  const { data: lastInbound } = await supabase
    .from('whatsapp_messages')
    .select('created_at')
    .eq('account_id', account.id)
    .eq('phone_number', to)
    .eq('direction', 'inbound')
    .eq('channel', 'whatsapp')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!isWithin24hWindow(lastInbound?.created_at ?? null)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'More than 24h since this patient last messaged you -- send a template instead (WhatsApp blocks free-form replies outside that window).',
      // So a caller with a template to fall back on (a form: formTemplateSend)
      // can tell this refusal from every other one without reading the words.
      data: { reason: 'outside_window' },
    })
  }

  // A reply addressed by number alone -- the Inbox's thread for somebody who
  // is not a patient, on web and in the app -- still belongs to their lead.
  // The lead's own thread reads strictly by lead_id, and inbound messages
  // from this number are stamped with it by the webhook, so without this the
  // lead's page showed every question they asked and none of the answers
  // sent from the Inbox. Same rule as inbound: a patient owning the number
  // wins, and then the message belongs to nobody's lead.
  //
  // Looked up with the service role, as the webhook does, and scoped by
  // account inside both helpers: Inbox access does not imply Growth access,
  // and under the sender's own RLS a role that cannot list leads would find
  // none and quietly leave the reply off the lead again.
  //
  // And when a patient does own the number, the reply is theirs -- picked by
  // the same rule an inbound message from it is. It used to be filed under
  // nobody: no lead, and no patient either, so a reply to somebody just
  // converted from a lead turned up as a third conversation with a bare
  // number, beside both of theirs.
  let leadId = params.leadId ?? null
  const replyTo = params.replyToMessageId ? await quotableWamid(supabase, account.id, to, params.replyToMessageId) : null
  let patientId = params.patientId ?? leadPatientId
  if (!leadId && !patientId) {
    const admin = serverSupabaseServiceRole<Database>(event)
    const owners = await findPatientIdsByPhone(admin, account.id, to)
    if (owners.length === 0) leadId = await findLeadIdByPhone(admin, account.id, to)
    else patientId = await pickInboundPatientId(admin, account.id, to, owners)
  }

  const insert: Record<string, unknown> = {
    account_id: account.id,
    patient_id: patientId,
    lead_id: leadId,
    phone_number: to,
    direction: 'outbound',
    status: 'sent',
    purpose: 'other',
    sent_by_ai: params.sentByAi === true,
    reply_to_wamid: replyTo,
  }

  // The row is stored the moment Meta answers with its wamid, and the copy
  // of a file for the thread is uploaded only after that. The other way
  // round, a status callback could arrive while up to 16 MB was still
  // uploading, find no row, and be lost -- a message refused within seconds
  // then showed as sent for good. (A callback that still beats the insert is
  // held for it in the database: see record_whatsapp_status.)
  let upload: { path: string; buffer: Buffer; contentType: string } | null = null
  try {
    if (params.mediaBuffer && params.mediaMimeType && params.mediaKind) {
      const buffer = params.mediaBuffer
      const filename = params.mediaFilename ?? 'file'
      const mediaId = await uploadMediaToMeta(waAccount, buffer, params.mediaMimeType, filename)
      insert.wamid = await sendWhatsAppMedia(waAccount, to, params.mediaKind, mediaId, { caption: params.caption, filename, replyTo })

      const path = `${account.id}/out-${Date.now()}-${sanitizeStorageFilename(filename)}`
      upload = { path, buffer, contentType: params.mediaMimeType }
      insert.media_type = params.mediaKind
      insert.media_storage_path = path
      insert.media_mime_type = params.mediaMimeType
      insert.media_filename = params.mediaFilename ?? null
      insert.body_preview = storedMessageText(params.caption)
    } else if (params.text && params.flow) {
      insert.wamid = await sendWhatsAppFlow(waAccount, to, params.text, params.flow)
      insert.body_preview = storedMessageText(`${params.text}\n\n• ${params.flow.button}`)
    } else if (params.text && params.choices?.rows.length) {
      insert.wamid = await sendWhatsAppChoices(waAccount, to, params.text, params.choices)
      insert.body_preview = storedMessageText(withChoiceLines(params.text, params.choices))
    } else if (params.text) {
      insert.wamid = await sendWhatsAppText(waAccount, to, params.text, replyTo)
      insert.body_preview = storedMessageText(params.text)
    }
  } catch (err: any) {
    // error_data.details carries the actual reason behind a generic title
    // like "Media upload error" (e.g. an unsupported mime type) -- surfacing
    // it is the difference between a diagnosable failure and a guess.
    const metaError = err?.data?.error
    const metaMessage = metaError ? [metaError.message, metaError.error_data?.details].filter(Boolean).join(' -- ') : null
    throw createError({ statusCode: 502, statusMessage: metaMessage ?? 'WhatsApp send failed' })
  }

  await supabase.from('whatsapp_messages').insert(insert as never)
  if (upload) {
    await supabase.storage.from('whatsapp-media').upload(upload.path, upload.buffer, { contentType: upload.contentType, upsert: true })
  }
  if (leadId && params.sentByAi !== true) await clearLeadHandover(supabase, account.id, leadId)
}

/**
 * The wamid of the message being answered, or null when it cannot be quoted:
 * not WhatsApp's, or not from this same number (a patient with two phones --
 * WhatsApp has no such message in this chat). The reply then goes without the
 * quote rather than not at all.
 */
async function quotableWamid(supabase: Access['supabase'], accountId: string, to: string, messageId: string): Promise<string | null> {
  const { data } = await supabase
    .from('whatsapp_messages')
    .select('wamid, phone_number, channel')
    .eq('id', messageId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data?.wamid || !data.phone_number || data.channel !== 'whatsapp') return null
  return whatsappDigits(data.phone_number) === whatsappDigits(to) ? data.wamid : null
}

/** Text followed by its choices, one per line, as the thread shows a list message. */
export function withChoiceLines(text: string, choices: WhatsAppChoices): string {
  return `${text}\n\n${choices.rows.map((row) => `• ${row.title}`).join('\n')}`
}

/**
 * A person has answered a lead the receptionist handed over: the handover is
 * resolved, so the lead stops reading "Needs human". Only from that state --
 * a takeover stays paused, and a lead the AI is handling stays its (the
 * composer is locked there until somebody takes over). Nobody's now rather
 * than the AI's: handing it back is an explicit step (ai-state 'handling').
 *
 * The same rule a patient's conversation already follows, where "needs a
 * person" is read from the thread and ends with the first reply from the
 * clinic (utils/inboxAiState.ts).
 */
export async function clearLeadHandover(supabase: any, accountId: string, leadId: string) {
  const { error } = await supabase.from('leads').update({ ai_state: 'none' }).eq('id', leadId).eq('account_id', accountId).eq('ai_state', 'needs_human')
  if (error) console.error(`[inbox] could not clear the handover on lead ${leadId}:`, error.message)
}
