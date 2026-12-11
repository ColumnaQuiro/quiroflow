import { describe, expect, it, vi } from 'vitest'
import { autoReplyHeldBack, sentBySystem, type ConversationMessage } from '../../utils/receptionistAutoReply'
import { COLLEAGUE_MARK, historyLine } from '../../utils/receptionistHistory'
import { tapAfterColleague, tappedOnlySlot, type OfferTurn, type StoredOfferSlot } from '../../utils/receptionistOffers'

// What the daily review of 10 Dec 2026 found, with invented people:
// - asked to cancel the two visits left, the receptionist cancelled one and
//   was refused the second ("already cancelled a visit in this reply");
//   the colleague who took the handover left it booked;
// - a "Sí" to a template the desk had chosen and sent by hand was answered
//   by the receptionist with two other times;
// - a button of its offer, tapped after the desk asked "dime qué día te
//   viene bien", was held back for the desk and booked by hand;
// - an English message to a record marked Spanish was answered with the
//   offer written in code in Spanish, Spanish buttons under it.

const writes: { id: string }[] = []
vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({ findChiropractor: () => null, loadReceptionistCalendar: async () => ({}) }))
vi.mock('~/server/utils/unattendedCancellation', () => ({ afterUnattendedCancellation: async () => {} }))
vi.mock('~/server/utils/receptionistAudit', () => ({
  receptionistServiceClient: () => {
    let id = ''
    const chain: any = {
      from: () => chain,
      update: () => chain,
      eq: (column: string, value: string) => {
        if (column === 'id') id = value
        return chain
      },
      is: () => chain,
      select: async () => {
        writes.push({ id })
        return { data: [{ id }], error: null }
      },
    }
    return chain
  },
}))
vi.stubGlobal('getRequestURL', () => new URL('https://app.example.test/'))

describe('cancel_appointment with several visits in one reply', () => {
  const ctx = () =>
    ({
      event: {},
      service: {},
      accountId: 'a1',
      timeZone: 'Europe/Madrid',
      booked: {
        appointments: [
          { id: 'v17', startsAt: '2099-12-17T10:45:00Z', typeId: 't1', practitionerId: 'c1' },
          { id: 'v23', startsAt: '2099-12-23T10:45:00Z', typeId: 't1', practitionerId: 'c1' },
        ],
        types: [{ id: 't1', name: 'Ajuste', stage: 'regular' }],
      },
      person: { kind: 'patient', patientId: 'p1' },
      onBooked: async () => {},
    }) as never

  it('cancels both, one call each', async () => {
    const { cancelTool } = await import('../../server/utils/receptionistBooking')
    writes.length = 0
    const cancel = cancelTool(ctx())
    const first = await cancel({ visit_on: '2099-12-17 11:45' })
    const second = await cancel({ visit_on: '2099-12-23 11:45' })
    expect(first.isError).toBe(false)
    expect(second.isError).toBe(false)
    expect(second.content).toMatch(/^Cancelled:/)
    expect(writes.map((w) => w.id)).toEqual(['v17', 'v23'])
  })

  it('tells it to cancel the other one too when that was asked, rather than keep it', async () => {
    const { cancelTool } = await import('../../server/utils/receptionistBooking')
    const first = await cancelTool(ctx())({ visit_on: '2099-12-17 11:45' })
    expect(first.content).toMatch(/If they asked to cancel that one too, it does not stay: cancel it as well with cancel_appointment/)
  })

  it('still refuses the same visit twice', async () => {
    const { cancelTool } = await import('../../server/utils/receptionistBooking')
    writes.length = 0
    const cancel = cancelTool(ctx())
    await cancel({ visit_on: '2099-12-17 11:45' })
    const again = await cancel({ visit_on: '2099-12-17 11:45' })
    expect(again.isError).toBe(true)
    expect(writes).toHaveLength(1)
  })
})

describe('a template the desk chose and sent by hand', () => {
  it('is a person speaking, not the system', () => {
    expect(sentBySystem({ template_name: 'proponer_cita', origin: 'team' })).toBe(false)
    expect(sentBySystem({ template_name: 'recordatorio_cita' })).toBe(true)
    expect(sentBySystem({ template_name: 'proponer_cita', origin: 'team', rule_id: 'r1' })).toBe(true)
    expect(sentBySystem({ template_name: null })).toBe(false)
  })

  it('holds the receptionist back from the answer to it', () => {
    const messages: ConversationMessage[] = [
      { direction: 'outbound', sentByAi: false, automated: sentBySystem({ template_name: 'proponer_cita', origin: 'team' }), createdAt: '2026-12-10T18:28:00Z' },
      { direction: 'inbound', sentByAi: false, createdAt: '2026-12-10T19:05:00Z' },
    ]
    expect(autoReplyHeldBack(messages, new Date('2026-12-10T19:06:00Z'))).toBe('person')
  })

  it('reads in the history as the colleague\'s, not left out', () => {
    const line = historyLine({ direction: 'outbound', body: null, automated: false, sentByAi: false, templateName: 'proponer_cita' })
    expect(line.startsWith(COLLEAGUE_MARK)).toBe(true)
    expect(line).toContain('"proponer_cita"')
  })
})

describe('a button tapped after a colleague asked which day', () => {
  const slots: StoredOfferSlot[] = [
    { date: '2026-12-15', time: '15:00', practitionerId: 'c1', practitionerName: 'Ana Ruiz' },
    { date: '2026-12-17', time: '15:00', practitionerId: 'c1', practitionerName: 'Ana Ruiz' },
  ]
  const turn = (direction: string, body: string, at: string, sentByAi = false, automated = false): OfferTurn => ({ direction, body, sentByAi, automated, createdAt: at })
  const offered = turn('outbound', 'Tengo el martes 15 a las 15:00 o el jueves 17 a las 15:00. ¿Cuál te viene mejor?', '2026-12-09T14:11:00Z', true)
  const asked = turn('outbound', `${COLLEAGUE_MARK}\nBuenos días, dime qué día te viene bien y te agendo`, '2026-12-10T08:40:00Z')

  it('is found, with what they wrote after the colleague', () => {
    const found = tapAfterColleague([offered, asked, turn('inbound', 'martes 15 · 15:00', '2026-12-10T09:34:00Z'), turn('inbound', 'Gracias', '2026-12-10T09:34:10Z')])
    expect(found).toEqual({ offerAt: offered.createdAt, inbound: ['martes 15 · 15:00', 'Gracias'] })
    expect(tappedOnlySlot(slots, found!.inbound)?.date).toBe('2026-12-15')
  })

  it('is not, when the colleague offered times of their own', () => {
    const own = turn('outbound', `${COLLEAGUE_MARK}\n¿Te va bien el lunes a las 16:30?`, '2026-12-10T08:40:00Z')
    expect(tapAfterColleague([offered, own, turn('inbound', 'martes 15 · 15:00', '2026-12-10T09:34:00Z')])).toBeNull()
  })

  it('is not, when a reminder came in between', () => {
    const reminder = turn('outbound', '[Template]', '2026-12-10T08:00:00Z', false, true)
    expect(tapAfterColleague([offered, reminder, asked, turn('inbound', 'martes 15 · 15:00', '2026-12-10T09:34:00Z')])).toBeNull()
  })

  it('books only a tap, never words', () => {
    expect(tappedOnlySlot(slots, ['el martes mejor'])).toBeNull()
    expect(tappedOnlySlot(slots, ['martes 15 · 15:00', 'jueves 17 · 15:00'])).toBeNull()
  })
})

describe('words written in code, to someone writing in English', () => {
  it('go in English although their record says Spanish', async () => {
    const { runReceptionistModel } = await import('../../server/utils/receptionistModel')
    const turns = [
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'offer_times', input: { times: [{ date: '2099-12-15', time: '10:30' }, { date: '2099-12-15', time: '11:00' }] } }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Which one suits you?' }] },
    ]
    const client = { messages: { create: vi.fn(async () => ({ ...turns.shift()!, usage: { input_tokens: 1, output_tokens: 1 } })) } }
    const slots = [{ date: '2099-12-15', time: '10:30' }, { date: '2099-12-15', time: '11:00' }]
    const result = await runReceptionistModel(client as any, {
      model: 'claude-haiku-5-5',
      maxTokens: 1000,
      system: { clinic: 'Clínica', role: 'Recepcionista', conversation: '' } as any,
      messages: [{ role: 'user', content: 'Hi! Is there any available appointment time on Monday 14th or 21st? Thank you!' }],
      internalNotes: [],
      logLabel: 'test',
      language: 'es',
      offerTimes: (onOffered: (s: unknown[], o: null) => void) => async () => {
        onOffered(slots, null)
        return { content: 'Offered.', isError: false }
      },
    } as any)
    expect(result.checks).toContain('offer_words_in_code')
    expect(result.text).toMatch(/Tuesday 15 December/)
    expect(result.text).not.toMatch(/martes/)
  })
})
