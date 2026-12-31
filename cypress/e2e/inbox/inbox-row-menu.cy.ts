// Right-click on a conversation in the list: what its ··· does, without
// opening it, which is what marks it read.
describe('Inbox, right-click on a conversation', () => {
  it('marks it unread and read, snoozes with a way back, assigns and archives it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Irene', lastName: 'Soto' }).then((p) => {
        cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: p.id, phoneNumber: '+34600555111', direction: 'inbound', bodyPreview: 'Hola', createdAt: new Date(Date.now() - 600_000).toISOString() })
        const row = () => cy.get(`[data-cy=inbox-row][data-key="${p.id}"]`)

        cy.login(account.email, account.password)
        cy.visit('/inbox')
        cy.get('[data-cy=inbox-list]').should('have.attr', 'data-ready', 'true')

        // Never opened, so unread: read, then unread again, both from the menu.
        row().rightclick()
        cy.get('[data-cy=row-menu-unread]').should('have.text', 'Mark as read').click()
        cy.get('[data-cy=inbox-row-menu]').should('not.exist')
        row().rightclick()
        cy.get('[data-cy=row-menu-unread]').should('have.text', 'Mark as unread').click()
        row().rightclick()
        cy.get('[data-cy=row-menu-unread]').should('have.text', 'Mark as read')

        // A second step and back, with a real mouse; Escape closes it.
        cy.get('[data-cy=row-menu-snooze]').trustedClick()
        cy.get('[data-cy=inbox-row-menu]').contains('Back').trustedClick()
        cy.get('[data-cy=row-menu-assign]').trustedClick()
        cy.get('[data-cy=row-menu-owner]').first().click()
        cy.get('[data-cy=inbox-row-menu]').should('not.exist')
        row().rightclick()
        cy.get('[data-cy=row-menu-assign]').click()
        cy.get('[data-cy=row-menu-owner]').first().should('have.attr', 'aria-checked', 'true')
        cy.get('body').type('{esc}')
        cy.get('[data-cy=inbox-row-menu]').should('not.exist')

        row().rightclick()
        cy.get('[data-cy=row-menu-archive]').should('have.text', 'Archive').click()
        row().should('not.exist')
        // The conversation was never opened by any of it.
        cy.get('[data-cy=thread-message]').should('not.exist')
      })
    })
  })
})
