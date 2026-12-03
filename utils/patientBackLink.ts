// Where the patient record's back arrow goes.
//
// It always went to /patients. Opened from an appointment in the calendar
// ("Ficha"), that dropped the receptionist on the patient list, and the way
// back to the day they were working on was the sidebar and then clicking
// through the weeks again. So the record now goes back where it was opened
// from, when that was the calendar or the patient list, and to /patients
// from anywhere else, as before.
//
// The calendar does not keep its day in the URL (it moves too often, and
// several flows already rewrite its query). It notes the day it was showing
// in sessionStorage as it hands over to a record, and the back link carries
// it as ?date=, which the calendar reads once when it opens.

/** sessionStorage: the day the calendar showed when it last opened a patient record. */
export const CALENDAR_RETURN_DAY_KEY = 'quiroflow-calendar-return-day'

/** sessionStorage, per record: where its back arrow goes, so a tab change or a reload keeps it. */
export const patientBackStorageKey = (patientId: string) => `quiroflow-patient-back:${patientId}`

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A calendar day from ?date=YYYY-MM-DD, as local midnight, or null when it is not one. */
export function calendarDayFromQuery(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const m = DAY.exec(value)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(y, mo - 1, d)
  // new Date(2026, 1, 31) is 3 March: a day that does not exist is refused.
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null
}

/**
 * The back arrow's target given the page before the record (vue-router's
 * history.state.back) and the day the calendar last noted. Null when that
 * page is neither the calendar nor the patient list, which leaves the
 * caller's default. The list keeps its own query, so its search and filters
 * are still there on the way back.
 */
export function patientBackTarget(previous: string | null | undefined, calendarDay: string | null | undefined): string | null {
  if (!previous || !previous.startsWith('/') || previous.startsWith('//')) return null
  const path = previous.split(/[?#]/)[0]
  if (path === '/calendar') return calendarDayFromQuery(calendarDay) ? `/calendar?date=${calendarDay}` : '/calendar'
  if (path === '/patients') return previous
  return null
}

/** Whether a remembered target is still one patientBackTarget could have produced. */
export function isPatientBackTarget(value: string | null | undefined): value is string {
  if (!value) return false
  const day = /^\/calendar\?date=(.+)$/.exec(value)?.[1]
  return patientBackTarget(value, day ?? null) === value
}
