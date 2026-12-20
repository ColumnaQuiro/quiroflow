import { describe, expect, it } from 'vitest'
import { buildMimeMessage, encodeHeaderText, sesRegionsFrom } from '../../server/utils/sesEmail'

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
