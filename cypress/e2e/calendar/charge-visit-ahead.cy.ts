// Charging a visit before it happens, at the desk.
//
// A visit that has not happened yet raises nothing when it is opened, and the
// salida used to stop there: "No hay nada que cobrar", with no way to take the
// money a patient was handing over for tomorrow. It is charged now exactly as
// it is once they have come -- the same checkout, nothing ticked until the desk
// picks how -- and the visit stays booked, because paying ahead is not having
// come: it can still be cancelled, the money then goes back, and it is closed
// when it happens. Bonos ahead: charge-bono-ahead.cy.ts.
//
// The suite pins clicks to the full panel (cypress/support/e2e.ts); these
// take the app's own behaviour, where every click opens the salida.
import { seedVisit } from '../../support/calendar'

function tomorrowAt(h: number): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}

// An hour ago, or midnight: today and already over (a one-minute visit),
// whatever hour the suite runs.
function anHourAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 60 * 60000)).toISOString()
}

function openCalendar() {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
    },
  })
}

describe('Charging a visit ahead', () => {
  it('charges tomorrow’s visit without completing it, and gives the money back when it is cancelled', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        seedVisit(account, null, 'Paga', 'Antes', 10, 0, { appointmentTypeId: type.id, startsAt: tomorrowAt(10) }).then(({ patientId, appointmentId }) => {
          cy.login(account.email, account.password)
          openCalendar()
          cy.get('[aria-label="Next"]').click()
          cy.contains('[data-cy=appt-block]', 'Paga Antes', { timeout: 20000 }).click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            // Still to come: the same checkout as on the day, not "nothing to
            // charge" -- and nothing ticked, so opening it charges nothing.
            cy.get('[data-cy=checkout-dialog-nothing-to-charge]').should('not.exist')
            cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('contain', 'Charge this visit').and('not.contain', 'ahead')
            cy.get('[data-cy=checkout-money]').should('have.attr', 'aria-checked', 'false')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('not.contain', 'Charge')
            cy.get('[data-cy=checkout-money]').should('contain', '45,00').click().should('have.attr', 'aria-checked', 'true')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Charge')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ status: string; total_cents: number }[]>('db:selectRows', { table: 'invoices', columns: 'status, total_cents', match: { appointment_id: appointmentId } }).then((invoices) => {
            expect(invoices.map((i) => i.status)).to.deep.equal(['paid'])
            expect(invoices[0]!.total_cents).to.eq(4500)
          })
          // Paid, and still to come: not completed, nobody has arrived.
          cy.task<{ status: string; checked_in_at: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'status, checked_in_at', match: { id: appointmentId } }).then(([visit]) => {
            expect(visit!.status).to.eq('booked')
            expect(visit!.checked_in_at).to.eq(null)
          })

          cy.contains('[data-cy=appt-block]', 'Paga Antes').click()
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=visit-checkout-paid-ahead]', { timeout: 15000 }).should('be.visible')
            cy.get('[data-cy=checkout-dialog-cancel]').click()
          })
          // Taken at the desk, not through Stripe: given back, and said so.
          // formatEur puts a no-break space before the €.
          cy.get('[data-cy=cancel-prepaid]', { timeout: 15000 }).should('contain', 'They paid 45,00 € ahead.').and('not.contain', 'by card')
          cy.get('[data-cy=cancel-prepaid-refund]').click()
          cy.get('[data-cy=confirm-cancel]').click()
          cy.get('[data-cy=cancel-sheet]', { timeout: 20000 }).should('not.exist')

          cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).its('0.status').should('eq', 'cancelled')
          cy.task<{ total_cents: number }[]>('db:selectRows', { table: 'invoices', columns: 'total_cents', match: { patient_id: patientId, is_refund: true } }).then((refunds) => {
            expect(refunds.map((r) => r.total_cents)).to.deep.equal([-4500])
          })
          cy.task<{ amount_cents: number; method: string }[]>('db:selectRows', { table: 'payments', columns: 'amount_cents, method', match: { patient_id: patientId } }).then((payments) => {
            expect(payments.map((p) => p.amount_cents).sort((x, y) => x - y)).to.deep.equal([-4500, 4500])
            // Handed back the way it came in, not marked as a card refund.
            expect(payments.every((p) => p.method === payments[0]!.method)).to.eq(true)
          })
        })
      })
    })
  })

  it('closes a visit paid ahead once it has happened', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        seedVisit(account, null, 'Ya', 'Pagada', 10, 0, { appointmentTypeId: type.id, startsAt: anHourAgo(), durationMinutes: 1 }).then(({ patientId, appointmentId }) => {
          cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId, appointmentId, totalCents: 4500, status: 'paid' }).then((invoice) => {
            cy.task('db:createPayment', { accountId: account.accountId, patientId, invoiceId: invoice.id, amountCents: 4500, method: 'cash', purpose: 'visit' })
          })
          cy.login(account.email, account.password)
          openCalendar()
          cy.contains('[data-cy=appt-block]', 'Ya Pagada', { timeout: 20000 }).click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=visit-checkout-finish]', { timeout: 15000 }).should('be.visible')
            cy.get('[data-cy=checkout-dialog-nothing-to-charge]').should('not.exist')
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Close the visit')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
          cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).its('0.status').should('eq', 'completed')
        })
      })
    })
  })
})
