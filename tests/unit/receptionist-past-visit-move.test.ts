import { describe, expect, it } from 'vitest'
import { pastVisitMoveRefusal, typeForMove, visitHasStarted } from '../../utils/receptionistTypes'

// 11 Dec 2026: a patient missed his 13:30 visit and asked to be charged for
// it. He accepted another day the clinic offered, and the receptionist moved
// the missed visit to that day instead of booking a new one, so the missed
// visit vanished from the diary. A visit whose time has come is never moved.
const TZ = 'Europe/Madrid'
const adjustment = { id: 'adj', name: 'Ajuste (mantenimiento)' }
const missed = { startsAt: '2026-12-11T12:30:00Z', typeId: 'adj' } // 13:30 in Madrid
const later = { startsAt: '2026-12-15T15:00:00Z', typeId: 'adj' } // 16:00 in Madrid
const evening = Date.parse('2026-12-11T18:53:00Z') // 19:53 in Madrid, when it happened

describe('visitHasStarted', () => {
  it('is true from the visit start on', () => {
    expect(visitHasStarted(missed.startsAt, evening)).toBe(true)
    expect(visitHasStarted(missed.startsAt, Date.parse(missed.startsAt))).toBe(true)
  })

  it('is false before it starts', () => {
    expect(visitHasStarted(later.startsAt, evening)).toBe(false)
  })

  it('is false for a time it cannot read', () => {
    expect(visitHasStarted('not a date', evening)).toBe(false)
  })
})

describe('typeForMove with the clock', () => {
  it('refuses to move a visit that has already passed, and says to book a new one', () => {
    const result = typeForMove('2026-12-11 13:30', [missed, later], [adjustment], TZ, evening)
    expect('error' in result).toBe(true)
    const error = 'error' in result ? result.error : ''
    expect(error).toContain('cannot be moved')
    expect(error).toContain('book a new visit')
    expect(error).toContain('without move_visit_on')
    expect(error).toContain('"Ajuste (mantenimiento)"')
  })

  it('still moves a visit still to come', () => {
    expect(typeForMove('2026-12-15 16:00', [missed, later], [adjustment], TZ, evening)).toEqual({ type: adjustment })
  })

  it('refuses a passed visit even when its type is unknown, without a type to name', () => {
    const result = typeForMove('2026-12-11 13:30', [{ ...missed, typeId: null }], [adjustment], TZ, evening)
    const error = 'error' in result ? result.error : ''
    expect(error).toContain('cannot be moved')
    expect(error).not.toContain('appointment_type')
  })

  it('without a clock, behaves as before', () => {
    expect(typeForMove('2026-12-11 13:30', [missed], [adjustment], TZ)).toEqual({ type: adjustment })
  })
})

describe('pastVisitMoveRefusal', () => {
  it('tells the model not to claim a move or a cancellation', () => {
    expect(pastVisitMoveRefusal('2026-12-11 13:30', null)).toContain('Do not say it was moved or cancelled')
  })
})
