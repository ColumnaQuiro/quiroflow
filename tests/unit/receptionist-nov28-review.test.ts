import { describe, expect, it } from 'vitest'
import { teamAnswersOn, withTeamBackOn } from '../../utils/receptionistHandover'
import { fixStyle, personaIsFemale, styleProblems } from '../../utils/receptionistStyle'
import { noFreeTimeClaim, onlyFreeTimeClaim, otherFreeTimes, skippedFreeTime, type FreeTimesSource } from '../../utils/receptionistFullClaims'
import { matchAcceptedSlot } from '../../utils/receptionistOffers'
import { practitionerDays } from '../../utils/receptionistClinic'
import { BASE_BEHAVIOUR, BASE_ESCALATIONS } from '../../utils/receptionistBaseRules'
import { misstatedVisitTime } from '../../utils/receptionistHistory'

// The fixes from the review of 26-28 Nov 2026, one block each.

// Monday to Thursday, as Columnaquiro sees patients.
const MON_THU = { mon: [['09:00', '20:30']], tue: [['09:00', '20:30']], wed: [['09:00', '20:30']], thu: [['09:00', '20:30']], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>
const MADRID = 'Europe/Madrid'

describe('teamAnswersOn', () => {
  it('says Monday on a Saturday (28 Nov 2026)', () => {
    expect(teamAnswersOn(new Date('2026-11-28T11:20:00Z'), MADRID, MON_THU)).toEqual({ date: '2026-11-30', spanish: 'el lunes', english: 'on Monday' })
  })

  it('says Monday on a Thursday after closing', () => {
    expect(teamAnswersOn(new Date('2026-11-26T20:00:00Z'), MADRID, MON_THU)?.spanish).toBe('el lunes')
  })

  it('says tomorrow on a Sunday', () => {
    expect(teamAnswersOn(new Date('2026-11-29T18:00:00Z'), MADRID, MON_THU)).toMatchObject({ date: '2026-11-30', spanish: 'mañana' })
  })

  it('is null while open, or before opening the same day', () => {
    expect(teamAnswersOn(new Date('2026-11-30T10:00:00Z'), MADRID, MON_THU)).toBeNull()
    expect(teamAnswersOn(new Date('2026-11-30T06:30:00Z'), MADRID, MON_THU)).toBeNull()
  })

  it('is null with no hours at all', () => {
    expect(teamAnswersOn(new Date('2026-11-28T11:20:00Z'), MADRID, null)).toBeNull()
    expect(teamAnswersOn(new Date('2026-11-28T11:20:00Z'), MADRID, {})).toBeNull()
  })
})

describe('withTeamBackOn', () => {
  const monday = { date: '2026-11-30', spanish: 'el lunes', english: 'on Monday' }

  it('turns "en breve" into the day', () => {
    expect(withTeamBackOn('Siento lo de tu pie. Se lo paso a Natacha y te escribirá en breve.', monday)).toBe('Siento lo de tu pie. Se lo paso a Natacha y te escribirá el lunes.')
  })

  it('adds the day when the reply says nothing of when', () => {
    expect(withTeamBackOn('Se lo paso a mi compañera para que te confirme la parada más cercana.', monday)).toBe('Se lo paso a mi compañera para que te confirme la parada más cercana. Te contestaremos el lunes, que es cuando abre la clínica.')
  })

  it('leaves a reply that already says the day', () => {
    const text = 'Mi compañera te contestará el lunes.'
    expect(withTeamBackOn(text, monday)).toBe(text)
  })

  it('does not touch a wish that has "pronto" in it', () => {
    expect(withTeamBackOn('Espero que te recuperes pronto.', monday)).toBe('Espero que te recuperes pronto. Te contestaremos el lunes, que es cuando abre la clínica.')
  })

  it('writes English when they write English', () => {
    expect(withTeamBackOn('I have passed it to my colleague, who will reply shortly.', monday, 'en')).toBe('I have passed it to my colleague, who will reply on Monday.')
  })

  it('does nothing without a day', () => {
    expect(withTeamBackOn('Te escribirá en breve.', null)).toBe('Te escribirá en breve.')
  })
})

describe('house style, 26-28 Nov 2026', () => {
  it('refuses "no tengo constancia"', () => {
    expect(styleProblems('Hola. Siento la confusión: no tengo constancia de lo que comentas en tu ficha.')).toContain('no_record')
  })

  it('refuses a type named as the diary names it', () => {
    const types = ['Ajuste Quiropractico', 'Primera visita', 'Oferta Primera visita']
    expect(styleProblems('Tu Ajuste Quiropractico del lunes 7 a las 16:00.', [], { typeNames: types })).toContain('type_name')
    expect(styleProblems('Tu primera visita del lunes 7 a las 16:00.', [], { typeNames: types })).not.toContain('type_name')
    expect(styleProblems('Primera visita: el lunes 7 a las 16:00.', [], { typeNames: types })).not.toContain('type_name')
  })

  it('refuses asking whether they want to change it, after "Cambiar cita"', () => {
    const text = 'Tu cita sigue el martes 1 de diciembre a las 17:00 con Natacha. Si quieres cambiarla, dime si prefieres el miércoles 2 a las 16:45.'
    expect(styleProblems(text, [], { lastInbound: 'Cambiar cita' })).toContain('change_question')
    expect(styleProblems('¿Te va bien cambiarla?', [], { lastInbound: 'Cambiar cita' })).toContain('change_question')
    expect(styleProblems(text, [], { lastInbound: 'No sé si podré ir el martes' })).not.toContain('change_question')
  })

  it('refuses a promise about how a condition is treated, unless the clinic says it', () => {
    expect(styleProblems('Lo trataremos con cuidado durante la valoración.')).toContain('treatment_promise')
    expect(styleProblems('El ajuste suele usarse para mejorar la movilidad.')).toContain('treatment_promise')
    expect(styleProblems('El ajuste suele usarse para mejorar la movilidad.', [], { knowledge: 'El ajuste suele usarse para mejorar la movilidad.' })).not.toContain('treatment_promise')
    expect(styleProblems('Mi compañera te ayudará a encontrar la consulta.')).not.toContain('treatment_promise')
  })

  it('puts Alba in the feminine, in code', () => {
    expect(personaIsFemale('Alba')).toBe(true)
    expect(personaIsFemale('Borja')).toBe(false)
    expect(personaIsFemale('Pablo')).toBe(false)
    expect(styleProblems('Te la reservo yo mismo.', [], { personaName: 'Alba' })).toContain('self_gender')
    expect(fixStyle('Te la reservo yo mismo. Encantado de ayudarte.', [], { personaName: 'Alba' })).toBe('Te la reservo yo misma. Encantada de ayudarte.')
    expect(fixStyle('Te la reservo yo mismo.', [], { personaName: 'Pablo' })).toBe('Te la reservo yo mismo.')
  })
})

/** One list, one kind of visit. */
function source(from: string, to: string, days: { date: string; times: string[] }[]): FreeTimesSource {
  return { from, to, groups: [{ days, truncatedAfter: null }] }
}

describe('"el único hueco" (27 Nov 2026)', () => {
  const today = '2026-11-27'
  const sentence = 'El único hueco de la semana que viene por la tarde es el miércoles 2 a las 18:00.'

  it('is read as a claim over next week afternoons, naming 18:00', () => {
    expect(onlyFreeTimeClaim(sentence, today)).toMatchObject({ from: '2026-11-30', to: '2026-12-06', part: 'afternoon', named: ['18:00'] })
  })

  it('is contradicted by another afternoon that week', () => {
    const list = source(today, '2026-12-10', [{ date: '2026-12-02', times: ['18:00'] }, { date: '2026-12-03', times: ['10:00', '17:30'] }])
    expect(otherFreeTimes(onlyFreeTimeClaim(sentence, today)!, [list])).toEqual([{ date: '2026-12-03', time: '17:30' }])
  })

  it('stands when it is the only one', () => {
    const list = source(today, '2026-12-10', [{ date: '2026-12-02', times: ['18:00'] }, { date: '2026-12-03', times: ['10:00'] }])
    expect(otherFreeTimes(onlyFreeTimeClaim(sentence, today)!, [list])).toBeNull()
  })

  it('is not read when it names a chiropractor', () => {
    expect(onlyFreeTimeClaim('El único hueco de la semana que viene por la tarde es el miércoles 2 a las 18:00 con Natacha.', today, ['Natacha Felix'])).toBeNull()
  })
})

describe('a week skipped after "esta semana no" (26 Nov 2026)', () => {
  it('finds the free time between the full week and the times offered', () => {
    const claim = noFreeTimeClaim('Esta semana no tenemos huecos libres.', '2026-11-26')!
    const list = source('2026-11-26', '2026-12-10', [{ date: '2026-12-01', times: ['17:00'] }, { date: '2026-12-07', times: ['18:00'] }])
    expect(skippedFreeTime(claim, [{ date: '2026-12-07', time: '18:00' }, { date: '2026-12-09', time: '17:00' }], [list])).toEqual({ date: '2026-12-01', time: '17:00' })
  })

  it('is fine when the offer starts right after', () => {
    const claim = noFreeTimeClaim('Esta semana no tenemos huecos libres.', '2026-11-26')!
    const list = source('2026-11-26', '2026-12-10', [{ date: '2026-12-01', times: ['17:00'] }])
    expect(skippedFreeTime(claim, [{ date: '2026-12-01', time: '17:00' }], [list])).toBeNull()
  })
})

describe('an offer accepted naming someone else (25 Nov 2026)', () => {
  const slots = [
    { date: '2026-11-26', time: '17:00', practitionerName: 'Jordana Aguar' },
    { date: '2026-11-30', time: '17:00', practitionerName: 'Jordana Aguar' },
  ]
  const team = ['Jordana Aguar', 'Natacha Felix']

  it('is left to the model when they name another chiropractor', () => {
    expect(matchAcceptedSlot(slots, ['el jueves con Natacha'], team)).toBeNull()
  })

  it('is still booked when they name the one it is with, or nobody', () => {
    expect(matchAcceptedSlot(slots, ['el jueves con Jordana'], team)).toEqual(slots[0])
    expect(matchAcceptedSlot(slots, ['el jueves'], team)).toEqual(slots[0])
  })
})

describe('practitionerDays', () => {
  it('says which days each one works', () => {
    const tueThu = { mon: [], tue: [['09:00', '20:00']], wed: [['09:00', '20:00']], thu: [['09:00', '20:00']] } as Record<string, [string, string][]>
    expect(practitionerDays({ clinicHours: MON_THU, practitioners: [{ fullName: 'Natacha Felix', hours: tueThu }, { fullName: 'Jordana Aguar', hours: null }] })).toEqual([
      'Natacha: Tuesday, Wednesday and Thursday',
      'Jordana: Monday, Tuesday, Wednesday and Thursday',
    ])
  })

  it('says nothing for one practitioner', () => {
    expect(practitionerDays({ clinicHours: MON_THU, practitioners: [{ fullName: 'Natacha Felix', hours: null }] })).toBeNull()
  })
})

describe('base rules, 28 Nov 2026', () => {
  it('hands over calls and business proposals', () => {
    const rules = BASE_ESCALATIONS.map((rule) => rule.rule).join('\n')
    expect(rules).toContain('llamadme')
    expect(rules).toContain('collaboration')
  })

  it('answers a recall that says they agreed to come back later', () => {
    expect(BASE_BEHAVIOUR.join('\n')).toContain('no tengo constancia')
  })
})

describe('an offer is not a misstated visit (29 Nov 2026)', () => {
  const theirs = new Set(['17:30', '12:00', '11:45'])

  it('reads "te propongo" as an offer', () => {
    expect(misstatedVisitTime('Tu cita del miércoles 2 a las 12:00: te propongo el jueves 3 a las 12:30 o el miércoles 9 a las 12:00.', new Set(), theirs)).toBeNull()
  })

  it('does not count the times offered in this reply', () => {
    expect(misstatedVisitTime('Tu cita del miércoles 2 a las 12:00 puede pasar al jueves 3 a las 12:30.', new Set(['12:30']), theirs)).toBeNull()
  })

  it('still catches a visit given a time the diary does not have', () => {
    expect(misstatedVisitTime('Tu cita es el martes 1 a las 18:00.', new Set(), theirs)).toContain('18:00')
  })
})
