import { describe, expect, it } from 'vitest'
import { bonoSalesLines, bonoSalesTotal, type BonoSaleRow } from '../../utils/bonoSalesReport'

const sale = (over: Partial<BonoSaleRow> = {}): BonoSaleRow => ({ package_id: 'p1', package_name: 'Bono 10', sessions_total: 10, sessions_used: 0, is_closed: false, price_cents: 30000, ...over })

describe('bonoSalesLines', () => {
  it('groups by template under its current name, most sold first', () => {
    const lines = bonoSalesLines([sale({ package_id: 'p2', package_name: 'Bono 5', sessions_total: 5 }), sale(), sale({ package_name: 'Old name', sessions_used: 4 })], new Map([['p1', 'Bono 10 sesiones'], ['p2', 'Bono 5']]))
    expect(lines.map((l) => [l.name, l.sold, l.pending])).toEqual([['Bono 10 sesiones', 2, 16], ['Bono 5', 1, 5]])
  })
  it('falls back to the name it was sold under when the template is gone', () => {
    const lines = bonoSalesLines([sale({ package_id: null }), sale({ package_id: 'gone' })], new Map())
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ key: 'name:Bono 10', sold: 2 })
  })
  it('counts no sessions left on a closed, used-up or overused bono', () => {
    const lines = bonoSalesLines([sale({ is_closed: true }), sale({ sessions_used: 10 }), sale({ sessions_used: 12 })], new Map([['p1', 'Bono 10']]))
    expect(bonoSalesTotal(lines)).toEqual({ sold: 3, cents: 90000, open: 0, pending: 0 })
  })
})
