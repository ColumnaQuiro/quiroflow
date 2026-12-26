import { describe, expect, it, vi } from 'vitest'
import { REPEAT_CHANGE_LIMIT, changeDaysWithoutComing, changeLimits, repeatChangeSection, changesWithoutComing, countWithChangeToday, repeatChangeAfterCancelNote, repeatChangeOfferRefusal, type DiaryChange } from '../../utils/receptionistTypes'

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))

// 1 Dec 2026, a patient last seen on 10 Nov: their visit had been moved once
// (23 Nov), and at 9:34 the receptionist cancelled that day's visit because
// they had a cold -- the second change without coming. The count is read
// before each reply, so the cancelling reply did not have it, and the next
// one offered two times as buttons anyway. They tapped one at 9:39; the code
// refused to book it (REPEAT_CHANGE_LIMIT), and all they got back was "Mi
// compañera se pondrá en contacto contigo en breve".

const TZ = 'Europe/Madrid'
const move = (at: string, from: string, to: string): DiaryChange => ({ at, changes: { starts_at: { from, to } } })
const cancel = (at: string): DiaryChange => ({ at, changes: { status: { from: 'booked', to: 'cancelled' } } })

describe('The repeat-change count within a reply', () => {
  const before = [move('2026-11-23T15:32:00Z', '2026-11-24T11:45:00Z', '2026-12-01T10:15:00Z')]

  it('knows the days the changes fell on', () => {
    const rows = [...before, cancel('2026-12-01T08:34:00Z')]
    const days = changeDaysWithoutComing(rows, '2026-11-10T12:00:00Z', TZ)
    expect([...days].sort()).toEqual(['2026-11-23', '2026-12-01'])
    expect(changesWithoutComing(rows, '2026-11-10T12:00:00Z', TZ)).toBe(days.size)
  })

  it('counts a cancellation made now as one more, reaching the limit', () => {
    const count = changesWithoutComing(before, '2026-11-10T12:00:00Z', TZ)
    expect(count).toBe(1)
    expect(countWithChangeToday(count, false)).toBe(REPEAT_CHANGE_LIMIT)
  })

  // Counted by day: a second change today is not a new one.
  it('does not count it again when they already changed a visit today', () => {
    expect(countWithChangeToday(1, true)).toBe(1)
  })
})

describe('What the receptionist is told at the limit', () => {
  it('after cancelling: no times, the reason, and a colleague', () => {
    const note = repeatChangeAfterCancelNote(2)
    expect(note).toMatch(/Do not offer times and do not call offer_times/)
    expect(note).toMatch(/dos veces/)
    expect(note).toMatch(/hand_over_to_colleague/)
    expect(note).toMatch(/it is cancelled/)
  })

  it('when offering: refused, and the times found stay out of the reply', () => {
    const refusal = repeatChangeOfferRefusal(2)
    expect(refusal).toMatch(/^Not offered\./)
    expect(refusal).toMatch(/cannot be guaranteed/)
    expect(refusal).toMatch(/Do not write in the reply any of the times you found/)
  })
})

describe('offer_times at the limit', () => {
  const ctx = (changes: number) =>
    ({
      timeZone: TZ,
      config: { slotsPerReply: 2 },
      types: [],
      booked: { appointments: [], types: [] },
      changesWithoutComing: changes,
      practitionerIds: null,
      person: { kind: 'patient', patientId: 'p1' },
    }) as never
  const times = { times: [{ date: '2099-12-09', time: '12:45' }, { date: '2099-12-10', time: '12:15' }], appointment_type: 'Mantenimiento Quiropractico' }

  it('refuses times for their own visit, with nothing put under the reply', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx(2), offered)(times)
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/^Not offered\./)
    expect(offered).not.toHaveBeenCalled()
  })

  it('still offers times for their child', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx(2), offered)({ times: times.times, for_name: 'Lucía' })
    expect(result.content).not.toMatch(/^Not offered\./)
    expect(offered).toHaveBeenCalled()
  })

  it('offers as before below the limit', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx(1), offered)({ times: times.times })
    expect(result.content).not.toMatch(/^Not offered\./)
    expect(offered).toHaveBeenCalled()
  })
})

// Settings › App de pacientes › «Cuántas veces puede cambiar».
describe("The clinic's own number", () => {
  it('keeps the receptionist\'s two for a clinic that has not chosen', () => {
    expect(changeLimits(null)).toEqual({ move: REPEAT_CHANGE_LIMIT, book: REPEAT_CHANGE_LIMIT })
  })

  it('never stops anyone at "no limit"', () => {
    expect(changeLimits(0)).toEqual({ move: Infinity, book: Infinity })
    expect(repeatChangeSection(9, { limit: changeLimits(0).move })).toBe('')
  })

  // Cancelling was the change; the visit booked in its place is its other half.
  it('refuses a new visit one later than a move', () => {
    expect(changeLimits(3)).toEqual({ move: 3, book: 4 })
  })

  it('speaks of one change as one', () => {
    expect(repeatChangeSection(1, { limit: changeLimits(1).move })).toContain('una vez')
  })

  it('is what offer_times goes by', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const ctx = (changes: number, max: number) =>
      ({ timeZone: TZ, config: { slotsPerReply: 2 }, types: [], booked: { appointments: [], types: [] }, changesWithoutComing: changes, changeLimits: changeLimits(max), practitionerIds: null, person: { kind: 'patient', patientId: 'p1' } }) as never
    const times = { times: [{ date: '2099-12-09', time: '12:45' }, { date: '2099-12-10', time: '12:15' }], appointment_type: 'Mantenimiento Quiropractico' }
    expect((await offerTimesTool(ctx(2, 5), vi.fn())(times)).content).not.toMatch(/^Not offered\./)
    expect((await offerTimesTool(ctx(2, 2), vi.fn())(times)).content).not.toMatch(/^Not offered\./)
    expect((await offerTimesTool(ctx(3, 2), vi.fn())(times)).content).toMatch(/^Not offered\./)
  })
})
