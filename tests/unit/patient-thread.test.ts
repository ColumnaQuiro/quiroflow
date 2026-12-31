import { describe, expect, it } from 'vitest'
import { deliveryStatusLabel, isInboundMessage, patientThread, type ThreadEmailRow } from '../../utils/patientThread'

// A patient's WhatsApp and email in one thread (utils/patientThread.ts).
const t = (en: string) => en
const email = (over: Partial<ThreadEmailRow>): ThreadEmailRow => ({
  id: 'e1', subject: 'Your visit', sent_at: '2026-06-02T10:00:00+00:00', delivered_at: null, bounced_at: null, failed_at: null, failure_reason: null, first_opened_at: null, dry_run: null, ...over,
})
const whatsapp = (over: Record<string, unknown> = {}) => ({
  id: 'w1', direction: 'outbound', purpose: null, template_name: null, status: 'failed', error_code: null, error_message: null, body_preview: 'Hello', created_at: '2026-06-01T10:00:00+00:00', ...over,
})

describe('patient thread', () => {
  it('puts both channels in one list, oldest first', () => {
    const thread = patientThread([whatsapp({ id: 'w2', created_at: '2026-06-03T10:00:00+00:00' }), whatsapp()], [email({})], t)
    expect(thread.map((m) => [m.id, m.channel])).toEqual([['w1', 'whatsapp'], ['e1', 'email'], ['w2', 'whatsapp']])
  })

  it('names a text message as one, not as a WhatsApp', () => {
    expect(patientThread([whatsapp({ channel: 'sms' }), whatsapp({ id: 'w2', channel: 'whatsapp' })], [], t).map((m) => m.channel)).toEqual(['sms', 'whatsapp'])
  })

  it('reads an email in the same words as a WhatsApp', () => {
    const status = (over: Partial<ThreadEmailRow>) => patientThread([], [email(over)], t)[0]!.status
    expect(status({})).toBe('sent')
    expect(status({ delivered_at: 'x' })).toBe('delivered')
    expect(status({ delivered_at: 'x', first_opened_at: 'x' })).toBe('read')
    expect(status({ delivered_at: 'x', bounced_at: 'x' })).toBe('failed')
    expect(status({ dry_run: true, failed_at: 'x' })).toBe('would_send')
  })

  it('says why an email failed', () => {
    const reason = (over: Partial<ThreadEmailRow>) => patientThread([], [email(over)], t)[0]!.error_message
    expect(reason({ bounced_at: 'x' })).toBe('The address bounced.')
    expect(reason({ failed_at: 'x', failure_reason: 'Refused' })).toBe('Refused')
    expect(reason({})).toBeNull()
  })

  it('knows who wrote, and names a status it has no word for as it is', () => {
    expect(isInboundMessage({ direction: 'inbound', status: 'sent' })).toBe(true)
    expect(isInboundMessage({ direction: 'outbound', status: 'received' })).toBe(true)
    expect(isInboundMessage({ direction: 'outbound', status: 'sent' })).toBe(false)
    expect(deliveryStatusLabel('would_send', t)).toBe('Not sent: test mode')
    expect(deliveryStatusLabel('queued', t)).toBe('queued')
  })
})
