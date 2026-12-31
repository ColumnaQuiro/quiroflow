import { describe, expect, it } from 'vitest'
import { onlyChannels, orderSendRoutes, readSendChannel, sendPhoneDisplay, type SendRoute } from '../../utils/sendRoutes'

// What "Enviar" lists, in which order, and which one is ticked (utils/sendRoutes.ts).
const route = (channel: SendRoute['channel'], blocker: SendRoute['blocker'] = null): SendRoute => ({ channel, to: 'x', blocker })
const order = (routes: SendRoute[], preference: string | null = null) => {
  const answer = orderSendRoutes(routes, preference)
  return [answer.preferred, ...answer.routes.map((r) => r.channel)]
}

describe('send routes', () => {
  it('ticks the patient’s own channel', () => {
    expect(order([route('sms'), route('whatsapp'), route('email')], 'email')).toEqual(['email', 'email', 'sms', 'whatsapp'])
    expect(order([route('whatsapp'), route('email')], 'whatsapp')).toEqual(['whatsapp', 'whatsapp', 'email'])
  })

  it('falls to the next one that works, and leaves the others last', () => {
    expect(order([route('whatsapp', 'no_phone'), route('email')], 'whatsapp')).toEqual(['email', 'email', 'whatsapp'])
    expect(order([route('sms', 'stopped'), route('email')], 'sms')).toEqual(['email', 'email', 'sms'])
  })

  it('starts by text at a clinic that has no WhatsApp', () => {
    expect(order([route('sms'), route('email')])[0]).toBe('sms')
    expect(order([route('whatsapp'), route('email')])[0]).toBe('whatsapp')
  })

  it('takes "none" as being about automatic messages, not about a person writing', () => {
    expect(order([route('sms'), route('email')], 'none')[0]).toBe('sms')
  })

  it('ticks nothing when nothing works', () => {
    expect(order([route('sms', 'no_consent'), route('email', 'no_email')])[0]).toBeNull()
  })

  it('keeps a PDF off text messages', () => {
    const answer = onlyChannels(orderSendRoutes([route('sms'), route('email', 'no_email')], null), ['email', 'whatsapp'])
    expect(answer.routes.map((r) => r.channel)).toEqual(['email'])
    expect(answer.preferred).toBeNull()
  })

  it('reads a channel from a request, and a phone the way its country writes it', () => {
    expect(readSendChannel('sms')).toBe('sms')
    expect(readSendChannel('fax')).toBeUndefined()
    expect(sendPhoneDisplay('18175550123')).toBe('(817) 555-0123')
    expect(sendPhoneDisplay('34600000000')).toBe('+34600000000')
  })
})
