// More money than the receipt owes: the receipt takes its part, the rest is
// the patient's credit, and one button puts that credit on a bono they owe.
//
// Somebody paid 432 EUR towards a bono with a 60 EUR visit's receipt open, and
// all of it went on the receipt: the bono still read as owed in full.
describe('Paying more than a receipt owes', () => {
  function open(withBono: boolean) {
    return cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Overpaid' }).then((patient) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 6000 })
        if (withBono) {
          cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 24', sessionsTotal: 24, sessionsUsed: 0, priceCents: 100000, owedCents: 100000 })
        }
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=billing`)
        cy.contains('INV-').should('exist')
        cy.contains('button', 'Take payment').click()
        cy.contains('button', 'Record payment').parents('form').as('paymentForm')
        cy.get('@paymentForm').find('input[type="number"]').eq(0).clear().type('432')
        cy.get('[data-cy=payment-excess]').should('contain', '60,00 €').and('contain', '372,00 €')
        cy.get('@paymentForm').contains('button', 'Record payment').click()
        cy.get('[data-cy=excess-credit]').should('contain', '372,00 €')
        return cy.wrap(patient, { log: false })
      }),
    )
  }
  type Payment = { amount_cents: number; purpose: string; method: string; invoice_id: string | null; package_purchase_id: string | null }
  const payments = (patientId: string) => cy.task<Payment[]>('db:selectRows', { table: 'payments', columns: 'amount_cents, purpose, method, invoice_id, package_purchase_id', match: { patient_id: patientId } })
  const creditLeft = (patientId: string) => cy.task<{ amount_cents: number }[]>('db:selectRows', { table: 'account_credits', columns: 'amount_cents', match: { patient_id: patientId } }).then((rows) => rows.reduce((sum, r) => sum + r.amount_cents, 0))

  it('keeps the rest as credit and puts it on the bono with one click', () => {
    open(true).then((patient) => {
      payments(patient.id).then((rows) => {
        expect(rows).to.have.length(2)
        expect(rows.find((p) => p.invoice_id)).to.include({ amount_cents: 6000, purpose: 'visit' })
        expect(rows.find((p) => !p.invoice_id)).to.include({ amount_cents: 37200, purpose: 'on_account' })
      })
      creditLeft(patient.id).should('eq', 37200)

      cy.get('[data-cy=excess-use-on-bono]').should('contain', '372,00 €').click()
      cy.get('[data-cy=excess-credit]').should('not.exist')
      cy.contains('372,00 € paid of 1000,00 €').scrollIntoView().should('be.visible')
      payments(patient.id).then((rows) => {
        expect(rows.find((p) => p.package_purchase_id)).to.include({ amount_cents: 37200, purpose: 'bono', method: 'credit' })
      })
      creditLeft(patient.id).should('eq', 0)
    })
  })

  it('only says so when no bono is owed', () => {
    open(false).then((patient) => {
      cy.get('[data-cy=excess-use-on-bono]').should('not.exist')
      cy.get('[data-cy=excess-close]').click()
      cy.get('[data-cy=excess-credit]').should('not.exist')
      creditLeft(patient.id).should('eq', 37200)
    })
  })

  it('does the same on the receipt’s own page', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Overpaid' }).then((patient) => {
        cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 6000 }).then((invoice) => {
          cy.login(account.email, account.password)
          cy.visit(`/billing/${invoice.id}`)
          cy.contains('button', 'Record payment').parents('form').find('input[type="number"]').clear().type('100')
          cy.contains('button', 'Record payment').click()
          cy.get('[data-cy=excess-credit]').should('contain', '40,00 €')
          creditLeft(patient.id).should('eq', 4000)
        })
      })
    })
  })
})
