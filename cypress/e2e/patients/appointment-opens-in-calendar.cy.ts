import { todayAt } from '../../support/calendar'

// A visit in the patient's Appointments tab opens in the calendar: the
// calendar moves to that visit's day and opens its panel, rather than landing
// on this week and leaving the front desk to page forward and find it.
describe("A visit in the patient's Appointments tab", () => {
  it('opens on its own day in the calendar, with its panel open', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Agenda',
        lastName: 'Enlace',
      }).then((patient) => {
        // Three weeks out: never the week the calendar opens on.
        const later = new Date(todayAt(11, 0))
        later.setDate(later.getDate() + 21)
        // On a weekday: the calendar opens on the work week, which has no
        // Saturday or Sunday, so from a weekend run three weeks out is one.
        while (later.getDay() === 0 || later.getDay() === 6) later.setDate(later.getDate() + 1)
        cy.task<{ id: string }>('db:createAppointment', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          patientId: patient.id,
          practitionerId: account.teamMemberId,
          startsAt: later.toISOString(),
        }).then((appt) => {
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=appointments`)

          // The time is a real link, for the keyboard and a new tab.
          cy.get('[data-cy=open-in-calendar]').should('have.attr', 'href', `/calendar?appointment=${appt.id}`)

          // A click anywhere on the row goes there too -- here, its status pill.
          cy.get('[data-cy=patient-appointment-row]').first().contains('Booked').click()

          cy.location('pathname').should('eq', '/calendar')
          cy.get('[data-cy=appt-sheet]').should('be.visible').and('contain.text', 'Agenda Enlace')
          // The link is consumed, so a reload does not reopen the panel.
          cy.location('search').should('not.contain', 'appointment=')
          // The grid is on that visit's day, not this week.
          cy.get('body').type('{esc}')
          cy.get('[data-cy=appt-sheet]').should('not.exist')
          cy.contains('[data-cy=appt-block]', 'Agenda Enlace').should('be.visible')
        })
      })
    })
  })

  it('says so when the visit is gone', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar?appointment=00000000-0000-0000-0000-000000000000')
      cy.contains('That appointment is no longer in the calendar.').should('be.visible')
      cy.location('search').should('not.contain', 'appointment=')
    })
  })
})
