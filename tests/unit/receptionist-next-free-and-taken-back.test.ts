import { describe, it, expect, vi } from 'vitest'
import { runReceptionistModel } from '../../server/utils/receptionistModel'
import { bookingTool } from '../../server/utils/receptionistBooking'
import { nextFreeTimes, type FreeTimesSource } from '../../utils/receptionistFullClaims'
import { takenBackTap, tookBack } from '../../utils/receptionistOffers'

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null, serverSupabaseClient: () => null, serverSupabaseUser: () => null }))

// 24 Dec 2026: a lead was told there was nothing in two weeks with a first
// visit free in the third; another tapped a time, wrote "Otro día" and was
// booked at it.

describe('A tapped time taken back', () => {
  const TAP = 'martes 19 · 11:30'
  const slot = { date: '2027-01-19', time: '11:30' }

  it('is read from what they wrote after the tap', () => {
    expect(takenBackTap([TAP, 'Otro día', 'Más tarde es posible'])).toEqual({ tap: TAP, then: 'Otro día / Más tarde es posible' })
    for (const words of ['Más tarde es posible', 'No puedo ese día', 'mejor por la tarde', 'Another day', 'Un autre jour']) expect(takenBackTap([TAP, words]), words).not.toBeNull()
  })

  it('stands when tapped again, confirmed in words, or followed by something else', () => {
    expect(takenBackTap(['Otro día', TAP])).toBeNull()
    expect(takenBackTap([TAP, 'Otro día', TAP])).toBeNull()
    expect(takenBackTap([TAP, 'El martes perfecto', 'Otro día'])).toBeNull()
    for (const words of ['Gracias', 'Luego te paso el correo', 'Más tarde te confirmo el correo', '¿Dónde estáis?', 'Nerea Soto, nerea@example.test']) expect(takenBackTap([TAP, words]), words).toBeNull()
    expect(takenBackTap(['Otro día'])).toBeNull()
  })

  it('is that time only, not another one', () => {
    expect(tookBack(slot, [TAP, 'Otro día'])).not.toBeNull()
    expect(tookBack({ date: '2027-01-20', time: '12:00' }, [TAP, 'Otro día'])).toBeNull()
  })

  it('is refused by book_appointment before anything is read or written', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T09:00:00Z') })
    try {
      const book = bookingTool({ timeZone: 'Europe/Madrid', theirWords: [TAP, 'Otro día'] } as any)
      const result = await book({ appointment_type: 'Primera visita', ...slot })
      expect(result.isError).toBe(true)
      expect(result.content).toContain('Not booked')
      expect(result.content).toContain('Otro día')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Nothing free in the booking window', () => {
  const next: FreeTimesSource = { from: '2027-01-07', to: '2027-02-06', groups: [{ days: [{ date: '2027-01-13', times: ['09:30', '17:00'] }, { date: '2027-01-14', times: ['18:00'] }], truncatedAfter: null }] }
  const empty: FreeTimesSource = { from: '2026-12-24', to: '2027-01-06', groups: [{ days: [], truncatedAfter: null }] }
  const NONE = 'No tenemos huecos en las próximas dos semanas. ¿Quieres que te apunte en la lista de espera?'
  const says = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] })
  const offers = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'offer_times', input: { times: [{ date: '2027-01-13', time: '09:30' }] } }] }

  async function run(turns: any[], lookup: any, over: Record<string, unknown> = {}, history: any[] = [{ role: 'user', content: 'Quiero una primera visita' }]) {
    const seen: string[] = []
    const client = { messages: { create: vi.fn(async (p: any) => {
      seen.push(JSON.stringify(p.messages))
      return { ...turns.shift(), usage: { input_tokens: 1, output_tokens: 1 } }
    }) } }
    const result = await runReceptionistModel(client as any, {
      model: 'claude-haiku-5-5', maxTokens: 1000, system: { clinic: 'Clínica', role: 'Recepcionista', conversation: '' } as any,
      messages: history, freeTimes: empty, findFreeTimes: lookup, internalNotes: [], logLabel: 'test',
      offerTimes: (onOffered: any) => async (input: any) => { onOffered(input.times); return { content: 'Offered.', isError: false } },
      ...over,
    } as any)
    return { result, seen }
  }
  const lookup = () => vi.fn(async (_: unknown) => ({ content: 'LISTED', isError: false, source: next }))

  it('looks past it and has the next times offered in the same reply', async () => {
    const find = lookup()
    const { result, seen } = await run([says(NONE), offers, says('Antes no hay nada libre. Tengo el miércoles 13 de enero a las 9:30. ¿Te va bien?')], find)
    expect(find).toHaveBeenCalledWith({ from_date: '2027-01-07', to_date: '2027-02-06' })
    expect(seen[1]).toContain('Wednesday 2027-01-13 at 09:30')
    expect(result.checks).toContain('next_free_offered')
    expect(result.offeredSlots).toEqual([{ date: '2027-01-13', time: '09:30' }])
  })

  it('asks once, and lets a second such reply through', async () => {
    const find = lookup()
    const { result } = await run([says(NONE), says(NONE)], find)
    expect(find).toHaveBeenCalledTimes(1)
    expect(result.text).toBe(NONE)
  })

  it('leaves the reply alone when nothing is free later either, or it cannot be read', async () => {
    expect((await run([says(NONE)], vi.fn(async () => ({ content: '', isError: false, source: { ...next, groups: [] } })))).result.text).toBe(NONE)
    expect((await run([says(NONE)], vi.fn(async () => { throw new Error('down') }))).result.text).toBe(NONE)
  })

  it('does not look when a chosen time is being held', async () => {
    const find = lookup()
    await run([says(NONE)], find, { heldTime: { date: '2027-01-04', time: '10:00' } })
    expect(find).not.toHaveBeenCalled()
  })

  it('keeps the part of the day, and leaves out what was just offered', () => {
    expect(nextFreeTimes({ part: 'afternoon' }, next)).toEqual([{ date: '2027-01-13', time: '17:00' }, { date: '2027-01-14', time: '18:00' }])
    expect(nextFreeTimes({ part: null }, next, 'Tengo el miércoles 13 de enero a las 9:30 o a las 17:00. ¿Cuál prefieres?')).toEqual([{ date: '2027-01-14', time: '18:00' }])
  })
})
