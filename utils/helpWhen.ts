import { clockHourOptions } from './regionalClock'
import { uiLocaleTag, type UiLanguage } from './uiLanguage'

// Dates in the help panel, the way its list of conversations is grouped.
type T = (en: string, es: string) => string

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
export function helpDaysAgo(iso: string, now = new Date()): number {
  return Math.round((day(now) - day(new Date(iso))) / 86400_000)
}

export function helpClock(iso: string, lang: UiLanguage): string {
  return new Date(iso).toLocaleTimeString(uiLocaleTag(lang), { ...clockHourOptions(), minute: '2-digit' })
}

/** "21 dic", with the year only when it is not this one. */
export function helpDay(iso: string, lang: UiLanguage, now = new Date()): string {
  const d = new Date(iso)
  return d.toLocaleDateString(uiLocaleTag(lang), { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}

/** The hour today, "Ayer", then the date. */
export function helpWhen(iso: string, t: T, lang: UiLanguage, now = new Date()): string {
  const ago = helpDaysAgo(iso, now)
  return ago <= 0 ? helpClock(iso, lang) : ago === 1 ? t('Yesterday', 'Ayer') : helpDay(iso, lang, now)
}
