import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { matchClinicName, offeredAtClinic, toggledClinics } from '../../utils/typeClinics'
import { acceptedBookingInput, confirmationInWords, offerInWords, type StoredOffer } from '../../utils/receptionistOffers'
import { clinicDetailsSection } from '../../utils/receptionistClinic'
import { receptionistSlotGroups } from '../../utils/receptionistSlots'

// An account with several clinics: where each type is offered, where the
// receptionist works, and that a time is offered and booked at one clinic.

const CLINICS = [{ id: 'k1', name: 'Centro' }, { id: 'k2', name: 'Norte' }]
const team = [{ id: 'c1', full_name: 'Ana Ruiz' }, { id: 'c2', full_name: 'Bea Soler' }]
// What is free, by clinic, person and date.
let free: Record<string, Record<string, Record<string, string[]>>> = {}
let offers: { slots: unknown[] }[] = []

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/unattendedCancellation', () => ({ afterUnattendedCancellation: async () => {} }))
vi.mock('~/server/utils/receptionist', () => ({
  findChiropractor: async () => ({ error: 'nobody' }),
  loadReceptionistCalendar: async (_c: unknown, _a: unknown, cfg: { clinicIds?: string[] }, types: { onDuty?: boolean }[], _n: unknown, range: { from: Date }, ids: string[] | null) => {
    const day = new Date(range.from.getTime() + 12 * 3600_000).toISOString().slice(0, 10)
    const groups = CLINICS.filter((k) => offeredAtClinic(cfg.clinicIds, k.id)).flatMap((k) =>
      (ids ?? team.map((m) => m.id)).map((id) => ({ clinicId: k.id, clinicName: k.name, days: [{ date: day, times: free[k.id]?.[id]?.[day] ?? [] }] })))
    // The places with whoever is on duty, where a clinic has them.
    if (types[0]?.onDuty) for (const k of CLINICS) if (offeredAtClinic(cfg.clinicIds, k.id) && free[k.id]?.duty) groups.push({ clinicId: k.id, clinicName: k.name, onDuty: true, days: [{ date: day, times: free[k.id]!.duty![day] ?? [] }] } as never)
    return { availability: groups.length ? { groups } : null }
  },
}))
vi.mock('~/server/utils/receptionistAudit', () => ({ receptionistServiceClient: () => ({}) }))

function fakeService() {
  return {
    from: (table: string) => {
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'is', 'in', 'gt', 'gte', 'order', 'limit']) query[method] = () => query
      const data = table === 'clinics' ? CLINICS : table === 'receptionist_offers' ? offers : table === 'team_members' ? team : []
      query.then = (resolve: (value: unknown) => unknown) => resolve({ data, error: null })
      return query
    },
  }
}

const adjustment = { id: 't-adj', name: 'Ajuste', durationMinutes: 30, stage: 'adjustment', practitionerIds: [] }

function ctx(opts: { type?: typeof adjustment & { onDuty?: boolean }; clinicIds?: string[]; appointments?: Record<string, unknown>[] } = {}) {
  return {
    event: {},
    service: fakeService(),
    accountId: 'a1',
    timeZone: 'Europe/Madrid',
    config: { slotsPerReply: 2, clinicIds: opts.clinicIds ?? [] },
    types: [opts.type ?? adjustment],
    booked: { appointments: opts.appointments ?? [], types: [adjustment] },
    changesWithoutComing: 0,
    practitionerIds: null,
    person: { kind: 'patient', patientId: 'p1' },
    conversation: { key: 'patient:p1' },
    onBooked: async () => {},
    theirWords: [],
  } as never
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-07T09:00:00Z'))
  free = {}
  offers = []
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a list of clinics', () => {
  it('is every clinic when empty', () => {
    expect(offeredAtClinic([], 'k1')).toBe(true)
    expect(offeredAtClinic(undefined, 'k1')).toBe(true)
    expect(offeredAtClinic(['k2'], 'k1')).toBe(false)
  })

  it('saves every clinic on as none, and never the last one off', () => {
    expect(toggledClinics([], ['k1', 'k2'], 'k1', false)).toEqual(['k2'])
    expect(toggledClinics(['k2'], ['k1', 'k2'], 'k1', true)).toEqual([])
    expect(toggledClinics(['k2'], ['k1', 'k2'], 'k2', false)).toEqual(['k2'])
  })

  it('finds the clinic somebody named', () => {
    const clinics = [{ name: 'Clínica Norte' }, { name: 'Clínica Sur' }]
    expect(matchClinicName(clinics, 'norte')).toEqual({ name: 'Clínica Norte' })
    expect(matchClinicName(clinics, 'clinica')).toBe('ambiguous')
    expect(matchClinicName(clinics, 'Este')).toBeNull()
  })
})

describe('the calendar', () => {
  it('lists a type only at the clinics it is offered at', () => {
    const hours = { mon: [['09:00', '10:00']], tue: [['09:00', '10:00']], wed: [], thu: [], fri: [], sat: [], sun: [] } as never
    const found = receptionistSlotGroups({
      now: new Date('2026-12-07T06:00:00Z'),
      clinics: CLINICS.map((c) => ({ ...c, timeZone: 'Europe/Madrid', businessHours: hours })),
      practitioners: [{ id: 'c1', businessHours: hours, clinicIds: ['k1', 'k2'] }],
      types: [{ ...adjustment, clinicIds: ['k2'] }] as never,
      appointments: [],
      blocks: [],
      bookingWindowDays: 2,
      minimumNoticeMinutes: 0,
    })
    expect([...new Set(found!.groups.map((g) => g.clinicId))]).toEqual(['k2'])
  })

  it('lists places on duty only at the clinics the type is offered at', () => {
    const starts = ['2026-12-07T09:00:00Z']
    const found = receptionistSlotGroups({
      now: new Date('2026-12-07T06:00:00Z'),
      clinics: CLINICS.map((c) => ({ ...c, timeZone: 'Europe/Madrid', businessHours: null })),
      practitioners: [],
      types: [{ ...adjustment, clinicIds: ['k2'], dutyStarts: { k1: starts, k2: starts } }] as never,
      appointments: [],
      blocks: [],
      bookingWindowDays: 2,
      minimumNoticeMinutes: 0,
    })
    expect(found!.groups.map((g) => [g.clinicId, g.onDuty])).toEqual([['k2', true]])
  })
})

describe('offer_times', () => {
  const at = (time: string, clinic?: string) => ({ date: '2026-12-10', time, ...(clinic ? { clinic } : {}) })

  it('keeps the clinic each time is at, and tells the reply', async () => {
    free = { k2: { c2: { '2026-12-10': ['17:00'] } } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx(), offered)({ times: [at('17:00')], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(false)
    expect(result.content).toContain('at Norte')
    expect(offered.mock.calls[0]![1].slots[0]).toMatchObject({ clinicId: 'k2', clinicName: 'Norte', practitionerId: 'c2' })
  })

  it('asks which clinic when the time is free at both', async () => {
    free = { k1: { c1: { '2026-12-10': ['17:00'] } }, k2: { c2: { '2026-12-10': ['17:00'] } } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const tool = offerTimesTool(ctx(), offered)
    const first = await tool({ times: [at('17:00')], appointment_type: 'Ajuste' })
    expect(first.isError).toBe(true)
    expect(first.content).toMatch(/more than one clinic.*Centro, Norte/)
    expect(offered).not.toHaveBeenCalled()
    const second = await tool({ times: [at('17:00', 'Norte')], appointment_type: 'Ajuste' })
    expect(second.isError).toBe(false)
    expect(offered.mock.calls[0]![1].slots[0]).toMatchObject({ clinicName: 'Norte', practitionerId: 'c2' })
  })

  it('keeps the clinic of a place with whoever is on duty, and names nobody', async () => {
    free = { k2: { duty: { '2026-12-10': ['17:00'] } } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const result = await offerTimesTool(ctx({ type: { ...adjustment, onDuty: true } }), offered)({ times: [at('17:00')], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(false)
    expect(result.content).toMatch(/at Norte.*whoever is on duty/)
    expect(offered.mock.calls[0]![1].slots[0]).toMatchObject({ clinicId: 'k2', practitionerId: null, practitionerName: null })
  })

  it('asks which clinic when it is on duty at one and with somebody at the other', async () => {
    free = { k1: { c1: { '2026-12-10': ['17:00'] } }, k2: { duty: { '2026-12-10': ['17:00'] } } }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const result = await offerTimesTool(ctx({ type: { ...adjustment, onDuty: true } }), vi.fn())({ times: [at('17:00')], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/more than one clinic.*Norte, Centro/)
  })

  it('refuses a clinic the receptionist does not work for', async () => {
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const result = await offerTimesTool(ctx({ clinicIds: ['k1'] }), vi.fn())({ times: [at('17:00', 'Norte')], appointment_type: 'Ajuste' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/Norte.*hand_over_to_colleague/)
  })

  it('moves a visit only within its own clinic', async () => {
    free = { k1: { c1: { '2026-12-10': ['17:00'] } } }
    const visit = { id: 'v1', startsAt: '2026-12-09T16:00:00Z', typeId: 't-adj', practitionerId: null, clinicId: 'k2', clinicName: 'Norte' }
    const { offerTimesTool } = await import('../../server/utils/receptionistBooking')
    const offered = vi.fn()
    const elsewhere = await offerTimesTool(ctx({ appointments: [visit] }), offered)({ times: [at('17:00')], move_visit_on: '2026-12-09 17:00' })
    expect(elsewhere.isError).toBe(true)
    expect(offered).not.toHaveBeenCalled()
    const notIts = await offerTimesTool(ctx({ appointments: [visit], clinicIds: ['k1'] }), offered)({ times: [at('17:00')], move_visit_on: '2026-12-09 17:00' })
    expect(notIts.content).toMatch(/That visit is at Norte.*hand_over_to_colleague/)
  })
})

describe('book_appointment', () => {
  it('asks which clinic when nothing says it, and refuses one it does not work for', async () => {
    free = { k1: { c1: { '2026-12-10': ['17:00'] } }, k2: { c2: { '2026-12-10': ['17:00'] } } }
    const { bookingTool } = await import('../../server/utils/receptionistBooking')
    const unclear = await bookingTool(ctx())({ appointment_type: 'Ajuste', date: '2026-12-10', time: '17:00' })
    expect(unclear.isError).toBe(true)
    expect(unclear.content).toMatch(/free at Centro and at Norte\. Ask which clinic/)
    const notIts = await bookingTool(ctx({ clinicIds: ['k1'] }))({ appointment_type: 'Ajuste', date: '2026-12-10', time: '17:00', clinic: 'Norte' })
    expect(notIts.content).toMatch(/Norte.*hand_over_to_colleague/)
  })

  it('takes the clinic the time was offered at, and not another where it is free', async () => {
    free = { k1: { c1: { '2026-12-10': ['17:00'] } } }
    offers = [{ slots: [{ date: '2026-12-10', time: '17:00', clinicId: 'k2', clinicName: 'Norte' }] }]
    const { bookingTool } = await import('../../server/utils/receptionistBooking')
    const result = await bookingTool(ctx())({ appointment_type: 'Ajuste', date: '2026-12-10', time: '17:00' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/is not free/)
  })
})

describe('the words', () => {
  const slot = (time: string, clinicName?: string) => ({ date: '2026-12-10', time, ...(clinicName ? { clinicName } : {}) })
  const offer = (moveVisitOn: string | null) => ({ typeName: moveVisitOn ? null : 'Ajuste', moveVisitOn, anyChiropractor: false, pinned: false }) as unknown as StoredOffer

  it('say the clinic, once when it is the same', () => {
    const same = offerInWords([slot('10:00', 'Norte'), slot('11:00', 'Norte')], 'es')
    expect(same.match(/en Norte/g)).toHaveLength(1)
    const both = offerInWords([slot('10:00', 'Centro'), slot('11:00', 'Norte')], 'es')
    expect(both).toMatch(/10:00 en Centro.*11:00 en Norte/)
    expect(offerInWords([slot('10:00'), slot('11:00')], 'es')).not.toMatch(/ en /)
  })

  it('confirm the clinic', () => {
    const details = { moved: false, typeName: 'Ajuste', slot: slot('10:00'), practitionerName: null, quiet: false, address: null, near: [], earlierOffer: false, noticeRuleMayApply: false, forSomeoneElse: false } as never
    expect(confirmationInWords({ ...(details as object), clinicName: 'Norte' } as never, 'es')).toContain('en Norte')
    expect(confirmationInWords(details, 'es')).not.toContain('en Norte')
  })

  it('book an accepted time at its clinic, and a move without naming one', () => {
    expect(acceptedBookingInput(offer(null), slot('10:00', 'Norte'), null)).toMatchObject({ clinic: 'Norte' })
    expect(acceptedBookingInput(offer('2026-12-09 17:00'), slot('10:00', 'Norte'), null)).not.toHaveProperty('clinic')
  })
})

describe('the clinics in the prompt', () => {
  const clinic = (name: string, arrangesVisits?: boolean) => ({ name, address: 'Calle Inventada 1', phone: null, email: null, clinicHours: null, practitionerHours: [], ...(arrangesVisits === undefined ? {} : { arrangesVisits }) })

  it('says where it arranges visits only when it is not everywhere', () => {
    expect(clinicDetailsSection([clinic('Centro', true), clinic('Norte', false)])).toMatch(/You arrange visits only at Centro\. At Norte your colleagues do/)
    expect(clinicDetailsSection([clinic('Centro'), clinic('Norte')])).not.toMatch(/You arrange visits/)
  })
})
