// The screens read what is left before they write, and cannot see a payment
// another screen is saving at that very moment, so the database is what
// refuses the second one (20261229101000). Asked of it directly, as a member
// of the team: no screen gets that far.
describe('A receipt or a bono already paid in full', () => {
  it('takes no more money from a person', () => {
    cy.seedStaffAccount().then((account) => {
      const { email, password, accountId, clinicId } = account
      cy.task<{ id: string }>('db:createPatient', { accountId, clinicId, firstName: 'Pilar', lastName: 'Pagada' }).then((patient) => {
        const row = { account_id: accountId, patient_id: patient.id, method: 'cash' }
        const pay = (extra: Record<string, unknown>) => cy.task<{ error: string | null }>('db:writeAsStaff', { email, password, op: 'insertPayment', payment: { ...row, ...extra } })
        cy.task<{ id: string }[]>('db:insertRows', { table: 'invoices', rows: [{ account_id: accountId, patient_id: patient.id, invoice_number: `R-${Date.now()}`, status: 'unpaid', total_cents: 4400 }] }).then(([invoice]) => {
          const visit = { invoice_id: invoice!.id, purpose: 'visit' }
          pay({ ...visit, amount_cents: 2000 }).its('error').should('eq', null)
          pay({ ...visit, amount_cents: 2400 }).its('error').should('eq', null)
          pay({ ...visit, amount_cents: 2400 }).its('error').should('contain', 'Nothing is left to pay on this receipt')
        })
        cy.task<{ id: string }>('db:createPackagePurchase', { accountId, patientId: patient.id, priceCents: 20000, owedCents: 20000 }).then((bono) => {
          const paid = { package_purchase_id: bono.id, purpose: 'bono', amount_cents: 20000 }
          pay(paid).its('error').should('eq', null)
          pay(paid).its('error').should('contain', 'Nothing is left to pay on this bono')
        })
      })
    })
  })

  it('says a price is too high instead of showing the database error', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marta', lastName: 'Cara' })
      cy.login(account.email, account.password)
      cy.visit('/billing/new')
      cy.get('[data-cy=receipt-patient-search]').type('Marta')
      cy.get('[data-cy=receipt-patient-option]').click()
      cy.get('[data-cy=receipt-line-description]').first().type('Visita')
      cy.get('[data-cy=receipt-line-price]').first().type('99999999')
      cy.contains('button', 'Create receipt').click()
      cy.contains('That amount is too high').should('be.visible')
    })
  })
})
