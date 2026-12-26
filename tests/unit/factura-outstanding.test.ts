import { describe, expect, it } from 'vitest'
import { canAnnulFactura, facturaCurrent, facturaInForce, facturaOutstandingCents, facturaReplacedBy, facturaRoot, type FacturaForOutstanding } from '../../utils/facturaOutstanding'

const f = (over: Partial<FacturaForOutstanding>): FacturaForOutstanding => ({
  id: 'f1', kind: 'simplified', amount_cents: 48000, payment_id: 'p1', rectifies_factura_id: null, annulled_at: null, rectification_type: null, ...over,
})

// «Corregir factura» issues a rectificativa that REPLACES the wrong one, so
// the list holds two documents for the same money and one of them stands.
describe('A factura replaced by its correction', () => {
  const first = f({})
  const second = f({ id: 'r1', kind: 'rectificativa', payment_id: null, rectifies_factura_id: 'f1', rectification_type: 'S' })
  const third = f({ id: 'r2', kind: 'rectificativa', payment_id: null, rectifies_factura_id: 'r1', rectification_type: 'S' })
  const refund = f({ id: 'r3', kind: 'rectificativa', payment_id: 'p2', rectifies_factura_id: 'r2', rectification_type: 'I', amount_cents: -6000 })
  const all = [first, second, third, refund]

  it('counts only the last one, less what was refunded', () => {
    expect(all.map((x) => facturaInForce(x, all))).toEqual([false, false, true, false])
    expect(facturaOutstandingCents(first, all)).toBe(0)
    expect(facturaOutstandingCents(third, all)).toBe(42000)
  })

  it('finds both ends of the chain', () => {
    expect(facturaReplacedBy(first, all)?.id).toBe('r1')
    expect(facturaCurrent(first, all).id).toBe('r2')
    expect(facturaRoot(third, all).id).toBe('f1')
  })

  it('asks for nothing while the payment stands, and to be annulled once it is gone', () => {
    expect(canAnnulFactura(third, all)).toBe(false)
    const gone = [{ ...first, payment_id: null }, second, third, refund]
    expect(gone.map((x) => canAnnulFactura(x, gone))).toEqual([false, false, true, false])
  })

  it('stands again when the one that replaced it is annulled', () => {
    const undone = [first, { ...second, annulled_at: '2026-12-26T10:00:00Z' }]
    expect(facturaInForce(first, undone)).toBe(true)
  })

  it('does not loop on rows that point at each other', () => {
    const a = f({ id: 'a', kind: 'rectificativa', rectifies_factura_id: 'b', rectification_type: 'S' })
    const b = f({ id: 'b', kind: 'rectificativa', rectifies_factura_id: 'a', rectification_type: 'S' })
    expect(facturaRoot(a, [a, b])).toBeDefined()
    expect(facturaCurrent(a, [a, b])).toBeDefined()
  })
})
