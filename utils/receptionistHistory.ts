// How the conversation reads to the AI receptionist, and the checks on what
// it writes back.
//
// A plain module (no Nuxt auto-imports) so the unit tests can pin it.

import { RECEPTIONIST_LANGUAGES } from './receptionistLanguages'
import { clinicDateOf } from './clinicClock'

/** Starts a message the clinic's automations sent: a reminder, a welcome. */
export const AUTOMATED_MARK = '[Automatic message from the clinic system]'
/** Starts a message a person at the clinic wrote, as opposed to the receptionist. */
export const COLLEAGUE_MARK = '[Written by a colleague at the clinic]'

/**
 * The line that says which day the messages after it were sent:
 * "[Sent on Wednesday 18 November 2026]".
 *
 * The history used to reach the model as bare text. A patient offered "hoy
 * mismo a las 17:30 o mañana jueves a las 15:00" on a Wednesday answered on
 * the Thursday morning -- "tomo la del jueves 15:00, nos vemos hoy" -- and,
 * with nothing saying the offer was a day old, "el jueves" was read from the
 * day of the answer: the visit was booked a week later, and he was told "no
 * hoy" with a taxi already ordered (19 Nov 2026).
 */
const DAY_MARK = /^\[Sent on [^\]\n]*\]\s*/

/** "Wednesday 18 November 2026" for a clinic-local date (YYYY-MM-DD). */
export function dayName(date: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .formatToParts(new Date(`${date}T12:00:00Z`))
      .map((p) => [p.type, p.value]),
  )
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`
}

/** "[Sent on Wednesday 18 November 2026]" for a clinic-local date (YYYY-MM-DD). */
export function dayMark(date: string): string {
  return `[Sent on ${dayName(date)}]`
}

/**
 * Each message with the day it was sent, on the clinic's clock, in front of
 * the first one of every day (oldest first, as the history reads). Absolute
 * dates rather than "yesterday", so the same history reads the same on the
 * next reply.
 */
export function withDayMarks<T extends { content: string; at: string }>(turns: T[], timeZone: string): T[] {
  let day = ''
  return turns.map((turn) => {
    const sent = new Date(turn.at)
    if (Number.isNaN(sent.getTime())) return turn
    const date = clinicDateOf(sent, timeZone)
    if (date === day) return turn
    day = date
    return { ...turn, content: `${dayMark(date)}\n${turn.content}` }
  })
}

export interface HistoryMessage {
  direction: string
  body: string | null
  /** A template or an automation's send rather than a person or the receptionist. */
  automated?: boolean
  /** Written by the receptionist; an outbound message that is neither this nor automated is a person's. */
  sentByAi?: boolean
  /** The WhatsApp template it was sent from, if any. */
  templateName?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  /** What a voice note said, when it has been transcribed (server/utils/voiceNoteTranscripts.ts). */
  transcript?: string | null
}

/** Starts a voice note the receptionist reads as text. */
export const VOICE_NOTE_TRANSCRIPT_MARK = '[Voice note, transcribed automatically]'

/**
 * One message as the model reads it; empty when there is nothing to read.
 *
 * Two things the bare text hid. A reminder in the history read as one of the
 * receptionist's own replies, and it answered a patient with the reminder's
 * text, asterisks and emoji included. And a voice note, a photo or a document
 * has no text at all, so it was dropped -- the receptionist answered as if
 * they had sent nothing, or did not answer.
 */
export function historyLine(m: HistoryMessage): string {
  const body = (m.body ?? '').trim()
  if (m.direction !== 'inbound') {
    // A template send keeps no text (body_preview is null for every
    // appointment_reminder), so it used to vanish from the history. The
    // "Confirmar" a patient tapped on it then read as an answer to whatever
    // came before -- and a conversation a person had already settled got a
    // fresh draft.
    if (!body && m.automated) return `${AUTOMATED_MARK}\n[Template${m.templateName ? ` "${m.templateName.replace(/["\r\n]+/g, ' ').slice(0, 80)}"` : ''}; its text is not shown here]`
    // One a colleague chose and sent by hand (sentBySystem): theirs, as a
    // message they typed would be.
    if (!body && m.templateName) return `${COLLEAGUE_MARK}\n[Template "${m.templateName.replace(/["\r\n]+/g, ' ').slice(0, 80)}" a colleague sent; its text is not shown here]`
    if (!body) return ''
    if (m.automated) return `${AUTOMATED_MARK}\n${body}`
    // A colleague's offer read as the receptionist's own, so it "corrected"
    // a time a person had already agreed with them.
    return m.sentByAi === false ? `${COLLEAGUE_MARK}\n${body}` : body
  }
  // A voice note it could not hear was answered with "could you write it
  // instead?"; transcribed, it reads as what they said.
  const transcript = m.mediaType === 'audio' ? (m.transcript ?? '').trim() : ''
  if (transcript) return [VOICE_NOTE_TRANSCRIPT_MARK, transcript, body].filter(Boolean).join('\n')
  const mark = mediaMark(m.mediaType, m.mediaFilename)
  if (!mark) return body
  return body ? `${mark}\n${body}` : mark
}

function mediaMark(type: string | null | undefined, filename: string | null | undefined): string | null {
  switch (type) {
    case 'audio':
      return '[Voice note -- you cannot listen to it]'
    case 'image':
      return '[Image]'
    case 'video':
      return '[Video -- you cannot watch it]'
    case 'sticker':
      return '[Sticker]'
    case 'document':
      return `[Document${filename ? `: ${filename.replace(/[\r\n\]]+/g, ' ').slice(0, 80)}` : ''} -- you cannot open it]`
    default:
      return null
  }
}

/** What the markers above mean, for the system prompt; `handOver` when hand_over_to_colleague is on the request. */
export function historyMarkersSection(handOver: boolean): string {
  return [
  '# Marks in the conversation',
  // See DAY_MARK: an offer made on a Wednesday and accepted on the Thursday.
  '- A line like "[Sent on Wednesday 18 November 2026]" gives the day the messages after it were sent, up to the next such line. "Hoy", "mañana", "pasado mañana", "esta tarde" or a weekday in a message are counted from the day THAT message was sent, not from today: "mañana jueves a las 15:00" in a message sent on Wednesday 18 is Thursday 19, and still is when they answer on the 19th. When they accept a time offered earlier ("tomo la del jueves a las 15:00"), work out the date that offer meant and book that date, when it is still free; a weekday never means a week later than the one that was offered. If that date has passed or is no longer free, say so and offer other times instead of booking another day in silence.',
  '- One of the other marks below may come on the line after it; it still means the same.',
  // Answering a recall's "Más adelante" button, a patient was told "No hay
  // ningún mensaje previo mío al que responder" (24 Oct 2026).
  `- A message that starts with ${AUTOMATED_MARK} was sent by the clinic's automations (a reminder, a welcome message, a follow-up). You did not write it, but the clinic did: when they answer it, they are answering the clinic, so never say there is no earlier message. Never copy its wording, layout, asterisks or emojis, and never send it again as your reply.`,
  // A colleague's offered time used to go back to a person when accepted --
  // "Se lo paso a mi compañera" to a patient who had just said "El miércoles
  // 2 me viene genial" (23 Nov 2026). Booking it is what the colleague asked
  // for; only an arrangement it cannot make itself still needs a person.
  `- A message that starts with ${COLLEAGUE_MARK} was written by a person at the clinic. Never contradict what they offered or agreed. If the patient accepts a time a colleague offered, book it yourself exactly as if you had offered it (book_appointment, with move_visit_on when it moves a visit they already have) and confirm it to them. If book_appointment says it is not free or cannot be booked, do not offer other times instead (your colleague may have made room for it): ${handOver ? 'call hand_over_to_colleague and ' : ''}say your colleague will confirm it. If they accept any other arrangement a colleague offered (a price, an exception, something you cannot do yourself), ${handOver ? 'call hand_over_to_colleague and ' : ''}say your colleague will confirm it, instead of offering something else.`,
  '- Never say an automatic message is wrong or out of date. If they misread one, explain what it means using the clinic knowledge.',
  // A time offered three hours ago was offered again after it had passed,
  // and a visit already had that afternoon was talked about as still to come
  // (22 Oct 2026): both read from earlier in the conversation.
  "- Times and appointments mentioned earlier in the conversation, by you or anyone, may no longer be true: a time offered before may have passed or been taken, and a visit may have been moved, had or cancelled since. What they have booked is only the visits this prompt lists now, and a time is free only if it is in the free times listed here (or find_free_times returns it). Never mention a visit that is not listed there, and never offer a time again just because it was offered before.",
  '- [Voice note], [Video], [Document] and [Sticker] stand for what they sent, which you cannot see or hear. [Image] is a picture; when it is attached to their message you can see it, so use what it shows.',
  `- ${VOICE_NOTE_TRANSCRIPT_MARK} is followed by what they said in a voice note, written down by a machine. Answer it as if they had written it, and never mention the transcription. It can mishear a name, a date or a time: when one of those matters to the answer and reads oddly, ask them to confirm it rather than guess.`,
  '- Never start your own reply with any of these marks.',
  ].join('\n')
}

/** What a reply opened with that reads as a bot; taken off even though the prompt forbids it. */
const FILLER_OPENER = /^\s*¡?\s*(?:perfecto|genial|estupendo|fenomenal|claro(?:\s+que\s+s[ií])?|por\s+supuesto|great|perfect|of\s+course|sure)(?!\p{L})\s*[!.,]*\s*/iu

/**
 * The reply as it is sent: a mark copied from the conversation taken off, and
 * an opener the prompt forbids ("¡Perfecto, Sonia!") removed -- told not to,
 * it still opened that way on its second day.
 */
export function cleanReply(text: string): string {
  let out = text.trim().replace(DAY_MARK, '')
  for (const mark of [AUTOMATED_MARK, COLLEAGUE_MARK, VOICE_NOTE_TRANSCRIPT_MARK]) if (out.startsWith(mark)) out = out.slice(mark.length).trim()
  const opener = out.match(FILLER_OPENER)
  if (opener && opener[0].length < out.length) {
    out = out.slice(opener[0].length)
    // "Perfecto, Sonia: te la muevo..." would read "Sonia: te la muevo...":
    // after "Perfecto," a single word followed by a comma, colon, full stop
    // or "!" is the name it was addressed to, and goes with it -- "Perfecto,
    // Lucía. ¿Te viene bien...?" was sent as "Lucía. ¿Te viene..."
    // (22 Oct 2026).
    if (opener[0].trimEnd().endsWith(',')) out = out.replace(/^[A-ZÁÉÍÓÚÑ][\p{L}]+\s*[,:.!]\s*/u, '')
    out = out.charAt(0).toUpperCase() + out.slice(1)
  }
  return out
}

/**
 * Ranges ("de 9:00 a 13:00", "9:00-14:00", "entre las 9:00 y las 13:00") are
 * opening hours, not times offered. "y" alone is a list ("11:00 y 17:30"), so
 * it is a range only after "entre".
 */
const RANGE = /\bentre\s+las\s+\d{1,2}[:.h]\d{2}\s+y\s+las\s+\d{1,2}[:.h]\d{2}\b|\b\d{1,2}[:.h]\d{2}\s*(?:-|–|a|hasta)\s*(?:las\s+)?\d{1,2}[:.h]\d{2}\b/gi
// "18:30h" too: written that way, the time was invisible to every check
// that reads one (11 Nov 2026).
const TIME = /\b([01]?\d|2[0-3])[:.h]([0-5]\d)(?:\s?h)?\b/g

/**
 * How many different clock times a reply offers. Counted rather than trusted
 * to the instruction: told "at most 2 per reply", it offered one person five.
 */
export function offeredTimeCount(text: string): number {
  return clockTimes(text).size
}

/** The clock times in `text` (ranges left out), as "H:MM". */
export function clockTimes(text: string): Set<string> {
  const times = new Set<string>()
  for (const m of text.replace(RANGE, ' ').matchAll(TIME)) times.add(`${Number(m[1])}:${m[2]}`)
  return times
}

// "Te confirmo tu cita", "queda reservada", "tu cita queda a las 18:30",
// "queda todo listo": a visit stated as booked. A question ("¿Te confirmo
// las 18:00?") offers it, and is not one.
const BOOKED_CLAIM = /\b(?:(?:no\s+)?(?:te\s+)?l[oa]s?\s+dejo\s+(?:reservad|cancelad|anulad)|te\s+la\s+(?:quito|anulo|cancelo)\b|te\s+confirmo|confirmad[oa]s?\b|te\s+(?:he\s+)?(?:reservado|apuntado|movido|cambiado)|he\s+(?:reservado|movido|cambiado|apuntado)|queda(?:n)?\s+(?:reservad|confirmad|movid|cambiad|apuntad|cancelad|todo\s+listo|para\s+el|el\s|a\s+las)|(?:tu|su|la)\s+cita\s+(?:queda|pasa)\b|pasa\s+al?\s)/i
// A claim with no time in it is checked only when it is unmistakably a
// booking -- "Confirmado" alone may answer "¿lo tenéis apuntado?".
const UNTIMED_CLAIM = /\b(?:(?:no\s+)?(?:te\s+)?l[oa]s?\s+dejo\s+(?:reservad|cancelad|anulad)|te\s+la\s+(?:quito|anulo|cancelo)\b|queda(?:n)?\s+(?:reservad|movid|cambiad|todo\s+listo)|te\s+(?:he\s+)?(?:reservado|movido)|he\s+(?:reservado|movido))/i
// A change to a visit: cancelled or moved. A visit they already have may be
// restated freely ("sigue en pie"), but it may only be said to be cancelled
// or moved when a tool did it in this reply.
const CHANGE_CLAIM = /\b(?:queda(?:n)?\s+(?:cancelad|anulad|movid|cambiad)|(?:he|hemos)\s+(?:cancelado|anulado|movido|cambiado)|te\s+(?:la\s+|las\s+|lo\s+|los\s+)?(?:he\s+)?(?:cancelado|anulado|movido|cambiado))/i

/**
 * The sentence of a finished reply that says a visit is booked, moved or
 * cancelled when nothing in this reply did it -- or null.
 *
 * Asked by a patient for a visit for herself and her partner, it wrote "Te
 * confirmo tu cita del jueves 29 a las 15:00" and booked nothing; asked to
 * move her son's visit and book one for her, it moved his and told her "tu
 * cita queda a las 18:30" -- a time nobody had (28 Oct 2026). Both believed
 * it. The prompt already said "only after it confirms"; this is the check.
 *
 * `done` holds the times the booking tools confirmed in this reply (their
 * inputs: the new time, and the old one of a move or a cancellation);
 * `standing` the times of visits they already have, which a reply may
 * restate ("tu cita del jueves a las 15:00 sigue en pie") -- but not call
 * cancelled or moved. Asked to cancel next week's two visits, it cancelled
 * one and wrote "Quedan canceladas tus citas del lunes 9 a las 19:30 y del
 * miércoles 11 a las 16:00"; the 16:00 was a visit she had, so it passed,
 * and it stayed booked (5 Nov 2026).
 *
 * Times are clock times without the day, so two visits at the same hour on
 * different days count as one.
 */
export function unbookedClaim(text: string, done: Set<string>, standing: Set<string>): string | null {
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) {
    const s = sentence.trim()
    if (!s || s.startsWith('¿') || s.endsWith('?') || !BOOKED_CLAIM.test(s)) continue
    const times = clockTimes(s)
    if (times.size === 0) {
      if (done.size === 0 && UNTIMED_CLAIM.test(s)) return s
      continue
    }
    const changes = CHANGE_CLAIM.test(s)
    for (const t of times) if (!done.has(t) && (changes || !standing.has(t))) return s
  }
  return null
}

// A sentence about THEIR visit: "tu cita", "la tuya", "te esperamos".
const OWN_VISIT = /\b(?:tu|su)\s+(?:cita|visita|sesi[oó]n|primera\s+visita|revisi[oó]n)\b|\bla\s+tuya\b|\bte\s+esperamos\b|\byour\s+(?:appointment|visit)\b/i
// ...that offers a time rather than stating one: those are checked as offers.
const OFFER_WORDS = /\b(?:tengo|tenemos|hay|hueco|huecos|libre|libres|disponib\w*|puedo\s+ofrecer|te\s+puedo|te\s+propongo|te\s+ofrezco|opci[oó]n|opciones|prefieres|podr[ií]a|ser[ií]a|alternativa|otra\s+hora|have|free|available|could|suggest|prefer)\b/i

/**
 * The sentence of a finished reply that states a time for their own visit
 * that is not the time it has in the diary (and that no tool set in this
 * reply) -- or null.
 *
 * Told "it is at 18:00 for him and 18:30 for me, isn't it?", it first gave
 * the diary's 18:15, then "Tienes razón... la tuya a las 18:30h" (11 Nov
 * 2026). The visit was still at 18:15. A visit's time is the diary's, not
 * whatever the person insists it is.
 */
export function misstatedVisitTime(text: string, done: Set<string>, standing: Set<string>): string | null {
  if (standing.size === 0) return null
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) {
    const s = sentence.trim()
    if (!s || s.startsWith('¿') || s.endsWith('?') || !OWN_VISIT.test(s) || OFFER_WORDS.test(s)) continue
    for (const t of clockTimes(s)) if (!done.has(t) && !standing.has(t)) return s
  }
  return null
}

/** What is said to the model when its reply misstates the time of their visit. */
export function misstatedVisitNote(sentence: string, standing: Set<string>): string {
  return `[Note from the clinic system, not from the patient] Your reply says "${sentence.slice(0, 200)}", but the visits they have in the diary are at ${[...standing].join(', ')}, and nothing in this reply changed them. Never give a visit a time the diary does not have, even when they insist they were told another: tell them the time the diary has. If they are sure it was another time, call hand_over_to_colleague so a colleague checks it with them. Write only the message.`
}

/** The clinic-clock times ("H:MM") of visits they already have, for unbookedClaim. */
export function standingClockTimes(visits: { startsAt: string }[], timeZone: string): Set<string> {
  return new Set(visits.map((v) => {
    const [h, m] = new Date(v.startsAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).split(':')
    return `${Number(h)}:${m}`
  }))
}

/** What is said to the model when its reply states a booking it did not make. */
export function unbookedClaimNote(sentence: string, opts: { noVisits?: boolean; held?: { date: string; time: string } | null; chosenFromOffer?: boolean } = {}): string {
  // A lead who tapped an offered time and has no record yet has no visit to
  // see: "no veo ninguna cita", the note below, went to one who had just
  // tapped Thursday 17 at 17:00 (12 Dec 2026), and the time was booked seven
  // minutes later once she gave her name. The time they chose is held.
  if (opts.held) return `[Note from the clinic system, not from the patient] Your reply says "${sentence.slice(0, 200)}", but nothing is booked yet. They chose ${opts.held.date} at ${opts.held.time}, and it is held for them. Book it now with book_appointment; if the booking still needs something from them (their full name), ask only for that, saying the time is kept for them meanwhile. Never say you see no visit of theirs, and never say it is booked before the tool confirms it. Write only the message.`
  if (opts.chosenFromOffer) return `[Note from the clinic system, not from the patient] Your reply says "${sentence.slice(0, 200)}", but nothing is booked yet: that is a time you offered them, not a visit they have. Book it now with book_appointment; if the booking still needs something from them (their full name), ask only for that. Never say you see no visit of theirs, and never say it is booked before the tool confirms it. Write only the message.`
  // Told "mañana no podré asistir" by someone with nothing booked, it said
  // "no la dejo reservada entonces" (11 Nov 2026): nothing was cancelled
  // because there was nothing to cancel, and they were never told.
  if (opts.noVisits) return `[Note from the clinic system, not from the patient] Your reply says "${sentence.slice(0, 200)}", but they have no upcoming visit in the diary, so there is nothing to cancel, move or keep. Tell them plainly that you do not see any visit booked for them, and ask whether it might be under someone else's name. Never say a visit is cancelled, moved or kept. Write only the message.`
  return `[Note from the clinic system, not from the patient] Your reply says "${sentence.slice(0, 200)}", but nothing was booked, moved or cancelled at that time in this reply. Never say a visit is booked, moved or cancelled unless the tool confirmed it in this reply. If they asked to cancel or move a visit they have at that time, call cancel_appointment or book_appointment for it now -- once for each visit. If they accepted that time, call book_appointment for it now (for someone else, with what the tool asks for that person, such as their name and mobile). If you cannot, call hand_over_to_colleague and tell them your colleague will book it and confirm. Write only the message.`
}

/** What is said to the model when its reply offered too many times. */
export function tooManyTimesNote(count: number, max: number): string {
  return `[Note from the clinic system, not from the patient] Your reply offers ${count} different times; the clinic allows at most ${max} per reply. Write the reply again with no more than ${max}, choosing the ones that best fit what they said. Write only the message.`
}

/**
 * Tú, always. Two patients were told "su cita... ¡Le esperamos!" and the
 * rest "tu cita" -- the reminder template says "usted", and the model drifted
 * into it. A lead who wrote "sus horarios" got "Si cambia de idea" back
 * (24 Oct 2026): their usted is not a reason for ours.
 */
export const INFORMAL_ADDRESS_LINE = 'In Spanish, always address them as tú: "tu cita", "te esperamos" -- never "usted", "su cita" or "le esperamos", even where an automatic message in the conversation does, and even when they write to you as usted.'

/**
 * When none of the free times suit them (add_to_waitlist). Only for times
 * the clinic sees patients: it said "or when the clinic is closed", and a
 * place on the list for a Saturday is a promise of a slot that never comes.
 * Columnaquiro kept a knowledge card saying the opposite until this changed
 * (30 Oct 2026).
 */
export const WAITLIST_SECTION = [
  '# The waiting list',
  'If none of the free times suit them because the days or hours they can come are already taken, offer to put them on the waiting list. If they agree, call add_to_waitlist with when they can come, then tell them the clinic will let them know if a time that suits them frees up. Never promise one.',
  // The hours become the entry's window (waitlist_entries.preferred_time_*):
  // a time freed outside them is not offered to them.
  'When they gave hours ("a partir de las 11", "de 11 a 1", "solo a las 11"), pass them as time_from and time_to too, so only a time within those hours is offered to them. Do not guess hours from "por las mañanas" or "por la tarde": leave them out then.',
  // Asked for the 14th or the 21st "sobre las 16h", it said neither had
  // anything at 16:00 and offered only the list -- not 15:30 or 17:00 those
  // same days, nor the nearest day that had 16:00 (3 Dec 2026).
  'When the day or hour they asked for is taken, first look for the free times nearest to it -- the same days at another hour close to the one they asked, and the nearest other days at that hour -- with find_free_times if they are not in your list, and offer two of them. Offer the waiting list together with them, in the same reply, never instead of them. Only when nothing is free anywhere near say so and offer the list alone.',
  'Never offer it for a day or an hour the clinic does not see patients (see "When patients are seen" under "The clinic"): that time never frees up. Say the clinic does not see patients then, and ask whether another day, or early morning or late afternoon, could work.',
].join('\n')

/**
 * Asked to change a visit for a long trip, it said "te apunto en la lista de
 * espera" -- something the clinic did not have -- and explained to a lead that
 * an adjustment "relieves the pressure on the affected nerve".
 */
export const NO_INVENTION_LINE = 'Only offer what the clinic knowledge and these instructions give you: never invent a process, service or option the clinic has not described (a call back, a discount, a list to join). Never explain what an adjustment does inside their body or to their condition ("alivia la presión sobre el nervio"): that is for the chiropractor at the visit.'

/**
 * Their language, whatever the clinic's list says. "The clinic supports: es,
 * en" read as a limit: a patient who wrote in French was answered in Spanish
 * (20 Oct 2026), and one in English the day before. The list is the
 * languages a visit can be held in, not the ones a message can be answered in.
 *
 * A button is not a language: six Spanish speakers who tapped "Más adelante"
 * on a recall were answered "No problem, we will write to you later on"
 * (26 Oct 2026).
 */
export function replyLanguageLine(languages: string[]): string {
  const names = languages.map((code) => RECEPTIONIST_LANGUAGES[code]?.en ?? code).join(', ')
  // "Hola! Do you have any appointments later this afternoon...?" was
  // answered in Spanish, twice (3 Nov 2026): the greeting set the language.
  return `Reply in the language of their latest message, whatever it is: French gets French, English gets English. Never answer in Spanish someone who wrote in another language. Judge it by the message as a whole, not its greeting: "Hola! Do you have anything later today?" is English, and gets English. The visit being for someone who speaks another language changes nothing: a daughter writing in Spanish for her English-speaking mother gets Spanish. A button they tapped ("Confirmar", "Cambiar cita", "Más adelante") or a message too short to tell is answered in the language of the rest of the conversation, Spanish when there is none: never switch to English for it. Visits themselves can be held in: ${names}; if theirs is not one of those and they want to come, say so, in their language.`
}

/**
 * "Tardes" answering a recall's "¿Te busco un hueco?" was read as a greeting
 * and got "¡Buenas tardes! ¿En qué puedo ayudarte?" (20 Oct 2026).
 */
export const PART_OF_DAY_ANSWER_LINE = 'A reply that is only a part of the day or a day -- "Tardes", "Mañanas", "Por la tarde", "El martes" -- is their answer to the clinic\'s last message (an offer of a visit, "¿mañana o tarde?"), never a greeting: offer free times that fit it.'

/**
 * Sent two documents mid-visit, it said "No puedo abrir documentos" and
 * "¡Nos vemos hoy a las 13:00!" at 13:10, with the patient already inside.
 * And a document sent ten days earlier was answered as if it had just
 * arrived, with "Te añado el documento a tu ficha" -- which the receptionist
 * cannot do (23 Oct 2026).
 */
export const SENT_FILES_LINE = 'When they send a document, photo or test result (a scan, a medical report), say your colleague will add it to their record so the chiropractor can review it at the visit ("mi compañera lo añadirá a tu ficha"), never that you will add it yourself ("te añado"). Only speak of one they sent after the clinic\'s last reply: an older one has already been dealt with. Never say you cannot open, read or see it, and never speak of a visit time that has already passed as still to come.'

/**
 * "Más adelante" is the second button on a recall, and the recall already
 * parks them for two months (utils/recallReply.ts). Eight people tapped it on
 * 24 Oct 2026: three were asked which week suited them, one was offered
 * Tuesday's free times, and one was told there was no earlier message. On
 * 26 Oct six of seven were answered in English, copying the card's English
 * line, so the Spanish wording is spelled out here.
 */
export const LATER_ANSWER_LINE = 'When their message is "Más adelante" -- the button on a follow-up message -- or otherwise says they will book later, answer once, briefly and in their language, that the clinic will write to them later on and that they can message whenever they want an appointment before then -- in Spanish: "Sin problema, te escribimos más adelante. Si antes quieres cita, escríbenos." Do not offer times and do not ask which days or weeks suit them. If they then say why (a trip, holidays), answer in one short sentence, still without offering times.'

/**
 * Three small slips on 26 Oct 2026: asked "para cuántas personas" by someone
 * who had just said two; offered one time where two fitted; and cancelled a
 * visit for someone who said they would rebook later without saying it was
 * cancelled, or which one.
 */
export const REPLY_DETAILS_LINE = 'Never ask again for something they have already told you in this conversation (how many people, which day, who the visit is for): use it. When you offer times, offer as many as the booking section says; offer a single one only when it is the only free time that fits, and say so. Whenever a visit of theirs is cancelled, or a colleague will cancel it, say so in that same reply, with its day and time ("tu cita del martes 27 de octubre a las 15:45 queda cancelada"), even when they said they will book again later.'

/**
 * Told at 14:12 "el jueves 5 tengo dentista", a patient asked at 20:15 for
 * that same Thursday and was moved to it without a word (24 Oct 2026); she
 * noticed herself, twenty minutes later.
 */
export const STATED_LIMITS_LINE = 'Before you book or move a visit to a day and time, check the whole conversation for anything they said rules it out (work, another appointment, a trip). If the time they now ask for clashes with it, point that out and ask whether it really suits them before booking.'

/**
 * Asked "¿te paso el seguro que tengo?", it answered "dime qué seguro tienes",
 * with a card saying the clinic works with no insurer.
 */
export const CARD_ANSWERS_LINE = 'When something under "What you know about this clinic" answers their question (insurance, payment, what to bring), give that answer in your own words. Do not ask them for details the answer does not need.'

/**
 * A lead from an ad wrote that they constantly need to pass water and were
 * given two times for a first visit (20 Oct 2026).
 */
export const NOT_CHIROPRACTIC_SYMPTOM_LINE = 'A symptom that is not about the back, neck, joints, muscles, posture or headaches -- urinary or bowel problems, chest pain, fever, unexplained weight loss, sudden weakness -- is a red flag: do not explain how chiropractic helps with it and do not answer it with a visit. Hand it over to the chiropractor as "Stop and hand over to a person when" says, and tell them the chiropractor will look at it. A passing illness or an appointment elsewhere given only as the reason they cannot come (gastroenteritis, flu, a sick child, a tooth or the dentist) is not a red flag: cancel or move the visit as usual.'

/** A reply putting right something it said before. */
const CORRECTS_ITSELF = /(?<!\p{L})(?:corrijo|corregir|corrijamos|rectifico|rectificar|me equivoqu[eé] en mi|mi (?:mensaje|respuesta) anterior (?:no era|era incorrect|estaba mal|no es correct)|correct(?:ing)? (?:my|the|what I said in my) (?:earlier|previous|last|other) (?:reply|message|answer)|I need to correct|a correction)(?!\p{L})/iu

/**
 * The reply without the paragraphs that "correct" an earlier reply, when the
 * receptionist has written nothing yet today: what it would be correcting is
 * from another day, and was true on that day.
 *
 * On 11 Dec 2026 a reply ended "I also need to correct my earlier reply. There
 * is no visit for you today", about one sent on 9 Dec that said, correctly,
 * that the patient had a visit "today, Wednesday 9 December". The history
 * carries the day of each message (withDayMarks); the model read "today" in
 * it as its own today all the same.
 *
 * `ownRepliesAt` are when the receptionist's earlier replies in the
 * conversation were sent. A reply that is nothing but the correction is left
 * as it is, for the checks after it to deal with.
 */
export function withoutStaleCorrection(reply: string, ownRepliesAt: string[], now: Date, timeZone: string): string {
  if (!CORRECTS_ITSELF.test(reply)) return reply
  const today = clinicDateOf(now, timeZone)
  if (ownRepliesAt.some((at) => !Number.isNaN(Date.parse(at)) && clinicDateOf(new Date(at), timeZone) === today)) return reply
  const kept = reply.split(/\n\s*\n/).filter((paragraph) => !CORRECTS_ITSELF.test(paragraph))
  const text = kept.join('\n\n').trim()
  return text ? text : reply
}
