import { describe, it, expect } from 'vitest'
import { bookingPractitionerUnasked, bookingSlotsForDay } from '../../utils/bookingSlots'
import { effectiveDuration } from '../../utils/appointmentOverrides'

// A type that skips choosing a practitioner on the booking page
// (appointment_types.online_bypass_practitioner) offers everybody who does
// it, not the first of them; and each person's times are built with their own
// length for the type (12 Dec 2026).
describe('Booking without asking for a practitioner', () => {
  it('offers everyone when the type skips the choice and several do it', () => {
    expect(bookingPractitionerUnasked(['first', 'second'], true)).toBe('any')
  })

  it('picks the only one there is, skipped or not', () => {
    expect(bookingPractitionerUnasked(['only'], true)).toBe('only')
    expect(bookingPractitionerUnasked(['only'], false)).toBe('only')
  })

  it('leaves the choice to the patient otherwise', () => {
    expect(bookingPractitionerUnasked(['first', 'second'], false)).toBeNull()
    expect(bookingPractitionerUnasked([], true)).toBeNull()
  })

  // Wednesday 16 Dec 2026, Madrid in winter (UTC+1). A practitioner who takes
  // two first-visit offers at one start, 45 minutes each where the type says
  // 60, has one booked at 15:00 and a 15-minute visit at 15:45.
  const afternoons = { mon: [], tue: [], wed: [['15:00', '16:00']], thu: [], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>
  const offer = { starts_at: '2026-12-16T14:00:00.000Z', ends_at: '2026-12-16T14:45:00.000Z', joinable: true }
  const next = { starts_at: '2026-12-16T14:45:00.000Z', ends_at: '2026-12-16T15:00:00.000Z' }
  const day = (durationMinutes: number) =>
    bookingSlotsForDay({
      date: '2026-12-16',
      timeZone: 'Europe/Madrid',
      clinicHours: afternoons,
      practitionerHours: null,
      durationMinutes,
      busy: [offer, next],
      notBefore: new Date('2020-01-01T00:00:00Z'),
    }).map((d) => d.toISOString())
  const overrides = [{ appointment_type_id: 'offer', team_member_id: 'second', duration_minutes: 45, price_cents: null, places_per_slot: 2 }]

  it('joins the booked offer with their own 45 minutes', () => {
    expect(day(effectiveDuration(60, 'offer', 'second', overrides))).toEqual(['2026-12-16T14:00:00.000Z'])
  })

  it('would not with the type’s 60, which runs into the next visit', () => {
    expect(day(effectiveDuration(60, 'offer', '__any__', overrides))).toEqual([])
  })
})
