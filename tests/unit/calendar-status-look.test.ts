import { describe, it, expect } from 'vitest'
import { applyCalendarAvisos, defaultCalendarView, parseCalendarView } from '../../utils/calendarView'
import type { BlockView } from '../../components/calendar/AppointmentBlock.vue'

// Unconfirmed visits as a badge on their colour (the default) or with the
// old dashed border: a per-person choice, kept with the rest of the view.

const view: BlockView = {
  id: 'a',
  name: 'Marcos Gil',
  shortName: 'M. Gil',
  stage: 'pending',
  arrivedAt: null,
  timeLabel: '10:00',
  typeName: 'Ajuste',
  typeColor: '#4f46e5',
  practitionerName: null,
  owesCents: 0,
  bono: null,
  hasNote: false,
  pendingForms: 0,
  redFlags: null,
  movedCount: 0,
  noNext: false,
}

describe('the status look of the calendar view', () => {
  it('defaults to the badge, with the check on confirmed visits', () => {
    expect(defaultCalendarView()).toMatchObject({ statusLook: 'icon', confirmedCheck: true })
    expect(parseCalendarView({ size: 'wide' })).toMatchObject({ statusLook: 'icon', confirmedCheck: true })
  })

  it('reads back what was stored, and ignores what it does not know', () => {
    expect(parseCalendarView({ statusLook: 'dashed', confirmedCheck: false })).toMatchObject({ statusLook: 'dashed', confirmedCheck: false })
    expect(parseCalendarView({ statusLook: 'stripes', confirmedCheck: 'no' })).toMatchObject({ statusLook: 'icon', confirmedCheck: true })
  })

  it('leaves the block untouched with the defaults', () => {
    expect(applyCalendarAvisos(view, defaultCalendarView())).toBe(view)
  })

  it('tells the block to draw the dashed border, or to drop the check', () => {
    expect(applyCalendarAvisos(view, { ...defaultCalendarView(), statusLook: 'dashed' })).toMatchObject({ statusLook: 'dashed', hideConfirmed: undefined })
    expect(applyCalendarAvisos(view, { ...defaultCalendarView(), confirmedCheck: false })).toMatchObject({ statusLook: undefined, hideConfirmed: true })
  })
})
