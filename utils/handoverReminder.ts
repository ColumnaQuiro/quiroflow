// What handover-reminder-cron does with one open handover task: remind the
// team once more, note that a person already picked it up, or leave it for a
// later tick.
//
// A plain module (no Nuxt auto-imports), so the unit tests pin it.

import { toUsWords } from './receptionistUsClinic'
import { clinicDateOf, wallClock } from './clinicClock'

export interface HandoverTask {
  created_at: string
  due_at: string | null
}

export type HandoverReminderDecision = 'remind' | 'answered' | 'wait'

/**
 * `lastPersonReplyAt` is the newest message a person sent in the conversation
 * (by hand: not the receptionist, a template or an automation). `clinicOpen`
 * is clinicOpenAt(): null when the clinic has no hours set, read as open --
 * a reminder that might arrive at night beats one that never comes.
 *
 * Outside opening hours it waits rather than reminding: the push would land
 * in a closed clinic and be gone by morning, which is the problem this
 * reminder exists to fix.
 */
export function handoverReminderDecision(
  task: HandoverTask,
  lastPersonReplyAt: string | null,
  clinicOpen: boolean | null,
  now: Date,
  // A warning sign (isRedFlagHandover), or a visit within the day
  // (isVisitSoonHandover): reminded although the clinic is closed.
  urgent = false,
): HandoverReminderDecision {
  if (lastPersonReplyAt && new Date(lastPersonReplyAt).getTime() > new Date(task.created_at).getTime()) return 'answered'
  if (!task.due_at || new Date(task.due_at).getTime() > now.getTime()) return 'wait'
  if (clinicOpen === false && !urgent) return 'wait'
  return 'remind'
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** The warning signs (BASE_ESCALATIONS' first rule) as a handover's reason names them. */
const RED_FLAG = /(?<!\p{L})(?:sintomas? de alarma|senal(?:es)? de alarma|signos? de alarma|bandera roja|red flag|hormigue\p{L}*|entumec\p{L}*|adormec\p{L}*|(?:perdida|falta) de (?:fuerza|sensibilidad)|pierde fuerza|mareos?|vertigos?|orina\p{L}*|vejiga|intestin\p{L}*|esfinter\p{L}*|incontinencia|entre las piernas|dolor (?:en el |de )?pecho|dolor toracico|fiebre|perdida de peso|fractura\p{L}*|cefalea subita|dolor de cabeza (?:muy )?(?:fuerte|intenso|subito|repentino)|urgencias|tingling|numbness|dizziness|chest pain|fever)(?!\p{L})/u

/**
 * Whether a handover was for a warning sign: tingling, numbness, dizziness,
 * the bladder, chest pain, a fracture... -- read from the task's own words,
 * which carry the reason the receptionist gave (announceHandover).
 *
 * Such a handover cannot wait for the clinic to open or for whoever has
 * Inbox pushes on: still unanswered when it falls due, two hours after it was
 * made, it is pushed again whatever the hour, and to the owner too.
 */
export function isRedFlagHandover(title: string): boolean {
  return RED_FLAG.test(fold(title))
}

/** The push title for a warning-sign handover nobody has answered. */
export const RED_FLAG_REMINDER_TITLE = 'Urgente · señal de alarma sin respuesta'

/** The push body: the task's own words, which already say who and why. */
export function handoverReminderBody(title: string): string {
  return `Sigue sin respuesta. ${title}`.slice(0, 300)
}

/** A visit this close makes a handover say so, and be reminded with the clinic closed. */
export const VISIT_SOON_HOURS = 24

const clockAt = (iso: string, timeZone: string) => {
  const { hour, minute } = wallClock(new Date(iso), timeZone)
  return `${hour}:${String(minute).padStart(2, '0')}`
}

/**
 * The handover task's title: who, why, and their visit when it is within a
 * day. A patient waiting for an operation asked on the 21st to put off her
 * visit of the 22nd, and the task read like any other: at midday of the 22nd
 * nobody had opened it and the visit was still booked (21 Dec 2026).
 */
export function handoverTaskTitle(personName: string, reason: string, visitAt: string | null, timeZone: string, now = new Date(), english = false): string {
  if (english) {
    const today = visitAt && clinicDateOf(new Date(visitAt), timeZone) === clinicDateOf(now, timeZone)
    return `Answer ${personName}${visitAt ? ` (visit ${today ? 'today' : 'tomorrow'} at ${toUsWords(clockAt(visitAt, timeZone))})` : ''}: ${reason}`.slice(0, 300)
  }
  const visit = visitAt ? ` (cita ${clinicDateOf(new Date(visitAt), timeZone) === clinicDateOf(now, timeZone) ? 'hoy' : 'mañana'} a las ${clockAt(visitAt, timeZone)})` : ''
  return `Responder a ${personName}${visit}: ${reason}`.slice(0, 300)
}

/** Whether a task's title says their visit is within the day (handoverTaskTitle). */
export function isVisitSoonHandover(title: string): boolean {
  return /\((?:cita (?:hoy|mañana) a las|visit (?:today|tomorrow) at) \d{1,2}:\d{2}(?: [AP]M)?\):/.test(title)
}

/** Whether a push may go out with the clinic closed for something that is not an alarm: by day only. */
export function isDaytime(now: Date, timeZone: string): boolean {
  const { hour } = wallClock(now, timeZone)
  return hour >= 8 && hour < 22
}

/** "ya figuraba cancelada", "ya estaba anulada", "mi respuesta anterior fue incorrecta". */
const ALREADY_CANCELLED = /(?<!\p{L})ya\s+(?:no\s+)?(?:figuraba|estaba|constaba|aparec[ií]a|hab[ií]a\s+sido|la\s+hab[ií]an)\s+(?:como\s+)?(?:cancelad|anulad)|respuesta\s+(?:anterior\s+)?(?:fue|era)\s+incorrecta/iu

/**
 * A handover's reason with the receptionist's own cancellation told as its
 * own. It cancelled a first visit and a minute later handed the conversation
 * over saying the visit "ya figuraba cancelada" and that its reply before had
 * been wrong: the desk went looking for who had cancelled it (18 Dec 2026).
 */
export function withOwnCancellation(reason: string, cancelledAt: string | null, timeZone: string): string {
  if (!cancelledAt || !ALREADY_CANCELLED.test(reason)) return reason
  const kept = reason.split(/(?<=[.!?;])\s+/).filter((s) => !ALREADY_CANCELLED.test(s)).join(' ').trim()
  return [`La cita la he cancelado yo, a las ${clockAt(cancelledAt, timeZone)}, porque lo pidió.`, kept].filter(Boolean).join(' ')
}
