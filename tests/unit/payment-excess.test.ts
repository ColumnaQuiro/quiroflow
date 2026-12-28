import { describe, expect, it, vi } from 'vitest'
import { creditTheExcess, excessForBonoCents, paymentRowsOf, splitAtDue } from '../../utils/paymentExcess'

const on = { accountId: 'a', patientId: 'p', invoiceId: 'i' }

describe('splitAtDue', () => {
  it('leaves a payment of what is owed, or less, alone', () => {
    expect(splitAtDue([{ method: 'cash', cents: 6000 }], 6000)).toMatchObject({ receipt: [{ method: 'cash', cents: 6000 }], account: [], accountCents: 0 })
    expect(splitAtDue([{ method: 'cash', cents: 2000 }], 6000).accountCents).toBe(0)
  })

  it('gives the receipt what it owes and leaves the rest over', () => {
    const split = splitAtDue([{ method: 'card', cents: 43200 }], 6000)
    expect(split.receipt).toEqual([{ method: 'card', cents: 6000 }])
    expect(split.account).toEqual([{ method: 'card', cents: 37200 }])
    expect(split.accountCents).toBe(37200)
  })

  it('takes the excess off the last method, and loses no cent', () => {
    const split = splitAtDue([{ method: 'cash', cents: 4000 }, { method: 'card', cents: 5000 }], 6000)
    expect(split.receipt).toEqual([{ method: 'cash', cents: 4000 }, { method: 'card', cents: 2000 }])
    expect(split.account).toEqual([{ method: 'card', cents: 3000 }])
  })

  it('spends credit on the receipt first, wherever it was typed', () => {
    const split = splitAtDue([{ method: 'cash', cents: 6000 }, { method: 'credit', cents: 1000 }], 6000)
    expect(split.receipt).toEqual([{ method: 'credit', cents: 1000 }, { method: 'cash', cents: 5000 }])
    expect(split.account).toEqual([{ method: 'cash', cents: 1000 }])
    expect(split.creditOver).toBe(false)
  })

  it('says when credit alone is more than is due', () => {
    expect(splitAtDue([{ method: 'credit', cents: 7000 }], 6000).creditOver).toBe(true)
  })

  it('ignores empty rows', () => {
    expect(splitAtDue([{ method: 'cash', cents: 0 }], 6000)).toMatchObject({ receipt: [], account: [] })
  })
})

describe('paymentRowsOf', () => {
  it('puts only what is owed on the receipt', () => {
    const rows = paymentRowsOf(splitAtDue([{ method: 'card', cents: 43200 }], 6000), { ...on, paidAt: '2026-12-01T12:00:00Z' })
    expect(rows).toEqual([
      { account_id: 'a', patient_id: 'p', invoice_id: 'i', amount_cents: 6000, method: 'card', purpose: 'visit', paid_at: '2026-12-01T12:00:00Z' },
      { account_id: 'a', patient_id: 'p', invoice_id: null, amount_cents: 37200, method: 'card', purpose: 'on_account', paid_at: '2026-12-01T12:00:00Z' },
    ])
  })

  it('names no paid_at when it was paid now', () => {
    expect(paymentRowsOf(splitAtDue([{ method: 'cash', cents: 100 }], 100), on)[0]).not.toHaveProperty('paid_at')
  })
})

describe('creditTheExcess', () => {
  const by = { accountId: 'a', patientId: 'p', teamMemberId: 't' }

  it('adds one credit row for the payment left over, naming it', async () => {
    const insert = vi.fn().mockResolvedValue({ error: null })
    const problem = await creditTheExcess({ from: () => ({ insert }) }, [
      { id: 'on-receipt', amount_cents: 6000, method: 'card', invoice_id: 'i' },
      { id: 'left-over', amount_cents: 37200, method: 'card', invoice_id: null },
    ], by)
    expect(problem).toBeNull()
    expect(insert.mock.calls[0]![0]).toEqual([expect.objectContaining({ amount_cents: 37200, payment_id: 'left-over' })])
  })

  it('writes nothing when nothing was left over', async () => {
    const from = vi.fn()
    await creditTheExcess({ from }, [{ id: 'x', amount_cents: 6000, method: 'cash', invoice_id: 'i' }], by)
    expect(from).not.toHaveBeenCalled()
  })
})

describe('excessForBonoCents', () => {
  it('is never more than the bono owes, nor than there is to spend', () => {
    expect(excessForBonoCents(37200, 181300, 37200)).toBe(37200)
    expect(excessForBonoCents(37200, 10000, 37200)).toBe(10000)
    expect(excessForBonoCents(37200, 181300, 5000)).toBe(5000)
    expect(excessForBonoCents(37200, 181300, -1)).toBe(0)
  })
})
