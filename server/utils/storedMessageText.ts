/**
 * The text of a message as whatsapp_messages.body_preview keeps it. Despite
 * the column's name it is what the Inbox shows as the whole message, so it
 * holds all of it: every channel's own limit is well under this one (WhatsApp
 * 4096 characters, Messenger 2000, Instagram 1000), including WhatsApp's
 * counted in emoji, which take two units each here, plus the choices listed
 * under an offer.
 *
 * It used to be cut at 2000, so a longer WhatsApp arrived whole on the phone
 * and ended mid-sentence in the Inbox. What is left is only a ceiling against
 * a payload no channel should produce.
 */
export const STORED_MESSAGE_MAX = 10_000

export function storedMessageText(text: string): string
export function storedMessageText(text: string | null | undefined): string | null
export function storedMessageText(text: string | null | undefined): string | null {
  return text == null ? null : text.slice(0, STORED_MESSAGE_MAX)
}
