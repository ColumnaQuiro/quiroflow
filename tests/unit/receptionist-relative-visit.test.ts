import { describe, it, expect } from 'vitest'
import { relativeVisitMentioned, relativeVisitRefusal } from '../../utils/receptionistRelativeVisit'

// 5 Dec 2026: the clinic offered a patient times for her mother, she answered
// with a day and "mi madre ya está de vacaciones", and the receptionist moved
// the patient's own visit on that day. Her words now stop the move, and the
// receptionist asks whose visit it is before handing anything over.

describe('A message about a relative\'s visit', () => {
  it('reads the 5 Dec answer as the mother\'s visit', () => {
    expect(relativeVisitMentioned(['Buenos días!! el miércoles 23', 'el miércoles 23 mi madre ya está de vacaciones'])).toBe('madre')
  })

  it('catches a visit asked for someone in the family', () => {
    expect(relativeVisitMentioned(['¿Tenéis hora para mi hija el martes?'])).toBe('hijo o hija')
    expect(relativeVisitMentioned(['Quería cambiar la cita de mi marido'])).toBe('pareja')
    expect(relativeVisitMentioned(['mi hijo puede el jueves por la tarde'])).toBe('hijo o hija')
    expect(relativeVisitMentioned(['Can I book for my mum on Friday?'])).toBe('madre')
  })

  it('leaves their own visit alone when a relative is only the reason', () => {
    expect(relativeVisitMentioned(['Mi padre ha fallecido, tengo que cancelar mi cita'])).toBeNull()
    expect(relativeVisitMentioned(['Mi hijo está malo, no puedo ir mañana'])).toBeNull()
    expect(relativeVisitMentioned(['Mi madre está en el hospital, ¿podemos pasar la mía?'])).toBeNull()
  })

  it('does not see a relative in words that only contain one', () => {
    expect(relativeVisitMentioned(['el martes a las 18:00 me va bien'])).toBeNull()
    expect(relativeVisitMentioned(['Iré con mi madre, pero la cita es mía'])).toBeNull()
    expect(relativeVisitMentioned(['Es para mí'])).toBeNull()
  })

  it('asks before handing over, and never says anything was moved', () => {
    const note = relativeVisitRefusal('madre')
    expect(note).toContain('¿La cita es para ti o para tu madre?')
    expect(note).toContain('do not hand over yet')
    expect(note).toContain('Do not say anything was moved or booked')
  })
})
