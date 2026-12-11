import { describe, it, expect } from 'vitest'
import { bookingSlotsForDay, visitsWithFirstVisitTail } from '../../utils/bookingSlots'
import { receptionistSlotGroups } from '../../utils/receptionistSlots'

// team_members.first_visit_overlap_minutes (20261210183222_first_visit_in_last_minutes.sql):
// a practitioner who starts a first visit while finishing the visit before
// it. A first visit with them may start in the last N minutes of any other
// visit of theirs, whatever its type; nothing else changes, as
// appointment_slot_taken decides it in the database.
describe('First visit in the last minutes of another visit', () => {
  const evenings = { mon: [['17:00', '20:00']], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>
  const longAgo = new Date('2020-01-01T00:00:00Z')
  const base = { date: '2026-12-07', timeZone: 'Europe/Madrid', clinicHours: evenings, practitionerHours: null, durationMinutes: 60, notBefore: longAgo }
  const firstVisit = { stage: 'first_visit' }
  const iso = (d: Date[]) => d.map((x) => x.toISOString())
  // Monday 7 Dec 2026, Madrid in winter (UTC+1): 18:00 there is 17:00Z.
  const adjustment = { starts_at: '2026-12-07T17:00:00.000Z', ends_at: '2026-12-07T17:15:00.000Z' }
  const review = { starts_at: '2026-12-07T16:30:00.000Z', ends_at: '2026-12-07T17:15:00.000Z' }

  it('offers a first visit at the start of a 15-minute adjustment', () => {
    const busy = visitsWithFirstVisitTail([adjustment], firstVisit, 15)
    expect(iso(bookingSlotsForDay({ ...base, busy }))).toContain('2026-12-07T17:00:00.000Z')
  })

  it('offers it in the last 15 minutes of a longer visit of any type', () => {
    const busy = visitsWithFirstVisitTail([review], firstVisit, 15)
    const slots = iso(bookingSlotsForDay({ ...base, busy }))
    // 18:00 (17:00Z), the review's last quarter hour; never 17:30, its middle.
    expect(slots).toContain('2026-12-07T17:00:00.000Z')
    expect(slots).not.toContain('2026-12-07T16:30:00.000Z')
    expect(slots).not.toContain('2026-12-07T16:45:00.000Z')
  })

  it('never lets the first visit run over the start of the next visit', () => {
    // A visit at 18:30: an hour from 18:00 would cover it.
    const next = { starts_at: '2026-12-07T17:30:00.000Z', ends_at: '2026-12-07T18:00:00.000Z' }
    const busy = visitsWithFirstVisitTail([adjustment, next], firstVisit, 15)
    expect(iso(bookingSlotsForDay({ ...base, busy }))).not.toContain('2026-12-07T17:00:00.000Z')
  })

  it('changes nothing for other types, or with 0 minutes', () => {
    expect(visitsWithFirstVisitTail([adjustment], { stage: 'adjustment' }, 15)).toEqual([adjustment])
    expect(visitsWithFirstVisitTail([adjustment], firstVisit, 0)).toEqual([adjustment])
    expect(iso(bookingSlotsForDay({ ...base, busy: [adjustment] }))).not.toContain('2026-12-07T17:00:00.000Z')
  })

  it('counts a first-visit offer as a first visit', () => {
    expect(visitsWithFirstVisitTail([adjustment], { stage: 'first_visit_offer' }, 15)[0]!.tail_minutes).toBe(15)
  })

  it('is what the receptionist offers, only with that practitioner and only for first visits', () => {
    const availability = receptionistSlotGroups({
      now: new Date('2026-12-06T10:00:00Z'),
      clinics: [{ id: 'c', name: 'Centro', timeZone: 'Europe/Madrid', businessHours: evenings }],
      practitioners: [
        { id: 'n', businessHours: null, clinicIds: ['c'], firstVisitOverlapMinutes: 15 },
        { id: 'j', businessHours: null, clinicIds: ['c'] },
      ],
      types: [
        { id: 'fv', name: 'Primera visita', durationMinutes: 60, stage: 'first_visit' },
        { id: 'adj', name: 'Ajuste', durationMinutes: 60, stage: 'adjustment' },
      ],
      appointments: [
        // Both busy 17:00-18:15; only n takes a first visit at 18:00.
        { starts_at: '2026-12-07T16:00:00.000Z', ends_at: '2026-12-07T17:15:00.000Z', practitionerId: 'n', typeId: 'adj' },
        { starts_at: '2026-12-07T16:00:00.000Z', ends_at: '2026-12-07T17:15:00.000Z', practitionerId: 'j', typeId: 'adj' },
      ],
      blocks: [],
      bookingWindowDays: 3,
      minimumNoticeMinutes: 0,
    })
    const times = (name: string) => availability?.groups.find((g) => g.types.some((t) => t.name === name))?.days.find((d) => d.date === '2026-12-07')?.times ?? []
    expect(times('Primera visita')).toContain('18:00')
    expect(times('Ajuste')).not.toContain('18:00')
  })

  it('does not start a first visit inside blocked time', () => {
    const availability = receptionistSlotGroups({
      now: new Date('2026-12-06T10:00:00Z'),
      clinics: [{ id: 'c', name: 'Centro', timeZone: 'Europe/Madrid', businessHours: evenings }],
      practitioners: [{ id: 'n', businessHours: null, clinicIds: ['c'], firstVisitOverlapMinutes: 15 }],
      types: [{ id: 'fv', name: 'Primera visita', durationMinutes: 60, stage: 'first_visit' }],
      appointments: [],
      blocks: [{ clinicId: 'c', practitionerId: 'n', starts_at: '2026-12-07T16:00:00.000Z', ends_at: '2026-12-07T17:15:00.000Z' }],
      bookingWindowDays: 3,
      minimumNoticeMinutes: 0,
    })
    const day = availability?.groups[0]?.days.find((d) => d.date === '2026-12-07')
    expect(day?.times ?? []).not.toContain('18:00')
  })
})
