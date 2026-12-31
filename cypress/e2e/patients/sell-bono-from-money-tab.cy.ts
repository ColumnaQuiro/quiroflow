// Selling a bono from the patient's Money tab. The sale form sat at the foot
// of the Bonos card, under every bono the patient had ever had, and the only
// buttons at the top were Cobrar and Vender producto -- which opens the
// product catalogue, empty in a clinic that sells no products. Reception
// looked there for "sell a bono" and concluded it could not be done (19 Nov).

describe('Selling a bono from the Money tab', () => {
  it('sells a bono from Take payment, and offers no product without products', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 12', sessionCount: 12, priceCents: 52800 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Mona', lastName: 'Moneytab' }).then((patient: any) => {
        cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 10, priceCents: 46000 })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=money`)

        cy.get('[data-cy=bono-card]', { timeout: 20000 }).should('have.length', 1)
        // Nothing owed, so it opens on what can be sold.
        cy.get('[data-cy=charge-open]').click()
        cy.get('[data-cy=charge-nothing-owed]').should('be.visible')
        // No product has been set up, so the catalogue is not offered.
        cy.get('[data-cy=charge-product]').should('not.exist')
        cy.get('[data-cy=charge-bono]').click()

        // The choice opens with the cursor in its search: typing finds the bono.
        cy.focused().should('have.attr', 'data-cy', 'sell-package-search')
        cy.get('[data-cy=sell-package-option]').contains('Bono 12').should('exist')
        cy.focused().type('12{enter}')
        cy.get('[data-cy=sell-package-chosen]').should('contain.text', 'Bono 12')
      })
    })
  })
})
