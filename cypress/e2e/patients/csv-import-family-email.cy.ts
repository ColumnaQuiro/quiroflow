// A family shares one email. The "Other system" import used to take the email
// alone as proof that a row was somebody already here, so a child's row
// replaced their parent's name and date of birth. The file is in the encoding
// Excel gives a CSV in Spanish, with a row whose last cells are missing and
// the surname's column first: each of those used to spoil or refuse the file.
describe('Importing a CSV with a family that shares one email', () => {
  it('adds the child beside the parent, with the accents and the names right', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Clara', lastName: 'Ejemplo', email: 'familia@example.com' })
      cy.login(account.email, account.password)
      cy.visit('/patients/import')
      const csv = 'Last name,First name,Email,Móvil\nEjemplo,Íñigo,familia@example.com,600111333\nPeña,Rubén\n'
      const contents = Cypress.Buffer.from(csv, 'latin1')
      cy.get('[data-cy=import-file]', { timeout: 20000 }).selectFile({ contents, fileName: 'familia.csv' }, { force: true })
      cy.contains('2 rows detected.', { timeout: 15000 }).should('be.visible')
      cy.get('[data-cy=import-continue]').click()
      cy.contains('dt', 'Will import').next().should('have.text', '2')
      cy.get('[data-cy=import-run]').click()
      cy.get('[data-cy=import-run]', { timeout: 20000 }).should('not.exist')
      cy.task('db:patientCount', { accountId: account.accountId }).should('eq', 3)
      for (const [firstName, lastName] of [['Clara', 'Ejemplo'], ['Íñigo', 'Ejemplo'], ['Rubén', 'Peña']]) {
        cy.task('db:patientByName', { accountId: account.accountId, firstName, lastName }).should('not.eq', null)
      }
    })
  })
})
