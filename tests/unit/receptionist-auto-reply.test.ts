import { describe, it, expect } from 'vitest'
import {
  MAX_AUTO_REPLIES_PER_DAY,
  autoReplyHeldBack,
  autoReplyNow,
  clinicOpenAt,
  isNoReply,
  isNoReplyMessage,
  personRepliedSince,
  stillTyping,
  TYPING_PAUSE_SECONDS,
  type ConversationMessage,
} from '../../utils/receptionistAutoReply'
import { buildPatientReplyPrompt, type PatientPromptConfig } from '../../utils/patientReplyPrompt'
import { receptionistPromptText } from '../../utils/receptionistPrompt'

// When the AI receptionist answers on its own rather than drafting: the
// clinic's two switches against its opening hours, and what holds it back in
// a conversation (a person in it, the day's limit, an open handover).

const hours = { mon: [['09:00', '14:00'], ['16:00', '20:00']], tue: [['09:00', '20:00']], wed: [], thu: [], fri: [['09:00', '14:00']], sat: [], sun: [] } as Record<string, [string, string][]>

describe('Receptionist auto-reply', () => {
  it("reads opening hours on the clinic's own clock", () => {
    // Monday 12 Oct 2026, 10:00 in Madrid (08:00Z).
    expect(clinicOpenAt(new Date('2026-10-12T08:00:00Z'), 'Europe/Madrid', hours)).toBe(true)
    // The lunch gap, 15:00 Madrid.
    expect(clinicOpenAt(new Date('2026-10-12T13:00:00Z'), 'Europe/Madrid', hours)).toBe(false)
    // 21:30 Monday Madrid is 19:30Z: closed, though 19:30 would be open.
    expect(clinicOpenAt(new Date('2026-10-12T19:30:00Z'), 'Europe/Madrid', hours)).toBe(false)
    // 23:30Z Monday is already Tuesday 01:30 in Madrid.
    expect(clinicOpenAt(new Date('2026-10-12T23:30:00Z'), 'Europe/Madrid', hours)).toBe(false)
    expect(clinicOpenAt(new Date('2026-10-12T08:00:00Z'), 'Europe/Madrid', null)).toBeNull()
    expect(clinicOpenAt(new Date('2026-10-12T08:00:00Z'), 'Europe/Madrid', { mon: [] })).toBeNull()
  })

  it('answers by the switches: outside hours, during hours, or neither', () => {
    expect(autoReplyNow({ afterHours: true, answerDuringHours: false }, false)).toBe(true)
    expect(autoReplyNow({ afterHours: true, answerDuringHours: false }, true)).toBe(false)
    expect(autoReplyNow({ afterHours: false, answerDuringHours: true }, true)).toBe(true)
    expect(autoReplyNow({ afterHours: false, answerDuringHours: false }, false)).toBe(false)
    // Hours unknown: read as open, so only "during hours" answers.
    expect(autoReplyNow({ afterHours: true, answerDuringHours: false }, null)).toBe(false)
    expect(autoReplyNow({ afterHours: false, answerDuringHours: true }, null)).toBe(true)
  })

  const now = new Date('2026-10-12T20:00:00Z')
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString()
  const msg = (direction: string, sentByAi: boolean, minutesAgo: number): ConversationMessage => ({ direction, sentByAi, createdAt: at(minutesAgo) })

  it('stays quiet while a person from the clinic is in the conversation', () => {
    expect(autoReplyHeldBack([msg('inbound', false, 5), msg('outbound', false, 30)], now)).toBe('person')
    // Their answer to what the person wrote 90 minutes ago is that person's
    // too (answeringAPersonUntil, 3 Dec 2026); once the receptionist has
    // spoken since, it is not.
    expect(autoReplyHeldBack([msg('outbound', false, 90), msg('inbound', false, 5)], now)).toBe('person')
    expect(autoReplyHeldBack([msg('outbound', false, 90), msg('outbound', true, 30), msg('inbound', false, 5)], now)).toBeNull()
    // Its own replies are not a person.
    expect(autoReplyHeldBack([msg('outbound', true, 2), msg('inbound', false, 1)], now)).toBeNull()
  })

  // The appointment reminder went out at 14:45, the patient tapped "Cambiar
  // cita" at 14:50, and the receptionist drafted instead of answering: it took
  // the automation's template for somebody at the desk.
  it('does not take an automated send for a person', () => {
    const reminder: ConversationMessage = { ...msg('outbound', false, 10), automated: true }
    expect(autoReplyHeldBack([reminder, msg('inbound', false, 5)], now)).toBeNull()
    expect(personRepliedSince([reminder], at(60))).toBe(false)
  })

  it('sends at most the day\'s limit in one conversation', () => {
    const sent = Array.from({ length: MAX_AUTO_REPLIES_PER_DAY }, (_, i) => msg('outbound', true, 60 * (i + 1)))
    expect(autoReplyHeldBack(sent, now)).toBe('limit')
    expect(autoReplyHeldBack(sent.slice(1), now)).toBeNull()
    // Yesterday's do not count.
    expect(autoReplyHeldBack(sent.map((m) => ({ ...m, createdAt: new Date(new Date(m.createdAt).getTime() - 24 * 3600_000).toISOString() })), now)).toBeNull()
  })

  it('takes a handover as picked up once a person has written since', () => {
    const handedOver = at(60)
    expect(personRepliedSince([msg('outbound', true, 59), msg('inbound', false, 30)], handedOver)).toBe(false)
    expect(personRepliedSince([msg('outbound', false, 10)], handedOver)).toBe(true)
  })
})


describe('A reply that is sent as it is', () => {
  const config: PatientPromptConfig = {
    personaName: 'Alba',
    toneLine: 'Courteous and brief.',
    languages: ['es'],
    knowledge: [],
    escalationRules: [{ rule: 'Quiere cancelar una cita', action: 'Pasar a una persona.' }],
    neverSays: '',
    slotsPerReply: 2,
    bookingWindowDays: 14,
  }
  const base = {
    facts: { firstName: 'Ana', upcoming: [], lastVisitAt: null, plan: null, outstandingCents: null },
    offeredTypes: [],
    calendar: { now: new Date('2026-10-12T20:00:00Z'), timeZone: 'Europe/Madrid', availability: null },
  }

  it('says nobody reads it first, and to hand over rather than guess', () => {
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, { ...base, sendsItself: true }))
    expect(prompt).toContain('# This reply is sent as it is')
    expect(prompt).toContain('call hand_over_to_colleague')
    expect(prompt).not.toContain('# This reply is a draft')
  })

  it('is still a draft for a person to read otherwise', () => {
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, base))
    expect(prompt).toContain('# This reply is a draft')
    expect(prompt).not.toContain('hand_over_to_colleague')
  })

  // Booking on its own: what it may say is held to what book_appointment did.
  it('books with book_appointment, and says booked only once it confirms', () => {
    const visits = [{ startsAt: '2026-10-20T08:00:00Z', typeName: 'Ajuste' }]
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, { ...base, bookedVisits: visits, sendsItself: true, canBook: true }))
    expect(prompt).toContain('call book_appointment with it')
    expect(prompt).toContain('unless book_appointment has just confirmed it in this reply')
    expect(prompt).toContain('move it with book_appointment (move_visit_on')
    expect(prompt).not.toContain('a colleague books it')
    // Cancels only through cancel_appointment, and says so only once it has.
    expect(prompt).toContain('cancel it straight away with cancel_appointment (visit_on = its current day and time)')
    expect(prompt).toContain('never that one is cancelled unless cancel_appointment has')
    expect(prompt).not.toContain('If they ask to cancel, say your colleague will take care of it.')
  })

  // A draft cannot cancel: a person reads it first, and cancels or not.
  it('leaves cancelling to a colleague when it only drafts', () => {
    const visits = [{ startsAt: '2026-10-20T08:00:00Z', typeName: 'Ajuste' }]
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, { ...base, bookedVisits: visits }))
    expect(prompt).not.toContain('cancel_appointment')
    expect(prompt).toContain('if they ask to cancel, say your colleague will take care of it')
  })

  // Offered "martes 20 a las 10:00 o miércoles 21 a las 16:00", "Miércoles 21"
  // can only be the 16:00: booked without asking again. Only a choice that
  // could be more than one time gets the confirming question.
  it('books an unambiguous pick at once, and confirms only when it could be more than one time', () => {
    const visits = [{ startsAt: '2026-10-20T08:00:00Z', typeName: 'Ajuste' }]
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, { ...base, bookedVisits: visits, sendsItself: true, canBook: true }))
    expect(prompt).toContain('Book or move only when there is no doubt which exact day and time they want')
    expect(prompt).toContain('"miércoles 21", "el 21" or "perdón, sí, el 21" mean 16:00 and you book it without asking again')
    expect(prompt).toContain('If it could be more than one time')
    // Both where it books and where it moves.
    expect(prompt.split('Book or move only when there is no doubt which exact day and time they want').length - 1).toBe(2)
  })

  it('hands an accepted time to a colleague when it cannot book', () => {
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, { ...base, sendsItself: true }))
    expect(prompt).toContain('a colleague books it')
    expect(prompt).not.toContain('call book_appointment')
  })
})

// "Sí, claro.", name, email, phone -- seconds apart. Answering the first would
// ask for what the next three are about to say.
describe('Waiting while they type', () => {
  const now = new Date('2026-10-12T16:15:30Z')
  it('holds a message under the pause, and answers once it has sat', () => {
    expect(stillTyping('2026-10-12T16:15:10Z', now)).toBe(true)
    expect(stillTyping(new Date(now.getTime() - TYPING_PAUSE_SECONDS * 1000).toISOString(), now)).toBe(false)
    expect(stillTyping('2026-10-12T16:10:00Z', now)).toBe(false)
    // A pause of 0 answers at once (the e2e specs).
    expect(stillTyping('2026-10-12T16:15:30Z', now, 0)).toBe(false)
  })
})

// Messages that want no answer: on its first day answering, 15 of 22 waiting
// conversations were "Confirmar" tapped on the reminder, each with a draft
// re-confirming the visit.
describe('Messages it leaves alone', () => {
  const phrases = ['Confirmar', 'Gracias', 'Ok', '👍']

  it('matches the whole message, whatever the case, accents or punctuation', () => {
    expect(isNoReplyMessage(['Confirmar'], phrases)).toBe(true)
    expect(isNoReplyMessage(['¡¡Gracias!!'], phrases)).toBe(true)
    expect(isNoReplyMessage(['OK.'], phrases)).toBe(true)
    expect(isNoReplyMessage(['👍'], phrases)).toBe(true)
    // Several since the clinic last wrote, all of them on the list.
    expect(isNoReplyMessage(['Confirmar', 'Gracias'], phrases)).toBe(true)
  })

  it('still answers anything more than that', () => {
    expect(isNoReplyMessage(['Gracias, ¿y el jueves?'], phrases)).toBe(false)
    expect(isNoReplyMessage(['Cambiar cita'], phrases)).toBe(false)
    expect(isNoReplyMessage(['Confirmar', 'Podemos hacerlo jueves 22?'], phrases)).toBe(false)
    expect(isNoReplyMessage([], phrases)).toBe(false)
    // A thanks needs no answer even for a clinic that emptied its list:
    // that is every clinic's, not a setting (31 Oct 2026). Anything else
    // off the list is still answered.
    expect(isNoReplyMessage(['Gracias'], [])).toBe(true)
    expect(isNoReplyMessage(['Confirmar'], [])).toBe(false)
  })

  // A lead picked a time, was asked "¿Te confirmo el martes 3 a las 10:00?",
  // said "Vale" and was left without the visit (20 Oct 2026).
  it('answers a listed phrase when our last message asked them something', () => {
    const list = [...phrases, 'Vale']
    const asked = { body: '¿Te confirmo entonces el martes 3 de noviembre a las 10:00?', automated: false }
    expect(isNoReplyMessage(['Vale'], list, asked)).toBe(false)
    expect(isNoReplyMessage(['Vale'], list, { body: 'Te queda reservado el martes 3.', automated: false })).toBe(true)
    // A reminder's "Confirmar" button is what the list is for, question or not.
    expect(isNoReplyMessage(['Confirmar'], list, { body: 'Te recordamos tu cita. ¿Vienes?', automated: true })).toBe(true)
    expect(isNoReplyMessage(['Vale'], list, null)).toBe(true)
  })

  it("reads the model's own decision to stay quiet", () => {
    expect(isNoReply('NO_REPLY')).toBe(true)
    expect(isNoReply('  NO_REPLY.')).toBe(true)
    expect(isNoReply('No_REPLY')).toBe(true)
    expect(isNoReply('Gracias a ti, ¡hasta el martes!')).toBe(false)
  })
})

