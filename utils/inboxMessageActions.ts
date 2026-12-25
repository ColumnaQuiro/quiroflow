// What can be done with one message of an Inbox conversation, and how a quoted
// one is shown: shared by the web Inbox (InboxMessageRow) and the staff app
// (InboxMessageFocus, InboxBubble). No `~` imports, for that reason.

/** The message a reply quotes, as it is drawn: who wrote it, and what it said. */
export interface InboxQuote {
  author: string
  text: string
}

/** One row of a message's menu. */
export interface InboxMessageAction {
  key: string
  label: string
  /** An SVG path on a 24px grid. */
  icon: string
  danger?: boolean
  /** The quicker way to do the same, said at the end of the row. */
  hint?: string
  run: () => void
}

export const MESSAGE_ACTION_ICONS = {
  reply: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6v1',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 13h9.4l.8-13',
  retry: 'M20 11a8 8 0 1 0-2.3 6M20 5v6h-6',
  note: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
} as const

/** A message as quoting sees it, whichever thread it is in (useInboxQuoting). */
export interface QuotableMessage extends InboxQuote {
  id: string
  /** Meta's id for it: what a reply quotes. */
  wamid?: string | null
  /** The message this one answers, by its wamid. */
  replyTo?: string | null
  /** Written by them, not by the clinic. */
  theirs: boolean
}

/** A file ready to go: what the send route takes, and the browser's own copy to draw meanwhile. */
export interface InboxOutgoingFile {
  base64: string
  mimeType: string
  filename: string
  kind: 'image' | 'video' | 'audio' | 'document'
  caption?: string
  url?: string
}
