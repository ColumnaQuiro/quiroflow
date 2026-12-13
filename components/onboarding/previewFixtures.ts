// Demo content for the onboarding right panel.
//
// Everything here is invented and never reaches the API: onboarding runs
// before an account exists, so there is nothing real to show and nothing to
// query. Keeping it in one file is what stops plausible-looking fake patients
// leaking into a component someone later reuses on a real screen.
//
// Dates are fixed rather than computed from `new Date()`. These pages
// server-render, and a week derived at render time can differ between the
// server and the client across midnight, which hydrates as a mismatch. A
// preview of a product does not need to be on today's date.
//
// Every name here is invented AND was checked against the production
// patients and team_members tables before being committed -- none of them
// matches a real person. Do that check before adding a name to this file,
// not after: an earlier draft carried a practitioner name over from an old
// form placeholder, and it turned out to belong to a real record. A
// plausible Spanish name is not the same as a safe one, and the only way to
// tell the two apart is to look.
//
// The phone number is 600 00 00 00 for the same reason: all-zero after the
// prefix, so it reads as a format example and cannot belong to anybody.

export type PreviewTone = 'brand' | 'success' | 'neutral'

export interface PreviewAppointment {
  /** 0 = Monday, 4 = Friday. */
  day: number
  /** 0 = 09:00, 4 = 13:00. */
  slot: number
  patient: string
  patientEs?: string
  detail: string
  detailEs: string
  tone: PreviewTone
}

export const PREVIEW_WEEK = { label: 'Week of 21 Sep', labelEs: 'Semana del 21 sep' }

export const PREVIEW_DAYS = [
  { name: 'Mon', nameEs: 'Lun', date: '21' },
  { name: 'Tue', nameEs: 'Mar', date: '22' },
  { name: 'Wed', nameEs: 'Mié', date: '23' },
  { name: 'Thu', nameEs: 'Jue', date: '24' },
  { name: 'Fri', nameEs: 'Vie', date: '25' },
]

export const PREVIEW_SLOTS = ['09:00', '10:00', '11:00', '12:00', '13:00']

export const PREVIEW_APPOINTMENTS: PreviewAppointment[] = [
  { day: 0, slot: 0, patient: 'Lucía Ferrer', detail: 'Adjustment · Sala 1', detailEs: 'Ajuste · Sala 1', tone: 'brand' },
  { day: 2, slot: 0, patient: 'Paula Marín', detail: 'Initial Assessment · Sala 2', detailEs: 'Primera visita · Sala 2', tone: 'success' },
  { day: 1, slot: 1, patient: 'Nerea Sanz', detail: 'Adjustment · Sala 1', detailEs: 'Ajuste · Sala 1', tone: 'brand' },
  { day: 4, slot: 1, patient: 'Hugo Peris', detail: 'Adjustment · Sala 2', detailEs: 'Ajuste · Sala 2', tone: 'brand' },
  { day: 0, slot: 2, patient: 'Marc Oliver', detail: 'Initial Assessment · Sala 2', detailEs: 'Primera visita · Sala 2', tone: 'success' },
  { day: 3, slot: 2, patient: 'Clara Vidal', detail: 'Adjustment · Sala 1', detailEs: 'Ajuste · Sala 1', tone: 'brand' },
  { day: 1, slot: 3, patient: 'David Roca', detail: 'Follow-up · Sala 1', detailEs: 'Revisión · Sala 1', tone: 'neutral' },
  { day: 4, slot: 3, patient: 'Blocked', patientEs: 'Bloqueado', detail: 'Clinic admin', detailEs: 'Gestión de la clínica', tone: 'neutral' },
  { day: 2, slot: 4, patient: 'Iván Torres', detail: 'Adjustment · Sala 1', detailEs: 'Ajuste · Sala 1', tone: 'brand' },
]

/** Neutral stand-ins for step 2's live-bound preview before anything is typed. */
export const PREVIEW_PLACEHOLDERS = {
  practice: { en: 'Your clinic', es: 'Tu clínica' },
}

/**
 * The booking-URL slug. Mirrors how a clinic slug is built elsewhere: accents
 * folded, anything non-alphanumeric collapsed to a single hyphen.
 */
export function previewSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
