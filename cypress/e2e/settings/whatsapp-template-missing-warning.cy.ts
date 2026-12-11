// A confirmation or reminder switched on with WhatsApp ticked, but no
// WhatsApp template chosen, sends nothing by WhatsApp: a business may only
// start a conversation with an approved template, so the sender skips the
// channel, and the cron still claims each visit, so nothing retries. A clinic
// went a week without a single reminder that way, with every switch on. The
// message's panel in Settings › Messages says so where the gap is, beside the
// template it needs.
//
// A fresh account is that clinic: both messages on, WhatsApp only, no
// template. Connected here, with Meta's list read from the Graph stub, so
// "not created" is something the page knows rather than guesses.

type Account = { accountId: string; email: string; password: string }

function connect(account: Account) {
  cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
  cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
}

function open(key: string) {
  cy.get('body').then(($body) => {
    if ($body.find('[data-cy="message-panel"]').length) cy.get('[data-cy="side-panel-close"]').click()
  })
  cy.get(`[data-cy="whatsapp-default-row"][data-default-key="${key}"] [data-cy="message-open"]`).click()
  cy.get('[data-cy="message-panel"]').should('be.visible')
}

const panel = (selector: string) => cy.get(`[data-cy="message-panel"] ${selector}`)

describe('WhatsApp message with no template chosen', () => {
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('warns on each message WhatsApp would send, and offers the draft beside it', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [] })
      connect(account)
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      // WhatsApp is the only channel: the message reaches nobody.
      open('confirmation')
      panel('[data-cy="messages-whatsapp-no-template"]').should('have.attr', 'data-missing', 'nothing').and('contain', 'not sent to anyone')
      // What fixes it is right there.
      panel('[data-cy="whatsapp-default-action"]').should('contain', 'Review draft')

      open('reminder')
      panel('[data-cy="messages-whatsapp-no-template"]').should('have.attr', 'data-missing', 'nothing')
      // With email beside it, only the WhatsApp copy is missing.
      panel('[data-cy="channel-email"]').check()
      panel('[data-cy="messages-whatsapp-no-template"]').should('have.attr', 'data-missing', 'whatsapp').and('contain', 'does not go out by WhatsApp')
      // Without WhatsApp ticked there is nothing to warn about.
      panel('[data-cy="channel-whatsapp"]').uncheck()
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')

      // Nor for a message that is switched off.
      open('confirmation')
      panel('[data-cy="messages-enabled"]').click().should('have.attr', 'aria-checked', 'false')
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')
      panel('[data-cy="messages-enabled"]').click().should('have.attr', 'aria-checked', 'true')
      panel('[data-cy="messages-whatsapp-no-template"]').should('be.visible')
    })
  })

  it('goes once a template is chosen', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [{ name: 'confirmacion_cita', language: 'es', status: 'APPROVED', body: 'Hola {{1}}, tu cita queda confirmada.' }] })
      connect(account)
      cy.task('db:updateRows', { table: 'accounts', values: { whatsapp_confirmation_template_name: 'confirmacion_cita' }, match: { id: account.accountId } })
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      open('confirmation')
      panel('[data-cy="whatsapp-default-status"]').should('contain', 'Ready')
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')

      open('reminder')
      panel('[data-cy="messages-whatsapp-no-template"]').should('be.visible')
      // Choosing one is enough to take it away.
      panel('[data-cy="whatsapp-use-other"]').click()
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-template-select"]').select('confirmacion_cita|es')
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')

      // Recall has no switch of its own: staff pick it when they send.
      open('recall')
      panel('[data-cy="whatsapp-default-status"]').should('contain', 'Not created')
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')
    })
  })

  it('says nothing when the message is not sent by WhatsApp', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', { templates: [] })
      connect(account)
      cy.task('db:updateRows', { table: 'accounts', values: { appointment_reminder_enabled: false, appointment_confirmation_channels: ['email'] }, match: { id: account.accountId } })
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      cy.get('[data-default-key="confirmation"] [data-cy="whatsapp-default-status"]').should('contain', 'Not by WhatsApp')
      cy.get('[data-default-key="reminder"] [data-cy="message-channels"]').should('contain', 'Off')
      cy.get('[data-cy="message-switch-reminder"]').should('have.attr', 'aria-checked', 'false')

      open('confirmation')
      panel('[data-cy="message-template"]').should('not.exist')
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')
      open('reminder')
      panel('[data-cy="messages-whatsapp-no-template"]').should('not.exist')
    })
  })
})
