// Three things that went by without a word: adding somebody who already has a
// record, deleting a bono relatives share along with its owner's record, and
// merging two records that are both signed in to in the app.
describe('Patients: warned before something is lost', () => {
  it('asks before a second record for the same person', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'José', lastName: 'Repetido' })
      const count = () => cy.task<unknown[]>('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId, last_name: 'Repetido' } })
      cy.login(account.email, account.password)
      cy.visit('/patients')
      cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-patient]')
      cy.get('[data-cy=new-menu-patient]').click()
      cy.get('#first-name').type('jose')
      cy.get('#last-name').type('Repetido')
      cy.get('[data-cy=add-patient-save]').click()
      cy.get('[data-cy=confirm-dialog]').should('contain', 'may already be a patient').and('contain', 'José Repetido')
      cy.get('[data-cy=confirm-dialog]').contains('button', 'Go back').click()
      cy.get('[data-cy=confirm-dialog]').should('not.exist')
      count().should('have.length', 1)
      cy.get('[data-cy=add-patient-save]').click()
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.location('pathname', { timeout: 20000 }).should('match', /^\/patients\/[0-9a-f-]{36}$/)
      count().should('have.length', 2)
    })
  })

  it('names who shares the bono that goes with the record', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Dueña' }).then((owner) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Hugo', lastName: 'Familiar' }).then((relative) => {
          cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId: owner.id, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 3, priceCents: 30000 }).then((bono) => {
            cy.task('db:insertRows', { table: 'package_purchase_shares', rows: [{ account_id: account.accountId, package_purchase_id: bono.id, patient_id: relative.id }] })
          })
          cy.login(account.email, account.password)
          cy.visit(`/patients/${owner.id}`)
          cy.get('button[aria-label="More actions"]').click()
          cy.contains('button', 'Delete patient').click()
          cy.get('[data-cy=delete-shared-bono]').should('contain', 'Bono 10 is shared with Hugo Familiar').and('contain', 'Sessions left: 7')
        })
      })
    })
  })

  it('says only one of two app logins survives a merge', () => {
    cy.seedStaffAccount().then((account) => {
      const person = (firstName: string) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Fusionable' }).then((p) => {
          cy.task<{ userId?: string; id?: string }>('db:createLoneUser', { email: `${firstName.toLowerCase()}-${Date.now()}@example.test`, password: 'valencia2026' }).then((u) => {
            cy.task('db:updateRows', { table: 'patients', values: { user_id: u.userId ?? u.id }, match: { id: p.id } })
          })
          return cy.wrap(p)
        })
      person('Primera').then((first) => {
        person('Segunda')
        cy.login(account.email, account.password)
        cy.visit(`/patients/${first.id}`)
        cy.get('button[aria-label="More actions"]').click()
        cy.contains('button', 'Merge with another record').click()
        cy.get('#merge-search').type('Segunda')
        cy.contains('button', 'Segunda Fusionable').click()
        cy.get('[data-cy=merge-app-warning]').should('contain', 'Only the login of the record that stays')
      })
    })
  })
})
