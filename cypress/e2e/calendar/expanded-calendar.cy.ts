import { todayAt } from '../../support/calendar'

// The months at the calendar's left, as PracticeHub has them: two by default,
// each folding on its own, with the app's sidebar folded to its icons beside
// them. Hovering a visit marks the days that patient comes, for as long as it
// is hovered. Hidden, the month is one row over the grid, as it used to be.
//
// And the date controls: ‹ › and "Today" come first and never move. With the
// date in front of them, each change in its length slid the arrows under the
// pointer, so pressing ‹ repeatedly missed.

/** A patient seen today and on another day of this month. */
function seedMarked(account: { accountId: string; clinicId: string; teamMemberId: string }) {
  // The 1st, or the 2nd when today is the 1st.
  const other = new Date()
  other.setDate(other.getDate() === 1 ? 2 : 1)
  other.setHours(10, 0, 0, 0)
  cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marcada', lastName: 'Varias Veces' }).then((p) => {
    cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: todayAt(10) })
    cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: other.toISOString() })
  })
}
// The full week, so today is on screen whichever day this runs.
const inWeek = (win: Cypress.AUTWindow) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'week')

describe('The months at the left of the calendar', () => {
  it('shows two months beside a folded sidebar, and marks the hovered patient\'s days', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      seedMarked(account)
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: inWeek })
      cy.get('[data-cy=calendar-month-column]').should('be.visible')
      cy.get('[data-cy=month-column-month]').should('have.length', 2)
      cy.get('[data-cy=calendar-month-strip]').should('not.exist')
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-collapsed', 'true')
      cy.get('[data-cy=month-column-day][data-on-screen]').should('have.length', 7)

      cy.contains('[data-cy=appt-block]', 'Marcada', { timeout: 20000 }).trigger('pointerenter', { pointerType: 'mouse' })
      // It counts the visits still ahead, not the month's: whether today's
      // 10:00 is still ahead depends on when this runs.
      cy.get('[data-cy=month-column-patient]').should('contain.text', 'Marcada Varias Veces').invoke('text').should('match', /\d+ visits? left|No visits left/)
      cy.get('[data-cy=month-column-day][data-marked]').should('have.length', 2)
      cy.contains('[data-cy=appt-block]', 'Marcada').should('have.attr', 'data-marked-patient', 'true')
      // Its ring goes over the visit right under it, not behind.
      cy.contains('[data-cy=appt-block]', 'Marcada').should('have.css', 'z-index', '13')

      // Everything the hover marked goes when the pointer leaves the visit.
      cy.contains('[data-cy=appt-block]', 'Marcada').trigger('pointerleave', { pointerType: 'mouse' })
      cy.get('[data-cy=month-column-patient]').should('not.exist')
      cy.get('[data-cy=month-column-day][data-marked]').should('not.exist')
      cy.contains('[data-cy=appt-block]', 'Marcada').should('not.have.attr', 'data-marked-patient', 'true')

      // A day in it opens that day in Day view; a jump keeps the view.
      cy.get('[data-cy=month-column-day][aria-current=date]').click()
      cy.get('[data-cy=calendar-view][data-view=day]').should('exist')
      cy.get('[data-cy=month-column-jump][data-weeks=1]').click()
      cy.get('[data-cy=calendar-view][data-view=day]').should('exist')
      cy.get('[data-cy=calendar-today]').should('be.enabled').click()
      cy.get('[data-cy=calendar-today]').should('be.disabled')

      // The sidebar's own button opens it here, and the months stay.
      cy.get('[data-cy=sidebar-collapse]').click()
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-collapsed', 'false')
      cy.get('[data-cy=calendar-month-column]').should('be.visible')
    })
  })

  it('folds each month on its own, and hides them all for the row of days', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: inWeek })
      cy.get('[data-cy=calendar-month-column]').should('be.visible')
      cy.get('[data-cy=calendar-today]').should('be.disabled')
      cy.get('[data-cy=month-column-fold]').eq(1).click()
      cy.get('[data-cy=month-column-month]').eq(1).find('[data-cy=month-column-day]').should('not.exist')
      cy.get('[data-cy=month-column-month]').eq(0).find('[data-cy=month-column-day]').should('exist')
      cy.reload()
      cy.get('[data-cy=month-column-month]').eq(1).find('[data-cy=month-column-day]').should('not.exist')
      cy.get('[data-cy=month-column-month]').eq(0).find('[data-cy=month-column-day]').should('exist')

      // One month, from the view menu.
      cy.get('[data-cy=calendar-view]').click()
      cy.get('[data-cy=calendar-months-menu]').click()
      cy.get('[data-cy=calendar-months-1]').click()
      cy.get('[data-cy=month-column-month]').should('have.length', 1)

      // None: the row over the grid, and it is remembered.
      cy.get('[data-cy=calendar-months-toggle]').click()
      cy.get('[data-cy=calendar-month-column]').should('not.exist')
      cy.get('[data-cy=calendar-month-strip]').should('be.visible')
      cy.reload()
      cy.get('[data-cy=calendar-month-strip]').should('be.visible')
      cy.get('[data-cy=calendar-month-column]').should('not.exist')
      // Back as it was left: one.
      cy.get('[data-cy=calendar-months-toggle]').click()
      cy.get('[data-cy=month-column-month]').should('have.length', 1)
    })
  })

  it('leaves a narrower screen as it was: the row of days, and the sidebar as chosen', () => {
    cy.viewport(1024, 768)
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: inWeek })
      cy.get('[data-cy=calendar-month-strip]').should('be.visible')
      cy.get('[data-cy=calendar-month-column]').should('not.be.visible')
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-collapsed', 'false')
    })
  })

  it('hides names across the app from the account menu, and the eye in the bar undoes it', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      seedMarked(account)
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: inWeek })
      cy.contains('[data-cy=appt-block]', 'Marcada', { timeout: 20000 }).should('exist')
      cy.get('[data-cy=top-bar-privacy]').should('not.exist')
      cy.get('[data-testid=account-menu-trigger]').click()
      cy.get('[data-cy=account-menu-privacy]').click()
      cy.get('[data-cy=top-bar-privacy]').should('have.attr', 'aria-pressed', 'true')
      cy.get('html').should('have.attr', 'data-privacy')
      // Kept on the next page, and across a reload.
      cy.visit('/patients')
      cy.contains('.pii', 'Marcada', { timeout: 20000 }).should('have.css', 'filter').and('contain', 'blur')
      cy.get('[data-cy=top-bar-privacy]').click()
      cy.get('[data-cy=top-bar-privacy]').should('not.exist')
      cy.contains('.pii', 'Marcada').should('have.css', 'filter', 'none')
    })
  })

  it('keeps ‹ › and Today in place while the date changes length', () => {
    cy.viewport(1440, 900)
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'week') })
      cy.get('[data-cy=calendar-today]').should('be.disabled')
      // Its placeholder is wider than it, and stands to the right of the view.
      cy.get('[data-cy=practitioner-picker]').should('exist')

      const xOf = (sel: string) => cy.get(sel).then(($el) => Math.round($el[0]!.getBoundingClientRect().x))
      xOf('[data-cy=calendar-prev]').then((prevX) => {
        xOf('[data-cy=calendar-view]').then((viewX) => {
          for (let i = 0; i < 6; i++) {
            cy.get('[data-cy=calendar-next]').click()
            xOf('[data-cy=calendar-prev]').should('equal', prevX)
            xOf('[data-cy=calendar-view]').should('equal', viewX)
          }
          cy.get('[data-cy=calendar-today]').should('be.enabled').click()
          cy.get('[data-cy=calendar-today]').should('be.disabled')
          xOf('[data-cy=calendar-view]').should('equal', viewX)
        })
      })
    })
  })
})
