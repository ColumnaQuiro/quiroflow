import { describe, expect, it } from 'vitest'
import { givesBeforeAsking, questionsFirst, questionsFirstSection } from '../../utils/receptionistQuestionsFirst'
import { AUTOMATED_MARK } from '../../utils/receptionistHistory'
import { separateWork, teamSection } from '../../utils/receptionistClinic'
import { fixStyle } from '../../utils/receptionistStyle'
import { afternoonStart } from '../../utils/clinicHours'

const config = { questionsFirst: true, qualificationQuestions: ['¿Vives en Valencia?', '¿Cómo nos conociste?'] }

describe('A clinic that asks its questions first', () => {
  const them = { role: 'user', content: 'quiero saber precios' }
  const us = { role: 'assistant', content: 'Hola, soy Alba.' }

  it('asks someone new, and never a patient or without questions', () => {
    expect(questionsFirst(config, 'new', [them])).toEqual({ ask: config.qualificationQuestions, opening: true })
    expect(questionsFirst(config, 'existing', [them])).toBeNull()
    expect(questionsFirst({ ...config, questionsFirst: false }, 'new', [them])).toBeNull()
    expect(questionsFirst({ ...config, qualificationQuestions: [] }, 'new', [them])).toBeNull()
  })

  it('asks each once, two a reply, whether or not they answered', () => {
    expect(questionsFirst(config, 'new', [them, us, them])).toEqual({ ask: [], opening: false })
    const three = { ...config, qualificationQuestions: ['uno', 'dos', 'tres'] }
    expect(questionsFirst(three, 'new', [them])!.ask).toEqual(['uno', 'dos'])
    expect(questionsFirst(three, 'new', [them, us, them])).toEqual({ ask: ['tres'], opening: false })
  })

  it('does not take an automatic message for a reply', () => {
    expect(questionsFirst(config, 'new', [{ role: 'assistant', content: `${AUTOMATED_MARK} Hola` }, them])!.opening).toBe(true)
  })

  it('leaves out how they found the clinic for someone from an ad', () => {
    expect(questionsFirst(config, 'new_from_ad', [them])!.ask).toEqual(['¿Vives en Valencia?'])
    expect(questionsFirst({ ...config, qualificationQuestions: ['How did you hear about us?'] }, 'new_from_ad', [them])).toBeNull()
  })

  it('names the persona and the questions in order', () => {
    const section = questionsFirstSection('Alba', { ask: config.qualificationQuestions, opening: true })
    expect(section).toContain('Hola, soy Alba, de')
    expect(section).toContain('1. ¿Vives en Valencia?\n2. ¿Cómo nos conociste?')
  })

  it('tells a price or a visit time from opening hours', () => {
    expect(givesBeforeAsking('La primera visita cuesta 80 €.')).toBe(true)
    expect(givesBeforeAsking('Tengo el miércoles a las 09:00 o a las 11:00. ¿Cuál te viene mejor?')).toBe(true)
    expect(givesBeforeAsking('Abrimos de 9:00 a 14:00. ¿Vives en Valencia?')).toBe(false)
    expect(givesBeforeAsking('Hola, soy Alba. ¿Vives en Valencia?')).toBe(false)
  })
})

describe('Someone who does only visits nobody else does', () => {
  const members = [{ id: 'a', fullName: 'Marta Soler' }, { id: 'b', fullName: 'Lucía Pons' }, { id: 'c', fullName: 'Nuria Campos' }]

  it('is told apart from those who share theirs', () => {
    const separate = separateWork(members, [
      { name: 'Primera visita', practitionerIds: ['a', 'b'] },
      { name: 'Ajuste Marta', practitionerIds: ['a'] },
      { name: 'Entrenamiento', practitionerIds: ['c'] },
      { name: 'Nota', practitionerIds: [] },
    ])
    expect(separate).toEqual([{ fullName: 'Nuria Campos', types: ['Entrenamiento'] }])
    const section = teamSection(members.map((m) => m.fullName), separate)
    expect(section).toContain('The chiropractors who see patients: Marta, Lucía.')
    expect(section).toContain('Nuria (Entrenamiento)')
  })

  it('says nothing where each chiropractor has their own types', () => {
    expect(separateWork(members, [{ name: 'Ajuste Marta', practitionerIds: ['a'] }, { name: 'Ajuste Lucía', practitionerIds: ['b'] }])).toEqual([])
  })
})

describe('A "No" that answers nothing', () => {
  const reply = 'No: el miércoles 23 de diciembre a las 09:00 con Marta. Para reservarla necesito tu nombre.'

  it('goes when they had just accepted the time', () => {
    expect(fixStyle(reply, [], { lastInbound: 'ok el miercoles' })).toBe('El miércoles 23 de diciembre a las 09:00 con Marta. Para reservarla necesito tu nombre.')
  })

  it('stays when it is the answer', () => {
    expect(fixStyle(reply, [], { lastInbound: '¿es el jueves?' })).toBe(reply)
    expect(fixStyle(reply, [], { lastInbound: 'el jueves entonces' })).toBe(reply)
    const taken = 'No, el miércoles a las 09:00 ya no está libre.'
    expect(fixStyle(taken, [], { lastInbound: 'ok el miercoles' })).toBe(taken)
  })
})

describe('Hours typed as 13 into a twelve-hour field', () => {
  it('are offered as the afternoon', () => {
    expect(afternoonStart(['01:00', '16:00'])).toBe('13:00')
    expect(afternoonStart(['04:30', '20:00'])).toBe('16:30')
  })

  it('are left alone when they can be meant, or are half typed', () => {
    expect(afternoonStart(['07:00', '14:00'])).toBeNull()
    expect(afternoonStart(['01:00', '09:00'])).toBeNull()
    expect(afternoonStart(['01:00', ''])).toBeNull()
  })
})
