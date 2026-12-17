import { describe, it, expect } from 'vitest'
import { billingPrices, planPriceIn, withIva, withoutIva } from '../../utils/billing'
import { clockLabel, regionalLocale } from '../../utils/uiLanguage'

describe('QuiroFlow prices for a clinic billed in dollars', () => {
  it('converts per unit and rounds up to the whole dollar', () => {
    expect(planPriceIn(4500, 'USD')).toBe(4900)
    expect(planPriceIn(9900, 'USD')).toBe(10600)
    expect(planPriceIn(1900, 'USD')).toBe(2100)
    expect(planPriceIn(4500, 'EUR')).toBe(4500)
  })
  it('converts every *_price_cents of a row and nothing else', () => {
    const row = { id: 'starter', monthly_price_cents: 4500, annual_price_cents: 4000, extra_clinic_price_cents: null, included_clinics: 1 }
    expect(billingPrices(row, 'USD')).toEqual({ id: 'starter', monthly_price_cents: 4900, annual_price_cents: 4300, extra_clinic_price_cents: null, included_clinics: 1 })
    expect(billingPrices(row, 'EUR')).toBe(row)
  })
  it('adds no IVA and says none', () => {
    expect(withIva(10000, 'USD')).toBe(10000)
    expect(withIva(10000, 'EUR')).toBe(12100)
    expect(withoutIva('/mo + IVA', 'USD')).toBe('/mo')
    expect(withoutIva('Today, prorated, IVA included', 'USD')).toBe('Today, prorated')
    expect(withoutIva('+ IVA once a year', 'USD')).toBe('once a year')
    expect(withoutIva('/mes + IVA', 'EUR')).toBe('/mes + IVA')
  })
})

describe('Times and dates for a clinic in the United States', () => {
  it('writes a wall-clock time on a 12-hour clock', () => {
    expect(clockLabel('14:30', 'us')).toBe('2:30 PM')
    expect(clockLabel('00:05', 'us')).toBe('12:05 AM')
    expect(clockLabel('12:00', 'us')).toBe('12:00 PM')
    expect(clockLabel('14:30', 'eu')).toBe('14:30')
  })
  it('reads English and Spanish the US way', () => {
    expect(regionalLocale('en-GB', 'us')).toBe('en-US')
    expect(regionalLocale('es-ES', 'us')).toBe('es-US')
    expect(regionalLocale('es-ES', 'eu')).toBe('es-ES')
  })
})
