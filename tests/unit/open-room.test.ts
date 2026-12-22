import { describe, it, expect } from 'vitest'
import { dutyDaySlots, dutyStartsOf, foldDuty, mainDutySlots, planDuty, practitionerColumn, practitionerOfColumn, shortHours, type DutySlot } from '../../utils/openRoom'
import { readEveryPage, readOpenRoomTimes } from '../../utils/bookingAvailability'
import { availabilityLists, receptionistBookingSection, receptionistSlotGroups, type ReceptionistSlotQuery } from '../../utils/receptionistSlots'

// «Sala abierta»: types seen by whoever is on duty, booked at the clinic and
// not with a person (utils/openRoom.ts, 20261222131000_open_room.sql).
const slot = (typeId: string, start: number, places: number, taken = 0, more: Partial<DutySlot> = {}): DutySlot => ({ typeId, start, places, taken, freeIds: [], busyIds: [], ...more })
const visit = (key: string, start: number, typeId = 'adj', counts = true) => ({ key, start, end: start + 15, typeId, practitionerId: null, counts }) as any

describe('the «De turno» column', () => {
  it('has a row per place, the booked ones first', () => {
    const plan = planDuty([visit('a', 0), visit('b', 0)], [slot('adj', 0, 6, 2)], ['adj'], 4, 15)
    expect(plan.rowsPerBand).toEqual([6, 0, 0, 0])
    expect(plan.visits.map((v) => v.offset)).toEqual([0, 1])
    expect(plan.free).toHaveLength(4)
    expect(plan.starts[0]).toMatchObject({ places: 6, booked: 2, over: false })
  })

  it('marks what goes over the places, and draws none free', () => {
    const plan = planDuty([visit('a', 0), visit('b', 0)], [slot('adj', 0, 1, 2)], ['adj'], 1, 15)
    expect(plan.free).toHaveLength(0)
    expect(plan.starts[0].over).toBe(true)
    expect(plan.visits.map((v) => v.over)).toEqual([false, true])
  })

  it('counts a visit the screen does not show', () => {
    const plan = planDuty([visit('a', 0)], [slot('adj', 0, 3, 2)], ['adj'], 1, 15)
    expect(plan.starts[0].booked).toBe(2)
    expect(plan.free).toHaveLength(1)
  })

  it('draws the free places of two types on duty once: they are the same people', () => {
    const slots = [slot('rev', 0, 2), slot('adj', 0, 6)]
    expect(mainDutySlots(slots, ['adj', 'rev']).get(0)?.typeId).toBe('adj')
    expect(planDuty([], slots, ['adj', 'rev'], 1, 15).free.map((f) => f.typeId)).toEqual(Array(6).fill('adj'))
  })

  it('gives a cancelled visit a row but no place', () => {
    const plan = planDuty([visit('a', 0, 'adj', false)], [slot('adj', 0, 2)], ['adj'], 1, 15)
    expect(plan.free).toHaveLength(2)
    expect(plan.rowsPerBand[0]).toBe(3)
  })

  it('folds each start of the week into one row, and leaves other visits alone', () => {
    const rows = foldDuty([visit('a', 0), visit('b', 0), visit('x', 0, 'first')], (key) => key !== 'x', [slot('adj', 0, 6, 2)])
    expect(rows).toEqual([{ fold: { keys: ['a', 'b'], typeId: 'adj', booked: 2, places: 6 } }, { visit: 'x' }])
  })

  it('knows whose column is whose, and when they are on duty', () => {
    expect(practitionerOfColumn(practitionerColumn('m1'))).toBe('m1')
    expect(practitionerOfColumn('room-1')).toBeNull()
    expect(dutyStartsOf([slot('adj', 30, 3, 0, { freeIds: ['m1'] }), slot('adj', 0, 3, 0, { freeIds: ['m1', 'm2'] }), slot('adj', 15, 3, 0, { freeIds: ['m2'] })], 'm1')).toEqual([0, 30])
    expect(shortHours([['10:00', '14:00'], ['16:30', '20:00']], 'y')).toBe('10–14 y 16:30–20')
  })
})

describe('the times left, as online booking reads them', () => {
  it('reads past the 1000 rows an answer is cut at', async () => {
    const all = Array.from({ length: 2300 }, (_, i) => i)
    const read = await readEveryPage(async (from, to) => ({ data: all.slice(from, to + 1), error: null }))
    expect(read).toEqual({ rows: all, failed: false })
  })

  it('says a failed read failed, rather than a full month', async () => {
    const supabase = { rpc: () => ({ order: () => ({ range: async () => ({ data: null, error: { message: 'no' } }) }) }) }
    expect(await readOpenRoomTimes(supabase, { clinicId: 'c', appointmentTypeId: 't', from: 'a', to: 'b' })).toEqual({ times: [], failed: true })
  })
})

describe('what the receptionist offers of a type on duty', () => {
  const week = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [['09:00', '12:00']]])) as Record<string, [string, string][]>
  const query = (dutyStarts: Record<string, string[] | null>, more: Partial<ReceptionistSlotQuery> = {}): ReceptionistSlotQuery => ({
    now: new Date('2026-10-05T06:00:00Z'),
    clinics: [{ id: 'c1', name: 'Centro', timeZone: 'Europe/Madrid', businessHours: week }],
    practitioners: [{ id: 'p1', businessHours: null, clinicIds: ['c1'] }],
    types: [
      { id: 'adj', name: 'Ajuste', durationMinutes: 60, dutyStarts },
      { id: 'first', name: 'Primera visita', durationMinutes: 60 },
    ],
    // p1 is busy all morning: no matter for what is seen on duty.
    appointments: [{ practitionerId: 'p1', starts_at: '2026-10-06T07:00:00Z', ends_at: '2026-10-06T10:00:00Z' }],
    blocks: [],
    bookingWindowDays: 1,
    minimumNoticeMinutes: 120,
    ...more,
  })

  it("lists the database's starts, past the notice, with nobody in particular", () => {
    const { groups } = receptionistSlotGroups(query({ c1: ['2026-10-05T07:00:00Z', '2026-10-05T09:00:00Z', '2026-10-06T07:00:00Z'] }))!
    const duty = groups.find((g) => g.onDuty)!
    expect(duty.types.map((t) => t.name)).toEqual(['Ajuste'])
    expect(duty.days).toEqual([
      { date: '2026-10-05', times: ['11:00'] },
      { date: '2026-10-06', times: ['09:00'] },
    ])
    expect(groups.find((g) => !g.onDuty)!.days.map((d) => d.date)).toEqual(['2026-10-05'])
    expect(availabilityLists({ groups }, 'x')[0]).toContain('seen by whoever is on duty')
  })

  it('still has them when the usual practitioner does not work, and says nothing of the rest', () => {
    const { groups } = receptionistSlotGroups(query({ c1: ['2026-10-06T07:00:00Z'] }, { practitioners: [] }))!
    expect(groups.map((g) => g.onDuty)).toEqual([true])
  })

  it('leaves the type out for a person nobody can ask for', () => {
    const { groups } = receptionistSlotGroups(query({ c1: null }))!
    expect(groups.flatMap((g) => g.types.map((t) => t.name))).toEqual(['Primera visita'])
    expect(receptionistSlotGroups(query({ c1: null }, { types: [{ id: 'adj', name: 'Ajuste', durationMinutes: 60, dutyStarts: { c1: null } }] }))).toBeNull()
  })

  it('tells the model never to say who, only where some are seen on duty', () => {
    const section = (dutyStarts?: Record<string, string[]>) =>
      receptionistBookingSection({ availability: receptionistSlotGroups(dutyStarts ? query(dutyStarts) : { ...query({}), types: [{ id: 'first', name: 'Primera visita', durationMinutes: 60 }] }), slotsPerReply: 2, bookingWindowDays: 1, withWhom: ['Ana Ruiz'] })
    expect(section({ c1: ['2026-10-06T07:00:00Z'] })).toContain('never say or promise who will see them')
    expect(section()).not.toContain('on duty')
  })
})

describe('dutyDaySlots: the next visit on duty, in the checkout', () => {
  const at = (h: number, m = 0) => new Date(2027, 0, 4, h, m)
  const starts = [
    { at: at(9), left: 2 },
    { at: at(15, 45), left: 1 },
    { at: at(16), left: 0 },
    { at: at(16, 15), left: 3 },
    { at: at(19), left: 3 },
  ]
  const base = { starts, anchorMin: 16 * 60, now: at(8).getTime(), max: 3, picked: [] as Date[], plan: null }
  const said = (q: Partial<typeof base>) => dutyDaySlots({ ...base, ...q }).map((s) => `${s.at.getHours()}:${String(s.at.getMinutes()).padStart(2, '0')} ${s.state}`)

  it('offers the nearest starts with a place, and shows its own time full', () => {
    expect(said({})).toEqual(['15:45 free', '16:00 busy', '16:15 free'])
  })
  it('leaves out a full start that is not the visit’s own time', () => {
    expect(said({ anchorMin: 16 * 60 + 15 })).toEqual(['15:45 free', '16:15 free', '19:00 free'])
  })
  it('offers nothing that has already started', () => {
    expect(said({ now: at(16, 5).getTime() })).toEqual(['16:15 free', '19:00 free'])
  })
  it('keeps what is ticked and the plan’s time however far they are', () => {
    expect(said({ picked: [at(19)] as Date[], plan: at(9) as never })).toEqual(['9:00 plan', '16:00 busy', '19:00 picked'])
  })
})
