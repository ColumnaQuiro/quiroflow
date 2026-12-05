import { describe, expect, it } from 'vitest'
import { bonoSessionOrdinal, pairBonoVisits, type LedgerPackageSession } from '../../utils/ledgerBonoVisits'

const session = (id: string, appointment_id: string | null, package_purchase_id = 'bono-1', extra: Partial<LedgerPackageSession> = {}): LedgerPackageSession => ({
  id,
  amount_cents: 2450,
  used_at: '2026-11-20T10:00:00Z',
  package_name: 'Bono 10',
  appointment_id,
  package_purchase_id,
  ...extra,
})
const receipt = (id: string, appointment_id: string | null, extra: Partial<{ status: string; is_refund: boolean; total_cents: number }> = {}) => ({
  id,
  status: 'paid',
  is_refund: false,
  total_cents: 2450,
  appointment_id,
  ...extra,
})

describe('pairing a bono visit with its receipt', () => {
  it('pairs the session receipt with the session of the same visit', () => {
    const pairs = pairBonoVisits([receipt('r1', 'v1')], [session('s1', 'v1')], { r1: ['bono-1'] })
    expect(pairs.get('r1')?.id).toBe('s1')
  })

  it('pairs by visit, never by amount', () => {
    // Same amount, same bono, different visits: neither is the other's.
    const pairs = pairBonoVisits([receipt('r1', 'v1'), receipt('r2', 'v2')], [session('s2', 'v2'), session('s1', 'v1')], { r1: ['bono-1'], r2: ['bono-1'] })
    expect(pairs.get('r1')?.id).toBe('s1')
    expect(pairs.get('r2')?.id).toBe('s2')
  })

  it('leaves an imported receipt with no session, and a session with no receipt, on their own', () => {
    const pairs = pairBonoVisits([receipt('qc', 'v1')], [session('s9', 'v9')], { qc: [null] })
    expect(pairs.size).toBe(0)
  })

  it('does not pair a receipt that also carries something other than the bono', () => {
    const pairs = pairBonoVisits([receipt('r1', 'v1')], [session('s1', 'v1')], { r1: ['bono-1', null] })
    expect(pairs.size).toBe(0)
  })

  it('does not pair a void receipt, a refund, or one drawn on a different bono', () => {
    const pairs = pairBonoVisits(
      [receipt('void', 'v1', { status: 'void' }), receipt('refund', 'v1', { is_refund: true, total_cents: -2450 }), receipt('other', 'v1')],
      [session('s1', 'v1')],
      { void: ['bono-1'], refund: ['bono-1'], other: ['bono-2'] },
    )
    expect(pairs.size).toBe(0)
  })

  it('pairs a 0 EUR receipt on a bono charged at purchase', () => {
    const pairs = pairBonoVisits([receipt('r0', 'v1', { total_cents: 0 })], [session('s1', 'v1')], { r0: ['bono-1'] })
    expect(pairs.get('r0')?.id).toBe('s1')
  })

  it('pairs each session once', () => {
    const pairs = pairBonoVisits([receipt('a', 'v1'), receipt('b', 'v1')], [session('s1', 'v1')], { a: ['bono-1'], b: ['bono-1'] })
    expect(pairs.size).toBe(1)
  })
})

describe('which session of the bono a visit was', () => {
  it('counts back from the counter', () => {
    expect(bonoSessionOrdinal(session('s', 'v', 'b', { sessions_total: 10, sessions_used: 6, sessions_after: 2 }))).toEqual({ number: 4, total: 10, left: 6 })
  })

  it('says nothing when the counter and the rows disagree', () => {
    expect(bonoSessionOrdinal(session('s', 'v', 'b', { sessions_total: 10, sessions_used: 1, sessions_after: 3 }))).toBeNull()
    expect(bonoSessionOrdinal(session('s', 'v', 'b'))).toBeNull()
  })
})
