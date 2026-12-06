import { describe, it, expect } from 'vitest'
import {
  listActionLabel,
  listDayAction,
  listDayCloseState,
  listDayCounts,
  listMoney,
  listPaymentTotals,
  listProgress,
  listSortVisits,
  listWeekAction,
  listWeekAmount,
  listWeekCounts,
  listWeekCsv,
  listWeekNeeds,
  type ListShift,
  type ListVisit,
} from '../../utils/calendarList'
import { formatEur } from '../../utils/billing'

// The calendar's "Lista" (designs B3 and C2): which button each visit
// offers, what its money column says, what the week still owes, and how a
// day's cash reads as closed. The patients are invented.

const es = (_en: string, es: string) => es
// Local times: the list's days are the clinic's wall clock.
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).toISOString()
const now = new Date(2026, 10, 30, 12, 0) // Monday 30 Nov, noon

function visit(over: Partial<ListVisit> = {}): ListVisit {
  return {
    id: 'v1',
    patientId: 'p1',
    patientName: 'Paciente Uno',
    startsAt: at(30, 16),
    endsAt: at(30, 16, 30),
    typeName: 'Seguimiento',
    roomName: 'Sala 1',
    stage: 'confirmed',
    unprocessed: false,
    payment: { kind: 'none' },
    bono: null,
    priceCents: 4500,
    owesCents: 0,
    hasNext: true,
    ...over,
  }
}

describe('the day list: the next step per visit', () => {
  it('walks a visit through the flow', () => {
    expect(listDayAction(visit({ stage: 'pending' }), now)).toBe('confirm')
    expect(listDayAction(visit({ stage: 'online' }), now)).toBe('confirm')
    expect(listDayAction(visit({ stage: 'confirmed' }), now)).toBe('checkin')
    // The arrival is the only step; a visit marked under the retired ones
    // ("En consulta", "Pasa a cobro") is charged next as well.
    expect(listDayAction(visit({ stage: 'arrived' }), now)).toBe('charge')
    expect(listDayAction(visit({ stage: 'withp' }), now)).toBe('charge')
    expect(listDayAction(visit({ stage: 'checkout' }), now)).toBe('charge')
  })

  it('offers the receipt once processed, and a new time after a no-show or a request to move', () => {
    expect(listDayAction(visit({ stage: 'completed' }), now)).toBe('receipt')
    expect(listDayAction(visit({ stage: 'noshow' }), now)).toBe('reschedule')
    expect(listDayAction(visit({ stage: 'resched' }), now)).toBe('reschedule')
    expect(listDayAction(visit({ stage: 'cancelled' }), now)).toBeNull()
  })

  it('says "Procesar" for an ended visit nobody finished, wherever it stopped', () => {
    const ended = { startsAt: at(30, 9), endsAt: at(30, 9, 30), unprocessed: true }
    expect(listDayAction(visit({ ...ended, stage: 'confirmed' }), now)).toBe('process')
    expect(listDayAction(visit({ ...ended, stage: 'completed' }), now)).toBe('process')
  })

  it('keeps a patient still in the building today on the flow, but not one left over from another day', () => {
    const ended = { startsAt: at(30, 9), endsAt: at(30, 9, 30), unprocessed: true }
    expect(listDayAction(visit({ ...ended, stage: 'arrived' }), now)).toBe('charge')
    expect(listDayAction(visit({ ...ended, stage: 'checkout' }), now)).toBe('charge')
    expect(listDayAction(visit({ startsAt: at(27, 9), endsAt: at(27, 9, 30), unprocessed: true, stage: 'arrived' }), now)).toBe('process')
  })

  it('skips the arrival where the clinic does not mark it', () => {
    expect(listDayAction(visit({ stage: 'arrived' }), now, ['arrived'])).toBe('charge')
    expect(listDayAction(visit({ stage: 'confirmed' }), now, [])).toBe('charge')
  })

  it('asks for the next booking when charging someone with nothing booked after', () => {
    expect(listActionLabel('charge', es, false)).toBe('Cobrar y reservar')
    expect(listActionLabel('charge', es, true)).toBe('Cobrar')
  })
})

describe('the day list: chips and progress', () => {
  it('counts each visit under one chip, and no-shows and cancellations under none but "Todas"', () => {
    const visits = [
      visit({ id: 'a', stage: 'pending' }),
      visit({ id: 'b', stage: 'confirmed' }),
      visit({ id: 'c', stage: 'arrived' }),
      visit({ id: 'd', stage: 'completed' }),
      visit({ id: 'e', stage: 'completed', unprocessed: true, endsAt: at(30, 9) }),
      visit({ id: 'f', stage: 'noshow' }),
      visit({ id: 'g', stage: 'cancelled' }),
    ]
    expect(listDayCounts(visits, now)).toEqual({ all: 6, coming: 2, clinic: 1, unprocessed: 1, done: 1 })
  })

  it('fills one dot per step, and stops one short of done while the charge is missing', () => {
    expect(listProgress(visit({ stage: 'pending' }))).toEqual({ filled: 0, tone: 'muted' })
    expect(listProgress(visit({ stage: 'confirmed' })).filled).toBe(1)
    expect(listProgress(visit({ stage: 'arrived' }))).toEqual({ filled: 2, tone: 'success' })
    expect(listProgress(visit({ stage: 'checkout' })).filled, 'a retired step: in the building').toBe(2)
    expect(listProgress(visit({ stage: 'completed' }))).toEqual({ filled: 3, tone: 'muted' })
    expect(listProgress(visit({ stage: 'completed', unprocessed: true }))).toEqual({ filled: 2, tone: 'warning' })
    expect(listProgress(visit({ stage: 'noshow' })).filled).toBe(0)
  })

  it('sorts by time, then room', () => {
    const sorted = listSortVisits([visit({ id: 'b', roomName: 'Sala 2' }), visit({ id: 'c', startsAt: at(30, 9) }), visit({ id: 'a', roomName: 'Sala 1' })])
    expect(sorted.map((v) => v.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('the day list: the money column', () => {
  const bono = { packageName: 'Bono 10', remaining: 5, total: 10, drawn: false, choices: 1 }

  it('names the bono a visit drew or will draw, and how many are left', () => {
    expect(listMoney(visit({ payment: { kind: 'bono', packageName: 'Bono 10', remaining: 4, total: 10, reference: null } }), es).text).toBe('Bono · quedan 4')
    expect(listMoney(visit({ bono }), es).text).toBe('Bono · quedan 5')
    expect(listMoney(visit({ bono: { ...bono, choices: 2 } }), es).text).toBe('2 bonos')
  })

  it('says how a settled visit was paid, not an amount it does not know', () => {
    const m = listMoney(visit({ stage: 'completed', payment: { kind: 'settled', methods: ['card'], facturaNumber: null, invoiceNumber: 'R-1' } }), es, (k) => (k === 'card' ? 'Tarjeta' : k))
    expect(m).toEqual({ text: 'Cobrado · Tarjeta', tone: 'muted' })
  })

  it('flags what was not charged, and a bono not drawn', () => {
    expect(listMoney(visit({ unprocessed: true }), es)).toEqual({ text: `${formatEur(4500)} sin cobrar`, tone: 'warning' })
    expect(listMoney(visit({ unprocessed: true, bono }), es)).toEqual({ text: 'Bono · sin descontar', tone: 'warning' })
  })

  it('shows what the patient owes before the price', () => {
    expect(listMoney(visit({ owesCents: 3000 }), es)).toEqual({ text: `Debe ${formatEur(3000)}`, tone: 'danger' })
    expect(listMoney(visit(), es)).toEqual({ text: formatEur(4500), tone: 'ink' })
    expect(listMoney(visit({ stage: 'noshow' }), es).text).toBe('—')
  })
})

describe('the week list: what is still pending', () => {
  it('puts a debt on one visit per patient: the latest that has started', () => {
    const visits = [
      visit({ id: 'mon', startsAt: at(30, 9), endsAt: at(30, 9, 30), stage: 'completed', owesCents: 3000 }),
      visit({ id: 'mon2', startsAt: at(30, 11), endsAt: at(30, 11, 30), stage: 'completed', owesCents: 3000 }),
      visit({ id: 'fri', startsAt: at(4 + 30, 9), stage: 'confirmed', owesCents: 3000 }),
    ]
    const needs = listWeekNeeds(visits, now)
    expect(needs.get('mon')).toEqual([])
    expect(needs.get('mon2')).toEqual(['owes'])
    expect(needs.get('fri')).toEqual([])
  })

  it('asks "Sin próxima cita" only of a visit that happened, and "Sin confirmar" only of one to come', () => {
    const needs = listWeekNeeds(
      [
        visit({ id: 'done', stage: 'completed', startsAt: at(30, 9), hasNext: false }),
        visit({ id: 'later', stage: 'confirmed', hasNext: false }),
        visit({ id: 'ask', stage: 'pending' }),
        visit({ id: 'past-ask', stage: 'pending', startsAt: at(30, 9), endsAt: at(30, 9, 30), unprocessed: true }),
      ],
      now,
    )
    expect(needs.get('done')).toEqual(['next'])
    expect(needs.get('later')).toEqual([])
    expect(needs.get('ask')).toEqual(['unconfirmed'])
    expect(needs.get('past-ask')).toEqual(['unprocessed'])
  })

  it('counts the pending rows and each need', () => {
    const visits = [visit({ id: 'a', stage: 'arrived', hasNext: false }), visit({ id: 'b' }), visit({ id: 'c', stage: 'cancelled' })]
    const counts = listWeekCounts(visits, listWeekNeeds(visits, now))
    expect(counts).toMatchObject({ all: 2, pending: 1, next: 1, unprocessed: 0 })
  })

  it('offers the button and the amount for the need', () => {
    expect(listWeekAction('unprocessed')).toBe('process')
    expect(listWeekAction('owes')).toBe('collect')
    expect(listWeekAction('unconfirmed')).toBe('remind')
    expect(listWeekAmount(visit({ owesCents: 3000 }), 'owes', es)).toEqual({ text: formatEur(3000), tone: 'danger' })
    expect(listWeekAmount(visit({ bono: { packageName: 'B', remaining: 0, total: 10, drawn: true, choices: 1 } }), 'next', es).text).toBe('bono terminado')
    expect(listWeekAmount(visit({ bono: { packageName: 'B', remaining: 3, total: 10, drawn: false, choices: 1 } }), 'unprocessed', es)).toEqual({ text: 'bono', tone: 'warning' })
  })
})

describe("the week's closes", () => {
  const shift = (over: Partial<ListShift>): ListShift => ({ opened_at: at(27, 0), closed_at: null, note: null, counted_cash_cents: null, expected_cash_cents: null, ...over })

  it('reads a day closed the same day as closed, with what the count was off by', () => {
    const s = [shift({ closed_at: at(27, 19, 32), counted_cash_cents: 11500, expected_cash_cents: 12000 })]
    expect(listDayCloseState(new Date(2026, 10, 27), s, now)).toEqual({ kind: 'closed', at: at(27, 19, 32), diffCents: -500, note: null })
  })

  it('reads a shift that rolled over into the next day by itself as not closed', () => {
    const s = [shift({ closed_at: at(28, 8, 10), note: 'Auto-closed at day rollover' })]
    expect(listDayCloseState(new Date(2026, 10, 27), s, now).kind).toBe('unclosed')
  })

  it('reads a day closed afterwards as closed late, with its count and note', () => {
    const s = [shift({ closed_at: at(28, 8, 10), late_closed_at: at(28, 9, 5), counted_cash_cents: 9500, expected_cash_cents: 10000, note: 'Faltan 5 €' })]
    expect(listDayCloseState(new Date(2026, 10, 27), s, now)).toEqual({ kind: 'closed', at: at(28, 9, 5), diffCents: -500, note: 'Faltan 5 €', late: true })
  })

  it('reads a day closed late with nothing counted as closed late with no difference', () => {
    const s = [shift({ closed_at: at(28, 9, 5), late_closed_at: at(28, 9, 5) })]
    expect(listDayCloseState(new Date(2026, 10, 27), s, now)).toEqual({ kind: 'closed', at: at(28, 9, 5), diffCents: null, note: null, late: true })
  })

  it('leaves today open, tomorrow as tomorrow, and an empty past day alone', () => {
    expect(listDayCloseState(new Date(2026, 10, 30), [], now).kind).toBe('open')
    expect(listDayCloseState(new Date(2026, 11, 1), [], now).kind).toBe('tomorrow')
    expect(listDayCloseState(new Date(2026, 11, 3), [], now).kind).toBe('future')
    expect(listDayCloseState(new Date(2026, 10, 29), [], now, false).kind).toBe('idle')
    expect(listDayCloseState(new Date(2026, 10, 29), [], now, true).kind).toBe('unclosed')
  })

  it('lets the last shift of a day decide when it was closed and opened again', () => {
    const s = [shift({ closed_at: at(27, 14) }), shift({ opened_at: at(27, 14, 5) })]
    expect(listDayCloseState(new Date(2026, 10, 27), s, now).kind).toBe('unclosed')
  })

  it('counts only money that came in, per day and per method', () => {
    const totals = listPaymentTotals([
      { amount_cents: 4000, method: 'card', paid_at: at(27, 10) },
      { amount_cents: 6000, method: 'cash', paid_at: at(27, 11) },
      { amount_cents: 4500, method: 'card', paid_at: at(28, 10) },
      { amount_cents: 11500, method: 'credit', paid_at: at(28, 12) },
    ])
    expect(totals.byDay).toEqual({ '2026-11-27': 10000, '2026-11-28': 4500 })
    expect(totals.byMethod).toEqual([
      { method: 'card', cents: 8500 },
      { method: 'cash', cents: 6000 },
    ])
    expect(totals.settledWithoutMoney).toEqual([{ method: 'credit', cents: 11500 }])
    expect(totals.totalCents).toBe(14500)
  })

  it('exports payments and closes in time order, with no patient on them', () => {
    const rows = listWeekCsv(
      [{ amount_cents: 4000, method: 'card', paid_at: at(27, 10) }],
      [shift({ closed_at: at(27, 19), counted_cash_cents: 11500, expected_cash_cents: 12000, note: 'Faltan 5 €' }), shift({ opened_at: at(28, 0) })],
      es,
    )
    expect(rows).toHaveLength(3)
    expect(rows[1]).toEqual(['2026-11-27', '10:00', 'Cobro', 'card', 40, null, null, null, null])
    expect(rows[2]).toEqual(['2026-11-27', '19:00', 'Cierre de caja', null, null, 115, 120, -5, 'Faltan 5 €'])
  })
})
