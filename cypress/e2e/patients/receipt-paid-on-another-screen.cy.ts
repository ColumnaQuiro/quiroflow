// The same receipt open on two screens, paid on one of them. The other still
// shows it as unpaid, and used to act on that: a second payment with a second
// factura, a write-off on top of the money, or a void receipt with a payment
// on it. The payment made "elsewhere" is written straight to the database here,
// which is all another screen's payment is to this one.
describe('A receipt paid on another screen since this one opened', () => {
  type Row = Record<string, unknown>
  const rows = (table: string, columns: string, match: Row) => cy.task<Row[]>('db:selectRows', { table, columns, match })

  function open(path: (ids: { patientId: string; invoiceId: string }) => string) {
    return cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Tina', lastName: 'Twoscreens' }).then((patient) =>
        cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 6000 }).then((invoice) => {
          cy.login(account.email, account.password)
          cy.visit(path({ patientId: patient.id, invoiceId: invoice.id }))
          return cy.wrap({
            invoiceId: invoice.id,
            payElsewhere: () => {
              cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, invoiceId: invoice.id, amountCents: 6000, method: 'cash' })
              cy.task('db:updateRows', { table: 'invoices', match: { id: invoice.id }, values: { status: 'paid' } })
            },
          }, { log: false })
        }),
      ),
    )
  }
  const paidOnce = (invoiceId: string) => {
    rows('payments', 'amount_cents, method', { invoice_id: invoiceId }).should('deep.equal', [{ amount_cents: 6000, method: 'cash' }])
    rows('invoices', 'status', { id: invoiceId }).should('deep.equal', [{ status: 'paid' }])
  }

  it('is not charged again on its own page', () => {
    open(({ invoiceId }) => `/billing/${invoiceId}`).then(({ invoiceId, payElsewhere }) => {
      cy.contains('button', 'Record payment').parents('form').find('input[type="number"]').clear().type('60')
      payElsewhere()
      cy.contains('button', 'Record payment').click()
      cy.contains('li', 'Cash').should('contain', '60,00 €')
      paidOnce(invoiceId)
    })
  })

  it('is not voided', () => {
    open(({ invoiceId }) => `/billing/${invoiceId}`).then(({ invoiceId, payElsewhere }) => {
      cy.contains('button', 'Void receipt').should('not.be.disabled').click()
      payElsewhere()
      cy.get('[role=dialog]').contains('button', 'Void').click()
      cy.contains('has payments recorded against it').should('exist')
      paidOnce(invoiceId)
    })
  })

  it('is not charged again on the patient’s ledger', () => {
    open(({ patientId }) => `/patients/${patientId}?tab=billing`).then(({ invoiceId, payElsewhere }) => {
      cy.contains('INV-').should('exist')
      cy.contains('button', 'Take payment').click()
      cy.contains('button', 'Record payment').should('not.be.disabled')
      payElsewhere()
      cy.contains('button', 'Record payment').click()
      cy.contains('Nothing is left to pay on this receipt').should('be.visible')
      paidOnce(invoiceId)
    })
  })

  it('is not written off', () => {
    open(({ patientId }) => `/patients/${patientId}?tab=billing`).then(({ invoiceId, payElsewhere }) => {
      cy.get('[data-cy=ledger-row]').contains('INV-').click()
      cy.get('[data-cy=ledger-row-detail]').contains('button', 'Write off').click()
      payElsewhere()
      cy.get('[role=dialog]').contains('button', 'Write off').click()
      cy.contains('Nothing is left to pay on this receipt').should('exist')
      paidOnce(invoiceId)
    })
  })
})

describe('A quick receipt with a line filled in by half', () => {
  it('asks for what is missing instead of charging for a line it leaves out', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Quique', lastName: 'Quickreceipt' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/billing/new?patient_id=${patient.id}`)
        cy.get('[data-cy=receipt-patient-selected]').should('exist')
        cy.get('[data-cy=receipt-form]').as('form')
        cy.get('@form').find('input[type=text]').eq(0).type('Session')
        cy.get('@form').find('input[type=number]').eq(1).type('50')
        cy.contains('button', 'Add line').click()
        cy.get('@form').find('input[type=number]').eq(3).type('20')
        cy.contains('button', 'Create receipt').click()
        cy.contains('Every line needs a description').should('be.visible')
        cy.task('db:selectRows', { table: 'invoices', columns: 'id', match: { patient_id: patient.id } }).should('have.length', 0)

        cy.get('@form').find('input[type=text]').eq(1).type('Tape')
        cy.contains('button', 'Create receipt').click()
        cy.location('pathname').should('match', /^\/billing\/(?!new)/)
        cy.task('db:selectRows', { table: 'invoices', columns: 'total_cents', match: { patient_id: patient.id } }).should('deep.equal', [{ total_cents: 7000 }])
      })
    })
  })
})
