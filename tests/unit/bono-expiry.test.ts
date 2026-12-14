import { describe, expect, it } from 'vitest'
import { addBonoExpiry, bonoExpiryLine, bonoExpiryRuleText, bonoExpiryState, bonoIsExpired, readBonoExpiryRule } from '../../utils/bonoExpiry'

const es = (_en: string, es: string) => es

describe('a bono’s expiry rule', () => {
  it('is none without both a count and a known unit', () => {
    expect(readBonoExpiryRule({ expires_after_count: null, expires_after_unit: null })).toBeNull()
    expect(readBonoExpiryRule({ expires_after_count: 12, expires_after_unit: null })).toBeNull()
    expect(readBonoExpiryRule({ expires_after_count: 12, expires_after_unit: 'fortnight' })).toBeNull()
    expect(readBonoExpiryRule({ expires_after_count: 12, expires_after_unit: 'month', expires_from: null })).toEqual({ count: 12, unit: 'month', from: 'purchase' })
  })

  it('reads in words in the list', () => {
    expect(bonoExpiryRuleText({ count: 12, unit: 'month', from: 'purchase' }, es)).toBe('caduca a los 12 meses')
    expect(bonoExpiryRuleText({ count: 1, unit: 'year', from: 'first_session' }, es)).toBe('caduca al año de la 1.ª sesión')
  })
})

describe('adding the rule to a date, as Postgres adds an interval', () => {
  it('keeps the day of the month', () => {
    expect(addBonoExpiry('2026-12-14', 12, 'month')).toBe('2027-12-14')
    expect(addBonoExpiry('2026-12-14', 1, 'year')).toBe('2027-12-14')
  })
  it('clamps to the end of a shorter month', () => {
    expect(addBonoExpiry('2027-01-31', 1, 'month')).toBe('2027-02-28')
    expect(addBonoExpiry('2028-01-31', 1, 'month')).toBe('2028-02-29')
  })
  it('crosses the year with days and weeks', () => {
    expect(addBonoExpiry('2026-12-28', 7, 'day')).toBe('2027-01-04')
    expect(addBonoExpiry('2026-12-14', 2, 'week')).toBe('2026-12-28')
  })
})

describe('where a sold bono stands', () => {
  const today = '2026-12-14'
  it('is expired from its date on, not the day after', () => {
    expect(bonoExpiryState({ expires_at: '2026-12-14' }, today)).toBe('expired')
    expect(bonoIsExpired({ expires_at: '2026-12-14' }, today)).toBe(true)
    expect(bonoIsExpired({ expires_at: '2026-12-15' }, today)).toBe(false)
  })
  it('warns in its last 30 days', () => {
    expect(bonoExpiryState({ expires_at: '2027-01-13' }, today)).toBe('soon')
    expect(bonoExpiryState({ expires_at: '2027-01-14' }, today)).toBe('active')
  })
  it('waits for a first session when it counts from one', () => {
    expect(bonoExpiryState({ expires_at: null, expires_after_count: 6, expires_after_unit: 'month', expires_from: 'first_session' }, today)).toBe('waiting')
    expect(bonoExpiryState({ expires_at: null }, today)).toBe('none')
  })
})

describe('the line a bono list prints about its date', () => {
  const today = '2026-12-14'
  const day = (d: string) => d
  const bono = (expires_at: string | null, used = 6) => ({ expires_at, sessions_total: 10, sessions_used: used })
  it('says nothing without a date', () => {
    expect(bonoExpiryLine(bono(null), today, es, day)).toBeNull()
  })
  it('says when it expired and what was left unused', () => {
    expect(bonoExpiryLine(bono('2026-12-14'), today, es, day)).toEqual({ state: 'expired', text: 'Caducado el 2026-12-14 · 4 sin usar' })
    expect(bonoExpiryLine(bono('2026-12-01', 10), today, es, day)).toEqual({ state: 'expired', text: 'Caducado el 2026-12-01' })
  })
  it('says when it expires, amber in its last 30 days', () => {
    expect(bonoExpiryLine(bono('2027-01-13'), today, es, day)).toEqual({ state: 'soon', text: 'caduca el 2027-01-13' })
    expect(bonoExpiryLine(bono('2027-01-14'), today, es, day)).toEqual({ state: 'active', text: 'caduca el 2027-01-14' })
  })
})
