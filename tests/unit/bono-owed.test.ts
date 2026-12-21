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

// Quirocitas bonos come in the same way: owed_cents is Quirocitas' own figure,
// already net of every plazo paid there, and those plazos come in as QC-pay-
// payments linked to the bono. Read as payments taken here, the first plazo
// came off twice: a 435 EUR bono in three plazos with one paid read 115 owed
// instead of 275, and with two paid read nothing owed instead of 115.
describe('bonoOwedCents and Quirocitas bonos', () => {
  const qcBono = { bonoExternalReference: 'QC-bono-2658', priceCents: 43500 }
  const plazo = (ref: string, cents = 16000): BonoOwedPayment => ({ amount_cents: cents, invoice_id: null, package_purchase_id: 'b1', external_reference: ref, purpose: null })

  it('does not take an imported plazo off what Quirocitas says is owed', () => {
    expect(owed({ ...qcBono, owedCents: 27500, payments: [plazo('QC-pay-pb4471-card')] })).toBe(27500)
    expect(owed({ ...qcBono, owedCents: 11500, payments: [plazo('QC-pay-pb4305-card'), plazo('QC-pay-pb4306-card')] })).toBe(11500)
  })

  it('takes a plazo collected here off it', () => {
    expect(owed({ ...qcBono, owedCents: 11500, payments: [plazo('QC-pay-pb4305-card'), { ...paymentHere, amount_cents: 11500 }] })).toBe(0)
  })

  it('still takes a Quirocitas payment off a bono sold here', () => {
    expect(owed({ payments: [plazo('QC-pay-r20261201-55-1', 2000)] })).toBe(40000)
  })
})
