// A confirmation or reminder switched on with WhatsApp ticked, but no
// WhatsApp template chosen, sends nothing by WhatsApp: a business may only
// start a conversation with an approved template, so the sender skips the
// channel, and the cron still claims each visit, so nothing retries. A clinic
// went a week without a single reminder that way, with every switch on. Both
// settings pages now say so where the gap is.
//
// A fresh account is that clinic: both messages on, WhatsApp only, no template.

describe('WhatsApp message with no template chosen', () => {
  it('warns in Messages on each message WhatsApp would send, and links to WhatsApp', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      // WhatsApp is the only channel: the message reaches nobody.
      cy.get('[data-cy="messages-confirmation"] [data-cy="messages-whatsapp-no-template"]')
        .should('have.attr', 'data-missing', 'nothing')
        .and('contain', 'not being sent to anyone')
      cy.get('[data-cy="messages-reminder"] [data-cy="messages-whatsapp-no-template"]').should('have.attr', 'data-missing', 'nothing')

      // With email beside it, only the WhatsApp copy is missing.
      cy.get('[data-cy="messages-reminder"] [data-cy="channel-email"]').click()
      cy.get('[data-cy="messages-reminder"] [data-cy="messages-whatsapp-no-template"]')
        .should('have.attr', 'data-missing', 'whatsapp')
        .and('contain', 'not going out by WhatsApp')
      // Without WhatsApp ticked there is nothing to warn about.
      cy.get('[data-cy="messages-reminder"] [data-cy="channel-whatsapp"]').click()
      cy.get('[data-cy="messages-reminder"] [data-cy="messages-whatsapp-no-template"]').should('not.exist')
      // Nor for a message that is switched off.
      cy.get('[data-cy="messages-confirmation"] [data-cy="messages-enabled"]').click()
      cy.get('[data-cy="messages-confirmation"] [data-cy="messages-whatsapp-no-template"]').should('not.exist')
      cy.get('[data-cy="messages-confirmation"] [data-cy="messages-enabled"]').click()

      cy.get('[data-cy="messages-confirmation"] [data-cy="messages-whatsapp-no-template-link"]').click()
      cy.location('pathname').should('eq', '/settings/whatsapp')
    })
  })

  it('goes once a template is chosen, and is said beside the empty picker in WhatsApp', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { whatsapp_confirmation_template_name: 'confirmacion_cita' }, match: { id: account.accountId } })
      cy.login(account.email, account.password)

      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('[data-cy="messages-confirmation"] [data-cy="messages-whatsapp-no-template"]').should('not.exist')
      cy.get('[data-cy="messages-reminder"] [data-cy="messages-whatsapp-no-template"]').should('be.visible')

      cy.visit('/settings/whatsapp?tab=plantillas')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-use-needed"]').should('contain', 'Messages sends this by WhatsApp')
      cy.get('[data-template-use="confirmation"] [data-cy="whatsapp-use-needed"]').should('not.exist')
      // Recall has no switch of its own in Messages: staff pick it when they send.
      cy.get('[data-template-use="recall"] [data-cy="whatsapp-use-needed"]').should('not.exist')

      // Typing a name in is enough to take it away.
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-template-name"]').type('recordatorio_cita')
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-use-needed"]').should('not.exist')
    })
  })

  it('says nothing in WhatsApp when Messages does not send by it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { appointment_reminder_enabled: false, appointment_confirmation_channels: ['email'] }, match: { id: account.accountId } })
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp?tab=plantillas')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')
      cy.get('[data-template-use="reminder"]').should('exist')
      cy.get('[data-cy="whatsapp-use-needed"]').should('not.exist')
    })
  })
})
