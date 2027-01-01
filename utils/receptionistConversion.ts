import { choiceLanguage } from './cancellationReason'
import { clinicDateOf, nextDate, wallClockToUtc } from './clinicClock'
import { textLanguage, theirLanguage } from './receptionistLanguageCheck'

// What the AI receptionist does to keep a visit instead of losing it.
//
// Measured at one clinic over 12 Oct - 19 Nov 2026, before any of this:
//   - a follow-up visit cancelled through it came back 9 times in 23 (staff:
//     11 in 39), and nearly every reply ended "escríbenos cuando quieras";
//   - "Cambiar cita" tapped on a reminder ended with a new time 49 times in
//     77, and cancelled with nothing booked 26 times;
//   - "ya te aviso" / "mañana te digo" was followed by a booking 9 times in
//     47 for patients and 0 in 5 for leads -- nobody wrote to them again;
//   - times offered late in the evening went unanswered and stayed that way.
//
// So: times offered go with buttons to tap, an offer nobody answers gets one
// nudge the next morning, "ya te aviso" gets a day on which the clinic writes
// first, and a second cancellation at short notice is said to be one.
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests pin it, and
// the app auto-imports this directory too, where `~` is mobile/.

// ---------------------------------------------------------------------------
// Times to tap
// ---------------------------------------------------------------------------

/** One time offered: the clinic's local day and clock. */
export interface OfferedSlot {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM */
  time: string
}

/** The row id a tapped time comes back with. */
export const SLOT_ID_PREFIX = 'slot:'
/** The row that says none of them suits. */
export const SLOT_OTHER_ID = `${SLOT_ID_PREFIX}other`

export type SlotLanguage = 'es' | 'en' | 'fr'

const OTHER_DAY: Record<SlotLanguage, string> = { es: 'Otro día', en: 'Another day', fr: 'Un autre jour' }
const SLOT_BUTTON: Record<SlotLanguage, string> = { es: 'Elegir hora', en: 'Choose a time', fr: 'Choisir' }
const LOCALE: Record<SlotLanguage, string> = { es: 'es-ES', en: 'en-GB', fr: 'fr-FR' }

/** The language «Otro día» was tapped in, which is the one the times were offered in. */
export function otherDayLanguage(title: string): SlotLanguage | null {
  return (Object.keys(OTHER_DAY) as SlotLanguage[]).find((language) => OTHER_DAY[language] === title.trim()) ?? null
}

const SLOT_DATE = /^\d{4}-\d{2}-\d{2}$/
const SLOT_TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** At most this many times under one reply: with "another day" it is still a short list. */
export const MAX_SLOTS_TO_TAP = 6

/**
 * How a time reads on its button: "miércoles 24 · 11:00".
 *
 * The weekday in full and the day of the month, because that is what
 * offeredTimes (receptionistFollowThrough.ts) reads back when they tap it, so
 * the tap is taken as the one time it names. WhatsApp caps a reply button at
 * 20 characters, and the longest of these -- "miércoles 24 · 11:00" -- is 20.
 */
export function slotTitle(slot: OfferedSlot, language: SlotLanguage): string {
  const [y, m, d] = slot.date.split('-').map(Number)
  const weekday = new Date(Date.UTC(y!, m! - 1, d!, 12)).toLocaleDateString(LOCALE[language], { weekday: 'long', timeZone: 'UTC' })
  return `${weekday} ${d} · ${slot.time}`.slice(0, 20)
}

/** The times the model asked to offer, as they are: valid, in the order given, no repeats. */
export function cleanSlots(input: unknown, max = MAX_SLOTS_TO_TAP): OfferedSlot[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: OfferedSlot[] = []
  for (const raw of input) {
    const date = typeof (raw as { date?: unknown })?.date === 'string' ? (raw as { date: string }).date.trim() : ''
    const time = typeof (raw as { time?: unknown })?.time === 'string' ? (raw as { time: string }).time.trim().padStart(5, '0') : ''
    if (!SLOT_DATE.test(date) || !SLOT_TIME.test(time)) continue
    const key = `${date}T${time}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ date, time })
    if (out.length >= max) break
  }
  return out
}

/**
 * The choices sent under a reply that offers times: each time, then "another
 * day". Three or fewer go as buttons (one tap); more as a list.
 */
export function slotChoices(slots: OfferedSlot[], language: SlotLanguage): { button: string; rows: { id: string; title: string }[] } {
  return {
    button: SLOT_BUTTON[language],
    rows: [
      ...slots.map((slot) => ({ id: `${SLOT_ID_PREFIX}${slot.date}T${slot.time}`, title: slotTitle(slot, language) })),
      { id: SLOT_OTHER_ID, title: OTHER_DAY[language] },
    ],
  }
}

/** What a tapped row stands for: a time, 'other', or null when it is not one of these. */
export function slotFromRowId(id: string | null | undefined): OfferedSlot | 'other' | null {
  if (!id || !id.startsWith(SLOT_ID_PREFIX)) return null
  if (id === SLOT_OTHER_ID) return 'other'
  const [date, time] = id.slice(SLOT_ID_PREFIX.length).split('T')
  return date && time && SLOT_DATE.test(date) && SLOT_TIME.test(time) ? { date, time } : null
}

/** How long a time just offered is kept out of what other conversations are offered. */
export const SLOT_HOLD_MINUTES = 20

// ---------------------------------------------------------------------------
// Short notice
// ---------------------------------------------------------------------------

// What counts as short notice is the clinic's, not ours. It used to be a
// constant here, 24 hours for every clinic, and a clinic whose rule is "free
// up to 3 hours before" had the receptionist treating a cancellation made the
// evening before as late (Dec 2026). So the code only states the facts -- how
// long before the visit this change came, and how long before their earlier
// ones -- and the rule is a knowledge card the clinic writes ("Cancelar con
// poco aviso"), which the model applies to those facts.

/**
 * Changes with at least this much notice are not mentioned at all: no
 * clinic's rule asks for more than a week, and saying "cancelled 20 days
 * before" invites the model to make something of it.
 */
export const NOTICE_FACTS_HOURS = 7 * 24
/** How far back an earlier change still counts. */
export const LATE_NOTICE_WINDOW_DAYS = 365

/** Hours between a change made at `changedAt` and the visit at `startsAt`; null once the visit has started. */
export function noticeHours(changedAt: string | Date, startsAt: string | Date): number | null {
  const gap = new Date(startsAt).getTime() - new Date(changedAt).getTime()
  return gap > 0 ? gap / 3600_000 : null
}

/** Whether a change with this notice is close enough to the visit to be stated to the model. */
export function isNoticeWorthStating(hours: number | null): hours is number {
  return hours !== null && hours < NOTICE_FACTS_HOURS
}

/** "under an hour", "2 h", "30 h", "3 days" / "menos de 1 h", "2 h", "30 h", "3 días". */
export function noticeLabel(hours: number, lang: 'en' | 'es'): string {
  if (hours < 1) return lang === 'es' ? 'menos de 1 h' : 'under an hour'
  if (hours < 48) return `${Math.floor(hours)} h`
  const days = Math.floor(hours / 24)
  return lang === 'es' ? `${days} días` : `${days} days`
}

/** One change to a visit, as audit_logs holds it, with when the visit is now. */
export interface LateChangeRow {
  at: string
  changes: { starts_at?: { from?: string | null; to?: string | null }; status?: { from?: string | null; to?: string | null } } | null
  /** The visit's start as it is now: what a cancellation was of. */
  startsAt: string | null
}

/**
 * The notice, in hours, of each earlier change of theirs made under a week
 * before the visit, most recent first. One per day, the shortest, so
 * "mejor el jueves... no, el viernes" is one change and not two.
 */
export function priorChangeNotices(rows: LateChangeRow[], timeZone: string): number[] {
  const byDay = new Map<string, { at: number; hours: number }>()
  for (const row of rows) {
    const moved = row.changes?.starts_at
    const was = moved?.from ?? (row.changes?.status?.to === 'cancelled' ? row.startsAt : null)
    if (!was) continue
    // A new time the same day is a nudge, not a lost visit.
    if (moved?.from && moved?.to && clinicDateOf(new Date(moved.from), timeZone) === clinicDateOf(new Date(moved.to), timeZone)) continue
    const hours = noticeHours(row.at, was)
    if (!isNoticeWorthStating(hours)) continue
    const day = clinicDateOf(new Date(row.at), timeZone)
    const at = new Date(row.at).getTime()
    const seen = byDay.get(day)
    if (!seen || hours < seen.hours) byDay.set(day, { at: Math.max(at, seen?.at ?? 0), hours })
  }
  return [...byDay.values()].sort((a, b) => b.at - a.at).map((c) => c.hours)
}

/**
 * What the model is told after cancelling or moving a visit less than a week
 * before it: the facts, and that the clinic's own rule decides whether
 * anything is said. Whether a first time is let off, how much notice is free
 * and what happens with less (a fee, a session off the bono, nothing) is all
 * in the clinic's knowledge, and whether it is applied is a person's.
 */
export function changeNoticeNote(hours: number, prior: number[], what: 'cancelled' | 'moved'): string {
  const earlier = prior.length
    ? `In the last year they also cancelled or moved ${prior.length === 1 ? 'one other visit' : `${prior.length} other visits`} less than a week before it: ${prior.map((h) => noticeLabel(h, 'en')).join(', ')} before.`
    : 'In the last year they have not cancelled or moved another visit less than a week before it.'
  return `This visit was ${what} ${noticeLabel(hours, 'en')} before it was due to start. ${earlier} If "What you know about this clinic" has a rule about the notice needed to cancel or change a visit (how much notice is free, what happens with less, whether a first time is let off), apply it to these facts. If the rule applies here, this reply must say what it means for this visit, in one kind sentence without reproach, even if you also offer new times. If it does not apply, or the clinic has no such rule, say nothing about notice, fees or sessions. Never say anything has been charged or deducted: your colleague reviews it. Say it once.`
}

/** The same facts, for the team's note in the conversation: whether to charge is theirs. */
export function changeNoticeStaffNote(hours: number, prior: number[]): string {
  const earlier = prior.length ? `; ${prior.length === 1 ? 'otro cambio' : `${prior.length} cambios más`} con menos de una semana en el último año (${prior.map((h) => noticeLabel(h, 'es')).join(', ')})` : ''
  return ` Aviso con ${noticeLabel(hours, 'es')} de antelación${earlier}: revisa si se aplica vuestra norma de cancelación.`
}

// ---------------------------------------------------------------------------
// Writing first
// ---------------------------------------------------------------------------

export type FollowUpKind = 'nudge' | 'agreed'

/** When the clinic's morning starts for a message nobody is waiting on. */
export const FOLLOW_UP_HOUR = '09:30'
/**
 * When an agreed day is written on, by the part of the day they said they
 * would know: "hasta mañana por la tarde no sabré mis horarios" was written
 * to at 9:30, before they could know (20 Nov 2026).
 */
export const AGREED_HOURS = { morning: FOLLOW_UP_HOUR, afternoon: '17:00' } as const
export type AgreedPartOfDay = keyof typeof AGREED_HOURS
/** A follow-up this overdue is history: the moment has gone. */
export const FOLLOW_UP_MAX_LATE_HOURS = 36
/** Not twice in one conversation within this. */
export const NUDGE_EVERY_DAYS = 7

/**
 * When an offer nobody answered is asked about: the next morning, on the
 * clinic's clock. An offer made in the small hours is asked about that same
 * morning only if that leaves four hours; otherwise the morning after.
 */
export function nudgeDueAt(sentAt: Date, timeZone: string): Date {
  const today = clinicDateOf(sentAt, timeZone)
  const sameMorning = wallClockToUtc(today, FOLLOW_UP_HOUR, timeZone)
  if (sameMorning - sentAt.getTime() >= 4 * 3600_000) return new Date(sameMorning)
  return new Date(wallClockToUtc(nextDate(today), FOLLOW_UP_HOUR, timeZone))
}

/**
 * When the clinic writes on the day they agreed: that morning, or that
 * afternoon when they said they would only know by then. Null when the day is
 * not a date, is today or earlier, or is further than `maxDays` away.
 */
export function agreedDueAt(date: unknown, now: Date, timeZone: string, maxDays = 120, partOfDay: unknown = 'morning'): Date | null {
  if (typeof date !== 'string' || !SLOT_DATE.test(date.trim())) return null
  const day = date.trim()
  if (day <= clinicDateOf(now, timeZone)) return null
  const due = wallClockToUtc(day, partOfDay === 'afternoon' ? AGREED_HOURS.afternoon : AGREED_HOURS.morning, timeZone)
  if (!Number.isFinite(due) || due - now.getTime() > maxDays * 86_400_000) return null
  return new Date(due)
}

/** How long after their last message WhatsApp lets the clinic write without a template. */
export const WHATSAPP_WINDOW_HOURS = 24

/**
 * Whether a day agreed to write on falls outside WhatsApp's 24-hour window,
 * counted from now -- they have just written. The receptionist cannot write
 * then, so a person was asked to on the day ("Quedé en escribirle hoy… y no
 * puedo: han pasado más de 24 h"), two such tasks at 9:38 on 14 Dec 2026.
 * Instagram and Messenger have the same window; only the app's chat has none.
 */
export function agreedDayOutsideWindow(due: Date, now: Date, channel: string | null | undefined): boolean {
  // Nor does a text message (SMS).
  if (channel === 'app' || channel === 'sms') return false
  return due.getTime() - now.getTime() > (WHATSAPP_WINDOW_HOURS - 1) * 3600_000
}

/**
 * Names a lead is filed under until somebody knows theirs (server/utils/webchat.ts,
 * whatsappLeads.ts, instagramLeads.ts): "Visitante web 4E2B", "WhatsApp 1234",
 * "Instagram user 5678".
 */
const PROVISIONAL_NAME = /^(visitante web|web visitor|whatsapp|text message|instagram user|messenger user|facebook user|usuario de instagram|lead|paciente|patient)\b/i

/**
 * The word a fixed message greets them by, or '' when the name on record
 * cannot be trusted to start with a first name:
 * - a provisional name: a web-chat lead was greeted "Hola, Visitante" on 2 and
 *   7 Dec 2026, from "Visitante web <code>";
 * - a name whose first word comes back later in it, which is a surname filed
 *   first ("Surname Given Surname"): an ad lead was greeted by their surname
 *   on 7 Dec 2026;
 * - a first word with a digit in it, which is no name.
 */
export function nameToGreet(name: string | null | undefined): string {
  const clean = (name ?? '').replace(/[\r\n*_~`#<>]/g, ' ').trim()
  if (!clean || PROVISIONAL_NAME.test(clean)) return ''
  const words = clean.split(/\s+/)
  const word = words[0] ?? ''
  if (!/\p{L}/u.test(word) || /\d/.test(word)) return ''
  const lower = word.toLocaleLowerCase('es')
  if (words.slice(1).some((w) => w.toLocaleLowerCase('es') === lower)) return ''
  return word
}

/**
 * The language a fixed follow-up is written in: that of their latest message
 * that says clearly, else that of the receptionist's last reply (the offer
 * itself), else the record's preferred language. The 9:30 nudge used to read
 * only `preferred_language`, which a lead has none of, so a lead who wrote in
 * English and had the offer in English was nudged in Spanish (7 Dec 2026).
 */
export function followUpLanguage(inbound: string[], lastReply: string | null | undefined, preferred: string | null | undefined): SlotLanguage {
  return theirLanguage(inbound) ?? (lastReply ? textLanguage(lastReply) : null) ?? choiceLanguage(preferred)
}

const greet = (name: string | null | undefined, language: SlotLanguage) => {
  const word = nameToGreet(name)
  // A first name typed all in lower case into a lead form was greeted that way (20 Nov 2026): a name starts with a capital.
  const first = word ? word.charAt(0).toLocaleUpperCase('es') + word.slice(1) : ''
  const hello = language === 'en' ? 'Hello' : language === 'fr' ? 'Bonjour' : 'Hola'
  return first ? `${hello}, ${first}.` : `${hello}.`
}

/** The one message sent when times were offered and nobody answered. */
export function nudgeText(name: string | null | undefined, language: SlotLanguage): string {
  if (language === 'en') return `${greet(name, language)} Did you get a chance to look at the times I sent you? If another day suits you better, tell me which and I will find you one.`
  if (language === 'fr') return `${greet(name, language)} Avez-vous pu regarder les horaires que je vous ai proposés ? Si un autre jour vous convient mieux, dites-moi lequel et je vous trouve un créneau.`
  return `${greet(name, language)} ¿Pudiste mirar las horas que te propuse? Si te viene mejor otro día, dime cuál y te busco hueco.`
}

/** The message sent on the day they agreed the clinic would write. */
export function agreedText(name: string | null | undefined, language: SlotLanguage): string {
  // "Esta semana o la siguiente" was sent on a Friday, when this week was
  // that day alone (20 Nov 2026).
  if (language === 'en') return `${greet(name, language)} I said I would write to you today to find your appointment. Which days and what time of day suit you?`
  if (language === 'fr') return `${greet(name, language)} Je vous écris comme convenu pour trouver votre rendez-vous. Quels jours et à quel moment de la journée vous conviendraient ?`
  return `${greet(name, language)} Te escribo como quedamos, para buscar tu cita. ¿Qué días y a qué hora te vendría bien?`
}

const FOLLOW_UP_MARKS = [
  /pudiste mirar las horas que te propuse/i,
  /te escribo como quedamos, para buscar tu cita/i,
  /did you get a chance to look at the times i sent you/i,
  /i said i would write to you today to find your appointment/i,
  /avez-vous pu regarder les horaires que je vous ai propos/i,
  /je vous écris comme convenu pour trouver votre rendez-vous/i,
]

/**
 * Whether a message of the receptionist's is one of these follow-ups: they
 * ask after an offer, they are not an answer to it. So an offer for a visit
 * being moved still goes to a person when the visit is near
 * (receptionistPendingCancel.ts), nudge or no nudge.
 */
export function isFollowUpMessage(text: string | null | undefined): boolean {
  return FOLLOW_UP_MARKS.some((mark) => mark.test(text ?? ''))
}

/** Why a person is asked to write instead, when the follow-up cannot be sent by the receptionist. */
export function followUpTaskReason(kind: FollowUpKind): string {
  return kind === 'agreed'
    ? 'Quedé en escribirle hoy para buscarle cita y no puedo: han pasado más de 24 h desde su último mensaje (o ahora no respondo sola). Escríbele tú, con una plantilla si WhatsApp la pide.'
    : 'Le ofrecí horas y no ha contestado. Escríbele tú.'
}

/** What the decision on one due follow-up is. */
export type FollowUpDecision = 'send' | 'task' | 'drop'

/**
 * What to do with a follow-up that is due.
 *
 * Dropped when it no longer makes sense: they wrote since (a nudge is for
 * silence), a person at the clinic wrote since, a visit was booked or moved
 * since, a person has the conversation, or it is long overdue. Sent when the
 * channel lets the receptionist write and it answers on its own right now.
 * Otherwise, for a day they agreed, a person is asked to write; a nudge is
 * simply let go.
 */
export function followUpDecision(f: {
  kind: FollowUpKind
  dueAt: string
  now: Date
  theyWroteSince: boolean
  personWroteSince: boolean
  visitChangedSince: boolean
  withPerson: boolean
  doNotContact: boolean
  /** WhatsApp: their last message is under 24 hours old. The app has no such limit. */
  windowOpen: boolean
  answersNow: boolean
}): FollowUpDecision {
  if (f.personWroteSince || f.visitChangedSince || f.withPerson || f.doNotContact) return 'drop'
  if (f.kind === 'nudge' && f.theyWroteSince) return 'drop'
  if (f.now.getTime() - new Date(f.dueAt).getTime() > FOLLOW_UP_MAX_LATE_HOURS * 3600_000) return 'drop'
  if (f.windowOpen && f.answersNow) return 'send'
  return f.kind === 'agreed' ? 'task' : 'drop'
}
