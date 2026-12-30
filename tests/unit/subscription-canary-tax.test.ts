import { afterEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { checkoutCustomer, syncCustomerTax } from '../../server/utils/platformBillingTax'
import { setSubscriptionIvaResolver, withIva, withoutIva } from '../../utils/billing'
import { CANARY_INVOICE_FOOTER, billedToCanaries } from '../../utils/subscriptionTax'

const LANZAROTE = { country: 'ES', address: 'Calle Real 1, 35500 Arrecife', timezone: 'Atlantic/Canary' }
const MADRID = { country: 'ES', address: 'Calle Mayor 1, 28013 Madrid', timezone: 'Europe/Madrid' }

describe('billedToCanaries', () => {
  it('goes by the billing postcode once there is one', () => {
    expect(billedToCanaries({ country: 'ES', postalCode: '35500' }, [MADRID])).toBe(true)
    expect(billedToCanaries({ country: 'ES', postalCode: '38003' }, [])).toBe(true)
    expect(billedToCanaries({ country: 'ES', postalCode: '28013' }, [LANZAROTE])).toBe(false)
  })
  it('does not take a foreign 35xxx for Las Palmas', () => {
    expect(billedToCanaries({ country: 'FR', postalCode: '35000' }, [LANZAROTE])).toBe(false)
  })
  it('asks the clinics before the first checkout', () => {
    expect(billedToCanaries(null, [LANZAROTE])).toBe(true)
    expect(billedToCanaries(null, [{ country: 'ES', address: null, timezone: 'Atlantic/Canary' }])).toBe(true)
    expect(billedToCanaries(null, [{ ...LANZAROTE, timezone: 'Europe/Madrid' }])).toBe(true)
    expect(billedToCanaries(null, [MADRID])).toBe(false)
    expect(billedToCanaries(null, [])).toBe(false)
  })
  it('keeps the IVA for a group with clinics on the peninsula too', () => {
    expect(billedToCanaries(null, [LANZAROTE, MADRID])).toBe(false)
  })
})

function fakes(opts: { customer?: Partial<Stripe.Customer>; clinics?: object[]; region?: string }) {
  const update = vi.fn(async () => ({}))
  const create = vi.fn(async () => ({ id: 'cus_new' }))
  const stripe = { customers: { retrieve: async () => ({ metadata: {}, ...opts.customer }), update, create } } as unknown as Stripe
  const db = {
    from: (table: string) =>
      table === 'accounts'
        ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { region: opts.region ?? 'eu' } }) }) }) }
        : { select: () => ({ eq: () => ({ is: async () => ({ data: opts.clinics ?? [], error: null }) }) }) },
  } as never
  return { stripe, db, update, create }
}
const es = (postal_code: string) => ({ address: { country: 'ES', postal_code } as Stripe.Address })

describe('the Stripe customer of a clinic in the Canaries', () => {
  it('is made reverse-charge, with the wording, before the first checkout', async () => {
    const f = fakes({ clinics: [LANZAROTE] })
    expect(await checkoutCustomer(f.stripe, f.db, 'a', null, 'x@example.com', 'es')).toBe('cus_new')
    expect(f.create).toHaveBeenCalledWith(
      expect.objectContaining({ tax_exempt: 'reverse', invoice_settings: { footer: CANARY_INVOICE_FOOTER }, preferred_locales: ['es'] }),
    )
  })
  it('still says who issues the invoice, which its footer would otherwise replace', () => {
    expect(CANARY_INVOICE_FOOTER).toContain('Columnaquiro S.L. · NIF B16365504')
    expect(CANARY_INVOICE_FOOTER).toContain('Inversión del sujeto pasivo')
  })
  it('is left to Checkout for a clinic on the peninsula or in the United States', async () => {
    const mainland = fakes({ clinics: [MADRID] })
    expect(await checkoutCustomer(mainland.stripe, mainland.db, 'a', null, undefined, 'es')).toBe(null)
    const us = fakes({ clinics: [LANZAROTE], region: 'us' })
    expect(await checkoutCustomer(us.stripe, us.db, 'a', null, undefined, 'es')).toBe(null)
    expect(mainland.create).not.toHaveBeenCalled()
    expect(us.create).not.toHaveBeenCalled()
  })
  it('is marked from the address given at Checkout, and written once', async () => {
    const f = fakes({ customer: es('35500'), clinics: [MADRID] })
    await syncCustomerTax(f.stripe, f.db, 'a', 'cus_1')
    expect(f.update).toHaveBeenCalledWith('cus_1', expect.objectContaining({ tax_exempt: 'reverse' }))

    const done = fakes({
      customer: { ...es('35500'), tax_exempt: 'reverse', invoice_settings: { footer: CANARY_INVOICE_FOOTER } as Stripe.Customer.InvoiceSettings, metadata: { tax_territory: 'canarias' } },
    })
    await syncCustomerTax(done.stripe, done.db, 'a', 'cus_1')
    expect(done.update).not.toHaveBeenCalled()
  })
  it('goes back to paying IVA when billed from the peninsula', async () => {
    const f = fakes({ customer: { ...es('28013'), tax_exempt: 'reverse', metadata: { tax_territory: 'canarias' } }, clinics: [LANZAROTE] })
    await syncCustomerTax(f.stripe, f.db, 'a', 'cus_1')
    expect(f.update).toHaveBeenCalledWith('cus_1', expect.objectContaining({ tax_exempt: 'none' }))
  })
  it('never undoes an exemption somebody set by hand', async () => {
    const f = fakes({ customer: { ...es('28013'), tax_exempt: 'reverse' }, clinics: [MADRID] })
    await syncCustomerTax(f.stripe, f.db, 'a', 'cus_1')
    expect(f.update).not.toHaveBeenCalled()
  })
})

describe('the prices a clinic in the Canaries reads', () => {
  afterEach(() => setSubscriptionIvaResolver(() => true))
  it('add no IVA and mention none', () => {
    setSubscriptionIvaResolver(() => false)
    expect(withIva(10000, 'EUR')).toBe(10000)
    expect(withoutIva('/mes + IVA', 'EUR')).toBe('/mes')
  })
})
