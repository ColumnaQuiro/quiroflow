import { describe, expect, it } from 'vitest'
import { receiptOptions } from '../../server/utils/invoiceData'
import { EXEMPTION_CODES, TAX_RATES, exemptionClause, facturaTaxFor, facturaTaxType, taxLabel } from '../../utils/facturaTax'
import { clinicIsCanary } from '../../utils/subscriptionTax'

// IVA or IGIC on what a clinic issues to its patients.
describe('the tax of a factura', () => {
  it('is IVA unless it says IGIC', () => {
    expect([null, undefined, '', 'iva', 'ipsi'].map(facturaTaxType)).toEqual(Array(5).fill('iva'))
    expect(taxLabel(null)).toBe('IVA')
    expect(taxLabel('igic')).toBe('IGIC')
  })

  it('leaves the IVA clauses as they have always been printed', () => {
    expect(exemptionClause('E1')).toBe('Operación exenta de IVA (art. 20 de la Ley 37/1992)')
    expect(exemptionClause('E1', 'iva')).toBe(exemptionClause('E1'))
    expect(exemptionClause(null, 'igic')).toBeNull()
  })

  it('cites the law in force for the IGIC, and no IVA law', () => {
    expect(exemptionClause('E1', 'igic')).toBe('Operación exenta de IGIC (art. 11 del texto refundido aprobado por el Decreto Legislativo 1/2025, de Canarias)')
    for (const code of [...EXEMPTION_CODES.igic, 'E2', 'E3', 'E99']) {
      expect(exemptionClause(code, 'igic')).toMatch(/^Operación exenta de IGIC/)
      expect(exemptionClause(code, 'igic')).not.toMatch(/IVA|37\/1992|4\/2012/)
    }
  })

  it('offers each tax its own rates', () => {
    expect(TAX_RATES.iva).toEqual([21, 10, 4])
    expect(TAX_RATES.igic).not.toContain(21)
    expect(facturaTaxFor(10700, { factura_tax_rate_bp: 700 })).toMatchObject({ taxBaseCents: 10000, taxAmountCents: 700 })
  })

  it('reaches the receipt too', () => {
    const account = { factura_tax_rate_bp: 0, factura_tax_exemption_code: 'E1' } as never
    expect(receiptOptions(account, 5000, null, null, 'igic').tax).toMatchObject({ type: 'igic', exemptionClause: exemptionClause('E1', 'igic') })
    expect(receiptOptions(account, 5000, null, null).tax.exemptionClause).toBe(exemptionClause('E1'))
  })
})

// The same cases the database is asked in tests/api/patients/factura-igic.test.ts.
describe('clinicIsCanary', () => {
  it('goes by the postcode, and by the time zone only without one', () => {
    expect(clinicIsCanary({ address: 'Calle Inventada 1, 35500 Arrecife' })).toBe(true)
    expect(clinicIsCanary({ address: 'Calle Inventada 1, 38003 Santa Cruz' })).toBe(true)
    expect(clinicIsCanary({ address: 'Calle Inventada 1, 28013 Madrid', timezone: 'Atlantic/Canary' })).toBe(false)
    expect(clinicIsCanary({ address: 'Calle Inventada 1', timezone: 'Atlantic/Canary' })).toBe(true)
    expect(clinicIsCanary({ address: '35000 Rennes', country: 'FR' })).toBe(false)
    expect(clinicIsCanary({ address: null })).toBe(false)
  })
})
