import { noteRefusedWhatsAppSend } from './whatsappDisconnections'

// Shared by the internal send endpoint (Inbox composer, recall/confirmation
// sends), the public API (n8n etc.), and the inbound webhook's media
// handling -- one place for the Graph API calls instead of three copies.
interface WhatsAppAccount {
  whatsapp_phone_number_id: string
  whatsapp_access_token: string
}

// Read per call from runtime config (NUXT_META_GRAPH_BASE_URL), never a
// constant: tests point it at a local stub, and a hard-coded host kept every
// send made from here out of reach of the e2e suite.
const graphBase = (): string => useRuntimeConfig().metaGraphBaseUrl

// WhatsApp only allows free-form (non-template) messages within 24h of the
// customer's last inbound message; outside that window Meta rejects
// anything that isn't a pre-approved template.
export function isWithin24hWindow(lastInboundAt: string | null): boolean {
  if (!lastInboundAt) return false
  return Date.now() - new Date(lastInboundAt).getTime() < 24 * 60 * 60 * 1000
}

async function metaSend(account: WhatsAppAccount, payload: Record<string, unknown>): Promise<string | null> {
  const response = await $fetch<{ messages?: { id: string }[] }>(`${graphBase()}/${account.whatsapp_phone_number_id}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
    body: { messaging_product: 'whatsapp', ...payload },
  }).catch(async (err) => {
    await noteRefusedWhatsAppSend(account.whatsapp_phone_number_id, err)
    throw err
  })
  return response.messages?.[0]?.id ?? null
}

export async function sendWhatsAppTemplate(
  account: WhatsAppAccount,
  to: string,
  templateName: string,
  templateLanguage: string,
  variables: string[],
  headerComponent?: Record<string, unknown>,
  /**
   * Adds whatever else the template needs (fillTemplateComponents): a
   * heading, a file or a place, a link's or a code's value. Without it the
   * components go exactly as built here.
   */
  complete?: (components: Record<string, unknown>[]) => Promise<Record<string, unknown>[]>,
) {
  let components: Record<string, unknown>[] = []
  if (headerComponent) components.push(headerComponent)
  if (variables.length > 0) components.push({ type: 'body', parameters: variables.map((v) => ({ type: 'text', text: v })) })
  if (complete) components = await complete(components)
  return metaSend(account, { to, type: 'template', template: { name: templateName, language: { code: templateLanguage }, components } })
}

/**
 * Reacts to a message (wamid) with an emoji, or takes the reaction back with
 * an empty one. Free-form like text, so only inside the 24h window; WhatsApp
 * also refuses a reaction on a message older than 30 days -- that one is
 * accepted here and reported failed later, by status webhook.
 */
export async function sendWhatsAppReaction(account: WhatsAppAccount, to: string, messageId: string, emoji: string) {
  return metaSend(account, { recipient_type: 'individual', to, type: 'reaction', reaction: { message_id: messageId, emoji } })
}

/** Quotes a message (its wamid) above the one being sent, as "Reply" does on the phone. */
const quoting = (replyTo?: string | null) => (replyTo ? { context: { message_id: replyTo } } : {})

export async function sendWhatsAppText(account: WhatsAppAccount, to: string, body: string, replyTo?: string | null) {
  return metaSend(account, { to, type: 'text', text: { body, preview_url: false }, ...quoting(replyTo) })
}

/**
 * Shows "typing…" on their phone, for up to 25 seconds or until the reply
 * arrives. WhatsApp ties it to the message being answered (its wamid) and
 * marks that message as read at the same time: there is no way to ask for one
 * without the other.
 */
export async function sendWhatsAppTyping(account: WhatsAppAccount, messageId: string) {
  await metaSend(account, { status: 'read', message_id: messageId, typing_indicator: { type: 'text' } })
}

/**
 * Text with a list of choices to tap (an interactive list message): free-form,
 * so only inside the 24h window, like any text. A tap comes back to the
 * webhook as interactive.list_reply with the row's id and title. WhatsApp
 * caps a row title at 24 characters, the button at 20 and the rows at 10, and
 * refuses the whole message over any of them -- callers pass fixed lists
 * (utils/cancellationReason.ts) held to those limits by their tests.
 */
export async function sendWhatsAppChoices(account: WhatsAppAccount, to: string, body: string, choices: WhatsAppChoices) {
  // Three or fewer are reply buttons: shown under the message and chosen
  // with one tap, where a list has to be opened first. A button's title is
  // capped at 20 characters, and a tap comes back as interactive.button_reply.
  if (choices.rows.length <= 3 && choices.rows.every((row) => row.title.length <= 20)) {
    return metaSend(account, {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body.slice(0, 1024) },
        action: { buttons: choices.rows.map((row) => ({ type: 'reply', reply: { id: row.id, title: row.title } })) },
      },
    })
  }
  return metaSend(account, {
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: body.slice(0, 4096) },
      action: { button: choices.button, sections: [{ rows: choices.rows.slice(0, 10) }] },
    },
  })
}

/**
 * A message whose button opens a flow -- screens inside WhatsApp, the
 * clinic's calendar (whatsappCalendarSend.ts). Free-form, so only inside the
 * 24h window. `data_exchange`: the first screen is asked of our endpoint when
 * the button is tapped, so it shows the diary as it is then and not as it was
 * when the message was sent.
 */
export async function sendWhatsAppFlow(account: WhatsAppAccount, to: string, body: string, flow: WhatsAppFlow) {
  return metaSend(account, {
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'flow',
      body: { text: body.slice(0, 1024) },
      action: {
        name: 'flow',
        parameters: { flow_message_version: '3', flow_id: flow.flowId, flow_cta: flow.button.slice(0, 30), flow_token: flow.token, flow_action: 'data_exchange' },
      },
    },
  })
}

export interface WhatsAppFlow {
  flowId: string
  /** What Meta hands back with every screen: whatsapp_calendar_links.id. */
  token: string
  button: string
}

export interface WhatsAppChoices {
  /** The button that opens the list. */
  button: string
  rows: { id: string; title: string }[]
}

export type MediaKind = 'image' | 'video' | 'audio' | 'document' | 'sticker'

export async function sendWhatsAppMedia(
  account: WhatsAppAccount,
  to: string,
  mediaType: MediaKind,
  mediaId: string,
  opts?: { caption?: string; filename?: string; replyTo?: string | null },
) {
  const mediaObj: Record<string, unknown> = { id: mediaId }
  if (opts?.caption && (mediaType === 'image' || mediaType === 'video' || mediaType === 'document')) mediaObj.caption = opts.caption
  if (opts?.filename && mediaType === 'document') mediaObj.filename = opts.filename
  return metaSend(account, { to, type: mediaType, [mediaType]: mediaObj, ...quoting(opts?.replyTo) })
}

/**
 * A file by link rather than by uploaded id: what a private Storage file
 * goes out as, through a short-lived signed URL (Meta fetches it at send).
 */
export async function sendWhatsAppMediaLink(account: WhatsAppAccount, to: string, mediaType: MediaKind, link: string) {
  return metaSend(account, { to, type: mediaType, [mediaType]: { link } })
}

// Meta's media upload is strict about the Content-Type matching exactly
// one of its documented values -- notably, a codec parameter (as
// MediaRecorder reports it, e.g. "audio/mp4; codecs=mp4a.40.2") makes Meta
// reject the file with "however on processing it is of type
// application/octet-stream", since that string isn't one of the exact
// types it recognizes. audio/ogg is the one documented exception where
// Meta actually requires the codec parameter, so it's kept verbatim.
function normalizeMimeTypeForMeta(mimeType: string): string {
  if (mimeType.startsWith('audio/ogg')) return 'audio/ogg; codecs=opus'
  return mimeType.split(';')[0].trim()
}

// Uploads a local file to Meta so a send call can reference it by id --
// avoids needing to expose a public URL for outbound media.
export async function uploadMediaToMeta(account: WhatsAppAccount, fileBuffer: Buffer, mimeType: string, filename: string): Promise<string> {
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  // TypeScript 5.9 reads a Buffer as possibly SharedArrayBuffer-backed, which
  // is not a BlobPart; Node never makes one that way.
  form.append('file', new Blob([fileBuffer as Buffer<ArrayBuffer>], { type: normalizeMimeTypeForMeta(mimeType) }), filename)
  const response = await $fetch<{ id: string }>(`${graphBase()}/${account.whatsapp_phone_number_id}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
    body: form,
  })
  return response.id
}

// Downloads inbound media: Meta's webhook only ever gives a media id, never
// the bytes, so this is a two-step resolve-url-then-fetch.
export async function downloadMetaMedia(account: WhatsAppAccount, mediaId: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const info = await $fetch<{ url: string; mime_type: string }>(`${graphBase()}/${mediaId}`, {
    headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
  })
  const arrayBuffer = await $fetch<ArrayBuffer>(info.url, {
    headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
    responseType: 'arrayBuffer',
  })
  return { buffer: Buffer.from(arrayBuffer), mimeType: info.mime_type }
}

export function extensionForMimeType(mimeType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/3gpp': '3gp',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/amr': 'amr',
    'application/pdf': 'pdf',
  }
  return map[mimeType] ?? mimeType.split('/')[1]?.split(';')[0] ?? 'bin'
}
