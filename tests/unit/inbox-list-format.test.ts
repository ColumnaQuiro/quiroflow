import { describe, it, expect } from 'vitest'
import { inboxAvatarInitials, inboxChannelName, inboxLeadWindowPill, inboxListTime, inboxMediaTypeLabel, inboxMessageWindowPill, inboxPreviewText } from '../../utils/inboxListFormat'

// The words on each row of the Inbox's conversation list.
const es = (_en: string, es: string) => es

describe('inboxListTime', () => {
  const now = new Date(2026, 11, 18, 15, 0)
  it('says yesterday for the day before', () => {
    expect(inboxListTime(new Date(2026, 11, 17, 9, 0).toISOString(), es, now)).toBe('Ayer')
  })
  it('gives day and month this year, and the year only for another one', () => {
    expect(inboxListTime(new Date(2026, 2, 5, 9, 0).toISOString(), es, now)).toBe('05/03')
    expect(inboxListTime(new Date(2025, 2, 5, 9, 0).toISOString(), es, now)).toBe('05/03/2025')
  })
})

describe('inboxPreviewText', () => {
  it('names a file by its kind, with its caption', () => {
    expect(inboxPreviewText({ media_type: 'image', template_name: null, body_preview: 'la radiografía' }, es)).toBe('Imagen — la radiografía')
    expect(inboxPreviewText({ media_type: 'voice', template_name: null, body_preview: null }, es)).toBe('Voice')
  })
  it('gives a template its text, or its name when there is none', () => {
    expect(inboxPreviewText({ media_type: null, template_name: 'recordatorio', body_preview: null }, es)).toBe('Plantilla: recordatorio')
    expect(inboxPreviewText({ media_type: null, template_name: 'recordatorio', body_preview: 'Te esperamos' }, es)).toBe('Te esperamos')
  })
  it('says a dash for an empty message', () => {
    expect(inboxPreviewText({ media_type: null, template_name: null, body_preview: null }, es)).toBe('—')
  })
})

describe('inboxMediaTypeLabel', () => {
  it('translates the known kinds', () => {
    expect(inboxMediaTypeLabel('document', es)).toBe('Documento')
  })
})

describe('inboxAvatarInitials', () => {
  it('takes two initials, # for a number and ? for nothing', () => {
    expect(inboxAvatarInitials('ana maría lópez')).toBe('AM')
    expect(inboxAvatarInitials('+34 600 000 000')).toBe('#')
    expect(inboxAvatarInitials('  ')).toBe('?')
  })
})

describe('inboxChannelName', () => {
  it('uses its own names, then the ones given, then the key', () => {
    expect(inboxChannelName('webchat', es)).toBe('Chat de la web')
    expect(inboxChannelName('sms', es, { sms: 'SMS' })).toBe('SMS')
    expect(inboxChannelName('fax', es)).toBe('fax')
  })
})

describe('window pills', () => {
  const now = Date.parse('2026-12-18T12:00:00Z')
  // Written 20 h ago: 4 h left of WhatsApp's 24.
  const at = '2026-12-17T16:00:00Z'
  it('reads a patient thread from its last message', () => {
    expect(inboxMessageWindowPill({ direction: 'inbound', channel: 'whatsapp', created_at: at, body_preview: '¿Tenéis hueco el lunes?', media_type: null }, now)).toEqual({ left: '4 h', urgent: false })
    expect(inboxMessageWindowPill(null, now)).toBeNull()
  })
  it('reads a lead the same way, and nothing without a direction', () => {
    expect(inboxLeadWindowPill({ lastDirection: 'inbound', channel: 'whatsapp', lastMessageAt: at, preview: '¿Tenéis hueco el lunes?' }, now)).toEqual({ left: '4 h', urgent: false })
    expect(inboxLeadWindowPill({ channel: 'whatsapp', lastMessageAt: at, preview: 'hola' }, now)).toBeNull()
  })
})
