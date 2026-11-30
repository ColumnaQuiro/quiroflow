import { describe, expect, it } from 'vitest'
import { typeForMove } from '../../utils/receptionistTypes'
import { clinicStamp } from '../../utils/clinicClock'

// 29 Nov 2026: a returning patient pressed "Cambiar cita" on a 15-minute
// adjustment, and find_free_times was asked for "Oferta Primera visita" (45
// minutes). One free time came back in ten days. Moving a visit looks up its
// own type, whatever type the model names.
const TZ = 'Europe/Madrid'
const adjustment = { id: 'adj', name: 'Ajuste Quiropractico' }
const firstVisitOffer = { id: 'offer', name: 'Oferta Primera visita' }
const visits = [
  { startsAt: '2026-12-02T15:00:00Z', typeId: 'adj' }, // Wed 2 Dec, 16:00 in Madrid
  { startsAt: '2026-12-09T10:45:00Z', typeId: 'offer' },
]

describe('typeForMove', () => {
  it('gives the type of the visit being moved', () => {
    expect(typeForMove('2026-12-02 16:00', visits, [adjustment, firstVisitOffer], TZ)).toEqual({ type: adjustment })
  })

  it('accepts the ISO "T" form the model sometimes writes', () => {
    expect(typeForMove('2026-12-02T16:00', visits, [adjustment, firstVisitOffer], TZ)).toEqual({ type: adjustment })
  })

  it('refuses a time that is none of their visits, listing theirs', () => {
    const result = typeForMove('2026-12-01 17:30', visits, [adjustment, firstVisitOffer], TZ)
    expect('error' in result && result.error).toContain('2026-12-02 16:00, 2026-12-09 11:45')
  })

  it('hands over when the visit has no type it knows', () => {
    const result = typeForMove('2026-12-02 16:00', [{ startsAt: '2026-12-02T15:00:00Z', typeId: null }], [adjustment], TZ)
    expect('error' in result && result.error).toContain('hand_over_to_colleague')
  })
})

describe('clinicStamp', () => {
  it('names a visit on the clinic clock, across the October change', () => {
    expect(clinicStamp('2026-10-20T08:30:00Z', TZ)).toBe('2026-10-20 10:30')
    expect(clinicStamp('2026-11-30T08:30:00Z', TZ)).toBe('2026-11-30 09:30')
  })
})
