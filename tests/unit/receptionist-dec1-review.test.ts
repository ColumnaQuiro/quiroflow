import { describe, expect, it, vi } from 'vitest'
import { handoverStillOpen, offersPastTimeToday, type ConversationMessage } from '../../utils/receptionistAutoReply'
vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))

// What the 21 Nov - 1 Dec review of the receptionist found in code, across
// the three clinics it answers for. People in comments are described, never
// named.

const tz = 'Europe/Madrid'

describe('A patient running late is told their visit stands', () => {
  // 23 Nov 2026, 17:37: "voy a llegar un poquito tarde", answered "Tu cita de
  // hoy, lunes 23 de noviembre a las 17:30, sigue en pie" -- held back as a
  // past time offered, the patient left unanswered and the desk told the
  // receptionist had offered a time already gone.
  const now = new Date('2026-11-23T16:37:00Z') // 17:37 in Madrid
  const reply = 'Tu cita de hoy, lunes 23 de noviembre a las 17:30, con Marion, sigue en pie.'

  it('was held without their visits', () => {
    expect(offersPastTimeToday(reply, now, tz)).toBe(true)
  })

  it('goes out when 17:30 is their own visit today', () => {
    expect(offersPastTimeToday(reply, now, tz, ['17:30'])).toBe(false)
  })

  it('still holds another past time next to it', () => {
    expect(offersPastTimeToday('Hoy a las 17:30 tienes tu cita; también tengo hoy a las 16:00.', now, tz, ['17:30'])).toBe(true)
  })

  it('reads 9:30 and 09:30 as the same visit', () => {
    expect(offersPastTimeToday('Tu cita de hoy a las 9:30 sigue en pie.', new Date('2026-11-23T09:00:00Z'), tz, ['09:30'])).toBe(false)
  })
})

describe('A handover that only waited on the patient', () => {
  const at = (iso: string) => `2026-12-01T${iso}:00Z`
  const them = (t: string): ConversationMessage => ({ direction: 'inbound', sentByAi: false, createdAt: at(t) })
  const person = (t: string): ConversationMessage => ({ direction: 'outbound', sentByAi: false, createdAt: at(t) })
  const ai = (t: string): ConversationMessage => ({ direction: 'outbound', sentByAi: true, createdAt: at(t) })
  const handedOverAt = at('13:45')

  // 1 Dec 2026: "¿te quito la cita del miércoles?" unanswered went to a
  // person; the patient then wrote "ponme el jueves a las 17:15" and waited
  // three and a half hours, and 17:15 was gone.
  it('ends when they write again', () => {
    expect(handoverStillOpen([ai('13:00'), them('14:18')], { handedOverAt, liftsOnReply: true })).toBe(false)
  })

  it('holds until they do', () => {
    expect(handoverStillOpen([them('12:59'), ai('13:00')], { handedOverAt, liftsOnReply: true })).toBe(true)
  })

  it('a symptom or a complaint stays a person\'s whatever they write', () => {
    expect(handoverStillOpen([ai('13:00'), them('14:18')], { handedOverAt, liftsOnReply: false })).toBe(true)
  })

  it('ends for either once a person has written', () => {
    expect(handoverStillOpen([person('14:00'), them('14:18')], { handedOverAt, liftsOnReply: false })).toBe(false)
  })

  it('is no handover without a time', () => {
    expect(handoverStillOpen([them('14:18')], { handedOverAt: null, liftsOnReply: false })).toBe(false)
  })
})

describe('Why a tool refused, kept in the trace', () => {
  it('tells a day off from a calendar that failed', async () => {
    const { toolErrorKind, traceToolUses } = await import('../../server/utils/receptionistTrace')
    expect(toolErrorKind('The calendar could not be read. Do not offer a time')).toBe('calendar_unreadable')
    expect(toolErrorKind('Natacha Felix works on Tuesday, Wednesday and Thursday. Nothing is free with them')).toBe('not_working')
    expect(toolErrorKind('That time has already passed. Offer another.')).toBe('past_time')
    expect(toolErrorKind('Their visit has already been changed or cancelled twice without them coming, so')).toBe('repeat_change')
    expect(toolErrorKind('Something new entirely')).toBe('other')
    // A kind, never the words: they can carry a name.
    const [use] = traceToolUses([{ name: 'book_appointment', ok: false, input: {}, error: 'For Lucía, "X" is not a type you can offer. Use one of: A' }])
    expect(use).toEqual({ name: 'book_appointment', ok: false, error: 'type_refused', input: {} })
    expect(traceToolUses([{ name: 'find_free_times', ok: true, input: {} }])[0]).not.toHaveProperty('error')
  })
})

describe('Buttons speak the reply\'s language', () => {
  it('Spanish words get Spanish buttons whatever the record says', async () => {
    const { replyChoices } = await import('../../server/utils/receptionistSend')
    const run = { choices: 'cancellation_reason' as const, offeredSlots: [] }
    const es = replyChoices(run, 'en', 'Siento que no puedas venir. ¿Me cuentas por qué no puedes venir a tu cita?')
    const en = replyChoices(run, 'es', 'Sorry you cannot make it. Could you tell me why you cannot come to your visit?')
    expect(es?.button).not.toEqual(en?.button)
    expect(replyChoices(run, 'en', 'Siento que no puedas venir. ¿Me cuentas por qué no puedes venir a tu cita?')).toEqual(replyChoices(run, 'es'))
  })
})

describe('Someone new in pain is booked, the chiropractor told', async () => {
  // 21 Nov - 1 Dec 2026: of seven new people who wrote in pain asking to come
  // ("lumbalgia terrible, la cita más cercana"), one was booked. The clinic
  // owner's decision on 1 Dec: book them; only warning signs wait.
  const { BASE_ESCALATIONS, NEW_PERSON_IN_PAIN, escalationSection } = await import('../../utils/receptionistBaseRules')

  it('books pain however bad, over any rule that would hand it over', () => {
    expect(NEW_PERSON_IN_PAIN).toContain('however strong, recent, long-standing or fast it is getting worse')
    expect(NEW_PERSON_IN_PAIN).toContain('This overrides any rule above or among the clinic\'s own')
    expect(NEW_PERSON_IN_PAIN).toContain('note_for_chiropractor')
    expect(NEW_PERSON_IN_PAIN).toContain('never send them to A&E')
  })

  it('still hands warning signs over, in anyone', () => {
    for (const sign of ['tingling', 'numbness between the legs', 'chest pain', 'fever', 'fracture', 'sudden very severe headache']) expect(BASE_ESCALATIONS[0]!.rule).toContain(sign)
    // Worse pain in someone already under care still goes to the chiropractor.
    expect(BASE_ESCALATIONS[0]!.rule).toContain('in someone already coming to the clinic, new or worsening symptoms')
  })

  it('comes after the clinic\'s own rules, so it is the last word on them', () => {
    const section = escalationSection([{ rule: 'Si el motivo no aparece en la lista o tienes dudas', action: 'pásalo a un quiropráctico' }], true)
    expect(section.indexOf('# Someone new who is in pain')).toBeGreaterThan(section.indexOf('Si el motivo no aparece'))
  })

  it('offers the note to the booking tool', async () => {
    const { BOOK_APPOINTMENT } = await import('../../server/utils/receptionistBooking')
    expect(JSON.stringify(BOOK_APPOINTMENT.input_schema)).toContain('note_for_chiropractor')
  })
})
