import { describe, it, expect } from 'vitest'
import { bonoOwedCents, type BonoOwedInput, type BonoOwedPayment } from '../../utils/bonoOwed'

// Which payments come off what a bono is owed. An imported payment
// (phpay-...) is already inside an IMPORTED bono's owed_cents, and must not be
// taken off it again; on a bono SOLD here, nothing was netted, so it counts.

const importedPayment: BonoOwedPayment = { amount_cents: 27000, invoice_id: null, package_purchase_id: 'b1', external_reference: 'phpay-4097', purpose: null }
const paymentHere: BonoOwedPayment = { amount_cents: 5000, invoice_id: null, package_purchase_id: 'b1', external_reference: null, purpose: 'bono' }

function owed(over: Partial<BonoOwedInput>): number {
  return bonoOwedCents({ purchaseId: 'b1', invoiceId: null, priceCents: 42000, owedCents: 42000, bonoExternalReference: null, invoice: null, payments: [], ...over })
}

describe('bonoOwedCents and imported payments', () => {
  it('takes an imported payment linked to a bono sold here off what it owes', () => {
    // The replacement of an imported bono, with the patient's PracticeHub
    // payment on account linked to it: 420 - 270 = 150.
    expect(owed({ payments: [importedPayment] })).toBe(15000)
  })

  it('does not take an imported payment off an imported bono again', () => {
    expect(owed({ bonoExternalReference: 'PH-package-704', owedCents: 21000, payments: [importedPayment] })).toBe(21000)
  })

  it('takes a payment made here off either kind', () => {
    expect(owed({ payments: [paymentHere] })).toBe(37000)
    expect(owed({ bonoExternalReference: 'PH-package-704', owedCents: 21000, payments: [paymentHere] })).toBe(16000)
  })

  it('still leaves money on account out, whatever its origin', () => {
    expect(owed({ payments: [{ ...importedPayment, purpose: 'on_account' }] })).toBe(42000)
  })

  it('only counts payments linked to this bono', () => {
    expect(owed({ payments: [{ ...importedPayment, package_purchase_id: 'other' }] })).toBe(42000)
  })
})
