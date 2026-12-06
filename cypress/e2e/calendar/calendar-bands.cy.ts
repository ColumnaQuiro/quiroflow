import { chooseFromCalendarMore, dateInputValue, openNewAppointmentPanel } from '../../support/calendar'

// "Franja": a named, coloured stretch painted behind the visits, the way
// PracticeHub's availability shows "Special" behind first visits. Made from
// the "Bloquear horario" dialog (Tipo › Franja) but kept in calendar_bands
// (20261206154927_calendar_bands.sql), so it never stops a booking.

/** Monday of the current week: always on screen in the default Work week view. */
function mondayOfThisWeek(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  const day = d.getDay()
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day))
  return d
}

const VIOLET = '#8b5cf6'

describe('Calendar bands', () => {
  it('paints a band from the block dialog, books on it, and turns it into a block', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.get('[data-cy=calendar-view][data-view=workweek]').should('exist')
      const monday = mondayOfThisWeek()

      chooseFromCalendarMore('block-time-open', '[role=dialog]:contains("Block time")')
      cy.get('.fixed.inset-0.z-50').within(() => {
        cy.contains('label', 'Start date').parent().find('input').clear().type(dateInputValue(monday))
        cy.contains('label', 'End date').parent().find('input').clear().type(dateInputValue(monday))
        cy.contains('label', 'Start time').parent().find('input').clear().type('09:00')
        cy.contains('label', 'End time').parent().find('input').clear().type('10:00')
        cy.get('[data-cy=block-kind]').select('band')
        cy.contains('h2', 'New band').should('be.visible')
        cy.get('[data-cy=block-band-hint]').should('contain', 'Visits can still be booked on it')
        cy.contains('label', 'Name').parent().find('input').type('Especial')
        cy.get(`[data-cy=block-color][data-color="${VIOLET}"]`).click()
        cy.contains('button', /^Save$/).click()
      })
      cy.get('.fixed.inset-0.z-50').should('not.exist')

      // Kept as a band, never as a block.
      cy.task<{ note: string; color: string }[]>('db:selectRows', { table: 'calendar_bands', columns: 'note, color', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]).to.include({ note: 'Especial', color: VIOLET })
      })
      cy.task<unknown[]>('db:selectRows', { table: 'availability_blocks', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
      cy.get('[data-cy=cal-band-label]').first().should('contain.text', 'Especial')
      cy.get('[data-cy=cal-blocked]').should('not.exist')

      // It blocks nothing: Monday 09:00 is free in the new-appointment panel.
      openNewAppointmentPanel()
      cy.get('[data-cy=create-sheet]').within(() => {
        cy.get('input[type="date"]').clear().type(dateInputValue(monday))
        cy.get('input[type="time"]').clear().type('09:00')
        cy.get('[data-cy=create-clash]').should('not.exist')
        cy.get('button[aria-label="Close"]').first().click()
      })
      cy.get('[data-cy=create-sheet]').should('not.exist')

      // Its name opens it; Tipo › Bloqueo moves it to the blocks.
      cy.get('[data-cy=cal-band-label]').first().click()
      cy.contains('h2', 'Edit band').should('be.visible')
      cy.get('[data-cy=block-kind]').should('have.value', 'band').select('block')
      cy.contains('button', /^Save$/).click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<unknown[]>('db:selectRows', { table: 'calendar_bands', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
      cy.task<{ note: string }[]>('db:selectRows', { table: 'availability_blocks', columns: 'note', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]!.note).to.eq('Especial')
      })
      cy.get('[data-cy=cal-band]').should('not.exist')
    })
  })
})
