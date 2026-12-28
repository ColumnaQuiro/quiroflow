import { describe, expect, it } from 'vitest'
import { receiptDueNow, receiptRefusal } from '../../utils/receiptNow'

// The two reads receiptDueNow makes, answered from what is given.
function db(invoice: { status: string; total_cents: number } | null, paid: number[], failing = false) {
  const result = (table: string) => (failing ? { data: null, error: { message: 'offline' } } : { data: table === 'invoices' ? invoice : paid.map((amount_cents) => ({ amount_cents })), error: null })
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => Object.assign(Promise.resolve(result(table)), { maybeSingle: () => Promise.resolve(result(table)) }),
      }),
    }),
  }
}
const t = (en: string) => en

describe('what a receipt still takes', () => {
  it('is its total less what is on it', async () => {
    expect(await receiptDueNow(db({ status: 'unpaid', total_cents: 6000 }, [2000]), 'i')).toBe(4000)
  })

  it('is nothing once paid, void, overpaid or deleted', async () => {
    expect(await receiptDueNow(db({ status: 'paid', total_cents: 6000 }, []), 'i')).toBe(0)
    expect(await receiptDueNow(db({ status: 'void', total_cents: 6000 }, []), 'i')).toBe(0)
    expect(await receiptDueNow(db({ status: 'unpaid', total_cents: 6000 }, [7000]), 'i')).toBe(0)
    expect(await receiptDueNow(db(null, []), 'i')).toBe(0)
  })
})

describe('recording money on a receipt opened a while ago', () => {
  it('goes ahead while it fits', async () => {
    expect(await receiptRefusal(db({ status: 'unpaid', total_cents: 6000 }, [2000]), 'i', 4000, t)).toBeNull()
  })

  it('is refused once somebody else paid it, or part of it', async () => {
    expect(await receiptRefusal(db({ status: 'paid', total_cents: 6000 }, [6000]), 'i', 6000, t)).toContain('Nothing is left to pay')
    expect(await receiptRefusal(db({ status: 'unpaid', total_cents: 6000 }, [2000]), 'i', 6000, t)).toContain('40')
  })

  it('is refused, not guessed, when the receipt cannot be read', async () => {
    expect(await receiptRefusal(db(null, [], true), 'i', 6000, t)).toContain('Could not check')
  })
})
