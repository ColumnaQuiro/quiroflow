// "60,00 € unpaid since…", with a Collect button, stays on screen on every tab
// of the record. It was read once, on opening, so it went on asking for a
// receipt the Money tab had just been paid -- beside an "Owed now" that already
// said nothing. A desk that believes the notice charges twice.
describe('The unpaid notice', () => {
  function openMoney(firstName: string, then: (ctx: { account: any; patient: any }) => void) {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Avisada' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, invoiceNumber: 'INV-AV-1', totalCents: 6000, status: 'unpaid' }).then(() => {
          cy.login(account.email, account.password)
          cy.intercept('POST', '**/rest/v1/rpc/patient_overview*').as('overview')
          cy.visit(`/patients/${patient.id}?tab=money`)
          cy.get('[data-cy=record-unpaid]', { timeout: 20000 }).should('contain', '60,00')
          // The panel takes the receipts as they are when it opens.
          cy.contains('[data-cy=ledger-row]', 'INV-AV-1').should('exist')
          then({ account, patient })
        })
      })
    })
  }

  it('goes when the receipt is paid, without reading the summary again', () => {
    openMoney('Paga', () => {
      cy.contains('button', 'Take payment').click()
      cy.contains('button', 'Record payment').click()

      cy.get('[data-cy=record-unpaid]').should('not.exist')
      cy.get('[data-cy=record-balance]').should('contain', 'settled')
      cy.get('@overview.all').should('have.length', 1)
    })
  })

  it('says what is left when only part of it is paid', () => {
    openMoney('Parte', () => {
      cy.contains('button', 'Take payment').click()
      cy.contains('button', 'Record payment').parents('form').as('form')
      cy.get('@form').find('input[type="number"]').eq(0).clear().type('45')
      cy.get('@form').contains('button', 'Record payment').click()

      cy.get('[data-cy=record-unpaid]').should('contain', '15,00').and('not.contain', '60,00')
    })
  })

  // The money is kept while the session lasts; somebody at another desk may
  // have charged this patient since.
  it('is up to date on coming back to the record', () => {
    openMoney('Vuelve', ({ account, patient }) => {
      cy.get('[data-cy=patient-back]').click()
      cy.location('pathname').should('eq', '/patients')
      cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, invoiceNumber: 'INV-AV-2', totalCents: 4000, status: 'unpaid' })
      cy.contains('a', 'Vuelve Avisada').click()
      cy.get('[data-cy=record-unpaid]', { timeout: 20000 }).should('contain', '100,00')
    })
  })
})
