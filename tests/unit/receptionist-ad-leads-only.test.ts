import { describe, expect, it, vi } from 'vitest'
import { answersLeadOnItsOwn } from '../../utils/receptionistLeadOrigin'

vi.mock('~/server/utils/requireGrowth', () => ({ hasReceptionist: () => true }))
const { toConfig } = await import('../../server/utils/receptionist')

// "Solo leads de anuncios" (receptionist_config.ad_leads_only): the
// receptionist answers on its own only people who came from an ad.
const stranger = { channel: 'whatsapp', source: 'WhatsApp', externalSource: 'whatsapp', campaign: null, ad: null }
const leadForm = { channel: 'facebook', source: 'Meta Ads · Vilanova 35+', externalSource: 'facebook', campaign: 'Primera visita', ad: null }
const clickToWhatsApp = { channel: 'whatsapp', source: 'WhatsApp', externalSource: 'whatsapp', campaign: null, ad: 'Anuncio espalda' }

describe('answersLeadOnItsOwn', () => {
  it('answers every lead when the clinic did not narrow it', () => {
    expect(answersLeadOnItsOwn(false, stranger)).toBe(true)
    expect(answersLeadOnItsOwn(false, leadForm)).toBe(true)
  })

  it('with ads only, answers a Facebook lead form and a click-to-WhatsApp ad', () => {
    expect(answersLeadOnItsOwn(true, leadForm)).toBe(true)
    expect(answersLeadOnItsOwn(true, clickToWhatsApp)).toBe(true)
  })

  it('with ads only, leaves somebody who simply wrote to the number to the team', () => {
    expect(answersLeadOnItsOwn(true, stranger)).toBe(false)
  })
})

describe('toConfig', () => {
  it('answers every lead unless the clinic chose ads only', () => {
    expect(toConfig(null).adLeadsOnly).toBe(false)
    expect(toConfig({ account_id: 'a', ad_leads_only: true } as never).adLeadsOnly).toBe(true)
  })
})
