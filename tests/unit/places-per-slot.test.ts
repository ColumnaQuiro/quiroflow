import { describe, it, expect } from 'vitest'
import { bookingSlotsForDay, busyForType } from '../../utils/bookingSlots'
import { receptionistSlotGroups } from '../../utils/receptionistSlots'

// appointment_types.places_per_slot (20261202164523_places_per_slot.sql): a type
// several patients book at the same start with the same practitioner -- an
// information session for eight. Its own visits at a start with a place left
// are joined there; everything else overlapping still clashes, as
// appointment_slot_taken decides it in the database.
describe('Places per slot', () => {
  const evenings = { mon: [['18:00', '21:00']], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>
  const longAgo = new Date('2020-01-01T00:00:00Z')
  const base = { date: '2026-12-07', timeZone: 'Europe/Madrid', clinicHours: evenings, practitionerHours: null, durationMinutes: 60, notBefore: longAgo }
  // Monday 7 Dec 2026, Madrid in winter (UTC+1): 19:00 there is 18:00Z.
  const at19 = { starts_at: '2026-12-07T18:00:00.000Z', ends_at: '2026-12-07T19:00:00.000Z' }
  const iso = (d: Date[]) => d.map((x) => x.toISOString())
  const session = { id: 'session', placesPerSlot: 3 }
  const adjustment = { id: 'adjustment' }

  it('offers a start again while it has places', () => {
    const busy = busyForType([{ ...at19, typeId: 'session' }, { ...at19, typeId: 'session' }], session)
    expect(iso(bookingSlotsForDay({ ...base, busy }))).toEqual(['2026-12-07T17:00:00.000Z', '2026-12-07T18:00:00.000Z', '2026-12-07T19:00:00.000Z'])
  })

  it('stops offering it once every place is taken', () => {
    const busy = busyForType([1, 2, 3].map(() => ({ ...at19, typeId: 'session' })), session)
    expect(iso(bookingSlotsForDay({ ...base, busy }))).not.toContain('2026-12-07T18:00:00.000Z')
  })

  it('is still busy for another type, and for a type with one place', () => {
    const busy = [{ ...at19, typeId: 'session' }]
    expect(iso(bookingSlotsForDay({ ...base, busy: busyForType(busy, adjustment) }))).not.toContain('2026-12-07T18:00:00.000Z')
    expect(busyForType(busy, { id: 'session', placesPerSlot: 1 })).toBe(busy)
  })

  it('does not let another start of the same type overlap it', () => {
    const busy = busyForType([{ ...at19, typeId: 'session' }], session)
    // Stepped by 30 minutes: 19:30 overlaps the 19:00 session without starting with it.
    const slots = iso(bookingSlotsForDay({ ...base, durationMinutes: 30, busy }))
    expect(slots).toContain('2026-12-07T18:00:00.000Z')
    expect(slots).not.toContain('2026-12-07T18:30:00.000Z')
  })

  it('is what the receptionist offers too', () => {
    const availability = receptionistSlotGroups({
      now: new Date('2026-12-06T10:00:00Z'),
      clinics: [{ id: 'c', name: 'Centro', timeZone: 'Europe/Madrid', businessHours: evenings }],
      practitioners: [{ id: 'p', businessHours: null, clinicIds: ['c'] }],
      types: [
        { id: 'session', name: 'Sesión informativa', durationMinutes: 60, placesPerSlot: 3 },
        { id: 'adjustment', name: 'Ajuste', durationMinutes: 60 },
      ],
      appointments: [{ ...at19, practitionerId: 'p', typeId: 'session' }],
      blocks: [],
      bookingWindowDays: 3,
      minimumNoticeMinutes: 0,
    })
    const times = (name: string) => availability?.groups.find((g) => g.types.some((t) => t.name === name))?.days.find((d) => d.date === '2026-12-07')?.times ?? []
    expect(times('Sesión informativa')).toContain('19:00')
    expect(times('Ajuste')).not.toContain('19:00')
    expect(times('Ajuste')).toContain('18:00')
  })
})
