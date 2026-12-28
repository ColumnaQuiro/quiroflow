// Where an appointment is in the visit, as ONE value.
//
// The row answers that question across six columns written by four different
// things: `status` by staff, `confirmation_status` by the WhatsApp webhook,
// `source` by whoever booked it, and the three flow timestamps by the front
// desk as the patient moves through the clinic. The calendar used to read a
// different subset in each place -- the block colour from one, the hover pill
// from another, the flow tracker from a third -- so the same appointment could
// read "Confirmed" on the card and "Arrived" in the sidebar at once.
//
// Everything that draws a stage (the block's border and label, the counts
// row, the hover card, the panel's stage track) reads it from here, so they
// cannot disagree. Pure and exported on its own for the same reason as
// utils/visitPayment.ts: the rules are worth pinning without a browser.

import { appointmentReminderDecision, type ReminderCandidate } from './appointmentReminderDue'

export type AppointmentStage =
  | 'pending' // staff booking, confirmation sent, no answer yet
  | 'online' // booked by the patient online, not yet confirmed
  | 'resched' // the patient asked to move it, by WhatsApp or at the desk (utils/changeRequest)
  | 'confirmed'
  | 'arrived' // in the building: checked in, or at the desk
  // With the practitioner ("En consulta"): an optional step after the
  // arrival, stamped in flow_with_practitioner_at. Retired on 6 Dec 2026 and
  // brought back as an option on 10 Dec (a clinic asked for it, and the
  // patient-flow report measures waits and sessions only from it).
  | 'withp'
  // Out of the room, still to pay: a step until 6 Dec 2026. Never derived
  // any more -- a visit carrying flow_checkout_at reads as 'arrived' -- and
  // kept in the type only so code that still names it compiles.
  | 'checkout'
  | 'completed'
  | 'noshow'
  | 'cancelled' // not one of the grid's stages: a cancelled visit leaves the grid

export interface StageInput {
  status: string
  confirmation_status: string | null
  source: string | null
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  // What the reminder rule reads (utils/appointmentReminderDue). Optional
  // because only a caller that also passes the clinic's reminder settings
  // needs them; without both, a staff booking reads as it always did.
  starts_at?: string
  created_at?: string
  confirmation_sent_at?: string | null
  reminder_claimed_at?: string | null
  rescheduled?: boolean | null
}

/** The clinic's appointment reminder, as accounts holds it (useReminderSettings). */
export interface ReminderSettings {
  enabled: boolean
  /** Days before the visit, sent at 10:00 in `timeZone`. */
  daysBefore: number
  timeZone: string
}

/**
 * Whether this visit's reminder -- the message that asks the patient to
 * confirm -- is still to go out. The cron's own verdict, so the calendar and
 * the sender cannot disagree: due later, or due now and waiting for the next
 * tick. The clinic's lead time, not the patient's own override, which the
 * calendar does not load; the two only differ about a visit within a couple
 * of hours of its start, where the reminder is skipped anyway.
 */
export function reminderStillToCome(a: StageInput, reminders: ReminderSettings | null | undefined, now: Date = new Date()): boolean {
  if (!reminders?.enabled || !a.starts_at || !a.created_at) return false
  const candidate: ReminderCandidate = {
    starts_at: a.starts_at,
    created_at: a.created_at,
    confirmation_sent_at: a.confirmation_sent_at ?? null,
    reminder_claimed_at: a.reminder_claimed_at ?? null,
    rescheduled: a.rescheduled ?? null,
  }
  const decision = appointmentReminderDecision(candidate, { days: reminders.daysBefore, timeZone: reminders.timeZone }, now)
  return decision === 'not_yet' || decision === 'send'
}

export function appointmentStage(a: StageInput, reminders?: ReminderSettings | null, now: Date = new Date()): AppointmentStage {
  if (a.status === 'cancelled') return 'cancelled'
  if (a.status === 'completed') return 'completed'
  if (a.status === 'no_show') return 'noshow'

  // Once the patient is in the building, what they said about coming no
  // longer matters: someone who asked to reschedule and then turned up anyway
  // has arrived, not "wants to change". With the practitioner ("En consulta",
  // the optional second step) until they leave the room; a visit stamped
  // under the retired "Pasa a cobro" step (flow_checkout_at) has left it and
  // reads as arrived, with or without its check-in.
  if (a.flow_with_practitioner_at && !a.flow_checkout_at) return 'withp'
  if (a.checked_in_at || a.flow_with_practitioner_at || a.flow_checkout_at) return 'arrived'

  if (a.confirmation_status === 'reschedule_requested') return 'resched'
  if (a.confirmation_status === 'confirmed') return 'confirmed'

  // An online booking was made by the patient with nobody at the clinic
  // looking at it, so it stays "not firm" until it is confirmed -- whether or
  // not a confirmation message has gone out yet.
  if (a.source === 'online') return 'online'
  if (a.confirmation_status === 'pending') return 'pending'

  // null: nobody has asked the patient yet. At a clinic that sends reminders
  // the question is coming, and until it is answered the visit is not
  // confirmed: reading it as "Confirmada" made next week look settled before
  // a single reminder had gone out (19 Nov 2026: 28 of 29 "confirmed" visits
  // had never been asked), and then flip to "Sin confirmar" the day the
  // reminder went.
  if (reminderStillToCome(a, reminders, now)) return 'pending'

  // Nothing is coming: reminders are off, or this visit's has been dealt
  // with or skipped (booked at the desk an hour before). A staff booking made
  // with the patient on the phone or at the desk is as firm as it gets, and
  // calling it "unconfirmed" would dash the border of every visit at a clinic
  // that has confirmations switched off.
  return 'confirmed'
}

/** Not firm yet: drawn with a dashed border. */
export function isUnconfirmedStage(stage: AppointmentStage): boolean {
  return stage === 'pending' || stage === 'online' || stage === 'resched'
}

/** The patient is in the building, which is what locks "No vino". */
export function hasArrived(stage: AppointmentStage): boolean {
  return stage === 'arrived' || stage === 'withp' || stage === 'checkout' || stage === 'completed'
}

/**
 * Whether to flag "Sin próxima" on a block. Only at the moment someone can do
 * something about it -- while the patient is in the building, or later the
 * same day -- because a visit next week with nothing after it is not yet
 * anyone's problem, and a flag on every such block is noise.
 */
export function needsNextBookingFlag(stage: AppointmentStage, startsAt: string | Date, hasFutureAppointment: boolean, now: Date = new Date()): boolean {
  if (hasFutureAppointment) return false
  if (stage === 'arrived' || stage === 'withp' || stage === 'checkout') return true
  if (stage !== 'completed') return false
  const d = typeof startsAt === 'string' ? new Date(startsAt) : startsAt
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
}

/**
 * How many unfinished forms to flag on a visit (0 for none). Clinics find a
 * patient who has not done their forms, and is not answering the phone,
 * usually does not come -- so this is a warning for the front desk, and it is
 * only worth anything before the patient is with the practitioner: from
 * today on, booked or waiting in reception (where they can still fill them
 * in on a tablet). Past days, finished visits, no-shows and cancellations
 * say nothing, or every old visit of a patient with a stale form would.
 * `pendingForms` is patients.pending_forms (the SQL computed field).
 */
export function pendingFormsFlag(stage: AppointmentStage, startsAt: string | Date, pendingForms: number | null | undefined, now: Date = new Date()): number {
  if (!pendingForms || pendingForms < 0) return 0
  if (!(isUnconfirmedStage(stage) || stage === 'confirmed' || stage === 'arrived')) return 0
  const d = typeof startsAt === 'string' ? new Date(startsAt) : startsAt
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return d >= today ? pendingForms : 0
}

/** "2 forms not completed", for every place pendingFormsFlag is drawn. */
export function pendingFormsLabel(n: number, t: (en: string, es: string) => string): string {
  return n === 1 ? t('Form not completed', 'Formulario sin completar') : t(`${n} forms not completed`, `${n} formularios sin completar`)
}

/** The flow, in order, as the panel's stage track draws it. */
export const STAGE_TRACK = ['confirmed', 'arrived', 'completed'] as const
export type TrackStep = (typeof STAGE_TRACK)[number] | 'withp'

/** The track at a clinic that marks these steps: "En consulta" sits between
 *  the arrival and done when the clinic marks it. */
export function stageTrackFor(steps?: readonly string[] | null): readonly TrackStep[] {
  return steps?.includes('withp') ? ['confirmed', 'arrived', 'withp', 'completed'] : STAGE_TRACK
}

/** How far along the track a stage is; -1 before the patient has confirmed. */
export function trackIndex(stage: AppointmentStage, track: readonly TrackStep[] = STAGE_TRACK): number {
  // "Pasa a cobro" (retired) sits where it always did: in the building; and
  // "En consulta" too, on a track without it.
  if (stage === 'checkout' || (stage === 'withp' && !track.includes('withp'))) stage = 'arrived'
  return (track as readonly string[]).indexOf(stage)
}

/**
 * The one step forward from here, as the panel's primary button offers it.
 * null when there is nothing left to advance (done, cancelled, no-show).
 * `cobrar` is not a flow step of its own: once the patient is in, the next
 * thing to do is take the money, and taking it is what completes the visit.
 */
export type NextStep = 'checkin' | 'withp' | 'charge'
export function nextStep(stage: AppointmentStage): NextStep | null {
  switch (stage) {
    case 'pending':
    case 'online':
    case 'resched':
    case 'confirmed':
      return 'checkin'
    case 'arrived':
    case 'withp':
    case 'checkout':
      return 'charge'
    default:
      return null
  }
}

/**
 * nextStep at a clinic that marks these steps (accounts.calendar_flow_steps).
 * Without 'arrived' the arrival is skipped -- charging is what says the
 * patient came (utils/completeVisit). With 'withp' a patient in the building
 * goes "En consulta" before the charge, and a clinic that marks only that
 * step sends the patient straight in. Omitting `steps` keeps the arrival.
 */
export function nextStepWithin(stage: AppointmentStage, steps?: readonly string[] | null): NextStep | null {
  const n = nextStep(stage)
  const session = !!steps?.includes('withp')
  if (n === 'checkin' && steps && !steps.includes('arrived')) return session ? 'withp' : 'charge'
  if (n === 'charge' && session && (stage === 'arrived' || stage === 'checkout')) return 'withp'
  return n
}

/**
 * What the salida's main button does first: mark the patient as arrived, or
 * charge. Check-in leads only where the clinic marks arrivals
 * (accounts.calendar_flow_steps has 'arrived'), the visit is today and not
 * over yet, and nobody has marked it: the desk opens the visit as the patient
 * walks in. Everything else -- a clinic that does not check in, a patient
 * already in, a visit that has ended or is on another day -- leads with the
 * charge, which needs no step before it (utils/completeVisit).
 */
export function salidaLeadsWith(
  stage: AppointmentStage,
  flowSteps: readonly string[] | null | undefined,
  startsAt: string | Date,
  endsAt: string | Date,
  now: Date = new Date(),
): 'checkin' | 'charge' {
  if (nextStepWithin(stage, flowSteps) !== 'checkin') return 'charge'
  const start = typeof startsAt === 'string' ? new Date(startsAt) : startsAt
  const end = typeof endsAt === 'string' ? new Date(endsAt) : endsAt
  const sameDay = start.getFullYear() === now.getFullYear() && start.getMonth() === now.getMonth() && start.getDate() === now.getDate()
  return sameDay && end > now ? 'checkin' : 'charge'
}

/** The counts row's toggles. `owes` is money, not a stage, but filters the same way. */
export type StageFilter = 'pending' | 'resched' | 'arrived' | 'unprocessed' | 'owes'
export const STAGE_FILTERS: StageFilter[] = ['pending', 'resched', 'arrived', 'unprocessed', 'owes']

/**
 * Processed, the way PracticeHub says it: the visit is closed AND its charge
 * is recorded -- a receipt raised, or a bono session drawn. The calendar
 * strikes a processed visit through, so what is left unstruck on a past day is
 * what still needs someone.
 *
 * `charged` is null while the range's payment details have not arrived; a
 * completed visit then counts as processed rather than flashing up as
 * "unprocessed" for the second it takes them to land.
 *
 * `free` is a visit whose type costs 0 € -- a report, a talk, a review. It
 * has no charge to record, so closing it is processing it. Without this it
 * could never be struck through, however it was closed ("Hecha, sin cobro"
 * included), and it held the cash close every day (a clinic's report,
 * 9 Dec 2026).
 */
export function isProcessedVisit(stage: AppointmentStage, charged: boolean | null, free = false): boolean {
  return stage === 'completed' && (free || charged !== false)
}

/**
 * Its time is over and it is not processed: never closed (booked or
 * arrived), or closed with nothing charged for it. The
 * second is what the cash shift used to be the only place to find
 * ("completed with no charge recorded"). No-shows and cancellations need no
 * processing; a visit still running is not late yet. Nor does one the patient
 * asked to change: nobody came, and it waits for a date, not for a charge (its
 * task in Mi día keeps it in sight).
 */
export function isUnprocessedVisit(stage: AppointmentStage, endsAt: string | Date, charged: boolean | null, now: Date = new Date(), free = false): boolean {
  if (stage === 'noshow' || stage === 'cancelled' || stage === 'resched') return false
  const end = typeof endsAt === 'string' ? new Date(endsAt) : endsAt
  if (end > now) return false
  return !isProcessedVisit(stage, charged, free)
}

export function matchesFilter(filter: StageFilter, stage: AppointmentStage, owesCents: number, unprocessed = false): boolean {
  switch (filter) {
    case 'pending':
      // Online bookings are "sin confirmar" too; the chip is about who still
      // has to be chased, and the source does not change the chasing.
      return stage === 'pending' || stage === 'online'
    case 'owes':
      return owesCents > 0
    case 'unprocessed':
      return unprocessed
    case 'arrived':
      return stage === 'arrived' || stage === 'withp' || stage === 'checkout'
    default:
      return stage === filter
  }
}

export interface CountsInput {
  stage: AppointmentStage
  patientId: string
  owesCents: number
  /** isUnprocessedVisit, worked out by the caller (it needs the time and the charge). */
  unprocessed?: boolean
}

/**
 * Per-filter counts plus the money line. Debt is the patient's, not the
 * visit's, so two visits by one patient on the same day count that patient
 * once and add their balance once -- otherwise "4 deben · 180 €" would
 * double a debt just because someone came twice.
 */
export function stageCounts(rows: CountsInput[]): { total: number; counts: Record<StageFilter, number>; owedCents: number } {
  const counts = Object.fromEntries(STAGE_FILTERS.map((f) => [f, 0])) as Record<StageFilter, number>
  const debtors = new Map<string, number>()
  let total = 0
  for (const r of rows) {
    if (r.stage === 'cancelled') continue
    total++
    for (const f of STAGE_FILTERS) {
      if (f !== 'owes' && matchesFilter(f, r.stage, r.owesCents, r.unprocessed)) counts[f]++
    }
    if (r.owesCents > 0) debtors.set(r.patientId, r.owesCents)
  }
  counts.owes = debtors.size
  let owedCents = 0
  for (const cents of debtors.values()) owedCents += cents
  return { total, counts, owedCents }
}
