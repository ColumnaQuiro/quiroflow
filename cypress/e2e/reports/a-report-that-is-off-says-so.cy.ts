// The accounts of «Cuentas y colaboradores», opened by address with the module
// off, told the clinic's owner they lacked permission and to ask the owner.
describe('A report that belongs to a module the clinic has off', () => {
  it('says it is off, and where to turn it on', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/reports/accounts')
      cy.get('[data-cy=report-module-off]', { timeout: 20000 }).should('contain', 'This report is not switched on')
      cy.get('[data-cy=report-no-permission]').should('not.exist')
      cy.contains('a', 'Go to Settings').should('have.attr', 'href', '/settings/collaborators')
    })
  })

  it('refuses a photo link on a read-only account as read-only', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Foto' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.setSubscriptionStatus(account.accountId, 'locked')
        cy.request({ method: 'POST', url: '/api/photo-upload/create-token', body: { patientId: patient.id }, failOnStatusCode: false }).its('status').should('eq', 423)
      })
    })
  })
})
