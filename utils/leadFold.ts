import { phoneMatches } from './phone'

// One person, one lead, when an ad form ends in WhatsApp.
//
// A Meta lead form can finish by opening WhatsApp with the answers already
// typed, so the person's first act is a message. That message reaches the
// WhatsApp webhook at once and becomes a lead (whatsappLeads.ts), which the
// receptionist starts answering. The form itself arrives minutes later
// through the leadgen webhook -- 2 to 35 minutes, on the first four (21-23
// Nov 2026) -- and was deduplicated only on Meta's lead id, which the
// WhatsApp lead does not carry. So it became a second lead with the same
// number, and that one started the clinic's welcome drip.
//
// Each lead had its own conversation and neither saw the other's: the drip
// welcomed somebody the receptionist had already offered times to, the
// receptionist nudged somebody who had already booked on the other lead, and
// quoted the full price because nothing on its lead said "came from the ad".
//
// So a form whose number matches a WhatsApp lead that wrote in recently is
// filed onto that lead instead.

/** How recent a WhatsApp lead must be for a form to be the same enquiry. */
export const FOLD_WINDOW_DAYS = 7

/**
 * How recent one that has already booked must be. Answered at once by the
 * receptionist, or booking on the web by themselves, people became patients
 * before their form reached us, 12 to 65 minutes later -- and the form was
 * then filed as a second lead, which got the welcome messages and, once,
 * answered them for a whole day with nobody reading (18-25 Dec 2026).
 */
export const FOLD_BOOKED_HOURS = 48
/** Leads a form may be the second half of: a WhatsApp message, or a visit booked online. */
// Split, not a pair of strings: the i18n extractor reads those as [en, es].
export const FOLD_SOURCES = 'whatsapp booking'.split(' ')

export interface FoldCandidate {
  id: string
  phone: string | null
  stage: string
  patient_id: string | null
  external_source: string | null
  created_at: string
}

/**
 * The WhatsApp lead this form submission belongs to, or null to file a new
 * lead. The newest that matches: started by a WhatsApp message, the same
 * number, written in within the window, and still an open enquiry -- or one
 * that booked in the last FOLD_BOOKED_HOURS. One that became a patient
 * before that, or was marked lost, is history, and a new form from that
 * person is a new enquiry.
 */
export function whatsAppLeadToFoldInto<T extends FoldCandidate>(candidates: T[], formPhone: string | null | undefined, now = new Date()): T | null {
  const digits = (formPhone ?? '').replace(/\D/g, '')
  if (!digits) return null
  const since = now.getTime() - FOLD_WINDOW_DAYS * 86_400_000
  const open = candidates
    .filter((c) => FOLD_SOURCES.includes(c.external_source ?? '') && c.stage !== 'lost')
    .filter((c) => !hasBooked(c) || now.getTime() - new Date(c.created_at).getTime() < FOLD_BOOKED_HOURS * 3600_000)
    .filter((c) => new Date(c.created_at).getTime() >= since)
    .filter((c) => c.phone && phoneMatches(c.phone, 'ES', digits))
  open.sort((a, b) => b.created_at.localeCompare(a.created_at))
  return open[0] ?? null
}

/** Whether that lead already has its visit: nothing is left to welcome or chase. */
export function hasBooked(lead: Pick<FoldCandidate, 'patient_id' | 'stage' | 'external_source'>): boolean {
  return Boolean(lead.patient_id) || lead.stage === 'converted' || lead.external_source === 'booking'
}
