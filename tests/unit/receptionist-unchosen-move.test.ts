import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asksToMoveVisit, confirmsVisitStays, givesUpTheVisit, keepsTheVisit, unchosenMoveCancelledText, unchosenMoveDue, unchosenMoveVisitInWords } from '~/utils/receptionistUnchosenMove'

// A visit somebody asked to change and chose no new time for: cancelled by
// the 15-minute job (server/utils/receptionistUnchosenMove.ts), so the time
// goes back to the diary. Every phrase below is one a patient really wrote
// between 25 Nov and 20 Dec 2026.

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
const send = vi.fn(async (..._args: unknown[]) => {})
const note = vi.fn(async (..._args: unknown[]) => {})
const announce = vi.fn(async (..._args: unknown[]) => {})
vi.mock('~/server/utils/receptionistSend', () => ({
  sendAsReceptionist: (...args: unknown[]) => send(...args),
  noteInConversation: (...args: unknown[]) => note(...args),
  announceHandover: (...args: unknown[]) => announce(...args),
}))
const after = vi.fn(async (..._args: unknown[]) => {})
vi.mock('~/server/utils/unattendedCancellation', () => ({ afterUnattendedCancellation: (...args: unknown[]) => after(...args) }))
let answering = true
vi.mock('~/server/utils/receptionistHeld', () => ({ accountsAnsweringNow: async (_s: unknown, ids: string[]) => new Set(answering ? ids : []) }))
let paused = false
vi.mock('~/server/utils/receptionistPause', () => ({ isAiPaused: async () => paused }))
vi.mock('~/server/utils/requireGrowth', () => ({ hasReceptionist: () => true }))
vi.mock('~/server/utils/whatsappSend', () => ({ isWithin24hWindow: (at: string | null) => Boolean(at) && Date.now() - new Date(at!).getTime() < 24 * 3600_000 }))
let writer: unknown = null
vi.mock('~/server/utils/receptionistAudit', () => ({ receptionistServiceClient: () => writer }))
vi.stubGlobal('getRequestURL', () => new URL('https://app.example.test/api/automations/handover-reminder-cron'))
const { cancelUnchosenMoves } = await import('../../server/utils/receptionistUnchosenMove')

describe('asksToMoveVisit', () => {
  it.each([
    'Cambiar cita',
    'Acabo de ver que mañana tengo médico a las 18:15. Cámbiame de cita porfa',
    'Hola Marion! Necesito cambiar la cita del jueves, tengo trabajo y no podré ir.',
    'Buenas tardes para si puedes cambiar la cita del jueves . El jueves no puedo',
    'Anúlame la cita de mañana',
  ])('a request to change: %s', (text) => expect(asksToMoveVisit(text)).toBe(true))

  // How somebody turns down an earlier time the clinic offered them unasked:
  // their visit is one they never asked to give up.
  it.each(['No puedo ese día', 'Mañana no me va bien', 'Confirmar'])('not a request: %s', (text) => expect(asksToMoveVisit(text)).toBe(false))
})

describe('givesUpTheVisit', () => {
  it.each([
    'Cambiar cita',
    'Hola Marion! Necesito cambiar la cita del jueves, tengo trabajo y no podré ir.',
    'Buenas tardes para si puedes cambiar la cita del jueves . El jueves no puedo',
    'Mañana no puedo ir, ¿me la podéis cambiar?',
    '¿Me puedes anular la cita?',
    "I can't make it tomorrow, could you change it?",
  ])('gives it up: %s', (text) => expect(givesUpTheVisit(text)).toBe(true))

  it.each([
    'Hola, perdona querría cambiar la hora a las 18h o antes, podría ser?, gracias',
    'Querría cambiar la hora a las 18h, si es posible',
    '¿Se puede mover a las 17:00?',
    'Could I move it to 5pm?',
    'Otro día',
  ])('only asks, or says nothing of it: %s', (text) => expect(givesUpTheVisit(text)).toBe(false))
})

describe('keepsTheVisit', () => {
  it.each([
    'Lo dejamos como está',
    'Ninguna. Mejor no cambio la hora',
    'Volvemos a la cita de mañana',
    'Confirmar',
    'Mantener.',
  ])('keeps it: %s', (text) => expect(keepsTheVisit(text)).toBe(true))

  it.each([
    'Otro día',
    'Todavía no lo tengo claro, en cuanto tenga una fecha les escribiré gracias',
    'Hola perdona este mes no puedo ir ya te diré para enero gracias',
    'Por las mañanas',
  ])('does not: %s', (text) => expect(keepsTheVisit(text)).toBe(false))
})

describe('confirmsVisitStays', () => {
  it('reads the receptionist confirming a visit they kept', () => {
    expect(confirmsVisitStays('Tu cita del jueves 17 de diciembre a las 11:15 se mantiene. No hay problema, gracias por tu paciencia.')).toBe(true)
    expect(confirmsVisitStays('Tu cita se queda como está: mañana, miércoles 9 de diciembre, a las 17:45 con Jordana.')).toBe(true)
  })

  it('is not the handover of a visit moved too often', () => {
    expect(confirmsVisitStays('Tu cita del miércoles 16 de diciembre a las 10:30 sigue como está hasta que se cambie; mi compañera te escribe.')).toBe(false)
  })
})

describe('unchosenMoveDue', () => {
  const now = new Date('2026-12-20T17:45:00.000Z')
  const visit = '2026-12-21T17:00:00.000Z'

  it('once the offer and the conversation have been quiet for fifteen minutes', () => {
    expect(unchosenMoveDue({ offerAt: '2026-12-20T17:22:00.000Z', lastMessageAt: '2026-12-20T17:27:00.000Z', visitStartsAt: visit, now })).toBe(true)
  })

  it('not while they are still writing', () => {
    expect(unchosenMoveDue({ offerAt: '2026-12-20T17:22:00.000Z', lastMessageAt: '2026-12-20T17:40:00.000Z', visitStartsAt: visit, now })).toBe(false)
  })

  it('not for a visit already begun, nor for an offer that is history', () => {
    expect(unchosenMoveDue({ offerAt: '2026-12-20T17:22:00.000Z', lastMessageAt: '2026-12-20T17:22:00.000Z', visitStartsAt: '2026-12-20T17:30:00.000Z', now })).toBe(false)
    expect(unchosenMoveDue({ offerAt: '2026-12-19T17:22:00.000Z', lastMessageAt: '2026-12-19T17:22:00.000Z', visitStartsAt: visit, now })).toBe(false)
  })
})

describe('what they are told', () => {
  it('names the visit in words on the clinic\'s clock', () => {
    expect(unchosenMoveVisitInWords('2026-12-21T17:00:00.000Z', 'Europe/Madrid', 'es')).toBe('lunes 21 de diciembre a las 18:00')
    expect(unchosenMoveVisitInWords('2026-12-21T17:00:00.000Z', 'Europe/Madrid', 'en')).toBe('Monday 21 December at 18:00')
  })

  it('says it is cancelled, why, and that they can write when they know', () => {
    expect(unchosenMoveCancelledText('lucía', 'lunes 21 de diciembre a las 18:00', 'es')).toBe('Hola, Lucía. Como no hemos cerrado otra hora, he cancelado tu cita del lunes 21 de diciembre a las 18:00 para dejar el hueco libre. Cuando sepas qué día te viene bien, escríbeme y te busco hora.')
  })
})

type Row = Record<string, any>

/** Enough of the Supabase client for the job's reads and writes, over rows in memory. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: ((row: Row) => boolean)[] = []
    let patch: Row | null = null
    let limit = Infinity
    let order: { column: string; ascending: boolean } | null = null
    const run = () => {
      let found = rows.filter((row) => filters.every((f) => f(row)))
      if (order) found = [...found].sort((a, b) => String(a[order!.column]).localeCompare(String(b[order!.column])) * (order!.ascending ? 1 : -1))
      found = found.slice(0, limit)
      if (patch) for (const row of found) Object.assign(row, patch)
      return { data: found, error: null }
    }
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      gt: (c: string, v: string) => (filters.push((r) => r[c] > v), q),
      gte: (c: string, v: string) => (filters.push((r) => r[c] >= v), q),
      lte: (c: string, v: string) => (filters.push((r) => r[c] <= v), q),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
      not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), q),
      order: (column: string, opts?: { ascending?: boolean }) => ((order = { column, ascending: opts?.ascending !== false }), q),
      limit: (n: number) => ((limit = n), q),
      update: (values: Row) => ((patch = values), q),
      insert: async (value: Row) => (rows.push(value), { error: null }),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    }
    return q
  }
  return { from, tables }
}

const ACCOUNT = 'acc-1'
const PATIENT = '11111111-1111-4111-8111-111111111111'
// The conversation of 20 Dec 2026, with an invented person. Madrid is UTC+1.
const wa = (direction: 'inbound' | 'outbound', at: string, body: string, over: Row = {}) => ({ account_id: ACCOUNT, patient_id: PATIENT, direction, body_preview: body, sent_by_ai: direction === 'outbound', template_name: null, rule_id: null, automation_action_id: null, created_at: at, ...over })
const REMINDER = wa('outbound', '2026-12-20T16:47:00.000Z', 'Hola Lucía, te recordamos tu cita quiropráctica el día 21 de diciembre de 2026 a las 18:00h.', { sent_by_ai: false, template_name: 'recordatorio' })
const OFFER_MESSAGE = wa('outbound', '2026-12-20T17:22:10.000Z', 'Para cambiar tu primera visita del lunes 21 de diciembre a las 18:00, tengo el martes 22 a las 18:45 o el miércoles 30 a las 18:00. ¿Cuál te viene mejor?')

function world(conversation: Row[], over: { visit?: Row; offer?: Row } = {}) {
  return fakeDb({
    receptionist_offers: [{ id: 'offer-1', account_id: ACCOUNT, conversation_key: PATIENT, status: 'open', move_visit_on: '2026-12-21 18:00', created_at: '2026-12-20T17:22:15.000Z', slots: [{ date: '2026-12-22', time: '18:45', practitionerId: 'p-1', practitionerName: 'Natacha' }, { date: '2026-12-30', time: '18:00', practitionerId: 'p-1', practitionerName: 'Natacha' }], ...over.offer }],
    receptionist_config: [{ account_id: ACCOUNT, enabled: true }],
    subscriptions: [{ account_id: ACCOUNT }],
    whatsapp_messages: [REMINDER, wa('inbound', '2026-12-20T17:20:00.000Z', 'Cambiar cita'), OFFER_MESSAGE, ...conversation],
    patient_app_messages: [],
    inbox_reply_drafts: [],
    patients: [{ id: PATIENT, account_id: ACCOUNT, first_name: 'Lucía', preferred_language: 'es', do_not_contact: false, is_minor: false }],
    clinics: [{ account_id: ACCOUNT, timezone: 'Europe/Madrid', archived_at: null, created_at: '2026-01-01T00:00:00.000Z' }],
    appointments: [{ id: 'visit-1', account_id: ACCOUNT, patient_id: PATIENT, starts_at: '2026-12-21T17:00:00.000Z', created_at: '2026-12-01T10:00:00.000Z', status: 'booked', deleted_at: null, ...over.visit }],
    receptionist_reply_traces: [],
  })
}

const EVENT = {} as any

beforeEach(() => {
  send.mockClear()
  note.mockClear()
  announce.mockClear()
  after.mockClear()
  answering = true
  paused = false
  vi.useFakeTimers({ now: new Date('2026-12-20T17:45:00.000Z') })
})

describe('cancelUnchosenMoves', () => {
  it('cancels the visit of "Cambiar cita", "Otro día", "todavía no lo tengo claro", tells them, and frees the time', async () => {
    const db = world([
      wa('inbound', '2026-12-20T17:22:30.000Z', 'Otro día'),
      wa('outbound', '2026-12-20T17:24:00.000Z', '¿Qué días y a qué hora del día te van bien: por la mañana o por la tarde?'),
      wa('inbound', '2026-12-20T17:25:00.000Z', 'Todavía no lo tengo claro, en cuanto tenga una fecha les escribiré gracias'),
    ])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([{ key: PATIENT, outcome: 'cancelled' }])
    expect(db.tables.appointments![0]).toMatchObject({ status: 'cancelled', cancellation_reason: 'another_time' })
    expect(db.tables.receptionist_offers![0]!.status).toBe('superseded')
    expect(send.mock.calls[0]![4]).toBe('Hola, Lucía. Como no hemos cerrado otra hora, he cancelado tu cita del lunes 21 de diciembre a las 18:00 para dejar el hueco libre. Cuando sepas qué día te viene bien, escríbeme y te busco hora.')
    expect(String(note.mock.calls[0]![3])).toMatch(/^Cita del lunes 21 de diciembre a las 18:00 cancelada automáticamente: pidió cambiarla/)
    expect(after).toHaveBeenCalledWith(db, 'https://app.example.test', ACCOUNT, 'visit-1', PATIENT)
    expect(db.tables.receptionist_reply_traces![0]).toMatchObject({ model: 'code', outcome: 'sent', checks: ['unchosen_move_cancelled'] })
    // A second tick finds nothing left to do.
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('cancels it when they never answered the times', async () => {
    const db = world([])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([{ key: PATIENT, outcome: 'cancelled' }])
  })

  it('keeps it when they said they would keep it', async () => {
    const db = world([wa('inbound', '2026-12-20T17:23:00.000Z', 'Ninguna. Mejor no cambio la hora')])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([{ key: PATIENT, outcome: 'kept' }])
    expect(db.tables.appointments![0]!.status).toBe('booked')
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps it when the receptionist confirmed it stays, in words the code does not know', async () => {
    const db = world([
      wa('inbound', '2026-12-20T17:23:00.000Z', 'No te preocupes, lo dejamos para las 18, disculpa el mareo'),
      wa('outbound', '2026-12-20T17:24:00.000Z', 'Tu cita del lunes 21 de diciembre a las 18:00 se mantiene. No hay problema.'),
    ])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([{ key: PATIENT, outcome: 'kept' }])
    expect(db.tables.appointments![0]!.status).toBe('booked')
  })

  it('leaves alone a time they chose, which the accepted-time job books or passes on', async () => {
    const db = world([wa('inbound', '2026-12-20T17:23:00.000Z', 'martes 22 · 18:45')])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(db.tables.appointments![0]!.status).toBe('booked')
  })

  it('leaves it to a person who has written since', async () => {
    const db = world([wa('outbound', '2026-12-20T17:26:00.000Z', 'Hola Lucía, dime qué día te viene bien y te la cambio', { sent_by_ai: false })])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(db.tables.appointments![0]!.status).toBe('booked')
  })

  it('waits while they are still writing', async () => {
    const db = world([wa('inbound', '2026-12-20T17:40:00.000Z', 'Déjame mirar mi agenda')])
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
  })

  it('never cancels a visit they did not ask to change: an earlier time the clinic offered, turned down', async () => {
    const db = world([])
    db.tables.whatsapp_messages = [wa('inbound', '2026-12-20T17:20:00.000Z', 'No puedo ese día'), OFFER_MESSAGE]
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(db.tables.appointments![0]!.status).toBe('booked')
  })

  // 29 Dec 2026: the visit she would have kept was cancelled after 27 minutes.
  const QUESTION = 'Hola, perdona querría cambiar la hora a las 17h o antes, podría ser?, gracias'

  it('keeps a visit they only asked about moving, with the offer still open to choose from', async () => {
    const db = world([])
    db.tables.whatsapp_messages = [wa('inbound', '2026-12-20T17:20:00.000Z', QUESTION), OFFER_MESSAGE]
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(db.tables.appointments![0]!.status).toBe('booked')
    expect(db.tables.receptionist_offers![0]!.status).toBe('open')
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    ['said just before that they cannot come', '2026-12-20T17:19:00.000Z'],
    ['say so after the offer', '2026-12-20T17:23:00.000Z'],
  ])('still cancels it when they %s', async (_name, at) => {
    const db = world([])
    db.tables.whatsapp_messages = [wa('inbound', '2026-12-20T17:20:00.000Z', QUESTION), OFFER_MESSAGE, wa('inbound', at, 'Mañana no puedo ir')]
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([{ key: PATIENT, outcome: 'cancelled' }])
  })

  it('does nothing while the receptionist is not answering, or the conversation is paused', async () => {
    const db = world([])
    writer = db
    answering = false
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    answering = true
    paused = true
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(db.tables.appointments![0]!.status).toBe('booked')
  })

  it('cancels nothing it cannot tell them about', async () => {
    vi.setSystemTime(new Date('2026-12-21T16:30:00.000Z'))
    const db = world([], { offer: { created_at: '2026-12-21T07:00:00.000Z' } })
    db.tables.whatsapp_messages = [wa('inbound', '2026-12-20T09:00:00.000Z', 'Cambiar cita'), { ...OFFER_MESSAGE, created_at: '2026-12-21T07:00:00.000Z' }]
    writer = db
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([])
    expect(db.tables.appointments![0]!.status).toBe('booked')
  })

  it('tells a person when the message could not go out', async () => {
    const db = world([])
    writer = db
    send.mockRejectedValueOnce(new Error('WhatsApp refused it'))
    expect(await cancelUnchosenMoves(EVENT, db)).toEqual([{ key: PATIENT, outcome: 'cancelled_untold' }])
    expect(String(announce.mock.calls[0]![4])).toMatch(/No se le ha podido avisar/)
  })
})
