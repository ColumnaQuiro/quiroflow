// «No vino» on a visit already marked done and paid. It took removing the
// payment in Dinero, undoing the visit, marking the miss and annulling the
// factura. Now it is one dialog, which asks only what happened to the money.

type Row = Record<string, any>

function openPaidVisit(run: (ctx: { account: Row; patient: Row; appointment: Row }) => void) {
  cy.seedStaffAccount().then((account: Row) => {
    cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: 'Novino' }).then((patient: any) => {
      cy.task('db:createAppointment', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        patientId: patient.id,
        practitionerId: account.teamMemberId,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        status: 'completed',
      }).then((appointment: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4500, status: 'paid', appointmentId: appointment.id }).then((invoice: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, invoiceId: invoice.id, amountCents: 4500, method: 'card' }).then((payment: any) => {
            cy.task('db:createFactura', { accountId: account.accountId, patientId: patient.id, paymentId: payment.id, number: 'F-2026-0001', kind: 'simplified', description: 'Sesión de quiropráctica', amountCents: 4500 })
            cy.login(account.email, account.password)
            cy.visit('/calendar')
            cy.calendarView('day')
            cy.contains('Lucía Novino', { timeout: 20000 }).click({ force: true })
            cy.get('[data-cy=charged-no-show]').click()
            cy.get('[data-cy=charged-no-show-dialog]').should('contain', 'Lucía did not come on')
            cy.contains('The visit has a payment of 45,00\u00a0€ by card. What happened to it?').should('be.visible')
            run({ account, patient, appointment })
          })
        })
      })
    })
  })
}
const confirm = () => {
  cy.get('[data-cy=charged-no-show-confirm]').click()
  cy.get('[data-cy=charged-no-show-dialog]').should('not.exist')
}
const statusOf = (id: string) => cy.task<Row>('db:appointmentById', { appointmentId: id }).its('status')

describe('No-show on a visit already paid', () => {
  it('takes the payment off and annuls its factura when it was never made', () => {
    openPaidVisit(({ account, patient, appointment }) => {
      cy.contains('The payment is removed and factura F-2026-0001 annulled.').should('be.visible')
      confirm()
      statusOf(appointment.id).should('eq', 'no_show')
      cy.task('db:paymentsFor', { patientId: patient.id }).should('have.length', 0)
      cy.task<Row[]>('db:facturasFor', { patientId: patient.id }).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]!.annulled_at).to.be.a('string')
      })
      cy.task('db:verifyFacturaChain', { accountId: account.accountId }).should('deep.eq', [])
    })
  })

  it('keeps the money on the account when they leave it for the next visit', () => {
    openPaidVisit(({ patient, appointment }) => {
      cy.get('[data-cy=outcome-credit]').check()
      confirm()
      statusOf(appointment.id).should('eq', 'no_show')
      cy.task<Row[]>('db:facturasFor', { patientId: patient.id }).then((rows) => {
        expect(rows, 'the factura stands: the money was taken').to.have.length(1)
        expect(rows[0]!.annulled_at).to.eq(null)
      })
      cy.visit(`/patients/${patient.id}?tab=money`)
      // Paid ahead of any charge: the next visit is charged from it (spendableCreditOf).
      cy.contains('[data-cy=money-paid-ahead]', '45,00 €').should('be.visible')
    })
  })
})
