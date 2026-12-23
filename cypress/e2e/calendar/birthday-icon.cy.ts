// A visit that falls on the patient's birthday carries a cake beside the name,
// the way PracticeHub draws it. It is one more of the gear's "What a visit
// shows", so a person switches it off there like the others.
import { todayAt } from '../../support/calendar'

function openCalendar() {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      // Day view: the default work week has no Saturday or Sunday.
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.removeItem('quiroflow-calendar-view')
    },
  })
}
const block = (name: string) => cy.contains('[data-cy=appt-block]', name, { timeout: 20000 })

// Today's month and day, in a year long past: a birthday, not a newborn.
function birthdayToday(): string {
  const d = new Date()
  return `1988-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// Any other day of the year.
function birthdayNotToday(): string {
  const d = new Date()
  d.setMonth(d.getMonth() + 6)
  return `1990-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('Calendar birthday icon', () => {
  it('draws a cake on the visit of a patient whose birthday it is, and the gear switches it off', () => {
    cy.seedStaffAccount().then((account) => {
      const visit = (first: string, dateOfBirth: string, h: number) =>
        cy
          .task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: 'Prueba', dateOfBirth })
          .then((patient) =>
            cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, roomId: null, startsAt: todayAt(h, 0), durationMinutes: 45 }),
          )
      visit('Cumple', birthdayToday(), 10)
      visit('Otrodia', birthdayNotToday(), 12).then(() => {
        cy.login(account.email, account.password)
        openCalendar()

        block('Cumple').find('[data-cy=appt-block-birthday]').should('exist').and('have.attr', 'data-flag', 'birthday')
        // The painted block inside the grid's wrapper carries the label.
        block('Cumple').find('[data-size]').should('have.attr', 'aria-label').and('contain', 'Birthday today')
        block('Otrodia').should('exist').find('[data-cy=appt-block-birthday]').should('not.exist')

        // The gear: one more aviso, on by default, and off on a click.
        cy.get('[data-cy=calendar-display]').click()
        cy.get('[data-cy=calendar-aviso-birthday]').should('contain.text', 'Birthday')
        cy.get('[data-cy=calendar-aviso-birthday]').should('have.attr', 'aria-checked', 'true').click().should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=calendar-display-panel] [data-cy=side-panel-close]').click()
        block('Cumple').find('[data-cy=appt-block-birthday]').should('not.exist')
        cy.window().then((win) => expect(JSON.parse(win.localStorage.getItem('quiroflow-calendar-view') ?? '{}').avisos.birthday).to.eq(false))

        // Kept, and back on.
        cy.reload()
        block('Cumple').should('exist').find('[data-cy=appt-block-birthday]').should('not.exist')
        cy.get('[data-cy=calendar-display]').click()
        cy.get('[data-cy=calendar-aviso-birthday]').click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=calendar-display-panel] [data-cy=side-panel-close]').click()
        block('Cumple').find('[data-cy=appt-block-birthday]').should('exist')
      })
    })
  })
})
