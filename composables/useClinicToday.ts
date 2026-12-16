import { clinicToday } from '../utils/clinicClock'

// Today at the account's clinic, as YYYY-MM-DD, for a screen that has no
// clinic of its own in hand: the zone useAccountTimeZone() reads (its first
// live clinic's), Madrid until that has loaded. A screen that knows which
// clinic it is showing passes that clinic's zone to clinicToday() instead.
//
// Read again whenever the zone changes, not at midnight: a screen left open
// overnight keeps yesterday until it is reloaded, as it did before.
export function useClinicToday() {
  const { timeZone } = useAccountTimeZone()
  return computed(() => clinicToday(timeZone.value))
}
