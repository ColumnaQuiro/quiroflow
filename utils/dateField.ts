import type { AccountRegion } from './money'
import { toDateKey } from './localDates'
import { regionalLocale, screenRegion, uiLocaleTag, weekdayInitials, type UiLanguage } from './uiLanguage'

// What UiDateInput and its calendar show and read. A browser draws
// <input type="date"> in its OWN language, not the page's, exactly as it does
// a time (utils/timeField.ts), so the app in Spanish asked for mm/dd/yyyy.
//
// Values are the native input's: "YYYY-MM-DD" for a day, "YYYY-MM" for a month.

/** Month first, and weeks from Sunday: a US clinic, in the languages that have a US form. */
export function monthFirst(lang: UiLanguage, region: AccountRegion = screenRegion()): boolean {
  return regionalLocale(lang, region).endsWith('-US')
}

const pad = (n: number) => String(n).padStart(2, '0')
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function monthName(month: number, lang: UiLanguage, width: 'long' | 'short' = 'long'): string {
  const name = new Intl.DateTimeFormat(uiLocaleTag(lang), { month: width }).format(new Date(2027, month, 1))
  return capital(name.replace('.', ''))
}

/** "15/01/2027", "15.01.2027" in German, "01/15/2027" in the United States; "Enero 2027" for a month. */
export function dateFieldLabel(value: string, lang: UiLanguage, region: AccountRegion = screenRegion()): string {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(value)
  if (!m) return ''
  const [, year, month, day] = m
  if (!day) return `${monthName(Number(month) - 1, lang)} ${year}`
  if (monthFirst(lang, region)) return `${month}/${day}/${year}`
  return [day, month, year].join(lang === 'de' ? '.' : '/')
}

export function datePlaceholder(lang: UiLanguage, region: AccountRegion = screenRegion()): string {
  const year = lang === 'de' ? 'JJJJ' : lang === 'en' ? 'yyyy' : 'aaaa'
  if (monthFirst(lang, region)) return `mm/dd/${year}`
  return lang === 'de' ? `TT.MM.${year}` : `dd/mm/${year}`
}

function realDay(year: number, month: number, day: number): string | null {
  const d = new Date(year, month - 1, day)
  return year >= 1000 && d.getMonth() === month - 1 && d.getDate() === day ? toDateKey(d) : null
}

// "84" is 1984 and "27" is 2027. A birth date is never ahead of today; any
// other date may be up to twenty years ahead.
function fullYear(typed: string, today: Date, past: boolean): number {
  if (typed.length > 2) return Number(typed)
  const now = today.getFullYear()
  const year = Math.floor(now / 100) * 100 + Number(typed)
  return year > now + (past ? 0 : 20) ? year - 100 : year
}

interface ParseOptions { lang: UiLanguage; region?: AccountRegion; past?: boolean; today?: Date }

/**
 * "15/1/2027", "15-1-27", "15.01.2027", "15012027", "15/1" (this year) and
 * "2027-01-15" as "YYYY-MM-DD"; '' for an empty field; null for anything that
 * is not a date that exists.
 */
export function parseTypedDate(text: string, { lang, region = screenRegion(), past = false, today = new Date() }: ParseOptions): string | null {
  const typed = text.trim()
  if (!typed) return ''
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(typed)
  if (iso) return realDay(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const m = /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(typed) ?? /^(\d{1,2})[\s/.-]+(\d{1,2})(?:[\s/.-]+(\d{4}|\d{2}))?\.?$/.exec(typed)
  if (!m) return null
  const [day, month] = monthFirst(lang, region) ? [m[2], m[1]] : [m[1], m[2]]
  return realDay(m[3] ? fullYear(m[3], today, past) : today.getFullYear(), Number(month), Number(day))
}

/** "12/2026", "2026-12", "diciembre 2026" and "dic 26" as "2026-12"; '' and null as above. */
export function parseTypedMonth(text: string, { lang, past = false, today = new Date() }: ParseOptions): string | null {
  const typed = text.trim().toLowerCase()
  if (!typed) return ''
  const iso = /^(\d{4})-(\d{1,2})$/.exec(typed)
  const m = iso ? [typed, iso[2], iso[1]] : /^([\p{L}]{3,}|\d{1,2})\.?(?:[\s/.-]|de)*(\d{4}|\d{2})$/u.exec(typed)
  if (!m) return null
  let month = Number(m[1])
  if (Number.isNaN(month)) month = Array.from({ length: 12 }, (_, i) => monthName(i, lang).toLowerCase()).findIndex((name) => name.startsWith(m[1]!)) + 1
  if (month < 1 || month > 12) return null
  return `${fullYear(m[2]!, today, past)}-${pad(month)}`
}

/** Whether what is typed so far is a whole date, not one still being typed ("15/01/20"). */
export function isWholeTypedDate(text: string, month = false): boolean {
  const typed = text.trim()
  if (month) return /^(\d{4}-\d{2}|\d{1,2}[/.-]\d{4})$/.test(typed)
  return /^(\d{4}-\d{2}-\d{2}|\d{8}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})$/.test(typed)
}

/** The weekday initials over the calendar, in the order its columns run. */
export function calendarWeekdays(lang: UiLanguage): string[] {
  const initials = [...weekdayInitials(lang)]
  return monthFirst(lang) ? [initials[6]!, ...initials.slice(0, 6)] : initials
}

/** The six weeks a month is drawn in. */
export function calendarDays(year: number, month: number, sundayFirst: boolean): Date[] {
  const lead = (new Date(year, month, 1).getDay() + (sundayFirst ? 0 : 6)) % 7
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - lead + i))
}
