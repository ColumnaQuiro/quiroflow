import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// deliverEmail with both providers and the day's usage faked: which provider
// gets an email once Resend's day is used up, and what happens when Brevo
// cannot take it either (2 Jan 2027: it refused the server's IP address).

type Usage = { resend_sent: number; resend_observed: number | null; resend_exhausted_at: string | null }
let usage: Usage | null
let status: Record<string, unknown>
let rpcs: [string, Record<string, unknown>][]
const sendViaSes = vi.fn(async (_message: { subject: string }) => ({ id: 'ses:1' }))

vi.mock('../../server/utils/sesEmail', async (original) => ({ ...(await original<object>()), sendViaSes }))
vi.mock('../../server/utils/serviceSupabase', () => ({
  serviceSupabase: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push([name, args])
      return { data: name === 'claim_bulk_email' ? 'ok' : null, error: null }
    },
    from: (table: string) => ({
      upsert: async (row: { key: string; value: unknown }) => {
        status[row.key] = row.value
        return { error: null }
      },
      select: () => ({
        eq: (_column: string, value: string) => ({
          maybeSingle: async () => ({ data: table === 'email_daily_usage' ? usage : table === 'accounts' ? { region: 'eu' } : status[value] ? { value: status[value] } : null, error: null }),
        }),
      }),
    }),
  }),
}))

const { deliverEmail } = await import('../../server/utils/resend')
const { EmailDeferred, resendDaySpent, withEmailScope } = await import('../../server/utils/emailBudget')

const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code })
const resendOk = () => json(200, { id: 're_1' })
const resendFull = () => json(429, { name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota.' })
const brevoOk = () => json(201, { messageId: '<b1@relay>' })
const brevoBadIp = () => json(401, { code: 'unauthorized', message: 'We have detected you are using an unrecognised IP address 192.0.2.1.' })

let resend: () => Response
let brevo: () => Response
let asked: string[]
const email = { to: 'pat@example.com', subject: 'Your visit', html: '<p>Hi</p>' }
const campaign = <T>(fn: () => Promise<T>) => withEmailScope({ kind: 'bulk', accountId: 'a1' }, fn)
const named = (name: string) => rpcs.filter(([n]) => n === name)

beforeEach(() => {
  usage = { resend_sent: 10, resend_observed: 10, resend_exhausted_at: null }
  status = {}
  rpcs = []
  asked = []
  resend = resendOk
  brevo = brevoOk
  sendViaSes.mockClear()
  vi.stubGlobal('useRuntimeConfig', () => ({ resendApiKey: 're', brevoApiKey: 'xkeysib', opsAlertEmail: 'ops@example.com', emailSesRegions: 'us' }))
  vi.stubGlobal('fetch', async (url: string) => {
    const provider = url.includes('brevo') ? 'brevo' : 'resend'
    asked.push(provider)
    return provider === 'brevo' ? brevo() : resend()
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('resendDaySpent', () => {
  it('goes by the larger of our count and its own, against the limit', () => {
    expect(resendDaySpent({ resend_sent: 99, resend_observed: 98, resend_exhausted_at: null }, 100)).toBe('no')
    expect(resendDaySpent({ resend_sent: 90, resend_observed: 100, resend_exhausted_at: null }, 100)).toBe('limit')
    expect(resendDaySpent({ resend_sent: 5000, resend_observed: null, resend_exhausted_at: null }, null)).toBe('no')
    expect(resendDaySpent({ resend_sent: 5, resend_observed: 5, resend_exhausted_at: '2027-01-02T18:35:00Z' }, null)).toBe('refused')
    expect(resendDaySpent(null, 100)).toBe('no')
  })
})

describe('which provider sends', () => {
  it('is Resend while its day has room', async () => {
    expect((await deliverEmail(email)).provider).toBe('resend')
    expect(asked).toEqual(['resend'])
  })

  it('is Brevo from the limit on, without asking Resend', async () => {
    usage!.resend_observed = 100
    expect(await deliverEmail(email)).toEqual({ id: 'brevo:b1@relay', provider: 'brevo' })
    expect(asked).toEqual(['brevo'])
  })

  it('tries Resend past its limit for a transactional email Brevo cannot take', async () => {
    usage!.resend_sent = 120
    brevo = brevoBadIp
    status['alert:brevo-down'] = { sent_at: new Date().toISOString() }
    expect((await deliverEmail(email)).provider).toBe('resend')
    expect(asked).toEqual(['brevo', 'resend'])
  })

  it('does not ask Resend again once it has refused', async () => {
    usage!.resend_exhausted_at = new Date().toISOString()
    brevo = brevoBadIp
    status['alert:brevo-down'] = { sent_at: new Date().toISOString() }
    await expect(deliverEmail(email)).rejects.toThrow(/unrecognised IP/)
    expect(asked).toEqual(['brevo'])
  })
})

describe('a campaign when Brevo is failing', () => {
  it('waits, gives its slot back and stops counting on Brevo today', async () => {
    usage!.resend_sent = 100
    brevo = brevoBadIp
    const e = await campaign(() => deliverEmail(email)).catch((x) => x)
    expect(e).toBeInstanceOf(EmailDeferred)
    expect(e.reason).toBe('provider')
    expect(named('release_bulk_email')).toHaveLength(1)
    expect(named('mark_email_provider_exhausted')).toContainEqual(['mark_email_provider_exhausted', { p_provider: 'brevo' }])
  })

  it('waits out an outage without writing Brevo off for the day', async () => {
    usage!.resend_sent = 100
    brevo = () => json(503, { message: 'Service unavailable' })
    const e = await campaign(() => deliverEmail(email)).catch((x) => x)
    expect(e.reason).toBe('provider')
    expect(named('mark_email_provider_exhausted')).toHaveLength(0)
  })

  it('still fails an email Brevo refuses for what it is', async () => {
    usage!.resend_sent = 100
    brevo = () => json(400, { code: 'invalid_parameter', message: 'email is not valid in to' })
    const e = await campaign(() => deliverEmail(email)).catch((x) => x)
    expect(e).not.toBeInstanceOf(EmailDeferred)
    expect(e.message).toMatch(/not valid/)
  })
})

describe('the alert', () => {
  it('says Brevo is sending only when it is', async () => {
    resend = resendFull
    await deliverEmail(email)
    expect(Object.keys(status)).toContain('alert:resend-quota')
    expect(Object.keys(status)).not.toContain('alert:brevo-down')
  })

  it('says email is not going out when Brevo refuses, through SES, outside the campaign', async () => {
    resend = resendFull
    brevo = brevoBadIp
    await campaign(() => deliverEmail(email)).catch(() => {})
    expect(Object.keys(status)).toContain('alert:brevo-down')
    expect(Object.keys(status)).not.toContain('alert:resend-quota')
    expect(sendViaSes).toHaveBeenCalledOnce()
    expect(sendViaSes.mock.calls[0]![0].subject).toMatch(/Email is not going out/)
    expect(named('claim_bulk_email')).toHaveLength(1)
  })
})
