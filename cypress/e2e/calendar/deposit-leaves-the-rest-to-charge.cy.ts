import { assertDayGridShows, yesterday } from '../../support/calendar'

// A visit booked online with a deposit has a paid receipt for the deposit
// alone. The checkout read that as the visit being paid -- "Already paid" on a
// 100 € first visit with 50 € down -- and nothing could charge the rest.
const bookedDay = yesterday()

describe('A visit with only its deposit paid', () => {
  it('charges the rest in one press, on the same receipt', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<any>('db:createAppointmentType', { accountId: account.accountId, name: 'First visit', durationMinutes: 45, defaultPriceCents: 10000 }).then((type) => {
        cy.task<any>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Senda', lastName: 'Halfpaid' }).then((patient) => {
          const startsAt = new Date(bookedDay)
          startsAt.setHours(10, 0, 0, 0)
          cy.task<any>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: startsAt.toISOString() }).then((appt) => {
            cy.task('db:updateRows', { table: 'appointments', values: { appointment_type_id: type.id }, match: { id: appt.id } })
            cy.task<any>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, appointmentId: appt.id, invoiceNumber: 'INV-DEPOSIT', totalCents: 5000, status: 'paid' }).then((invoice) => {
              cy.task('db:addInvoiceLine', { accountId: account.accountId, invoiceId: invoice.id, description: 'First visit (deposit)', priceCents: 5000 })
              cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, invoiceId: invoice.id, amountCents: 5000, method: 'card', purpose: 'visit' })

              cy.login(account.email, account.password)
              cy.visit('/calendar')
              cy.calendarView('day')
              cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
              cy.get('[aria-label="Previous"]').click()
              assertDayGridShows(bookedDay)
              cy.contains('Senda Halfpaid').should('be.visible').click({ force: true })

              cy.get('[data-cy=appt-sheet]').within(() => {
                cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).within(() => {
                  // \s: formatMoney puts a no-break space before the euro sign.
                  cy.get('[data-cy=checkout-process]').invoke('text').should('match', /charge 50,00\s€/)
                  cy.get('[data-cy=checkout-process]').click()
                })
                cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')
              })

              cy.task<any[]>('db:invoicesForAppointment', { appointmentId: appt.id }).then((rows) => {
                expect(rows, 'one receipt for the visit').to.have.length(1)
                expect(rows[0].id).to.eq(invoice.id)
                expect(rows[0].total_cents, 'at the whole price').to.eq(10000)
                expect(rows[0].status).to.eq('paid')
                expect(rows[0].payments.map((p: any) => p.amount_cents), 'the deposit and the rest').to.deep.eq([5000, 5000])
              })
              cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appt.id } }).should('deep.equal', [{ status: 'completed' }])
            })
          })
        })
      })
    })
  })
})
