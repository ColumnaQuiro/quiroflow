import { describe, expect, it } from 'vitest'
import { QUICK_REACTIONS, isReactionEmoji, reactableMessage } from '../../utils/whatsappInbound'

// The clinic reacting to a message from the Inbox, sent to WhatsApp as a real
// reaction (/api/whatsapp/react).
describe('clinic reactions', () => {
  it('accepts one emoji, with its modifiers, and nothing else', () => {
    for (const e of QUICK_REACTIONS) expect(isReactionEmoji(e)).toBe(true)
    expect(isReactionEmoji('👍🏽')).toBe(true)
    expect(isReactionEmoji('👩‍⚕️')).toBe(true)
    expect(isReactionEmoji('')).toBe(false)
    expect(isReactionEmoji('ok')).toBe(false)
    expect(isReactionEmoji('👍👍')).toBe(false)
    expect(isReactionEmoji('👍 gracias')).toBe(false)
  })

  const now = Date.parse('2026-12-14T12:00:00Z')
  const message = { channel: 'whatsapp', status: 'read', body_preview: 'Hola', media_type: null, created_at: '2026-12-14T11:00:00Z' }

  it('offers it on a WhatsApp message Meta knows, younger than 30 days', () => {
    expect(reactableMessage(message, now)).toBe(true)
    expect(reactableMessage({ ...message, status: 'received' }, now)).toBe(true)
    expect(reactableMessage({ ...message, created_at: '2026-11-10T11:00:00Z' }, now)).toBe(false)
  })

  it('not on another channel, a message not sent, or a reaction line of its own', () => {
    expect(reactableMessage({ ...message, channel: 'instagram' }, now)).toBe(false)
    expect(reactableMessage({ ...message, channel: 'in_app' }, now)).toBe(false)
    expect(reactableMessage({ ...message, status: 'failed' }, now)).toBe(false)
    expect(reactableMessage({ ...message, pending: true }, now)).toBe(false)
    expect(reactableMessage({ ...message, body_preview: 'Ha reaccionado con 👍' }, now)).toBe(false)
  })
})
