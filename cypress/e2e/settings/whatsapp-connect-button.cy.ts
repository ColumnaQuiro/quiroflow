// WhatsApp is connected from its row in Settings › Integraciones: «Conectar»
// opens a panel that leads with Meta's Embedded Signup, and shows the manual
// route beside it only to a clinic that already runs its own Meta app. Once
// connected, reconnecting, «Configurar a mano» and disconnecting are in the
// row's ⋯. (They were on Settings › WhatsApp › Conexión until 11 Dec 2026;
// that tab now sends here.)
//
// What these hold is the arrangement, not the popup: the Meta dialog is a
// cross-origin window on facebook.com that Cypress cannot drive, and the only
// honest end-to-end proof of it is onboarding a real clinic (which is also
// what App Review wants on video). So: the panel is offered, the manual route
// is still reachable, and the page does not claim to be connected when it is
// not. Every id here is invented.

const ready = () => cy.get('[data-cy="integrations"][data-ready="true"]', { timeout: 30_000 })

function openConnect() {
  ready()
  cy.get('[data-cy="integration-connect-whatsapp"]').click()
  cy.get('[data-cy="whatsapp-connect-panel"]').should('be.visible')
}

describe('Connecting WhatsApp from Integraciones', () => {
  it('offers Connect, and does not claim a connection that does not exist', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      openConnect()
      cy.get('[data-test="whatsapp-connect-card"]').should('be.visible')
      cy.get('[data-test="whatsapp-connect-button"]').should('be.visible').and('contain.text', 'Connect')
      cy.get('[data-test="whatsapp-connected-state"]').should('not.exist')
      // Ids, a token and an app secret beside the button only invite pasting
      // the wrong thing; nobody new needs them.
      cy.get('[data-cy="whatsapp-open-manual"]').should('not.exist')
      cy.contains('label', 'Meta App Secret').should('not.exist')
    })
  })

  it('asks which number before opening Meta, keeping the app by default', () => {
    // Meta will not move a number between the two afterwards without
    // disconnecting it, so the choice is made up front -- and the default is
    // what nearly every clinic has: the number already on the receptionist's
    // WhatsApp Business app, which they are not about to give up.
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      openConnect()
      cy.get('[data-test="whatsapp-connect-mode-app"]').should('be.checked')
      cy.get('[data-test="whatsapp-connect-mode-api"]').should('not.be.checked').check()
      cy.get('[data-test="whatsapp-connect-mode-app"]').should('not.be.checked')
    })
  })

  it('keeps the manual route for a clinic already running its own Meta app', () => {
    // A clinic set up by hand must not find its route gone while it still
    // runs that way. Its stored app secret is what says so.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setWhatsappAppSecret', { accountId: account.accountId, appSecret: 'own-app-secret' })
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      openConnect()
      cy.get('[data-cy="whatsapp-open-manual"]').click()
      cy.get('[data-cy="whatsapp-manual"]').within(() => {
        cy.contains('label', 'Phone Number ID').should('be.visible')
        cy.contains('label', 'WhatsApp Business Account ID').should('be.visible')
        cy.contains('label', 'Access token').should('be.visible')
        cy.contains('label', 'Meta App Secret').scrollIntoView().should('be.visible')
        cy.get('[data-cy="whatsapp-webhook"]').should('contain', '/api/whatsapp/webhook')
      })
    })
  })

  it('shows a connected number in its row, with reconnecting and the manual route in its ⋯', () => {
    // Written the way the connect callback writes it -- the state every clinic
    // lands in after a successful Embedded Signup.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '102290129340398' })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'whatsapp_access_token', value: 'EAA-not-a-real-token' })
      cy.login(account.email, account.password)
      // The old Conexión tab lands here.
      cy.visit('/settings/whatsapp?tab=conexion')
      cy.location('pathname').should('eq', '/settings/integrations')
      ready()
      cy.get('[data-cy="integration-whatsapp"]').should('have.attr', 'data-connected', 'true')
      cy.get('[data-cy="integration-whatsapp"] [data-cy="integration-status"]').should('contain', 'Connected')
      // No raw ids on screen.
      cy.get('[data-cy="integrations"]').should('not.contain.text', '102290129340398')

      cy.get('[data-cy="integration-menu-whatsapp"]').click()
      cy.get('[data-cy="whatsapp-reconnect"]').click()
      cy.get('[data-test="whatsapp-connected-state"]').should('be.visible')
      cy.get('[data-test="whatsapp-connect-button"]').should('contain.text', 'Reconnect')
      // The choice of app or API is made once, before the first connection.
      cy.get('[data-test="whatsapp-connect-mode"]').should('not.exist')
      // An API-only number: nothing to say about the phone.
      cy.get('[data-test="whatsapp-business-app-state"]').should('not.exist')
      cy.get('[data-cy="side-panel-close"]').click()

      cy.get('[data-cy="integration-menu-whatsapp"]').click()
      cy.get('[data-cy="whatsapp-manual-open"]').click()
      cy.get('[data-cy="whatsapp-manual"]').should('be.visible').and('contain.text', 'Phone Number ID')
    })
  })

  it('says the phone still works when the number is shared with the app', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '102290129340399' })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'whatsapp_access_token', value: 'EAA-not-a-real-token' })
      cy.task('db:updateRows', { table: 'accounts', values: { whatsapp_business_app_since: new Date().toISOString() }, match: { id: account.accountId } })
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integration-whatsapp"] [data-cy="integration-account"]').should('contain', 'also in the WhatsApp Business app')
      cy.get('[data-cy="integration-menu-whatsapp"]').click()
      cy.get('[data-cy="whatsapp-reconnect"]').click()
      cy.get('[data-test="whatsapp-connected-state"]').should('be.visible')
      cy.get('[data-test="whatsapp-business-app-state"]').should('be.visible')
    })
  })

  it('says when Meta has cut the number off, why, and offers to reconnect', () => {
    cy.seedStaffAccount().then((account) => {
      const phoneNumberId = `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '102290129340396', phoneNumberId })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'whatsapp_access_token', value: 'EAA-not-a-real-token' })
      cy.task('db:insertRows', { table: 'whatsapp_disconnections', rows: [{ account_id: account.accountId, phone_number_id: phoneNumberId, event: 'ACCOUNT_OFFBOARDED' }] })
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integration-attention-whatsapp"]').should('contain', 'has stopped working in QuiroFlow').and('contain', 'set up again on the phone')
      cy.get('[data-cy="integration-whatsapp"] [data-cy="integration-status"]').should('contain', 'Disconnected')
      cy.get('[data-cy="integration-fix-whatsapp"]').click()
      cy.get('[data-test="whatsapp-connect-button"]').should('contain.text', 'Reconnect')
    })
  })

  it('disconnects the number and forgets its token, keeping the app secret', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '102290129340397' })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'whatsapp_access_token', value: 'EAA-not-a-real-token' })
      cy.task('db:setWhatsappAppSecret', { accountId: account.accountId, appSecret: 'own-app-secret' })
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integration-menu-whatsapp"]').click()
      cy.get('[data-cy="whatsapp-disconnect"]').click()
      cy.get('[data-cy=confirm-dialog]').should('contain.text', 'Disconnect WhatsApp?')
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('[data-cy="integration-whatsapp"]').should('have.attr', 'data-connected', 'false')
      cy.get('[data-cy="integration-connect-whatsapp"]').should('be.visible')
      cy.task<{ whatsapp_business_account_id: string | null; whatsapp_phone_number_id: string | null }[]>('db:selectRows', {
        table: 'accounts',
        columns: 'whatsapp_business_account_id, whatsapp_phone_number_id',
        match: { id: account.accountId },
      }).should('deep.equal', [{ whatsapp_business_account_id: null, whatsapp_phone_number_id: null }])
      cy.task('db:accountSecretOf', { accountId: account.accountId, name: 'whatsapp_access_token' }).should('be.null')
    })
  })
})
