import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askedPairs, askedTimes, callsTimeInvalid, daysNamed, endsBeforeWork, illOrEmergency, impossibleTime, impossibleTimeNote, keepsOtherVisit, ownVisitsIn, ownVisitsNote, startsWorkAt } from '../../utils/receptionistAskedTimes'
import { matchAcceptedSlot, type StoredOfferSlot } from '../../utils/receptionistOffers'
import { claimEndOnClosedDay, noFreeTimeClaim, type FreeTimesSource } from '../../utils/receptionistFullClaims'
import { matchChiropractor } from '../../utils/receptionistTypes'

// What the review of the first fortnight of December 2026 found in the
// receptionist's offers and bookings, with invented people:
// - an exact day and time asked for, and never said whether it was free;
// - "trabajo a partir de las 13" offered an afternoon;
// - a day offered on which they already had another visit;
// - "El lunes perfecto" beside a tap, read as no choice;
// - the same booking asked twice, answered "acaba de ocuparse";
// - «Cambiar cita» and "iré a la del 10", offered two more times;
// - the repeated-changes notice for two closed days, and the notice rule
//   told to someone ill;
// - "13:90 no es una hora válida";
// - "no hay huecos hasta el domingo 20".

const team = [
  { id: 'c1', full_name: 'Ana Ruiz' },
  { id: 'c2', full_name: 'Bea Soler' },
]
// What each chiropractor has free, by clinic date.
let free: Record<string, Record<string, string[]>> = {}
// What the diary holds for the patient, for book_appointment's "already theirs".
let diary: { id: string; starts_at: string; appointment_type_id: string; practitioner_name: string }[] = []

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/unattendedCancellation', () => ({ afterUnattendedCancellation: async () => {} }))
vi.mock('~/server/utils/receptionist', () => ({
  findChiropractor: async (_s: unknown, _a: unknown, name: string) => {
    const found = matchChiropractor(team.map((m) => ({ id: m.id, fullName: m.full_name })), name)
    return found && found !== 'ambiguous' ? found : { error: 'nobody' }
  },
  loadReceptionistCalendar: async (_c: unknown, _a: unknown, _cfg: unknown, _types: unknown, _now: unknown, range: { from: Date }, ids: string[] | null) => {
    const day = new Date(range.from.getTime() + 12 * 3600_000).toISOString().slice(0, 10)
    const groups = (ids ?? team.map((m) => m.id)).map((id) => ({ clinicId: 'k1', days: [{ date: day, times: free[id]?.[day] ?? [] }] }))
    return { availability: { groups } }
  },
}))
vi.mock('~/server/utils/receptionistAudit', () => ({
  receptionistServiceClient: () => {
    const chain: any = { from: () => chain, update: () => chain, eq: () => chain, is: () => chain, select: async () => ({ data: [{ id: 'v' }], error: null }) }
    return chain
  },
}))
vi.stubGlobal('getRequestURL', () => new URL('https://app.example.test/'))

/** Answers the team for team_members, and `diary` for appointments. */
function fakeService() {
  return {
    from: (table: string) => {
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit']) query[method] = () => query
      query.then = (resolve: (value: unknown) => unknown) => resolve({ data: table === 'appointments' ? diary : team, error: null })
      return query
    },
  }
}

const TZ = 'Europe/Madrid'
const adjustment = { id: 't-adj', name: 'Ajuste', durationMinutes: 30, stage: 'adjustment', practitionerIds: [] }
const firstVisit = { id: 't-first', name: 'Primera visita', durationMinutes: 45, stage: 'first_visit', practitionerIds: [] }

function ctx(opts: { words?: string[]; appointments?: { id: string; startsAt: string; typeId: string; practitionerId: string }[]; changes?: number } = {}) {
  return {
    event: {},
    service: fakeService(),
    accountId: 'a1',
    timeZone: TZ,
    config: { slotsPerReply: 2 },
    types: [adjustment, firstVisit],
    booked: { appointments: opts.appointments ?? [], types: [adjustment, firstVisit] },
    changesWithoutComing: opts.changes ?? 0,
    practitionerIds: null,
    person: { kind: 'patient', patientId: 'p1' },
    onBooked: async () => {},
    theirWords: opts.words ?? [],
  } as never
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  free = {}
  diary = []
})
afterEach(() => {
  vi.useRealTimers()
})

describe('an exact day and time they asked for', () => {
  it('is read from their words, with the day it names', () => {
    expect(askedTimes(['Hola, ¿tendríais el viernes 11 a las 18:30 o a las 19:00?'], '2026-12-04')).toEqual([{ dates: ['2026-12-11'], times: ['18:30', '19:00'] }])
    expect(askedTimes(['¿Puede ser el día 26 o 27 de diciembre sobre las 11:30?'], '2026-12-02')).toEqual([{ dates: ['2026-12-26', '2026-12-27'], times: ['11:30'] }])
    // No day: whichever day is offered.
    expect(askedTimes(['Mejor por la tarde a las 18h'], '2026-12-06')).toEqual([{ dates: [], times: ['18:00'] }])
    expect(askedTimes(['mañana a las 7 de la tarde'], '2026-12-06')).toEqual([{ dates: ['2026-12-07'], times: ['19:00'] }])
  })

  it('is not a stretch, a visit they have, or when they work', () => {
    expect(askedTimes(['Tengo tiempo de 16 a 18 el 17'], '2026-12-09')).toEqual([])
    expect(askedTimes(['A partir de las 13 me viene bien'], '2026-12-09')).toEqual([])
    expect(askedTimes(['Ya tengo cita el lunes a las 17:45'], '2026-12-09')).toEqual([])
    expect(askedTimes(['Entro a trabajar a las 14:00'], '2026-12-09')).toEqual([])
  })

  it('pairs a time with no day with each day offered', () => {
    expect(askedPairs([{ dates: [], times: ['18:00'] }], ['2026-12-16', '2026-12-16'])).toEqual([{ date: '2026-12-16', time: '18:00' }])
  })

  it('reads "por la mañana" as a part of the day, not tomorrow', () => {
    expect(daysNamed('el lunes por la mañana', '2026-12-09')).toEqual(['2026-12-14'])
    expect(daysNamed('mañana por la tarde', '2026-12-09')).toEqual(['2026-12-10'])
  })

  it('is offered when it is free and the reply left it out', async () => {
    // A lead asked for Friday 11 at 18:30 or 19:00 and was offered the 15th
    // and 17th; 19:00 on the 11th was free (4 Dec 2026).
    vi.setSystemTime(new Date('2026-12-04T09:00:00Z'))
    free = { c1: { '2026-12-11': ['19:00'], '2026-12-15': ['18:30'], '2026-12-17': ['19:00'] } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const tool = offerTimesTool(ctx({ words: ['¿Tendríais el viernes 11 a las 18:30 o a las 19:00?'] }), offered)
    const first = await tool({ times: [{ date: '2026-12-15', time: '18:30' }, { date: '2026-12-17', time: '19:00' }], appointment_type: 'Ajuste' })
    expect(first.isError).toBe(true)
    expect(first.content).toMatch(/they asked for Friday 11 December at 19:00, and it is free/)
    expect(offered).not.toHaveBeenCalled()
    // Offered with it, the reply is told to say so first, and that 18:30 is not free.
    const second = await tool({ times: [{ date: '2026-12-11', time: '19:00' }, { date: '2026-12-15', time: '18:30' }], appointment_type: 'Ajuste' })
    expect(second.isError).toBe(false)
    expect(second.content).toMatch(/They asked for Friday 11 December at 19:00: free, and among these -- say that first/)
    expect(second.content).toMatch(/They asked for Friday 11 December at 18:30: not free\. Begin the reply by saying so/)
  })

  it('with no day, is looked for on the day offered', async () => {
    // "por la tarde a las 18h", offered 18:30 and 19:00 on the 16th (6 Dec 2026).
    vi.setSystemTime(new Date('2026-12-06T09:00:00Z'))
    free = { c1: { '2026-12-16': ['18:00', '18:30', '19:00'] } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const result = await offerTimesTool(ctx({ words: ['Por la tarde a las 18h'] }), vi.fn())({ times: [{ date: '2026-12-16', time: '18:30' }, { date: '2026-12-16', time: '19:00' }], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/Wednesday 16 December at 18:00/)
  })
})

describe('the hour they start work', () => {
  it('is read from how they say it', () => {
    expect(startsWorkAt(['Trabajo a partir de las 13'])).toBe('13:00')
    expect(startsWorkAt(['entro a las 14'])).toBe('14:00')
    expect(startsWorkAt(['empiezo a trabajar a las 15:30'])).toBe('15:30')
    expect(startsWorkAt(['a las 3 entro a trabajar'])).toBe('15:00')
    expect(startsWorkAt(['Por la tarde mejor'])).toBeNull()
  })

  it('leaves only a visit over half an hour before it', () => {
    // 13:30 offered to someone who starts at 14:00 (11 Dec 2026).
    expect(endsBeforeWork('13:30', 30, '14:00')).toBe(false)
    expect(endsBeforeWork('12:30', 30, '14:00')).toBe(true)
    expect(endsBeforeWork('16:00', 30, '13:00')).toBe(false)
  })

  it('takes an afternoon out of the offer', async () => {
    vi.setSystemTime(new Date('2026-12-04T09:00:00Z'))
    free = { c1: { '2026-12-09': ['11:00', '16:00'] } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const tool = offerTimesTool(ctx({ words: ['Trabajo a partir de las 13, ¿qué tenéis?'] }), offered)
    const result = await tool({ times: [{ date: '2026-12-09', time: '11:00' }, { date: '2026-12-09', time: '16:00' }], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(false)
    expect(offered.mock.calls[0]![0]).toEqual([{ date: '2026-12-09', time: '11:00' }])
    expect(result.content).toMatch(/they start work at 13:00: 2026-12-09 16:00/)
    const none = await tool({ times: [{ date: '2026-12-09', time: '16:00' }], appointment_type: 'Ajuste' })
    expect(none.isError).toBe(true)
  })
})

describe('the visits they already have', () => {
  it('are no day to offer another on', async () => {
    // Offered Monday 14 to move a visit, with another that Monday at 17:45
    // (8 Dec 2026). The same, inside the week of the visit being moved.
    vi.setSystemTime(new Date('2026-12-08T09:00:00Z'))
    free = { c1: { '2026-12-11': ['10:00'], '2026-12-09': ['10:00'] } }
    const appointments = [
      { id: 'v1', startsAt: '2026-12-10T09:00:00Z', typeId: 't-adj', practitionerId: 'c1' },
      { id: 'v2', startsAt: '2026-12-11T16:45:00Z', typeId: 't-adj', practitionerId: 'c1' },
    ]
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx({ appointments }), offered)({ times: [{ date: '2026-12-11', time: '10:00' }, { date: '2026-12-09', time: '10:00' }], move_visit_on: '2026-12-10 10:00' })
    expect(offered.mock.calls[0]![0]).toEqual([{ date: '2026-12-09', time: '10:00' }])
    expect(result.content).toMatch(/they already have a visit that day: 2026-12-11 10:00/)
    const none = await offerTimesTool(ctx({ appointments }), vi.fn())({ times: [{ date: '2026-12-11', time: '10:00' }], move_visit_on: '2026-12-10 10:00' })
    expect(none.isError).toBe(true)
  })

  // A visit every week: the move stays in its own week, and with nothing
  // there they are asked whether they keep next week's (19 Dec 2026).
  it('keep a move out of a week that already has one of them', async () => {
    vi.setSystemTime(new Date('2026-12-08T09:00:00Z'))
    free = { c1: { '2026-12-11': ['10:00'], '2026-12-15': ['10:00'] } }
    const appointments = [
      { id: 'v1', startsAt: '2026-12-09T09:00:00Z', typeId: 't-adj', practitionerId: 'c1' },
      { id: 'v2', startsAt: '2026-12-16T09:00:00Z', typeId: 't-adj', practitionerId: 'c1' },
    ]
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const both = await offerTimesTool(ctx({ appointments }), offered)({ times: [{ date: '2026-12-11', time: '10:00' }, { date: '2026-12-15', time: '10:00' }], move_visit_on: '2026-12-09 10:00' })
    expect(offered.mock.calls[0]![0]).toEqual([{ date: '2026-12-11', time: '10:00' }])
    expect(both.content).toMatch(/a move stays in its own week: 2026-12-15 10:00/)

    const nextWeek = await offerTimesTool(ctx({ appointments }), vi.fn())({ times: [{ date: '2026-12-15', time: '10:00' }], move_visit_on: '2026-12-09 10:00' })
    expect(nextWeek.isError).toBe(true)
    expect(nextWeek.content).toContain('keep their visit on Wednesday 16 December at 10:00')
    expect(nextWeek.content).toContain('cancel the one on 2026-12-09 10:00 with cancel_appointment')

    // A day they named themselves is theirs.
    const named = vi.fn()
    await offerTimesTool(ctx({ appointments, words: ['¿Me lo puedes pasar al martes 15?'] }), named)({ times: [{ date: '2026-12-15', time: '10:00' }], move_visit_on: '2026-12-09 10:00' })
    expect(named.mock.calls[0]![0]).toEqual([{ date: '2026-12-15', time: '10:00' }])
  })
  it('are named to a look-up of the days they fall in', () => {
    const visits = [{ stamp: '2026-12-14 17:45' }, { stamp: '2026-12-16 10:00' }, { stamp: '2026-12-29 10:00' }]
    const within = ownVisitsIn(visits, '2026-12-14', '2026-12-20')
    expect(within).toEqual(['2026-12-14 17:45', '2026-12-16 10:00'])
    expect(ownVisitsIn(visits, '2026-12-14', '2026-12-20', '2026-12-16 10:00')).toEqual(['2026-12-14 17:45'])
    const note = ownVisitsNote(within)
    expect(note).toMatch(/They already have visits in these days: Monday 14 December at 17:45; Wednesday 16 December at 10:00/)
    expect(note).toMatch(/never "not free" to them/)
    expect(ownVisitsNote([])).toBe('')
  })
})

describe('the part of the day they usually come', () => {
  it('turns down, once, times all in the other part of the day', async () => {
    vi.setSystemTime(new Date('2026-12-08T09:00:00Z'))
    free = { c1: { '2026-12-09': ['10:00', '17:00'], '2026-12-10': ['17:30'] } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const context = { ...(ctx() as object), usualPartOfDay: 'morning' } as never
    const afternoons = { times: [{ date: '2026-12-09', time: '17:00' }, { date: '2026-12-10', time: '17:30' }], appointment_type: 'Ajuste' }
    const tool = offerTimesTool(context, vi.fn())
    const first = await tool(afternoons)
    expect(first.isError).toBe(true)
    expect(first.content).toContain('they nearly always come in the morning')
    // Nothing in the morning suits them: the second call goes.
    expect((await tool(afternoons)).isError).toBe(false)
    // A morning among them is fine at once.
    const mixed = vi.fn()
    await offerTimesTool({ ...(ctx() as object), usualPartOfDay: 'morning' } as never, mixed)({ times: [{ date: '2026-12-09', time: '10:00' }, { date: '2026-12-09', time: '17:00' }], appointment_type: 'Ajuste' })
    expect(mixed).toHaveBeenCalled()
  })

  it('offers what they asked for, whatever they usually do', async () => {
    vi.setSystemTime(new Date('2026-12-08T09:00:00Z'))
    free = { c1: { '2026-12-09': ['17:00'] } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool({ ...(ctx({ words: ['Esta vez mejor por la tarde'] }) as object), usualPartOfDay: 'morning' } as never, offered)({ times: [{ date: '2026-12-09', time: '17:00' }], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(false)
  })

})

describe('a time chosen in words beside a tap', () => {
  const slots: StoredOfferSlot[] = [
    { date: '2026-12-14', time: '17:30', practitionerId: 'c1', practitionerName: 'Ana Ruiz' },
    { date: '2026-12-16', time: '18:30', practitionerId: 'c1', practitionerName: 'Ana Ruiz' },
  ]

  it('is the one they wrote, whatever was tapped around it', () => {
    // 2 Dec 2026: a tap, "El lunes perfecto 👌", "Otro día" and a message
    // WhatsApp does not show -- the Monday, booked in code.
    const unshown = '(Mensaje que WhatsApp no permite mostrar aquí: míralo en el teléfono)'
    expect(matchAcceptedSlot(slots, ['lunes 14 · 17:30', 'El lunes perfecto 👌', 'Otro día', unshown])).toEqual(slots[0])
    expect(matchAcceptedSlot(slots, ['miércoles 16 · 18:30', 'el lunes mejor'])).toEqual(slots[0])
  })

  it('is nothing when the words say no or ask', () => {
    expect(matchAcceptedSlot(slots, ['lunes 14 · 17:30', 'el lunes no puedo'])).toBeNull()
    expect(matchAcceptedSlot(slots, ['lunes 14 · 17:30', 'Otro día'])).toBeNull()
  })

  it('takes the only time offered with its day and a yes', () => {
    const one = [slots[0]!]
    expect(matchAcceptedSlot(one, ['El lunes perfecto'])).toEqual(slots[0])
    expect(matchAcceptedSlot(one, ['vale'])).toBeNull()
    expect(matchAcceptedSlot(one, ['el martes perfecto'])).toBeNull()
    expect(matchAcceptedSlot(one, ['el lunes a las 19:00 vale'])).toBeNull()
  })
})

describe('the same booking asked for twice', () => {
  it('is done already, never "not free"', async () => {
    // 9 Dec 2026: booked in code, asked again by the model, told "not free",
    // and the patient was told 17:45 "acaba de ocuparse".
    vi.setSystemTime(new Date('2026-12-09T08:35:00Z'))
    diary = [{ id: 'v1', starts_at: '2026-12-17T16:45:00+00:00', appointment_type_id: 't-adj', practitioner_name: 'Ana Ruiz' }]
    const { bookingTool } = await import('../../server/utils/receptionistBooking')
    // Their visits as the reply started: still on the 15th.
    const appointments = [{ id: 'v1', startsAt: '2026-12-15T09:15:00Z', typeId: 't-adj', practitionerId: 'c1' }]
    const result = await bookingTool(ctx({ appointments }))({ date: '2026-12-17', time: '17:45', move_visit_on: '2026-12-15 10:15', chiropractor: 'Ana' })
    expect(result.isError).toBe(false)
    expect(result.content).toMatch(/^Already done: they have this visit booked for Thursday 17 December at 17:45, with Ana Ruiz/)
    expect(result.content).toMatch(/Never say that time was taken or is not free/)
  })

  it('is not done when the visit there is of another type', async () => {
    vi.setSystemTime(new Date('2026-12-09T08:35:00Z'))
    diary = [{ id: 'v1', starts_at: '2026-12-17T16:45:00+00:00', appointment_type_id: 't-first', practitioner_name: 'Ana Ruiz' }]
    const { bookingTool } = await import('../../server/utils/receptionistBooking')
    const result = await bookingTool(ctx())({ date: '2026-12-17', time: '17:45', appointment_type: 'Ajuste' })
    expect(result.content).not.toMatch(/^Already done/)
  })
})

describe('«Cambiar cita» and another visit they keep', () => {
  it('is read from their words, only for a visit they have', () => {
    const visits = [{ stamp: '2026-12-03 16:45' }, { stamp: '2026-12-10 16:30' }]
    expect(keepsOtherVisit(['Cambiar cita', 'Hola. Iré a la próxima cita que tengo que es el dia 10. Mañana no voy a poder'], visits, '2026-12-03 16:45')).toBe('2026-12-10 16:30')
    expect(keepsOtherVisit(['No. Ya tengo el dia 10'], visits, '2026-12-03 16:45')).toBe('2026-12-10 16:30')
    expect(keepsOtherVisit(['Me quedo con la del jueves'], visits, '2026-12-03 16:45')).toBe('2026-12-10 16:30')
    expect(keepsOtherVisit(['Iré el día 12'], visits, '2026-12-03 16:45')).toBeNull()
    expect(keepsOtherVisit(['Mañana no puedo, ¿otro día?'], visits, '2026-12-03 16:45')).toBeNull()
  })

  it('cancels and offers nothing', async () => {
    vi.setSystemTime(new Date('2026-12-02T15:31:00Z'))
    free = { c1: { '2026-12-09': ['17:30'], '2026-12-16': ['17:15'] } }
    const appointments = [
      { id: 'v1', startsAt: '2026-12-03T15:45:00Z', typeId: 't-adj', practitionerId: 'c1' },
      { id: 'v2', startsAt: '2026-12-10T15:30:00Z', typeId: 't-adj', practitionerId: 'c1' },
    ]
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const tool = offerTimesTool(ctx({ appointments, words: ['Cambiar cita', 'Hola. Iré a la próxima cita que tengo que es el dia 10. Mañana no voy a poder'] }), vi.fn())
    const result = await tool({ times: [{ date: '2026-12-09', time: '17:30' }, { date: '2026-12-16', time: '17:15' }], move_visit_on: '2026-12-03 16:45' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/they will keep their visit on 2026-12-10 16:30\. Cancel the one on 2026-12-03 16:45 with cancel_appointment and offer nothing/)
  })
})

describe('the repeated-changes notice', () => {
  it('waits while the days they ask for cannot be booked', async () => {
    // 26 and 27 Dec 2026 asked for, both closed (2 Dec 2026).
    vi.setSystemTime(new Date('2026-12-02T10:28:00Z'))
    free = { c1: { '2026-12-16': ['15:00', '17:00'] } }
    const appointments = [{ id: 'v1', startsAt: '2026-12-03T10:15:00Z', typeId: 't-adj', practitionerId: 'c1' }]
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const closed = await offerTimesTool(ctx({ appointments, changes: 2, words: ['¿Puede ser para el día 26 o 27 de Diciembre sobre las 11:30?'] }), vi.fn())({ times: [{ date: '2026-12-16', time: '15:00' }], move_visit_on: '2026-12-03 11:15' })
    expect(closed.isError).toBe(true)
    expect(closed.content).toMatch(/Nothing can be booked on Saturday 26 December or Sunday 27 December/)
    expect(closed.content).toMatch(/Say nothing yet about their visit having been changed before/)
    expect(closed.content).not.toMatch(/twice/)
    // A day that can be booked: the notice, as before.
    const open = await offerTimesTool(ctx({ appointments, changes: 2, words: ['¿Y el miércoles 16?'] }), vi.fn())({ times: [{ date: '2026-12-16', time: '15:00' }], move_visit_on: '2026-12-03 11:15' })
    expect(open.content).toMatch(/twice without them coming/)
  })
})

describe('someone ill or with an emergency', () => {
  it('is read from their words', () => {
    expect(illOrEmergency(['Buenos días! Estoy toda la noche con vómitos, así que no iré'])).toBe(true)
    expect(illOrEmergency(['tengo fiebre'])).toBe(true)
    expect(illOrEmergency(['Estoy en urgencias con mi padre'])).toBe(true)
    expect(illOrEmergency(['me ha surgido una reunión'])).toBe(false)
  })

  it('is not told the short-notice rule when cancelling', async () => {
    vi.setSystemTime(new Date('2026-12-02T07:50:00Z'))
    const appointments = [{ id: 'v1', startsAt: '2026-12-02T09:00:00Z', typeId: 't-adj', practitionerId: 'c1' }]
    const { cancelTool } = await import('../../server/utils/receptionistBooking')
    const ill = await cancelTool(ctx({ appointments, words: ['Estoy toda la noche con vómitos, así que no iré, lo siento'] }))({ visit_on: '2026-12-02 10:00' })
    expect(ill.isError).toBe(false)
    expect(ill.content).toMatch(/They are ill or have an emergency/)
    expect(ill.content).not.toMatch(/apply it to these facts/)
    const busy = await cancelTool(ctx({ appointments, words: ['Me ha surgido una reunión, no iré'] }))({ visit_on: '2026-12-02 10:00' })
    expect(busy.content).toMatch(/apply it to these facts/)
  })
})

describe('cancelling a visit with next week\'s kept', () => {
  // Asked whether they keep next week's instead of moving this one, the yes
  // is a cancellation with that one standing, even more than seven days on;
  // and the desk's note says which one they keep (19 Dec 2026).
  it('offers nothing and notes the visit they keep', async () => {
    vi.setSystemTime(new Date('2026-12-07T08:00:00Z'))
    const appointments = [
      { id: 'v1', startsAt: '2026-12-07T15:00:00Z', typeId: 't-adj', practitionerId: 'c1' },
      { id: 'v2', startsAt: '2026-12-18T09:00:00Z', typeId: 't-adj', practitionerId: 'c1' },
    ]
    const notes: string[] = []
    const { cancelTool } = await import('../../server/utils/receptionistBooking')
    const result = await cancelTool({ ...(ctx({ appointments }) as object), onBooked: async (note: string) => { notes.push(note) } } as never)({ visit_on: '2026-12-07 16:00' })
    expect(result.isError).toBe(false)
    expect(result.content).toContain('Their visit on Friday 18 December at 10:00 stands')
    expect(notes[0]).toMatch(/Se queda con su cita del viernes, 18 de diciembre/)
  })
})

describe('a time that does not exist', () => {
  it('is asked back as the time it most likely is', () => {
    // "13:90" (5 Dec 2026).
    expect(impossibleTime(['¿Puede ser el jueves a las 13:90?'])).toEqual({ written: '13:90', meant: '13:30' })
    expect(impossibleTime(['a las 25:00'])).toEqual({ written: '25:00', meant: null })
    expect(impossibleTime(['a las 13:30'])).toBeNull()
    expect(impossibleTime(['son 13.90 €'])).toBeNull()
    expect(impossibleTimeNote({ written: '13:90', meant: '13:30' })).toMatch(/ask only "¿Te refieres a las 13:30\?"/)
  })

  it('is never called invalid in a reply', () => {
    expect(callsTimeInvalid('13:90 no es una hora válida. ¿Qué hora querías?')).toBe(true)
    expect(callsTimeInvalid('¿Te refieres a las 13:30?')).toBe(false)
  })
})

describe('"nothing free until" a closed day', () => {
  const source: FreeTimesSource = {
    from: '2026-12-07',
    to: '2026-12-27',
    groups: [{ truncatedAfter: null, days: [
      { date: '2026-12-09', times: ['16:00'] },
      { date: '2026-12-14', times: ['17:00'] },
      { date: '2026-12-15', times: ['17:00'] },
      { date: '2026-12-21', times: ['10:00'] },
      { date: '2026-12-25', times: ['12:00'] },
    ] }],
  }

  it('names the last day the clinic is open', () => {
    // "No tenemos huecos por la mañana hasta el domingo 20", and the lead
    // chose the Sunday (7 Dec 2026).
    const claim = noFreeTimeClaim('Por la mañana no tenemos huecos hasta el domingo 20.', '2026-12-07')!
    expect(claimEndOnClosedDay(claim.sentence, '2026-12-07', [source])).toBe('Por la mañana no tenemos huecos hasta el viernes 18.')
    expect(claimEndOnClosedDay('No tenemos huecos antes del domingo 20 de diciembre.', '2026-12-07', [source])).toBe('No tenemos huecos hasta el viernes 18 de diciembre.')
  })

  it('leaves a day that is open as it is', () => {
    expect(claimEndOnClosedDay('No tenemos huecos por la mañana hasta el viernes 18.', '2026-12-07', [source])).toBeNull()
    expect(claimEndOnClosedDay('No tenemos huecos antes del lunes 21.', '2026-12-07', [source])).toBeNull()
  })
})
