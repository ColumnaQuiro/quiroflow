// Two ways into the grid that need no menu:
//
// - In a week, the day's name in its header opens that day in Day view. It
//   used to carry a "+" that booked at 09:00, which nobody reached for.
// - Pressing on an empty slot and dragging selects a stretch of time; letting
//   go opens "Block time" for exactly that stretch, as PracticeHub creates
//   availability. A press that stays in its slot is still a click and books.

import { SEEDED_PRACTITIONER } from '../../support/calendar'

const rectOf = ($el: JQuery<HTMLElement>) => $el[0].getBoundingClientRect()

/** Day view, then a drag from 10:00 to 11:00 down the first column, released. */
function dragTenToEleven() {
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
}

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
      dragTenToEleven()

      cy.contains('[role=dialog]', 'Block time').within(() => {
        // The short dialog: who and which day are context from the drag, not fields.
        cy.get('[data-cy=block-context]').should('contain', SEEDED_PRACTITIONER)
        cy.contains('label', 'Start date').should('not.exist')
        cy.contains('label', 'Practitioner').should('not.exist')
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

  it('saves a dragged stretch as a meeting for the whole clinic', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      dragTenToEleven()

      cy.contains('[role=dialog]', 'Block time').within(() => {
        cy.get('[data-cy=block-kind]').select('meeting')
        // Off: the column it was dragged on -- the practitioner's tab.
        cy.get('[data-cy=block-apply-all]').should('have.attr', 'aria-checked', 'false').click().should('have.attr', 'aria-checked', 'true')
        // "Cambiar" opens the day and column for editing.
        cy.get('[data-cy=block-context-change]').click()
        cy.contains('label', 'Start date').should('be.visible')
        cy.contains('button', /^Save$/).click()
      })
      cy.get('.fixed.inset-0.z-50').should('not.exist')

      cy.task<{ kind: string; practitioner_id: string | null; room_id: string | null }[]>('db:selectRows', {
        table: 'availability_blocks',
        columns: 'kind, practitioner_id, room_id',
        match: { account_id: account.accountId },
      }).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]).to.deep.equal({ kind: 'meeting', practitioner_id: null, room_id: null })
      })
      // No note: the grid names it by its type.
      cy.get('[data-cy=cal-blocked]').first().should('contain.text', 'Meeting')

      // Reopened, it still covers every column, and is still a meeting.
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.contains('[role=dialog]', 'Edit block').within(() => {
        cy.get('[data-cy=block-kind]').should('have.value', 'meeting')
        cy.get('[data-cy=block-apply-all]').should('have.attr', 'aria-checked', 'true')
      })
    })
  })
})
