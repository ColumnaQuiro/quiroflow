// A bono someone else bought and shared with a patient (a family bono) is
// left out of their green "available" figure -- the money is the owner's --
// so their file used to say nothing until the front desk opened Money. They
// get a violet pill of their own beside the balance, counting sessions, and
// the patients list says it under the Saldo cell. The owner's file does not
// change.
describe('A bono shared with a patient', () => {
  it('shows a violet pill on their file and in the patients list, never on the owner', () => {
    cy.seedStaffAccount().then((account) => {
      const mk = (firstName: string, lastName: string) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName })
      mk('Dueña', 'Pildora').then((owner) => {
        mk('Recibe', 'Pildora').then((receiver) => {
          mk('Dos', 'Pildora').then((both) => {
            cy.task<{ id: string }>('db:createPackagePurchase', {
              accountId: account.accountId,
              patientId: owner.id,
              packageName: 'Bono 10 ajustes',
              sessionsTotal: 10,
              sessionsUsed: 7,
              priceCents: 40000,
              owedCents: 0,
            }).then((ajustes) => {
              cy.task<{ id: string }>('db:createPackagePurchase', {
                accountId: account.accountId,
                patientId: owner.id,
                packageName: 'Bono 5 masajes',
                sessionsTotal: 5,
                sessionsUsed: 4,
                priceCents: 20000,
                owedCents: 0,
              }).then((masajes) => {
                cy.task('db:sharePackageWith', { accountId: account.accountId, packagePurchaseId: ajustes.id, patientId: receiver.id })
                cy.task('db:sharePackageWith', { accountId: account.accountId, packagePurchaseId: ajustes.id, patientId: both.id })
                cy.task('db:sharePackageWith', { accountId: account.accountId, packagePurchaseId: masajes.id, patientId: both.id })

                cy.login(account.email, account.password)

                // One shared bono: the sessions left on it.
                cy.visit(`/patients/${receiver.id}`)
                cy.get('[data-cy=shared-bono-pill]').should('have.text', 'Shared bono · 3 left').click()
                cy.get('[data-cy=shared-bono-popover]')
                  .should('contain.text', 'Bono 10 ajustes')
                  .and('contain.text', '3 of 10 left')
                  .and('contain.text', 'Shared by Dueña Pildora')
                  .find('a')
                  .should('have.attr', 'href', `/patients/${receiver.id}?tab=money`)
                // Escape closes it, like every other menu.
                cy.get('body').type('{esc}')
                cy.get('[data-cy=shared-bono-popover]').should('not.exist')

                // Two: how many, not a sum of ajustes and massages; the detail separates them.
                cy.visit(`/patients/${both.id}`)
                cy.get('[data-cy=shared-bono-pill]').should('have.text', '2 shared bonos').click()
                cy.get('[data-cy=shared-bono-row]').should('have.length', 2)
                cy.get('[data-cy=shared-bono-popover]').should('contain.text', '1 of 5 left').and('contain.text', '3 of 10 left')

                // The owner: their own bonos are in their green, and nothing violet.
                cy.visit(`/patients/${owner.id}`)
                cy.get('[data-cy=balance-pill]').should('be.visible')
                cy.get('[data-cy=shared-bono-pill]').should('not.exist')

                // The patients list: a second line under the balance.
                cy.visit('/patients')
                cy.get('input[type="search"]').type('Pildora')
                cy.contains('tr', 'Recibe Pildora').find('[data-cy=patient-row-shared-bono]').should('have.text', 'Shared · 3 left')
                cy.contains('tr', 'Dos Pildora').find('[data-cy=patient-row-shared-bono]').should('have.text', '2 shared')
                cy.contains('tr', 'Dueña Pildora').find('[data-cy=patient-row-shared-bono]').should('not.exist')
              })
            })
          })
        })
      })
    })
  })
})
