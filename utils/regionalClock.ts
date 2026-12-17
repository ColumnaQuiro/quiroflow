// The hour options Intl is given for a time people read, by region: Spain
// writes "09:30" and "17:30" (two digits, 24-hour clock), the United States
// "9:30 AM" and "5:30 PM" (accounts.region). In place of a fixed
// `hour: '2-digit', hour12: false` -- or of `hour: '2-digit'` alone, which in
// en-US gives "09:30 AM" with its leading zero:
//
//   at.toLocaleTimeString(regionalLocale(locale, region), { ...clockHourOptions(region), minute: '2-digit', timeZone })
//
// The region is the screen's unless the caller -- a server writing for one
// account -- says which. Never for a time code reads back ("HH:MM" split on
// the colon, a key, a comparison): those stay 'h23'.
import { screenRegion, uses12HourClock } from './uiLanguage'
import type { AccountRegion } from './money'

export function clockHourOptions(region: AccountRegion = screenRegion()): { hour: 'numeric' | '2-digit'; hourCycle: 'h12' | 'h23' } {
  return uses12HourClock(region) ? { hour: 'numeric', hourCycle: 'h12' } : { hour: '2-digit', hourCycle: 'h23' }
}
