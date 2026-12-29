import { describe, expect, it } from 'vitest'
import type Stripe from 'stripe'
import { terminalAttachRefusal } from '../../server/utils/terminalRules'

// Which charge opened ahead of its receipt may be confirmed for it
// (/api/terminal/attach).
const receipt = { id: 'inv-1', remainingCents: 4000 }
const intent = (over: Partial<Stripe.PaymentIntent> = {}, metadata: Record<string, string> = {}) =>
  ({ amount: 4000, status: 'requires_payment_method', metadata: { account_id: 'acc-1', source: 'terminal', ...metadata }, ...over }) as Stripe.PaymentIntent

describe('terminalAttachRefusal', () => {
  it('lets through this clinic’s charge for exactly what the receipt owes', () => {
    expect(terminalAttachRefusal(intent(), 'acc-1', receipt)).toBeNull()
    // The card already read (Android updates the charge as it reads it).
    expect(terminalAttachRefusal(intent({ status: 'requires_confirmation' }), 'acc-1', receipt)).toBeNull()
  })
  it('may be asked twice for the same receipt', () => {
    expect(terminalAttachRefusal(intent({}, { invoice_id: 'inv-1' }), 'acc-1', receipt)).toBeNull()
  })
  it('refuses any other amount, more or less', () => {
    expect(terminalAttachRefusal(intent({ amount: 4001 }), 'acc-1', receipt)).toBe('amount')
    expect(terminalAttachRefusal(intent({ amount: 3999 }), 'acc-1', receipt)).toBe('amount')
  })
  it('refuses a charge already another receipt’s', () => {
    expect(terminalAttachRefusal(intent({}, { invoice_id: 'inv-2' }), 'acc-1', receipt)).toBe('other_receipt')
  })
  it('refuses one already charged or cancelled', () => {
    for (const status of ['succeeded', 'processing', 'canceled', 'requires_capture'] as const) expect(terminalAttachRefusal(intent({ status }), 'acc-1', receipt)).toBe('taken')
  })
  it('does not find another clinic’s charge, or one not made for Tap to Pay', () => {
    expect(terminalAttachRefusal(intent(), 'acc-2', receipt)).toBe('not_found')
    expect(terminalAttachRefusal(intent({}, { source: 'app' }), 'acc-1', receipt)).toBe('not_found')
  })
})
