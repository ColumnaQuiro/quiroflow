import type { AccountRegion } from './money'
import { screenRegion, uses12HourClock } from './uiLanguage'

// What somebody types into a time field, as "HH:MM".
//
// The fields were <input type="time">, which a browser draws in its OWN
// language whatever language the page is in: an owner signing up in Spanish
// with Chrome in English was asked for the clinic's hours as "09:00 AM", and
// typing 13 there gives 1 AM. UiTimeInput is a text field instead, on the
// clock the rest of the app uses (clockLabel).

const TYPED = /^(\d{1,2})(?:\s*[:.,h]\s*(\d{2})?)?\s*(?:h|([ap])\.?\s?m?\.?)?$/i
const DIGITS = /^(\d{1,2})(\d{2})\s*(?:([ap])\.?\s?m?\.?)?$/i

/**
 * "9", "930", "9.30", "9h30", "15:00" and "3:30 pm" as "HH:MM"; '' for an
 * empty field; null for anything that is not a time.
 *
 * On a 12-hour clock an hour with neither AM nor PM is read as the one a
 * clinic means: 12 to 6 in the afternoon, 7 to 11 in the morning. A leading
 * zero ("02:30") is the 24-hour way of writing it, and is taken as it is.
 */
export function parseTypedTime(text: string, region: AccountRegion = screenRegion()): string | null {
  const typed = text.trim()
  if (!typed) return ''
  const m = DIGITS.exec(typed) ?? TYPED.exec(typed)
  if (!m) return null
  let hour = Number(m[1])
  const minute = Number(m[2] ?? 0)
  const half = m[3]?.toLowerCase()
  if (half) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (half === 'p' ? 12 : 0)
  } else if (uses12HourClock(region) && !typed.startsWith('0') && hour >= 1 && hour <= 6) {
    hour += 12
  }
  if (hour > 23 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** Whether what is typed so far is a whole time, not one still being typed ("1", "15:3"). */
export function isWholeTypedTime(text: string): boolean {
  return /^(\d{1,2}[:.,h]\d{2}|\d{4})(\s*[ap]\.?\s?m\.?)?$/i.test(text.trim())
}

/** A time moved by some minutes, kept within the day: what the arrow keys do. */
export function shiftTime(hhmm: string, minutes: number): string {
  const [h, m] = (/^\d{2}:\d{2}/.test(hhmm) ? hhmm : '09:00').split(':').map(Number)
  const total = Math.min(23 * 60 + 59, Math.max(0, h! * 60 + m! + minutes))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
