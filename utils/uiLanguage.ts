// Which language the interface speaks to a visitor who has not chosen one,
// judged from their browser's language.
//
// Two views of the same thing, and they have to agree. The client asks
// navigator.languages (plugins/lang.client.ts); the server, rendering the
// page before any of that runs, only has the Accept-Language header the
// browser builds from that same list. If the two disagree, the page is
// rendered in one language and switches to the other as it hydrates -- which
// is what a Spanish-speaking patient opening a booking or portal link saw on
// every first visit, when the server simply assumed English.
//
// English and Spanish are written at every call site, as t('English',
// 'Español'); Portuguese (Brazil) and German come from the catalogs in
// i18n/, keyed by the English (utils/uiCatalog.ts).
import { moneyCurrency, type AccountRegion } from './money'

export const UI_LANGUAGES = [
  { value: 'es', label: 'Español', short: 'ES', flag: 'ES', locale: 'es-ES' },
  { value: 'en', label: 'English', short: 'EN', flag: 'GB', locale: 'en-GB' },
  { value: 'pt', label: 'Português', short: 'PT', flag: 'BR', locale: 'pt-BR' },
  { value: 'de', label: 'Deutsch', short: 'DE', flag: 'DE', locale: 'de-DE' },
] as const

export type UiLanguage = (typeof UI_LANGUAGES)[number]['value']

export function isUiLanguage(value: unknown): value is UiLanguage {
  return UI_LANGUAGES.some((l) => l.value === value)
}

// The BCP 47 tag dates and numbers are formatted with in this language --
// and in this region: a clinic in the United States (accounts.region) reads
// English as en-US and Spanish as es-US, which is what puts its dates month
// first and its times on a 12-hour clock ("12/17/2026", "2:30 PM"). The
// region is the screen's (screenRegion) unless the caller, a server writing
// for one account, says which.
export function uiLocaleTag(lang: UiLanguage, region: AccountRegion = screenRegion()): string {
  return regionalLocale(UI_LANGUAGES.find((l) => l.value === lang)?.locale ?? 'en-GB', region)
}

/** The region of the account on screen: the United States when its money is in dollars, else Europe. */
export function screenRegion(): AccountRegion {
  return moneyCurrency() === 'USD' ? 'us' : 'eu'
}

/**
 * A locale tag as the region writes it: en-GB / es-ES become en-US / es-US
 * in the United States, so t('en-GB', 'es-ES') -- how most screens pick a
 * locale -- needs only wrapping: regionalLocale(t('en-GB', 'es-ES')).
 */
export function regionalLocale(tag: string, region: AccountRegion = screenRegion()): string {
  if (region !== 'us') return tag
  if (tag.startsWith('en')) return 'en-US'
  if (tag.startsWith('es')) return 'es-US'
  return tag
}

/** Whether times are written on a 12-hour clock: in the United States, yes. */
export function uses12HourClock(region: AccountRegion = screenRegion()): boolean {
  return region === 'us'
}

/**
 * The hourCycle option for Intl in place of a fixed hour12: false or
 * hourCycle: 'h23' -- which is right for Spain and wrong for the US.
 * Only for times people read; a time parsed back by code stays 'h23'.
 */
export function clockCycle(region: AccountRegion = screenRegion()): 'h12' | 'h23' {
  return uses12HourClock(region) ? 'h12' : 'h23'
}

/**
 * A wall-clock "HH:MM" (or "HH:MM:SS") as it is read: unchanged in Europe,
 * "2:30 PM" in the United States. For the times code builds by hand -- the
 * calendar's hour labels, a slot's "10:00–10:30" -- rather than through Intl.
 */
export function clockLabel(hhmm: string, region: AccountRegion = screenRegion()): string {
  if (!uses12HourClock(region)) return hhmm
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm)
  if (!m) return hhmm
  const h = Number(m[1]) % 24
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`
}

// One letter per weekday, Monday first, for a week strip.
export function weekdayInitials(lang: UiLanguage): string {
  return { en: 'MTWTFSS', es: 'LMXJVSD', pt: 'STQQSSD', de: 'MDMDFSS' }[lang]
}

// The interface language for a browser or phone language tag: Spanish for
// es, es-ES, es-419..., Portuguese for any pt (Portugal's included -- pt-BR is
// what there is, and closer than English), German for any de; English for
// anything else.
//
// Catalan, Galician and Basque are Spanish here. Everyone with a phone in
// one of them reads Spanish, and the clinics they visit write in it. They
// used to fall through to English, which a patient opening a form felt as
// worse than a wrong button: the page said lang="en" over Spanish text, and
// Chrome, translating "from English" into Catalan, left the Spanish words as
// they were -- half Spanish, half Catalan, spellings that are neither.
const SPANISH_TOO = ['ca', 'gl', 'eu']

export function languageOfTag(tag: string | null | undefined): UiLanguage {
  const primary = (tag ?? '').trim().toLowerCase().split(/[-_]/)[0]
  if (SPANISH_TOO.includes(primary)) return 'es'
  return primary === 'es' || primary === 'pt' || primary === 'de' ? primary : 'en'
}

// The browser's first choice from an Accept-Language header -- the server's
// view of navigator.languages[0]. Browsers list it first with no q-value, but
// the header allows any order, so this takes the highest q and, among equals,
// the earliest. A tag with q=0 is one the browser refuses, and `*` names no
// language at all; neither counts. Nothing usable means English, which is
// also what languageOfTag says for an empty navigator.languages.
export function languageFromAcceptLanguage(header: string | null | undefined): UiLanguage {
  let best: { tag: string; q: number } | null = null
  for (const part of (header ?? '').split(',')) {
    const [rawTag, ...params] = part.trim().split(';')
    const tag = rawTag.trim()
    if (!tag || tag === '*') continue
    const qParam = params.map((p) => p.trim()).find((p) => p.toLowerCase().startsWith('q='))
    const q = qParam ? Number(qParam.slice(2)) : 1
    if (!(q > 0)) continue
    if (!best || q > best.q) best = { tag, q }
  }
  return languageOfTag(best?.tag)
}
