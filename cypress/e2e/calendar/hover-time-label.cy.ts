import { seedVisit } from '../../support/calendar'

// With the pointer anywhere on the grid, the hour gutter marks the time it is
// at, so a row can be read off without following a gridline across the
// screen. Over a free slot it is the slot under the pointer; over a visit's
// card it is that visit's start. It goes when the pointer leaves the grid.

const label = () => cy.get('[data-cy=hover-time-label]')
const rectOf = ($el: JQuery<HTMLElement>) => $el[0].getBoundingClientRect()

describe('Calendar: the time under the pointer', () => {
  it('is marked in the gutter over free slots and over visits', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Hora', 'Marcada', 11, 0)
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.contains('select', 'Work week').select('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      cy.get('[data-cy=day-column-head]').should('exist')
      cy.contains('[data-cy=appt-block]', 'Hora Marcada').should('exist')

      label().should('not.exist')

      cy.contains('[data-cy=appt-block]', 'Hora Marcada')
        .closest('[data-cal-col]')
        .then(($col) => {
          const col = rectOf($col)
          // The day grid is twelve hours (08:00-20:00) tall.
          const y = (col.height / 12) * 2 + 4 // just past 10:00
          // Mid-column: scrolled into view, the column's left edge sits under
          // the sticky hour gutter.
          cy.wrap($col).trigger('pointermove', col.width / 2, y, { pointerType: 'mouse' })
          label().should('be.visible').and('have.text', '10:00')

          // Leaving is not a point on the screen: nothing to check is in view.
          cy.wrap($col).trigger('pointerleave', { force: true })
          label().should('not.exist')
        })

      // Over the card: the event bubbles up to its column. A position relative
      // to the card, so the coordinates are worked out after Cypress scrolls.
      // Scrolled to the middle, not the top: at the top the label sits under
      // the sticky column heads, and in a sticky gutter Cypress counts an
      // element covered that way as not visible.
      cy.contains('[data-cy=appt-block]', 'Hora Marcada').then(($b) => {
        cy.wrap($b).trigger('pointermove', rectOf($b).width / 2, 2, { pointerType: 'mouse', scrollBehavior: 'center' })
      })
      label().should('be.visible').and('have.text', '11:00')

      // Low on the card too: the visit's start, not the slot under the pointer.
      cy.contains('[data-cy=appt-block]', 'Hora Marcada').then(($b) => {
        cy.wrap($b).trigger('pointermove', rectOf($b).width / 2, rectOf($b).height - 4, { pointerType: 'mouse', scrollBehavior: 'center' })
      })
      label().should('be.visible').and('have.text', '11:00')
    })
  })
})
