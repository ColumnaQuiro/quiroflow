import { describe, it, expect } from 'vitest'
import { applyCalendarAvisos, CALENDAR_AVISOS, defaultCalendarView, parseCalendarView } from '../../utils/calendarView'
import { blockLadder } from '../../utils/appointmentBlock'
import { cashDifferenceCents, expectedCashCents, freeForClose, paidOpenForClose, parseCountedCents, unpaidForClose, unprocessedForClose } from '../../utils/cashClose'
import { nextStepWithin, salidaLeadsWith, stageTrackFor, trackIndex } from '../../utils/appointmentStage'
import type { BlockView } from '../../components/calendar/AppointmentBlock.vue'

// The calendar → checkout redesign's rules, pinned without a browser: one
// person's view of the calendar, the steps a clinic marks, and what closing
// the cash waits on and counts.

describe("one person's calendar view (utils/calendarView)", () => {
  it('keeps the defaults for anything unknown, stale or of the wrong type', () => {
    expect(parseCalendarView(null)).toEqual(defaultCalendarView())
    expect(parseCalendarView({ size: 'huge', avisos: { forms: 'no', noNext: false, owes: false, bonoEnding: false }, practitionerBadge: 'yes' })).toEqual({
      ...defaultCalendarView(),
      avisos: { ...defaultCalendarView().avisos, noNext: false, owes: false },
    })
    expect(parseCalendarView({ size: 'compact' }).size).toBe('compact')
  })

  it('reads a view saved before the simpler gear (6 Dec 2026) into the new shape', () => {
    const old = parseCalendarView({
      size: 'wide',
      statusLook: 'dashed',
      confirmedCheck: false,
      marks: { owes: false, stage: false, bono: false, redFlag: true },
      avisos: { forms: false, noNext: true, bonoEnding: false, birthday: true },
      avisoOrder: ['noNext', 'forms'],
      nowLine: false,
      markPatientDays: false,
      hiddenCounts: ['owes'],
      openOn: 'panel',
    })
    // Amplia is gone: Normal. Money and the red flag keep their switch; the rest is no longer a choice.
    expect(old).toEqual({ size: 'normal', color: 'soft', avisos: { ...defaultCalendarView().avisos, owes: false, forms: false }, practitionerBadge: true })
  })

  it('keeps the colour chosen, Suave unless Intenso was picked', () => {
    expect(defaultCalendarView().color).toBe('soft')
    expect(parseCalendarView({ color: 'solid' }).color).toBe('solid')
    expect(parseCalendarView({ color: 'neon' }).color).toBe('soft')
  })

  it('lists every flag once, all on by default', () => {
    expect([...CALENDAR_AVISOS]).toEqual(['pending', 'resched', 'owes', 'redFlag', 'forms', 'noNext', 'birthday', 'note'])
    expect(Object.values(defaultCalendarView().avisos).every(Boolean)).toBe(true)
  })

  it('drops the flags switched off before the block decides what fits, and hides the rest without dropping the data', () => {
    const view = { pendingForms: 2, noNext: true, owesCents: 4500, redFlags: 'x', birthday: true, bono: { remaining: 1, total: 10 } } as unknown as BlockView
    expect(applyCalendarAvisos(view, defaultCalendarView())).toBe(view)
    const off = applyCalendarAvisos(view, { avisos: { pending: false, resched: true, owes: false, redFlag: false, forms: false, noNext: false, birthday: false, note: false } })
    expect(off.pendingForms).toBe(0)
    expect(off.noNext).toBe(false)
    expect(off.birthday).toBeUndefined()
    expect(off.hide).toEqual({ owes: true, redFlag: true, pending: true, resched: false })
    // The hover card and the visit's panel read the same view: still there.
    expect(off.owesCents).toBe(4500)
    expect(off.redFlags).toBe('x')
    expect(off.bono).toEqual(view.bono)
  })

  it('finds the birthday cake room beside the name (blockLadder)', () => {
    const day = { density: 'day' as const, width: 260, height: 48, stage: 'confirmed' as const, owes: false, bono: false, note: false, moved: 0, noNext: false, pillText: '', nameText: 'Ana Gil', iconsOnly: true }
    expect(blockLadder({ ...day, birthday: true }).birthday).toBe(true)
    expect(blockLadder(day).birthday).toBe(false)
    const week = blockLadder({ ...day, density: 'week', width: 90, birthday: true })
    expect(week.birthday).toBe(true)
  })
})

describe('the block with line icons (blockLadder iconsOnly)', () => {
  const day = { density: 'day' as const, width: 240, height: 48, stage: 'pending' as const, owes: true, bono: false, note: false, moved: 0, noNext: false, pillText: 'Sin confirmar', nameText: 'Ana Gil', iconsOnly: true }

  it('draws the status as an icon only, never in words', () => {
    expect(blockLadder({ ...day, width: 400 }).pill).toBe('icon')
    expect(blockLadder({ ...day, hidePill: true }).pill).toBe('none')
  })

  it('puts the money on the name line, as an icon', () => {
    expect(blockLadder(day).owes).toBe('inline')
    expect(blockLadder({ ...day, height: 26 }).owes).toBe('inline')
  })

  it('counts the flags it had no room for', () => {
    const narrow = blockLadder({ ...day, width: 120, forms: true, noNext: true, birthday: true })
    expect(narrow.overflow).toBeGreaterThan(0)
    const wide = blockLadder({ ...day, width: 400, forms: true, noNext: true, birthday: true })
    expect(wide.overflow).toBe(0)
    expect([wide.forms, wide.noNext, wide.birthday]).toEqual([true, true, true])
  })
})

describe('the steps a clinic marks (nextStepWithin)', () => {
  it('keeps the arrival when the clinic marks it, or nothing is known', () => {
    expect(nextStepWithin('confirmed', null)).toBe('checkin')
    // The retired "Pasa a cobro" is never a next step; «En consulta» is,
    // where the clinic marks it.
    expect(nextStepWithin('arrived', ['arrived', 'checkout'])).toBe('charge')
    expect(nextStepWithin('arrived', ['arrived', 'withp', 'checkout'])).toBe('withp')
    expect(nextStepWithin('withp', ['arrived', 'withp'])).toBe('charge')
  })

  it('offers the charge from the start where the clinic does not mark the arrival', () => {
    expect(nextStepWithin('confirmed', [])).toBe('charge')
    expect(nextStepWithin('pending', ['checkout'])).toBe('charge')
  })

  it('sends the patient straight in where the clinic marks only «En consulta»', () => {
    expect(nextStepWithin('confirmed', ['withp'])).toBe('withp')
    expect(nextStepWithin('withp', ['withp'])).toBe('charge')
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

  it('finishes the visits paid on arrival itself, and still waits on one paid ahead that nobody checked in', () => {
    const rows = [
      { id: 'paid-on-arrival', status: 'booked', ends_at: ended, checked_in_at: ended },
      { id: 'bono-on-arrival', status: 'booked', ends_at: ended, checked_in_at: ended },
      { id: 'paid-ahead-never-came', status: 'booked', ends_at: ended, checked_in_at: null },
      { id: 'arrived-not-paid', status: 'booked', ends_at: ended, checked_in_at: ended },
    ]
    const payments = {
      'paid-on-arrival': { kind: 'settled', methods: ['cash'], facturaNumber: null, invoiceNumber: 'R-1' },
      'bono-on-arrival': { kind: 'bono', packageName: 'Bono 10', remaining: 4, total: 10, reference: null },
      'paid-ahead-never-came': { kind: 'settled', methods: ['card'], facturaNumber: null, invoiceNumber: 'R-2' },
    } as const
    expect(paidOpenForClose(rows, payments as never)).toEqual(['paid-on-arrival', 'bono-on-arrival'])
    expect(unprocessedForClose(rows, payments as never, now)).toEqual(['paid-ahead-never-came', 'arrived-not-paid'])
  })

  it('does not wait on a free visit once it is closed', () => {
    // A 0 € report: no receipt, no bono session, and nothing left to do once closed.
    const rows = [
      { id: 'free-done', status: 'completed', ends_at: ended, free: true },
      { id: 'free-open', status: 'booked', ends_at: ended, free: true },
      { id: 'priced-done', status: 'completed', ends_at: ended, free: false },
    ]
    expect(unprocessedForClose(rows, {}, now)).toEqual(['free-open', 'priced-done'])
  })

  it('reads a visit as free from its type’s price, never from a missing type', () => {
    expect(freeForClose({ appointment_type_id: 't', appointment_types: { default_price_cents: 0 } })).toBe(true)
    expect(freeForClose({ appointment_type_id: 't', appointment_types: [{ default_price_cents: 0 }] })).toBe(true)
    expect(freeForClose({ appointment_type_id: 't', appointment_types: { default_price_cents: 4500 } })).toBe(false)
    expect(freeForClose({ appointment_type_id: null, appointment_types: null })).toBe(false)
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

describe('the stage track with «En consulta» (stageTrackFor)', () => {
  it('puts the session between the arrival and done only where it is marked', () => {
    expect(stageTrackFor(['arrived'])).toEqual(['confirmed', 'arrived', 'completed'])
    expect(stageTrackFor(['arrived', 'withp'])).toEqual(['confirmed', 'arrived', 'withp', 'completed'])
    expect(trackIndex('withp', stageTrackFor(['arrived', 'withp']))).toBe(2)
    expect(trackIndex('withp')).toBe(1)
  })
})
