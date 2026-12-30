import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { earlierTimesSkipped, lateOfferRefusal, saysWhen } from '../../utils/receptionistLateOffer'

// "Para pedir una cita", and the 12th and 13th of January offered with three
// times free in the week of the 4th (30 Dec 2026). Invented people.

const team = [{ id: 'c1', full_name: 'Ana Ruiz' }]
let free: Record<string, string[]> = {}
const calendarReads = vi.fn()

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/unattendedCancellation', () => ({ afterUnattendedCancellation: async () => {} }))
vi.mock('~/server/utils/receptionist', () => ({
  findChiropractor: async () => ({ error: 'nobody' }),
  loadReceptionistCalendar: async (_c: unknown, _a: unknown, _cfg: unknown, _types: unknown, _now: unknown, range: { from: Date; days: number }) => {
    calendarReads(range)
    const days = Array.from({ length: range.days }, (_, i) => new Date(range.from.getTime() + i * 86_400_000 + 3_600_000).toISOString().slice(0, 10))
    return { availability: { groups: [{ clinicId: 'k1', days: days.map((date) => ({ date, times: free[date] ?? [] })) }] } }
  },
}))
vi.mock('~/server/utils/receptionistAudit', () => ({ receptionistServiceClient: () => null }))

const TODAY = '2026-12-30'
const adjustment = { id: 't-adj', name: 'Ajuste', durationMinutes: 30, stage: 'adjustment', practitionerIds: [] }

function ctx(words: string[], more: Record<string, unknown> = {}) {
  const service = {
    from: () => {
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit']) query[method] = () => query
      query.then = (resolve: (value: unknown) => unknown) => resolve({ data: team, error: null })
      return query
    },
  }
  return {
    event: {}, service, accountId: 'a1', timeZone: 'Europe/Madrid', config: { slotsPerReply: 2 }, types: [adjustment],
    booked: { appointments: [], types: [adjustment] }, changesWithoutComing: 0, practitionerIds: ['c1'],
    person: { kind: 'patient', patientId: 'p1' }, onBooked: async () => {}, theirWords: words, ...more,
  } as never
}

const LATE = { times: [{ date: '2027-01-12', time: '13:00' }, { date: '2027-01-13', time: '15:00' }], appointment_type: 'Ajuste' }
const offer = async (context: never) => {
  const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
  const onOffered = vi.fn()
  return { tool: offerTimesTool(context, onOffered), onOffered }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-30T13:50:00Z'))
  calendarReads.mockClear()
  free = { '2027-01-04': ['16:30'], '2027-01-08': ['12:30', '13:30'], '2027-01-12': ['13:00'], '2027-01-13': ['15:00'] }
})
afterEach(() => {
  vi.useRealTimers()
})

describe('offer_times, with nothing said about when', () => {
  it('turns down days later than the first free ones, and names those', async () => {
    const { tool, onOffered } = await offer(ctx(['Hola', 'Para pedir una cita']))
    const result = await tool(LATE)
    expect(result.isError).toBe(true)
    expect(result.content).toContain('2027-01-04 16:30')
    expect(result.content).toContain('2027-01-08 12:30')
    expect(onOffered).not.toHaveBeenCalled()
    const second = await tool({ times: [{ date: '2027-01-04', time: '16:30' }, { date: '2027-01-08', time: '12:30' }], appointment_type: 'Ajuste' })
    expect(second.isError).toBe(false)
    expect(onOffered).toHaveBeenCalledOnce()
  })

  it('turns them down once: the second call stands', async () => {
    const { tool, onOffered } = await offer(ctx(['Para pedir una cita']))
    expect((await tool(LATE)).isError).toBe(true)
    expect((await tool(LATE)).isError).toBe(false)
    expect(onOffered).toHaveBeenCalledOnce()
  })

  it('lets them go when nothing is free before', async () => {
    free = { '2027-01-12': ['13:00'], '2027-01-13': ['15:00'] }
    const { tool } = await offer(ctx(['Para pedir una cita']))
    expect((await tool(LATE)).isError).toBe(false)
  })

  it('looks no further than a month ahead, however late the offer', async () => {
    free = { '2027-01-04': ['16:30'], '2027-12-01': ['10:00'] }
    const { tool } = await offer(ctx(['Para pedir una cita']))
    expect((await tool({ times: [{ date: '2027-12-01', time: '10:00' }], appointment_type: 'Ajuste' })).isError).toBe(true)
    expect(Math.max(...calendarReads.mock.calls.map(([range]) => range.days))).toBe(31)
  })

  it('counts only the part of the day they asked for', async () => {
    free = { '2027-01-04': ['16:30'], '2027-01-12': ['13:00'], '2027-01-13': ['12:00'] }
    const { tool } = await offer(ctx(['Una cita por la mañana, por favor']))
    expect((await tool({ ...LATE, times: [{ date: '2027-01-12', time: '13:00' }, { date: '2027-01-13', time: '12:00' }] })).isError).toBe(false)
  })

  it('leaves alone somebody who said when, or who has a visit ahead', async () => {
    const later = await offer(ctx(['Después de Reyes, mejor']))
    expect((await later.tool(LATE)).isError).toBe(false)
    const ahead = await offer(ctx(['Para pedir otra cita'], { booked: { appointments: [{ id: 'v1', startsAt: '2027-01-05T10:00:00Z', typeId: 't-adj', practitionerId: 'c1' }], types: [adjustment] } }))
    expect((await ahead.tool(LATE)).isError).toBe(false)
  })
})

describe('saysWhen', () => {
  it.each([
    'Otro día', 'La semana que viene', 'El mes que viene', 'Después de Reyes', 'Más adelante', 'El martes', 'El día 12', 'A las 18h', 'Esta semana no puedo', 'Entro a trabajar a las 14:00', 'Next week please', 'Another day',
  ])('reads "%s" as saying when', (words) => {
    expect(saysWhen([words], TODAY)).toBe(true)
  })

  it.each(['Hola', 'Para pedir una cita', 'Quería una cita cuanto antes', '¿Cuándo tenéis hueco?', 'Mejor por la tarde', 'I would like an appointment'])('reads "%s" as not saying when', (words) => {
    expect(saysWhen([words], TODAY)).toBe(false)
  })
})

describe('earlierTimesSkipped', () => {
  const at = (date: string, time = '10:00') => ({ date, time })

  it('lets an offer start two days after the first free time, and no more', () => {
    expect(earlierTimesSkipped([at('2027-01-06')], [at('2027-01-04')], null)).toEqual([])
    expect(earlierTimesSkipped([at('2027-01-07')], [at('2027-01-04')], null)).toEqual([at('2027-01-04')])
  })

  it('names the first time of each day, at most four', () => {
    const days = ['04', '05', '06', '07', '08'].flatMap((d) => [at(`2027-01-${d}`, '12:00'), at(`2027-01-${d}`, '09:00')])
    expect(earlierTimesSkipped([at('2027-01-12')], days, null)).toEqual(['04', '05', '06', '07'].map((d) => at(`2027-01-${d}`, '09:00')))
    expect(lateOfferRefusal([at('2027-01-04')])).toContain('2027-01-04 10:00')
  })
})
