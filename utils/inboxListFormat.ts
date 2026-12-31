// The words on each row of the Inbox's conversation list: when, what, which
// channel, and how long is left to answer. They lived inside pages/inbox.vue;
// they are here so the list's own component and the page read them from one
// place. Relative imports only: the staff app auto-imports this directory too.
import { formatTime } from './billing'
import { startOfDay } from './localDates'
import { regionalLocale } from './uiLanguage'
import { clockHourOptions } from './regionalClock'
import { replyWindowPill } from './inboxReplyWindow'

type Translate = (en: string, es: string) => string

/** What a patient row of the list reads of its conversation (components/inbox/ConversationList.vue). */
export interface InboxListConversation {
  key: string
  patientId: string | null
  name: string
  channel: string
  lastMessage: { direction: string; channel: string; created_at: string; body_preview: string | null; template_name: string | null; media_type: string | null } | null
  unread: boolean
  assignedTo?: string | null
  labelIds?: string[]
  snoozedUntil?: string | null
  followUp?: boolean
}

const CHANNEL_NAMES: Record<string, [string, string]> = {
  whatsapp: ['WhatsApp', 'WhatsApp'],
  sms: ['SMS', 'SMS'],
  instagram: ['Instagram', 'Instagram'],
  messenger: ['Messenger', 'Messenger'],
  webchat: ['Website chat', 'Chat de la web'],
  in_app: ['App', 'App'],
  support: ['QuiroFlow help', 'Ayuda de QuiroFlow'],
}

/** The channel's name; one not listed here falls back to `others` (the Growth inbox's labels), then to its own key. */
export function inboxChannelName(channel: string, t: Translate, others: Record<string, string> = {}): string {
  const pair = CHANNEL_NAMES[channel]
  return pair ? t(pair[0], pair[1]) : (others[channel] ?? channel)
}

/**
 * The row's timestamp, WhatsApp-style: a bare hour today loses meaning for
 * anything older, so it steps down in precision the further back it goes --
 * hour today, "Yesterday", the weekday name within the last week, then a full
 * date beyond that.
 */
export function inboxListTime(iso: string, t: Translate, now = new Date()): string {
  const d = new Date(iso)
  const diffDays = Math.round((startOfDay(now).getTime() - startOfDay(d).getTime()) / 86400000)
  if (diffDays === 0) return formatTime(d)
  if (diffDays === 1) return t('Yesterday', 'Ayer')
  if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long' })
  const dayMonth = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
  // The year only when it is not this one: in a 390px column "/2026" on
  // every row was noise, and its absence is what marks last year's threads.
  return d.getFullYear() === now.getFullYear() ? dayMonth : `${dayMonth}/${d.getFullYear()}`
}

const MEDIA_TYPE_LABELS: Record<string, [string, string]> = {
  image: ['Image', 'Imagen'],
  video: ['Video', 'Vídeo'],
  audio: ['Audio', 'Audio'],
  document: ['Document', 'Documento'],
  sticker: ['Sticker', 'Sticker'],
}

/** "Image", "Document"… for a message that carries a file. */
export function inboxMediaTypeLabel(mediaType: string, t: Translate): string {
  const pair = MEDIA_TYPE_LABELS[mediaType]
  if (pair) return t(pair[0], pair[1])
  return `${mediaType[0]!.toUpperCase()}${mediaType.slice(1)}`
}

/** What the row says of its last message: the file's kind and caption, a template's text or name, or the text. */
export function inboxPreviewText(m: { media_type: string | null; template_name: string | null; body_preview: string | null }, t: Translate): string {
  if (m.media_type) return `${inboxMediaTypeLabel(m.media_type, t)}${m.body_preview ? ` — ${m.body_preview}` : ''}`
  if (m.template_name) return m.body_preview ?? `${t('Template', 'Plantilla')}: ${m.template_name}`
  return m.body_preview ?? '—'
}

/** The row's avatar: two initials, "#" for a bare number, "?" for nothing. */
export function inboxAvatarInitials(name: string): string {
  const parts = name.replace(/^\+/, '').split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (/^\d/.test(parts[0]!)) return '#'
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
}

/** When a snoozed conversation comes back: "Fri 19 Dec, 09:00". */
export function inboxSnoozeWhen(iso: string, t: Translate): string {
  return new Date(iso).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'short', day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })
}

/** How long is left to answer a patient thread freely (utils/inboxReplyWindow), from its last message. */
export function inboxMessageWindowPill(m: { direction: string; channel: string; created_at: string; body_preview: string | null; media_type: string | null } | null | undefined, now: number) {
  return m ? replyWindowPill({ direction: m.direction, channel: m.channel, at: m.created_at, body: m.body_preview, mediaType: m.media_type }, now) : null
}

/** The same for a lead's thread (useGrowthConversations' row). */
export function inboxLeadWindowPill(c: { lastDirection?: string; channel: string; lastMessageAt: string; preview: string; lastMediaType?: string | null }, now: number) {
  if (!c.lastDirection) return null
  return replyWindowPill({ direction: c.lastDirection, channel: c.channel, at: c.lastMessageAt, body: c.preview, mediaType: c.lastMediaType }, now)
}

/** The conversation a right-click in the list was on (components/inbox/RowMenu). */
export interface InboxRowMenuTarget {
  key: string
  name: string
  unread: boolean
  assignedTo: string | null
  snoozedUntil: string | null
  archived: boolean
  /** A lead's thread has neither: they are kept per patient conversation. */
  archivable: boolean
  labels: boolean
}
