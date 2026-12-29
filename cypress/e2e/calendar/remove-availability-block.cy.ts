import { chooseFromCalendarMore, dateInputValue, fieldByLabel } from '../../support/calendar'

/**
 * Monday of the current week, in the browser's own timezone.
 *
 * The calendar's week starts on Monday (startOfWeek in pages/calendar.vue)
 * and anchors on today, so Monday is the one weekday guaranteed to be on
 * screen in Work week view whatever day the suite runs -- including a
 * weekend run, where "today" itself is not rendered at all.
 */
function mondayOfThisWeek(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  const day = d.getDay()
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day))
  return d
}

describe('Removing an availability block', () => {
  // Deliberately never switches view. Work week is the default (viewMode in
  // pages/calendar.vue) and was the one view whose blocks were
  // `pointer-events-none` with no click handler, so a block could not be
  // opened -- and therefore not removed -- without first discovering that
  // Day view behaves differently. Selecting a view here would test the
  // wrong thing.
  it('opens a block from the default Work week view and removes it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.get('[data-cy=calendar-view][data-view=workweek]').should('exist')

      const monday = dateInputValue(mondayOfThisWeek())

      chooseFromCalendarMore('block-time-open', '[role=dialog]:contains("Block time")')
      cy.get('.fixed.inset-0.z-50').within(() => {
        cy.contains('h2', 'Block time').should('be.visible')
        // Practitioner and Room keep their defaults (all practitioners,
        // whole clinic), which is what makes the block render in every day
        // column rather than only under one room tab.
        fieldByLabel('Start date').clear().type(monday)
        fieldByLabel('End date').clear().type(monday)
        // Inside the grid's rendered hours (START_HOUR 8 to END_HOUR 20),
        // or the block would be positioned off the top of the column and
        // never be clickable regardless of this fix.
        fieldByLabel('Start time').clear().type('09:00')
        fieldByLabel('End time').clear().type('10:00')
        cy.contains('button', /^Save$/).click()
      })
      cy.get('.fixed.inset-0.z-50').should('not.exist')

      cy.contains('Blocked').should('be.visible')

      // The regression itself. While the block was pointer-events-none the
      // click fell through to the cell underneath, whose handler opens the
      // New Appointment panel -- so this asserted on the wrong heading and
      // the block stayed put.
      cy.contains('Blocked').first().click()
      cy.contains('h2', 'Edit block').should('be.visible')

      cy.contains('button', 'Remove block').click()
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.contains('Blocked').should('not.exist')
    })
  })

  // Nothing was updated and nothing was said: the dialog closed as if saved.
  it('says so when the block being edited was removed on another screen', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.get('[data-cy=calendar-view][data-view=workweek]').should('exist')
      const monday = dateInputValue(mondayOfThisWeek())
      chooseFromCalendarMore('block-time-open', '[role=dialog]:contains("Block time")')
      cy.get('.fixed.inset-0.z-50').within(() => {
        fieldByLabel('Start date').clear().type(monday)
        fieldByLabel('End date').clear().type(monday)
        fieldByLabel('Start time').clear().type('09:00')
        fieldByLabel('End time').clear().type('10:00')
        cy.contains('button', /^Save$/).click()
      })
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.contains('Blocked').first().click()
      cy.contains('h2', 'Edit block').should('be.visible')

      cy.task('db:deleteRows', { table: 'availability_blocks', match: { account_id: account.accountId } })
      fieldByLabel('End time').clear().type('11:00')
      cy.contains('button', /^Save$/).click()
      cy.contains('It was removed on another screen, so nothing was saved.').should('be.visible')
    })
  })
})
