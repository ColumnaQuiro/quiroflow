// When the team will see a conversation handed to them, said to the person.
//
// On Saturday 28 Nov 2026 Alba handed three conversations to the team -- a
// new patient asking for the nearest metro stop, a patient answering a
// recall, and one who had broken her foot and could not come on Tuesday --
// and told each of them "mi compañera te escribirá en breve". The clinic sees
// patients Monday to Thursday: nobody could answer before Monday, and nobody
// told them so. It was the fifteenth day a handover had gone unanswered,
// always out of hours. A promise of "shortly" that the clinic cannot keep is
// worse than an honest "el lunes".
//
// So whenever the clinic is closed for the rest of the day, the handover
// says the day the team is back, in code: the model is told it, and the
// reply that goes out has it whatever the model wrote.
//
// Pure, with no `~` imports: the app auto-imports this directory too, and in
// its build `~` resolves to mobile/.
import { hasBusinessHoursConfigured, type BusinessHours } from './businessHours'
import { DEFAULT_CLINIC_TIMEZONE, addDaysToDate, clinicDateOf, wallClock, wallClockToUtc } from './clinicClock'

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The day the team is next at the clinic, and how to say it. */
export interface TeamBackOn {
  /** The clinic's date, YYYY-MM-DD. */
  date: string
  /** "mañana", "el lunes", or "el lunes 4 de enero" once it is a week away or more. */
  spanish: string
  /** "tomorrow" or "on Monday". */
  english: string
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay()
}

/**
 * The next day the clinic opens, when it will not open again today -- so a
 * person handed a conversation now cannot answer it before then. Null while
 * it is open or opens later today, and when it has no opening hours at all
 * (unknown, not closed).
 *
 * `closed` are the days blocked in the diary whatever the weekly hours say
 * (closedTeamDates). At Christmas 2026 two clinics told five people somebody
 * would answer "mañana" or "el lunes 28" with the diary blocked until the
 * 29th and until 4 January, one of them a lead just operated on who could not
 * walk (23 and 25 Dec).
 */
export function teamAnswersOn(now: Date, timeZone: string | null | undefined, hours: BusinessHours | null | undefined, closed: ReadonlySet<string> = new Set()): TeamBackOn | null {
  if (!hours || !DAY_KEYS.some((day) => hours[day]?.length)) return null
  const zone = timeZone || DEFAULT_CLINIC_TIMEZONE
  const today = clinicDateOf(now, zone)
  const { hour, minute } = wallClock(now, zone)
  const mins = hour * 60 + minute
  if (!closed.has(today) && (hours[DAY_KEYS[weekdayOf(today)]!] ?? []).some(([, end]) => mins < minutesOf(end))) return null
  for (let ahead = 1; ahead <= TEAM_BACK_MAX_DAYS; ahead++) {
    const date = addDaysToDate(today, ahead)
    const weekday = weekdayOf(date)
    if (!(hours[DAY_KEYS[weekday]!] ?? []).length || closed.has(date)) continue
    // "El lunes" said on a Friday is the next one: further off, the date too.
    const [, month, day] = date.split('-').map(Number)
    const dated = ahead >= 7
    return ahead === 1
      ? { date, spanish: 'mañana', english: 'tomorrow' }
      : { date, spanish: `el ${WEEKDAYS_ES[weekday]}${dated ? ` ${day} de ${MONTHS_ES[month! - 1]}` : ''}`, english: `on ${WEEKDAYS_EN[weekday]}${dated ? ` ${day} ${MONTHS_EN[month! - 1]}` : ''}` }
  }
  return null
}

/** How far ahead the team's next day is looked for: longer than any holiday closure. */
export const TEAM_BACK_MAX_DAYS = 45

/** One block in the diary (availability_blocks), as closedTeamDates reads it. */
export interface TeamBlock {
  /** Null: nobody's in particular, so the whole clinic's. */
  practitionerId: string | null
  /** A room out of use closes nobody's day. */
  roomId?: string | null
  starts_at: string
  ends_at: string
}

/**
 * The clinic dates, from `from` on, when everyone who would see patients is
 * blocked for the whole of their hours: holidays, a closure, everybody's
 * leave at once. One of them free for part of the day, and it is not closed.
 */
export function closedTeamDates(opts: {
  from: string
  days: number
  timeZone: string | null | undefined
  clinicHours: BusinessHours | null | undefined
  members: { id: string; hours: BusinessHours | null | undefined }[]
  blocks: TeamBlock[]
}): Set<string> {
  const zone = opts.timeZone || DEFAULT_CLINIC_TIMEZONE
  const closed = new Set<string>()
  const blocks = opts.blocks
    .filter((b) => b.practitionerId || !b.roomId)
    .map((b) => ({ who: b.practitionerId, from: Date.parse(b.starts_at), to: Date.parse(b.ends_at) }))
    .filter((b) => b.to > b.from)
    .sort((a, b) => a.from - b.from)
  if (!blocks.length) return closed
  // With nobody listed, the clinic itself: only its own blocks close it.
  const people = opts.members.length ? opts.members : [{ id: '', hours: null }]
  for (let i = 0; i < opts.days; i++) {
    const date = addDaysToDate(opts.from, i)
    const day = DAY_KEYS[weekdayOf(date)]!
    const working = people
      .map((p) => ({ id: p.id, windows: (hasBusinessHoursConfigured(p.hours) ? p.hours?.[day] : opts.clinicHours?.[day]) ?? [] }))
      .filter((p) => p.windows.length > 0)
    if (!working.length) continue
    const allBlocked = working.every((p) => p.windows.every(([start, end]) => {
      let reached = wallClockToUtc(date, start, zone)
      const until = wallClockToUtc(date, end, zone)
      for (const b of blocks) {
        if (b.who !== null && b.who !== p.id) continue
        if (b.from > reached) continue
        if (b.to > reached) reached = b.to
      }
      return reached >= until
    }))
    if (allBlocked) closed.add(date)
  }
  return closed
}

/**
 * The clinic's hours, on the days somebody who sees patients works: what
 * teamAnswersOn reads. A day the clinic is open with nobody seeing patients
 * -- the desk's Friday morning at one clinic -- is not a day the team
 * answers a conversation handed to them: a handover at 13:18 on Friday 11 Dec
 * 2026 told the patient "mi compañera se pondrá en contacto contigo en breve",
 * and the chiropractors were back on Monday.
 *
 * `memberHours` are the weekly hours of those who see patients; one with none
 * set works the clinic's. With nobody listed, the clinic's hours as they are.
 */
export function hoursTheTeamAnswers(clinicHours: BusinessHours | null | undefined, memberHours: (BusinessHours | null | undefined)[]): BusinessHours | null {
  if (!clinicHours) return null
  if (!memberHours.length || memberHours.some((hours) => !hasBusinessHoursConfigured(hours))) return clinicHours
  const out: BusinessHours = { ...clinicHours }
  for (const day of DAY_KEYS) {
    if (!memberHours.some((hours) => (hours?.[day] ?? []).length > 0)) out[day] = []
  }
  return out
}

/** For the model, in the handover's tool result. */
export function teamBackOnNote(back: TeamBackOn): string {
  return `The clinic is closed until ${back.english.replace(/^on /, '')} (${back.date}): nobody can answer before then. Say so -- "mi compañera te contestará ${back.spanish}" -- and never "en breve", "enseguida" or "en cuanto pueda".`
}

/** "Shortly" and its kin, which a closed clinic cannot keep. */
const SOON = /(?<!\p{L})(?:en breve|enseguida|en seguida|cuanto antes|lo antes posible|lo m[aá]s pronto posible|en cuanto (?:pueda|puedan|podamos)|en un rato|shortly|right away|as soon as (?:she|he|they|we) can)(?!\p{L})/iu

function plain(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * The reply with the day the team is back in it: "en breve" becomes "el
 * lunes"; a reply that says neither gets one sentence more. A reply that
 * already says when someone will answer, on that day, is left alone.
 */
export function withTeamBackOn(text: string, back: TeamBackOn | null, language: 'es' | 'en' = 'es'): string {
  if (!back || !text.trim()) return text
  const words = language === 'en' ? back.english : back.spanish
  const said = new RegExp(`(?:contest|respond|escrib|llam|ver[aá]|revis|answer|reply|write|call|get back)[^.!?\\n]{0,60}${plain(words).replace(/^(?:el|on) /, '')}`, 'u')
  if (said.test(plain(text))) return text
  if (SOON.test(text)) return text.replace(SOON, words)
  const sentence = language === 'en' ? `We will answer ${words}, when the clinic is open.` : `Te contestaremos ${words}, que es cuando abre la clínica.`
  return `${text.trimEnd()}${/[.!?]$/.test(text.trimEnd()) ? '' : '.'} ${sentence}`
}
