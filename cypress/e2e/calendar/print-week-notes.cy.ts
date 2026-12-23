import type { StaffAccount } from '../../support/commands'
import { seedVisit } from '../../support/calendar'

// Printing the week: a sheet per practitioner with each visit's note and the
// patient's under it, or, with «Con notas» off in the ··· menu, everyone on
// one sheet without notes. On until turned off, and the choice survives a
// reload. The sheets are in the DOM only while printing and never on screen,
// so they are read there with window.print stubbed.

function printWeek() {
  cy.get('[data-cy=calendar-more]').click()
  cy.get('[data-cy=calendar-print-button]').click()
  cy.get('@print').should('have.been.called')
}

function openWeek() {
  cy.visit('/calendar')
  // The seven-day week, so today is in it on a weekend too.
  cy.calendarView('week')
  cy.contains('[data-cy=appt-block]', 'Ana').should('exist')
  cy.window().then((win) => cy.stub(win, 'print').as('print'))
}

describe('Printing the week with notes', () => {
  it('prints a sheet per practitioner with both notes from the start, and one sheet without once turned off, which is remembered', () => {
    cy.seedStaffAccount().then((account: StaffAccount) => {
      seedVisit(account, null, 'Ana', 'Ambas', 10, 0).then(({ patientId, appointmentId }) => {
        cy.task('db:updateRows', { table: 'appointments', values: { note: 'Traer la resonancia' }, match: { id: appointmentId } })
        cy.task('db:updateRows', { table: 'patients', values: { sticky_note: 'Prefiere por la tarde' }, match: { id: patientId } })
      })
      seedVisit(account, null, 'Diego', 'Nada', 12, 0)
      cy.login(account.email, account.password)

      openWeek()
      printWeek()
      cy.get('[data-cy=calendar-print-week-notes]').should('have.length', 1)
      cy.contains('[data-cy=calendar-print-week-visit]', 'Ana Ambas').should('contain.text', 'Traer la resonancia').find('em').should('have.text', 'Prefiere por la tarde')
      cy.contains('[data-cy=calendar-print-week-visit]', 'Diego Nada').find('.qfp-note').should('not.exist')
      cy.get('[data-cy=calendar-print-week]').should('not.exist')
      cy.window().then((win) => win.dispatchEvent(new Event('afterprint')))
      cy.get('[data-cy=calendar-print]').should('not.exist')

      cy.get('[data-cy=calendar-more]').click()
      cy.get('[data-cy=calendar-print-notes]').should('have.attr', 'aria-checked', 'true').click()
      cy.get('[data-cy=calendar-print-notes]').should('have.attr', 'aria-checked', 'false')

      openWeek()
      printWeek()
      cy.get('[data-cy=calendar-print-week]').should('contain.text', 'Ana Ambas').and('not.contain.text', 'Traer la resonancia')
      cy.get('[data-cy=calendar-print-week-notes]').should('not.exist')
    })
  })

  it('has no switch on the day, whose sheets always carry the notes', () => {
    cy.seedStaffAccount().then((account: StaffAccount) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=calendar-more]').click()
      cy.get('[data-cy=calendar-print-button]').should('exist')
      cy.get('[data-cy=calendar-print-notes]').should('not.exist')
    })
  })
})
