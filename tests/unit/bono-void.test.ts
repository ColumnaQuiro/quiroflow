import { describe, it, expect } from 'vitest'
import { bonoVoidArgs, bonoVoidRefusal, defaultBonoVoidChoice, planBonoVoid, type BonoVoidCandidate } from '../../utils/bonoVoid'

// A bono sold by mistake: paid 210 by transfer, one session used. The clinic
// then sells a family bono and wants both moved onto it.
const WRONG = 'wrong-bono'
const family: BonoVoidCandidate = { id: 'family-bono', package_name: 'Bono familiar 24', sessions_used: 0, sessions_total: 24 }
const nearlyFull: BonoVoidCandidate = { id: 'nearly-full', package_name: 'Bono 5', sessions_used: 5, sessions_total: 5 }
const closed: BonoVoidCandidate = { id: 'closed', package_name: 'Bono antiguo', sessions_used: 2, sessions_total: 10, is_closed: true }
const self: BonoVoidCandidate = { id: WRONG, package_name: 'Bono 12', sessions_used: 1, sessions_total: 12 }

const paidAndUsed = { payments: [{ amount_cents: 21000, invoice_id: null }], sessionCount: 1 }
const allPerms = { canChangePayments: true, canDeletePayments: true }

describe('planBonoVoid', () => {
  it('offers nothing to choose for a bono with nothing linked', () => {
    const plan = planBonoVoid(WRONG, { payments: [], sessionCount: 0 }, [family], allPerms)
    expect(plan.paymentOptions).toEqual([])
    expect(plan.sessionOptions).toEqual([])
    expect(plan.blocked).toBeNull()
    expect(bonoVoidArgs(WRONG, plan, defaultBonoVoidChoice(plan))).toEqual({
      ok: true,
      args: { p_package_purchase_id: WRONG, p_payments: null, p_payments_to: null, p_sessions: null, p_sessions_to: null },
    })
  })

  it('offers move, keep and delete for money, and move or drop for sessions', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [family], allPerms)
    expect(plan.paymentCount).toBe(1)
    expect(plan.paymentCents).toBe(21000)
    expect(plan.paymentOptions).toEqual(['move', 'keep', 'delete'])
    expect(plan.sessionOptions).toEqual(['move', 'drop'])
  })

  it('never offers the bono being voided, or a closed one, as somewhere to move to', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [self, closed, family, family], allPerms)
    expect(plan.paymentTargets.map((b) => b.id)).toEqual(['family-bono'])
    expect(plan.sessionTargets.map((b) => b.id)).toEqual(['family-bono'])
  })

  it('only moves sessions to a bono with room for all of them', () => {
    const plan = planBonoVoid(WRONG, { payments: [], sessionCount: 2 }, [nearlyFull, { ...family, sessions_used: 23 }], allPerms)
    expect(plan.sessionTargets).toEqual([])
    expect(plan.sessionOptions).toEqual(['drop'])
  })

  it('still moves money to a bono with no sessions left: money is not sessions', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [nearlyFull], allPerms)
    expect(plan.paymentOptions).toContain('move')
    expect(plan.sessionOptions).toEqual(['drop'])
  })

  it('keeps the money as credit when there is no other bono to move it to', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [], allPerms)
    expect(plan.paymentOptions).toEqual(['keep', 'delete'])
    expect(defaultBonoVoidChoice(plan)).toEqual({ payments: 'keep', paymentsTo: null, sessions: 'drop', sessionsTo: null })
  })

  it('does not offer deleting payments without the permission for it', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [family], { canChangePayments: true, canDeletePayments: false })
    expect(plan.paymentOptions).toEqual(['move', 'keep'])
  })

  it('does not offer deleting a payment that is also against a receipt', () => {
    const plan = planBonoVoid(WRONG, { payments: [{ amount_cents: 4000, invoice_id: 'inv-1' }], sessionCount: 0 }, [family], allPerms)
    expect(plan.paymentOptions).toEqual(['move', 'keep'])
  })

  it('blocks the void for someone who may not touch payments when there is money on it', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [family], { canChangePayments: false, canDeletePayments: false })
    expect(plan.blocked).toBe('payments')
    expect(bonoVoidArgs(WRONG, plan, defaultBonoVoidChoice(plan))).toEqual({ ok: false, reason: 'blocked' })
  })

  it('does not block someone without payment rights when the bono was never paid', () => {
    const plan = planBonoVoid(WRONG, { payments: [], sessionCount: 1 }, [family], { canChangePayments: false, canDeletePayments: false })
    expect(plan.blocked).toBeNull()
  })
})

// A bono imported from PracticeHub: 2 of 12 used on its counter, no session
// rows and no payments linked. Replaced by the right bono, its 2 sessions
// must follow it (they used to stay behind and the new bono started at 0).
describe('imported sessions (on the counter, no visit behind them)', () => {
  const imported = { payments: [], sessionCount: 0, importedSessions: 2 }

  it('asks what happens to them, and offers counting them on another bono', () => {
    const plan = planBonoVoid(WRONG, imported, [family], allPerms)
    expect(plan.sessionCount).toBe(0)
    expect(plan.importedSessions).toBe(2)
    expect(plan.sessionTotal).toBe(2)
    expect(plan.sessionOptions).toEqual(['move', 'drop'])
    expect(bonoVoidArgs(WRONG, plan, defaultBonoVoidChoice(plan))).toEqual({
      ok: true,
      args: { p_package_purchase_id: WRONG, p_payments: null, p_payments_to: null, p_sessions: 'move', p_sessions_to: 'family-bono' },
    })
  })

  it('needs room on the other bono for the rows and the imported ones together', () => {
    const tight = { ...family, sessions_used: 21 } // 3 left
    expect(planBonoVoid(WRONG, { payments: [], sessionCount: 1, importedSessions: 2 }, [tight], allPerms).sessionTargets.map((b) => b.id)).toEqual(['family-bono'])
    expect(planBonoVoid(WRONG, { payments: [], sessionCount: 2, importedSessions: 2 }, [tight], allPerms).sessionOptions).toEqual(['drop'])
  })

  it('requires a choice for them', () => {
    const plan = planBonoVoid(WRONG, imported, [family], allPerms)
    expect(bonoVoidArgs(WRONG, plan, { payments: null, paymentsTo: null, sessions: null, sessionsTo: null })).toEqual({ ok: false, reason: 'sessions' })
  })
})

describe('defaultBonoVoidChoice', () => {
  it('moves both onto the first other bono when there is one', () => {
    const plan = planBonoVoid(WRONG, paidAndUsed, [family], allPerms)
    expect(defaultBonoVoidChoice(plan)).toEqual({ payments: 'move', paymentsTo: 'family-bono', sessions: 'move', sessionsTo: 'family-bono' })
  })
})

describe('bonoVoidArgs', () => {
  const plan = planBonoVoid(WRONG, paidAndUsed, [family], allPerms)

  it('turns the choice into void_bono arguments', () => {
    expect(bonoVoidArgs(WRONG, plan, { payments: 'move', paymentsTo: 'family-bono', sessions: 'drop', sessionsTo: 'family-bono' })).toEqual({
      ok: true,
      // A target is only sent for a move.
      args: { p_package_purchase_id: WRONG, p_payments: 'move', p_payments_to: 'family-bono', p_sessions: 'drop', p_sessions_to: null },
    })
  })

  it('refuses a move with no target, or one that is not offered', () => {
    expect(bonoVoidArgs(WRONG, plan, { payments: 'move', paymentsTo: null, sessions: 'drop', sessionsTo: null })).toEqual({ ok: false, reason: 'payments' })
    expect(bonoVoidArgs(WRONG, plan, { payments: 'move', paymentsTo: 'closed', sessions: 'drop', sessionsTo: null })).toEqual({ ok: false, reason: 'payments' })
    expect(bonoVoidArgs(WRONG, plan, { payments: 'keep', paymentsTo: null, sessions: 'move', sessionsTo: WRONG })).toEqual({ ok: false, reason: 'sessions' })
  })

  it('refuses a missing choice, and one that was not offered', () => {
    expect(bonoVoidArgs(WRONG, plan, { payments: null, paymentsTo: null, sessions: 'drop', sessionsTo: null })).toEqual({ ok: false, reason: 'payments' })
    expect(bonoVoidArgs(WRONG, plan, { payments: 'keep', paymentsTo: null, sessions: null, sessionsTo: null })).toEqual({ ok: false, reason: 'sessions' })
    const noDelete = planBonoVoid(WRONG, paidAndUsed, [family], { canChangePayments: true, canDeletePayments: false })
    expect(bonoVoidArgs(WRONG, noDelete, { payments: 'delete', paymentsTo: null, sessions: 'drop', sessionsTo: null })).toEqual({ ok: false, reason: 'payments' })
  })
})

describe('bonoVoidRefusal', () => {
  it('explains the refusals void_bono raises', () => {
    expect(bonoVoidRefusal('target_full')?.[0]).toMatch(/enough sessions/)
    expect(bonoVoidRefusal('processor')?.[1]).toMatch(/Consérvalo/)
    expect(bonoVoidRefusal('refunded')?.[1]).toMatch(/devuelto/)
    expect(bonoVoidRefusal('has_autopay')?.[1]).toMatch(/pago automático/)
  })
  it('leaves anything else to the database message', () => {
    expect(bonoVoidRefusal(undefined)).toBeNull()
    expect(bonoVoidRefusal('something_else')).toBeNull()
  })
})
