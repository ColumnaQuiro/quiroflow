import { describe, expect, it } from 'vitest'
import { accountUpdateMeans, disconnectionReason, numberIsGone } from '../../utils/whatsappDisconnection'
import { whatsappDisconnectedEmail } from '../../server/utils/whatsappDisconnectionEmail'

describe('accountUpdateMeans', () => {
  it('reads the events that end a connection', () => {
    expect(accountUpdateMeans({ event: 'ACCOUNT_OFFBOARDED' })).toBe('lost')
    expect(accountUpdateMeans({ event: 'ACCOUNT_DELETED' })).toBe('lost')
    expect(accountUpdateMeans({ event: 'PARTNER_REMOVED', disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' } })).toBe('lost')
    expect(accountUpdateMeans({ event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'DISABLE' } })).toBe('lost')
  })

  it('asks Meta when it may be another partner that lost access', () => {
    expect(accountUpdateMeans({ event: 'PARTNER_REMOVED' })).toBe('check')
    expect(accountUpdateMeans({ event: 'PARTNER_APP_UNINSTALLED' })).toBe('check')
  })

  it('knows a restored one, and leaves everything else alone', () => {
    expect(accountUpdateMeans({ event: 'ACCOUNT_RECONNECTED' })).toBe('restored')
    expect(accountUpdateMeans({ event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'REINSTATE' } })).toBe('restored')
    expect(accountUpdateMeans({ event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'SCHEDULE_FOR_DISABLE' } })).toBeNull()
    expect(accountUpdateMeans({ event: 'VOLUME_BASED_PRICING_TIER_UPDATE' })).toBeNull()
    expect(accountUpdateMeans(undefined)).toBeNull()
  })
})

describe('numberIsGone', () => {
  const refused = (error: object) => ({ data: { error } })
  it('is about the number, not the message', () => {
    expect(numberIsGone(refused({ code: 100, error_subcode: 33 }))).toBe(true)
    expect(numberIsGone(refused({ code: 190 }))).toBe(true)
    // A bad parameter, a missing template, an undeliverable message.
    expect(numberIsGone(refused({ code: 100 }))).toBe(false)
    // Refuses sends, and may well still receive.
    expect(numberIsGone(refused({ code: 10 }))).toBe(false)
    expect(numberIsGone(refused({ code: 132001 }))).toBe(false)
    expect(numberIsGone(refused({ code: 131026 }))).toBe(false)
    expect(numberIsGone(new Error('fetch failed'))).toBe(false)
  })
})

describe('what the clinic is told', () => {
  it('gives the reason Meta gave, over the event', () => {
    expect(disconnectionReason('PARTNER_REMOVED', 'PRIMARY_INACTIVITY').es).toContain('dos semanas')
    expect(disconnectionReason('PARTNER_REMOVED', null).es).toContain('acceso')
    expect(disconnectionReason('SEND_REFUSED', null).es).toBe('Meta no dijo por qué.')
  })

  it('writes to the owner in their language, escaping names', () => {
    const es = whatsappDisconnectedEmail({ language: 'es', ownerName: 'Ana Pérez', clinicName: 'Salud <&> Vida', event: 'ACCOUNT_OFFBOARDED', reason: null })
    expect(es.subject).toBe('Tu WhatsApp se ha desconectado de QuiroFlow')
    expect(es.html).toContain('Hola Ana,')
    expect(es.html).toContain('Salud &lt;&amp;&gt; Vida')
    expect(es.html).toContain('/settings/integrations')
    expect(whatsappDisconnectedEmail({ language: 'en', ownerName: null, clinicName: 'X', event: 'SEND_REFUSED', reason: null }).html).toContain('Hi,')
  })
})
