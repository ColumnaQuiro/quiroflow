import { describe, it, expect } from 'vitest'
import { checkoutDayTimes, fitsWorkingWindows } from '../../utils/freeSlots'

// The times the checkout's "Próxima cita" offers on a day
// (components/calendar/CheckoutDialog.vue). It used to search the calendar's
// visible hours, 08:00-21:00, so a clinic open 10-14 and 16-20 was offered
// times when nobody was there.
describe('checkout next-visit times', () => {
  const day = new Date(2027, 0, 11) // a Monday, local midnight
  const hhmm = (ms: number[]) => ms.map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
  const at = (h: number, m = 0) => new Date(2027, 0, 11, h, m)
  const base = {
    day,
    durationMin: 30,
    stepMin: 15,
    dayStartHour: 8,
    dayEndHour: 21,
    busy: [],
    now: new Date(2026, 0, 1).getTime(),
    max: 5,
  }
  const split: [string, string][] = [['10:00', '14:00'], ['16:00', '20:00']]

  it("offers only times inside the practitioner's hours", () => {
    // The visit was at 09:00, before they open: the nearest times are in the
    // morning window, none at 08:00-09:45 or over lunch.
    const times = hhmm(checkoutDayTimes({ ...base, windows: split, anchorMin: 9 * 60 }))
    expect(times).toEqual(['10:00', '10:30', '11:00', '11:30', '12:00'])
  })

  it('keeps the whole visit inside a window, not just its start', () => {
    const times = checkoutDayTimes({ ...base, windows: split, anchorMin: 14 * 60, stepMin: 15, durationMin: 30, max: 20 })
    expect(times.every((m) => (m >= 600 && m + 30 <= 840) || (m >= 960 && m + 30 <= 1200))).toBe(true)
    // 13:30 ends at 14:00 and fits; 13:45 would run into lunch.
    expect(fitsWorkingWindows(at(13, 30), 30, split)).toBe(true)
    expect(fitsWorkingWindows(at(13, 45), 30, split)).toBe(false)
  })

  it('offers hours outside the visible ones when the practitioner works them', () => {
    const times = hhmm(checkoutDayTimes({ ...base, windows: [['07:00', '09:00']], anchorMin: 7 * 60, max: 3 }))
    expect(times).toEqual(['07:00', '07:30', '08:00'])
  })

  it('falls back to the visible hours when no hours are configured', () => {
    const times = hhmm(checkoutDayTimes({ ...base, windows: null, anchorMin: 20 * 60 + 30, max: 2 }))
    expect(times).toEqual(['20:00', '20:30'])
    expect(fitsWorkingWindows(at(21), 30, null)).toBe(true)
  })

  it('offers nothing on a day off, unless the desk picked a time on the calendar', () => {
    expect(checkoutDayTimes({ ...base, windows: [], anchorMin: 600 })).toEqual([])
    expect(hhmm(checkoutDayTimes({ ...base, windows: [], anchorMin: 600, picked: at(18) }))).toEqual(['18:00'])
  })

  it('keeps every time picked on the day, even more than fit, and never swaps one out', () => {
    const picked = [at(18), at(19), at(12)]
    const times = hhmm(checkoutDayTimes({ ...base, windows: split, anchorMin: 600, max: 2, picked, plan: at(17) }))
    expect(times).toEqual(expect.arrayContaining(['12:00', '18:00', '19:00']))
    // Another day's picks are not this day's.
    const other = new Date(at(18))
    other.setDate(other.getDate() + 1)
    expect(checkoutDayTimes({ ...base, windows: [], anchorMin: 600, picked: [other] })).toEqual([])
  })

  it("drops the plan's time when it is outside the hours, keeps it inside", () => {
    expect(hhmm(checkoutDayTimes({ ...base, windows: split, anchorMin: 600, max: 1, plan: at(15) }))).toEqual(['10:00'])
    expect(hhmm(checkoutDayTimes({ ...base, windows: split, anchorMin: 600, max: 1, plan: at(17) }))).toEqual(['17:00'])
  })

  it("still shows the visit's own time when it is taken, and skips other busy times", () => {
    const busy = [{ start: at(10).getTime(), end: at(11).getTime() }]
    const times = hhmm(checkoutDayTimes({ ...base, windows: split, anchorMin: 600, busy, max: 3 }))
    expect(times).toEqual(['10:00', '11:00', '11:30'])
  })
})
