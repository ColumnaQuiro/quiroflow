import { describe, it, expect } from 'vitest'
import { applyCalendarAvisos, defaultCalendarView, parseCalendarView } from '../../utils/calendarView'
import { cashDifferenceCents, expectedCashCents, parseCountedCents, unpaidForClose, unprocessedForClose } from '../../utils/cashClose'
import { nextStepWithin } from '../../utils/appointmentStage'
import type { BlockView } from '../../components/calendar/AppointmentBlock.vue'

// The calendar → checkout redesign's rules, pinned without a browser: one
// person's view of the calendar, the steps a clinic marks, and what closing
// the cash waits on and counts.

describe("one person's calendar view (utils/calendarView)", () => {
  it('keeps the defaults for anything unknown, stale or of the wrong type', () => {
    expect(parseCalendarView(null)).toEqual(defaultCalendarView())
    expect(parseCalendarView({ size: 'huge', openOn: 'nowhere', avisos: { forms: 'no', noNext: false, owes: false } })).toEqual({
      size: 'normal',
      openOn: 'checkout',
      avisos: { forms: true, noNext: false },
    })
    expect(parseCalendarView({ size: 'compact', openOn: 'panel' }).size).toBe('compact')
  })

  it('drops the flags switched off before the block decides what fits', () => {
    const view = { pendingForms: 2, noNext: true, owesCents: 4500 } as unknown as BlockView
    expect(applyCalendarAvisos(view, { forms: true, noNext: true })).toBe(view)
    const off = applyCalendarAvisos(view, { forms: false, noNext: false })
    expect(off.pendingForms).toBe(0)
    expect(off.noNext).toBe(false)
    // Money owed is never optional.
    expect(off.owesCents).toBe(4500)
  })
})

describe('the steps a clinic marks (nextStepWithin)', () => {
  it('keeps every step when the clinic marks them all, or nothing is known', () => {
    expect(nextStepWithin('confirmed', null)).toBe('checkin')
    expect(nextStepWithin('arrived', ['arrived', 'withp', 'checkout'])).toBe('withp')
  })

  it('goes from arrival straight to charging when only arrival is marked', () => {
    expect(nextStepWithin('confirmed', ['arrived'])).toBe('checkin')
    expect(nextStepWithin('arrived', ['arrived'])).toBe('charge')
  })

  it('offers the charge from the start when no step is marked', () => {
    expect(nextStepWithin('pending', [])).toBe('charge')
    expect(nextStepWithin('completed', [])).toBeNull()
  })
})

describe('closing the cash (utils/cashClose)', () => {
  const now = new Date('2026-12-03T18:00:00Z')
  const ended = '2026-12-03T10:20:00Z'
  const later = '2026-12-03T19:00:00Z'

  it('waits on every ended visit not completed with its charge recorded', () => {
    const rows = [
      { id: 'untouched', status: 'booked', ends_at: ended },
      { id: 'done-no-charge', status: 'completed', ends_at: ended },
      { id: 'done-bono', status: 'completed', ends_at: ended },
      { id: 'done-paid', status: 'completed', ends_at: ended },
      { id: 'done-void', status: 'completed', ends_at: ended },
      { id: 'no-show', status: 'no_show', ends_at: ended },
      { id: 'not-over', status: 'booked', ends_at: later },
      { id: 'class-place', status: 'booked', ends_at: ended, class_session_id: 'c1' },
      { id: 'deleted', status: 'booked', ends_at: ended, deleted_at: ended },
    ]
    const payments = {
      'done-bono': { kind: 'bono', packageName: 'Bono 10', remaining: 4, total: 10, reference: null },
      'done-paid': { kind: 'settled', methods: ['card'], facturaNumber: null, invoiceNumber: 'R-1' },
      'done-void': { kind: 'void', invoiceNumber: 'R-2' },
    } as const
    expect(unprocessedForClose(rows, payments as never, now)).toEqual(['untouched', 'done-no-charge', 'done-void'])
    // Charged and still owed: not in the way, but listed apart.
    const owed = { ...payments, 'done-no-charge': { kind: 'unpaid', invoiceNumber: 'R-3', totalCents: 4500 } }
    expect(unpaidForClose(rows, owed as never)).toEqual(['done-no-charge'])
  })

  it("counts only today's cash, never the change already in the drawer", () => {
    const expected = expectedCashCents(12000, 0, 2000)
    expect(expected).toBe(10000)
    expect(cashDifferenceCents(null, expected)).toBeNull()
    expect(cashDifferenceCents(9500, expected)).toBe(-500)
    expect(cashDifferenceCents(10000, expected)).toBe(0)
  })

  it('reads an amount the way the desk types it', () => {
    expect(parseCountedCents('115,50')).toBe(11550)
    expect(parseCountedCents('115.50')).toBe(11550)
    expect(parseCountedCents('1.234,50')).toBe(123450)
    expect(parseCountedCents(' ')).toBeNull()
    expect(parseCountedCents('abc')).toBeNull()
  })
})
