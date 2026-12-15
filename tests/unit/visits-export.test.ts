import { describe, expect, it } from 'vitest'
import { methodLabelEs, visitChargedCents, visitMoneyInCents, visitPrepaidCents, visitRows, visitsSummary, visitUnmarked, type PeriodVisit } from '../../utils/visitsExport'

// The period's visits for the gestoría and Exportaciones de datos (utils/visitsExport.ts).
const v = (over: Partial<PeriodVisit>): PeriodVisit => ({
  id: 'a1', starts_at: '2026-11-03T09:30:00Z', status: 'completed', checked_in_at: null, flow_with_practitioner_at: null, flow_checkout_at: null, deleted_at: null,
  patient_id: 'p1', first_name: 'Ana', last_name: 'Prueba', national_id: '12345678Z', practitioner: 'Dra. Demo', type: 'Ajuste', clinic: 'Clínica Demo',
  charged_cents: 4500, money_in_cents: 4500, prepaid_cents: null, paid: true, receipt_numbers: ['R-0001'], methods: ['Tarjeta'], bono: null, factura_numbers: [], ...over,
})
const NOW = Date.parse('2026-11-30T12:00:00Z')
const tz = 'Europe/Madrid'

describe('visits export', () => {
  it('lists the visits that took place, in date order, on the clinic clock', () => {
    const rows = visitRows([
      v({ id: 'b', starts_at: '2026-11-04T16:00:00Z', first_name: 'Bea' }),
      v({ id: 'a' }),
      v({ id: 'c', status: 'cancelled' }),
      v({ id: 'd', status: 'no_show' }),
      v({ id: 'e', status: 'booked' }),
      v({ id: 'f', status: 'booked', checked_in_at: '2026-11-05T09:00:00Z', first_name: 'Carla', starts_at: '2026-11-05T09:00:00Z' }),
    ], { timeZone: tz })
    expect(rows.map((r) => [r.Fecha, r.Hora, r.Nombre])).toEqual([
      ['03/11/2026', '10:30', 'Ana'],
      ['04/11/2026', '17:00', 'Bea'],
      ['05/11/2026', '10:00', 'Carla'],
    ])
    expect(rows[0]!['DNI/NIE']).toBe('12345678Z')
    expect(rows[0]).not.toHaveProperty('Importe cobrado')
    expect(rows[0]).not.toHaveProperty('Estado')
  })

  it('adds the money only when asked, in Spanish amounts, with the bono or the receipt', () => {
    const [paid, bono, open, free] = visitRows([
      v({ id: '1', charged_cents: 123456, money_in_cents: 123456, factura_numbers: ['F-2026-0007'] }),
      v({ id: '2', starts_at: '2026-11-03T10:00:00Z', charged_cents: 3000, money_in_cents: 0, prepaid_cents: 3000, paid: null, receipt_numbers: [], methods: [], bono: 'Bono 10 sesiones' }),
      v({ id: '3', starts_at: '2026-11-03T11:00:00Z', money_in_cents: 0, paid: false, methods: [] }),
      v({ id: '4', starts_at: '2026-11-03T12:00:00Z', charged_cents: null, money_in_cents: 0, paid: null, receipt_numbers: [], methods: [] }),
    ], { timeZone: tz, money: true })
    expect([paid!['Importe cobrado'], paid!['Pagado con bono o saldo'], paid!.Cobro, paid!['Forma de pago'], paid!.Factura]).toEqual(['1234,56', '', 'Pagado', 'Tarjeta', 'F-2026-0007'])
    expect([bono!['Importe cobrado'], bono!['Pagado con bono o saldo'], bono!.Cobro, bono!.Bono]).toEqual(['0,00', '30,00', 'Bono', 'Bono 10 sesiones'])
    expect([open!['Importe cobrado'], open!.Cobro]).toEqual(['0,00', 'Pendiente'])
    expect([free!['Importe cobrado'], free!.Cobro]).toEqual(['', 'Sin cobrar'])
  })

  it('never counts a bono session as money in, so the column adds up to the takings', () => {
    // 15 Dec 2026: a clinic's gestoría read 32,00 / 24,50 bono sessions as income
    // already declared on the day each bono was sold.
    const [session, imported, topUp] = visitRows([
      v({ id: '1', charged_cents: 3200, money_in_cents: 0, prepaid_cents: 3200, receipt_numbers: ['INV-0213'], methods: [], bono: 'Bono 15' }),
      v({ id: '2', starts_at: '2026-11-03T10:00:00Z', charged_cents: 2450, money_in_cents: 0, prepaid_cents: 2450, receipt_numbers: ['QC-V1'], methods: [] }),
      // A session from a bono still being paid, settled in cash at the desk.
      v({ id: '3', starts_at: '2026-11-03T11:00:00Z', charged_cents: 2450, money_in_cents: 2450, prepaid_cents: 2450, methods: ['Efectivo'], bono: 'Bono 60' }),
    ], { timeZone: tz, money: true })
    expect([session!['Importe cobrado'], session!['Pagado con bono o saldo'], session!.Cobro]).toEqual(['0,00', '32,00', 'Bono'])
    expect([imported!['Importe cobrado'], imported!['Pagado con bono o saldo'], imported!.Cobro]).toEqual(['0,00', '24,50', 'Bono o saldo previo'])
    expect([topUp!['Importe cobrado'], topUp!.Cobro, topUp!['Forma de pago']]).toEqual(['24,50', 'Bono', 'Efectivo'])
  })

  it('counts as money in only what arrived, not credit or a write-off', () => {
    expect(visitMoneyInCents([{ method: 'cash', amount_cents: 2000 }, { method: 'card', amount_cents: 1500 }])).toBe(3500)
    expect(visitMoneyInCents([{ method: 'credit', amount_cents: 4000 }, { method: 'write_off', amount_cents: 500 }, { method: 'bizum', amount_cents: 100 }])).toBe(100)
    expect(visitMoneyInCents([])).toBe(0)
  })

  it('knows a visit paid with something bought before', () => {
    const base = { chargedCents: 3200, hasSession: false, receiptsAllPaid: true, paymentMethods: [] as string[] }
    expect(visitPrepaidCents({ ...base, hasSession: true, receiptsAllPaid: false })).toBe(3200)
    // Imported already paid, no payment behind it: drawn from a bono in the old program.
    expect(visitPrepaidCents(base)).toBe(3200)
    expect(visitPrepaidCents({ ...base, paymentMethods: ['credit'] })).toBe(3200)
    expect(visitPrepaidCents({ ...base, paymentMethods: ['cash'] })).toBeNull()
    expect(visitPrepaidCents({ ...base, paymentMethods: ['write_off'] })).toBeNull()
    expect(visitPrepaidCents({ ...base, receiptsAllPaid: false })).toBeNull()
    expect(visitPrepaidCents({ ...base, chargedCents: 0 })).toBeNull()
    expect(visitPrepaidCents({ ...base, chargedCents: null, hasSession: true })).toBeNull()
  })

  it('with every status, says which each one is', () => {
    const rows = visitRows([v({}), v({ id: 'x', status: 'no_show', starts_at: '2026-11-03T11:00:00Z' }), v({ id: 'y', status: 'booked', checked_in_at: '2026-11-03T12:00:00Z', starts_at: '2026-11-03T12:00:00Z' })], { timeZone: tz, allStatuses: true })
    expect(rows.map((r) => r.Estado)).toEqual(['Completada', 'No asistió', 'Completada'])
  })

  it('counts past bookings nobody marked, and the patients seen without a DNI', () => {
    const visits = [
      v({}),
      v({ id: '2', patient_id: 'p2', first_name: 'Sin', last_name: 'Documento', national_id: null }),
      v({ id: '3', patient_id: 'p2', first_name: 'Sin', last_name: 'Documento', national_id: '  ' }),
      v({ id: '4', patient_id: 'p3', first_name: 'Otra', last_name: null, national_id: null, status: 'booked' }),
      v({ id: '5', status: 'booked', starts_at: '2026-12-10T09:00:00Z' }),
    ]
    expect(visitUnmarked(visits[3]!, NOW)).toBe(true)
    expect(visitUnmarked(visits[4]!, NOW)).toBe(false)
    expect(visitsSummary(visits, NOW)).toEqual({ attended: 3, unmarked: 1, missingDni: [{ patientId: 'p2', name: 'Sin Documento', visits: 2 }] })
  })

  it("names a method the clinic's way, and a seeded one in Spanish", () => {
    expect(methodLabelEs('card', 'Card')).toBe('Tarjeta')
    expect(methodLabelEs('card', 'TPV Redsys')).toBe('TPV Redsys')
    expect(methodLabelEs('write_off', undefined)).toBe('Baja contable')
    expect(methodLabelEs('datafono2', 'Datáfono 2')).toBe('Datáfono 2')
  })

  it('values a bono visit once, not as its receipt plus its session', () => {
    // A bono visit charged today: a 24,50 "Bono 60 — sesión" receipt AND a 24,50 session.
    expect(visitChargedCents([2450], 2450)).toBe(2450)
    // A prepaid bono's session receipt is 0 €; its extras still count.
    expect(visitChargedCents([0, 1500], 2450)).toBe(1500)
    // A session from before bono visits raised a receipt is valued by the session.
    expect(visitChargedCents([], 2450)).toBe(2450)
    expect(visitChargedCents([4500], null)).toBe(4500)
    expect(visitChargedCents([], null)).toBeNull()
  })
})
