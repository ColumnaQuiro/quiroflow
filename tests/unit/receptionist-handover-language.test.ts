import { describe, expect, it } from 'vitest'
import { campaignNeedsNoAnswer, campaignReplyIsPlainBooking } from '../../utils/receptionistAutoReply'
import { handedOverReply, HANDED_OVER_REPLY, voiceNoteReply, VOICE_NOTE_REPLY } from '../../utils/receptionistFollowThrough'
import { withTeamBackOn, type TeamBackOn } from '../../utils/receptionistHandover'
import { theirLanguage } from '../../utils/receptionistLanguageCheck'

// 6 Dec 2026, 22:13: a patient answered the Christmas campaign in English --
// "Can I book an appointment for Monday (December 7)?" -- and was told, in
// Spanish, "Se lo paso a mi compañera y te contesta mañana", while a colleague
// got a task saying the receptionist "does not know what the campaign offers".
// They had asked for nothing the campaign offered.

const tomorrow: TeamBackOn = { date: '2026-12-07', spanish: 'mañana', english: 'tomorrow' }

describe('The fixed hand-over words, in their language', () => {
  it('stays Spanish when they write in Spanish, or when it cannot be told', () => {
    expect(handedOverReply('es')).toBe(HANDED_OVER_REPLY)
    expect(handedOverReply(null)).toBe(HANDED_OVER_REPLY)
    expect(voiceNoteReply(null)).toBe(VOICE_NOTE_REPLY)
  })

  it('goes out in English to someone writing in English', () => {
    const language = theirLanguage(['Hi. \n\nCan I book an appointment for Monday (December 7)?'])
    expect(language).toBe('en')
    const text = withTeamBackOn(handedOverReply(language), tomorrow, 'en')
    expect(text).toBe("I'm passing this on to my colleague, who will answer you tomorrow.")
    expect(text).not.toMatch(/compañera|mañana/)
  })

  it('says the day the team is back in Spanish, as before', () => {
    expect(withTeamBackOn(handedOverReply('es'), tomorrow, 'es')).toBe('Se lo paso a mi compañera y te contesta mañana.')
  })

  it('answers an unheard voice note in English too', () => {
    const text = withTeamBackOn(voiceNoteReply('en'), tomorrow, 'en')
    expect(text).toContain("I can't listen to voice notes")
    expect(text).toContain('tomorrow')
  })
})

describe('A plain booking request after a campaign', () => {
  it('is answered like any other, not handed over', () => {
    expect(campaignReplyIsPlainBooking(['Hi. \n\nCan I book an appointment for Monday (December 7)?'])).toBe(true)
    expect(campaignReplyIsPlainBooking(['Hola, ¿me das cita para el jueves por la tarde?'])).toBe(true)
    expect(campaignReplyIsPlainBooking(['Quería reservar la semana que viene', 'el lunes a las 10'])).toBe(true)
  })

  it('still goes to a person when it is about what the campaign offers', () => {
    expect(campaignReplyIsPlainBooking(['Tarjeta Digital'])).toBe(false)
    expect(campaignReplyIsPlainBooking(['es para mi hijo, ¿qué tardes tenéis?'])).toBe(false)
    expect(campaignReplyIsPlainBooking(['Quiero reservar el chequeo de regalo'])).toBe(false)
    expect(campaignReplyIsPlainBooking(['¿Cuánto cuesta la cita?'])).toBe(false)
    expect(campaignReplyIsPlainBooking(['Can I book one for my wife?'])).toBe(false)
    expect(campaignReplyIsPlainBooking(['Una cita por 30€?'])).toBe(false)
  })

  it('still goes to a person when it asks for nothing at all', () => {
    expect(campaignReplyIsPlainBooking(['Me interesa'])).toBe(false)
    expect(campaignReplyIsPlainBooking(['Sí'])).toBe(false)
  })

  it('does not turn a "No gracias" into a booking', () => {
    expect(campaignNeedsNoAnswer(['No gracias'])).toBe(true)
    expect(campaignReplyIsPlainBooking(['No gracias'])).toBe(false)
  })
})
