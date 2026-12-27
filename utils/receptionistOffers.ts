import { slotTitle, type OfferedSlot, type SlotLanguage } from './receptionistConversion'
import { isOnlyThanksOrSorry } from './receptionistAutoReply'
import { chosenOfferedTime, NOT_A_CHOICE } from './receptionistFollowThrough'
import { clockTimes } from './receptionistHistory'
import type { MoneyCurrency } from './money'

// The times the receptionist offered, kept as data -- and what is done with
// them in code rather than by asking the model again.
//
// Until 23 Nov 2026 an offer lived only as the text of a WhatsApp message.
// The code knew the exact times when it sent them; then it threw them away,
// read its own message back with regular expressions when the person tapped
// one, wrote the model a note asking it to book, and the model chose the
// date, the time, the type and the chiropractor a second time before writing
// the confirmation in yet another round. Every step was a place to lose
// something, and in two days on Haiku each of them did:
//   - the turn after offer_times came back with no words, twice, and a move
//     already solved went to a person;
//   - a time offered "with another chiropractor" was booked with their own;
//   - a time a colleague had offered was handed over instead of booked.
// Each had been patched with another line in the prompt.
//
// So the offer is a row (receptionist_offers), a time accepted from it is
// booked by the code that offered it, and the words for an offer or a
// confirmation can always be written from the data when the model's are
// missing or wrong.
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests pin it, and
// the app auto-imports this directory too, where `~` is mobile/.

/** One time of an offer, with who it is free with when the offer was verified against the diary. */
export interface StoredOfferSlot extends OfferedSlot {
  practitionerId?: string | null
  practitionerName?: string | null
  /** Where, for an account with several clinics: booked there, and said. */
  clinicId?: string | null
  clinicName?: string | null
}

/** An offer as receptionist_offers keeps it. */
export interface StoredOffer {
  id: string
  createdAt: string
  slots: StoredOfferSlot[]
  /** The type a new visit would be; null for a move, which keeps the visit's own. */
  typeName: string | null
  /** The visit being moved, as "YYYY-MM-DD HH:MM" on the clinic's clock; null for a new visit. */
  moveVisitOn: string | null
  /** Whether the times are pinned to the chiropractor each was offered with. */
  pinned: boolean
  /** With whoever of the team is free (find_free_times' any_chiropractor). */
  anyChiropractor: boolean
  /**
   * Whether the code may book a time accepted from it on its own: an offer
   * to the person writing, of a type or a move it could resolve, with every
   * time checked free. Anything else is still the model's to book.
   */
  auto: boolean
  /**
   * The deposit booking one of these times asks for (utils/depositRelease.ts):
   * said under the offer when the reply did not say it, so that choosing a
   * time is agreeing to it. Not kept with the offer; absent for none.
   */
  deposit?: { amountCents: number; hoursToPay: number | null; currency?: MoneyCurrency } | null
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

const LANGUAGES: SlotLanguage[] = ['es', 'en', 'fr']

/**
 * What book_appointment is called with for a time accepted from an offer
 * (acceptOfferedTime): the offer's own type or visit, and its chiropractor
 * where it has to be that one -- one they asked for, or a first visit moved
 * to someone other than its own (movesWithAnyone). `movingFrom` is the
 * chiropractor of the visit being moved, when known.
 */
export function acceptedBookingInput(
  offer: Pick<StoredOffer, 'moveVisitOn' | 'typeName' | 'pinned' | 'anyChiropractor'>,
  slot: StoredOfferSlot,
  movingFrom: string | null,
): Record<string, unknown> {
  const movedToSomeoneElse = Boolean(offer.moveVisitOn && movingFrom && slot.practitionerId && slot.practitionerName && slot.practitionerId !== movingFrom)
  const pinnedNew = Boolean(!offer.moveVisitOn && offer.pinned && slot.practitionerName)
  return {
    date: slot.date,
    time: slot.time,
    ...(offer.moveVisitOn ? { move_visit_on: offer.moveVisitOn } : { appointment_type: offer.typeName }),
    ...(pinnedNew || movedToSomeoneElse ? { chiropractor: slot.practitionerName } : {}),
    ...(!offer.moveVisitOn && offer.anyChiropractor ? { any_chiropractor: true } : {}),
    ...(!offer.moveVisitOn && slot.clinicName ? { clinic: slot.clinicName } : {}),
  }
}

/** A time's clock as a reply writes it and clockTimes reads it: "9:45", not "09:45". */
export function slotClock(slot: OfferedSlot): string {
  return `${Number(slot.time.slice(0, 2))}:${slot.time.slice(3)}`
}

/**
 * The one time of `slots` their messages since the offer accept, or null.
 *
 * A tapped button arrives as its own title ("miércoles 2 · 16:30"), which is
 * that time and nothing else. Words are read as chosenOfferedTime reads
 * them, against the times as data rather than against the sentence the model
 * happened to write: "el miércoles 2 me viene genial" is one of two times
 * only when it can be no other.
 *
 * Every message since the offer has to say the same thing: a tap followed by
 * "ah no, mejor el jueves", or a time with a question beside it, is for the
 * model to read. A thanks or an apology beside it says nothing either way
 * (isOnlyThanksOrSorry): a tap followed by "Gracias y disculpa las
 * molestias" was read as no choice at all, so nothing booked it and the
 * fifteen-minute check that looks for an accepted time never found one
 * either (1 and 8 Dec 2026).
 */
export function matchAcceptedSlot<S extends StoredOfferSlot>(slots: S[], inbound: string[], teamNames: string[] = []): S | null {
  const written = inbound.map((m) => m.trim()).filter(Boolean)
  const messages = written.filter((m) => !isOnlyThanksOrSorry(m) && !isUnshownMessage(m))
  if (!slots.length || !messages.length || messages.length > 4 || written.length > 6) return null
  // Taps and words apart. A time they wrote in words is what they chose,
  // over a tap beside it: a patient tapped "lunes 14 · 17:30", wrote "El
  // lunes perfecto 👌", then tapped "Otro día" -- four messages, read as no
  // choice; asked "¿Te lo confirmo…?", she tapped the Wednesday too, and the
  // Wednesday was booked (2 Dec 2026).
  let tapped: S | null = null
  let tapsAgree = true
  let otherDay = false
  let said: S | null = null
  let words = 0
  for (const message of messages) {
    const tap = tappedSlot(slots, message)
    if (tap) {
      if (tapped && (tapped.date !== tap.date || tapped.time !== tap.time)) tapsAgree = false
      tapped = tapped ?? tap
      continue
    }
    if (isOtherDayTap(message)) {
      otherDay = true
      continue
    }
    words++
    const slot = saidSlot(slots, message)
    if (!slot) return null
    if (said && (said.date !== slot.date || said.time !== slot.time)) return null
    said = slot
  }
  // Every message in words has to say the same time; taps only count alone.
  const found = said ?? (words === 0 && tapsAgree && !otherDay ? tapped : null)
  // "El jueves con Natacha" to an offer of Thursday with Jordana was booked
  // with Jordana, in code, without a word (25 Nov 2026): a chiropractor
  // named who is not the one that time is with is for the model to read.
  if (found && namesSomeoneElse(found, messages, teamNames)) return null
  return found
}

/** The "Otro día" row under an offer, tapped. */
export function isOtherDayTap(message: string): boolean {
  return ['otro dia', 'another day', 'un autre jour'].includes(fold(message))
}

/** What the webhook stores for a message WhatsApp does not show (utils/whatsappInbound.ts): it says nothing either way. */
function isUnshownMessage(message: string): boolean {
  return fold(message).startsWith('(mensaje que whatsapp no permite mostrar')
}

/**
 * Whether their words name a chiropractor of the team other than the one
 * `slot` is with -- or name anyone at all, when the slot does not say who.
 */
export function namesSomeoneElse(slot: StoredOfferSlot, messages: string[], teamNames: string[]): boolean {
  const first = (name: string) => fold(name).split(' ')[0] ?? ''
  const theirs = slot.practitionerName ? first(slot.practitionerName) : null
  const said = fold(messages.join(' '))
  return teamNames.map(first).filter((name) => name.length > 1).some((name) => name !== theirs && new RegExp(`(?<![a-z])${name}(?![a-z])`).test(said))
}

/**
 * The one time of `slots` they tapped, when every message is that button's
 * own title or a thanks beside it -- never words, which a colleague's
 * question in between may have changed the meaning of (tapAfterColleague).
 */
export function tappedOnlySlot<S extends StoredOfferSlot>(slots: S[], inbound: string[]): S | null {
  const messages = inbound.map((m) => m.trim()).filter((m) => m && !isOnlyThanksOrSorry(m))
  if (!slots.length || !messages.length || messages.length > 2) return null
  let found: S | null = null
  for (const message of messages) {
    const slot = tappedSlot(slots, message)
    if (!slot || (found && (found.date !== slot.date || found.time !== slot.time))) return null
    found = slot
  }
  return found
}

/** A message of the conversation, as tapAfterColleague reads it. */
export interface OfferTurn {
  direction: string
  body: string
  sentByAi: boolean
  automated: boolean
  createdAt: string
}

/**
 * A button of the receptionist's last offer tapped after a colleague wrote
 * something that offers no time of its own: when the receptionist last
 * wrote, and what they wrote since the colleague. Null when anything else
 * was said in between -- the colleague's own times, a reminder, another
 * reply of the receptionist's.
 *
 * Offered two times on the 9th, a patient was asked by the desk the next
 * morning "dime qué día te viene bien" and answered by tapping one of the
 * two. The desk having written in the last hour, the receptionist held back,
 * and the desk booked it by hand 33 minutes later (10 Dec 2026). A tap is
 * the answer the buttons asked for: the code books it, as through a handover
 * (choseAutoOfferedTime).
 */
export function tapAfterColleague(turns: OfferTurn[]): { offerAt: string; inbound: string[] } | null {
  let ours = -1
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    if (turn.direction === 'outbound' && turn.sentByAi && !turn.automated) {
      ours = i
      break
    }
  }
  if (ours < 0) return null
  const after = turns.slice(ours + 1)
  const colleague = after.filter((m) => m.direction === 'outbound')
  if (!colleague.length || colleague.some((m) => m.sentByAi || m.automated || clockTimes(m.body).size > 0)) return null
  const lastColleague = after.map((m) => m.direction).lastIndexOf('outbound')
  const inbound = after.slice(lastColleague + 1).filter((m) => m.direction === 'inbound').map((m) => m.body)
  return inbound.length ? { offerAt: turns[ours]!.createdAt, inbound } : null
}

// A button's own title, whatever its language: "martes 19 · 11:30".
const TAP = /^\p{L}+\.? \d{1,2}(?: \p{L}+\.?)? · \d{1,2}[:h.]\d{2}$/u
const OTHER_TIME = /\b(?:otro (?:dia|horario|momento)|otra (?:hora|fecha)|another (?:day|time)|(?:un )?autre jour|no puedo|no podre|no podria|no me (?:va|viene|cuadra|encaja|sirve)|me (?:va|viene) (?:fatal|mal)|imposible|mejor (?:otro|otra|el|la|por|mas|a las|un|en)|mas adelante|can(?:'|no)?t make|not that (?:day|one))\b/
// "Más tarde es posible", never "más tarde te paso el correo".
const LATER = /\b(?:mas (?:tarde|temprano|pronto)|(?:later|earlier))\b/
const SOMETHING_ELSE_LATER = /\b(?:te|os|le|les|me|lo|luego|aviso|confirmo|llamo|escribo|digo|you|i'll|i will)\b/

/**
 * A time they tapped and then took back in the messages after it, as
 * `{ tap, then }`: the button's title and their words -- or null.
 *
 * A lead tapped "martes 19 · 11:30" and seconds later wrote "Otro día" and
 * "Más tarde es posible". No code booked it (matchAcceptedSlot), but the
 * model was told which time they had chosen and booked it (24 Dec 2026). The
 * last tap counts, so a time tapped again after "otro día" stands; so does
 * one they confirmed in words ("el lunes perfecto", 2 Dec 2026).
 */
export function takenBackTap(inbound: string[]): { tap: string; then: string } | null {
  const messages = inbound.map((m) => m.trim()).filter(Boolean)
  const last = messages.findLastIndex((m) => TAP.test(fold(m)))
  if (last < 0) return null
  const after = messages.slice(last + 1)
  const against = (message: string) => {
    const s = fold(message)
    return OTHER_TIME.test(s) || (LATER.test(s) && !SOMETHING_ELSE_LATER.test(s))
  }
  const then = after.filter(against)
  if (!then.length || after.some((m) => !against(m) && ASSENT.test(fold(m)))) return null
  return { tap: messages[last]!, then: then.join(' / ') }
}

/** Whether `slot` is the time they tapped and then took back. */
export function tookBack(slot: OfferedSlot, inbound: string[]): { tap: string; then: string } | null {
  const back = takenBackTap(inbound)
  return back && tappedSlot([slot], back.tap) ? back : null
}

/** book_appointment's answer for such a time. */
export function takenBackRefusal(back: { tap: string; then: string }): string {
  return `Not booked: they tapped "${back.tap}" and then wrote "${back.then}", so they do not want that time. Do not book it and do not say it is booked. Look for other times that fit what they wrote (find_free_times) and offer them with offer_times; if nothing says what would suit them, ask which day or part of the day. Book that time only if they choose it again.`
}

function tappedSlot<S extends OfferedSlot>(slots: S[], message: string): S | null {
  const text = fold(message)
  return slots.find((slot) => LANGUAGES.some((language) => fold(slotTitle(slot, language)) === text)) ?? null
}

function saidSlot<S extends OfferedSlot>(slots: S[], message: string): S | null {
  if (slots.length === 1) return saidOnlySlot(slots[0]!, message)
  if (slots.length < 2) return null
  // The same reader as for an offer in words, given the times as a sentence.
  const sentence = `${slots.map((slot) => `el ${weekdayAndDay(slot)} a las ${slotClock(slot)}`).join(' o ')}?`
  const chosen = chosenOfferedTime(sentence, message)
  if (!chosen) return null
  const fits = slots.filter((slot) => slotClock(slot) === chosen.time && (chosen.dayOfMonth === null || Number(slot.date.slice(8)) === chosen.dayOfMonth))
  return fits.length === 1 ? fits[0]! : null
}

const ASSENT = /\b(?:si|vale|perfecto|perfecta|genial|estupendo|ok|okey|de acuerdo|me va bien|me viene bien|me va genial|me viene genial|me cuadra|me sirve|reservalo|reservamelo|apuntame|yes|great|perfect|fine)\b/

/**
 * The only time offered, chosen in words: its weekday or its day named, with
 * a yes beside it -- "el lunes perfecto". A bare "vale" is not enough: it may
 * answer anything else in the message it follows.
 */
function saidOnlySlot<S extends OfferedSlot>(slot: S, message: string): S | null {
  const reply = fold(message)
  if (!reply || reply.length > 80 || reply.includes('?') || /\bno\b/.test(reply) || NOT_A_CHOICE.test(reply) || !ASSENT.test(reply)) return null
  const [weekday, day] = weekdayAndDay(slot).split(' ')
  const names = { weekday: new RegExp(`\\b${fold(weekday!)}\\b`).test(reply), day: new RegExp(`\\b${day}\\b(?![:.h]\\d)`).test(reply) }
  if (!names.weekday && !names.day) return null
  // Nothing in it that is another day or another time.
  const otherDays = [...reply.matchAll(/\b(\d{1,2})\b(?![:.h]\d)/g)].map((m) => m[1]).filter((n) => n !== day)
  const times = [...reply.matchAll(/\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b/g)].map((m) => `${Number(m[1])}:${m[2]}`)
  if (otherDays.length || times.some((t) => t !== slotClock(slot))) return null
  if (WEEKDAYS_ES.some((w) => w !== fold(weekday!) && new RegExp(`\\b${w}\\b`).test(reply))) return null
  return slot
}

const WEEKDAYS_ES = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']

const LOCALE: Record<SlotLanguage, string> = { es: 'es-ES', en: 'en-GB', fr: 'fr-FR' }

function weekdayAndDay(slot: OfferedSlot): string {
  const [y, m, d] = slot.date.split('-').map(Number)
  const weekday = new Date(Date.UTC(y!, m! - 1, d!, 12)).toLocaleDateString('es-ES', { weekday: 'long', timeZone: 'UTC' })
  return `${weekday} ${d}`
}

/** "miércoles 2 de diciembre a las 16:30", "Wednesday 2 December at 16:30", "mercredi 2 décembre à 16h30". */
export function slotInWords(slot: OfferedSlot, language: SlotLanguage): string {
  const [y, m, d] = slot.date.split('-').map(Number)
  const at = new Date(Date.UTC(y!, m! - 1, d!, 12))
  const weekday = at.toLocaleDateString(LOCALE[language], { weekday: 'long', timeZone: 'UTC' })
  const month = at.toLocaleDateString(LOCALE[language], { month: 'long', timeZone: 'UTC' })
  const clock = slotClock(slot)
  if (language === 'en') return `${weekday} ${d} ${month} at ${clock}`
  if (language === 'fr') return `${weekday} ${d} ${month} à ${clock.replace(':', 'h')}`
  return `${weekday} ${d} de ${month} a las ${clock}`
}

/** A practitioner as a reply names them: by first name. */
function firstName(fullName: string | null | undefined): string {
  return (fullName ?? '').trim().split(/\s+/)[0] ?? ''
}

/**
 * An offer in words, from its times: what goes out when the model called
 * offer_times and then wrote nothing, or wrote times other than the ones
 * under its reply.
 */
export function offerInWords(slots: StoredOfferSlot[], language: SlotLanguage): string {
  if (!slots.length) return ''
  const names = [...new Set(slots.map((slot) => firstName(slot.practitionerName)))]
  const withWhom = names.length === 1 ? names[0]! : ''
  const or = { es: ' o ', en: ' or ', fr: ' ou ' }[language]
  const article = language === 'es' ? 'el ' : language === 'fr' ? 'le ' : ''
  // The clinic, once when they are all at one and beside each time otherwise.
  const at = { es: 'en', en: 'at', fr: 'à' }[language]
  const clinics = [...new Set(slots.map((slot) => slot.clinicName ?? ''))]
  const where = clinics.length === 1 && clinics[0] ? `, ${at} ${clinics[0]}` : ''
  const times = slots.map((slot) => `${article}${slotInWords(slot, language)}${clinics.length > 1 && slot.clinicName ? ` ${at} ${slot.clinicName}` : ''}`)
  const list = times.length <= 2 ? times.join(or) : `${times.slice(0, -1).join(', ')}${or}${times[times.length - 1]}`
  if (language === 'en') return `I have ${list}${withWhom ? `, with ${withWhom}` : ''}${where}. ${slots.length === 1 ? 'Does that suit you?' : 'Which suits you best?'}`
  if (language === 'fr') return `J'ai ${list}${withWhom ? `, avec ${withWhom}` : ''}${where}. ${slots.length === 1 ? 'Cela vous convient ?' : 'Lequel vous convient le mieux ?'}`
  return `Tengo ${list}${withWhom ? `, con ${withWhom}` : ''}${where}. ${slots.length === 1 ? '¿Te viene bien?' : '¿Cuál te viene mejor?'}`
}

const firstLine = (text: string) => fold(text.split('\n').find((line) => line.trim()) ?? '')

/**
 * The reply under an offer, with what the model wrote beside its offer_times
 * call in front of it.
 *
 * Only the turn that ends a reply is sent, and offer_times is called in the
 * turn before it. On 25 Nov 2026 a lead's first message -- the form of a
 * click-to-WhatsApp ad, back pain in it -- was answered at 00:37 with "Las
 * dos opciones son:" and the two times: no greeting, nothing about their
 * back, nothing about the first visit, though the clinic's knowledge asks
 * for all three. The turn after the call did what offer_times' result told
 * it ("name the same times in words, and ask which they prefer"), and
 * whatever it had written beside the call was dropped.
 *
 * So the words beside the call go first. Not when the reply already starts
 * with them, nor when both name times: then the reply offered again, and
 * two lists of the same times would go out.
 */
export function withOfferLead(lead: string, reply: string): string {
  const before = lead.trim()
  const after = reply.trim()
  if (!before || !after) return after || before
  if (fold(after).includes(fold(before)) || firstLine(after) === firstLine(before)) return after
  if (clockTimes(before).size && clockTimes(after).size) {
    // Both offer the times: the reply's list stays, and the lead's own
    // sentences -- the greeting, the answer to what they asked, the offer --
    // still go in front. Dropped whole, a lead's first message went out as
    // "Ambas citas son con Matteo…", no greeting and no word of the offer
    // (3 Dec 2026).
    const own = sentencesOf(before).filter((s) => !clockTimes(s).size && !/:\s*$/.test(s) && !WEEKDAY_WORD.test(fold(s)))
    const kept = own.filter((s) => !fold(after).includes(fold(s)) && !samePrice(s, after)).join(' ')
    return kept ? `${kept}\n\n${after}` : after
  }
  // The price said in both: "Tenemos huecos esta semana para tu primera
  // visita, que es la oferta de 50 €." in front of "Tu primera visita, con la
  // oferta de 50 €, puede ser…" went out to a lead from an ad (14 Dec 2026).
  // The lead's sentence naming it again goes; the rest of the lead stays.
  const sentences = sentencesOf(before)
  if (!sentences.some((s) => samePrice(s, after))) return `${before}\n\n${after}`
  const kept = sentences.filter((s) => !samePrice(s, after)).join(' ')
  return kept ? `${kept}\n\n${after}` : after
}

// "50 €", "50 euros" -- or "$50", for a clinic in the United States.
const PRICE = /(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?\b)|\$\s?(\d+(?:[.,]\d{1,2})?)/giu

/** Whether a sentence names a price the reply already names. */
function samePrice(sentence: string, reply: string): boolean {
  const amounts = (text: string) => new Set([...text.matchAll(PRICE)].map((m) => (m[1] ?? m[2])!.replace(',', '.')))
  const theirs = amounts(reply)
  return [...amounts(sentence)].some((amount) => theirs.has(amount))
}

const WEEKDAY_WORD = /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/

function sentencesOf(text: string): string[] {
  return text.split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean)
}

/**
 * A reply with a paragraph that a later paragraph starts over: "Lo siento,
 * esta vez no podrás venir. Elige una de estas dos horas con Matteo:" and
 * then "Lo siento, esta vez no podrás venir. Tu cita … queda cancelada.
 * Puedes elegir…", both sent (3 Dec 2026). The earlier, shorter one goes.
 */
export function withoutRestartedParagraphs(text: string): string {
  const paragraphs = text.split(/\n{2,}/)
  if (paragraphs.length < 2) return text
  const opening = (p: string) => fold(sentencesOf(p)[0] ?? '')
  const kept = paragraphs.filter((p, i) => {
    const first = opening(p)
    if (!first || first.length < 12) return true
    return !paragraphs.some((q, j) => j > i && opening(q) === first && q.trim().length >= p.trim().length)
  })
  return kept.join('\n\n')
}

/**
 * Whether the model's words offer the times under them: every one of them
 * is named, and no more times than the clinic allows in one reply. Their own
 * visits' times (`standing`, as "H:MM") may be named beside them -- "para
 * cambiar tu cita de las 19:45…" -- and are not counted.
 */
export function wordsMatchOffer(named: Set<string>, slots: OfferedSlot[], opts: { standing?: Set<string>; max?: number } = {}): boolean {
  const offered = new Set(slots.map(slotClock))
  for (const time of offered) if (!named.has(time)) return false
  const extra = [...named].filter((time) => !offered.has(time) && !opts.standing?.has(time)).length
  return offered.size + extra <= Math.max(opts.max ?? Infinity, offered.size)
}

/** What a booking or a move made in code came to, for its confirmation. */
export interface BookedDetails {
  moved: boolean
  typeName: string
  /** The clinic's local day and clock of the visit now. */
  slot: OfferedSlot
  practitionerName: string | null
  /** Where it is: only for an account with several clinics. */
  clinicName?: string | null
  /** They asked for no automatic messages: no confirmation is promised. */
  quiet: boolean
  /** A first visit: where the clinic is. */
  address: string | null
  /** Their other visits within two days of it. */
  near: OfferedSlot[]
  /** The clinic will write if an earlier time frees up (earlierVisitOffers.ts). */
  earlierOffer: boolean
  /** Moved less than a week before the visit: whether the clinic's notice rule applies is the model's to say (changeNoticeNote). */
  noticeRuleMayApply: boolean
  /** For somebody other than the person writing: the model's to word. */
  forSomeoneElse: boolean
  /**
   * A deposit is owed on it (utils/depositRelease.ts): the payment link, and
   * what is said about it, in Spanish and English. Absent for none.
   */
  deposit?: { link: string; words: { es: string; en: string } } | null
}

/** The deposit's sentence in the reply's language: English for anything but Spanish. */
export function depositWords(deposit: { words: { es: string; en: string } }, language: SlotLanguage): string {
  return language === 'es' ? deposit.words.es : deposit.words.en
}

/** Whether a confirmation can be written from the details alone. */
export function confirmationIsPlain(details: BookedDetails): boolean {
  return !details.noticeRuleMayApply && !details.forSomeoneElse
}

/**
 * A first visit, as its confirmation tells: the clinic's address is given
 * only for one (firstVisitAddress), and its type is named so in most diaries.
 */
const FIRST_VISIT_TYPE = /primera|first|premi[eè]re|inicial|1\s*[ªa]\s*visita/i

/**
 * The visit as a confirmation calls it: "tu primera visita" or "tu cita".
 * Never the diary's name for it -- "Reservado: Oferta Primera visita" and
 * "Reservado: Ajuste 30" went out on 10 Dec 2026, names nobody says aloud.
 */
function visitInWords(details: BookedDetails, language: SlotLanguage): string {
  const first = Boolean(details.address) || FIRST_VISIT_TYPE.test(details.typeName)
  if (language === 'en') return first ? 'your first visit' : 'your visit'
  if (language === 'fr') return first ? 'votre première visite' : 'votre rendez-vous'
  return first ? 'tu primera visita' : 'tu cita'
}

/** The confirmation of a visit booked or moved, in words. */
export function confirmationInWords(details: BookedDetails, language: SlotLanguage): string {
  const visit = visitInWords(details, language)
  const when = slotInWords(details.slot, language)
  const who = firstName(details.practitionerName)
  const where = details.clinicName ? `, ${{ es: 'en', en: 'at', fr: 'à' }[language]} ${details.clinicName}` : ''
  const near = details.near.map((slot) => slotInWords(slot, language))
  if (language === 'en') {
    return [
      details.moved ? `Done: your visit is now on ${when}${who ? `, with ${who}` : ''}${where}.` : `Booked: ${visit} on ${when}${who ? `, with ${who}` : ''}${where}.`,
      details.address ? `We are at ${details.address}.` : '',
      !details.moved && !details.quiet ? 'You will get our confirmation too.' : '',
      details.earlierOffer ? 'If an earlier time frees up, I will write to you.' : '',
      near.length ? `You also have a visit on ${near.join(' and on ')}. Do you want to keep ${near.length === 1 ? 'it' : 'them'}?` : '',
      details.deposit ? depositWords(details.deposit, language) : '',
    ].filter(Boolean).join(' ')
  }
  if (language === 'fr') {
    return [
      details.moved ? `C'est fait : votre rendez-vous est déplacé au ${when}${who ? `, avec ${who}` : ''}${where}.` : `C'est réservé : ${visit} le ${when}${who ? `, avec ${who}` : ''}${where}.`,
      details.address ? `Nous sommes au ${details.address}.` : '',
      !details.moved && !details.quiet ? 'Vous recevrez aussi notre confirmation.' : '',
      details.earlierOffer ? 'Si un créneau se libère plus tôt, je vous écris.' : '',
      near.length ? `Vous avez aussi rendez-vous le ${near.join(' et le ')}. Souhaitez-vous ${near.length === 1 ? 'le' : 'les'} garder ?` : '',
      details.deposit ? depositWords(details.deposit, language) : '',
    ].filter(Boolean).join(' ')
  }
  return [
    details.moved ? `Hecho: tu cita queda cambiada al ${when}${who ? `, con ${who}` : ''}${where}.` : `Reservado: ${visit} el ${when}${who ? `, con ${who}` : ''}${where}.`,
    details.address ? `Estamos en ${details.address}.` : '',
    !details.moved && !details.quiet ? 'Te llegará también la confirmación.' : '',
    details.earlierOffer ? 'Si se libera algo antes, te escribo.' : '',
    near.length ? `También tienes cita el ${near.join(' y el ')}. ¿${near.length === 1 ? 'La mantienes' : 'Las mantienes'}?` : '',
    details.deposit ? depositWords(details.deposit, language) : '',
  ].filter(Boolean).join(' ')
}

/** How long after it was sent an offer may still be accepted in code. */
export const OFFER_OPEN_DAYS = 7

/** How long a time accepted with no visit to show for it may wait before a person is told. */
export const ACCEPTED_UNBOOKED_MINUTES = 10

/**
 * How long a time they chose stays held while the receptionist asks for what
 * it still needs to book it (heldTimeNote). Busy for every other conversation
 * meanwhile, so not a whole day: long enough to answer after work.
 */
export const ACCEPTED_HOLD_HOURS = 12

/**
 * How long after the receptionist asked for those details, with no answer, a
 * person is told (handOverAcceptedUnbooked).
 */
export const ACCEPTED_DETAILS_WAIT_MINUTES = 120

/**
 * What the model is told when they chose one of its times and the code could
 * not book it yet: for someone else (a child, a partner, someone new they
 * bring) or for someone new whose details are not on record.
 *
 * On 13 Nov 2026 a mother chose the 26th at 16:00 for her daughter, the
 * receptionist asked for the daughter's name instead of booking, nobody
 * answered, and the time was gone. "Book the chosen time before asking for a
 * companion's details" was a line in a card; now the time is held in code
 * (receptionist_slot_holds) and offering others is refused (runReceptionistModel).
 */
export function heldTimeNote(slot: OfferedSlot, heldUntil: string): string {
  return [
    '# Their answer picks one of your times',
    `They chose ${slot.date} at ${slotClock(slot)} from the times you offered. The clinic's system is holding that time for them until ${heldUntil}; nobody else can take it meanwhile.`,
    'Book it now with book_appointment if you have everything the booking needs (for someone in their family on record, or a child, with their name; for themselves, as usual), and confirm it.',
    'If something is missing -- the name and mobile of the person it is for, or their own details if they are new -- ask only for that, in one short message, and say the time is kept for them. Book it as soon as they answer.',
    'Do not offer other times and do not ask them to choose again.',
  ].join('\n')
}

/** What a person is told when a time was chosen and held, details were asked for, and nothing came back. */
export function acceptedHeldReason(slot: OfferedSlot): string {
  return `Eligió la hora que le ofrecí, el ${slotInWords(slot, 'es')}; le pedí los datos para reservarla y no ha contestado. La hora está retenida unas horas: resérvasela o escríbele.`
}

/** What a person is told when a time was accepted and the diary does not have it. */
export function acceptedUnbookedReason(slot: OfferedSlot): string {
  return `Aceptó la hora que le ofrecí, el ${slotInWords(slot, 'es')}, y esa cita no está en la agenda. Resérvasela o contéstale.`
}

// An offer that opens by taking back the one before it: "Corrijo lo
// anterior: los dos huecos son con Natacha, no con Jordana" and "Corrijo lo
// que te puse antes" to a lead (13 Dec 2026), "Disculpa, la oferta anterior no
// era correcta: el lunes 21 ya tienes cita…" (14 Dec). The times under an
// offer are checked against the diary before they go out (offerTimesTool),
// so the earlier ones were not wrong; saying so makes the clinic look as if
// it does not know its own diary. The sentence goes, the offer stays.
const SELF_CORRECTION = /^(?:corrijo\b|correcci[oó]n\s*:|perd[oó]n,?\s+me\s+he\s+equivocado\b|disculpa,?\s+(?:la|mi|el)\s+(?:oferta|respuesta|mensaje|propuesta)\s+anterior\b|(?:me\s+)?(?:he\s+de|tengo\s+que)\s+corregir\b|i\s+(?:also\s+)?(?:need|have)\s+to\s+correct\b|correction\s*:|sorry,?\s+my\s+(?:last|previous|earlier)\s+(?:offer|reply|message)\b)/iu

/** The offer without an opening sentence that takes back an earlier one (SELF_CORRECTION). */
export function withoutSelfCorrection(text: string): string {
  const trimmed = text.trim()
  if (!SELF_CORRECTION.test(trimmed)) return text
  const firstBreak = trimmed.search(/(?<=[.!?])\s+|\n/)
  if (firstBreak < 0) return text
  const rest = trimmed.slice(firstBreak).trim()
  if (!rest) return text
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}
