// Meta cutting a clinic's number off QuiroFlow: kept with its reason, told
// once it has lasted, and closed when Meta says it is back. Before this the
// event was dropped, for want of a phone number to route it by.

let accountId = ''
let phoneNumberId = ''
let wabaId = ''
const appSecret = 'd'.repeat(32)

const seconds = (offset = 0) => Math.floor(Date.now() / 1000) + offset

function accountUpdate(value: Record<string, unknown>, opts: { time?: number; secret?: string } = {}) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: wabaId, time: opts.time ?? seconds(), changes: [{ field: 'account_update', value }] }],
  })
  return cy.task<{ signature: string }>('db:signWhatsappBody', { body, appSecret: opts.secret ?? appSecret }).then((signed) =>
    cy.request({
      method: 'POST',
      url: '/api/whatsapp/webhook',
      body,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signed.signature },
      failOnStatusCode: false,
    }),
  )
}

interface Row {
  event: string
  reason: string | null
  initiated_by: string | null
  notified_at: string | null
  resolved_at: string | null
}
const rows = () =>
  cy.task<Row[]>('db:selectRows', { table: 'whatsapp_disconnections', columns: 'event, reason, initiated_by, notified_at, resolved_at', match: { account_id: accountId } })
const tick = () => cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })

describe('A WhatsApp number Meta disconnects', () => {
  beforeEach(() => {
    const unique = `${Date.now()}${Math.floor(Math.random() * 1e4)}`
    phoneNumberId = `7${unique}`
    wabaId = `8${unique}`
    cy.seedStaffAccount().then((account) => {
      accountId = account.accountId
      cy.task('db:setWhatsappBusinessAccount', { accountId, businessAccountId: wabaId, phoneNumberId })
      cy.task('db:setWhatsappAppSecret', { accountId, appSecret })
    })
  })
  afterEach(() => {
    cy.task('db:stopMetaGraphStub')
  })

  it('keeps the reason, tells the clinic once it has lasted, and only once', () => {
    accountUpdate({ event: 'PARTNER_REMOVED', disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' } }).its('status').should('eq', 200)
    rows().then((r) => {
      expect(r).to.have.length(1)
      expect(r[0]).to.include({ event: 'PARTNER_REMOVED', reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM', notified_at: null, resolved_at: null })
    })
    // Minutes old: Meta may still put it back by itself.
    tick()
    rows().then((r) => expect(r[0]!.notified_at).to.eq(null))

    cy.task('db:updateRows', { table: 'whatsapp_disconnections', values: { detected_at: new Date(Date.now() - 20 * 60_000).toISOString() }, match: { account_id: accountId } })
    tick()
    rows().then((r) => {
      const first = r[0]!.notified_at
      expect(first).to.not.eq(null)
      tick()
      rows().then((again) => expect(again[0]!.notified_at).to.eq(first))
    })
  })

  it('closes when Meta reconnects it, and an older notice does not reopen it', () => {
    accountUpdate({ event: 'ACCOUNT_OFFBOARDED' })
    accountUpdate({ event: 'ACCOUNT_RECONNECTED' })
    rows().then((r) => {
      expect(r).to.have.length(1)
      expect(r[0]!.resolved_at).to.not.eq(null)
    })
    accountUpdate({ event: 'ACCOUNT_OFFBOARDED' }, { time: seconds(-600) })
    rows().should('have.length', 1)
  })

  it('does not take another partner losing access for its own', () => {
    cy.task('db:setAccountSecret', { accountId, name: 'whatsapp_access_token', value: 'EAA-not-a-real-token' })
    cy.task('db:startMetaGraphStub', { phoneNumberId })
    accountUpdate({ event: 'PARTNER_REMOVED', waba_info: { waba_id: wabaId } }, { time: seconds(5) })
    rows().should('have.length', 0)

    cy.task('db:stopMetaGraphStub')
    cy.task('db:startMetaGraphStub', { phoneNumberId, numberGone: true })
    accountUpdate({ event: 'PARTNER_REMOVED', waba_info: { waba_id: wabaId } }, { time: seconds(5) })
    rows().its(0).should('include', { event: 'PARTNER_REMOVED', reason: null })
  })

  it('refuses one that Meta did not sign', () => {
    accountUpdate({ event: 'ACCOUNT_DELETED' }, { secret: 'x'.repeat(32) }).its('status').should('eq', 401)
    rows().should('have.length', 0)
  })
})
