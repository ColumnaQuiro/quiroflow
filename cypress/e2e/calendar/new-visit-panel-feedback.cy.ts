import { dateInputValue, openNewAppointmentPanel } from '../../support/calendar'

// A practitioner who is not working at the chosen time used to be a disabled
// card in the new-visit panel: the front desk could not pick them at all, so
// a patient seen on a day the practitioner had closed (a Saturday favour, an
// extra morning) could not be booked from the panel. Moving a visit there was
// already allowed after "¿… de todos modos?"; booking now works the same way:
// the card can be chosen, says "Not working then", and booking asks first.

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

function tomorrow(h = 0, m = 0) {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, m, 0, 0)
  return d
}

// 08:00-20:00 every day except tomorrow, which is off.
function offTomorrow(): Record<string, [string, string][]> {
  const off = DAY_KEYS[tomorrow().getDay()]
  return Object.fromEntries(DAY_KEYS.map((d) => [d, d === off ? [] : [['08:00', '20:00']]]))
}

describe('Booking with a practitioner outside their hours', () => {
  it('lets the card be chosen, asks before booking, and books when told to', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: offTomorrow() })
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Irene', lastName: 'Fuera' })

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.contains('select', 'Work week').select('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      openNewAppointmentPanel()

      cy.get('[data-cy=create-sheet]').within(() => {
        cy.get('[data-cy=create-patient-search]').type('Irene')
        cy.contains('[data-cy=create-patient-result]', 'Irene Fuera').click()
        cy.contains('[data-cy=create-type]', 'Ajuste').click()
        cy.get('input[type="date"]').clear().type(dateInputValue(tomorrow()))
        cy.get('input[type="time"]').clear().type('10:00')

        // Away from the owner first, so choosing them back is a real choice
        // of a card that is out of hours, not the one already selected.
        cy.contains('[data-cy=create-practitioner]', 'No practitioner').click()
        cy.contains('[data-cy=create-practitioner]', 'Test Owner')
          .should('contain.text', 'Not working then')
          .and('not.be.disabled')
          .click()
          .should('have.attr', 'aria-checked', 'true')
        // Free of bookings, but not "free": the panel says why it will ask.
        cy.get('[data-cy=create-free]').should('not.exist')
        cy.get('[data-cy=create-off-hours]').should('contain.text', 'is not working')
        cy.get('[data-cy=create-send-confirmation]').uncheck()
        cy.get('[data-cy=create-submit]').should('not.be.disabled').click()
      })

      cy.get('[data-cy=confirm-dialog]').should('contain.text', 'outside working hours')
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('[data-cy=create-sheet]').should('not.exist')

      cy.get('[aria-label="Next"]').click()
      cy.contains('[data-cy=appt-block]', 'Irene Fuera').should('exist')
    })
  })
})

// The search orders matches by their last attended visit, most recent first:
// the regular is booked far more often than a namesake who came once, or never.
describe('Patient search in the new-visit panel', () => {
  it('puts the patient seen most recently first, ahead of the alphabet', () => {
    cy.seedStaffAccount().then((account) => {
      const daysAgo = (n: number) => {
        const d = new Date()
        d.setDate(d.getDate() - n)
        d.setHours(10, 0, 0, 0)
        return d.toISOString()
      }
      const patient = (firstName: string, lastName: string) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName })
      // Alphabetically: Aguado, Benet, Zurita. By activity: Zurita (last
      // week), Benet (a year ago), Aguado (never). A cancelled visit
      // yesterday does not count for Aguado.
      patient('Nerea', 'Aguado').then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysAgo(1), status: 'cancelled' })
      })
      patient('Nerea', 'Benet').then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysAgo(365), status: 'completed' })
      })
      patient('Nerea', 'Zurita').then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysAgo(7), status: 'completed' })
      })

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      openNewAppointmentPanel()
      cy.get('[data-cy=create-sheet]').within(() => {
        cy.get('[data-cy=create-patient-search]').type('Nerea')
        cy.get('[data-cy=create-patient-result]').should('have.length', 3)
        cy.get('[data-cy=create-patient-result]').eq(0).should('contain.text', 'Zurita')
        cy.get('[data-cy=create-patient-result]').eq(1).should('contain.text', 'Benet')
        cy.get('[data-cy=create-patient-result]').eq(2).should('contain.text', 'Aguado')
      })
    })
  })
})
