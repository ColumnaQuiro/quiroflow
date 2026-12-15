// The order a clinic sells its bonos in (canvas «Ordenar bonos», 15 Dec 2026):
// chosen once in Settings › Bonos for the whole team, and the list a bono is
// sold from on a patient's record follows it, with a search to find one by
// any word of its name.
describe('The order bonos are sold in', () => {
  it('is chosen in Settings, can be set by hand, and is the order of the sale with a search', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 5', sessionCount: 5, priceCents: 22500 })
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 10', sessionCount: 10, priceCents: 40000 })
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono familiar', sessionCount: 8, priceCents: 30000 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Orden', lastName: 'Bonos' }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit('/settings/packages')
        cy.get('[data-cy="settings-list"][data-ready="true"]')

        // A–Z until the clinic says otherwise.
        cy.get('[data-cy="package-sort"]').should('contain', 'Name (A–Z)')
        cy.get('[data-cy="package-name"]').should(($n) => expect([...$n].map((n) => n.textContent)).to.deep.eq(['Bono 5', 'Bono 10', 'Bono familiar']))

        cy.get('[data-cy="package-sort"]').click()
        cy.get('[data-cy="package-sort-price_desc"]').click()
        cy.get('[data-cy="package-sort"]').should('contain', 'Price, highest first')
        cy.get('[data-cy="package-name"]').should(($n) => expect([...$n].map((n) => n.textContent)).to.deep.eq(['Bono 10', 'Bono familiar', 'Bono 5']))
        cy.get('[data-cy="settings-saved"]').should('exist')
        cy.task<{ bono_sort: string }[]>('db:selectRows', { table: 'accounts', columns: 'bono_sort', match: { id: account.accountId } }).its('0.bono_sort').should('eq', 'price_desc')

        // By hand it starts from the order on screen, and the handle moves a row.
        cy.get('[data-cy="package-sort"]').click()
        cy.get('[data-cy="package-sort-custom"]').click()
        cy.get('[data-cy="package-sort-hint"]').should('exist')
        cy.get('[data-cy="package-drag-handle"]').last().focus().trigger('keydown', { key: 'ArrowUp' })
        cy.get('[data-cy="package-name"]').should(($n) => expect([...$n].map((n) => n.textContent)).to.deep.eq(['Bono 10', 'Bono 5', 'Bono familiar']))
        cy.get('[data-cy="settings-saved"]').should('exist')

        // The sale lists them in that order, and finds one by typing.
        cy.visit(`/patients/${patient.id}?tab=billing`)
        cy.get('[data-cy="sell-package-select"]').click()
        cy.get('[data-cy="sell-package-option"]').should('have.length', 3)
        cy.get('[data-cy="sell-package-option"]').eq(0).should('contain', 'Bono 10')
        cy.get('[data-cy="sell-package-option"]').eq(1).should('contain', 'Bono 5')
        cy.get('[data-cy="sell-package-option"]').eq(2).should('contain', 'Bono familiar')
        cy.focused().should('have.attr', 'data-cy', 'sell-package-search').type('famil')
        cy.get('[data-cy="sell-package-option"]').should('have.length', 1)
        cy.focused().type('{enter}')
        cy.get('[data-cy="sell-package-chosen"]').should('contain', 'Bono familiar').and('contain', '8 sessions')
      })
    })
  })
})
