// Two ways into the grid that need no menu:
//
// - In a week, the day's name in its header opens that day in Day view. It
//   used to carry a "+" that booked at 09:00, which nobody reached for.
// - Pressing on an empty slot and dragging selects a stretch of time; letting
//   go opens "Block time" for exactly that stretch, as PracticeHub creates
//   availability. A press that stays in its slot is still a click and books.

const rectOf = ($el: JQuery<HTMLElement>) => $el[0].getBoundingClientRect()

describe('Calendar: day header and blocking time by dragging', () => {
  it("opens a week day's Day view from its header", () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'week') })
      cy.get('[data-cy=grid-scroller][data-view=week]').should('exist')
      cy.get('[data-cy=week-day-col]')
        .eq(1)
        .find('[data-cal-col]')
        .first()
        .invoke('attr', 'data-day-key')
        .then((dayKey) => {
          cy.get('[data-cy=week-day-col]').eq(1).find('[data-cy=week-day-open]').click()
          cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
          cy.get('[data-cal-col]').first().should('have.attr', 'data-day-key', dayKey)
        })
    })
  })

  it('selects a stretch by dragging and opens Block time for it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.contains('select', 'Work week').select('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      cy.get('[data-cy=day-column-head]').should('exist')

      cy.get('[data-cal-col]')
        .first()
        .then(($col) => {
          const col = rectOf($col)
          // The day grid is twelve hours (08:00-20:00) tall.
          const yAt = (h: number) => (col.height / 12) * (h - 8) + 4
          const x = col.width / 2
          const opts = { pointerType: 'mouse', button: 0, buttons: 1 }
          cy.wrap($col).trigger('pointerdown', x, yAt(10), opts)
          cy.wrap($col).trigger('pointermove', x, yAt(10.6), opts)
          cy.wrap($col).trigger('pointermove', x, yAt(11), opts)
          cy.get('[data-cy=range-select]').should('be.visible').and('contain.text', '10:00')
          cy.wrap($col).trigger('pointerup', x, yAt(11), opts)
          // The click a release makes, landing under the dialog's backdrop.
          cy.wrap($col).click(x, yAt(11), { force: true })
        })

      cy.contains('[role=dialog]', 'Block time').within(() => {
        cy.contains('label', 'Start time').invoke('attr', 'for').then((id) => cy.get(`#${id}`).should('have.value', '10:00'))
        // Through the end of the 11:00 slot, whatever the clinic's slot size.
        cy.contains('label', 'End time').invoke('attr', 'for').then((id) => cy.get(`#${id}`).invoke('val').should('match', /^1[12]:\d\d$/).and('not.eq', '11:00'))
      })
      // The release did not also book the slot it landed on.
      cy.get('[data-cy=create-ghost]').should('not.exist')
      cy.contains('[role=dialog]', 'Block time').contains('button', 'Cancel').click()
      cy.get('[data-cy=range-select]').should('not.exist')
    })
  })
})
