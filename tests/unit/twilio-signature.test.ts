import { describe, expect, it, vi } from 'vitest'

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: vi.fn() }))

const { twilioSignature } = await import('~/server/utils/twilioSms')

describe("Twilio's signature of a webhook", () => {
  // The example the tests of Twilio's own SDKs check themselves against
  // (twilio-node spec/validation.spec.js, twilio-python test_request_validator.py).
  it("matches the one in Twilio's own SDKs", () => {
    const params = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675309', Digits: '1234', From: '+14158675309', To: '+18005551212' }
    expect(twilioSignature('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', params)).toBe('RSOYDt4T1cUTdK1PDd93/VVr8B8=')
  })

  it('changes with the address, the token and any parameter', () => {
    const base = twilioSignature('token', 'https://a.example/x', { Body: 'STOP', From: '+18175550142' })
    expect(twilioSignature('token', 'https://a.example/y', { Body: 'STOP', From: '+18175550142' })).not.toBe(base)
    expect(twilioSignature('other', 'https://a.example/x', { Body: 'STOP', From: '+18175550142' })).not.toBe(base)
    expect(twilioSignature('token', 'https://a.example/x', { Body: 'START', From: '+18175550142' })).not.toBe(base)
  })
})
