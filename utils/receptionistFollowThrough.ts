// What the receptionist does without asking the model: the cases where a
// rule kept being written into the prompt and kept not being followed, so the
// code now decides it.
//
// A plain module (no Nuxt auto-imports) so the unit tests can pin it.

import { dayName } from './receptionistHistory'
import type { CheckedLanguage } from './receptionistLanguageCheck'

/**
 * A voice note the receptionist could not hear: always a person's. The rule
 * was in every prompt, and on 2 Nov 2026 a voice note sent with two photos was
 * answered, and a visit moved, from what the receptionist could not hear.
 *
 * One with a transcript (server/utils/voiceNoteTranscripts.ts) is not: the
 * model reads what it said and answers it like a written message. Before
 * 20 Nov 2026 this checked the media type alone, so a transcribed voice note
 * still got the fixed "No puedo escuchar notas de voz" and went to a person.
 */
export function isUnheardVoiceNote(mediaType: string | null | undefined, transcript?: string | null, body?: string | null): boolean {
  if (transcript?.trim()) return false
  // Instagram and Messenger store a voice note as the text "(audio)", with no
  // media type and nothing to transcribe (instagramWebhook.ts,
  // messengerWebhook.ts): on 6 Dec 2026 a lead's one went to the model as if
  // they had written the word.
  return mediaType === 'audio' || (!mediaType && body?.trim() === '(audio)')
}

/**
 * For the draft tick, a lead's inbound message, read newest first: 'due' to
 * answer it now, 'done' when nothing of theirs is left to look at, 'older' to
 * look at the message before it.
 *
 * A lead with a draft already waiting was never read again until somebody
 * dealt with it, which is right for a text -- that draft is a person's to
 * finish, not the tick's to overwrite -- but not for a voice note nobody can
 * hear: on 6 Dec 2026 a lead's voice note at 16:22 sat behind a draft written
 * five days earlier and left no draft and no task. One of those is due, and
 * the reply path turns it into a task (generateLeadDraft).
 */
export function leadMessageVerdict(
  message: { createdAt: string; mediaType?: string | null; transcript?: string | null; body?: string | null },
  lead: { draftWaiting: boolean; draftedThrough: string | null },
): 'due' | 'done' | 'older' {
  if (lead.draftedThrough && new Date(message.createdAt).getTime() <= new Date(lead.draftedThrough).getTime()) return 'done'
  if (!lead.draftWaiting) return 'due'
  return isUnheardVoiceNote(message.mediaType, message.transcript, message.body) ? 'due' : 'older'
}

/**
 * A reply with not one letter, digit or emoji in it ("-", "…", "."): nothing said.
 * Read as "no reply" (isNoReply), so it is neither counted as a reply
 * (receptionist_replies is what a clinic is billed by) nor left as a draft.
 * Checked on 11 Dec 2026: every '-' row in inbox_reply_drafts was the tick's
 * own "read, nothing to answer" mark, already dismissed and never counted, so
 * this is the guard that keeps a model's empty answer from becoming one.
 */
export function saysNothing(text: string | null | undefined): boolean {
  return !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text ?? '')
}

/** The fixed answer to a voice note it could not hear (BASE_ESCALATIONS says the same words). */
export const VOICE_NOTE_REPLY = 'No puedo escuchar notas de voz; mi compañera la escuchará y te contestará.'

/** Why a voice note went to a person, for the handover note. */
export const VOICE_NOTE_REASON = 'Ha enviado una nota de voz: escúchala y contéstale.'

/**
 * Why a reply the receptionist wrote did not go out, for the handover note.
 * Refused by WhatsApp ("do not contact", the 24-hour window, a bad number), it
 * used to stay as a draft nobody was told about: a patient asking for times
 * at 9:53 was answered by a person at 18:53 (6 Nov 2026).
 */
export function sendFailedReason(err: unknown): string {
  const raw = (err as { message?: unknown } | null)?.message ?? err
  const message = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 140) : ''
  return `No he podido enviar mi respuesta${message ? ` (${message})` : ''}. Te la he dejado como borrador: revísala y envíasela tú.`
}

/**
 * What is sent when the receptionist could not answer and the conversation
 * went to a person. It used to send nothing: a lead who proposed a time at
 * 19:49 was handed over in silence and heard from the clinic at 9:27 the next
 * morning (11 Nov 2026).
 */
export const HANDED_OVER_REPLY = 'Se lo paso a mi compañera y te contesta en cuanto pueda.'

/**
 * The fixed words above in the language they write in (theirLanguage). Spanish
 * unless that is clearly English: on 6 Dec 2026 a patient asked in English to
 * book for the next day, and was told "Se lo paso a mi compañera y te contesta
 * mañana". "As soon as she can" is what withTeamBackOn turns into the day the
 * team is back, as it does "en cuanto pueda".
 */
export function handedOverReply(language: CheckedLanguage | null | undefined): string {
  return language === 'en' ? "I'm passing this on to my colleague, who will answer you as soon as she can." : HANDED_OVER_REPLY
}

/** The fixed answer to a voice note it could not hear, in the language they write in. */
export function voiceNoteReply(language: CheckedLanguage | null | undefined): string {
  return language === 'en' ? "I can't listen to voice notes; my colleague will listen to it and answer you." : VOICE_NOTE_REPLY
}

/**
 * A reply to a campaign: a WhatsApp an automation sent once to a list of
 * patients (a segment rule), that is not a recall. The receptionist knows
 * nothing of what a campaign offers -- the template is all it sees -- so it
 * answered "Tarjeta Digital", a reply to a Christmas gift-check campaign, as an
 * ordinary booking, asked three questions in a row, and priced the gift at the
 * referral visit's 50 €; the patient said "no me interesa" (1 Dec 2026). Recalls
 * are not campaigns: the receptionist knows what they are for and books them.
 */
export interface CampaignTurn {
  direction: string
  sentByAi: boolean
  /** The template's name when it was a campaign's send; null for anything else. */
  campaign: string | null
  createdAt: string
}

/** How long after a campaign's send a reply is still taken as answering it. */
export const CAMPAIGN_REPLY_DAYS = 14

/**
 * The campaign they are answering: the last message the clinic sent that was
 * not the receptionist's is a campaign's, sent no more than CAMPAIGN_REPLY_DAYS
 * ago, and they have written since. A person who has written since, or a
 * reminder sent since, means the conversation has moved on.
 */
export function answeringCampaign(turns: CampaignTurn[], now: Date): string | null {
  let wroteSince = false
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    if (turn.direction === 'inbound') { wroteSince = true; continue }
    if (turn.sentByAi) continue
    if (!turn.campaign || !wroteSince) return null
    return now.getTime() - new Date(turn.createdAt).getTime() <= CAMPAIGN_REPLY_DAYS * 86_400_000 ? turn.campaign : null
  }
  return null
}

/** Why a reply to a campaign went to a person, for the handover note. */
export function campaignReason(template: string): string {
  return `Ha contestado a la campaña «${template}». La recepcionista no sabe qué ofrece la campaña: contéstale tú.`
}

/** Why a reply that could not be written went to a person, for the handover note. */
export const REFUSED_REASON = 'La recepcionista no ha podido responder a su último mensaje. Le he dicho que mi compañera le contestará.'

/**
 * Whether the reason given to hand_over_to_colleague says nothing: empty, one
 * word, or a filler. The reason is the whole of what a colleague is told --
 * the Inbox banner, the note, the push and the task -- and on 19 Nov 2026 a
 * handover went out with the reason "placeholder".
 */
export function handoverReasonSaysNothing(reason: string): boolean {
  const words = reason.split(/\s+/).filter((word) => /\p{L}{2,}/u.test(word))
  if (words.length < 2) return true
  return /^(?:no\s+reason(?:\s+given)?|sin\s+motivo|to\s+be\s+(?:defined|determined|filled(?:\s+in)?)|lorem\s+ipsum.*|(?:the\s+|el\s+)?(?:reason|motivo)(?:\s+(?:here|aqu[ií]))?)[\s.!…]*$/iu.test(reason.trim())
}

/** The handover note when the receptionist gave no usable reason. */
export const UNEXPLAINED_HANDOVER_REASON = 'No ha dicho por qué: lee su último mensaje y contéstale.'

// "mi compañera ... confirmará / revisará / añadirá / te escribe", "se lo paso
// a mi compañera", and the same in English and French.
const COLLEAGUE = String.raw`(?:mi|mis|nuestra|nuestras)\s+compa[nñ]er[oa]s?|el\s+equipo|recepci[oó]n|my\s+colleagues?|the\s+team|ma\s+coll[eè]gue|mon\s+coll[eè]gue|l['’][eé]quipe`
const ACTS = String.raw`(?:te\s+|le\s+|lo\s+|la\s+|los\s+|las\s+|se\s+)*(?:confirmar[aá]n?|revisar[aá]n?|a[nñ]adir[aá]n?|escribir[aá]n?|contestar[aá]n?|responder[aá]n?|llamar[aá]n?|gestionar[aá]n?|mirar[aá]n?|comprobar[aá]n?|dir[aá]n?|ver[aá]n?|encargar[aá]n?|ocupar[aá]n?|pondr[aá]n?|subir[aá]n?|guardar[aá]n?|reservar[aá]n?|escuchar[aá]n?|confirma|revisa|a[nñ]ade|escribe|contesta|responde|llama|gestiona|mira|comprueba|encarga|ocupa|pone|va\s+a\s+\p{L}+r|will|is\s+going\s+to|vous\s+\p{L}+ra)(?![\p{L}\p{N}])`
const PROMISE = new RegExp(String.raw`(?<![\p{L}])(?:${COLLEAGUE})(?![\p{L}])[^.!?\n]{0,40}?(?<![\p{L}])(?:${ACTS})|(?<![\p{L}])(?:se\s+lo|te\s+lo|lo|la|se\s+la)\s+paso\s+a\s+(?:${COLLEAGUE})|(?<![\p{L}])pass(?:ing)?\s+(?:it|this)\s+(?:on\s+)?to\s+(?:${COLLEAGUE})|(?<![\p{L}])je\s+(?:le\s+|la\s+)?transmets`, 'iu')

/**
 * The sentence of a reply that promises a colleague will do something -- or
 * null. A promise like that is only kept if a person is told: the reply goes
 * with a handover whether or not the model called hand_over_to_colleague.
 *
 * "Mi compañera te confirmará" was written three times to a patient with no
 * handover and nobody wrote back all day (10 Nov 2026); "mi compañera la
 * añadirá a tu ficha", of an X-ray sent in, the next day.
 */
export function colleaguePromise(text: string): string | null {
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) {
    const s = sentence.trim()
    if (s && PROMISE.test(s)) return s
  }
  return null
}

/** The handover note for a promise the reply made (colleaguePromise). */
export function colleaguePromiseReason(sentence: string): string {
  return `Le he dicho: «${sentence.slice(0, 200)}». Encárgate tú.`
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const WEEKDAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']
const WEEKDAY = WEEKDAYS.join('|')
/** "a las 9:00 a 13:00", "entre las 9:00 y las 13:00": opening hours, not times offered. */
const RANGE = /\bentre\s+las\s+\d{1,2}[:.h]\d{2}\s+y\s+las\s+\d{1,2}[:.h]\d{2}\b|\b\d{1,2}[:.h]\d{2}\s*(?:-|–|a|hasta)\s*(?:las\s+)?\d{1,2}[:.h]\d{2}\b/g

/**
 * A day named to say why it does NOT suit: "El lunes tengo cita ya" was
 * booked on the Monday offered, a second visit beside the one they meant
 * (3 Dec 2026). It has no "no" in it, so that guard let it through.
 */
export const NOT_A_CHOICE = /\b(?:ya\s+)?(?:tengo|tenia|tenemos|hay)\s+(?:ya\s+)?(?:cita|otra|consulta|hora|medico|clase|clases|trabajo|que)\b|\bya\s+(?:tengo|tenia)\b|\bimposible\b|\bme\s+(?:viene|va)\s+mal\b|\bocupad[oa]s?\b|\btrabajo\b|\bestoy\s+(?:fuera|de\s+viaje)\b/

/** One time offered in a message: the day it was said for, and the clock time. */
export interface OfferedTime {
  weekday: string | null
  dayOfMonth: number | null
  /** 'hoy' or 'manana' when the day was said that way. */
  relative: 'hoy' | 'manana' | null
  time: string
}

/**
 * The times a message offers, each with the day said before it: "el martes
 * 10 de noviembre a las 9:00 o el jueves 12 a las 15:30" is two, "hoy a las
 * 18:15 o a las 19:45" two on the same day.
 */
export function offeredTimes(text: string): OfferedTime[] {
  const t = fold(text).replace(RANGE, ' ')
  const token = new RegExp(`\\b(${WEEKDAY})(?:\\s+(\\d{1,2}))?\\b|\\b(hoy)\\b|(?<!la\\s)\\b(manana)\\b|\\b(?:el\\s+)?(\\d{1,2})\\s+de\\s+[a-z]+\\b|\\b([01]?\\d|2[0-3])[:.h]([0-5]\\d)\\b`, 'g')
  const out: OfferedTime[] = []
  let day: Omit<OfferedTime, 'time'> = { weekday: null, dayOfMonth: null, relative: null }
  // Where a "hoy" or "mañana" ended: "mañana jueves" is one day said twice,
  // and stays "mañana" -- the weekday alone says nothing of which week.
  let relativeEnd = -1
  for (const m of t.matchAll(token)) {
    if (m[1]) day = { weekday: m[1], dayOfMonth: m[2] ? Number(m[2]) : null, relative: relativeEnd >= 0 && !t.slice(relativeEnd, m.index).trim() ? day.relative : null }
    else if (m[3]) day = { weekday: null, dayOfMonth: null, relative: 'hoy' }
    else if (m[4]) day = { weekday: null, dayOfMonth: null, relative: 'manana' }
    if (m[3] || m[4]) relativeEnd = m.index + m[0].length
    else if (m[5]) day = { ...day, dayOfMonth: Number(m[5]) }
    else if (m[6]) out.push({ ...day, time: `${Number(m[6])}:${m[7]}` })
  }
  const seen = new Set<string>()
  return out.filter((o) => {
    const key = `${o.weekday}|${o.dayOfMonth}|${o.relative}|${o.time}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * The one time, of those the receptionist just offered, that their answer
 * can only mean -- or null when it could be more than one, or none.
 *
 * CONFIRM_BEFORE_BOOKING says this in the prompt, and still: offered "martes
 * 10 a las 9:00 o jueves 12 a las 15:30", "Perdón sí, el 12" was asked
 * "¿Te confirmo entonces el jueves 12…?", nobody answered, and the patient was
 * left without the visit she had chosen (5 Nov 2026). Worked out here, the
 * prompt is told which time it is.
 *
 * Only a short answer with no question and no "no" in it: "¿y el 12 por la
 * tarde?" or "el 12 no puedo" chooses nothing.
 */
export function chosenOfferedTime(offer: string, answer: string): OfferedTime | null {
  if (!offer.includes('?')) return null
  const offers = offeredTimes(offer)
  if (offers.length < 2) return null
  const reply = fold(answer).trim()
  if (!reply || reply.length > 80 || reply.includes('?') || /\bno\b/.test(reply)) return null
  if (NOT_A_CHOICE.test(reply)) return null

  const time = [...reply.matchAll(/\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b/g)].map((m) => `${Number(m[1])}:${m[2]}`)
  const bare = reply.replace(/\b\d{1,2}[:.h]\d{2}\b/g, ' ')
  const hour = [...bare.matchAll(/\blas\s+(\d{1,2})\b/g)].map((m) => Number(m[1]))
  const withoutHours = bare.replace(/\blas\s+\d{1,2}\b/g, ' ')
  const days = [...withoutHours.matchAll(/\b(\d{1,2})\b/g)].map((m) => Number(m[1])).filter((n) => n >= 1 && n <= 31)
  const weekdays = WEEKDAYS.filter((w) => new RegExp(`\\b${w}\\b`).test(reply))
  const relative = /\bhoy\b/.test(reply) ? 'hoy' : /(?<!la\s)\bmanana\b/.test(reply) ? 'manana' : null
  const ordinal = /\b(la\s+)?primera\b/.test(reply) ? 0 : /\b(la\s+)?(segunda|ultima)\b/.test(reply) ? offers.length - 1 : null
  if (!time.length && !hour.length && !days.length && !weekdays.length && !relative && ordinal === null) return null
  if (ordinal !== null && (time.length || hour.length || days.length || weekdays.length || relative)) return null
  if (ordinal !== null) return offers.length === 2 ? offers[ordinal]! : null

  const fits = offers.filter((o) =>
    time.every((t) => o.time === t) &&
    hour.every((h) => Number(o.time.split(':')[0]) === h) &&
    days.every((d) => o.dayOfMonth === d) &&
    weekdays.every((w) => o.weekday === w) &&
    (!relative || o.relative === relative),
  )
  return fits.length === 1 ? fits[0]! : null
}

/** How a chosen time reads in the prompt: "martes 10 at 9:00". */
export function offeredTimeLabel(o: OfferedTime): string {
  const day = o.relative === 'hoy' ? 'today' : o.relative === 'manana' ? 'tomorrow' : [o.weekday, o.dayOfMonth].filter((x) => x !== null).join(' ')
  return `${day || 'the day you offered'} at ${o.time}`
}

/**
 * The date a time offered as "hoy" or "mañana" meant, counted from the day
 * the offer was sent (YYYY-MM-DD, the clinic's clock); null when it was
 * offered by weekday or day of the month.
 */
export function offeredDate(o: OfferedTime, sentOn: string): string | null {
  if (!o.relative) return null
  const day = new Date(`${sentOn}T12:00:00Z`)
  if (Number.isNaN(day.getTime())) return null
  if (o.relative === 'manana') day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}

/**
 * The line the prompt gets when their answer picks one offered time.
 *
 * `when`: the day the offer was sent and today, on the clinic's clock. An
 * offer answered the next day used to read "tomorrow at 15:00" here -- a
 * "mañana" a day old, counted again from the day of the answer (19 Nov 2026).
 *
 * `by`: who made the offer. A colleague's offer accepted is booked the same
 * way as the receptionist's own. It used to go to a person every time: a
 * patient answered "El miércoles 2 me viene genial" to two times a
 * colleague had offered, and was told "Se lo paso a mi compañera" instead of
 * having the visit moved (23 Nov 2026).
 */
export function chosenTimeNote(o: OfferedTime, canBook: boolean, when?: { sentOn: string; today: string }, by: 'you' | 'colleague' = 'you'): string {
  const heading = '# Their answer picks one time'
  const offered = by === 'colleague' ? 'your colleague offered' : 'you offered'
  const stale = when && when.sentOn < when.today
  const date = stale ? offeredDate(o, when.sentOn) : null
  if (stale && date && date < when.today) {
    return `${heading}\nTheir latest message picks ${o.time} from the times ${offered} on ${dayName(when.sentOn)}, which ${offered} for ${dayName(date)}: that day has passed. Do not book it on another day. Say that time has gone and offer other times.`
  }
  const which = date
    ? `${dayName(date)} at ${o.time} (said as "${o.relative === 'hoy' ? 'hoy' : 'mañana'}" in a message sent on ${dayName(when!.sentOn)})`
    : stale
      ? `${offeredTimeLabel(o)} -- the one coming after ${dayName(when.sentOn)}, the day it was offered, never a week later`
      : offeredTimeLabel(o)
  const whose = by === 'colleague' ? "the times your colleague offered in the clinic's last message" : 'the times you offered in your last message'
  const book = by === 'colleague'
    ? 'Book it now yourself with book_appointment (with move_visit_on if it moves a visit they already have), confirm it to them, and do not ask them to confirm it again. If book_appointment says that time is not free or cannot be booked, do not offer other times instead -- your colleague may have made room for it: call hand_over_to_colleague with the day and time they accepted.'
    : 'Book it now with book_appointment (with move_visit_on if it moves a visit they already have) and do not ask them to confirm it again.'
  return `${heading}\nTheir latest message can only mean one of ${whose}: ${which}. ${canBook ? book : 'Take it as their choice and do not ask them to confirm it again.'}`
}

/**
 * Whether the receptionist's message asks if it should cancel a visit:
 * "¿Te quito la cita del jueves 5 a las 16:00?", "¿la cancelamos?".
 */
export function asksWhetherToCancel(text: string): boolean {
  const t = fold(text)
  if (!t.includes('?')) return false
  return /\b(te\s+quito\s+(mientras\s+tanto\s+)?(la|tu)\s+(cita|del?)|te\s+la\s+quito|te\s+la\s+cancelo|la\s+cancelo|la\s+cancelamos|te\s+la\s+anulo|la\s+anulamos|quieres\s+que\s+(te\s+)?(la\s+)?(cancele|anule|quite))\b/.test(t)
}

/**
 * Whether a message of theirs asks to change a visit or says they cannot
 * come to it: the reminder's "Cambiar cita" button, "¿podemos mover la del
 * martes?", "la semana que viene no puedo".
 */
export function asksToChangeVisit(text: string): boolean {
  const t = fold(text)
  return /\b(cambiar|cambio|cambiarla|mover|moverla|anular|cancelar|no\s+(puedo|podre|podria|voy\s+a\s+poder))\b/.test(t)
}

/**
 * Whether the receptionist's message offers times and waits for an answer:
 * "El miércoles 18 tengo las 16:30 o las 17:45, ¿te viene bien alguna?".
 */
export function offersTimes(text: string): boolean {
  return text.includes('?') && offeredTimes(text).length > 0
}

/** How long they are given to answer before it goes to a person. */
export const CANCEL_QUESTION_GRACE_MS = 60 * 60_000
/** Handed over once the visit is this close. */
export const CANCEL_QUESTION_LEAD_MS = 24 * 3600_000

/**
 * Whether a cancel question nobody answered goes to a person now: the visit
 * is still ahead, within a day, and they have had an hour to answer.
 *
 * Asked "¿te quito la cita?" and silent, a lead's first visit stayed booked
 * for a day she had said she would not come (4 Nov 2026). A person can still
 * call her before the time is lost.
 */
export function cancelQuestionDue(opts: { askedAt: string; visitStartsAt: string; now: Date }): boolean {
  const now = opts.now.getTime()
  const visit = new Date(opts.visitStartsAt).getTime()
  const asked = new Date(opts.askedAt).getTime()
  return visit > now && visit - now <= CANCEL_QUESTION_LEAD_MS && now - asked >= CANCEL_QUESTION_GRACE_MS && visit > asked
}

/**
 * The type a time was offered as, from the conversation's recent runs
 * (receptionist_reply_traces.tool_uses, newest run first): the latest
 * offer_times that listed that day and time. Null when that time was never
 * offered, or offered without a type.
 *
 * book_appointment holds the booking to it. A lead from WhatsApp, not from an
 * ad, was quoted the plain first visit at 70 € and booked as the 50 € offer
 * (10 Nov 2026): the model chose the type twice, once to offer and once to
 * book, and the two did not agree. Offered as one type, booked as that type.
 */
export function offeredTypeAt(runs: { tool_uses: unknown }[], date: string, time: string): string | null {
  for (const run of runs) {
    const uses = Array.isArray(run.tool_uses) ? (run.tool_uses as { name?: unknown; input?: unknown }[]) : []
    for (let i = uses.length - 1; i >= 0; i--) {
      const use = uses[i]
      if (use?.name !== 'offer_times') continue
      const input = (use.input ?? {}) as { times?: unknown; appointment_type?: unknown }
      const times = Array.isArray(input.times) ? (input.times as { date?: unknown; time?: unknown }[]) : []
      const listed = times.some((t) => t?.date === date && typeof t?.time === 'string' && t.time.replace(/\*+$/, '') === time)
      if (!listed) continue
      return typeof input.appointment_type === 'string' && input.appointment_type.trim() ? input.appointment_type.trim() : null
    }
  }
  return null
}
