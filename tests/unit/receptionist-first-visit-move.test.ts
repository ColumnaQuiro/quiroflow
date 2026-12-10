import { describe, expect, it, vi } from 'vitest'
import { matchChiropractor, movesWithAnyone, namedByThem } from '../../utils/receptionistTypes'
import { acceptedBookingInput } from '../../utils/receptionistOffers'

// 10 Dec 2026: someone whose first visit (the ad's offer) was on the 23rd
// asked "¿la semana que viene tienen algún hueco?". The receptionist looked
// only at the chiropractor that visit was booked with and offered the one
// evening she had free; the other chiropractor had two times that week, and
// the desk offered them by hand. A first visit is nobody's yet: moved, it
// goes to whoever is free first, its own chiropractor first at the same time.

const team = [
  { id: 'j', full_name: 'Jordana Pérez' },
  { id: 'n', full_name: 'Natacha Félix' },
]
// What each chiropractor has free (the calendar is read one at a time by freeWith).
const free: Record<string, Record<string, string[]>> = {
  j: { '2099-12-14': ['19:00'] },
  n: { '2099-12-14': ['19:00'], '2099-12-15': ['13:00'], '2099-12-17': ['17:30'] },
}

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({
  findChiropractor: async (_s: unknown, _a: unknown, name: string) => {
    const found = matchChiropractor(team.map((m) => ({ id: m.id, fullName: m.full_name })), name)
    return found && found !== 'ambiguous' ? found : { error: 'nobody' }
  },
  loadReceptionistCalendar: async (_c: unknown, _a: unknown, _cfg: unknown, _types: unknown, _now: unknown, range: { from: Date }, ids: string[] | null) => {
    const day = new Date(range.from.getTime() + 12 * 3600_000).toISOString().slice(0, 10)
    const groups = (ids ?? team.map((m) => m.id)).map((id) => ({ clinicId: 'c1', days: [{ date: day, times: free[id]?.[day] ?? [] }] }))
    return { availability: { groups } }
  },
}))

/** A query that answers every chain with the team. */
function fakeService() {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is', 'in', 'order']) query[method] = () => query
  query.then = (resolve: (value: unknown) => unknown) => resolve({ data: team, error: null })
  return { from: () => query }
}

const TZ = 'Europe/Madrid'
const firstVisit = { id: 't-offer', name: 'Oferta Primera visita', durationMinutes: 45, stage: 'first_visit_offer', practitionerIds: [] }
const adjustment = { id: 't-adj', name: 'Ajuste', durationMinutes: 15, stage: 'adjustment', practitionerIds: [] }
// 23 Dec 2099 16:00 in Madrid.
const visitAt = '2099-12-23T15:00:00.000Z'

function ctx(type: typeof firstVisit | typeof adjustment) {
  return {
    service: fakeService(),
    accountId: 'a1',
    timeZone: TZ,
    config: { slotsPerReply: 3 },
    types: [],
    booked: { appointments: [{ id: 'v1', startsAt: visitAt, typeId: type.id, practitionerId: 'j' }], types: [type] },
    changesWithoutComing: 0,
    practitionerIds: ['j'],
    person: { kind: 'patient', patientId: 'p1' },
  } as never
}

const asked = { times: [{ date: '2099-12-14', time: '19:00' }, { date: '2099-12-15', time: '13:00' }], move_visit_on: '2099-12-23 16:00' }

describe('which visits move to whoever is free', () => {
  it('a first visit, regular or the offer', () => {
    expect(movesWithAnyone({ stage: 'first_visit' })).toBe(true)
    expect(movesWithAnyone({ stage: 'first_visit_offer' })).toBe(true)
  })

  it('nothing else: an adjustment stays with its chiropractor', () => {
    expect(movesWithAnyone({ stage: 'adjustment' })).toBe(false)
    expect(movesWithAnyone({ stage: null })).toBe(false)
    expect(movesWithAnyone(undefined)).toBe(false)
  })
})

describe('a chiropractor they named themselves', () => {
  it('is any word of her name in what they wrote, accents and case aside', () => {
    expect(namedByThem('Jordana Pérez', ['¿Puede ser con jordana?'])).toBe(true)
    expect(namedByThem('Natacha Félix', ['prefiero con Félix'])).toBe(true)
  })

  it('is not one the model named for them', () => {
    expect(namedByThem('Jordana Pérez', ['Otro día', 'Buenas tardes, la semana que viene tienen algún hueco?'])).toBe(false)
    expect(namedByThem('Jordana Pérez', [])).toBe(false)
  })
})

describe('offer_times for a first visit being moved', () => {
  it('offers the whole team, with its own chiropractor first at the same time', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx(firstVisit), offered)(asked)
    expect(result.isError).toBe(false)
    const offer = offered.mock.calls[0]![1]
    expect(offer.slots.map((s: { date: string; time: string; practitionerId: string }) => `${s.date} ${s.time} ${s.practitionerId}`)).toEqual(['2099-12-14 19:00 j', '2099-12-15 13:00 n'])
    expect(offer.moveVisitOn).toBe('2099-12-23 16:00')
    expect(result.content).toMatch(/2099-12-15 13:00 with Natacha Félix/)
  })

  it('is not kept to her because the model named the chiropractor the visit is with', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    await offerTimesTool(ctx(firstVisit), offered)(asked, { chiropractor: 'Jordana' })
    expect(offered.mock.calls[0]![1].slots.map((s: { practitionerId: string }) => s.practitionerId)).toEqual(['j', 'n'])
  })

  it('is kept to another chiropractor they asked for', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    await offerTimesTool(ctx(firstVisit), offered)(asked, { chiropractor: 'Natacha' })
    const offer = offered.mock.calls[0]![1]
    expect(offer.slots.map((s: { practitionerId: string }) => s.practitionerId)).toEqual(['n', 'n'])
    expect(offer.pinned).toBe(true)
  })
})

describe('offer_times for any other visit being moved', () => {
  it('stays with its chiropractor, as before', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx(adjustment), offered)(asked)
    const offer = offered.mock.calls[0]![1]
    expect(offer.slots.map((s: { date: string; practitionerId: string }) => `${s.date} ${s.practitionerId}`)).toEqual(['2099-12-14 j'])
    expect(result.content).toMatch(/Not offered, because it is not free: 2099-12-15 13:00/)
  })
})

describe('a time accepted from the offer', () => {
  const offer = { moveVisitOn: '2099-12-23 16:00', typeName: null, pinned: false, anyChiropractor: false }

  it('is moved to the chiropractor it was offered with', () => {
    const input = acceptedBookingInput(offer, { date: '2099-12-15', time: '13:00', practitionerId: 'n', practitionerName: 'Natacha Félix' }, 'j')
    expect(input).toEqual({ date: '2099-12-15', time: '13:00', move_visit_on: '2099-12-23 16:00', chiropractor: 'Natacha Félix' })
  })

  it('is moved with no chiropractor named when it stays with its own', () => {
    const input = acceptedBookingInput(offer, { date: '2099-12-14', time: '19:00', practitionerId: 'j', practitionerName: 'Jordana Pérez' }, 'j')
    expect(input).toEqual({ date: '2099-12-14', time: '19:00', move_visit_on: '2099-12-23 16:00' })
  })

  it('is booked as before for a new visit', () => {
    const slot = { date: '2099-12-15', time: '13:00', practitionerId: 'n', practitionerName: 'Natacha Félix' }
    expect(acceptedBookingInput({ moveVisitOn: null, typeName: 'Ajuste', pinned: true, anyChiropractor: false }, slot, null)).toEqual({ date: '2099-12-15', time: '13:00', appointment_type: 'Ajuste', chiropractor: 'Natacha Félix' })
    expect(acceptedBookingInput({ moveVisitOn: null, typeName: 'Ajuste', pinned: false, anyChiropractor: true }, slot, null)).toEqual({ date: '2099-12-15', time: '13:00', appointment_type: 'Ajuste', any_chiropractor: true })
  })
})
