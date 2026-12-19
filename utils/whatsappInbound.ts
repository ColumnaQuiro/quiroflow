// What the Inbox shows for an inbound WhatsApp message that is not text or
// media.
//
// A plain module (no Nuxt auto-imports) so the unit tests can pin it.

export interface InboundNonTextMessage {
  type: string
  reaction?: { message_id?: string; emoji?: string }
  location?: { latitude?: number; longitude?: number; name?: string; address?: string }
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[] }[]
}

/** How a stored reaction starts: what isReactionBody looks for. */
export const REACTION_PREFIX = 'Ha reaccionado con '

/** Whether a stored message is a reaction (see inboundNonTextBody). */
export function isReactionBody(text: string | null | undefined): boolean {
  return Boolean(text?.startsWith(REACTION_PREFIX))
}

/**
 * The line stored for a reaction, a location, a shared contact or a type
 * WhatsApp does not hand to the Cloud API. The webhook read only text,
 * buttons and media, so all of these arrived as an empty bubble: a patient
 * reacting 👍 to the receptionist's "your visit is moved" looked like a
 * message nobody could read.
 *
 * Null for a type that is handled elsewhere (text, buttons, media). A
 * reaction with no emoji is one being taken back, and is not a message at all
 * -- skipReaction says so.
 */
export function inboundNonTextBody(msg: InboundNonTextMessage): string | null {
  switch (msg.type) {
    case 'reaction':
      return msg.reaction?.emoji ? `${REACTION_PREFIX}${msg.reaction.emoji}` : null
    case 'location': {
      const loc = msg.location
      if (!loc) return '📍 Ubicación'
      const label = [loc.name, loc.address].filter((s) => s?.trim()).join(', ')
      const map = typeof loc.latitude === 'number' && typeof loc.longitude === 'number' ? ` https://maps.google.com/?q=${loc.latitude},${loc.longitude}` : ''
      return `📍 Ubicación${label ? `: ${label}` : ''}${map}`
    }
    case 'contacts': {
      const people = (msg.contacts ?? []).map((c) => [c.name?.formatted_name, c.phones?.[0]?.phone].filter(Boolean).join(' ')).filter(Boolean)
      return `👤 Contacto${people.length ? `: ${people.join('; ')}` : ''}`
    }
    case 'text':
    case 'button':
    case 'interactive':
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
    case 'sticker':
      return null
    default:
      // 'unsupported' (a poll, a view-once photo, an edited message...) and
      // anything Meta adds later.
      return '(Mensaje que WhatsApp no permite mostrar aquí: míralo en el teléfono)'
  }
}

/**
 * What a reaction is about: the wamid of the message it reacts to, and the
 * emoji -- null when the reaction is being taken back. Null for anything
 * that is not a reaction, or one that names no message.
 */
export function reactionOn(msg: InboundNonTextMessage): { messageId: string; emoji: string | null } | null {
  if (msg.type !== 'reaction' || !msg.reaction?.message_id) return null
  return { messageId: msg.reaction.message_id, emoji: msg.reaction.emoji || null }
}

/** The emoji of a stored reaction line ("Ha reaccionado con 👍"), for drawing it small. */
export function reactionEmoji(text: string | null | undefined): string | null {
  return isReactionBody(text) ? text!.slice(REACTION_PREFIX.length).trim() || null : null
}

/** A reaction being removed: nothing to show, and nothing to answer. */
export function skipReaction(msg: InboundNonTextMessage): boolean {
  return msg.type === 'reaction' && !msg.reaction?.emoji
}

/**
 * What Meta attaches to the first message someone sends from an ad that
 * opens WhatsApp ("Click to WhatsApp", or a lead form ending in WhatsApp):
 * messages[].referral. source_type 'ad' for an ad, 'post' for an organic
 * post's message button.
 */
export interface InboundReferral {
  source_type?: string
  source_id?: string
  source_url?: string
  headline?: string
  body?: string
  ctwa_clid?: string
}

/**
 * The ad this message came from, as lead_attribution.ad -- its headline, or
 * its id when it has none. Null when it did not come from an ad.
 *
 * Read on arrival because the form behind the same ad, which carries the
 * campaign, reaches us later -- half an hour later on 27 Nov 2026 -- and
 * until it does the lead looked like someone who had simply written in. The
 * receptionist answered in that gap and quoted QuiroBalance's 70 € first
 * visit to someone the ad had promised 50 €.
 */
export function adFromReferral(referral: InboundReferral | null | undefined): string | null {
  if (referral?.source_type !== 'ad') return null
  const label = (referral.headline ?? '').replace(/\s+/g, ' ').trim() || (referral.source_id ?? '').trim()
  return (label || 'Meta Ads').slice(0, 255)
}

/** The reactions offered on a message in the Inbox, as WhatsApp offers them. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const

/**
 * Whether a string is one emoji the clinic may react with: a pictograph and
 * its modifiers (skin tone, variation selector, joined sequences), nothing
 * else. An empty string is a reaction being taken back, checked by the caller.
 */
export function isReactionEmoji(value: string): boolean {
  if (!value || value.length > 16) return false
  return /^\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|️|‍\p{Extended_Pictographic})*️?$/u.test(value)
}

/**
 * Whether the clinic can react to a stored message from the Inbox: a
 * WhatsApp message Meta knows (it has a wamid, so it was sent or received),
 * not a reaction line of its own, not refused, and younger than the 30 days
 * WhatsApp allows a reaction on. The 24h window is the thread's, checked
 * beside this.
 */
export function reactableMessage(m: { channel?: string | null; status?: string | null; body_preview?: string | null; media_type?: string | null; created_at: string; pending?: boolean }, now = Date.now()): boolean {
  if ((m.channel ?? 'whatsapp') !== 'whatsapp' || m.pending) return false
  if (m.status === 'failed' || m.status === 'pending') return false
  if (isReactionBody(m.body_preview) && !m.media_type) return false
  return now - new Date(m.created_at).getTime() < 30 * 24 * 60 * 60 * 1000
}

/**
 * The phone number an inbound message came from, or null when it carries
 * none. Meta sends bare E.164 digits in `from`; on 18 Dec 2026 messages
 * started arriving without it (most likely senders with a WhatsApp username,
 * whom Meta identifies by a business-scoped user id instead), and the webhook,
 * which files everything by number, threw on them and lost the rest of the
 * batch.
 */
export function inboundSenderPhone(msg: { from?: string | null }): string | null {
  return msg.from?.trim() || null
}
