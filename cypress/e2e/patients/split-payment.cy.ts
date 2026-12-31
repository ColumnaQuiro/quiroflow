describe('Splitting a payment across methods', () => {
  it('records a single payment as separate cash + card entries and pays off the invoice', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Cora', lastName: 'Cashcard' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 5000 }).then(() => {
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=billing`)

          // openTakePayment() snapshots the invoice list synchronously at
          // click-time, before it's necessarily loaded -- wait for the
          // invoice to actually render in the ledger (same `invoices` fetch
          // unpaidInvoices derives from) first, or the picker opens with
          // nothing selected.
          cy.contains('INV-').should('exist')
          cy.contains('button', 'Take payment').click()

          // First row defaults to the full 50,00 € balance in cash -- split it
          // into €30 cash + €20 card instead of two separate submissions.
          cy.get('[data-cy=charge-split]').click()
          cy.get('[data-cy=charge-amount]').eq(0).clear().type('30')
          // The second amount is the rest, without typing it.
          cy.get('[data-cy=charge-amount]').eq(1).should('have.value', '20.00')
          cy.get('[data-cy=charge-method]').eq(1).select('Card')

          cy.get('[data-cy=charge-total]').should('contain', '50,00')
          cy.get('[data-cy=charge-submit]').click()

          // Cobrar closes on success
          // and the invoice is fully paid off.
          cy.get('[data-cy=charge-sheet]').should('not.exist')
          cy.contains('Outstanding').parent().should('contain', '0,00 €')

          // One row for the receipt, saying how it was paid.
          cy.contains('[data-cy=ledger-row]', 'INV-').find('[data-cy=ledger-paid-with]').should('contain.text', 'Cash 30,00').and('contain.text', 'Card 20,00')
        })
      })
    })
  })
})
