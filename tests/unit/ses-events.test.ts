import { createSign, generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// server/utils/sesEvents.ts: what Amazon SES says happened to an email,
// arriving through SNS. Signed here with a key of our own, as SNS would.

const automationEvent = vi.fn(async (..._args: unknown[]) => {})
vi.mock('../../server/utils/automationEngine', () => ({ automationEvent }))

const { confirmSnsSubscription, recordSesEvent, sesDeliveryEvent, verifySnsMessage } = await import('../../server/utils/sesEvents')

const TOPIC = 'arn:aws:sns:eu-west-1:111122223333:ses-events'
const keys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
const certificate = vi.fn(async (_url: string) => keys.publicKey)

function signed(fields: Record<string, string>, order: string[]) {
  const text = order.filter((k) => k in fields).map((k) => `${k}\n${fields[k]}\n`).join('')
  return {
    ...fields,
    SignatureVersion: '2',
    Signature: createSign('RSA-SHA256').update(text, 'utf8').sign(keys.privateKey, 'base64'),
    SigningCertURL: 'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-abc123.pem',
  } as any
}
const notification = (over: Record<string, string> = {}) =>
  signed(
    { Type: 'Notification', MessageId: 'm-1', TopicArn: TOPIC, Message: '{"eventType":"Delivery","note":"mañana"}', Timestamp: new Date().toISOString(), ...over },
    ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  )
const confirmation = () =>
  signed(
    { Type: 'SubscriptionConfirmation', MessageId: 'm-2', TopicArn: TOPIC, Message: 'Confirm', Timestamp: new Date().toISOString(), Token: 't', SubscribeURL: 'https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=t' },
    ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  )

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('who sent it', () => {
  const ok = async (message: any, topic = TOPIC) => (await verifySnsMessage(message, topic, certificate)).ok

  it('accepts what SNS signed for our topic', async () => {
    expect(await ok(notification())).toBe(true)
    expect(await ok(notification({ Subject: 'Amazon SES Email Event Notification' }))).toBe(true)
    expect(await ok(confirmation())).toBe(true)
  })

  it('refuses a changed message', async () => {
    expect(await ok({ ...notification(), Message: '{"eventType":"Bounce"}' })).toBe(false)
    expect(await ok({ ...confirmation(), SubscribeURL: 'https://sns.eu-west-1.amazonaws.com/?other' })).toBe(false)
  })

  it('refuses another topic, however well signed, and everything when no topic is set', async () => {
    expect(await ok(notification({ TopicArn: 'arn:aws:sns:eu-west-1:999999999999:ses-events' }))).toBe(false)
    expect(await ok(notification({ TopicArn: '' }), '')).toBe(false)
    expect(await ok(null)).toBe(false)
  })

  it('never downloads a certificate from anywhere but SNS', async () => {
    for (const SigningCertURL of [
      'https://sns.eu-west-1.amazonaws.com.example.com/SimpleNotificationService-abc123.pem',
      'https://example.com/SimpleNotificationService-abc123.pem',
      'http://sns.eu-west-1.amazonaws.com/SimpleNotificationService-abc123.pem',
      'https://sns.eu-west-1.amazonaws.com/?x=/SimpleNotificationService-abc123.pem',
      undefined,
    ]) expect(await ok({ ...notification(), SigningCertURL })).toBe(false)
    expect(certificate).not.toHaveBeenCalled()
  })

  it('refuses an old recording, but not one SNS has been retrying for an hour', async () => {
    const ago = (minutes: number) => notification({ Timestamp: new Date(Date.now() - minutes * 60_000).toISOString() })
    expect(await ok(ago(70))).toBe(true)
    expect(await ok(ago(180))).toBe(false)
    expect(await ok(notification({ Timestamp: 'never' }))).toBe(false)
  })

  it('throws, rather than refusing, when the certificate cannot be downloaded', async () => {
    await expect(verifySnsMessage(notification(), TOPIC, async () => { throw new Error('down') })).rejects.toThrow('down')
  })
})

describe('confirming the subscription', () => {
  it('follows the link only when it is on SNS', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response('<ok/>'))
    vi.stubGlobal('fetch', fetchMock)
    const message = confirmation()
    await confirmSnsSubscription(message)
    expect(fetchMock.mock.calls[0]![0]).toBe(message.SubscribeURL)
    await expect(confirmSnsSubscription({ ...message, SubscribeURL: 'https://example.com/?Action=ConfirmSubscription' })).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('what happened', () => {
  const at = '2027-01-02T10:00:05.000Z'
  const mail = { messageId: '0102-abc-000000', timestamp: '2027-01-02T10:00:00.000Z' }
  const event = (eventType: string, part: string, body: Record<string, unknown>) => sesDeliveryEvent({ eventType, mail, [part]: body })

  it('uses the names and ids email_messages knows', () => {
    expect(event('Delivery', 'delivery', { timestamp: at })).toEqual({ messageId: 'ses:0102-abc-000000', type: 'email.delivered', occurredAt: at, detail: null })
    expect(event('Open', 'open', { timestamp: at })?.type).toBe('email.opened')
    expect(event('Click', 'click', { timestamp: at })?.type).toBe('email.clicked')
    expect(event('Complaint', 'complaint', { timestamp: at })?.type).toBe('email.complained')
    expect(event('Reject', 'reject', { reason: 'Bad content' })).toMatchObject({ type: 'email.failed', occurredAt: mail.timestamp, detail: 'Bad content' })
  })

  it('marks an address as dead only when the bounce is permanent', () => {
    const bounce = (bounceType: string, bounceSubType: string) => event('Bounce', 'bounce', { bounceType, bounceSubType, timestamp: at })
    expect(bounce('Permanent', 'General')).toMatchObject({ type: 'email.bounced', detail: 'Permanent' })
    expect(bounce('Permanent', 'OnAccountSuppressionList')).toMatchObject({ type: 'email.bounced', detail: 'Permanent' })
    expect(bounce('Transient', 'MailboxFull')).toMatchObject({ type: 'email.failed', detail: 'MailboxFull' })
    expect(bounce('Transient', 'General')).toBe(null)
    expect(bounce('Undetermined', 'Undetermined')).toBe(null)
  })

  it('ignores what changes nothing', () => {
    expect(event('Send', 'send', {})).toBe(null)
    expect(event('DeliveryDelay', 'deliveryDelay', { timestamp: at })).toBe(null)
    expect(sesDeliveryEvent({ eventType: 'Delivery' })).toBe(null)
    expect(sesDeliveryEvent(null)).toBe(null)
  })
})

describe('recording it', () => {
  const row = { account_id: 'a1', patient_id: 'p1', lead_id: null }
  const supabase = (matched: boolean, error: { message: string } | null = null) => {
    const rpc = vi.fn(async (..._args: unknown[]) => ({ data: error ? null : matched, error }))
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row }) }
    return { rpc, from: () => query } as any
  }
  const opened = { messageId: 'ses:1', type: 'email.opened', occurredAt: '2027-01-02T10:00:05.000Z', detail: null } as const

  it('goes through record_email_event, and an open or a click reaches the automations', async () => {
    const db = supabase(true)
    expect(await recordSesEvent(db, opened, 'https://app.example')).toBe(true)
    expect(db.rpc).toHaveBeenCalledWith('record_email_event', expect.objectContaining({ p_provider_message_id: 'ses:1', p_event: 'email.opened' }))
    expect(automationEvent).toHaveBeenCalledWith(db, 'a1', { patientId: 'p1', leadId: null }, 'email.opened', 'https://app.example')
    await recordSesEvent(db, { ...opened, type: 'email.delivered' }, 'https://app.example')
    expect(automationEvent).toHaveBeenCalledTimes(1)
  })

  it('wakes nothing for an email it does not know, and throws when the database fails', async () => {
    expect(await recordSesEvent(supabase(false), opened, 'x')).toBe(false)
    expect(automationEvent).not.toHaveBeenCalled()
    await expect(recordSesEvent(supabase(true, { message: 'down' }), opened, 'x')).rejects.toThrow('down')
  })
})
