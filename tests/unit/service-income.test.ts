import { describe, expect, it } from 'vitest'
import { paidShareByInvoice } from '../../utils/serviceIncome'
import { csvSafe, csvSafeRows } from '../../utils/csvSafe'

describe('paidShareByInvoice', () => {
  it('gives each receipt the part of it that was paid', () => {
    const share = paidShareByInvoice(
      [{ invoice_id: 'half', amount_cents: 2500 }, { invoice_id: 'full', amount_cents: 3000 }, { invoice_id: 'full', amount_cents: 1000 }, { invoice_id: null, amount_cents: 900 }],
      [{ invoice_id: 'half', price_cents: 5000, quantity: 1 }, { invoice_id: 'full', price_cents: 2000, quantity: 2 }, { invoice_id: 'free', price_cents: 0, quantity: 1 }],
    )
    expect(share.get('half')).toBe(0.5)
    expect(share.get('full')).toBe(1)
    expect(share.has('free')).toBe(false)
  })
})

describe('csvSafe', () => {
  it('turns what a spreadsheet would run as a formula into text', () => {
    expect(csvSafe('=HYPERLINK("http://example.test")')).toBe('\'=HYPERLINK("http://example.test")')
    expect(csvSafe('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvSafe('-cmd')).toBe("'-cmd")
  })
  it('leaves amounts, phones and ordinary text alone', () => {
    for (const v of ['-12,50', '+34 600 000 000', '-1.274,00', 'Ana', '', 5, null]) expect(csvSafe(v)).toBe(v)
    expect(csvSafeRows([{ a: '=1+A1', b: '-3,00' }])).toEqual([{ a: "'=1+A1", b: '-3,00' }])
  })
})
