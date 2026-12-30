import { regionalLocale } from './uiLanguage'
import { clockHourOptions } from './regionalClock'
import type { AccountRegion } from './money'

// The date and time a WhatsApp template's {{n}} slots carry, written in the
// language of the template variant being sent. They were always Spanish, so
// an English variant read "booked for 9 de octubre de 2026 at 17:30".
//
// Meta names languages its own way (es, en, en_US, fr, pt_BR); Intl wants a
// hyphen. A bare "en" is British English rather than Intl's US default: the
// clinics are in Spain, and "9 October 2026, 17:30" is what an English
// speaker there expects. Anything Intl does not recognise falls back to
// Spanish, as every send did before.
//
// A clinic in the United States (accounts.region) writes them the US way:
// "December 17, 2026" and "2:30 PM", in English or in Spanish (es-US). The
// region is the account's, passed by the server; Europe when left out.
function localeFor(language: string): string {
  const tag = language.replace('_', '-')
  if (tag === 'en') return 'en-GB'
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([tag]).length > 0 ? tag : 'es-ES'
  } catch {
    return 'es-ES'
  }
}

// Intl writes "martes, 12 de enero"; in the middle of a sentence ("el martes
// 12 de enero a las 10:30") Spanish, Catalan and British English take no comma.
function weekdayFirst(text: string, locale: string): string {
  return /^(es|ca|en-GB)/.test(locale) ? text.replace(',', '') : text
}

export function templateDateParts(startsAt: string, language: string, timeZone: string, region: AccountRegion = 'eu'): { date: string; weekdayDate: string; time: string } {
  const start = new Date(startsAt)
  const locale = regionalLocale(localeFor(language), region)
  return {
    date: start.toLocaleString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone }),
    // "martes 12 de enero": no year, which a visit days away does not need.
    weekdayDate: weekdayFirst(start.toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone }), locale),
    // 24-hour in Europe, as the Spanish templates have always read
    // ("a las {{3}}h"), even in an en_US variant, which would otherwise say
    // "05:30 PM"; "5:30 PM" for a clinic in the United States.
    time: start.toLocaleString(locale, { ...clockHourOptions(region), minute: '2-digit', timeZone }),
  }
}
