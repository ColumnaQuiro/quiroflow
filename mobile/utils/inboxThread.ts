// What the staff app's open conversation is drawn from, shared by the pieces
// it is made of (PractitionerInbox, InboxBubble, InboxMessageFocus).

export interface InboxThreadMessage {
  id: string
  patient_id: string | null
  phone_number: string | null
  /** Who the conversation is with when there is no phone -- an Instagram IGSID. */
  external_contact_id: string | null
  /** Set on a lead's message (somebody not yet a patient). */
  lead_id: string | null
  direction: string
  status: string
  body_preview: string | null
  template_name: string | null
  media_type: string | null
  media_storage_path: string | null
  media_mime_type: string | null
  media_filename: string | null
  channel: string
  created_at: string
  /** Meta's id for it: what a reply quotes. Null on the other channels. */
  wamid?: string | null
  /** The message this one answers, by its wamid. */
  reply_to_wamid?: string | null
  /** Sent by the AI receptionist on its own -- labelled for the team, never the patient. */
  sent_by_ai?: boolean
  /** 'business_app': written from the WhatsApp Business app on the clinic's phone (Coexistence). */
  origin?: string | null
  /** In-app message a family member wrote for this patient (family accounts): their name. */
  sent_by_name?: string | null
  /** The patient's WhatsApp reaction to this message, drawn on it (ReactionBadge). */
  contact_reaction?: string | null
  /** The clinic's own reaction, from here, the web or the WhatsApp Business app. */
  clinic_reaction?: string | null
  pending?: boolean
}

/** The message a reply quotes, as it is drawn: who wrote it, and what it said. */
export interface InboxQuote {
  author: string
  text: string
}

/** One row of the menu under a message held down (InboxMessageFocus). */
export interface InboxMessageAction {
  key: string
  label: string
  /** An SVG path on a 24px grid. */
  icon: string
  danger?: boolean
  run: () => void
}

export const MESSAGE_ACTION_ICONS = {
  reply: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6v1',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 13h9.4l.8-13',
  retry: 'M20 11a8 8 0 1 0-2.3 6M20 5v6h-6',
  note: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
} as const
