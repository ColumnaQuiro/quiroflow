import { describe, expect, it } from 'vitest'
import { elapsedLabel, visitStrip } from '../../mobile/utils/visitStrip'

const visit = (id: string, over: Partial<{ status: string; checked_in_at: string | null; flow_with_practitioner_at: string | null }> = {}) => ({
  id, starts_at: '2026-12-29T10:30:00Z', status: 'booked', checked_in_at: null as string | null, flow_with_practitioner_at: null as string | null, ...over,
})
const opts = { openId: null as string | null, marksArrival: true, charted: new Set<string>() }

describe('the strip above the tabs', () => {
  const early = visit('early', { checked_in_at: '2026-12-29T10:10:00Z' })
  const late = visit('late', { checked_in_at: '2026-12-29T10:21:00Z' })

  it('offers whoever has waited longest', () => {
    expect(visitStrip([late, early], opts)).toEqual({ kind: 'room', visit: early })
  })
  it('puts the visit left open first, arrived or not', () => {
    expect(visitStrip([early, visit('mine')], { ...opts, openId: 'mine' })).toMatchObject({ kind: 'open', visit: { id: 'mine' } })
  })
  it('forgets an open visit once it is finished', () => {
    expect(visitStrip([visit('mine', { status: 'completed' })], { ...opts, openId: 'mine' })).toBeNull()
  })
  it('skips a visit that already has its note, or is with somebody', () => {
    expect(visitStrip([early, late], { ...opts, charted: new Set(['early']) })).toMatchObject({ visit: { id: 'late' } })
    expect(visitStrip([visit('x', { checked_in_at: early.checked_in_at, flow_with_practitioner_at: late.checked_in_at })], opts)).toBeNull()
  })
  it('has nobody in the room where the clinic does not mark arrivals', () => {
    expect(visitStrip([early], { ...opts, marksArrival: false })).toBeNull()
  })
  it('says how long it has been open', () => {
    expect(elapsedLabel(0, 12 * 60_000 + 5)).toBe('12 min')
    expect(elapsedLabel(0, 65 * 60_000)).toBe('1 h 05 min')
    expect(elapsedLabel(10, 0)).toBe('0 min')
  })
})
