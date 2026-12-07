import { describe, it, expect } from 'vitest'
import { surnameFitChunks } from '../../utils/appointmentBlock'
import { applyCalendarAvisos, CALENDAR_AVISOS, defaultCalendarView } from '../../utils/calendarView'

// The calendar block shows the first name and as many whole surname pieces as
// fit; these are the pieces it may stop between.

describe('surnameFitChunks', () => {
  it('splits two surnames into two pieces', () => {
    expect(surnameFitChunks('GARCÍA LÓPEZ')).toEqual(['GARCÍA', 'LÓPEZ'])
  })

  it('keeps particles with the word after them', () => {
    expect(surnameFitChunks('De la Guàrdia Belart')).toEqual(['De la Guàrdia', 'Belart'])
    expect(surnameFitChunks('DE LA ROSA CRESPO')).toEqual(['DE LA ROSA', 'CRESPO'])
    expect(surnameFitChunks('Sánchez y Pérez')).toEqual(['Sánchez', 'y Pérez'])
  })

  it('keeps a trailing particle with what came before', () => {
    expect(surnameFitChunks('Pons de')).toEqual(['Pons de'])
    expect(surnameFitChunks('de')).toEqual(['de'])
  })

  it('ignores extra spaces and handles no surname', () => {
    expect(surnameFitChunks('  Ripoll   Mota ')).toEqual(['Ripoll', 'Mota'])
    expect(surnameFitChunks(null)).toEqual([])
    expect(surnameFitChunks('')).toEqual([])
  })
})

describe('the note aviso', () => {
  it('is on by default and can be switched off', () => {
    expect(CALENDAR_AVISOS).toContain('note')
    expect(defaultCalendarView().avisos.note).toBe(true)
    const view = { hasNote: true, pendingForms: 0, noNext: false } as Parameters<typeof applyCalendarAvisos>[0]
    expect(applyCalendarAvisos(view, { note: false }).hasNote).toBe(false)
    expect(applyCalendarAvisos(view, { note: true }).hasNote).toBe(true)
  })
})
