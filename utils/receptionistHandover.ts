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
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, wallClock } from './clinicClock'

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The day the team is next at the clinic, and how to say it. */
export interface TeamBackOn {
  /** The clinic's date, YYYY-MM-DD. */
  date: string
  /** "mañana" or "el lunes". */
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

function addDays(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

/**
 * The next day the clinic opens, when it will not open again today -- so a
 * person handed a conversation now cannot answer it before then. Null while
 * it is open or opens later today, and when it has no opening hours at all
 * (unknown, not closed).
 */
export function teamAnswersOn(now: Date, timeZone: string | null | undefined, hours: BusinessHours | null | undefined): TeamBackOn | null {
  if (!hours || !DAY_KEYS.some((day) => hours[day]?.length)) return null
  const zone = timeZone || DEFAULT_CLINIC_TIMEZONE
  const today = clinicDateOf(now, zone)
  const { hour, minute } = wallClock(now, zone)
  const mins = hour * 60 + minute
  if ((hours[DAY_KEYS[weekdayOf(today)]!] ?? []).some(([, end]) => mins < minutesOf(end))) return null
  for (let ahead = 1; ahead <= 7; ahead++) {
    const date = addDays(today, ahead)
    const weekday = weekdayOf(date)
    if (!(hours[DAY_KEYS[weekday]!] ?? []).length) continue
    return ahead === 1
      ? { date, spanish: 'mañana', english: 'tomorrow' }
      : { date, spanish: `el ${WEEKDAYS_ES[weekday]}`, english: `on ${WEEKDAYS_EN[weekday]}` }
  }
  return null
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
