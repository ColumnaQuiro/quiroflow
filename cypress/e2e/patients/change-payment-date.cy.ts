// A payment recorded on the wrong day is moved to the right one in place.
//
// The only fix used to be removing it and taking it again, which reopened
// the receipt in between and dated the new payment to the day of the
// correction -- the very thing being fixed. Changing the date moves paid_at
// and nothing else: the factura issued for it keeps its own date and record.

// The day in the clinic's time zone (seeded clinics are Europe/Madrid), which
// is the one change_payment_date() works in.
const clinicDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(iso))

function daysAgo(n: number) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('Changing a payment date', () => {
  it('moves a cash payment to an earlier day, leaves its factura alone, and logs it', () => {
    const target = daysAgo(2)
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Fermín', lastName: 'Fecha' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4400, status: 'unpaid' }).then((invoice: any) => {
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=billing`)

          // Taken as cash, which issues a factura for it.
          cy.contains('INV-').should('exist')
          cy.contains('button', 'Take payment').click()
          cy.contains('button', 'Record payment').parents('form').as('form')
          cy.get('@form').contains('button', 'Record payment').click()
          cy.contains('button', 'Recording…').should('not.exist')

          cy.task('db:facturasFor', { patientId: patient.id }).then((before: any) => {
            expect(before, 'a factura for the payment').to.have.length(1)
            const factura = before[0]

            cy.contains('tr', 'Receipt').click()
            cy.contains('[data-cy=ledger-payment]', 'Cash').find('[data-cy=ledger-payment-actions]').click()
            cy.get('[data-cy=payment-change-date]').click()
            cy.get('[data-cy=payment-date-modal]').within(() => {
              // What does not move with it is said before saving.
              cy.get('[data-cy=payment-date-factura]').should('contain', factura.number).and('contain', 'VeriFactu')
              // Keeping the day it already has is not a change.
              cy.get('[data-cy=payment-date-save]').should('be.disabled')
              cy.get('[data-cy=payment-date-input]').clear().type(target)
              cy.get('[data-cy=payment-date-save]').should('not.be.disabled').click()
            })
            cy.contains('Payment moved to').should('be.visible')

            cy.task('db:paymentsFor', { patientId: patient.id }).then((payments: any) => {
              expect(payments, 'still one payment, not a removal and a new one').to.have.length(1)
              expect(clinicDay(payments[0].paid_at)).to.eq(target)
              expect(payments[0].method).to.eq('cash')
              expect(payments[0].amount_cents).to.eq(4400)
              expect(payments[0].invoice_id).to.eq(invoice.id)
            })
            cy.task('db:invoiceById', { invoiceId: invoice.id }).its('status').should('eq', 'paid')

            cy.task('db:facturasFor', { patientId: patient.id }).then((after: any) => {
              expect(after, 'no rectificativa, no new factura').to.have.length(1)
              expect(after[0].number).to.eq(factura.number)
              expect(after[0].issued_at, 'the factura keeps its issue date').to.eq(factura.issued_at)
              expect(after[0].amount_cents).to.eq(factura.amount_cents)
            })

            // Payments are audited in full (20261008070424): exactly one
            // 'updated' row, with paid_at before and after and who did it.
            cy.task('db:auditLogFor', { entityId: factura.payment_id }).then((log: any) => {
              const updates = log.filter((row: any) => row.action === 'updated')
              expect(updates).to.have.length(1)
              expect(updates[0].entity_type).to.eq('payment')
              expect(Object.keys(updates[0].changes)).to.deep.eq(['paid_at'])
              expect(clinicDay(updates[0].changes.paid_at.to)).to.eq(target)
              expect(updates[0].team_member_id, 'and who changed it').to.not.eq(null)
            })

            // A date written straight through the API, around the checks, is refused.
            cy.task('db:writeAsStaff', { email: account.email, password: account.password, op: 'setPaymentPaidAt', paymentId: factura.payment_id, paidAt: new Date().toISOString() }).then((result: any) => {
              expect(result.error).to.contain('change_payment_date')
            })
            // And so is a day that has not happened yet.
            cy.task('db:writeAsStaff', { email: account.email, password: account.password, op: 'changePaymentDate', paymentId: factura.payment_id, paidAt: daysAgo(-3) }).then((result: any) => {
              expect(result.error).to.contain('future')
            })
          })
        })
      })
    })
  })

  it('offers no change on a payment charged through Stripe, and the database refuses one', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Estela', lastName: 'Pasarela' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4400, status: 'paid' }).then((invoice: any) => {
          // Unique per run: the column is unique across accounts.
          cy.task('db:createPayment', { accountId: account.accountId, invoiceId: invoice.id, amountCents: 4400, method: 'card', stripePaymentIntentId: `pi_test_change_date_${Date.now()}` }).then((payment: any) => {
            cy.login(account.email, account.password)
            cy.visit(`/patients/${patient.id}?tab=billing`)
            cy.contains('tr', 'Receipt').click()
            cy.contains('[data-cy=ledger-payment]', 'Card').find('[data-cy=ledger-payment-actions]').click()
            cy.contains('Automatic (card on file)').should('be.visible')
            cy.get('[data-cy=payment-change-date]').should('not.exist')

            cy.task('db:writeAsStaff', { email: account.email, password: account.password, op: 'changePaymentDate', paymentId: payment.id, paidAt: daysAgo(3) }).then((result: any) => {
              expect(result.error).to.contain('payment processor')
            })
          })
        })
      })
    })
  })
})
