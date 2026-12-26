import { describe, expect, it, vi } from 'vitest'

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({ findChiropractor: () => null, loadReceptionistCalendar: async () => ({}) }))
const { runReceptionistModel } = await import('../../server/utils/receptionistModel')

// The checks of 26 Dec 2026 in the reply itself: what goes back to the model
// once, and what is put right in code when it comes back the same.

type Turn = { stop_reason: string; content: unknown[] }
function fakeClient(turns: Turn[]) {
  const sent: any[] = []
  return {
    sent,
    client: { messages: { create: vi.fn(async (params: any) => {
      sent.push({ model: params.model, messages: structuredClone(params.messages) })
      const turn = turns.shift()
      if (!turn) throw new Error('no more turns')
      return { ...turn, usage: { input_tokens: 1, output_tokens: 1 } }
    }) } } as any,
  }
}
const says = (text: string): Turn => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] })
const calls = (name: string, input: unknown, words = ''): Turn => ({ stop_reason: 'tool_use', content: [...(words ? [{ type: 'text', text: words }] : []), { type: 'tool_use', id: `tu_${name}`, name, input }] })
const base = (theirs: string, over: Record<string, unknown> = {}) => ({
  model: 'claude-haiku-5-5', fallbackModel: null, maxTokens: 1000,
  system: { clinic: 'Clínica', role: 'Recepcionista', conversation: '' } as any,
  messages: [{ role: 'user' as const, content: theirs }],
  internalNotes: [], logLabel: 'test', ...over,
})
const offerTimes = (onOffered: any) => async (input: any) => {
  onOffered(input.times, { slots: input.times.map((slot: any) => ({ ...slot, practitionerName: 'Matteo Riva' })), typeName: 'Primera visita', moveVisitOn: null, pinned: false, anyChiropractor: false, auto: true })
  return { content: 'They go under your reply.', isError: false }
}
const JAN = [{ date: '2027-01-04', time: '19:00' }, { date: '2027-01-05', time: '17:00' }]
const free = (from: string, to: string, days: { date: string; times: string[] }[]) => ({ from, to, groups: [{ days, truncatedAfter: null }] })

describe('what goes back once', () => {
  it('an offer to write, to somebody who said they would', async () => {
    const { client } = fakeClient([says('Sin problema. ¿Te escribo yo el lunes por la mañana y lo vemos?'), says('Sin problema, escríbenos cuando lo sepas.')])
    const run = await runReceptionistModel(client, base('De aquí un rato te escribo'))
    expect(run.text).toBe('Sin problema, escríbenos cuando lo sepas.')
    expect(run.checks).toContain('they_will_write_rewritten')
  })
  it('and is cut in code the second time', async () => {
    const same = 'Sin problema. ¿Te escribo yo el lunes por la mañana y lo vemos?'
    const { client } = fakeClient([says(same), says(same)])
    const run = await runReceptionistModel(client, base('De aquí un rato te escribo'))
    expect(run.text).toBe('Sin problema.')
    expect(run.checks).toContain('slip_mended')
  })
  it('times announced and not given', async () => {
    const { client } = fakeClient([says('La primera visita son 50 €. Estas son las citas más próximas:'), says('La primera visita son 50 €. ¿Qué días te vienen bien?')])
    expect((await runReceptionistModel(client, base('¿Qué precio tiene?'))).text).toBe('La primera visita son 50 €. ¿Qué días te vienen bien?')
  })
  it('never after a booking, which a second round could make twice', async () => {
    const { client, sent } = fakeClient([calls('book_appointment', { date: '2027-01-04', time: '19:00' }), says('Reservado: el lunes 4 de enero a las 19:00 con Matteo. Marion, la quiropráctica, valorará tu espalda.')])
    const booked = { moved: false, typeName: 'Primera visita', slot: JAN[0]!, practitionerName: 'Matteo Riva', quiet: false, address: null, near: [], earlierOffer: false, noticeRuleMayApply: false, forSomeoneElse: false }
    const run = await runReceptionistModel(client, base('¿Cuánto cuesta? Resérvame el lunes', { teamNames: ['Marion Durand', 'Matteo Riva'], book: async () => ({ content: 'Booked.', isError: false, booked }) }))
    expect(sent).toHaveLength(2)
    expect(run.text).toContain('Matteo, el quiropráctico, valorará')
    expect(run.text).not.toContain('Marion')
  })
})

describe('an offer', () => {
  it('says the insurance once, and names the week right', async () => {
    const answer = 'No trabajamos directamente con tu seguro, pero te damos factura.'
    const { client } = fakeClient([calls('offer_times', { times: JAN }, answer), says(`${answer} No tenemos huecos antes de la semana que viene. Tengo el lunes 4 de enero a las 19:00 o el martes 5 de enero a las 17:00. ¿Cuál te viene mejor?`)])
    const run = await runReceptionistModel(client, base('¿Aceptáis seguros?', { offerTimes, freeTimes: free('2026-12-25', '2027-01-07', [{ date: '2027-01-04', times: ['19:00'] }, { date: '2027-01-05', times: ['17:00'] }]) }))
    expect(run.text.split(answer)).toHaveLength(2)
    expect(run.text).toContain('antes del lunes 4 de enero')
    expect(run.checks).toContain('week_mended')
  })
  it('keeps the answer to what they asked when its times are written in code', async () => {
    const { client } = fakeClient([calls('offer_times', { times: JAN }), says('La primera visita son 50 €. Tengo a las 10:00.')])
    const run = await runReceptionistModel(client, base('¿Cuánto cuesta?', { offerTimes }))
    expect(run.checks).toContain('offer_words_in_code')
    expect(run.text).toContain('La primera visita son 50 €.')
    expect(run.text).toContain('lunes 4 de enero a las 19:00')
  })
})

describe('days called full that nobody looked at', () => {
  it('are looked at, and offered when they are free', async () => {
    const findFreeTimes = vi.fn(async () => ({ content: 'Free: 2027-01-19 11:30', isError: false, source: free('2027-01-19', '2027-01-19', [{ date: '2027-01-19', times: ['11:30'] }]) }))
    const { client, sent } = fakeClient([says('El martes 19 de enero no tenemos huecos.'), says('Tengo libre el martes 19 de enero a las 11:30.')])
    const run = await runReceptionistModel(client, base('¿Tenéis algo el 19?', { findFreeTimes, freeTimes: free('2026-12-25', '2027-01-07', []) }))
    expect(findFreeTimes).toHaveBeenCalledWith(expect.objectContaining({ from_date: '2027-01-19', to_date: '2027-01-19' }))
    expect(JSON.stringify(sent[1].messages)).toContain('11:30')
    expect(run.text).toContain('11:30')
  })
})

it('tries an empty reply again on the same model, not a dearer one', async () => {
  const { client, sent } = fakeClient([{ stop_reason: 'refusal', content: [] }, says('Abrimos de lunes a jueves.')])
  const run = await runReceptionistModel(client, base('Hola', { fallbackModel: 'claude-haiku-5-5' }))
  expect(run.text).toBe('Abrimos de lunes a jueves.')
  expect(sent.map((s) => s.model)).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5'])
})
