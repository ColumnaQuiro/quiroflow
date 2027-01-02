import { beforeEach, describe, expect, it, vi } from 'vitest'

// What becomes of a reply once it is written (server/utils/receptionistDelivery.ts):
// the order things happen in is the point, so each test reads the log.
const S = vi.hoisted(() => ({ log: [] as string[], held: null as string | null, sendFails: false, online: null as string | null }))
vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null, serverSupabaseClient: () => null, serverSupabaseUser: () => null }))
vi.mock('~/server/utils/receptionistSend', () => ({
  PAST_TIME_REASON: 'past time',
  replyChoices: () => null,
  sendAsReceptionist: async (_e: unknown, _s: unknown, _a: unknown, _t: unknown, text: string) => {
    S.log.push(`send ${text}`)
    if (S.sendFails) throw new Error('window closed')
  },
  announceHandover: async () => { S.log.push('tell the team') },
  tellHandedOver: async () => { S.log.push('tell them'); return true },
  heldBackBeforeSending: async () => S.held,
}))
vi.mock('~/server/utils/receptionistOnlineBooking', () => ({ onlineBookingMeanwhile: async () => S.online }))
vi.mock('~/server/utils/receptionistFollowUps', () => ({ scheduleNudgeAfterOffer: async () => {} }))
vi.mock('~/server/utils/receptionistOffers', () => ({ keepOffer: async () => { S.log.push('keep offer') } }))
vi.mock('~/server/utils/receptionistUsage', () => ({ recordReceptionistReply: async (_s: unknown, _a: unknown, _k: unknown, as: string) => { S.log.push(`count ${as}`) } }))

const { deliverReply, handOverInWords, withNotes } = await import('../../server/utils/receptionistDelivery')

const desk = (over = {}) => ({
  name: 'Ana', label: 'patient p', conversationKey: 'p', who: { patientId: 'p', leadId: null }, phone: null,
  saveReply: async (_text: string, h: { handedOver: boolean; liftsOnReply: boolean }) => { S.log.push(`save${h.handedOver ? ' handed over' : ''}${h.liftsOnReply ? ' until they write' : ''}`) },
  putAway: async () => { S.log.push('put away') },
  handToPerson: async (why: string) => { S.log.push(`to a person: ${why}`) },
  ...over,
})
const base = (over = {}) => ({
  desk: desk(), db: {}, service: {}, accountId: 'a', teamBackOn: null, theirs: 'es' as const,
  record: async (outcome: string) => { S.log.push(`record ${outcome}`) },
  send: { event: {} as never, target: { kind: 'patient' as const, patientId: 'p', channel: 'whatsapp' as const } },
  ...over,
})
const written = (over = {}) => ({ text: 'La sesión son 45 €.', refused: false, handedOver: null, toolUses: [], checks: [] as string[], choices: null, offer: null, offeredSlots: [], inCode: false, ...over }) as never
const deliver = (run: never, over = {}) => deliverReply({
  ...base(), run, timeZone: 'Europe/Madrid', readAt: '2026-11-16T10:00:00Z', newestInboundAt: '2026-11-16T09:58:00Z', ownSentAt: [], language: 'es', choicesLanguage: null,
  shown: (t) => t, countedAs: 'sent',
  leaveAlone: async () => { S.log.push('leave alone'); return { status: 'nothing_to_answer' } },
  keepDraft: async () => { S.log.push('keep draft') },
  ...over,
})

beforeEach(() => {
  Object.assign(S, { log: [], held: null, sendFails: false, online: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('deliverReply', () => {
  it('records before it sends, and puts the draft away after', async () => {
    expect((await deliver(written())).status).toBe('sent')
    expect(S.log).toEqual(['count sent', 'save', 'send La sesión son 45 €.', 'record sent', 'put away'])
  })

  it('does not send what it could not record: the next tick would send it again', async () => {
    const broken = desk({ saveReply: async () => { throw new Error('no connection') } })
    await expect(deliver(written(), { desk: broken })).rejects.toThrow('no connection')
    expect(S.log.join()).not.toContain('send')
  })

  it('hands over with the reply, and tells the team after it has gone', async () => {
    await deliver(written({ handedOver: 'Pregunta por su tratamiento' }))
    expect(S.log).toEqual(['count sent', 'save handed over', 'send La sesión son 45 €.', 'record sent', 'put away', 'to a person: with_reply', 'tell the team'])
  })

  it('a promise for a colleague to keep waits only until they write again', async () => {
    await deliver(written({ handedOver: 'Le prometí avisar', checks: ['promise_handed_over'] }))
    expect(S.log).toContain('save handed over until they write')
  })

  it('with nothing to send, a person has it and they are told so', async () => {
    expect((await deliver(written({ text: '' }))).status).toBe('refused')
    expect(S.log).toEqual(['record refused', 'to a person: refused', 'tell them', 'tell the team'])
  })

  it.each([
    ['newer_message', 'nothing_to_answer', ['record superseded', 'put away']],
    ['past_time', 'drafted', ['record held_past_time', 'to a person: past_time', 'tell the team']],
    ['person', 'drafted', ['record held_person']],
    ['diary', 'drafted', ['record held_diary']],
  ])('held back (%s), it does not go out', async (held, status, after) => {
    S.held = held
    expect((await deliver(written())).status).toBe(status)
    expect(S.log).toEqual(['count sent', 'save', ...after])
  })

  it('a send that fails leaves the draft and tells a person', async () => {
    S.sendFails = true
    expect((await deliver(written())).status).toBe('drafted')
    expect(S.log.slice(-3)).toEqual(['record send_failed', 'to a person: send_failed', 'tell the team'])
  })

  it('says the visit they have just booked online, not more times -- even though it changed the diary', async () => {
    Object.assign(S, { online: 'Veo que ya tienes cita.', held: 'diary' })
    expect(await deliver(written({ choices: 'times', offer: { slots: [{}] } }))).toMatchObject({ status: 'sent', text: 'Veo que ya tienes cita.' })
    expect(S.log).not.toContain('keep offer')
  })

  it('leaves alone what needs no answer, and does not count what no model wrote', async () => {
    await deliver(written({ text: 'NO_REPLY' }))
    expect(S.log).toEqual(['record no_reply', 'leave alone'])
    S.log = []
    await deliver(written({ inCode: true }))
    expect(S.log.join()).not.toContain('count')
  })

  it('kept as a draft when it is not to be sent', async () => {
    expect((await deliver(written(), { send: null, countedAs: 'draft' })).status).toBe('drafted')
    expect(S.log).toEqual(['count draft', 'keep draft'])
  })
})

describe('handOverInWords', () => {
  const words = { text: 'Le paso tu nota de voz a mi compañera.', reason: 'Nota de voz.', outcome: { drafted: 'voice_note', sent: 'voice_note' } } as const

  it('sends the words and hands over', async () => {
    expect(await handOverInWords({ ...base(), ...words })).toMatchObject({ status: 'sent', handedOver: true })
    expect(S.log).toEqual(['save handed over', 'record voice_note', 'to a person: with_reply', `send ${words.text}`, 'put away', 'tell the team'])
  })

  it('behind a draft, waits for a person without handing over', async () => {
    expect((await handOverInWords({ ...base({ send: null }), ...words })).status).toBe('drafted')
    expect(S.log).toEqual(['save', 'record voice_note'])
  })
})

it('withNotes adds only the notes there are, each in its own paragraph', () => {
  expect(withNotes({ conversation: 'a' }, [null, 'b', '', false, 'c']).conversation).toBe('a\n\nb\n\nc')
  expect(withNotes({ conversation: 'a' }, []).conversation).toBe('a')
})
