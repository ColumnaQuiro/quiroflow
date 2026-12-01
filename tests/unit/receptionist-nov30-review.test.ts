import { describe, expect, it, vi } from 'vitest'
import { findTypeByExactName, findTypeByName } from '../../utils/receptionistTypes'
import { noFreeTimeClaim } from '../../utils/receptionistFullClaims'
import { REASON_TIMES_NOTE, REPEATED_OFFER_NOTE, reasonAsksForTimes, sameTimesAsLastOffer } from '../../utils/receptionistRepeatOffer'

// What went wrong on Monday 30 Nov 2026 (daily review of the receptionist),
// each case from the day's real messages, anonymised.

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({ findChiropractor: () => null, loadReceptionistCalendar: async () => ({}) }))
const { runReceptionistModel } = await import('../../server/utils/receptionistModel')

type Turn = { stop_reason: string; content: unknown[] }

function fakeClient(turns: Turn[]) {
  const seen: unknown[][] = []
  const client = {
    messages: {
      create: vi.fn(async (params: { messages: unknown[] }) => {
        seen.push(JSON.parse(JSON.stringify(params.messages)))
        const turn = turns.shift()
        if (!turn) throw new Error('no more turns')
        return { ...turn, usage: { input_tokens: 1, output_tokens: 1 } }
      }),
    },
  }
  return { client: client as any, seen }
}

const says = (text: string): Turn => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] })
const calls = (name: string, input: unknown, id = 't1'): Turn => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] })

function run(turns: Turn[], messages: { role: 'user' | 'assistant'; content: string }[], over: Record<string, unknown> = {}) {
  const { client, seen } = fakeClient(turns)
  const promise = runReceptionistModel(client, {
    model: 'claude-haiku-5-5',
    maxTokens: 1000,
    system: { clinic: 'Clínica', role: 'Recepcionista', conversation: '' } as any,
    messages,
    internalNotes: [],
    logLabel: 'test',
    ...over,
  } as any)
  return { promise, seen }
}

describe('the referral visit, named exactly', () => {
  const regular = { id: 'pv', name: 'Primera visita' }
  const offer = { id: 'opv', name: 'Oferta Primera visita' }
  const referral = { id: 'ref', name: 'Primera Visita Referido' }

  it('was read as the regular first visit by the partial match', () => {
    // The bug: its name contains "Primera visita", the only partial match.
    expect(findTypeByName([regular, offer], 'Primera Visita Referido')).toBe(regular)
  })

  it('is found among the referral types before any partial match', () => {
    expect(findTypeByExactName([referral], 'Primera Visita Referido')).toBe(referral)
    expect(findTypeByExactName([referral], 'primera visita referido')).toBe(referral)
    expect(findTypeByExactName([referral], 'Primera visita')).toBeUndefined()
    expect(findTypeByExactName([referral], '')).toBeUndefined()
  })
})

describe('"nothing free" over a month or the next days', () => {
  const today = '2026-11-30'

  it('reads "en las próximas semanas, ni en diciembre" as the rest of December', () => {
    const claim = noFreeTimeClaim('Hola. Ahora mismo no tengo huecos de mañana para citas de valoración en las próximas semanas, ni en diciembre. ¿Quieres que te apunte en la lista de espera?', today)
    expect(claim).toMatchObject({ part: 'morning', from: '2026-11-30', to: '2026-12-31' })
  })

  it('reads "en los próximos días" as a week', () => {
    const claim = noFreeTimeClaim('De momento no tenemos ningún hueco por la mañana en los próximos días, ni de martes a jueves.', today)
    expect(claim).toMatchObject({ part: 'morning', from: '2026-11-30', to: '2026-12-06' })
  })

  it('reads a month ahead from its first day, and "este mes" as this one', () => {
    expect(noFreeTimeClaim('No tenemos huecos en todo el mes de enero.', today)).toMatchObject({ from: '2027-01-01', to: '2027-01-31' })
    expect(noFreeTimeClaim('No me queda nada por la tarde este mes.', '2026-12-10')).toMatchObject({ part: 'afternoon', from: '2026-12-10', to: '2026-12-31' })
  })

  it('does not take a date "de diciembre" for the whole month', () => {
    expect(noFreeTimeClaim('No tengo huecos el lunes 7 de diciembre.', today)).toMatchObject({ from: '2026-12-07', to: '2026-12-07' })
  })
})

describe('the same two times offered again', () => {
  const last = 'Lo siento, este jueves por la mañana y el siguiente no tenemos huecos libres. Te puedo ofrecer el miércoles 9 de diciembre a las 17:00 o el lunes 14 de diciembre a las 17:00, ambos con Jordana. ¿Cuál te viene mejor?'
  const same = [{ date: '2026-12-09', time: '17:00' }, { date: '2026-12-14', time: '17:00' }]

  it('is told from the clinic\'s last message', () => {
    expect(sameTimesAsLastOffer(same, last)).toBe(true)
    expect(sameTimesAsLastOffer([{ date: '2026-12-15', time: '10:00' }, { date: '2026-12-14', time: '17:00' }], last)).toBe(false)
    expect(sameTimesAsLastOffer([{ date: '2026-12-09', time: '17:00' }], last)).toBe(false)
    expect(sameTimesAsLastOffer(same, null)).toBe(false)
  })

  it('goes back once to look further ahead for what they asked', async () => {
    const offerTimes = (onOffered: (slots: unknown) => void) => async (input: any) => {
      onOffered(input.times)
      return { content: 'The buttons will go under your reply.', isError: false }
    }
    const { promise, seen } = run(
      [
        calls('offer_times', { times: same, appointment_type: 'Oferta Primera visita' }),
        says('Te puedo ofrecer el miércoles 9 de diciembre a las 17:00 o el lunes 14 de diciembre a las 17:00, ambos con Jordana. ¿Cuál te viene mejor?'),
        calls('offer_times', { times: [{ date: '2026-12-15', time: '10:00' }, { date: '2026-12-16', time: '10:30' }], appointment_type: 'Oferta Primera visita' }, 't2'),
        says('Por la mañana lo más cercano es el martes 15 de diciembre a las 10:00 o el miércoles 16 de diciembre a las 10:30, con Jordana. ¿Cuál te viene mejor?'),
      ],
      [
        { role: 'user', content: 'jueves por la mañana' },
        { role: 'assistant', content: last },
        { role: 'user', content: 'Cualquier día de la semana, que sea por la mañana.... gracias' },
      ],
      { offerTimes },
    )
    const result = await promise
    expect(result.checks).toContain('repeated_offer_rewritten')
    expect(JSON.stringify(seen[2])).toContain('Do not offer those times again')
    expect(result.offeredSlots).toEqual([{ date: '2026-12-15', time: '10:00' }, { date: '2026-12-16', time: '10:30' }])
    expect(REPEATED_OFFER_NOTE).toContain('waiting list')
  })
})

describe('a cancellation reason that asks for two times', () => {
  const recorded = 'Recorded. Thank them in a few words and, in this same reply, offer two free times for a new visit of the same type on another day, calling offer_times with them -- unless they said they do not want another time now.'

  it('is recognised from the tool\'s instruction', () => {
    expect(reasonAsksForTimes(recorded)).toBe(true)
    expect(reasonAsksForTimes('Recorded. Tell them the clinic will write to them in a few weeks to find a time. Do not offer times now.')).toBe(false)
  })

  it('sends a reply that offers none back once', async () => {
    const { promise, seen } = run(
      [
        calls('record_cancellation_reason', { reason: 'other' }),
        says('Gracias por avisarnos. Cuando quieras reservar de nuevo, escríbenos y te buscamos un hueco.'),
        says('Gracias por avisarnos. Para no perder el ritmo, tengo el martes 15 de diciembre a las 9:30 o el jueves 17 a las 10:00. ¿Te guardo alguna?'),
      ],
      [{ role: 'user', content: 'X motivos míos  Gracias' }],
      { cancellationReason: async () => ({ content: recorded, isError: false }) },
    )
    const result = await promise
    expect(result.checks).toContain('reason_times_rewritten')
    expect(JSON.stringify(seen[2])).toContain(REASON_TIMES_NOTE.slice(0, 40))
    expect(result.text).toContain('martes 15 de diciembre')
  })
})

describe('a booking confirmed in the wrong language', () => {
  it('goes back once to be written in theirs, without booking again', async () => {
    const book = vi.fn(async () => ({ content: 'Booked: Monday 21 December at 17:00 with Jordana.', isError: false }))
    const { promise, seen } = run(
      [
        calls('book_appointment', { date: '2026-12-21', time: '17:00', appointment_type: 'Primera visita' }),
        says("Your mother's first visit is booked for Monday 21 December at 17:00 with Jordana. The confirmation will go to your email."),
        says('La primera visita de tu madre queda reservada el lunes 21 de diciembre a las 17:00, con Jordana. La confirmación te llegará al email.'),
      ],
      [{ role: 'user', content: 'Vale, es para mi madre, habla inglés y viene de vacaciones a Valencia. Pondré mi correo electrónico.' }],
      { book },
    )
    const result = await promise
    expect(book).toHaveBeenCalledTimes(1)
    expect(result.checks).toContain('language_rewritten')
    expect(JSON.stringify(seen[2])).toContain('Rewrite your reply in Spanish')
    expect(result.text).toContain('queda reservada')
  })
})
