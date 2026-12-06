import { describe, it, expect } from 'vitest'
import { applyCalendarAvisos, CALENDAR_AVISOS, defaultCalendarView, normaliseAvisoOrder, parseCalendarView } from '../../utils/calendarView'
import { blockLadder } from '../../utils/appointmentBlock'
import { cashDifferenceCents, expectedCashCents, parseCountedCents, unpaidForClose, unprocessedForClose } from '../../utils/cashClose'
import { nextStepWithin, salidaLeadsWith } from '../../utils/appointmentStage'
import type { BlockView } from '../../components/calendar/AppointmentBlock.vue'

// The calendar → checkout redesign's rules, pinned without a browser: one
// person's view of the calendar, the steps a clinic marks, and what closing
// the cash waits on and counts.

describe("one person's calendar view (utils/calendarView)", () => {
  it('keeps the defaults for anything unknown, stale or of the wrong type', () => {
    expect(parseCalendarView(null)).toEqual(defaultCalendarView())
    expect(
      parseCalendarView({ size: 'huge', openOn: 'nowhere', avisos: { forms: 'no', noNext: false, owes: false }, avisoOrder: 'forms', nowLine: 'yes', markPatientDays: 0, hiddenCounts: ['owes', 'nope', 3] }),
    ).toEqual({
      ...defaultCalendarView(),
      avisos: { forms: true, noNext: false, bonoEnding: true, birthday: true },
      hiddenCounts: ['owes'],
    })
    expect(parseCalendarView({ size: 'compact', openOn: 'panel' }).size).toBe('compact')
  })

  it('reads a view saved before the order, the now-line and the counts existed', () => {
    // What the first version of the gear stored.
    // Its "Al pulsar una cita se abre" (openOn) is gone: a stored "panel" is
    // ignored, so every click opens the salida.
    const old = parseCalendarView({ size: 'wide', avisos: { forms: false, noNext: true }, openOn: 'panel' })
    expect(old).toEqual({ ...defaultCalendarView(), size: 'wide', avisos: { forms: false, noNext: true, bonoEnding: true, birthday: true } })
    expect(old).not.toHaveProperty('openOn')
  })

  it('keeps a stored order, drops what it does not know, and adds what it is missing', () => {
    // Saved before the birthday existed: it joins at the end.
    expect(parseCalendarView({ avisoOrder: ['noNext', 'forms', 'bonoEnding'] }).avisoOrder).toEqual(['noNext', 'forms', 'bonoEnding', 'birthday'])
    expect(normaliseAvisoOrder(['bonoEnding', 'note', 'bonoEnding', 7])).toEqual(['bonoEnding', 'forms', 'noNext', 'birthday'])
    expect(normaliseAvisoOrder(undefined)).toEqual([...CALENDAR_AVISOS])
    expect(parseCalendarView({ nowLine: false, markPatientDays: false, hiddenCounts: ['unprocessed', 'pending'] })).toMatchObject({
      nowLine: false,
      markPatientDays: false,
      // In the counts' own order, whatever order they were stored in.
      hiddenCounts: ['pending', 'unprocessed'],
    })
  })

  it('drops the flags switched off before the block decides what fits', () => {
    const view = { pendingForms: 2, noNext: true, owesCents: 4500, bono: { remaining: 1, total: 10 } } as unknown as BlockView
    expect(applyCalendarAvisos(view, { forms: true, noNext: true, bonoEnding: true })).toBe(view)
    expect(applyCalendarAvisos(view, defaultCalendarView())).toBe(view)
    const off = applyCalendarAvisos(view, { forms: false, noNext: false, bonoEnding: false })
    expect(off.pendingForms).toBe(0)
    expect(off.noNext).toBe(false)
    expect(off.quietLowBono).toBe(true)
    // Money owed and the bono itself are never optional.
    expect(off.owesCents).toBe(4500)
    expect(off.bono).toEqual(view.bono)
  })

  it('draws the birthday cake unless it is switched off, and finds it room beside the name', () => {
    const view = { pendingForms: 0, noNext: false, owesCents: 0, bono: null, birthday: true } as unknown as BlockView
    expect(applyCalendarAvisos(view, defaultCalendarView())).toBe(view)
    expect(applyCalendarAvisos(view, { ...defaultCalendarView(), avisos: { ...defaultCalendarView().avisos, birthday: false } }).birthday).toBeUndefined()
    const day = { density: 'day' as const, width: 260, height: 48, stage: 'confirmed' as const, owes: false, bono: false, note: false, moved: 0, noNext: false, pillText: 'Confirmada', nameText: 'Ana Gil' }
    expect(blockLadder({ ...day, birthday: true }).birthday).toBe(true)
    expect(blockLadder(day).birthday).toBe(false)
    // Week view: a segment of the bottom strip.
    const week = blockLadder({ ...day, density: 'week', width: 90, birthday: true })
    expect(week.birthday).toBe(true)
    expect(week.strip).toBe(true)
  })

  it('reads the main marks, keeping every one on unless stored off', () => {
    expect(defaultCalendarView().marks).toEqual({ owes: true, stage: true, bono: true, redFlag: true })
    // Saved before the switches existed: all on, as the block always drew them.
    expect(parseCalendarView({ size: 'wide' }).marks).toEqual(defaultCalendarView().marks)
    expect(parseCalendarView({ marks: { owes: false, stage: 'no', redFlag: false, forms: false } }).marks).toEqual({ owes: false, stage: true, bono: true, redFlag: false })
  })

  it('hides switched-off main marks on the block without dropping the data', () => {
    const view = { pendingForms: 0, noNext: false, owesCents: 4500, bono: { remaining: 5, total: 10 }, redFlags: 'x' } as unknown as BlockView
    // All on: the very same view, as before.
    expect(applyCalendarAvisos(view, defaultCalendarView())).toBe(view)
    const off = applyCalendarAvisos(view, { ...defaultCalendarView(), marks: { owes: false, stage: true, bono: false, redFlag: false } })
    expect(off.hide).toEqual({ owes: true, stage: false, bono: true, redFlag: true })
    // The hover card and the visit's panel read the same view: still there.
    expect(off.owesCents).toBe(4500)
    expect(off.redFlags).toBe('x')
    expect(off.bono).toEqual(view.bono)
  })

  it('gives the stage pill no room once it is switched off (blockLadder)', () => {
    const day = { density: 'day' as const, width: 260, height: 48, stage: 'arrived' as const, owes: false, bono: false, note: false, moved: 0, noNext: false, pillText: 'Llegó 10:41', nameText: 'Ana Gil' }
    expect(blockLadder(day).pill).not.toBe('none')
    expect(blockLadder({ ...day, hidePill: true }).pill).toBe('none')
    expect(blockLadder({ ...day, density: 'week', width: 120 }).pill).toBe('icon')
    expect(blockLadder({ ...day, density: 'week', width: 120, hidePill: true }).pill).toBe('none')
  })

  it("carries the person's order to the block", () => {
    const view = { pendingForms: 1, noNext: true } as unknown as BlockView
    const ordered = applyCalendarAvisos(view, { ...defaultCalendarView(), avisoOrder: ['noNext', 'bonoEnding', 'forms'] })
    expect(ordered.flagOrder).toEqual(['noNext', 'bonoEnding', 'forms'])
    expect(ordered.quietLowBono).toBeUndefined()
  })
})

describe('the block gives the first flag in the order the room (blockLadder)', () => {
  // A day block with room beside the name for the 28px forms chip, but not
  // for it and the 16px "no next visit" chip together.
  const base = { density: 'day' as const, height: 48, stage: 'confirmed' as const, owes: false, bono: false, note: false, moved: 0, noNext: true, forms: true, pillText: 'Confirmada', nameText: 'Ana Gil' }
  const width = 20 + 56 + 24 + 40

  it('forms first by default', () => {
    const l = blockLadder({ ...base, width })
    expect([l.forms, l.noNext]).toEqual([true, false])
  })

  it('"no next visit" first when the person put it first', () => {
    const l = blockLadder({ ...base, width, flagOrder: ['noNext', 'forms'] })
    expect([l.forms, l.noNext]).toEqual([false, true])
  })

  it('both where both fit, whatever the order', () => {
    const l = blockLadder({ ...base, width: 400, flagOrder: ['noNext', 'forms'] })
    expect([l.forms, l.noNext]).toEqual([true, true])
  })
})

describe('the steps a clinic marks (nextStepWithin)', () => {
  it('keeps the arrival when the clinic marks it, or nothing is known', () => {
    expect(nextStepWithin('confirmed', null)).toBe('checkin')
    // A row still listing the retired steps: they are never a next step.
    expect(nextStepWithin('arrived', ['arrived', 'withp', 'checkout'])).toBe('charge')
  })

  it('offers the charge from the start where the clinic does not mark the arrival', () => {
    expect(nextStepWithin('confirmed', [])).toBe('charge')
    expect(nextStepWithin('pending', ['withp', 'checkout'])).toBe('charge')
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

describe('what the salida leads with (salidaLeadsWith)', () => {
  const now = new Date(2026, 10, 30, 11, 10)
  const at = (h: number, m: number, day = 30) => new Date(2026, 10, day, h, m)
  const ALL = ['arrived', 'withp', 'checkout']

  it('leads with check-in for a visit today, not over, nobody has marked, where the clinic checks in', () => {
    expect(salidaLeadsWith('confirmed', ALL, at(11, 0), at(11, 30), now)).toBe('checkin')
    expect(salidaLeadsWith('pending', ['arrived'], at(12, 0), at(12, 30), now)).toBe('checkin')
  })

  it('leads with the charge where the clinic does not check in', () => {
    expect(salidaLeadsWith('confirmed', ['withp', 'checkout'], at(11, 0), at(11, 30), now)).toBe('charge')
    expect(salidaLeadsWith('confirmed', [], at(11, 0), at(11, 30), now)).toBe('charge')
  })

  it('leads with the charge once they are in, whatever step comes next', () => {
    expect(salidaLeadsWith('arrived', ALL, at(11, 0), at(11, 30), now)).toBe('charge')
    expect(salidaLeadsWith('withp', ALL, at(11, 0), at(11, 30), now)).toBe('charge')
    expect(salidaLeadsWith('checkout', ALL, at(11, 0), at(11, 30), now)).toBe('charge')
  })

  it('leads with the charge for a visit that is over or on another day', () => {
    expect(salidaLeadsWith('confirmed', ALL, at(10, 0), at(10, 30), now)).toBe('charge')
    expect(salidaLeadsWith('confirmed', ALL, at(11, 0, 29), at(11, 30, 29), now)).toBe('charge')
    expect(salidaLeadsWith('confirmed', ALL, at(11, 0, 31), at(11, 30, 31), now)).toBe('charge')
  })
})
