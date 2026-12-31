import { nameToGreet, type SlotLanguage } from '~/utils/receptionistConversion'

// A visit somebody asked to change and then chose no new time for.
//
// "Cambiar cita" on the reminder means they will not come to that visit:
// the receptionist offers other times, and until they choose one the visit
// used to stay booked. Of the moves the receptionist started between 28 Nov
// and 20 Dec 2026, eleven ended that way -- silence after the offer, "Otro
// día" and nothing more, "todavía no lo tengo claro", "hasta enero" -- and
// the time they had said they would not use stayed taken: six cancelled by
// hand at the desk, some the next morning, and four still sitting in the
// diary after the day had passed. The clinic owner's rule (20 Dec 2026):
// whoever asks to change a visit wants it changed, so a visit they did not
// move is cancelled, and the time goes back to the diary for someone else.
//
// Four others in the same weeks tapped "Cambiar cita", saw the times and
// kept their visit ("lo dejamos como está", "mejor no cambio la hora"), and
// all four came. So it is not cancelled on the tap: only once the
// conversation has been quiet for UNCHOSEN_MOVE_QUIET_MINUTES with no time
// chosen and nothing said about keeping it (server/utils/receptionistUnchosenMove.ts).

/** How long the conversation has to have been quiet, the offer included. */
export const UNCHOSEN_MOVE_QUIET_MINUTES = 15
/** An offer older than this is history: WhatsApp's 24-hour window is closing. */
export const UNCHOSEN_MOVE_MAX_AGE_HOURS = 20
/** How far before the offer their request to change may be. */
export const UNCHOSEN_MOVE_REQUEST_WINDOW_HOURS = 48

const foldText = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/**
 * Whether they asked, in words or with the reminder's button, to change or
 * cancel a visit: "Cambiar cita", "cámbiame la cita", "necesito moverla",
 * "anúlala".
 *
 * Not a bare "no puedo": that is also how somebody turns down a time the
 * clinic offered them unasked -- an earlier first visit, which is kept as an
 * offer to move a visit too -- and that visit is one they never asked to
 * give up.
 */
export function asksToMoveVisit(text: string | null | undefined): boolean {
  const t = foldText(text ?? '')
  return /\b(?:cambi(?:ar|arla|arlo|arme|ame|amela|amelo|o|en|ais)|mover(?:la|lo)?|muev(?:e|eme|ela)|anul(?:ar|arla|a|ala|ame|amela)|cancel(?:ar|arla|a|ala|ame|amela)|reprogram\w*|change|reschedule|move\s+(?:it|my))\b/.test(t)
}

/** Said of the visit they have: they are not coming to it. */
const CANNOT_COME = /\b(?:no\s+(?:puedo|podre|podria|podemos|podremos|voy\s+a\s+poder|llego|llegare|me\s+(?:va|viene)\s+bien|ire|voy\s+a\s+ir)|imposible|anul\w*|cancel\w*|can(?:'|\u2019)?t|cannot|can\s+not|won(?:'|\u2019)?t)\b/
/** Asked, not told: "podría ser?", "sería posible", "¿se puede...?". */
const ASKED = /\?|\b(?:podria\s+ser|puede\s+ser|(?:seria|es|fuera|fuese)\s+posible|se\s+puede|se\s+podria|would\s+it\s+be\s+possible|is\s+it\s+possible|could\s+(?:i|we|you))\b/

/**
 * Whether what they wrote gives up the visit they have: "Cambiar cita",
 * "necesito cambiar la cita del jueves", "el jueves no puedo", "anúlala".
 *
 * A question whether it could be another time does not. "Querría cambiar la
 * hora a las 18h o antes, ¿podría ser?" was offered 18:00, went unanswered
 * for 27 minutes, and the 19:00 she would have kept was cancelled; she came
 * back to choose 18:00 that evening, and was lost as a patient (29 Dec 2026).
 * Unanswered, such a visit stays booked and goes to a person the day before
 * (receptionistPendingCancel.ts).
 */
export function givesUpTheVisit(text: string | null | undefined): boolean {
  const t = foldText(text ?? '')
  if (CANNOT_COME.test(t)) return true
  return asksToMoveVisit(t) && !ASKED.test(t)
}

/**
 * Whether they said they are keeping the visit after all: "Lo dejamos como
 * está", "mantener", "mejor no cambio la hora", "volvemos a la cita de
 * mañana", or the reminder's "Confirmar" button.
 */
export function keepsTheVisit(text: string | null | undefined): boolean {
  const t = foldText(text ?? '').trim()
  if (/^(?:confirmar|confirmo|confirm)\b/.test(t)) return true
  return /\b(?:(?:la|lo)\s+dej\w*\s+(?:como\s+esta|asi|igual)|dej\w*\s+(?:la|lo)\s+(?:como\s+esta|asi|igual)|(?:se\s+)?(?:queda|quede)\s+(?:como\s+esta|igual|asi)|manten\w*|mantener\w*|mejor\s+no\s+(?:la\s+)?cambi\w*|no\s+(?:la\s+|lo\s+)?cambi(?:es|eis|amos|o)\b|volvemos\s+a\s+(?:la\s+)?cita|me\s+quedo\s+con\s+(?:la|mi)\s+(?:cita|hora)|al\s+final\s+(?:si\s+)?(?:puedo|podre)\s+ir|keep\s+(?:it|my)|leave\s+it)\b/.test(t)
}

/**
 * Whether the receptionist told them their visit stays: "Tu cita del jueves
 * 17 a las 11:15 se mantiene". It says so only when they keep it
 * (BASE_BEHAVIOUR), and their own words for that are not always ones
 * keepsTheVisit knows -- "no te preocupes, lo dejamos para las 11.15" (16
 * Dec 2026). "Sigue como está hasta que se cambie" is the handover for a
 * visit moved too often, which a person takes from there: not this.
 */
export function confirmsVisitStays(text: string | null | undefined): boolean {
  const t = foldText(text ?? '')
  if (/hasta\s+que\s+(?:se\s+)?(?:cambie|la\s+cambie|nos\s+digas)/.test(t)) return false
  return /\b(?:se\s+mantiene|sigue\s+como\s+esta|se\s+queda\s+(?:como\s+esta|igual)|la\s+mantenemos|stays\s+as\s+it\s+is|is\s+kept)\b/.test(t)
}

/**
 * Whether a visit they asked to move is cancelled now: the offer and
 * everything after it at least UNCHOSEN_MOVE_QUIET_MINUTES old, the offer
 * not yet history, and the visit still ahead.
 */
export function unchosenMoveDue(o: { offerAt: string; lastMessageAt: string; visitStartsAt: string; now: Date }): boolean {
  const now = o.now.getTime()
  const quiet = UNCHOSEN_MOVE_QUIET_MINUTES * 60_000
  const offerAt = new Date(o.offerAt).getTime()
  if (now - offerAt < quiet || now - offerAt > UNCHOSEN_MOVE_MAX_AGE_HOURS * 3600_000) return false
  if (now - new Date(o.lastMessageAt).getTime() < quiet) return false
  return new Date(o.visitStartsAt).getTime() > now
}

/**
 * A visit's start in words on the clinic's clock, as the receptionist writes
 * it: "lunes 21 de diciembre a las 18:00", "Monday 21 December at 18:00",
 * "lundi 21 décembre à 18:00".
 */
export function unchosenMoveVisitInWords(iso: string, timeZone: string, language: SlotLanguage): string {
  const locale = language === 'en' ? 'en-GB' : language === 'fr' ? 'fr-FR' : 'es-ES'
  const parts = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(new Date(iso))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  const time = `${part('hour')}:${part('minute')}`
  if (language === 'en') return `${part('weekday')} ${part('day')} ${part('month')} at ${time}`
  if (language === 'fr') return `${part('weekday')} ${part('day')} ${part('month')} à ${time}`
  return `${part('weekday')} ${part('day')} de ${part('month')} a las ${time}`
}

const greeting = (name: string | null | undefined, language: SlotLanguage) => {
  const word = nameToGreet(name)
  const first = word ? word.charAt(0).toLocaleUpperCase('es') + word.slice(1) : ''
  const hello = language === 'en' ? 'Hello' : language === 'fr' ? 'Bonjour' : 'Hola'
  return first ? `${hello}, ${first}.` : `${hello}.`
}

/**
 * What they are told: the visit, cancelled, so the time is free, and that
 * they can write when they know which day suits. `when` is the visit in
 * words in their language ("lunes, 21 de diciembre, 18:00").
 */
export function unchosenMoveCancelledText(name: string | null | undefined, when: string, language: SlotLanguage): string {
  if (language === 'en') return `${greeting(name, language)} As we did not settle on another time, I have cancelled your visit on ${when} so the time is free for someone else. When you know which day suits you, write to me and I will find you a time.`
  if (language === 'fr') return `${greeting(name, language)} Comme nous n'avons pas fixé d'autre horaire, j'ai annulé votre rendez-vous du ${when} pour libérer le créneau. Quand vous saurez quel jour vous convient, écrivez-moi et je vous trouve un horaire.`
  return `${greeting(name, language)} Como no hemos cerrado otra hora, he cancelado tu cita del ${when} para dejar el hueco libre. Cuando sepas qué día te viene bien, escríbeme y te busco hora.`
}

/** The note the desk sees in the conversation. `when` and `askedAt` in Spanish, on the clinic's clock. */
export function unchosenMoveNote(when: string, askedAt: string, told: boolean): string {
  return `Cita del ${when} cancelada automáticamente: pidió cambiarla (${askedAt}) y no eligió otra hora en ${UNCHOSEN_MOVE_QUIET_MINUTES} minutos. ${told ? 'Se le ha avisado.' : 'No se le ha podido avisar: escríbele o llámale.'} Sin cargo de cancelación: si corresponde, cóbralo desde el calendario.`
}
