import { describe, it, expect } from 'vitest'
import { hasBusinessHoursConfigured, likeWeekdayOn, practitionerWindowsForDay, withDayHours, type BusinessHours } from '../../utils/businessHours'
import { bookingSlotsForDay, bookingWindowsFor, clinicTimeLabel } from '../../utils/bookingSlots'
import { onlineBookingBands, type BookingWindowType } from '../../utils/calendarBookingWindows'

// A one-off day opened "like a Thursday" (shift_days.like_weekday,
// 20261221115204): the Wednesday a clinic works because Christmas moved the
// week takes a Thursday's special slots -- the times its appointment types are
// offered online -- instead of a Wednesday's, which it never had.
describe('A one-off day like another weekday', () => {
  // Monday to Friday except Wednesday; the clinic never opens on Wednesdays.
  const week: BusinessHours = { mon: [['09:00', '14:00']], tue: [['09:00', '14:00']], wed: [], thu: [['09:00', '14:00']], fri: [['09:00', '14:00']], sat: [], sun: [] }
  const wed = '2026-12-23'
  const firstVisits = { all: { thu: [['09:00', '09:30'], ['12:00', '13:00']] as [string, string][], wed: [] as [string, string][] } }

  it('files the weekday beside the date, where no hours lookup can land on it', () => {
    const hours = withDayHours(week, [{ day: wed, ranges: [['09:00', '14:00']], like_weekday: 'thu' }])
    expect(likeWeekdayOn(hours, wed)).toBe('thu')
    expect(likeWeekdayOn(hours, '2026-12-24')).toBeUndefined()
    expect(practitionerWindowsForDay([], hours, 'wed', wed)).toEqual([['09:00', '14:00']])
    // Somebody with no week of their own still has none.
    expect(hasBusinessHoursConfigured(withDayHours(null, [{ day: wed, ranges: [['09:00', '14:00']], like_weekday: 'thu' }]))).toBe(false)
  })

  it('means nothing on a day off, or with a weekday that is not one', () => {
    expect(likeWeekdayOn(withDayHours(week, [{ day: wed, ranges: [], like_weekday: 'thu' }]), wed)).toBeUndefined()
    expect(likeWeekdayOn(withDayHours(week, [{ day: wed, ranges: [['09:00', '14:00']], like_weekday: 'jueves' }]), wed)).toBeUndefined()
    expect(likeWeekdayOn(withDayHours(week, [{ day: wed, ranges: [['09:00', '14:00']] }]), wed)).toBeUndefined()
  })

  it("offers a Thursday's special slots online that day", () => {
    const opened = withDayHours(week, [{ day: wed, ranges: [['09:00', '14:00']] }])
    const like = withDayHours(week, [{ day: wed, ranges: [['09:00', '14:00']], like_weekday: 'thu' }])
    const type = { windows: firstVisits, practitionerId: 'p1' }
    // Opened as itself: the day is open, but a Wednesday has no first visits.
    expect(bookingWindowsFor(wed, null, opened, type)).toEqual([])
    expect(bookingWindowsFor(wed, null, like, type)).toEqual([['09:00', '09:30'], ['12:00', '13:00']])
    const base = { date: wed, timeZone: 'Europe/Madrid', clinicHours: null, durationMinutes: 30, busy: [], notBefore: new Date('2020-01-01T00:00:00Z') }
    expect(bookingSlotsForDay({ ...base, practitionerHours: like, type }).map((at) => clinicTimeLabel(at, 'Europe/Madrid'))).toEqual(['09:00', '12:00', '12:30'])
  })

  it('still only inside the hours worked that day', () => {
    const afternoon = withDayHours(week, [{ day: wed, ranges: [['12:30', '14:00']], like_weekday: 'thu' }])
    expect(bookingWindowsFor(wed, null, afternoon, { windows: firstVisits, practitionerId: 'p1' })).toEqual([['12:30', '13:00']])
  })

  it('tints those slots on the calendar', () => {
    const type: BookingWindowType = { id: 'first', name: 'Primera Consulta', color: '#8b5cf6', online_booking_enabled: true, online_booking_windows: firstVisits }
    expect(onlineBookingBands([type], 'wed', [{ id: 'p1', working: [['09:00', '14:00']] }])).toEqual([])
    expect(onlineBookingBands([type], 'wed', [{ id: 'p1', working: [['09:00', '14:00']], typeDay: 'thu' }]).map((b) => [b.from, b.to])).toEqual([
      ['09:00', '09:30'],
      ['12:00', '13:00'],
    ])
  })
})
