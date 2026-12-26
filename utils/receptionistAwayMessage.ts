// The WhatsApp Business app's own automatic messages -- the greeting, the
// "we are closed for the holidays" -- told apart from somebody typing.
//
// They reach us as the clinic's messages sent from its phone, so each one
// read as a person of the clinic answering: the receptionist then left no
// draft and no task, and somebody asking to bring a visit forward got the
// holiday message and nothing else (24 Dec 2026). In two weeks one clinic's
// phone sent 119 of them.
//
// WhatsApp does not mark them. What gives them away is the moment: they go
// out within seconds of the message they answer, and say one of a few things.
//
// Pure, with no `~` imports: the app auto-imports this directory too.

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** What such a message says, in the languages the clinics' phones use. */
const AWAY_WORDS = /mensaje automatico|respuesta automatica|automatic (?:message|reply)|missatge automatic|gracias por (?:comunicarte|contactar|escribir)|gracies per contactar|thank(?:s| you) for (?:contacting|your message|reaching)|estamos (?:cerrad|de vacaciones|fuera)|estem (?:tancat|de vacances)|we are (?:closed|away|currently)|fuera de(?:l)? horario|nuestros horarios|te (?:responderemos|contestaremos) (?:en cuanto|lo antes)|desde nuestra (?:consulta|clinica) (?:queremos|os)|queremos desear(?:os|te)/

/** Seconds after their message within which words like those are the phone's. */
const AWAY_WORDS_SECONDS = 15

/**
 * Whether a message sent from the clinic's phone is its automatic one.
 * `secondsAfterInbound`: since their last message; slightly negative when the
 * two clocks disagree. Null when they had written nothing.
 */
export function isAwayMessage(body: string | null | undefined, secondsAfterInbound: number | null): boolean {
  const text = (body ?? '').trim()
  if (!text || secondsAfterInbound === null || secondsAfterInbound < -10) return false
  // Not by length: somebody of the team sends a saved text of ten lines four
  // seconds after a question, too.
  return secondsAfterInbound <= AWAY_WORDS_SECONDS && AWAY_WORDS.test(fold(text))
}

/** whatsapp_messages.origin for one: neither a person nor the receptionist. */
export const AWAY_ORIGIN = 'auto_reply'

/** PostgREST's or() filter leaving them out of "did a person write?". */
export const NOT_AWAY = `origin.is.null,origin.neq.${AWAY_ORIGIN}`
