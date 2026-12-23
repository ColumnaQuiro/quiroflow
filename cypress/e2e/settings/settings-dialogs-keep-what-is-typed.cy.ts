// The settings dialogs are the shared ones (UiModal, UiSheet): a click outside
// does not throw away what has been typed, a list that could not be read is
// not shown as an empty one, and a change refused because the account is
// read-only is explained on top of the dialog it was made from, not under it.
const outside = (panel: string) => cy.get(panel).parent().click(10, 200)

describe('Settings dialogs', () => {
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('keeps a half-written template when the page behind is clicked, and says when the forms could not be read', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:startMetaGraphStub', {})
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
      cy.task('db:createDocTemplate', { accountId: account.accountId, title: 'Primera visita', category: 'consent' })
      let down = true
      cy.intercept({ method: 'GET', url: /\/rest\/v1\/doc_templates.*translation_of/ }, (req) => (down ? req.reply({ statusCode: 400, body: { message: 'down' } }) : req.continue()))
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      cy.get('[data-cy="whatsapp-template-new"]').should('not.be.disabled').click()

      cy.get('[data-cy="template-add-button-form"]').click()
      cy.get('[data-cy="template-forms-failed"]')
        .should('contain', 'Could not load the forms')
        .then(() => {
          down = false
        })
      cy.get('[data-cy="template-dialog"]').should('not.contain', 'This clinic has no forms yet')
      cy.get('[data-cy="template-forms-retry"]').click()
      cy.get('[data-cy="template-forms-failed"]').should('not.exist')
      cy.get('[data-cy="template-button-form-select"]').should('contain', 'Primera visita')

      cy.get('[data-cy="template-title"]').type('Recordatorio')
      outside('[data-cy="template-dialog"]')
      cy.get('[data-cy="template-title"]').should('have.value', 'Recordatorio')
      cy.get('[data-cy="template-dialog"] [data-cy="modal-close"]').click()
      cy.get('[data-cy="template-dialog"]').should('not.exist')

      // Nothing typed: a click outside closes it, as before.
      cy.get('[data-cy="whatsapp-template-new"]').click()
      cy.get('[data-cy="template-title"]').should('be.visible')
      outside('[data-cy="template-dialog"]')
      cy.get('[data-cy="template-dialog"]').should('not.exist')
    })
  })

  it('explains a refused change above the dialog it was made from', () => {
    cy.seedStaffAccount().then((account) => {
      cy.setSubscriptionStatus(account.accountId, 'locked')
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      // The daily reminder comes first.
      cy.get('[data-cy=confirm-dialog-cancel]').click()
      cy.get('[data-cy=add-card-dialog-body]').should('not.exist')
      cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-patient]')
      cy.get('[data-cy=new-menu-patient]').click()
      cy.get('#first-name').should('be.visible').type('Nora')
      cy.get('#last-name').type('Inventada')
      cy.get('[data-cy=add-patient-save]').click()
      cy.get('[data-cy=add-card-dialog-body]').should('contain.text', 'That change was not saved.')
      // Cypress refuses to click something covered, so this fails if it is underneath.
      cy.get('[data-cy=confirm-dialog-cancel]').click()
      cy.get('[data-cy=add-card-dialog-body]').should('not.exist')
      cy.get('#first-name').should('have.value', 'Nora')
    })
  })
})
