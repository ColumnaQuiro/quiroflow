// «Probar con datos de ejemplo» (useSampleData, *_sample_data.sql): a clinic
// loads twelve invented patients, sees them marked «Ejemplo», and deletes them
// in one go from the dashboard -- leaving what it created itself.
describe('Sample data', () => {
  it('loads from Settings › Import, is marked, and is deleted from the dashboard', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Propio', lastName: 'Paciente' })
      cy.login(account.email, account.password)

      cy.visit('/settings/import')
      cy.get('[data-cy=sample-data-section-load]', { timeout: 20000 }).click()
      cy.get('[data-cy=sample-data-section-clear]', { timeout: 20000 }).should('be.visible')
      cy.task<{ id: string }[]>('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId, is_sample: true } })
        .its('length').should('eq', 12)

      // The twelve sit beside the patient the clinic made itself.
      cy.task('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId } })
        .its('length').should('eq', 13)

      cy.visit('/patients')
      cy.get('[data-cy=sample-mark]', { timeout: 20000 }).should('have.length.at.least', 1)

      cy.visit('/dashboard')
      cy.get('[data-cy=sample-data-banner]', { timeout: 20000 }).should('contain', '12')
      cy.get('[data-cy=sample-data-clear]').click()
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('[data-cy=sample-data-banner]').should('not.exist')

      cy.task('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId, is_sample: true } })
        .its('length').should('eq', 0)
      cy.task<{ first_name: string }[]>('db:selectRows', { table: 'patients', columns: 'first_name', match: { account_id: account.accountId } })
        .then((rows) => expect(rows.map((r) => r.first_name)).to.deep.equal(['Propio']))
    })
  })
})
