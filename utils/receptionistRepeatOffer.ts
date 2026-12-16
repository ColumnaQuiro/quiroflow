// Two checks on a finished reply, from the review of 30 Nov 2026. A plain
// module (no Nuxt auto-imports) so the unit tests can pin it.
//
// - The same times again. A lead from the ad who could only come in the
//   morning was offered Wednesday 9 and Monday 14 at 17:00, said "por las
//   mañanas", got the same two afternoons, said "cualquier día, que sea por la
//   mañana", and got them a third time -- then stopped answering. That night
//   another person was found a morning on Tuesday 15. Offering the times they
//   have just answered with something else is not an answer.
// - No times after a cancellation reason that asked for them. A first visit
//   cancelled with "motivos míos" was recorded as "other", whose instruction
//   is to offer two times in the same reply; the reply closed with "Cuando
//   quieras reservar de nuevo, escríbenos" instead.

export interface OfferedTime {
  /** YYYY-MM-DD on the clinic's clock. */
  date: string
  /** HH:MM. */
  time: string
}

/** "17:00" and "17.00" and "17h" read the same; "9:30" is "09:30". */
function clocks(text: string): Set<string> {
  const found = new Set<string>()
  for (const m of text.matchAll(/\b(\d{1,2})[:.](\d{2})\b|\b(\d{1,2}) ?h\b/g)) {
    found.add(m[1] ? `${m[1].padStart(2, '0')}:${m[2]}` : `${m[3]!.padStart(2, '0')}:00`)
  }
  return found
}

/**
 * Whether every time offered now was already offered in the clinic's last
 * message -- the same clock time beside the same day of the month. Only
 * an offer of two or more counts: one time again can be the right answer
 * ("¿el 9 a las 17:00 sigue libre?").
 */
export function sameTimesAsLastOffer(offered: OfferedTime[], lastClinicMessage: string | null | undefined): boolean {
  if (offered.length < 2 || !lastClinicMessage) return false
  const said = clocks(lastClinicMessage)
  const days = lastClinicMessage.replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
  return offered.every((slot) => {
    const day = String(Number(slot.date.slice(8, 10)))
    return said.has(slot.time) && new RegExp(`(?<!\\d)${day}(?!\\d)`).test(days)
  })
}

export const REPEATED_OFFER_NOTE =
  'You are offering exactly the times you offered in your last message, and they answered it with something else (another part of the day, other days). Do not offer those times again. Look further ahead with find_free_times for what they asked -- the part of the day, the days -- over the next weeks, and offer the earliest that fit, calling offer_times with them. If nothing fits, say so plainly in one sentence and offer to put them on the waiting list.'

/** The instruction record_cancellation_reason gives when it wants two times offered in the same reply. */
export function reasonAsksForTimes(toolResult: string): boolean {
  return /offer two free times/i.test(toolResult)
}

export const REASON_TIMES_NOTE =
  'The reason you recorded asks for two free times for a new visit in this same reply, and your reply offers none. Write it again: thank them in a few words and offer two free times on another day, calling offer_times with them -- never "escríbenos cuando quieras". Only if they said they want no other time now, or do not know when they can come, ask instead which day you should write to them.'

// Turned down, then offered again: "Ninguna, por favor cancela la cita"
// answered the 22nd at 12:30 and 13:00, the visit was cancelled -- and the
// 22nd at 12:30 was offered again beside the 23rd (14 Dec 2026).
const TURNED_DOWN = /(?<![\p{L}])(?:ningun[oa]s?|ninguna\s+de\s+(?:las|esas)|no\s+me\s+(?:va|van|viene|vienen|cuadra|cuadran|encaja|encajan|sirve|sirven)|otro\s+d[ií]a|none(?:\s+of\s+them)?|neither)(?![\p{L}])/iu

/**
 * The times offered now that their last message turned down: offered in the
 * clinic's last message, and answered with "ninguna", "no me va", "otro
 * día". One time is enough to count here, unlike sameTimesAsLastOffer.
 */
export function rejectedTimesOfferedAgain(offered: OfferedTime[], lastClinicMessage: string | null | undefined, theirLastMessage: string | null | undefined): OfferedTime[] {
  if (!offered.length || !lastClinicMessage || !theirLastMessage || !TURNED_DOWN.test(theirLastMessage)) return []
  const said = clocks(lastClinicMessage)
  const days = lastClinicMessage.replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
  return offered.filter((slot) => said.has(slot.time) && new RegExp(`(?<!\\d)${String(Number(slot.date.slice(8, 10)))}(?!\\d)`).test(days))
}

/** What the model is told about times offered again after they turned them down. */
export function rejectedTimesNote(times: OfferedTime[]): string {
  return `They turned down ${times.map((t) => `${t.date} ${t.time}`).join(' and ')} in their last message. Do not offer ${times.length === 1 ? 'it' : 'them'} again: look further with find_free_times and offer other times, calling offer_times with them. If nothing else fits, say so in one sentence and ask which days suit them.`
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/**
 * They say none of the times can suit them -- not this pair, any: "ninguno
 * me cuadra porque voy alternando mañanas y tardes", "con mis turnos no me
 * viene ninguna". A lead from an ad who wrote that was told "escríbenos cuando
 * quieras" and nothing more (13 Dec 2026).
 */
export function noTimeSuits(text: string | null | undefined): boolean {
  const s = fold(text ?? '')
  return /\b(?:ningun[oa]s?\s+(?:hora\s+|opcion\s+|hueco\s+|de\s+(?:esas|esos|las|los)\s+)?(?:me\s+)?(?:cuadra|va|viene|encaja|sirve)n?|no\s+me\s+(?:cuadra|va|viene|encaja)n?\s+(?:bien\s+)?ningun[oa]s?|(?:voy\s+)?alternando\s+(?:mananas|turnos)|turnos?\s+(?:rotativos?|cambiantes?)|cambio\s+de\s+turno|no\s+tengo\s+(?:un\s+)?horario\s+fijo)\b/.test(s)
}

/** A reply that closes the door instead of finding a time: "escríbenos cuando quieras". */
export function closesWithWriteToUs(text: string): boolean {
  return /\b(?:escribe(?:nos|me)|avisa(?:nos|me)|dinos)\s+(?:cuando|si)\s+(?:quieras|puedas|sepas|lo\s+sepas|tengas)\b|\bcuando\s+(?:lo\s+)?sepas\b|\bwrite\s+to\s+us\s+whenever\b/.test(fold(text))
}

export const NO_TIME_SUITS_NOTE =
  'They said none of the times can suit them (their shifts change, they alternate mornings and afternoons). Do not close with "escríbenos cuando quieras". Ask, in one question, which days or parts of the day they will be free in the coming weeks, and say you can put them on the waiting list for a time that frees up (add_to_waitlist, once they say which days and times).'
