// "Quiere cambiar" by hand: the patient rings, cannot make it and has no new
// time yet. The desk marks the visit from its window, and unmarks it the same
// way. Marked, it does not hold the cash close, and a task in Mi día keeps it
// in sight until it has a date.
import { openCashShift } from '../../support/calendar'

// Today and already over, kept inside today (see cash-shift-close.cy.ts).
function endedToday(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 40 * 60000)).toISOString()
}

function openVisit() {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      // The visit's window, as the clinics see it; the suite pins the side panel.
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
    },
  })
  cy.contains('[data-cy=appt-block]', 'Marca Amano', { timeout: 20000 }).click()
  cy.get('[data-cy=checkout-dialog-change-request]', { timeout: 15000 })
}

describe('Marking a visit "Quiere cambiar" by hand', () => {
  it('marks and unmarks it, and the close stops waiting on it meanwhile', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marca', lastName: 'Amano' }).then((patient) => {
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: endedToday(), durationMinutes: 30 }).then((appt) => {
          const status = () => cy.task<{ confirmation_status: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'confirmation_status', match: { id: appt.id } }).then((rows) => rows[0]!.confirmation_status)

          cy.login(account.email, account.password)
          openVisit()
          cy.get('[data-cy=checkout-dialog-change-request]').should('have.attr', 'aria-pressed', 'false').click()
          cy.get('[data-cy=checkout-dialog-change-request]').should('have.attr', 'aria-pressed', 'true')
          status().should('eq', 'reschedule_requested')
          cy.task<{ open: number }>('db:appointmentTasks', { appointmentId: appt.id }).its('open').should('eq', 1)

          // The week view, where the cash icon opens the week's closes: the
          // calendar would otherwise come back in the day view set above.
          cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'week') })
          openCashShift()
          cy.get('[data-cy=shift-awaiting-date]').should('contain', '1 visit wants to move')
          cy.get('[data-cy=shift-unprocessed]').should('not.exist')
          cy.get('[data-cy=shift-close]').should('not.be.disabled')

          openVisit()
          cy.get('[data-cy=checkout-dialog-change-request]').should('have.attr', 'aria-pressed', 'true').click()
          cy.get('[data-cy=checkout-dialog-change-request]').should('have.attr', 'aria-pressed', 'false')
          status().should('eq', null)
          cy.task<{ open: number; done: number }>('db:appointmentTasks', { appointmentId: appt.id }).should((t) => {
            expect(t.open).to.eq(0)
            expect(t.done).to.eq(1)
          })
        })
      })
    })
  })
})
