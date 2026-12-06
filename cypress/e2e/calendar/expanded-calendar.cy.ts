import { todayAt } from '../../support/calendar'

// "Expand the calendar": the toolbar button folds the sidebar to its icons
// and shows the month as one row over the grid, giving the week's room
// columns the width for the patients' names. Hovering a visit marks, in that
// row, the days the patient comes this month, for as long as it is hovered.
//
// And the date controls: ‹ › and "Today" come first and never move. With the
// date in front of them, each change in its length slid the arrows under the
// pointer, so pressing ‹ repeatedly missed.

describe('The expanded calendar', () => {
  it('folds the sidebar, shows the month, and marks the hovered patient\'s days', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      // Another day of the same month: the 1st, or the 2nd when today is the 1st.
      const other = new Date()
      other.setDate(other.getDate() === 1 ? 2 : 1)
      other.setHours(10, 0, 0, 0)
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marcada', lastName: 'Varias Veces' }).then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: todayAt(10) })
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: other.toISOString() })
      })

      cy.login(account.email, account.password)
      // The full week, so today is on screen whichever day this runs.
      cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'week') })
      // The month row is there with the full menu too, not only expanded.
      cy.get('[data-collapsed]').should('have.attr', 'data-collapsed', 'false')
      cy.get('[data-cy=calendar-month-strip]').should('be.visible')

      cy.get('[data-cy=calendar-wide]').click()
      cy.get('[data-cy=calendar-wide]').should('have.attr', 'aria-pressed', 'true')
      cy.get('[data-collapsed]').should('have.attr', 'data-collapsed', 'true')
      cy.get('[data-cy=calendar-month-strip]').should('be.visible')
      // The row shows the month most of the week is in. In a week that spans
      // two (Mon 30 Nov - Sun 6 Dec) that is not today's, and both visits are
      // in today's month: step the row back to it.
      cy.get('[data-cy=calendar-month-strip]').then(($strip) => {
        if ($strip.find('[data-cy=month-strip-day][aria-current=date]').length) return
        const label = new Date().getDate() >= 15 ? 'Previous month' : 'Next month'
        cy.get(`[data-cy=calendar-month-strip] button[aria-label="${label}"]`).click()
      })
      cy.get('[data-cy=month-strip-day][aria-current=date]').should('exist')

      cy.contains('[data-cy=appt-block]', 'Marcada', { timeout: 20000 }).trigger('pointerenter', { pointerType: 'mouse' })
      // The pill counts the visits still ahead, not the month's: whether
      // today's 10:00 is still ahead depends on when this runs.
      cy.get('[data-cy=month-strip-patient]').should('contain.text', 'Marcada Varias Veces').invoke('text').should('match', /\d+ visits? left|No visits left/)
      cy.get('[data-cy=month-strip-day][data-marked]').should('have.length', 2)
      cy.contains('[data-cy=appt-block]', 'Marcada').should('have.attr', 'data-marked-patient', 'true')

      // Everything the hover marked goes when the pointer leaves the visit.
      cy.contains('[data-cy=appt-block]', 'Marcada').trigger('pointerleave', { pointerType: 'mouse' })
      cy.get('[data-cy=month-strip-patient]').should('not.exist')
      cy.get('[data-cy=month-strip-day][data-marked]').should('not.exist')
      cy.contains('[data-cy=appt-block]', 'Marcada').should('not.have.attr', 'data-marked-patient', 'true')

      // A day in the row opens that day in Day view.
      cy.get('[data-cy=month-strip-day][aria-current=date]').click()
      cy.get('[data-cy=calendar-toolbar] select').should('have.value', 'day')

      // The sidebar's own button opens it again, and that ends the expanded view.
      cy.get('[data-collapsed] button[aria-label="Expand sidebar"]').click()
      cy.get('[data-collapsed]').should('have.attr', 'data-collapsed', 'false')
      cy.get('[data-cy=calendar-month-strip]').should('be.visible')
    })
  })

  it('keeps ‹ › and Today in place while the date changes length', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'week') })
      cy.get('[data-cy=calendar-today]').should('be.disabled')

      const xOf = (sel: string) => cy.get(sel).then(($el) => Math.round($el[0]!.getBoundingClientRect().x))
      xOf('[data-cy=calendar-prev]').then((prevX) => {
        xOf('[data-cy=calendar-toolbar] select').then((viewX) => {
          for (let i = 0; i < 6; i++) {
            cy.get('[data-cy=calendar-next]').click()
            xOf('[data-cy=calendar-prev]').should('equal', prevX)
            xOf('[data-cy=calendar-toolbar] select').should('equal', viewX)
          }
          cy.get('[data-cy=calendar-today]').should('be.enabled').click()
          cy.get('[data-cy=calendar-today]').should('be.disabled')
          xOf('[data-cy=calendar-toolbar] select').should('equal', viewX)
        })
      })
    })
  })
})
