import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildMimeMessage, encodeHeaderText, sendViaSes, sesRegionsFrom, sesSendDelay } from '../../server/utils/sesEmail'

const sent: Record<string, unknown>[] = []
vi.mock('@aws-sdk/client-sesv2', () => ({
  SendEmailCommand: class { constructor(readonly input: Record<string, unknown>) {} },
  SESv2Client: class {
    async send(command: { input: Record<string, unknown> }) {
      sent.push(command.input)
      return { MessageId: '0102' }
    }
  },
}))

// server/utils/sesEmail.ts: the raw message SES sends for the clinics
// NUXT_EMAIL_SES_REGIONS lists.

const decode = (b64: string) => Buffer.from(b64.replace(/\r\n/g, ''), 'base64').toString('utf8')

describe('which clinics send through SES', () => {
  it('reads the regions, ignoring anything else', () => {
    expect([...sesRegionsFrom('')]).to.deep.eq([])
    expect([...sesRegionsFrom(undefined)]).to.deep.eq([])
    expect([...sesRegionsFrom('us')]).to.deep.eq(['us'])
    expect([...sesRegionsFrom(' US , eu ,mars')]).to.deep.eq(['us', 'eu'])
  })
})

describe('the raw message', () => {
  it('is a single HTML part when nothing is attached', () => {
    const raw = buildMimeMessage({ fromName: 'Clinic One', fromAddress: 'notifications@quiroflow.com', to: 'pat@example.com', replyTo: 'desk@example.com', subject: 'Your visit', html: '<p>Hello</p>' })
    const [head, body] = raw.split('\r\n\r\n')
    expect(head!.split('\r\n')).to.deep.eq([
      'From: "Clinic One" <notifications@quiroflow.com>',
      'To: pat@example.com',
      'Reply-To: desk@example.com',
      'Subject: Your visit',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ])
    expect(decode(body!)).to.eq('<p>Hello</p>')
  })

  it('encodes non-ASCII names and subjects without cutting a character', () => {
    const subject = 'Tu próxima cita en Clínica Ñandú — mañana'
    const encoded = encodeHeaderText(subject)
    const words = encoded.split('\r\n ')
    expect(words.every((w) => /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w) && w.length <= 76)).to.eq(true)
    expect(words.map((w) => decode(w.slice(10, -2))).join('')).to.eq(subject)
    const raw = buildMimeMessage({ fromName: 'Clínica Ñandú', fromAddress: 'notifications@quiroflow.com', to: 'pat@example.com', subject, html: 'x' })
    expect(raw).to.match(/^From: =\?UTF-8\?B\?[\s\S]+? <notifications@quiroflow\.com>/)
  })

  it('carries attachments and the app’s own headers, and no injected ones', () => {
    const pdf = Buffer.from('%PDF-1.4 test').toString('base64')
    const raw = buildMimeMessage(
      {
        fromName: 'Clinic',
        fromAddress: 'notifications@quiroflow.com',
        to: 'pat@example.com',
        subject: 'Receipt\r\nBcc: someone@example.com',
        html: '<p>Receipt</p>',
        attachments: [{ filename: 'R-1.pdf', content: pdf }],
        headers: { 'List-Unsubscribe': '<https://app.quiroflow.com/u/x>', Bcc: 'someone@example.com', 'X-Bad\r\nName': 'x' },
      },
      'B',
    )
    expect(raw).to.include('Content-Type: multipart/mixed; boundary="B"')
    expect(raw).to.include('List-Unsubscribe: <https://app.quiroflow.com/u/x>')
    expect(raw).to.include('Subject: Receipt Bcc: someone@example.com')
    expect(raw).not.to.match(/^Bcc:/m)
    expect(raw).to.include('Content-Type: application/pdf; name="R-1.pdf"')
    const attachment = raw.split('--B\r\n')[2]!.split('\r\n\r\n')[1]!.split('\r\n--B--')[0]!
    expect(decode(attachment)).to.eq('%PDF-1.4 test')
    expect(raw.endsWith('--B--\r\n')).to.eq(true)
  })
})

describe('sending it', () => {
  afterEach(() => vi.unstubAllGlobals())
  const message = { fromName: 'Clinic', fromAddress: 'notifications@quiroflow.com', to: 'pat@example.com', subject: 'x', html: 'x' }

  it('names the configuration set, so SES reports what happened, only when one is set', async () => {
    vi.stubGlobal('useRuntimeConfig', () => ({ sesConfigurationSet: 'set-1' }))
    expect(await sendViaSes(message)).to.deep.eq({ id: 'ses:0102' })
    expect(sent.at(-1)!.ConfigurationSetName).to.eq('set-1')
    vi.stubGlobal('useRuntimeConfig', () => ({ sesConfigurationSet: '' }))
    await sendViaSes(message)
    expect('ConfigurationSetName' in sent.at(-1)!).to.eq(false)
  })

  it('spaces a burst under SES’s 14 a second, and does not hold up a send on its own', () => {
    const t = Date.now() + 60_000
    const delays = Array.from({ length: 20 }, () => sesSendDelay(t))
    expect(delays[0]).to.eq(0)
    expect(delays.filter((d) => d < 1000).length).to.be.at.most(13)
    expect(sesSendDelay(t + 10_000)).to.eq(0)
  })
})
