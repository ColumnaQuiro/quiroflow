import { describe, it, expect } from 'vitest'
import { bookingSlotsForDay, busyForCapacity, visitsWithFirstVisitTail, type TypedBusyRange } from '../../utils/bookingSlots'
import { receptionistSlotGroups, type SlotAppointment } from '../../utils/receptionistSlots'

// team_members.appointments_at_once and appointment_types.capacity_units
// (20261224101500_practitioner_capacity.sql): how much a practitioner can
// have on at once, across types. appointment_slot_taken decides the same in
// the database.
const at = (time: string) => `2027-01-11T${time}:00.000Z`
const visit = (from: string, to: string, typeId = 'adjustment', units: number | null = 1): TypedBusyRange => ({ starts_at: at(from), ends_at: at(to), typeId, units })
const first = { id: 'first', placesPerSlot: 1, capacityUnits: 3 }
const adjustment = { id: 'adjustment', placesPerSlot: 1, capacityUnits: 1 }
const hours = { mon: [['09:00', '12:00']], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>
const starts = (busy: ReturnType<typeof busyForCapacity>, durationMinutes = 45) =>
  bookingSlotsForDay({ date: '2027-01-11', timeZone: 'UTC', clinicHours: hours, practitionerHours: null, durationMinutes, busy, notBefore: new Date('2020-01-01T00:00:00Z') }).map((d) => d.toISOString().slice(11, 16))

describe('A practitioner with a capacity', () => {
  it('takes a first visit beside two adjustments, not beside three', () => {
    const two = [visit('09:00', '09:15'), visit('09:00', '09:15')]
    expect(starts(busyForCapacity(two, first, 5))).toContain('09:00')
    expect(starts(busyForCapacity([...two, visit('09:00', '09:15')], first, 5))).not.toContain('09:00')
  })

  it('counts what is on at one moment, not everything the visit touches', () => {
    // Two at 09:00 and two at 09:30: never more than two at once.
    const visits = [visit('09:00', '09:15'), visit('09:00', '09:15'), visit('09:30', '09:45'), visit('09:30', '09:45')]
    expect(starts(busyForCapacity(visits, first, 5))).toContain('09:00')
  })

  it('never puts two first visits together', () => {
    expect(starts(busyForCapacity([visit('09:00', '09:45', 'first', 3)], first, 5))).not.toContain('09:00')
  })

  it('mixes types and starts, up to the capacity', () => {
    const visits = [visit('09:00', '09:15', 'other'), visit('09:00', '09:15')]
    expect(starts(busyForCapacity(visits, adjustment, 5), 15)).toContain('09:00')
    expect(starts(busyForCapacity(visits, adjustment, 2), 15)).not.toContain('09:00')
  })

  it("keeps a type's own places as the most of it at once", () => {
    const visits = [visit('09:00', '09:15'), visit('09:00', '09:15')]
    expect(starts(busyForCapacity(visits, { ...adjustment, placesPerSlot: 2 }, 5), 15)).not.toContain('09:00')
    expect(starts(busyForCapacity(visits, { ...adjustment, placesPerSlot: 3 }, 5), 15)).toContain('09:00')
  })

  it('fills a group past the capacity, and lets nothing else in beside it', () => {
    const talk = Array.from({ length: 6 }, () => visit('09:00', '10:00', 'talk'))
    expect(starts(busyForCapacity(talk, { id: 'talk', placesPerSlot: 15 }, 5), 60)).toContain('09:00')
    expect(starts(busyForCapacity(talk, adjustment, 5), 15)).not.toContain('09:00')
  })

  it('shares nothing with time that says no units: a hold, a class', () => {
    expect(starts(busyForCapacity([visit('09:00', '09:45', 'x', null)], adjustment, 25), 15)).not.toContain('09:00')
  })

  it('still takes a first visit in the last minutes of another visit', () => {
    const long = visitsWithFirstVisitTail([visit('09:00', '09:45', 'first', 3)], { stage: 'first_visit' }, 15)
    const slots = starts(busyForCapacity(long, first, 5))
    expect(slots).toContain('09:30')
    expect(slots).not.toContain('09:00')
  })

  it('leaves an empty hour free even for a type larger than the capacity', () => {
    expect(starts(busyForCapacity([], { ...first, capacityUnits: 9 }, 5))).toContain('09:00')
  })
})

describe('What the receptionist offers with a capacity', () => {
  const offered = (appointmentsAtOnce: number | null, appointments: SlotAppointment[], blocks: { starts_at: string; ends_at: string }[] = []) =>
    receptionistSlotGroups({
      now: new Date('2027-01-10T10:00:00Z'),
      clinics: [{ id: 'c', name: 'Centro', timeZone: 'UTC', businessHours: hours }],
      practitioners: [{ id: 'p', businessHours: null, clinicIds: ['c'], appointmentsAtOnce }],
      types: [{ id: 'first', name: 'Primera visita', durationMinutes: 45, capacityUnits: 3, onlineWindows: { all: { ...hours, mon: [['09:00', '09:45']] } } }],
      appointments,
      blocks: blocks.map((b) => ({ ...b, clinicId: 'c', practitionerId: 'p' })),
      bookingWindowDays: 3,
      minimumNoticeMinutes: 0,
    })!.groups[0]!.days.flatMap((d) => d.times)
  const adjustments = [{ ...visit('09:00', '09:15'), practitionerId: 'p' }, { ...visit('09:30', '09:45'), practitionerId: 'p' }]

  it('offers the time over adjustments, and only with a capacity', () => {
    expect(offered(5, adjustments)).toEqual(['09:00'])
    expect(offered(null, adjustments)).toEqual([])
  })

  it('never offers blocked time, or time held for somebody else', () => {
    expect(offered(5, [], [{ starts_at: at('09:30'), ends_at: at('10:00') }])).toEqual([])
    expect(offered(5, [{ practitionerId: 'p', starts_at: at('09:00'), ends_at: at('09:45') }])).toEqual([])
  })
})
