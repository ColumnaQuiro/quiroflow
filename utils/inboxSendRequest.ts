// Where an Inbox reply goes, and addressed how: one route per channel, and the
// recipient as that route needs it. The web Inbox and the staff app's each
// worked this out on their own; how the request is made (useStaffFetch, the
// app's authed fetch) and what happens after stays with each screen.
//
// A web conversation never carries `leadId` (its lead threads reply through
// useGrowthLeadThread), so for it these are exactly the requests it made
// before. Relative imports only: the staff app auto-imports this directory.

/** The conversation being answered, as both Inbox screens hold it. */
export interface InboxSendTarget {
  patientId: string | null
  phoneNumber: string | null
  /** Set instead of a phone on a channel that has none, e.g. an Instagram IGSID. */
  externalContactId?: string | null
  /** A lead's own thread (Growth accounts, staff app). */
  leadId?: string | null
}

export interface InboxSendRequest {
  url: string
  body: Record<string, unknown>
}

export interface InboxMediaPayload {
  mediaBase64: string
  mediaMimeType: string
  mediaFilename: string
  mediaKind: 'image' | 'video' | 'audio' | 'document'
  caption?: string
}

/** Somebody reached by phone (WhatsApp, SMS): the patient; else the lead, which the route turns into its number; else the bare number. */
function phoneRecipient(target: InboxSendTarget) {
  return {
    patientId: target.patientId ?? undefined,
    leadId: target.patientId ? undefined : (target.leadId ?? undefined),
    phoneNumber: target.patientId || target.leadId ? undefined : target.phoneNumber,
  }
}

/**
 * A text reply. Throws when the conversation has nobody the channel can reach.
 * `replyToMessageId` quotes a message; only WhatsApp has it, so the other
 * channels never carry it.
 */
export function inboxTextSendRequest(channel: string, target: InboxSendTarget, text: string, replyToMessageId?: string): InboxSendRequest {
  if (channel === 'in_app') {
    if (!target.patientId) throw new Error('In-app messages require a linked patient')
    return { url: '/api/patient-messages/send', body: { patientId: target.patientId, text } }
  }
  if (channel === 'instagram' || channel === 'messenger' || channel === 'webchat') {
    // Their own routes: the recipient is the id they wrote from, not a phone
    // number, so whatsapp/inbox-send has nothing to send to. (Everything that
    // was not in-app used to go there, which meant /api/instagram/send
    // existed and was never once called.) Addressed by lead when there is
    // one: the route files the reply under that lead, so it lands in the
    // conversation it was written in. By the id alone it was stored with no
    // lead and showed up as a separate chat beside the lead's own (21 Nov
    // 2026).
    if (!target.leadId && !target.externalContactId) {
      throw new Error(channel === 'instagram' ? 'This Instagram conversation has no sender id' : 'This conversation has no sender id')
    }
    const url = channel === 'instagram' ? '/api/instagram/send' : channel === 'messenger' ? '/api/messenger/send' : '/api/webchat/send'
    return { url, body: { leadId: target.leadId ?? undefined, recipientId: target.leadId ? undefined : target.externalContactId, text } }
  }
  if (channel === 'sms') return { url: '/api/sms/send', body: { ...phoneRecipient(target), text } }
  // A clinic that asked the QuiroFlow team for help: its own thread.
  if (channel === 'support') return { url: '/api/support/reply', body: { recipientId: target.externalContactId, text } }
  return { url: '/api/whatsapp/inbox-send', body: { ...phoneRecipient(target), text, replyToMessageId } }
}

/** A photo, video, voice note or document: WhatsApp only. */
export function inboxMediaSendRequest(target: InboxSendTarget, media: InboxMediaPayload, replyToMessageId?: string): InboxSendRequest {
  return { url: '/api/whatsapp/inbox-send', body: { ...phoneRecipient(target), ...media, replyToMessageId } }
}
