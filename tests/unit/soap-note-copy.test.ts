import { describe, it, expect } from 'vitest'
import { soapNoteFromPrevious, soapNoteIsBlank } from '../../utils/soapNoteCopy'

// "Copiar última nota" on Mi Día: offered while today's SOAP note is empty,
// and it copies the previous visit's sections -- the grey lines on screen.
const empty = { Subjective: '', Objective: '', Action: '', Plan: '' }

describe('Whether a SOAP note has been written', () => {
  it('is blank with nothing in it, or only whitespace', () => {
    expect(soapNoteIsBlank(empty)).toBe(true)
    expect(soapNoteIsBlank({ ...empty, Plan: '  \n' })).toBe(true)
  })

  it('is still blank with only the listing line in Action', () => {
    expect(soapNoteIsBlank({ ...empty, Action: 'Ajustado: C1 D, L5 I' })).toBe(true)
    expect(soapNoteIsBlank({ ...empty, Action: 'Adjusted: T4' })).toBe(true)
  })

  it('is written once any section has text of its own', () => {
    expect(soapNoteIsBlank({ ...empty, Subjective: 'Mejor que la semana pasada' })).toBe(false)
    expect(soapNoteIsBlank({ ...empty, Action: 'Ajustado: C1 D\nTejido blando' })).toBe(false)
  })
})

describe('Copying the previous visit into today', () => {
  const previous = { Subjective: 'Dolor lumbar', Objective: 'Flexión limitada', Action: 'Ajustado: L5 I\nTejido blando', Plan: 'Revisión en una semana' }

  it('takes every section the previous visit wrote', () => {
    const next = soapNoteFromPrevious(empty, previous)
    expect(next.Subjective).toBe('Dolor lumbar')
    expect(next.Objective).toBe('Flexión limitada')
    expect(next.Plan).toBe('Revisión en una semana')
  })

  it("leaves the previous listing line behind: the listing is today's to set", () => {
    expect(soapNoteFromPrevious(empty, previous).Action).toBe('Tejido blando')
  })

  it("keeps today's listing line on top of the copied Action", () => {
    expect(soapNoteFromPrevious({ ...empty, Action: 'Ajustado: C2 D' }, previous).Action).toBe('Ajustado: C2 D\nTejido blando')
  })

  it('empties a section the previous visit left out', () => {
    expect(soapNoteFromPrevious(empty, { Subjective: 'Solo esto' })).toEqual({ ...empty, Subjective: 'Solo esto' })
  })
})
