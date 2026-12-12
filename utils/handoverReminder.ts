// What handover-reminder-cron does with one open handover task: remind the
// team once more, note that a person already picked it up, or leave it for a
// later tick.
//
// A plain module (no Nuxt auto-imports), so the unit tests pin it.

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
  // A warning sign (isRedFlagHandover): reminded whatever the hour.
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
