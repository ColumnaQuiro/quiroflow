// The visit's "salida" (CalendarCheckoutDialog): with the patient in the
// clinic, a click on their visit opens one screen that charges the visit and
// books the next one, behind one button -- where the panel took five clicks
// (open, check in, process, book next, book).
//
// The suite pins clicks to the full panel (cypress/support/e2e.ts); this spec
// asks for the checkout, as a person does from the calendar's gear.
import { seedVisit } from '../../support/calendar'

// Checked in ten minutes ago: in the clinic now, whatever hour the suite runs.
function tenMinutesAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 10 * 60000)).toISOString()
}

describe('The one-screen checkout', () => {
  it('charges the visit and books the next one in one press', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Salida', 'Rapida', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId }) => {
          cy.login(account.email, account.password)
          cy.visit('/calendar', {
            onBeforeLoad: (win) => {
              win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
              win.localStorage.setItem('quiroflow-calendar-view', JSON.stringify({ openOn: 'checkout' }))
            },
          })
          cy.contains('[data-cy=appt-block]', 'Salida Rapida', { timeout: 20000 }).click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
            // No visit after today: the first free time is proposed and ticked.
            cy.get('[data-cy=checkout-slot][data-state=picked]').should('have.length', 1).and('have.attr', 'aria-checked', 'true')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Charge').and('contain', 'book').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ status: string; total_cents: number }[]>('db:selectRows', { table: 'invoices', columns: 'status, total_cents', match: { patient_id: patientId } }).then((invoices) => {
            expect(invoices.map((i) => i.status)).to.deep.equal(['paid'])
            expect(invoices[0]!.total_cents).to.eq(4500)
          })
          cy.task<{ status: string; starts_at: string }[]>('db:selectRows', { table: 'appointments', columns: 'status, starts_at', match: { patient_id: patientId } }).then((visits) => {
            expect(visits).to.have.length(2)
            expect(visits.filter((v) => v.status === 'completed')).to.have.length(1)
            const next = visits.find((v) => v.status === 'booked')!
            expect(new Date(next.starts_at).getTime(), 'the next visit is ahead').to.be.greaterThan(Date.now())
          })
        })
      })
    })
  })
})
