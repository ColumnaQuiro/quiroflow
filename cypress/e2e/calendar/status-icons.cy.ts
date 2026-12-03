// Visits not firm yet keep their type's colour and carry a small badge --
// a clock, a globe, two arrows -- instead of the dashed border that hid the
// colour; the gear can still ask for the dashed border, and can drop the
// check on confirmed visits (canvas "Estado de la cita sin borde discontinuo",
// approved 3 Dec 2026).
import { seedVisit } from '../../support/calendar'

function openCalendar() {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.removeItem('quiroflow-calendar-view')
    },
  })
}
const block = (name: string) => cy.contains('[data-cy=appt-block]', name, { timeout: 20000 })
// The grid's wrapper carries data-cy; the painted block inside it is the one with data-size.
const painted = (name: string) => block(name).find('[data-size]')
const expectBorder = (name: string, style: string) => painted(name).should(($el) => expect(getComputedStyle($el[0]!).borderTopStyle).to.eq(style))

describe('Calendar status icons', () => {
  it('draws unconfirmed visits in their colour with a badge, and the dashed border when asked', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        cy.task('db:updateRows', { table: 'appointment_types', values: { color: '#4f46e5' }, match: { id: type.id } })
        seedVisit(account, null, 'Sin', 'Confirmar', 10, 0, { appointmentTypeId: type.id, confirmationStatus: 'pending' })
        seedVisit(account, null, 'Quiere', 'Cambiar', 11, 0, { appointmentTypeId: type.id, confirmationStatus: 'reschedule_requested' })
        seedVisit(account, null, 'Ya', 'Confirmada', 12, 0, { appointmentTypeId: type.id, confirmationStatus: 'confirmed' }).then(() => {
          cy.login(account.email, account.password)
          openCalendar()

          // The default: every visit filled in its type's colour, a badge saying the rest.
          block('Sin Confirmar').should('have.attr', 'data-stage', 'pending').find('[data-cy=appt-status-badge][data-kind=pending]').should('exist')
          block('Quiere Cambiar').find('[data-cy=appt-status-badge][data-kind=resched]').should('exist')
          block('Ya Confirmada').find('[data-cy=appt-status-badge][data-kind=confirmed]').should('exist')
          expectBorder('Sin Confirmar', 'solid')
          painted('Sin Confirmar').should(($el) => expect(getComputedStyle($el[0]!).backgroundColor).to.eq('rgb(79, 70, 229)'))

          // The gear: the old dashed border, for whoever prefers it.
          cy.get('[data-cy=calendar-display]').click()
          cy.get('[data-cy=calendar-status-look-icon]').should('have.attr', 'aria-checked', 'true')
          cy.get('[data-cy=calendar-status-look-dashed]').click().should('have.attr', 'aria-checked', 'true')
          cy.get('[data-cy=calendar-confirmed-check]').should('not.exist')
          cy.get('[data-cy=calendar-settings-close]').click()

          expectBorder('Sin Confirmar', 'dashed')
          block('Sin Confirmar').find('[data-cy=appt-status-badge]').should('not.exist')
          expectBorder('Quiere Cambiar', 'dashed')
          cy.window().then((win) => expect(JSON.parse(win.localStorage.getItem('quiroflow-calendar-view') ?? '{}').statusLook).to.eq('dashed'))

          // Back to the badges, without the check on confirmed visits.
          cy.get('[data-cy=calendar-display]').click()
          cy.get('[data-cy=calendar-status-look-icon]').click()
          cy.get('[data-cy=calendar-confirmed-check]').should('have.attr', 'aria-checked', 'true').click().should('have.attr', 'aria-checked', 'false')
          cy.get('[data-cy=calendar-settings-close]').click()

          block('Ya Confirmada').find('[data-cy=appt-status-badge]').should('not.exist')
          block('Sin Confirmar').find('[data-cy=appt-status-badge][data-kind=pending]').should('exist')

          // Kept for the next visit to the calendar.
          cy.reload()
          block('Ya Confirmada').should('exist').find('[data-cy=appt-status-badge]').should('not.exist')
          expectBorder('Sin Confirmar', 'solid')
        })
      })
    })
  })
})
