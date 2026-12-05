import { todayAt } from '../../support/calendar'

// The patient record's back arrow went to /patients whatever opened it.
// Opened from an appointment in the calendar ("Chart"), that dropped the
// receptionist on the patient list, with the day they were working on gone.
// It now goes back to the calendar on that same day, and still to the list
// -- with its search -- when the list is where it was opened from.
describe("The patient record's back arrow", () => {
  it('returns to the calendar, on the same day, when opened from an appointment', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Vuelta', lastName: 'Agenda' }).then((patient) => {
        // Three weeks out: never the week the calendar opens on by itself.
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
          cy.visit(`/calendar?appointment=${appt.id}`)
          cy.get('[data-cy=appt-sheet]').should('be.visible').and('contain.text', 'Vuelta Agenda')
          cy.get('[data-cy=appt-sheet]').contains('a', 'Chart').click()

          cy.location('pathname').should('eq', `/patients/${patient.id}`)
          cy.get('[data-cy=patient-back]').should('have.attr', 'aria-label', 'Back to the calendar')
          // Moving between the record's tabs does not lose the way back.
          cy.get('[role=tab]').contains('Appointments').click()
          cy.location('search').should('contain', 'tab=appointments')
          cy.get('[data-cy=patient-back]').click()

          cy.location('pathname').should('eq', '/calendar')
          // The day is read once and dropped from the address.
          cy.location('search').should('not.contain', 'date=')
          // The grid is on that visit's day, three weeks out, not today.
          cy.contains('[data-cy=appt-block]', 'Vuelta Agenda').should('be.visible')
        })
      })
    })
  })

  it('returns to the patient list, search kept, when opened from the list', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Vuelta', lastName: 'Lista' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit('/patients')
        // The search box is in the server-rendered HTML, so typing can start
        // before Vue has hydrated it, and those first keystrokes are lost:
        // CI saw '?q=uelta+lista' and '?q=elta+lista'. Type once it is live.
        cy.get('#__nuxt').should(($root) => {
          expect(($root[0] as any).__vue_app__?.$nuxt?.isHydrating, 'Nuxt hydrating').to.equal(false)
        })
        cy.get('input[name=search][type=search]').type('vuelta lista')
        // The search reaches the address after its debounce; the only patient
        // here is listed before that, so wait for it rather than click first.
        cy.location('search').should('contain', 'q=vuelta')
        cy.contains('a', 'Vuelta Lista').click()

        cy.location('pathname').should('eq', `/patients/${patient.id}`)
        cy.get('[data-cy=patient-back]').should('have.attr', 'aria-label', 'Back to patients').click()

        cy.location('pathname').should('eq', '/patients')
        cy.get('input[name=search][type=search]').should('have.value', 'vuelta lista')
      })
    })
  })

  it('goes to the patient list when opened from anywhere else', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Vuelta', lastName: 'Directa' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)
        cy.get('[data-cy=patient-back]').should('have.attr', 'href', '/patients')
      })
    })
  })
})
