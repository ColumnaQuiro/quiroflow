import { seedVisit } from '../../support/calendar'

// The calendar does not hear about what another desk does, so a visit on
// screen can be old. Saving over it by id alone moved a visit that had been
// cancelled meanwhile, and turned a cancelled one into a no-show -- each
// reported as done, and each telling the patient about it.
describe('A visit changed on another screen', () => {
  function drag(target: Cypress.Chainable<JQuery<HTMLElement>>, dy: number) {
    target.then(($el) => {
      const r = $el[0].getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      cy.wrap($el).trigger('pointerdown', { pointerId: 7, clientX: x, clientY: y, button: 0, pointerType: 'mouse' })
      cy.window().trigger('pointermove', { pointerId: 7, clientX: x, clientY: y + dy / 2 })
      cy.window().trigger('pointermove', { pointerId: 7, clientX: x, clientY: y + dy })
      cy.window().trigger('pointerup', { pointerId: 7, clientX: x, clientY: y + dy })
    })
  }

  it('does not move a visit cancelled meanwhile', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Vieja', 'Pantalla', 10, 0, { confirmationStatus: 'confirmed' }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        cy.visit('/calendar')
        cy.calendarView('day')
        cy.get('[data-cy=day-column-head]').should('exist')
        cy.contains('[data-cy=appt-block]', 'Vieja Pantalla').should('exist')
        cy.task<{ starts_at: string }>('db:appointmentById', { appointmentId }).then((before) => {
          cy.task('db:setAppointmentStatus', { appointmentId, status: 'cancelled' })
          drag(cy.contains('[data-cy=appt-block]', 'Vieja Pantalla'), 80)
          cy.contains('h2', 'Reschedule appointment').should('be.visible')
          cy.contains('button', 'Move appointment').click()
          cy.contains("The appointment wasn't moved").should('be.visible')
          cy.task<{ starts_at: string; status: string; rescheduled: boolean }>('db:appointmentById', { appointmentId }).then((after) => {
            expect(after.starts_at).to.eq(before.starts_at)
            expect(after.status).to.eq('cancelled')
            expect(after.rescheduled).to.eq(false)
          })
        })
      })
    })
  })
})
