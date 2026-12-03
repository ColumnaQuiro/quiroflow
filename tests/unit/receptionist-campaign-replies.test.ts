import { describe, expect, it } from 'vitest'
import { campaignNeedsNoAnswer } from '../../utils/receptionistAutoReply'
import { answeringCampaign, campaignReason, CAMPAIGN_REPLY_DAYS, type CampaignTurn } from '../../utils/receptionistFollowThrough'
import { minorsSection, someoneTheyBringSection, type PromptType } from '../../utils/receptionistTypes'

// 1 Dec 2026: a patient answered a Christmas campaign ("regala un chequeo")
// with "Tarjeta Digital" and "es para mi hijo, ¿qué tardes tenéis?". The
// receptionist knew nothing of the campaign: it asked the son's name and age,
// asked her to confirm he was 60, then asked his mobile and priced the gift at
// the referral visit's 50 € -- three replies, no time offered -- and she wrote
// "no me interesa".

const now = new Date('2026-12-01T11:00:00Z')
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString()
const campaign = (minutesAgo: number): CampaignTurn => ({ direction: 'outbound', sentByAi: false, campaign: 'campana_navidad', createdAt: at(minutesAgo) })
const them = (minutesAgo: number): CampaignTurn => ({ direction: 'inbound', sentByAi: false, campaign: null, createdAt: at(minutesAgo) })
const ai = (minutesAgo: number): CampaignTurn => ({ direction: 'outbound', sentByAi: true, campaign: null, createdAt: at(minutesAgo) })
const person = (minutesAgo: number): CampaignTurn => ({ direction: 'outbound', sentByAi: false, campaign: null, createdAt: at(minutesAgo) })

describe('answeringCampaign', () => {
  it('takes a reply right after a campaign as answering it', () => {
    expect(answeringCampaign([campaign(10), them(8), them(7)], now)).toBe('campana_navidad')
  })

  it('still does after the receptionist has answered, as it did before this fix', () => {
    expect(answeringCampaign([campaign(10), them(8), ai(6), them(5)], now)).toBe('campana_navidad')
  })

  it('not once a person from the clinic has written since', () => {
    expect(answeringCampaign([campaign(10), them(8), person(6), them(5)], now)).toBeNull()
  })

  it('not once another send (a reminder) came after it', () => {
    expect(answeringCampaign([campaign(600), them(500), { direction: 'outbound', sentByAi: false, campaign: null, createdAt: at(60) }, them(5)], now)).toBeNull()
  })

  it('not when they have not written since', () => {
    expect(answeringCampaign([them(20), campaign(10)], now)).toBeNull()
  })

  it(`not ${CAMPAIGN_REPLY_DAYS} days on`, () => {
    expect(answeringCampaign([campaign((CAMPAIGN_REPLY_DAYS + 1) * 1440), them(5)], now)).toBeNull()
  })

  it('names the campaign for the colleague', () => {
    expect(campaignReason('campana_navidad')).toContain('«campana_navidad»')
  })
})

const first: PromptType = { name: 'Primera visita', durationMinutes: 60, stage: 'first_visit', bookableBy: 'all' }
const childFirst: PromptType = { name: 'Primera visita niño', durationMinutes: 45, stage: 'first_visit', bookableBy: 'all', forMinors: true }

describe('Asking about a son or daughter once', () => {
  const text = minorsSection({ forNewChild: [childFirst], forReturningChild: [], children: [], canBook: true, sendsItself: true, bringsSomeone: true })

  it('asks name, age and the mobile an adult needs in one message', () => {
    expect(text).toContain('ask everything you need in ONE message')
    expect(text).toContain('their age and, in case they are 18 or over, their mobile')
  })

  it('never asks them to confirm an age they gave', () => {
    expect(text).toContain('never ask them to confirm it')
  })

  it('offers times as soon as it knows who it is for', () => {
    expect(text).toContain('that same reply offers times')
  })

  it('does not ask for a mobile when nobody new can be booked by phone', () => {
    const plain = minorsSection({ forNewChild: [childFirst], forReturningChild: [], children: [], canBook: true, sendsItself: true })
    expect(plain).not.toContain('their mobile')
  })
})

describe('Someone new they bring', () => {
  it('shows times without waiting for the mobile', () => {
    const text = someoneTheyBringSection({ types: [first], referred: true, canBook: true, canGive: true, sendsItself: true })
    expect(text).toContain('only what you do not have yet')
    expect(text).toContain('the mobile is needed to book, not to show times')
  })
})

describe('A reply to a campaign that wants no answer', () => {
  // 1 Dec 2026: the Christmas campaign's "No gracias" button was answered
  // "Se lo paso a mi compañera" and became a task for the desk.
  it.each([
    ['No gracias'],
    ['No, gracias 🙏'],
    ['no me interesa'],
    ['De momento no, gracias'],
    ['Gracias y felices fiestas 🌟'],
    ['¡Felices fiestas!'],
    ['Muchas gracias'],
    ['Ha reaccionado con 👍🏻'],
  ])('%s is left alone', (text) => {
    expect(campaignNeedsNoAnswer([text])).toBe(true)
  })

  it.each([
    ['Tarjeta Digital'],
    ['Recoger en recepción'],
    ['No gracias, pero ¿hasta cuándo tengo el bono?'],
    ['Es para mi hijo. ¿Qué fechas tenéis libres por la tarde?'],
    ['Sí'],
    ['no puedo esta semana'],
  ])('%s still goes to a person', (text) => {
    expect(campaignNeedsNoAnswer([text])).toBe(false)
  })

  it('needs every message since to be one', () => {
    expect(campaignNeedsNoAnswer(['No gracias', 'Bueno, ¿qué incluye?'])).toBe(false)
    expect(campaignNeedsNoAnswer([])).toBe(false)
  })
})
