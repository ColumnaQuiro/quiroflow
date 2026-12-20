import { describe, expect, it } from 'vitest'
import { initialOf, pushMessageFor, pushSends, sharedPushTokens, contentFreeNotification, CONTENT_FREE_PUSH } from '../../server/utils/pushMessage'

const message = { title: 'Laura Méndez', body: '¿Me podéis cambiar la cita del jueves?', data: { type: 'whatsapp_message', key: 'p-1' } }

describe('a push on a phone that holds one login', () => {
  const [send] = pushSends([{ user_id: 'u-1', fcm_token: 't-1' }], sharedPushTokens([{ user_id: 'u-1', fcm_token: 't-1' }]), new Map())

  it('names no account', () => {
    const m = pushMessageFor(send, message) as { data: Record<string, string>; apns: { payload: { aps: { alert: Record<string, string> } } }; android?: unknown }
    expect(m.data.forUserId).to.equal('u-1')
    expect(m.data.accountName).to.equal(undefined)
    expect(m.apns.payload.aps.alert.subtitle).to.equal(undefined)
    expect(m.android).to.equal(undefined)
  })

  it('stays the message it always was when there is nothing to add', () => {
    const m = pushMessageFor(send, { title: 'Mi día', body: 'Hoy tienes 8 citas', data: { type: 'my_day' } })
    expect(m).to.deep.equal({ token: 't-1', notification: { title: 'Mi día', body: 'Hoy tienes 8 citas' }, data: { type: 'my_day', forUserId: 'u-1' } })
  })
})

describe('a push on a phone that holds logins of two clinics', () => {
  const rows = [
    { user_id: 'u-norte', fcm_token: 't-phone' },
    { user_id: 'u-mar', fcm_token: 't-phone' },
  ]
  const shared = sharedPushTokens(rows)
  const lines = new Map([
    ['u-norte', { name: 'Clínica Norte', logoUrl: 'https://example.test/norte.png' }],
    ['u-mar', { name: 'Centro Mar' }],
  ])

  it('says which clinic it is from, on iPhone as the subtitle and on Android after the title', () => {
    const [send] = pushSends([rows[0]], shared, lines)
    const m = pushMessageFor(send, message) as {
      data: Record<string, string>
      apns: { payload: { aps: { alert: Record<string, string> } } }
      android: { notification: { title: string } }
    }
    expect(m.data).to.include({ forUserId: 'u-norte', accountName: 'Clínica Norte', accountInitial: 'C', accountLogoUrl: 'https://example.test/norte.png' })
    expect(m.apns.payload.aps.alert).to.deep.equal({ title: 'Laura Méndez', body: message.body, subtitle: 'Clínica Norte' })
    expect(m.android.notification.title).to.equal('Laura Méndez · Clínica Norte')
  })

  it('sends one to each clinic when both are told', () => {
    expect(pushSends(rows, shared, lines).map((s) => s.userIds)).to.deep.equal([['u-norte'], ['u-mar']])
  })
})

describe('a clinic iPad kept by two people of the same clinic', () => {
  const rows = [
    { user_id: 'u-desk', fcm_token: 't-ipad' },
    { user_id: 'u-pract', fcm_token: 't-ipad' },
  ]
  const lines = new Map([
    ['u-desk', { name: 'Clínica Norte' }],
    ['u-pract', { name: 'Clínica Norte' }],
  ])

  it('buzzes once, for either of them', () => {
    const sends = pushSends(rows, sharedPushTokens(rows), lines)
    expect(sends).to.have.length(1)
    expect((pushMessageFor(sends[0], message) as { data: Record<string, string> }).data.forUserId).to.equal('u-desk,u-pract')
  })
})

describe('the face of the person who wrote', () => {
  const [send] = pushSends([{ user_id: 'u-1', fcm_token: 't-1' }], new Set(), new Map())

  it('goes to the extension with their initial and photo', () => {
    const m = pushMessageFor(send, { ...message, sender: { initial: 'L', photoUrl: 'https://example.test/laura.jpg' } }) as {
      data: Record<string, string>
      apns: { payload: { aps: Record<string, unknown> } }
    }
    expect(m.data).to.include({ senderInitial: 'L', senderPhotoUrl: 'https://example.test/laura.jpg' })
    expect(m.apns.payload.aps['mutable-content']).to.equal(1)
    expect(m.apns.payload.aps['thread-id']).to.equal('p-1')
  })

  it('is not asked for without someone on record', () => {
    const m = pushMessageFor(send, message) as { apns: { payload: { aps: Record<string, unknown> } } }
    expect(m.apns.payload.aps['mutable-content']).to.equal(undefined)
  })

  it('takes the first letter of a name, whatever comes before it', () => {
    expect(initialOf('  álvaro ruiz')).to.equal('Á')
    expect(initialOf('(Lead) Marta')).to.equal('L')
    expect(initialOf('')).to.equal('')
    expect(initialOf(null)).to.equal('')
  })
})

describe('content-free push (US clinics)', () => {
  it('keeps only what a tap needs to open the right screen', () => {
    const out = contentFreeNotification({
      title: 'Ana García',
      body: 'My back hurts again since Monday',
      data: { type: 'inbox', key: '2f1c9a3e-1b2c-4d5e-8f90-1234567890ab', forPatientId: '2f1c9a3e-1b2c-4d5e-8f90-1234567890ac', patientName: 'Ana', note: 'free text with spaces' },
      sender: { initial: 'A', photoUrl: 'https://api.quiroflow.com/storage/v1/object/public/patient-photos/x.jpg' },
    })
    expect(out).to.deep.eq({
      ...CONTENT_FREE_PUSH,
      data: { type: 'inbox', key: '2f1c9a3e-1b2c-4d5e-8f90-1234567890ab', forPatientId: '2f1c9a3e-1b2c-4d5e-8f90-1234567890ac' },
    })
    expect(JSON.stringify(out)).not.to.match(/Ana|back|photo/)
  })
})
