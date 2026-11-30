// "Expand the calendar": the toolbar button folds the sidebar to its icons
// and shows the month as one row over the grid, giving the week's room
// columns the width for the patients' names. Hovering a visit marks, in that
// row, the days the patient comes this month.
//
// And the date controls: ‹ › and "Today" come first and never move. With the
// date in front of them, each change in its length slid the arrows under the
// pointer, so pressing ‹ repeatedly missed.

describe('The expanded calendar', () => {
  it('folds the sidebar, shows the month, and marks the hovered patient\'s days', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      // The row shows the month most of the visible week is in, which is not
      // today's month in a week that crosses into the next one (Mon 30 Nov -
      // Sun 6 Dec shows December). So the hovered visit goes on this week's
      // Thursday -- the middle of a Monday-Sunday week, in the row's month by
      // definition -- and the other on another day of that same month: the
      // 1st, or the 2nd when Thursday is the 1st.
      const thursday = new Date()
      thursday.setDate(thursday.getDate() + (thursday.getDay() === 0 ? -3 : 4 - thursday.getDay()))
      thursday.setHours(10, 0, 0, 0)
      const other = new Date(thursday)
      other.setDate(thursday.getDate() === 1 ? 2 : 1)
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marcada', lastName: 'Varias Veces' }).then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: thursday.toISOString() })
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

      cy.contains('[data-cy=appt-block]', 'Marcada', { timeout: 20000 }).trigger('pointerenter', { pointerType: 'mouse' })
      cy.get('[data-cy=month-strip-patient]').should('contain.text', 'Marcada Varias Veces').and('contain.text', '2 visits')
      cy.get('[data-cy=month-strip-day][data-marked]').should('have.length', 2)
      cy.contains('[data-cy=appt-block]', 'Marcada').should('have.attr', 'data-marked-patient', 'true')

      // It stays marked once the pointer has moved on, until cleared.
      cy.contains('[data-cy=appt-block]', 'Marcada').trigger('pointerleave', { pointerType: 'mouse' })
      cy.get('[data-cy=month-strip-patient]').should('contain.text', 'Marcada Varias Veces')
      cy.get('[data-cy=month-strip-patient] button').click()
      cy.get('[data-cy=month-strip-day][data-marked]').should('not.exist')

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
