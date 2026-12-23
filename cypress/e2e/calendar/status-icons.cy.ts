// Visits not firm yet keep their type's colour and carry a small line icon --
// a clock (unconfirmed, booked online or not), two arrows (wants to move) --
// instead of the dashed border that hid the colour (canvas "Estado de la cita
// sin borde discontinuo", 3 Dec 2026). A confirmed visit carries nothing
// (canvas "Ajustes del calendario: versión simple", 6 Dec 2026), and each icon
// is one of the gear's switches.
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
  it('draws unconfirmed visits in their colour with an icon, and the gear switches it off', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        cy.task('db:updateRows', { table: 'appointment_types', values: { color: '#4f46e5' }, match: { id: type.id } })
        seedVisit(account, null, 'Sin', 'Confirmar', 10, 0, { appointmentTypeId: type.id, confirmationStatus: 'pending' })
        seedVisit(account, null, 'Quiere', 'Cambiar', 11, 0, { appointmentTypeId: type.id, confirmationStatus: 'reschedule_requested' })
        seedVisit(account, null, 'Ya', 'Confirmada', 12, 0, { appointmentTypeId: type.id, confirmationStatus: 'confirmed' }).then(() => {
          cy.login(account.email, account.password)
          openCalendar()

          // Every visit in its type's colour, an icon saying it is not firm yet.
          block('Sin Confirmar').should('have.attr', 'data-stage', 'pending').find('[data-cy=appt-status-badge][data-kind=pending]').should('have.attr', 'data-flag', 'pending')
          block('Quiere Cambiar').find('[data-cy=appt-status-badge][data-kind=resched]').should('have.attr', 'data-flag', 'resched')
          // Confirmed: no mark at all.
          block('Ya Confirmada').should('have.attr', 'data-stage', 'confirmed').find('[data-cy=appt-status-badge]').should('not.exist')
          expectBorder('Sin Confirmar', 'solid')
          expectBorder('Quiere Cambiar', 'solid')
          // Tint + bar (canvas "Calendario — lujo y simplicidad", 6 Dec 2026):
          // a soft wash of the type behind the name, the colour itself as a
          // bar down the left edge.
          painted('Sin Confirmar').should(($el) => expect(getComputedStyle($el[0]!).backgroundColor).not.to.eq('rgb(79, 70, 229)'))
          painted('Sin Confirmar').find('[data-cy=appt-block-bar]').should('exist')

          // The gear: "Not confirmed" off takes the clock away, and only it.
          cy.get('[data-cy=calendar-display]').click()
          cy.get('[data-cy=calendar-aviso-pending]').should('have.attr', 'aria-checked', 'true').click().should('have.attr', 'aria-checked', 'false')
          cy.get('[data-cy=calendar-display-panel] [data-cy=side-panel-close]').click()

          block('Sin Confirmar').find('[data-cy=appt-status-badge]').should('not.exist')
          expectBorder('Sin Confirmar', 'solid')
          block('Quiere Cambiar').find('[data-cy=appt-status-badge][data-kind=resched]').should('exist')
          cy.window().then((win) => expect(JSON.parse(win.localStorage.getItem('quiroflow-calendar-view') ?? '{}').avisos.pending).to.eq(false))

          // Kept for the next visit to the calendar, and back on.
          cy.reload()
          block('Sin Confirmar').should('exist').find('[data-cy=appt-status-badge]').should('not.exist')
          block('Quiere Cambiar').find('[data-cy=appt-status-badge][data-kind=resched]').should('exist')
          cy.get('[data-cy=calendar-display]').click()
          cy.get('[data-cy=calendar-aviso-pending]').click().should('have.attr', 'aria-checked', 'true')
          cy.get('[data-cy=calendar-display-panel] [data-cy=side-panel-close]').click()
          block('Sin Confirmar').find('[data-cy=appt-status-badge][data-kind=pending]').should('exist')
        })
      })
    })
  })
})
