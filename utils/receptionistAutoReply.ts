// When the AI receptionist answers on its own, rather than leaving a draft.
//
// Two switches on Growth > Receptionist decide it against the clinic's
// opening hours: "answer outside clinic hours" (receptionist_config.
// after_hours, on by default) and "answer during clinic hours"
// (answer_during_hours, off by default -- in hours the front desk is there).
// When neither applies, the receptionist drafts as before.
//
// And even when they do, it stays quiet in a conversation a person from the
// clinic is in (they wrote within the last hour), and sends at most a few
// messages a day in any one conversation: past that it is a loop or a
// conversation that needs a person, and a draft waits instead.
//
// Pure, with no `~` imports: the app auto-imports this directory too, and in
// its build `~` resolves to mobile/.
import type { BusinessHours } from './businessHours'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, wallClock } from './clinicClock'
import { isReactionBody } from './whatsappInbound'
import { AWAY_ORIGIN } from './receptionistAwayMessage'

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/**
 * Whether the clinic is open at `now`, on its own clock. Null when it has no
 * opening hours set at all -- unknown, not closed.
 */
export function clinicOpenAt(now: Date, timeZone: string | null | undefined, hours: BusinessHours | null | undefined): boolean | null {
  if (!hours || !Object.values(hours).some((windows) => windows?.length)) return null
  const zone = timeZone || DEFAULT_CLINIC_TIMEZONE
  const day = DAY_KEYS[new Date(`${clinicDateOf(now, zone)}T12:00:00Z`).getUTCDay()]!
  const { hour, minute } = wallClock(now, zone)
  const mins = hour * 60 + minute
  return (hours[day] ?? []).some(([start, end]) => mins >= minutesOf(start) && mins < minutesOf(end))
}

/**
 * Whether the receptionist sends on its own now. Hours not set: read as
 * open -- the cautious reading, since in hours it only sends when the clinic
 * asked it to.
 */
export function autoReplyNow(config: { afterHours: boolean; answerDuringHours: boolean }, open: boolean | null): boolean {
  return open === false ? config.afterHours : config.answerDuringHours
}

/** A person from the clinic wrote in the conversation this recently: they are on it. */
export const PERSON_ACTIVE_MINUTES = 60
/** The most the receptionist sends in one conversation in 24 hours. */
export const MAX_AUTO_REPLIES_PER_DAY = 8

export interface ConversationMessage {
  direction: string
  sentByAi: boolean
  /**
   * Sent by the system, not by anyone: a WhatsApp template, or a message an
   * automation sent (a reminder, a drip). Not a person in the conversation.
   */
  automated?: boolean
  createdAt: string
  /** What it said, when the caller has it (closesTheMatter). */
  body?: string | null
}

/**
 * Whether a message the clinic sent was sent by the system -- a template or
 * an automation's step -- rather than by somebody of the clinic. A template a
 * person chose and sent by hand (origin 'team', /api/whatsapp/send) is that
 * person speaking: a "Sí" to the desk's "proponer_cita" was answered by the
 * receptionist with two other times (10 Dec 2026).
 */
export function sentBySystem(m: { template_name?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null }): boolean {
  if (m.rule_id || m.automation_action_id) return true
  // The phone's own "estamos cerrados por vacaciones" (receptionistAwayMessage.ts).
  if (m.origin === AWAY_ORIGIN) return true
  return Boolean(m.template_name) && m.origin !== 'team'
}

/** Somebody from the clinic wrote it themselves: not the receptionist, not an automation. */
const byAPerson = (m: ConversationMessage) => m.direction === 'outbound' && !m.sentByAi && !m.automated

/**
 * Why the receptionist must not send in this conversation now, or null.
 * 'person' -- someone from the clinic replied in the last hour;
 * 'limit' -- it already sent MAX_AUTO_REPLIES_PER_DAY in the last day.
 */
export function autoReplyHeldBack(messages: ConversationMessage[], now: Date): 'person' | 'limit' | null {
  const ms = now.getTime()
  const outbound = messages.filter((m) => m.direction === 'outbound')
  // A reminder the clinic's automation sent at 14:45 is not somebody at the
  // desk answering: it held back the reply to "Cambiar cita" at 14:50.
  if (messages.some((m) => byAPerson(m) && ms - new Date(m.createdAt).getTime() < PERSON_ACTIVE_MINUTES * 60_000)) return 'person'
  if (answeringAPersonUntil(messages, now)) return 'person'
  if (outbound.filter((m) => m.sentByAi && ms - new Date(m.createdAt).getTime() < 24 * 3600_000).length >= MAX_AUTO_REPLIES_PER_DAY) return 'limit'
  return null
}

/**
 * When the hold on a conversation a person from the clinic is in ends: an
 * hour after the last thing they wrote (PERSON_ACTIVE_MINUTES), or null when
 * no person has written. A reply held back for it is picked up again from
 * then (resumeHeldReplies), not left as a draft nobody looks at.
 */
export function personActiveUntil(messages: ConversationMessage[], now: Date = new Date()): Date | null {
  const last = messages.filter(byAPerson).reduce<number | null>((max, m) => {
    const at = new Date(m.createdAt).getTime()
    return max === null || at > max ? at : max
  }, null)
  if (last === null) return null
  const active = last + PERSON_ACTIVE_MINUTES * 60_000
  const answering = answeringAPersonUntil(messages, now)?.getTime() ?? 0
  return new Date(Math.max(active, answering))
}

/** How old the clinic's message can be for their answer to still be an answer to it. */
export const ANSWERING_A_PERSON_HOURS = 24
/** How long a reply to a person's message is left to that person. */
export const ANSWER_TO_A_PERSON_MINUTES = 120

/**
 * When their latest message answers one a person from the clinic wrote --
 * the last thing the clinic sent before it, by a person, within a day --
 * the time until which that answer is that person's to take; else null.
 *
 * The hour in autoReplyHeldBack is counted from the person's message: a
 * patient who answered at 19:01 a colleague's question of 16:21 ("¿podemos
 * cambiar tu cita a las 14:30?") got the receptionist instead, which asked
 * her to confirm the hour all over again, until the colleague wrote "la
 * asistente está formándose todavía" (3 Dec 2026). Counted from their
 * answer, and only while it is fresh: once it has waited
 * ANSWER_TO_A_PERSON_MINUTES the hold is over, so a reply picked up again
 * is not held a second time.
 */
export function answeringAPersonUntil(messages: ConversationMessage[], now: Date): Date | null {
  const inbound = messages.filter((m) => m.direction === 'inbound').map((m) => new Date(m.createdAt).getTime())
  if (!inbound.length) return null
  const latest = Math.max(...inbound)
  const until = latest + ANSWER_TO_A_PERSON_MINUTES * 60_000
  if (now.getTime() >= until) return null
  const before = messages
    .filter((m) => m.direction === 'outbound' && new Date(m.createdAt).getTime() < latest)
    .sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0]
  if (!before || !byAPerson(before)) return null
  // Past the hour, a person's message that asked nothing left nothing to
  // answer: what they write now is new, and the receptionist's. A patient
  // asked for another time three hours after a colleague had closed the
  // last matter; the reply was held for that colleague, and nobody
  // answered all day (17 Dec 2026).
  if (latest - new Date(before.createdAt).getTime() >= PERSON_ACTIVE_MINUTES * 60_000 && closesTheMatter(before.body)) return null
  return latest - new Date(before.createdAt).getTime() < ANSWERING_A_PERSON_HOURS * 3600_000 ? new Date(until) : null
}

/** "Hecho", "apuntada", "te confirmo el jueves a las 17:00": a time said to say it is settled. */
const SETTLED = /\b(?:hecho|list[oa]|apuntad[oa]|anotad[oa]|reservad[oa]|confirmad[oa]|cambiad[oa]|cancelad[oa]|te (?:apunto|anoto|reservo|confirmo)|queda(?:s|n)? (?:apuntad|reservad|confirmad|para)|nos vemos|hasta (?:el|la|manana|luego|pronto)|gracias|de nada|a ti|igualmente|feliz|felices|booked|done|see you)/

/**
 * Whether a person's message asked nothing and proposed nothing: it has no
 * question in it, and either names no time or says one is settled. False
 * when what it said is not known.
 */
export function closesTheMatter(body: string | null | undefined): boolean {
  const text = (body ?? '').trim()
  if (!text || text.includes('?')) return false
  return !PROPOSED_TIME.test(text) || SETTLED.test(normalized(text))
}

/**
 * Whether a person has written in the conversation since `since` -- what
 * lifts a handover: the receptionist passed it on, and only once somebody
 * from the clinic has picked it up does it answer there again.
 */
export function personRepliedSince(messages: ConversationMessage[], since: string): boolean {
  const from = new Date(since).getTime()
  return messages.some((m) => byAPerson(m) && new Date(m.createdAt).getTime() > from)
}

/**
 * Whether a handover still keeps the receptionist quiet: until somebody from
 * the clinic has written -- or, for one that only waited on the patient
 * (inbox_reply_drafts.handover_lifts_on_reply: an unanswered "¿te la quito?",
 * a promise a colleague was told to keep), until the patient writes again.
 *
 * An unanswered cancel question went to a person; the patient then answered
 * "ponme el jueves a las 17:15" and waited three and a half hours, and 17:15
 * was gone by then (1 Dec 2026).
 */
export function handoverStillOpen(messages: ConversationMessage[], handover: { handedOverAt: string | null; liftsOnReply: boolean }): boolean {
  if (!handover.handedOverAt) return false
  if (personRepliedSince(messages, handover.handedOverAt)) return false
  const from = new Date(handover.handedOverAt).getTime()
  // Written again more than a day after it: a new matter, not the one handed
  // over, whose task is still there for the team.
  if (messages.some((m) => m.direction === 'inbound' && new Date(m.createdAt).getTime() > from + HANDOVER_STALE_HOURS * 3600_000)) return false
  if (!handover.liftsOnReply) return true
  return !messages.some((m) => m.direction === 'inbound' && new Date(m.createdAt).getTime() > from)
}

/**
 * How long a handover nobody picked up keeps the receptionist out of a
 * conversation. A handover of 4 Dec 2026 (a visit booked on a day its
 * practitioner does not work) was never answered by anyone; a week later the
 * same new patient cancelled that first visit at 07:24 and tapped «Cambiar
 * cita» at 10:31, and both replies -- the second with two good times -- were
 * left as drafts behind the old handover, which nobody sent all day
 * (11 Dec 2026). WhatsApp's own window is a day: past it, what they write is
 * a new conversation.
 */
export const HANDOVER_STALE_HOURS = 24

/** A post, a reel or a story shared or mentioned on Instagram, or its link alone: not a question. */
const SHARED_POST = /^\s*(?:\((?:ig_reel|ig_post|ig_story|reel|share|story_mention|story_reply|template|fallback|sticker)\)|(?:https?:\/\/)?(?:www\.)?(?:instagram\.com|vm\.tiktok\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch)\/\S+)\s*$/i

/** Whether a message is only something shared (SHARED_POST). */
export function isSharedPost(text: string): boolean {
  return SHARED_POST.test(text)
}

/** The reminder's button, already recorded by the reminder itself. */
const CONFIRMS = /^(?:confirmar|confirmo|confirmad[oa]|confirm(?:ed)?)$/
/** How a goodbye or a season's greeting begins. */
const FAREWELL = /^(?:(?:muchas )?gracias |muy bien |vale |ok |perfecto |genial |igualmente |buenas (?:noches|tardes) )*(?:hasta (?:luego|pronto|manana|entonces|otra|la (?:semana que viene|proxima)|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))|nos vemos|que (?:tengas|tengais|pases|paseis|vaya)|buen (?:fin de semana|finde|dia|ano)|feliz|felices|bones festes|bon nadal|igualmente|un (?:abrazo|saludo|beso)|cuidate|cuidaos|see you|have a (?:good|nice|great)|happy|merry)(?!\p{L})/u
/** Something wanted, whatever it is dressed in. */
const WANTS = /(?<!\p{L})(?:quiero|quisiera|quería|queria|necesito|puedo|puedes|podeis|podria|podrias|podriais|me (?:das|dais|dices|podeis)|cita|cancelar|cancela|anular|cambiar|mover|hora|precio|cuanto|cuando|donde|como|pero|vendra|vendre|voy|ire|llego|llegare|llegamos|retraso|en cuenta|duele|dolor|can|could|need|want|how|when|where)(?!\p{L})/u

/**
 * Whether nothing they wrote waits for an answer: a thanks, a goodbye, the
 * season's greetings, a reaction, a shared reel, a tap on "Confirmar". Every
 * message has to be one: "Felices fiestas, ¿a qué hora era?" is a question.
 *
 * For what tells a PERSON something is waiting -- tasks, pushes. "Confirmar"
 * tapped a minute after the owner had booked the visit became a task saying
 * nobody had answered her in an hour (25 Dec 2026), and so did a mention in a
 * story and a "hasta el jueves" (17 Dec).
 */
export function needsNoAnswer(texts: string[]): boolean {
  return texts.length > 0 && texts.every((text) => {
    if (isReactionBody(text) || isSharedPost(text)) return true
    if (text.includes('?')) return false
    const said = normalized(text)
    if (CONFIRMS.test(said)) return true
    if (campaignNeedsNoAnswer([text]) && !/(?<!\p{L})no(?!\p{L})/u.test(said)) return true
    return FAREWELL.test(said) && !WANTS.test(said) && said.split(' ').length <= 25
  })
}

/** A message with what it said, for the checks that read the words. */
export interface WordedMessage extends ConversationMessage {
  body: string
}

/**
 * Whether their latest message answers what a person from the clinic asked or
 * proposed: the last thing the clinic wrote before it was that person's, it
 * asks something or names a time, and it is less than a day old.
 *
 * Such an answer is that person's whenever it is picked up again. A patient
 * sent at 10:53 the mobile number the owner had asked her for, and the
 * receptionist answered it at 13:00, two minutes before the owner did
 * (7 Dec 2026); another accepted the 20:00 the owner had offered and the
 * receptionist wrote to her twice about it (9 Dec 2026). The hold had run its
 * two hours, and the clinic, with no opening hours set, never read as open.
 */
export function answersWhatAPersonAsked(messages: WordedMessage[]): boolean {
  const inbound = messages.filter((m) => m.direction === 'inbound')
  if (!inbound.length) return false
  const latest = Math.max(...inbound.map((m) => new Date(m.createdAt).getTime()))
  // Their own messages in a row: the first of them is what answers.
  const sorted = [...messages].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime())
  let i = sorted.length - 1
  while (i >= 0 && (sorted[i]!.direction === 'inbound' || new Date(sorted[i]!.createdAt).getTime() > latest)) i--
  const before = i >= 0 ? sorted[i]! : null
  if (!before || !byAPerson(before)) return false
  if (latest - new Date(before.createdAt).getTime() >= ANSWERING_A_PERSON_HOURS * 3600_000) return false
  return before.body.includes('?') || /(?<!\d)(?:[01]?\d|2[0-3])[:.h][0-5]\d(?!\d)|(?<!\p{L})(?:a las|at)\s+\d{1,2}(?!\d)|\d{1,2}\s*(?:pm|am|h)(?!\p{L})/iu.test(before.body)
}

/** A plain yes, on top of COURTESY: "Sii", "Sí claro", "That works!", "Of course". */
const YES = new Set(['si', 'sip', 'claro', 'vale', 'yes', 'yep', 'yeah', 'sure', 'that', 'works', 'sounds', 'good', 'of', 'course', 'ok', 'okay', 'perfect', 'fine', 'hecho', 'listo', 'ya', 'esta', 'lo', 'hago'])

/**
 * Whether all they wrote since a person from the clinic last wrote is a plain
 * yes or a thanks, to a message of that person's that named no time: "Sii"
 * to "¿Podrías completar el formulario?" needs nobody to answer it, and made
 * a "nadie le ha contestado" task all the same (14 Dec 2026). A yes to a
 * time ("¿Te va bien el jueves a las 17:00?") is not this: somebody has to
 * book it.
 */
export function onlyAcknowledgesAPerson(messages: WordedMessage[]): boolean {
  const sorted = [...messages].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime())
  const since: string[] = []
  let i = sorted.length - 1
  for (; i >= 0 && sorted[i]!.direction === 'inbound'; i--) since.unshift(sorted[i]!.body)
  const before = i >= 0 ? sorted[i]! : null
  if (!since.length || !before || !byAPerson(before)) return false
  if (/(?<!\d)(?:[01]?\d|2[0-3])[:.h][0-5]\d(?!\d)|(?<!\p{L})(?:a las|at)\s+\d{1,2}(?!\d)|\d{1,2}\s*(?:pm|am|h)(?!\p{L})/iu.test(before.body)) return false
  const squeeze = (word: string) => word.replace(/(\p{L})\1+/gu, '$1')
  return since.every((text) => {
    if (isReactionBody(text)) return true
    const words = normalized(text).split(' ').filter(Boolean)
    return words.length > 0 && words.every((word) => COURTESY.has(word) || YES.has(squeeze(word)) || COURTESY.has(squeeze(word)) || /^\p{Extended_Pictographic}+$/u.test(word))
  })
}

const PROPOSED_TIME = /(?<!\d)(?:[01]?\d|2[0-3])[:.h][0-5]\d(?!\d)|(?<!\p{L})(?:a las|at)\s+\d{1,2}(?!\d)|\d{1,2}\s*(?:pm|am|h)(?!\p{L})/iu

/**
 * Whether they are answering times a person from the clinic proposed: the
 * clinic's last message before theirs is that person's, it names a time, and
 * it is less than a day old. Theirs to book, not a draft's: "esta tarde a las
 * 18h?" answered "Vale, gracias" got a draft saying the 11:00 visit "queda
 * cancelada" and that a colleague would book 18:00, which the owner already
 * had (14 Dec 2026).
 */
export function answersTimesAPersonProposed(messages: WordedMessage[]): boolean {
  if (!answersWhatAPersonAsked(messages)) return false
  const sorted = [...messages].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime())
  let i = sorted.length - 1
  while (i >= 0 && sorted[i]!.direction === 'inbound') i--
  return i >= 0 && PROPOSED_TIME.test(sorted[i]!.body)
}

// What only somebody's partner, family or friend writes: a kiss, "cariño".
const AFFECTION = /😘|😍|🥰|❤️|♥️|💕|💋|(?<!\p{L})(?:cari[nñ]o|amor|mi\s+vida|guap[oa]|besit?os?|te\s+quiero|bonic[oa])(?!\p{L})/iu

/**
 * Whether this is a personal chat of somebody in the team rather than a
 * patient's: a person from the clinic wrote in it with a kiss or "cariño".
 * A draft ("No puedo abrir enlaces desde aquí…") and a task were left in the
 * owner's chat with his partner on 13 and 14 Dec 2026.
 */
export function teamPersonalChat(messages: WordedMessage[]): boolean {
  return messages.some((m) => byAPerson(m) && AFFECTION.test(m.body))
}

// Somebody selling to the clinic: an agency, a supplier, a "colaboración".
const PITCH = /(?<!\p{L})(?:ayud(?:amos|o)\s+a\s+(?:cl[ií]nicas|negocios|empresas|quiropr[aá]cticos|profesionales|emprendedores)|(?:tu|vuestro|su)\s+(?:negocio|marca|cuenta\s+de\s+instagram)|conseguir\s+(?:m[aá]s\s+)?(?:clientes|seguidores)|m[aá]s\s+(?:clientes|seguidores)|redes\s+sociales|creador[a]?\s+de\s+contenido|p[aá]ginas?\s+web|embudos?|automatizaci[oó]n(?:es)?|inteligencia\s+artificial|cat[aá]logo|presupuesto\s+sin\s+compromiso|videollamada\s+(?:gratuita|sin\s+compromiso)|grow\s+your|your\s+(?:business|brand)|colaboraci[oó]n|colaborar\s+con\s+(?:vosotros|ustedes|tu\s+cl[ií]nica|vuestra\s+cl[ií]nica)|propuesta\s+(?:comercial|de\s+colaboraci[oó]n)|nuestros\s+servicios|agencia|marketing|posicionamiento|seo|captaci[oó]n\s+de\s+pacientes|m[aá]s\s+pacientes|proveedor|distribuidor|te\s+escribo\s+de\s+parte\s+de|somos\s+una\s+empresa|partnership|collab(?:oration)?|influencer|patrocinio|sponsor)(?!\p{L})/iu
// Anything about their own health or a visit: then it is a patient after all.
const CARE = /(?<!\p{L})(?:dolor|duele|espalda|cuello|lumbar|cervical|ci[aá]tica|cita|consulta|primera\s+visita|ajuste|precio\s+de\s+la\s+(?:visita|consulta)|me\s+pasa|molestia|hernia|pain|appointment)(?!\p{L})/iu

/**
 * Whether what they wrote is somebody selling to the clinic, with nothing
 * about their own health or a visit. Two vendors writing to the owner on
 * Instagram each got a draft and a task (12 and 13 Dec 2026).
 */
export function vendorPitch(texts: string[]): boolean {
  const all = texts.join('\n')
  return PITCH.test(all) && !CARE.test(all)
}

/**
 * Whether everything they said is only that the last thing was a mistake --
 * "Ostras perdón, me he equivocado", "me he equivocado de nombre", "sorry,
 * wrong chat" -- which wants no answer from anyone.
 *
 * A video sent by mistake was handed to the chiropractor, and the "me he
 * equivocado" that followed left that handover open; another patient's "Pues
 * me he equivocado de nombre", written after a colleague's message, became a
 * task saying nobody had answered her (11 Dec 2026).
 */
export function onlySaysItWasAMistake(texts: string[]): boolean {
  if (!texts.length) return false
  let mistake = false
  for (const text of texts) {
    if (text.includes('?')) return false
    const words = normalized(text).split(' ').filter(Boolean)
    if (!words.length) return false
    // "Me he equivocado, no puedo el martes" still says something.
    if (ABOUT_A_VISIT.test(normalized(text))) return false
    if (MISTAKE.test(normalized(text)) && words.length <= 14) {
      mistake = true
      continue
    }
    // A thanks, a "perdón" or a laugh beside it.
    if (isReactionBody(text) || words.every((word) => COURTESY.has(word) || SORRY.has(word) || /^\p{Extended_Pictographic}+$/u.test(word) || /^(?:ja|je|ha)+$/.test(word))) continue
    return false
  }
  return mistake
}

const MISTAKE = /(?<!\p{L})(?:me he equivocado|me equivoque|me equivocado|me he confundido|me confundi|error mio|ha sido un error|fue un error|ha sido sin querer|sin querer|por error|equivocacion|no era para (?:vosotros|ti|usted|aqui)|wrong (?:chat|person|number|contact)|by mistake|my mistake|my bad|sent (?:it|that|this) by mistake)(?!\p{L})/u

/**
 * The team member a message is written to by name, when it is personal --
 * "Hey <name>... I made this for you", "Hola <name>, gracias por todo" --
 * rather than about a visit. Null otherwise.
 *
 * A patient wrote to the owner by her first name to give her something she
 * had made for her, and the receptionist answered first, before the team had
 * seen it (11 Dec 2026). One addressed by name that asks about a visit ("Dr.
 * <name>, ¿podemos pasar la sesión a la semana que viene?") is still the
 * receptionist's.
 */
export function addressedToTeamMember(texts: string[], teamNames: string[]): string | null {
  const first = texts.find((text) => text.trim().length > 0)
  if (!first) return null
  const all = normalized(texts.join(' '))
  if (ABOUT_A_VISIT.test(all)) return null
  const opening = normalized(first).split(' ').filter(Boolean)
  let at = 0
  while (at < opening.length && at < 3 && GREETING.has(opening[at]!)) at++
  const named = opening[at]
  if (!named || named.length < 3) return null
  for (const full of teamNames) {
    const firstName = normalized(full).split(' ').filter((word) => !TITLES.has(word))[0]
    if (firstName && firstName.length >= 3 && firstName === named) return full
  }
  return null
}

const GREETING = new Set(['hey', 'hi', 'hello', 'hola', 'holi', 'buenas', 'buenos', 'dias', 'tardes', 'noches', 'querida', 'querido', 'dear', 'dr', 'dra', 'doctor', 'doctora', 'good', 'morning', 'afternoon', 'evening'])
const TITLES = new Set(['dr', 'dra', 'doctor', 'doctora'])
const ABOUT_A_VISIT = /(?<!\p{L})(?:cita|citas|sesion|sesiones|visita|visitas|consulta|ajuste|hora|horas|hueco|reservar|reserva|cancelar|cancelo|anular|cambiar|mover|aplazar|semana|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|appointment|appointments|session|visit|book|booking|cancel|reschedule|move|tomorrow|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|precio|cuesta|price|bono)(?!\p{L})/u

/**
 * Whether a reply puts a time that has already gone by on "hoy" / "today":
 * "¿te viene bien hoy jueves a las 18:00?" sent at 18:30, the time copied
 * from its own message three hours earlier (22 Oct 2026). The free times it
 * is given never include one, so a past time today came from the
 * conversation -- and is no longer true.
 *
 * Only the times after "hoy" and before the next day it names ("o el lunes
 * 26 a las 15:00" is not today), so "hoy no tengo, pero el martes a las
 * 10:00" sent at noon is fine. A sentence about a visit that really was
 * earlier today ("tu cita de hoy era a las 15:00") is caught too; that only
 * makes it a draft for a person, which is the safe way to be wrong.
 */
export function offersPastTimeToday(
  text: string,
  now: Date,
  timeZone: string | null | undefined,
  // Their own visits today, as "HH:MM" in the clinic's time: "tu cita de hoy a
  // las 17:30 sigue en pie" to somebody writing at 17:37 that the metro is late
  // is the truth, not an offer. Held for it, five replies to people on their
  // way went unanswered at one clinic in a week, each with a note to the desk
  // that it had offered a time already gone (23-27 Nov 2026).
  ownVisitTimes: string[] = [],
): boolean {
  const own = new Set(ownVisitTimes.map((time) => {
    const [h, m] = time.split(':').map(Number)
    return (h ?? 0) * 60 + (m ?? 0)
  }))
  const { hour, minute } = wallClock(now, timeZone || DEFAULT_CLINIC_TIMEZONE)
  const nowMinutes = hour * 60 + minute
  const weekday = 'lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday'
  // Where talk of today stops: another day, or the end of the sentence.
  const otherDay = new RegExp(`(?<!\\p{L})(?:mañana|pasado|tomorrow|${weekday}|el\\s+\\d{1,2}(?!\\d|[:.]\\d)|the\\s+\\d{1,2}(?!\\d|[:.]\\d))(?!\\p{L})|[?!\\n]|\\.(?!\\d)`, 'iu')
  for (const match of text.matchAll(/(?<!\p{L})(?:hoy|today)(?!\p{L})/giu)) {
    // "hoy jueves 22" names today itself, not another day.
    const rest = text.slice(match.index! + match[0].length).replace(new RegExp(`^\\s*,?\\s*(?:${weekday})(?!\\p{L})(?:\\s+\\d{1,2}(?!\\d|[:.]\\d)(?:\\s+de\\s+\\p{L}+)?)?`, 'iu'), '')
    const end = rest.search(otherDay)
    const span = end === -1 ? rest : rest.slice(0, end)
    for (const time of span.matchAll(/(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)/g)) {
      const minutes = Number(time[1]) * 60 + Number(time[2])
      if (minutes < nowMinutes && !own.has(minutes)) return true
    }
  }
  return false
}

/**
 * Whether an audit_logs row for a visit changes what a reply knew: one
 * booked or removed, or its time, status or practitioner. Not a reminder
 * being marked as sent, which the crons do to every visit and which would
 * otherwise hold back a reply to anyone with a visit tomorrow.
 */
export function changesTheDiary(entry: { action: string; changes: Record<string, unknown> | null }): boolean {
  if (entry.action !== 'updated') return true
  return ['starts_at', 'ends_at', 'status', 'practitioner_id', 'deleted_at'].some((column) => entry.changes != null && column in entry.changes)
}

/**
 * How long the newest message has to sit before it is answered. People write
 * in bursts -- "Sí, claro.", then their name, then their email, then their
 * phone, seconds apart -- and a reply to the first would ask for what the
 * next three are about to say. The tick runs every minute, so a conversation
 * still being typed is simply picked up on the next one.
 */
export const TYPING_PAUSE_SECONDS = 40

/** Whether they may still be typing: their newest message is under TYPING_PAUSE_SECONDS old. */
export function stillTyping(newestInboundAt: string, now: Date, pauseSeconds = TYPING_PAUSE_SECONDS): boolean {
  return now.getTime() - new Date(newestInboundAt).getTime() < pauseSeconds * 1000
}

/**
 * What the model writes, alone, when the message needs no answer -- a thanks,
 * an "ok", a confirmation the reminder already recorded. Nothing is sent or
 * drafted for it.
 */
export const NO_REPLY = 'NO_REPLY'

/**
 * Whether a reply is the model saying nothing needs to be said. Any case:
 * "No_REPLY" was saved as a draft and sat in the Inbox (26 Oct 2026).
 */
export function isNoReply(text: string): boolean {
  return /^\W*NO_REPLY\W*$/i.test(text.trim())
}

/** Lower case, no accents, no punctuation; emoji kept ("👍" is a message). */
function normalized(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, ' ')
    .trim()
}

/**
 * Whether everything they have said since the clinic last wrote is one of the
 * clinic's no-reply phrases ("Confirmar", "Gracias", "👍") -- the whole
 * message, so "Gracias, ¿y el jueves?" is still a question.
 *
 * Never when the clinic's last message was a person or the receptionist
 * asking them something. "Vale" is on the list as a sign-off, but after
 * "¿Te confirmo el martes 3 a las 10:00?" it is the yes the booking waits
 * for: a lead from an ad picked a time, was asked to confirm, said "Vale"
 * and was left without the visit (20 Oct 2026). The model still sees the
 * whole conversation and can answer NO_REPLY itself when it really is a
 * sign-off. Only a typed question counts: an automatic message is left out,
 * because a reminder's "Confirmar" button is exactly what the list is for.
 */
export function isNoReplyMessage(
  messagesSinceLastReply: string[],
  phrases: string[],
  ourLastMessage?: { body: string; automated: boolean } | null,
): boolean {
  if (messagesSinceLastReply.length === 0) return false
  if (ourLastMessage && !ourLastMessage.automated && ourLastMessage.body.includes('?')) return false
  const known = new Set(phrases.map(normalized).filter(Boolean))
  // A reaction (a 👍 on the last reply) is never a question, whatever the
  // clinic's list says.
  const listed = (text: string) => isReactionBody(text) || known.has(normalized(text))
  if (messagesSinceLastReply.every(listed)) return true
  // A thanks, however it is put, closes the exchange whatever the clinic's
  // list says: "Vale muchas gracias 🙏" after "tu cita queda movida al
  // miércoles 11" was answered with the same confirmation again (31 Oct
  // 2026), because only "Gracias" on its own was on the list.
  return messagesSinceLastReply.every((text) => listed(text) || onlyCourtesy(text)) && messagesSinceLastReply.some(saysThanks)
}

/** How many messages of a person's in a row of turns make the conversation theirs. */
const PERSONS_MESSAGES = 3

/**
 * Whether a conversation is one somebody of the team is having themselves:
 * they have written at least three times in it lately, the receptionist
 * never, and what has just come in is not about a visit, a price or pain.
 *
 * A patient whose house the owner was "cleaning", a service of his own, asked
 * him whether her quartz was big enough; the draft told her that was not
 * something the clinic does (25 Dec 2026). Four earlier drafts in five days
 * went into that conversation and others like it.
 */
export function personsConversation(messages: WordedMessage[]): boolean {
  const sorted = [...messages].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime())
  if (sorted.some((m) => m.direction === 'outbound' && m.sentByAi)) return false
  if (sorted.filter(byAPerson).length < PERSONS_MESSAGES) return false
  const since: string[] = []
  for (let i = sorted.length - 1; i >= 0 && (sorted[i]!.direction === 'inbound' || sorted[i]!.automated); i--) if (sorted[i]!.direction === 'inbound') since.push(sorted[i]!.body)
  const said = since.join(' \n ')
  return since.length > 0 && !ABOUT_A_VISIT.test(normalized(said)) && !CARE.test(said)
}

/** Words a sign-off is made of. Never "sí": after an offer it is a yes. */
const COURTESY = new Set([
  'vale', 'ok', 'okay', 'okey', 'oki', 'okis', 'gracias', 'graciass', 'muchas', 'muchisimas', 'mil', 'perfecto', 'perfecta', 'genial', 'estupendo', 'estupenda',
  'de', 'acuerdo', 'entendido', 'entendida', 'bien', 'muy', 'guay', 'super', 'igualmente', 'a', 'ti', 'vosotros', 'vosotras', 'hasta', 'luego', 'pronto',
  'saludos', 'un', 'saludo', 'buenas', 'buenos', 'noches', 'tardes', 'dias', 'buen', 'dia', 'besos', 'beso', 'abrazo', 'nos', 'vemos', 'todo', 'correcto',
  'thanks', 'thank', 'you', 'great', 'cheers', 'merci',
])

function onlyCourtesy(text: string): boolean {
  const words = normalized(text).split(' ').filter(Boolean)
  return words.length > 0 && words.every((word) => COURTESY.has(word) || /^\p{Extended_Pictographic}+$/u.test(word))
}

/** An apology, on top of COURTESY: "disculpa las molestias", "perdón". */
const SORRY = new Set(['y', 'e', 'and', 'perdon', 'perdona', 'perdonad', 'perdone', 'disculpa', 'disculpad', 'disculpe', 'disculpas', 'las', 'molestias', 'lo', 'siento', 'sorry'])

/**
 * Whether a message is only a thanks, an "ok" or an apology -- nothing that
 * says which time, or asks anything. "Vale gracias perdón" sent right after
 * tapping an offered time is still that tap (matchAcceptedSlot).
 */
export function isOnlyThanksOrSorry(text: string): boolean {
  if (isReactionBody(text)) return true
  const words = normalized(text).split(' ').filter(Boolean)
  return words.length > 0 && words.every((word) => COURTESY.has(word) || SORRY.has(word) || /^\p{Extended_Pictographic}+$/u.test(word))
}

/**
 * Words a "no thank you" or a season's greeting is made of, on top of
 * COURTESY. Never "sí": that is the answer a campaign is waiting for.
 */
const DECLINE_OR_GREETING = new Set([
  'y', 'e', 'and', 'todos', 'todas', 'no', 'nop', 'nope', 'me', 'interesa', 'ahora', 'momento', 'por', 'el', 'la', 'esta', 'vez', 'otra', 'tampoco', 'tambien',
  'feliz', 'felices', 'fiestas', 'navidad', 'navidades', 'prospero', 'ano', 'nuevo', 'happy', 'merry', 'christmas', 'holidays', 'new', 'year', 'thx',
])

/**
 * Whether what they answered a campaign with wants no answer at all: its "No
 * gracias" button, "no me interesa", a thanks, "¡Felices fiestas!" or a
 * reaction -- the whole message, so "No gracias, pero ¿y el bono?" is still a
 * question.
 *
 * A reply to a campaign goes to a person (answeringCampaign). On the first day
 * of the Christmas campaign (1 Dec 2026) 42 of its 859 patients tapped "No
 * gracias", and each would have been told "Se lo paso a mi compañera y te
 * contesta en cuanto pueda" while a colleague got a task for it. "No gracias"
 * is on no no-reply list, because after a question of ours a "no" is an answer
 * that needs one.
 */
export function campaignNeedsNoAnswer(messagesSinceCampaign: string[]): boolean {
  if (messagesSinceCampaign.length === 0) return false
  return messagesSinceCampaign.every((text) => {
    if (isReactionBody(text)) return true
    const words = normalized(text).split(' ').filter(Boolean)
    return words.length > 0 && words.every((word) => COURTESY.has(word) || DECLINE_OR_GREETING.has(word) || /^\p{Extended_Pictographic}+$/u.test(word))
  })
}

/** Asking for a visit, in words that do not depend on what a campaign offered. */
const ASKS_FOR_A_VISIT = /(?<!\p{L})(?:cita|citas|reservar|reservarme|reservo|reserva|agendar|pedir hora|hueco|huecos|turno|appointment|appointments|book|booking|rendez vous)(?!\p{L})/u

/**
 * Words that tie a reply to what the campaign offered -- the gift, the
 * check-up, the price, a visit for somebody else -- and so are a person's,
 * since the receptionist does not know what the campaign offers. "Tarjeta
 * Digital" and "es para mi hijo, ¿qué tardes tenéis?" were the Christmas
 * campaign's first replies (1 Dec 2026).
 */
const ABOUT_THE_CAMPAIGN = /(?<!\p{L})(?:regalo|regalos|regalar|regala|regalarle|chequeo|chequeos|tarjeta|tarjetas|oferta|ofertas|promo|promocion|promociones|descuento|descuentos|campana|precio|precios|cuesta|cuestan|cuanto|cuanta|euros|bono|bonos|gift|gifts|voucher|vouchers|offer|offers|discount|price|prices|cost|costs|how much|para mi (?:hijo|hija|hijos|hijas|madre|padre|pareja|mujer|marido|novio|novia|amigo|amiga|hermano|hermana|abuelo|abuela|suegro|suegra)|for my)(?!\p{L})/u

/**
 * Whether what they answered a campaign with is an ordinary request for a
 * visit of their own ("Can I book an appointment for Monday?"), which the
 * receptionist answers as it would any other, rather than a reply about the
 * campaign, which goes to a person.
 *
 * On 6 Dec 2026 a patient answered the Christmas campaign asking to book for
 * the next day, and was handed over with "Se lo paso a mi compañera" while a
 * colleague was told the receptionist "does not know what the campaign
 * offers" -- although they had asked for nothing the campaign offered.
 *
 * Anything that touches the offer, a price, or somebody else keeps going to a
 * person: when in doubt, it is still the campaign's.
 */
export function campaignReplyIsPlainBooking(messagesSinceCampaign: string[]): boolean {
  const raw = messagesSinceCampaign.join(' ')
  if (/[€$]/.test(raw)) return false
  const text = normalized(raw)
  return ASKS_FOR_A_VISIT.test(text) && !ABOUT_THE_CAMPAIGN.test(text)
}

function saysThanks(text: string): boolean {
  return /(?<!\p{L})(?:gracias|graciass|thanks|thank you|merci)(?!\p{L})/u.test(normalized(text))
}

/** Tools whose success changes the diary or the record: their reply must reach the person. */
const ACTING_TOOLS = ['book_appointment', 'cancel_appointment', 'give_visit_to', 'add_to_waitlist', 'stop_follow_ups']

/** Whether a reply did something the person has to be told about (ACTING_TOOLS). */
export function replyActed(toolUses: { name: string; ok: boolean }[]): boolean {
  return toolUses.some((use) => use.ok && ACTING_TOOLS.includes(use.name))
}

/** Outcomes of a receptionist run that left a draft for a person to send (server/utils/receptionistHeld.ts). */
export const UNSENT_DRAFT_OUTCOMES = ['drafted', 'held_limit'] as const
/** How long such a draft may sit unsent before a person is told. */
export const UNSENT_DRAFT_MINUTES = 60
/** Older than this, WhatsApp's 24-hour window is closing: the handover is history. */
export const UNSENT_DRAFT_MAX_AGE_HOURS = 20

/** Whether a draft written at `createdAt` has waited the hour, and is not yet too old, to hand over at `now`. */
export function unsentDraftDue(createdAt: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(createdAt)
  return age >= UNSENT_DRAFT_MINUTES * 60_000 && age < UNSENT_DRAFT_MAX_AGE_HOURS * 3600_000
}

const foldName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Whether the patient record writing is somebody of the clinic's own team:
 * the same login, or the same first name and surname as a team member.
 *
 * The owner of one clinic wrote "220€ bono" from her own patient record and
 * the receptionist answered her with the clinic's price list, as a patient
 * (3 Dec 2026). The rule in the prompt ("a message from someone at the
 * clinic is not for you") cannot know who she is; this can.
 */
export function writesFromTheTeam(patient: { firstName: string | null; lastName: string | null; userId: string | null }, team: { fullName: string; userId: string | null }[]): boolean {
  if (patient.userId && team.some((m) => m.userId === patient.userId)) return true
  const name = foldName(`${patient.firstName ?? ''} ${patient.lastName ?? ''}`)
  if (!name.includes(' ')) return false
  return team.some((m) => {
    const theirs = foldName(m.fullName)
    return theirs === name || theirs.startsWith(`${name} `)
  })
}

/** Meta's seconds-since-epoch as an ISO time; null when absent or unreadable. */
export function whatsappSentAt(timestamp: string | number | null | undefined): string | null {
  const seconds = Number(timestamp)
  return timestamp != null && Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null
}

/**
 * How long after it was sent a message may reach us and still be answered as
 * new. Normal delivery takes seconds; a phone that was offline delivers late.
 */
export const LATE_DELIVERY_MINUTES = 15

/**
 * A message that reached us long after it was sent: the burst WhatsApp
 * delivers when a number has just been connected, some of it days old, all
 * stored as arriving now. Answering those on its own is answering
 * conversations nobody is having any more (16 Dec 2026: sixteen at once), so
 * the receptionist leaves them to a person. Unknown when it was sent (rows
 * from before whatsapp_messages.sent_at, the app's chat): not late.
 */
export function deliveredLate(m: { createdAt: string; sentAt: string | null | undefined }, minutes = LATE_DELIVERY_MINUTES): boolean {
  if (!m.sentAt) return false
  const lag = new Date(m.createdAt).getTime() - new Date(m.sentAt).getTime()
  return Number.isFinite(lag) && lag > minutes * 60_000
}
