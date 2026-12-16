import { describe, expect, it } from 'vitest'
import { lateAcceptTime } from '../../utils/earlierVisitOffer'
import { withOfferLead, withoutSelfCorrection } from '../../utils/receptionistOffers'
import { tidyOffer } from '../../utils/receptionistStyle'
import { colleaguePromise } from '../../utils/receptionistFollowThrough'
import { askedTimes, declinesForDistanceOrMoney } from '../../utils/receptionistAskedTimes'
import { closesWithWriteToUs, noTimeSuits, rejectedTimesOfferedAgain } from '../../utils/receptionistRepeatOffer'
import { answersTimesAPersonProposed, onlyAcknowledgesAPerson, teamPersonalChat, vendorPitch, type WordedMessage } from '../../utils/receptionistAutoReply'
import { agreedDayOutsideWindow } from '../../utils/receptionistConversion'
import { unbookedClaimNote } from '../../utils/receptionistHistory'
import { pausedMessageDue } from '../../utils/receptionistPausedUnanswered'
import { asksWhyCancelledStage } from '../../server/utils/cancellationReasons'

// What the review of 13 and 14 Dec 2026 found, with invented people:
// a late "Sí, adelantar" told the time was gone while it was free; an offer
// naming its price twice and a sentence about the visit taken as a promise;
// "a eso de las 6" and "a la misma hora" not read; times turned down offered
// again; tasks for a "Sii" or for what the desk had already booked; offers
// opening with "Corrijo"; a report visit cancelled with no question; days to
// write on past WhatsApp's window; drafts in the owner's own chats and in
// answers to times he proposed; insisting after "me pilla lejos"; "I have
// passed it to her" with no task; "no veo ninguna cita" to someone who had
// just tapped a time; "ninguna me cuadra" closed with "escríbenos"; and a
// paused conversation's message that nobody answered.

const msg = (direction: 'inbound' | 'outbound', body: string, createdAt: string, by: 'person' | 'ai' | 'auto' = 'person'): WordedMessage => ({
  direction,
  body,
  createdAt,
  sentByAi: direction === 'outbound' && by === 'ai',
  automated: direction === 'outbound' && by === 'auto',
})

describe('a late "Sí, adelantar" (lateAcceptTime)', () => {
  const visit = { status: 'booked', starts_at: '2026-12-21T15:30:00Z', ends_at: '2026-12-21T16:30:00Z' }
  const row = { status: 'waiting', last_offered_starts_at: '2026-12-14T16:45:00Z', last_offered_visit_at: '2026-12-21T15:30:00Z' }

  it('tries the time last offered again, an hour after the offer lapsed', () => {
    expect(lateAcceptTime(row, visit, new Date('2026-12-14T09:56:00Z'))).toEqual({ startsAt: '2026-12-14T16:45:00.000Z', endsAt: '2026-12-14T17:45:00.000Z' })
  })

  it('not once the visit has moved, the offer was declined, or the time is too close', () => {
    expect(lateAcceptTime(row, { ...visit, starts_at: '2026-12-22T15:30:00Z' }, new Date('2026-12-14T09:56:00Z'))).toBeNull()
    expect(lateAcceptTime({ ...row, status: 'declined' }, visit, new Date('2026-12-14T09:56:00Z'))).toBeNull()
    expect(lateAcceptTime(row, visit, new Date('2026-12-14T15:00:00Z'))).toBeNull()
    expect(lateAcceptTime({ ...row, last_offered_starts_at: null }, visit, new Date('2026-12-14T09:56:00Z'))).toBeNull()
  })
})

describe('the offer as it goes out', () => {
  it('does not say the price twice (withOfferLead)', () => {
    const lead = 'Tenemos huecos esta semana para tu primera visita, que es la oferta de 50 €.'
    const reply = 'Tu primera visita, con la oferta de 50 €, puede ser el martes 15 de diciembre a las 12:45 con Lidia, o el jueves 17 a las 16:30 con Bruno. ¿Cuál te viene mejor?'
    expect(withOfferLead(lead, reply)).toBe(reply)
    expect(withOfferLead('Hola, Iker. Siento lo de la espalda.', reply)).toBe(`Hola, Iker. Siento lo de la espalda.\n\n${reply}`)
  })

  it('asks which time once (tidyOffer)', () => {
    const out = tidyOffer('Tengo el martes 15 a las 12:45 o el jueves 17 a las 16:30. ¿Cuál te viene mejor? Cuéntame cuál prefieres.')
    expect(out).toContain('¿Cuál te viene mejor?')
    expect(out).not.toContain('Cuéntame cuál prefieres')
  })

  it('drops an opening "Corrijo" or "la oferta anterior no era correcta" (withoutSelfCorrection)', () => {
    expect(withoutSelfCorrection('Corrijo lo anterior: los dos huecos son con Lidia, no con Bruno. Tengo el martes 15 a las 12:45 o el jueves 17 a las 16:30.')).toBe('Tengo el martes 15 a las 12:45 o el jueves 17 a las 16:30.')
    expect(withoutSelfCorrection('Disculpa, la oferta anterior no era correcta: el lunes 21 ya tienes cita a las 19:00. Las opciones que te puedo dar son el martes 15 a las 19:00 o el martes 22 a las 18:30.')).toBe('Las opciones que te puedo dar son el martes 15 a las 19:00 o el martes 22 a las 18:30.')
    const plain = 'Tengo el martes 15 a las 12:45. ¿Te viene bien?'
    expect(withoutSelfCorrection(plain)).toBe(plain)
  })
})

describe('what a person is told to do (colleaguePromise)', () => {
  it('is not what the chiropractor does at the visit itself', () => {
    expect(colleaguePromise('Mi compañera la quiropráctica verá en la visita lo que te pasa con la espalda y el cuello.')).toBeNull()
    expect(colleaguePromise('En la primera visita mi compañera te explicará el plan.')).toBeNull()
  })

  it('still is a promise to write, even in a sentence about the visit', () => {
    expect(colleaguePromise('Mi compañera te escribirá para confirmar la hora de la visita.')).not.toBeNull()
  })

  it('is "I have passed it to her, she will write" in English, and "he pasado tu propuesta" in Spanish', () => {
    expect(colleaguePromise('Changing it is for my colleague, so I have passed your request for a later time that day to her, and she will write to you shortly.')).not.toBeNull()
    expect(colleaguePromise('He pasado tu propuesta a mi compañera.')).not.toBeNull()
    expect(colleaguePromise('Your visit is on Friday 18 at 11:30.')).toBeNull()
  })
})

describe('the times they ask for (askedTimes)', () => {
  const today = '2026-12-14'

  it('reads "a eso de las 6 de la tarde", not the time of their other plans', () => {
    const asked = askedTimes(['Buenas tardes, ¿me puedes cambiar la cita del miércoles para más tarde, como a eso de las 6 de la tarde? Es que a las 3:30 tengo una reunión en el colegio de la niña'], today)
    expect(asked).toEqual([{ dates: ['2026-12-16'], times: ['18:00'] }])
  })

  it('reads "a la misma hora" as the time of the visit being moved', () => {
    expect(askedTimes(['El jueves no puedo. Si puedes el viernes a la misma hora'], today, { sameTimeAs: '19:00' })).toEqual([{ dates: ['2026-12-18'], times: ['19:00'] }])
    expect(askedTimes(['Si puedes el viernes a la misma hora'], today)).toEqual([])
  })
})

describe('times turned down, offered again (rejectedTimesOfferedAgain)', () => {
  const last = 'El martes 22 de diciembre tengo libre a las 12:30 y a las 13:00. ¿Cuál te viene mejor?'

  it('finds one offered again after "ninguna"', () => {
    expect(rejectedTimesOfferedAgain([{ date: '2026-12-23', time: '17:00' }, { date: '2026-12-22', time: '12:30' }], last, 'Ninguna, por favor cancela la cita')).toEqual([{ date: '2026-12-22', time: '12:30' }])
  })

  it('not when they did not turn them down, or the times are new', () => {
    expect(rejectedTimesOfferedAgain([{ date: '2026-12-22', time: '12:30' }], last, '¿Y a las 12:30 sigue libre?')).toEqual([])
    expect(rejectedTimesOfferedAgain([{ date: '2026-12-23', time: '17:00' }], last, 'Ninguna')).toEqual([])
  })
})

describe('tasks nobody needs', () => {
  it('"Sii" to a person\'s question with no time wants no answer (onlyAcknowledgesAPerson)', () => {
    expect(onlyAcknowledgesAPerson([
      msg('outbound', '¿Podrías completar el formulario por favor?', '2026-12-14T18:36:00Z'),
      msg('inbound', 'Sii', '2026-12-14T19:05:00Z'),
    ])).toBe(true)
    expect(onlyAcknowledgesAPerson([
      msg('outbound', 'Te espero el jueves', '2026-12-14T12:00:00Z', 'ai'),
      msg('inbound', 'Thanks', '2026-12-14T12:05:00Z'),
    ])).toBe(false)
  })

  it('a yes to a time a person proposed still needs somebody to book it', () => {
    expect(onlyAcknowledgesAPerson([
      msg('outbound', 'Yes, Wednesday at 16:00 and 16:30', '2026-12-14T12:59:00Z'),
      msg('inbound', 'That works!', '2026-12-14T13:00:00Z'),
    ])).toBe(false)
  })
})

describe('a report visit cancelled is asked about (asksWhyCancelledStage)', () => {
  it('asks for first visits and the report visit, not for adjustments', () => {
    expect(asksWhyCancelledStage('first_visit')).toBe(true)
    expect(asksWhyCancelledStage('first_visit_offer')).toBe(true)
    expect(asksWhyCancelledStage('report')).toBe(true)
    expect(asksWhyCancelledStage('adjustment')).toBe(false)
    expect(asksWhyCancelledStage(null)).toBe(false)
  })
})

describe('a day to write on past WhatsApp\'s window (agreedDayOutsideWindow)', () => {
  const now = new Date('2026-12-14T13:30:00Z')
  it('the next morning is inside it; two days on is not; the app has no window', () => {
    expect(agreedDayOutsideWindow(new Date('2026-12-15T08:30:00Z'), now, 'whatsapp')).toBe(false)
    expect(agreedDayOutsideWindow(new Date('2026-12-16T08:30:00Z'), now, 'whatsapp')).toBe(true)
    expect(agreedDayOutsideWindow(new Date('2026-12-16T08:30:00Z'), now, 'instagram')).toBe(true)
    expect(agreedDayOutsideWindow(new Date('2026-12-16T08:30:00Z'), now, 'app')).toBe(false)
  })
})

describe('conversations that are not the receptionist\'s to draft in', () => {
  it('an answer to times a person proposed (answersTimesAPersonProposed)', () => {
    expect(answersTimesAPersonProposed([
      msg('outbound', 'esta tarde a las 18h?', '2026-12-14T09:56:00Z'),
      msg('inbound', 'Vale.gravias', '2026-12-14T10:20:00Z'),
    ])).toBe(true)
    expect(answersTimesAPersonProposed([
      msg('outbound', 'El lunes 21 no es posible, puede ser martes 22 o miércoles 23 mañana y tarde también', '2026-12-14T11:13:00Z'),
      msg('inbound', 'Tendría que ser el miércoles 23 por la tarde', '2026-12-14T11:44:00Z'),
    ])).toBe(false)
  })

  it('a personal chat of somebody in the team (teamPersonalChat)', () => {
    expect(teamPersonalChat([
      msg('outbound', 'estoy con las automatizaciones, desconecto un rato 😘😘', '2026-12-14T11:15:00Z'),
      msg('inbound', 'https://example.com/v/abc', '2026-12-14T15:06:00Z'),
    ])).toBe(true)
    expect(teamPersonalChat([msg('outbound', 'Te esperamos el martes a las 18:00', '2026-12-14T11:15:00Z')])).toBe(false)
  })

  it('somebody selling to the clinic (vendorPitch)', () => {
    expect(vendorPitch(['Hola! Somos una agencia de marketing y queremos proponeros una colaboración para conseguir más pacientes'])).toBe(true)
    expect(vendorPitch(['Hola, vi vuestro anuncio, tengo dolor de espalda, ¿cuánto cuesta la primera visita?'])).toBe(false)
  })
})

describe('a no for the distance or the money (declinesForDistanceOrMoney)', () => {
  it('reads both, and not a question', () => {
    expect(declinesForDistanceOrMoney('Hola me pilla muy lejos')).toBe('distance')
    expect(declinesForDistanceOrMoney('De momento no voy a hacer el tratamiento, no me lo puedo permitir económicamente')).toBe('money')
    expect(declinesForDistanceOrMoney('Me pilla lejos, ¿tenéis otra consulta?')).toBeNull()
    expect(declinesForDistanceOrMoney('Vale, el martes me va bien')).toBeNull()
  })
})

describe('a time just tapped is not "no veo ninguna cita" (unbookedClaimNote)', () => {
  it('says the chosen time is held, and never that there is no visit', () => {
    const held = unbookedClaimNote('Te reservo el jueves 17 a las 17:00', { noVisits: true, held: { date: '2026-12-17', time: '17:00' } })
    expect(held).toContain('it is held for them')
    expect(held).not.toMatch(/you do not see any visit booked/)
    const offered = unbookedClaimNote('Te reservo el jueves 17 a las 17:00', { noVisits: true, chosenFromOffer: true })
    expect(offered).toContain('a time you offered them')
    expect(unbookedClaimNote('No la dejo reservada entonces', { noVisits: true })).toContain('you do not see any visit booked')
  })
})

describe('none of the times can suit them (noTimeSuits, closesWithWriteToUs)', () => {
  it('reads it, and the reply that closes the door', () => {
    expect(noTimeSuits('Ninguno me cuadra porque voy alternando mañanas y tardes')).toBe(true)
    expect(noTimeSuits('Con mis turnos rotativos no sé')).toBe(true)
    expect(noTimeSuits('El martes me cuadra')).toBe(false)
    expect(closesWithWriteToUs('Entendido. Escríbenos cuando quieras y te buscamos hueco.')).toBe(true)
    expect(closesWithWriteToUs('¿Qué días tendrás libres de mañana las próximas semanas?')).toBe(false)
  })
})

describe('a message in a paused conversation (pausedMessageDue)', () => {
  const now = new Date('2026-12-12T15:00:00Z')
  const asks = [msg('outbound', 'Hola, te escribimos de la clínica', '2026-12-12T10:00:00Z'), msg('inbound', '¿Tenéis algún descuento?', '2026-12-12T13:30:00Z')]

  it('becomes a task after an hour with nobody answering', () => {
    expect(pausedMessageDue(asks, null, now)).toBe(true)
  })

  it('not before the hour, not once a task exists, not for a thanks or once somebody wrote', () => {
    expect(pausedMessageDue(asks, null, new Date('2026-12-12T14:00:00Z'))).toBe(false)
    expect(pausedMessageDue(asks, '2026-12-12T14:31:00Z', now)).toBe(false)
    expect(pausedMessageDue([...asks.slice(0, 1), msg('inbound', 'Gracias', '2026-12-12T13:30:00Z')], null, now)).toBe(false)
    expect(pausedMessageDue([...asks, msg('outbound', 'Sí, el 10 %', '2026-12-12T13:40:00Z')], null, now)).toBe(false)
  })
})
