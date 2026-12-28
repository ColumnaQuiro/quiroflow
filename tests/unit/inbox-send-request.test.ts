import { describe, it, expect } from 'vitest'
import { inboxMediaSendRequest, inboxTextSendRequest } from '../../utils/inboxSendRequest'

// Where an Inbox reply goes, for the web Inbox and the staff app's.
const patient = { patientId: 'p1', phoneNumber: '+34600000001', externalContactId: null }
const unknownNumber = { patientId: null, phoneNumber: '+34600000002', externalContactId: null }
const instagramSender = { patientId: null, phoneNumber: null, externalContactId: 'ig-123' }
const lead = { patientId: null, phoneNumber: '+34600000003', externalContactId: 'ig-456', leadId: 'l1' }

// The body as it goes over the wire: JSON drops what is undefined.
const sent = (r: { url: string; body: Record<string, unknown> }) => ({ url: r.url, body: JSON.parse(JSON.stringify(r.body)) })

describe('inboxTextSendRequest', () => {
  it('sends WhatsApp to the patient, else to the bare number', () => {
    expect(sent(inboxTextSendRequest('whatsapp', patient, 'Hola'))).toEqual({ url: '/api/whatsapp/inbox-send', body: { patientId: 'p1', text: 'Hola' } })
    expect(sent(inboxTextSendRequest('whatsapp', unknownNumber, 'Hola'))).toEqual({ url: '/api/whatsapp/inbox-send', body: { phoneNumber: '+34600000002', text: 'Hola' } })
  })
  it('addresses a lead by the lead, not its number', () => {
    expect(sent(inboxTextSendRequest('whatsapp', lead, 'Hola'))).toEqual({ url: '/api/whatsapp/inbox-send', body: { leadId: 'l1', text: 'Hola' } })
    expect(sent(inboxTextSendRequest('instagram', lead, 'Hola'))).toEqual({ url: '/api/instagram/send', body: { leadId: 'l1', text: 'Hola' } })
  })
  it('sends Instagram, Messenger and the website chat to the id they wrote from', () => {
    expect(sent(inboxTextSendRequest('instagram', instagramSender, 'Hola'))).toEqual({ url: '/api/instagram/send', body: { recipientId: 'ig-123', text: 'Hola' } })
    expect(sent(inboxTextSendRequest('messenger', instagramSender, 'Hola')).url).toBe('/api/messenger/send')
    expect(sent(inboxTextSendRequest('webchat', instagramSender, 'Hola')).url).toBe('/api/webchat/send')
  })
  it('answers a clinic that asked for help in its own thread', () => {
    const clinic = { patientId: null, phoneNumber: null, externalContactId: 'support:t1' }
    expect(sent(inboxTextSendRequest('support', clinic, 'Hola'))).toEqual({ url: '/api/support/reply', body: { recipientId: 'support:t1', text: 'Hola' } })
  })
  it('sends in-app messages to the patient only', () => {
    expect(sent(inboxTextSendRequest('in_app', patient, 'Hola'))).toEqual({ url: '/api/patient-messages/send', body: { patientId: 'p1', text: 'Hola' } })
    expect(() => inboxTextSendRequest('in_app', unknownNumber, 'Hola')).toThrow('In-app messages require a linked patient')
  })
  it('refuses a channel with nobody it can reach', () => {
    expect(() => inboxTextSendRequest('instagram', unknownNumber, 'Hola')).toThrow('This Instagram conversation has no sender id')
    expect(() => inboxTextSendRequest('messenger', unknownNumber, 'Hola')).toThrow('This conversation has no sender id')
  })
})

describe('inboxMediaSendRequest', () => {
  it('sends a file over WhatsApp, to the same recipient as a text', () => {
    const media = { mediaBase64: 'AAAA', mediaMimeType: 'image/jpeg', mediaFilename: 'foto.jpg', mediaKind: 'image' as const }
    expect(sent(inboxMediaSendRequest(patient, media))).toEqual({ url: '/api/whatsapp/inbox-send', body: { patientId: 'p1', ...media } })
    expect(sent(inboxMediaSendRequest(lead, media)).body).toMatchObject({ leadId: 'l1' })
  })
})

describe('quoting a message', () => {
  it('goes with a WhatsApp reply, text or file', () => {
    expect(sent(inboxTextSendRequest('whatsapp', patient, 'Hola', 'm1')).body).toEqual({ patientId: 'p1', text: 'Hola', replyToMessageId: 'm1' })
    const media = { mediaBase64: 'AAAA', mediaMimeType: 'image/jpeg', mediaFilename: 'foto.jpg', mediaKind: 'image' as const, caption: 'Tu ejercicio' }
    expect(sent(inboxMediaSendRequest(patient, media, 'm1')).body).toEqual({ patientId: 'p1', ...media, replyToMessageId: 'm1' })
  })
  it('is left out where the channel has no quotes', () => {
    expect(sent(inboxTextSendRequest('in_app', patient, 'Hola', 'm1')).body).not.toHaveProperty('replyToMessageId')
    expect(sent(inboxTextSendRequest('instagram', instagramSender, 'Hola', 'm1')).body).not.toHaveProperty('replyToMessageId')
  })
})
