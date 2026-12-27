import { describe, expect, it } from 'vitest'
import { standingInvoice } from '../../utils/visitPayment'

// A visit with a voided receipt and the one raised after it is judged by the
// one that stands, whichever the database returns first. Taking the first
// listed a charged visit as still to process in the cash close.
describe('standingInvoice', () => {
  const open = { id: 'open', status: 'unpaid' }
  const voided = { id: 'voided', status: 'void' }
  it('takes the receipt that stands in either order', () => {
    expect(standingInvoice([voided, open])).toBe(open)
    expect(standingInvoice([open, voided])).toBe(open)
  })
  it('keeps the voided one when it is the only one, and null with none', () => {
    expect(standingInvoice([voided])).toBe(voided)
    expect(standingInvoice([])).toBeNull()
  })
})
