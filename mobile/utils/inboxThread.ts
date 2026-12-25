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
