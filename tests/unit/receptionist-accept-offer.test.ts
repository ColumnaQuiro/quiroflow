import { beforeEach, describe, expect, it, vi } from 'vitest'

// A time accepted from the receptionist's offer, booked by code
// (server/utils/receptionistOffers.ts) -- and the one nobody booked, found by
// the 15-minute job.

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({ findChiropractor: () => null, loadReceptionistCalendar: async () => ({}) }))
const book = vi.fn()
vi.mock('~/server/utils/receptionistBooking', () => ({ bookingTool: () => book }))
const announce = vi.fn(async (..._args: unknown[]) => {})
vi.mock('~/server/utils/receptionistSend', () => ({ announceHandover: (...args: unknown[]) => announce(...args) }))
const { acceptOfferedTime, choseAutoOfferedTime, handOverAcceptedUnbooked, keepOffer, leadsWhoChoseThroughHandover } = await import('../../server/utils/receptionistOffers')

type Row = Record<string, any>

/** Enough of the Supabase client for these reads and writes, over rows in memory. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: ((row: Row) => boolean)[] = []
    let patch: Row | null = null
    let removing = false
    let limit = Infinity
    let order: { column: string; ascending: boolean } | null = null
    const matching = () => {
      let found = rows.filter((row) => filters.every((f) => f(row)))
      if (order) found = [...found].sort((a, b) => String(a[order!.column]).localeCompare(String(b[order!.column])) * (order!.ascending ? 1 : -1))
      return found.slice(0, limit)
    }
    const run = () => {
      const found = matching()
      if (patch) for (const row of found) Object.assign(row, patch)
      if (removing) for (const row of found) rows.splice(rows.indexOf(row), 1)
      return { data: found, error: null }
    }
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      gt: (c: string, v: string) => (filters.push((r) => r[c] > v), q),
      lte: (c: string, v: string) => (filters.push((r) => r[c] <= v), q),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
      order: (column: string, opts?: { ascending?: boolean }) => ((order = { column, ascending: opts?.ascending !== false }), q),
      limit: (n: number) => ((limit = n), q),
      update: (values: Row) => ((patch = values), q),
      delete: () => ((removing = true), q),
      insert: async (values: Row | Row[]) => {
        for (const value of Array.isArray(values) ? values : [values]) rows.push({ id: `row-${rows.length + 1}`, status: 'open', created_at: new Date().toISOString(), ...value })
        return { error: null }
      },
      upsert: async (value: Row) => (rows.push(value), { error: null }),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    }
    return q
  }
  return { from, tables }
}

const ACCOUNT = 'acc-1'
const PATIENT = '11111111-1111-4111-8111-111111111111'
const SLOTS = [
  { date: '2026-12-02', time: '16:30', practitionerId: 'p-1', practitionerName: 'Marta Ríos' },
  { date: '2026-12-09', time: '17:15', practitionerId: 'p-1', practitionerName: 'Marta Ríos' },
]
const offerRow = (over: Row = {}) => ({ id: 'offer-1', account_id: ACCOUNT, conversation_key: PATIENT, slots: SLOTS, type_name: null, move_visit_on: '2026-11-26 09:30', pinned: false, any_chiropractor: false, auto: true, status: 'open', created_at: '2026-11-23T09:30:20.000Z', ...over })
const BOOKED = { moved: true, typeName: 'Mantenimiento', slot: { date: '2026-12-02', time: '16:30' }, practitionerName: 'Marta Ríos', quiet: false, address: null, near: [], earlierOffer: false, noticeRuleMayApply: false, forSomeoneElse: false }
const ours = { createdAt: '2026-11-23T09:30:17.000Z', sentByAi: true, automated: false }

function accept(db: ReturnType<typeof fakeDb>, over: Partial<Parameters<typeof acceptOfferedTime>[0]> = {}) {
  return acceptOfferedTime({ service: db, accountId: ACCOUNT, conversationKey: PATIENT, actions: {} as any, ours, inbound: ['miércoles 2 · 16:30'], language: 'es', newPersonReady: true, ...over })
}

beforeEach(() => {
  book.mockReset()
  announce.mockClear()
  vi.useFakeTimers({ now: new Date('2026-11-23T10:00:00.000Z') })
})

describe('a time accepted from its offer', () => {
  it('is moved in code, with the visit the offer was for, and confirmed with no model', async () => {
    book.mockResolvedValue({ content: 'Moved.', isError: false, booked: BOOKED })
    const result = await accept(fakeDb({ receptionist_offers: [offerRow()] }))
    expect(book).toHaveBeenCalledWith({ date: '2026-12-02', time: '16:30', move_visit_on: '2026-11-26 09:30' })
    expect(result?.kind).toBe('reply')
    if (result?.kind !== 'reply') return
    expect(result.run.text).toBe('Hecho: tu cita queda cambiada al miércoles 2 de diciembre a las 16:30, con Marta.')
    expect(result.run.inCode).toBe(true)
    expect(result.run.usage.rounds).toBe(0)
    expect(result.run.toolUses).toEqual([{ name: 'book_appointment', input: { date: '2026-12-02', time: '16:30', move_visit_on: '2026-11-26 09:30' }, ok: true }])
    expect(result.run.checks).toEqual(['accepted_in_code'])
  })

  it('books a new visit as the type it was offered as, with the chiropractor it was offered with', async () => {
    // 23 Nov 2026: offered "with another chiropractor", booked with their own.
    book.mockResolvedValue({ content: 'Booked.', isError: false, booked: { ...BOOKED, moved: false } })
    await accept(fakeDb({ receptionist_offers: [offerRow({ move_visit_on: null, type_name: 'Mantenimiento', pinned: true, any_chiropractor: true })] }))
    expect(book).toHaveBeenCalledWith({ date: '2026-12-02', time: '16:30', appointment_type: 'Mantenimiento', chiropractor: 'Marta Ríos', any_chiropractor: true })
  })

  it('reads words as well as a tap', async () => {
    book.mockResolvedValue({ content: 'Moved.', isError: false, booked: { ...BOOKED, slot: { date: '2026-12-09', time: '17:15' } } })
    const result = await accept(fakeDb({ receptionist_offers: [offerRow()] }), { inbound: ['El miércoles 9 me viene genial'] })
    expect(book).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-12-09', time: '17:15' }))
    expect(result?.kind).toBe('reply')
  })

  it("is the model's when the booking is refused", async () => {
    book.mockResolvedValue({ content: '16:30 on 2026-12-02 was taken a moment ago.', isError: true })
    expect(await accept(fakeDb({ receptionist_offers: [offerRow()] }))).toBeNull()
  })

  it('hands the model a booking whose confirmation needs its words', async () => {
    book.mockResolvedValue({ content: 'Moved. They have done that twice before.', isError: false, booked: { ...BOOKED, noticeRuleMayApply: true } })
    const result = await accept(fakeDb({ receptionist_offers: [offerRow()] }))
    expect(result).toEqual({ kind: 'booked', input: { date: '2026-12-02', time: '16:30', move_visit_on: '2026-11-26 09:30' }, details: { ...BOOKED, noticeRuleMayApply: true }, note: 'Moved. They have done that twice before.' })
  })

  it.each([
    ['something was said after the offer', { ours: { ...ours, createdAt: '2026-11-23T09:40:00.000Z' } }],
    ['a person wrote last', { ours: { ...ours, sentByAi: false } }],
    ['a reminder went out last', { ours: { ...ours, automated: true } }],
    ['they asked for something else', { inbound: ['Me gustaría cita por la tarde'] }],
    ['they tapped "another day"', { inbound: ['Otro día'] }],
  ])('books nothing when %s', async (_name, over) => {
    expect(await accept(fakeDb({ receptionist_offers: [offerRow()] }), over as any)).toBeNull()
    expect(book).not.toHaveBeenCalled()
  })

  it('books nothing from an offer already closed', async () => {
    expect(await accept(fakeDb({ receptionist_offers: [offerRow({ status: 'booked' })] }))).toBeNull()
    expect(await accept(fakeDb({ receptionist_offers: [offerRow({ created_at: '2026-11-10T09:30:20.000Z' })] }), { ours: { ...ours, createdAt: '2026-11-10T09:30:17.000Z' } })).toBeNull()
    expect(book).not.toHaveBeenCalled()
  })
})

describe('a time tapped from an offer that went with a handover', () => {
  // The reply that offered the times also handed the conversation over; the
  // patient tapped one, thanked, and nothing booked it (8 Dec 2026).
  const chose = (db: ReturnType<typeof fakeDb>, inbound: string[]) => choseAutoOfferedTime({ service: db, accountId: ACCOUNT, conversationKey: PATIENT, ours, inbound })

  it('is a time the code can book through the handover', async () => {
    expect(await chose(fakeDb({ receptionist_offers: [offerRow()] }), ['miércoles 2 · 16:30', 'Gracias y disculpa las molestias.', 'El miércoles 2 estoy ahí'])).toBe(true)
  })

  it('is not, from an offer the code may not book alone, or for anything but the time', async () => {
    expect(await chose(fakeDb({ receptionist_offers: [offerRow({ auto: false })] }), ['miércoles 2 · 16:30'])).toBe(false)
    expect(await chose(fakeDb({ receptionist_offers: [offerRow()] }), ['miércoles 2 · 16:30', '¿y lo de la muela se lo decís?'])).toBe(false)
    expect(await chose(fakeDb({ receptionist_offers: [offerRow()] }), ['Gracias'])).toBe(false)
  })

  it('is not, once anything was said after the offer', async () => {
    expect(await choseAutoOfferedTime({ service: fakeDb({ receptionist_offers: [offerRow()] }), accountId: ACCOUNT, conversationKey: PATIENT, ours: { ...ours, sentByAi: false }, inbound: ['miércoles 2 · 16:30'] })).toBe(false)
    expect(await choseAutoOfferedTime({ service: fakeDb({ receptionist_offers: [offerRow()] }), accountId: ACCOUNT, conversationKey: PATIENT, ours: { ...ours, createdAt: '2026-11-23T09:40:00.000Z' }, inbound: ['miércoles 2 · 16:30'] })).toBe(false)
  })
})

describe('a time chosen that the code cannot book alone', () => {
  // 13 Nov 2026: a mother chose a time for her daughter, was asked the
  // daughter's name, did not answer, and the time was gone.
  const actions = { timeZone: 'Europe/Madrid', types: [{ name: 'Primera visita', durationMinutes: 45 }], booked: { appointments: [], types: [] } } as any
  const held = { receptionist_offers: [offerRow({ auto: false, move_visit_on: null, type_name: 'Primera visita' })], receptionist_slot_holds: [{ account_id: ACCOUNT, conversation_key: PATIENT, starts_at: '2026-12-09T16:15:00.000Z' }] }

  it.each([
    ['it is for someone else', held, {}],
    ['someone new has not given their details yet', { ...held, receptionist_offers: [offerRow({ type_name: 'Primera visita', move_visit_on: null })] }, { newPersonReady: false }],
  ])('is held for them, and the model told to book it or ask only for what is missing, when %s', async (_name, tables, over) => {
    const db = fakeDb(structuredClone(tables))
    const result = await accept(db, { actions, ...over })
    expect(result).toMatchObject({ kind: 'held', slot: { date: '2026-12-02', time: '16:30' } })
    expect(result?.kind === 'held' && result.note).toContain('Do not offer other times')
    expect(book).not.toHaveBeenCalled()
    // Only the chosen time, 16:30 in Madrid (15:30 UTC), for the visit's length, for twelve hours.
    expect(db.tables.receptionist_slot_holds).toEqual([
      { id: expect.any(String), status: 'open', created_at: expect.any(String), account_id: ACCOUNT, conversation_key: PATIENT, starts_at: '2026-12-02T15:30:00.000Z', ends_at: '2026-12-02T16:15:00.000Z', expires_at: '2026-11-23T22:00:00.000Z' },
    ])
  })

  it('is held no later than the time itself', async () => {
    vi.setSystemTime(new Date('2026-12-02T09:00:00.000Z'))
    const db = fakeDb(structuredClone({ ...held, receptionist_offers: [offerRow({ auto: false, move_visit_on: null, type_name: 'Primera visita', created_at: '2026-12-02T08:30:20.000Z' })] }))
    await accept(db, { actions, ours: { ...ours, createdAt: '2026-12-02T08:30:17.000Z' } })
    expect(db.tables.receptionist_slot_holds![0]!.expires_at).toBe('2026-12-02T15:30:00.000Z')
  })
})

describe('keeping an offer', () => {
  it('replaces the conversation\'s open one', async () => {
    const db = fakeDb({ receptionist_offers: [offerRow()] })
    await keepOffer(db, ACCOUNT, PATIENT, { slots: [SLOTS[1]!], typeName: null, moveVisitOn: '2026-11-26 09:30', pinned: false, anyChiropractor: false, auto: true })
    expect(db.tables.receptionist_offers!.map((row) => row.status)).toEqual(['superseded', 'open'])
    expect(db.tables.receptionist_offers![1]).toMatchObject({ conversation_key: PATIENT, slots: [SLOTS[1]], move_visit_on: '2026-11-26 09:30', auto: true })
  })
})

describe('a time accepted that the diary does not have', () => {
  const tap = { account_id: ACCOUNT, patient_id: PATIENT, direction: 'inbound', body_preview: 'miércoles 2 · 16:30', created_at: '2026-11-23T09:35:00.000Z' }
  const tables = (over: Record<string, Row[]> = {}) => ({
    receptionist_offers: [offerRow()],
    whatsapp_messages: [tap],
    patient_app_messages: [],
    appointments: [],
    inbox_reply_drafts: [],
    clinics: [{ account_id: ACCOUNT, timezone: 'Europe/Madrid', archived_at: null, created_at: '2026-01-01' }],
    patients: [{ id: PATIENT, account_id: ACCOUNT, first_name: 'Lucía' }],
    ...over,
  })

  it('is passed to a person, with the time, once', async () => {
    const db = fakeDb(tables())
    expect(await handOverAcceptedUnbooked(db)).toEqual([{ key: PATIENT, outcome: 'handed_over' }])
    expect(announce).toHaveBeenCalledTimes(1)
    expect(announce.mock.calls[0]![4]).toContain('miércoles 2 de diciembre a las 16:30')
    expect(db.tables.receptionist_offers![0]!.status).toBe('alerted')
    expect(db.tables.inbox_reply_drafts![0]).toMatchObject({ conversation_key: PATIENT, handed_over_at: expect.any(String) })
    expect(await handOverAcceptedUnbooked(db)).toEqual([])
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it('is closed when the visit is there', async () => {
    // 16:30 in Madrid in December is 15:30 UTC.
    const db = fakeDb(tables({ appointments: [{ id: 'a-1', account_id: ACCOUNT, patient_id: PATIENT, starts_at: '2026-12-02T15:30:00.000Z', status: 'booked', deleted_at: null }] }))
    expect(await handOverAcceptedUnbooked(db)).toEqual([{ key: PATIENT, outcome: 'booked' }])
    expect(announce).not.toHaveBeenCalled()
  })

  it('is left to whoever has answered them since', async () => {
    const db = fakeDb(tables({ whatsapp_messages: [tap, { account_id: ACCOUNT, patient_id: PATIENT, direction: 'outbound', body_preview: 'Te lo miro', created_at: '2026-11-23T09:36:00.000Z' }] }))
    expect(await handOverAcceptedUnbooked(db)).toEqual([{ key: PATIENT, outcome: 'answered' }])
    expect(announce).not.toHaveBeenCalled()
  })

  describe('when the receptionist asked for what the booking needs', () => {
    const asked = { account_id: ACCOUNT, patient_id: PATIENT, direction: 'outbound', sent_by_ai: true, body_preview: '¿Cómo se llama tu hija y cuál es su móvil?', created_at: '2026-11-23T09:36:00.000Z' }

    it('waits for their answer for two hours', async () => {
      expect(await handOverAcceptedUnbooked(fakeDb(tables({ whatsapp_messages: [tap, asked] })))).toEqual([])
      expect(announce).not.toHaveBeenCalled()
    })

    it('is passed to a person when nothing came back, saying the details were asked for', async () => {
      vi.setSystemTime(new Date('2026-11-23T11:40:00.000Z'))
      const db = fakeDb(tables({ whatsapp_messages: [tap, asked] }))
      expect(await handOverAcceptedUnbooked(db)).toEqual([{ key: PATIENT, outcome: 'handed_over' }])
      expect(announce.mock.calls[0]![4]).toContain('le pedí los datos')
    })

    it('is left alone once they answer', async () => {
      vi.setSystemTime(new Date('2026-11-23T11:40:00.000Z'))
      const answer = { account_id: ACCOUNT, patient_id: PATIENT, direction: 'inbound', body_preview: 'Lucía Pérez, 600000000', created_at: '2026-11-23T09:50:00.000Z' }
      expect(await handOverAcceptedUnbooked(fakeDb(tables({ whatsapp_messages: [tap, asked, answer] })))).toEqual([])
      expect(announce).not.toHaveBeenCalled()
    })
  })

  it('is passed to a person when the tap came with a thanks', async () => {
    // A tap and "Vale gracias perdón" read as no choice at all, so this job
    // never found the accepted time either (1 Dec 2026).
    const thanks = { ...tap, body_preview: 'Vale gracias perdón', created_at: '2026-11-23T09:35:20.000Z' }
    expect(await handOverAcceptedUnbooked(fakeDb(tables({ whatsapp_messages: [tap, thanks] })))).toEqual([{ key: PATIENT, outcome: 'handed_over' }])
  })

  it('waits while the reply may still be on its way, and for an answer that accepts nothing', async () => {
    expect(await handOverAcceptedUnbooked(fakeDb(tables({ whatsapp_messages: [{ ...tap, created_at: '2026-11-23T09:55:00.000Z' }] })))).toEqual([])
    expect(await handOverAcceptedUnbooked(fakeDb(tables({ whatsapp_messages: [{ ...tap, body_preview: 'Otro día' }] })))).toEqual([])
    expect(announce).not.toHaveBeenCalled()
  })
})

describe('a lead a person already has', () => {
  // 26 Dec 2026: one time offered in the reply that also handed the lead
  // over, tapped 50 minutes later; nothing booked it and nobody was told.
  const LEAD = '22222222-2222-4222-8222-222222222222'
  const KEY = `lead:${LEAD}`
  const offerSent = { account_id: ACCOUNT, lead_id: LEAD, direction: 'outbound', sent_by_ai: true, body_preview: '¿Cuál te viene mejor?', created_at: '2026-11-23T09:30:17.000Z' }
  const tap = { account_id: ACCOUNT, lead_id: LEAD, direction: 'inbound', body_preview: 'miércoles 2 · 16:30', created_at: '2026-11-23T09:35:00.000Z' }
  const lead = (over: Row = {}) => ({ id: LEAD, account_id: ACCOUNT, full_name: 'Lucía', patient_id: null, ai_state: 'needs_human', ai_draft_body: null, ai_drafted_through_at: '2026-11-23T09:29:00.000Z', deleted_at: null, ...over })
  const tables = (over: Record<string, Row[]> = {}) => ({
    receptionist_offers: [offerRow({ conversation_key: KEY, move_visit_on: null, type_name: 'Primera visita' })],
    whatsapp_messages: [offerSent, tap],
    leads: [lead()],
    // The handover that went with the offer: before the tap, so it does not name the time.
    staff_tasks: [{ id: 't-1', account_id: ACCOUNT, lead_id: LEAD, receptionist_handover: true, created_at: '2026-11-23T09:30:21.000Z' }],
    appointments: [],
    clinics: [],
    ...over,
  })

  it('is read again when they tap a time from the last offer', async () => {
    expect(await leadsWhoChoseThroughHandover(fakeDb(tables()), [ACCOUNT])).toEqual([{ id: LEAD, accountId: ACCOUNT, newestInboundAt: tap.created_at }])
  })

  it.each([
    ['they wrote anything else', { whatsapp_messages: [offerSent, { ...tap, body_preview: '¿Y cuánto cuesta?' }] }],
    ['a colleague wrote after the offer', { whatsapp_messages: [offerSent, { ...offerSent, sent_by_ai: false, created_at: '2026-11-23T09:33:00.000Z' }, tap] }],
    ['somebody took the conversation over', { leads: [lead({ ai_state: 'paused' })] }],
    ['the tap was already read', { leads: [lead({ ai_drafted_through_at: tap.created_at })] }],
    ['the code may not book the offer alone', { receptionist_offers: [offerRow({ conversation_key: KEY, auto: false })] }],
  ])('stays the colleague\'s when %s', async (_name, over) => {
    expect(await leadsWhoChoseThroughHandover(fakeDb(tables(over as Record<string, Row[]>)), [ACCOUNT])).toEqual([])
  })

  it('has the accepted time told to a person when nothing booked it', async () => {
    const db = fakeDb(tables())
    expect(await handOverAcceptedUnbooked(db)).toEqual([{ key: KEY, outcome: 'handed_over' }])
    expect(announce.mock.calls[0]![4]).toContain('miércoles 2 de diciembre a las 16:30')
    expect(db.tables.receptionist_offers![0]!.status).toBe('alerted')
    expect(await handOverAcceptedUnbooked(db)).toEqual([])
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['handed over since they accepted', { staff_tasks: [{ id: 't-2', account_id: ACCOUNT, lead_id: LEAD, receptionist_handover: true, created_at: '2026-11-23T09:36:00.000Z' }] }, 'person'],
    ['answered by a colleague since', { whatsapp_messages: [offerSent, tap, { ...offerSent, sent_by_ai: false, created_at: '2026-11-23T09:40:00.000Z' }] }, 'answered'],
    ['taken over by somebody', { leads: [lead({ ai_state: 'paused' })] }, 'person'],
  ])('is not told twice when %s', async (_name, over, outcome) => {
    expect(await handOverAcceptedUnbooked(fakeDb(tables(over as Record<string, Row[]>)))).toEqual([{ key: KEY, outcome }])
    expect(announce).not.toHaveBeenCalled()
  })
})

describe('a patient handed over in the reply that offered the time', () => {
  const tap = { account_id: ACCOUNT, patient_id: PATIENT, direction: 'inbound', body_preview: 'miércoles 2 · 16:30', created_at: '2026-11-23T09:35:00.000Z' }
  const run = (handedOverAt: string) =>
    handOverAcceptedUnbooked(fakeDb({ receptionist_offers: [offerRow()], whatsapp_messages: [tap], patient_app_messages: [], appointments: [], clinics: [], patients: [], inbox_reply_drafts: [{ account_id: ACCOUNT, conversation_key: PATIENT, handed_over_at: handedOverAt }] }))

  it('is told to a person only if the handover came before the tap', async () => {
    expect(await run('2026-11-23T09:30:21.000Z')).toEqual([{ key: PATIENT, outcome: 'handed_over' }])
    expect(await run('2026-11-23T09:36:00.000Z')).toEqual([{ key: PATIENT, outcome: 'person' }])
  })
})
