// The dashboard asks an owner without two-factor to turn it on
// (components/dashboard/TwoFactorNotice.vue): not during the trial, not after
// "Not now", and the link lands on the Security tab.
describe('Two-factor notice on the dashboard', () => {
  it('shows to the owner of a paying clinic, opens Security, and stays away after "Not now"', () => {
    cy.seedStaffAccount().then((account) => {
      cy.setSubscriptionStatus(account.accountId, 'active')
      cy.login(account.email, account.password)

      cy.visit('/dashboard')
      cy.get('[data-cy=two-factor-notice-on]', { timeout: 20000 }).click()
      cy.location('search').should('contain', 'tab=security')
      cy.get('[data-testid="two-factor-card"]').should('have.attr', 'data-on', 'false')

      cy.visit('/dashboard')
      cy.get('[data-cy=two-factor-notice-later]', { timeout: 20000 }).click()
      cy.get('[data-cy=two-factor-notice]').should('not.exist')

      cy.intercept('POST', '**/rest/v1/rpc/**').as('reads')
      cy.reload()
      cy.wait('@reads')
      cy.contains('h1', /./, { timeout: 20000 }).should('be.visible')
      cy.get('[data-cy=two-factor-notice]').should('not.exist')
    })
  })

  it('leaves a clinic on trial to its own setup list', () => {
    cy.seedStaffAccount().then((account) => {
      cy.setSubscriptionStatus(account.accountId, 'trialing')
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.contains('h1', /./, { timeout: 20000 }).should('be.visible')
      cy.get('[data-cy=two-factor-notice]').should('not.exist')
    })
  })
})
