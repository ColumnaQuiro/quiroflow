import { describe, expect, it } from 'vitest'
import { eurPlain, facturaBookRows, ivaSummary, ivaSummaryRows, paymentsByMethod, quarterBounds, taxNameOf, type GestoriaFactura } from '../../utils/gestoriaExport'

// The gestoría's quarter (utils/gestoriaExport.ts).
const f = (over: Partial<GestoriaFactura>): GestoriaFactura => ({
  number: 'F-2026-0001', kind: 'simplified', issued_at: '2026-10-05T09:00:00Z', description: 'Consulta', amount_cents: 4500,
  tax_base_cents: 4500, tax_rate_bp: 0, tax_amount_cents: 0, tax_exemption_code: 'E1', recipient_name: null, recipient_nif: null,
  rectifies_number: null, payment_method: 'card', ...over,
})

describe('gestoría export', () => {
  it('writes amounts the Spanish way', () => {
    expect(eurPlain(123456)).toBe('1234,56')
    expect(eurPlain(-1200)).toBe('-12,00')
    expect(eurPlain(5)).toBe('0,05')
  })

  it('sums IVA by rate and exemption, net of rectificativas', () => {
    const facturas = [
      f({}),
      f({ number: 'F-2026-0002', amount_cents: 3630, tax_base_cents: 3000, tax_rate_bp: 2100, tax_amount_cents: 630, tax_exemption_code: null }),
      f({ number: 'R-2026-0001', kind: 'rectificativa', amount_cents: -3630, tax_base_cents: -3000, tax_rate_bp: 2100, tax_amount_cents: -630, tax_exemption_code: null, rectifies_number: 'F-2026-0002' }),
      f({ number: 'F-2026-0003', amount_cents: 1100, tax_base_cents: 1000, tax_rate_bp: 1000, tax_amount_cents: 100, tax_exemption_code: null }),
    ]
    const { lines, total } = ivaSummary(facturas)
    expect(lines.map((l) => [l.label, l.count, l.baseCents, l.cuotaCents])).toEqual([
      ['Exenta (E1)', 1, 4500, 0],
      ['IVA 10 %', 1, 1000, 100],
      ['IVA 21 %', 2, 0, 0],
    ])
    expect(total).toMatchObject({ count: 4, baseCents: 5500, cuotaCents: 100, totalCents: 5600 })
  })

  it('lists the book in date order with what each one rectifies', () => {
    const rows = facturaBookRows([f({ number: 'F-2', issued_at: '2026-10-06T09:00:00Z' }), f({ number: 'R-1', kind: 'rectificativa', issued_at: '2026-10-07T09:00:00Z', rectifies_number: 'F-2', amount_cents: -4500, tax_base_cents: -4500 }), f({ number: 'F-1' })], 'Europe/Madrid')
    expect(rows.map((r) => r['Número'])).toEqual(['F-1', 'F-2', 'R-1'])
    expect(rows[2]).toMatchObject({ Tipo: 'Rectificativa', 'Rectifica a': 'F-2', Total: '-45,00', 'Fecha expedición': '07/10/2026' })
    expect(rows[0]!['Exención']).toContain('E1')
  })

  it('adds only the change when a rectificativa replaces its factura', () => {
    const facturas = [
      f({ number: 'F-1' }),
      f({ number: 'R-1', kind: 'rectificativa', rectifies_number: 'F-1', rectification_type: 'S', rectified_base_cents: 4500, rectified_tax_cents: 0, recipient_name: 'Taller Demo SL' }),
    ]
    expect(ivaSummary(facturas).total).toMatchObject({ count: 2, baseCents: 4500, totalCents: 4500 })
    expect(facturaBookRows(facturas, 'Europe/Madrid')[1]).toMatchObject({ Estado: 'Sustituye a la rectificada', Total: '0,00', Destinatario: 'Taller Demo SL' })
  })

  it('counts money in by method, leaving spent credit out', () => {
    expect(paymentsByMethod([
      { paid_at: '', amount_cents: 4500, method: 'card', factura_number: null },
      { paid_at: '', amount_cents: 2000, method: 'cash', factura_number: null },
      { paid_at: '', amount_cents: 4500, method: 'card', factura_number: null },
      { paid_at: '', amount_cents: 4500, method: 'credit', factura_number: null },
      { paid_at: '', amount_cents: 4500, method: 'write_off', factura_number: null },
    ])).toEqual([{ method: 'card', count: 2, cents: 9000 }, { method: 'cash', count: 1, cents: 2000 }])
  })

  it('knows the quarters', () => {
    expect(quarterBounds(2026, 1)).toEqual({ from: '2026-01-01', to: '2026-03-31' })
    expect(quarterBounds(2026, 4)).toEqual({ from: '2026-10-01', to: '2026-12-31' })
  })

  const igic = (over: Partial<GestoriaFactura> = {}) => f({ tax_type: 'igic', ...over })
  const igicTaxed = igic({ number: 'F-2026-0009', amount_cents: 10700, tax_base_cents: 10000, tax_rate_bp: 700, tax_amount_cents: 700, tax_exemption_code: null })

  it('keeps the IVA columns as they were', () => {
    const headers = Object.keys(facturaBookRows([f({ tax_type: 'iva' })], 'Europe/Madrid')[0]!)
    expect(headers).toContain('Tipo IVA')
    expect(headers).toContain('Cuota IVA')
    expect(headers).not.toContain('Impuesto')
    expect(Object.keys(ivaSummaryRows([f({})])[0]!)).toContain('Cuota IVA')
  })

  it('says IGIC for a clinic in the Canaries, and never IVA', () => {
    const [exempt, taxed] = facturaBookRows([igic(), igicTaxed], 'Atlantic/Canary')
    expect(taxed).toMatchObject({ 'Tipo IGIC': '7 %', 'Cuota IGIC': '7,00', Total: '107,00' })
    expect(exempt!['Exención']).toContain('Decreto Legislativo 1/2025')
    expect(JSON.stringify([exempt, taxed, ...ivaSummaryRows([igic(), igicTaxed])])).not.toContain('IVA')
    expect(ivaSummary([igic(), igicTaxed]).lines.map((l) => l.label)).toEqual(['Exenta de IGIC (E1)', 'IGIC 7 %'])
  })

  it('keeps the two taxes apart in a period with both', () => {
    const both = [f({}), igic({ number: 'F-2026-0002' })]
    expect(taxNameOf(both)).toBe('IVA / IGIC')
    expect(facturaBookRows(both, 'Atlantic/Canary').map((r) => r.Impuesto)).toEqual(['IVA', 'IGIC'])
    expect(ivaSummary(both).lines).toHaveLength(2)
  })

  it('goes by the clinic when there is no factura to go by', () => {
    expect(taxNameOf([], 'igic')).toBe('IGIC')
    expect(taxNameOf([])).toBe('IVA')
  })
})
