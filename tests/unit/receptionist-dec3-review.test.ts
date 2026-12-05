import { describe, expect, it } from 'vitest'
import { chosenOfferedTime } from '../../utils/receptionistFollowThrough'
import { matchAcceptedSlot, withOfferLead, withoutRestartedParagraphs } from '../../utils/receptionistOffers'
import { answeringAPersonUntil, autoReplyHeldBack, campaignNeedsNoAnswer, personActiveUntil, writesFromTheTeam } from '../../utils/receptionistAutoReply'
import { BASE_BEHAVIOUR } from '../../utils/receptionistBaseRules'
import { WAITLIST_SECTION } from '../../utils/receptionistHistory'

// What the daily review of 3 Dec 2026 found, decided in code.

describe('a day named to say it does not suit is not a choice', () => {
  const offer = 'Tu cita queda cancelada. ¿Te va bien el jueves 10 a las 17:00 o el lunes 14 a las 17:00?'

  it('does not book the Monday for "El lunes tengo cita ya"', () => {
    expect(chosenOfferedTime(offer, 'El lunes tengo cita ya')).toBeNull()
    expect(chosenOfferedTime(offer, 'el lunes ya tengo otra')).toBeNull()
    expect(chosenOfferedTime(offer, 'el jueves imposible')).toBeNull()
    expect(chosenOfferedTime(offer, 'el lunes trabajo')).toBeNull()
  })

  it('still books a plain choice', () => {
    expect(chosenOfferedTime(offer, 'el lunes perfecto')?.dayOfMonth).toBe(14)
    expect(chosenOfferedTime(offer, 'El jueves')?.dayOfMonth).toBe(10)
  })

  it('applies to the saved offer the code books from', () => {
    const slots = [
      { date: '2026-12-10', time: '17:00', practitionerId: 'p', practitionerName: 'Matteo' },
      { date: '2026-12-14', time: '17:00', practitionerId: 'p', practitionerName: 'Matteo' },
    ] as any[]
    expect(matchAcceptedSlot(slots, ['El lunes tengo cita ya'])).toBeNull()
    expect(matchAcceptedSlot(slots, ['el lunes perfecto'])?.date).toBe('2026-12-14')
  })
})

describe('an answer to a message a person from the clinic wrote is theirs', () => {
  const at = (hm: string) => `2026-12-03T${hm}:00.000Z`
  const colleague = { direction: 'outbound', sentByAi: false, createdAt: at('15:21') }
  const answer = { direction: 'inbound', sentByAi: false, createdAt: at('18:01') }

  it('holds the receptionist while the answer is fresh, though the colleague wrote hours earlier', () => {
    expect(autoReplyHeldBack([colleague, answer], new Date(at('18:02')))).toBe('person')
    expect(answeringAPersonUntil([colleague, answer], new Date(at('18:02')))?.toISOString()).toBe(at('20:01'))
    expect(personActiveUntil([colleague, answer], new Date(at('18:02')))?.toISOString()).toBe(at('20:01'))
  })

  it('lets go once the answer has waited two hours, so a resumed reply is not held again', () => {
    expect(autoReplyHeldBack([colleague, answer], new Date(at('20:02')))).toBeNull()
  })

  it('does not hold when the last thing sent was the receptionist or a reminder', () => {
    const ai = { direction: 'outbound', sentByAi: true, createdAt: at('16:00') }
    const reminder = { direction: 'outbound', sentByAi: false, automated: true, createdAt: at('16:00') }
    expect(autoReplyHeldBack([colleague, ai, answer], new Date(at('18:02')))).toBeNull()
    expect(autoReplyHeldBack([colleague, reminder, answer], new Date(at('18:02')))).toBeNull()
  })

  it('does not hold an answer to a message more than a day old', () => {
    const old = { direction: 'outbound', sentByAi: false, createdAt: '2026-12-02T10:00:00.000Z' }
    expect(autoReplyHeldBack([old, answer], new Date(at('18:02')))).toBeNull()
  })
})

describe('a visit the receptionist cannot see is never denied', () => {
  it('is a rule every clinic has', () => {
    expect(BASE_BEHAVIOUR.some((r) => r.includes('never tell them they have none'))).toBe(true)
  })
})

describe('somebody of the team writing from their own record is not answered', () => {
  const team = [{ fullName: 'Marion Lefèvre DC', userId: 'u1' }, { fullName: 'Matteo Ledda', userId: 'u2' }]
  it('matches the same login, or the same first name and surname', () => {
    expect(writesFromTheTeam({ firstName: 'Marion', lastName: 'Lefevre', userId: null }, team)).toBe(true)
    expect(writesFromTheTeam({ firstName: 'X', lastName: 'Y', userId: 'u2' }, team)).toBe(true)
    expect(writesFromTheTeam({ firstName: 'Matteo', lastName: 'Ledda', userId: null }, team)).toBe(true)
  })
  it('does not take a patient who only shares a first name', () => {
    expect(writesFromTheTeam({ firstName: 'Marion', lastName: null, userId: null }, team)).toBe(false)
    expect(writesFromTheTeam({ firstName: 'Marion', lastName: 'Garcia', userId: null }, team)).toBe(false)
  })
})

describe('a draft for "Vale, gracias" is not a message waiting for an answer', () => {
  it('reads courtesy as needing no answer', () => {
    expect(campaignNeedsNoAnswer(['Vale,   Gracias !'])).toBe(true)
    expect(campaignNeedsNoAnswer(['vale gracias', '👍'])).toBe(true)
    expect(campaignNeedsNoAnswer(['Vale, ¿y el jueves?'])).toBe(false)
  })
})

describe('a reply with offered times keeps its opening and does not start over', () => {
  it('keeps the lead\'s greeting when both the lead and the reply name the times', () => {
    const lead = 'Hola, José Antonio. Ahora mismo tenemos una oferta para la primera visita. Te propongo el jueves 10 a las 17:00 o el viernes 11 a las 15:00.'
    const reply = 'Ambas citas son con Matteo, el quiropráctico. ¿Cuál prefieres, el jueves 10 a las 17:00 o el viernes 11 a las 15:00?'
    expect(withOfferLead(lead, reply)).toBe(`Hola, José Antonio. Ahora mismo tenemos una oferta para la primera visita.\n\n${reply}`)
  })

  it('drops a paragraph a later one starts over', () => {
    const text = 'Lo siento, esta vez no podrás venir. Elige una de estas dos horas con Matteo:\n\nLo siento, esta vez no podrás venir. Tu cita del jueves 3 de diciembre a las 17:00 queda cancelada. Puedes elegir entre estas dos horas con Matteo:\n\n¿Cuál te viene mejor?'
    expect(withoutRestartedParagraphs(text)).toBe('Lo siento, esta vez no podrás venir. Tu cita del jueves 3 de diciembre a las 17:00 queda cancelada. Puedes elegir entre estas dos horas con Matteo:\n\n¿Cuál te viene mejor?')
  })

  it('leaves a reply that does not repeat itself as it is', () => {
    const text = 'Hola, Ana.\n\nTengo el lunes 14 a las 9:30 o el miércoles 16 a las 9:00. ¿Cuál te viene mejor?'
    expect(withoutRestartedParagraphs(text)).toBe(text)
  })
})

describe('the waiting list comes with the nearest free times', () => {
  it('says so in the waiting-list section', () => {
    expect(WAITLIST_SECTION).toContain('never instead of them')
  })
})
