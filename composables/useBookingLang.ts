import { countriesIn } from '../utils/countries'
import { BOOKING_LOCALES, type BookingLanguage } from '~/utils/bookingLanguage'
import type { AccountRegion } from '~/utils/money'

// The public booking page's language, shared with the components it renders
// (BookingSummary, booking/Payment). Not useLang()/useT(): those are the staff
// member's English/Spanish preference, and this page is the patient's, in
// three languages.
//
// Every string is written out in all three at its own call site, the way
// useT() keeps English and Spanish together:
//
//   say({ es: 'Reservar cita', en: 'Book appointment', fr: 'Prendre rendez-vous' })
//
// useState, so the language the server rendered in reaches the client in the
// payload and hydration agrees with the HTML. pages/book/[slug].vue decides it.
//
// The page is the clinic's, not a signed-in account's, so the region its dates
// and times are written in (a US clinic: "12/17/2026", "2:30 PM") is the
// clinic's (accounts.region, from its booking policy), which the page sets as
// `region`. `dateLocale` is for dates and times; `locale` stays as it was for
// the amounts.
export function useBookingLang() {
  const lang = useState<BookingLanguage>('booking-lang', () => 'es')
  const region = useState<AccountRegion>('booking-region', () => 'eu')
  const locale = computed(() => BOOKING_LOCALES[lang.value])
  const dateLocale = computed(() => regionalLocale(BOOKING_LOCALES[lang.value], region.value))
  const countries = computed(() => countriesIn(dateLocale.value))
  function say(text: Record<BookingLanguage, string>) {
    return text[lang.value]
  }
  return { lang, locale, dateLocale, countries, region, say }
}
