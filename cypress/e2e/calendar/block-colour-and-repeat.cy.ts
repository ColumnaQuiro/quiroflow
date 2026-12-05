import { chooseFromCalendarMore, dateInputValue } from '../../support/calendar'

// "Bloquear horario" as PracticeHub's "Create Availability": a colour per
// block and repeat rules. A repeated block is one availability_blocks row per
// day it falls on, sharing a series_id
// (20261205174245_availability_block_colour_and_series.sql), and opening one
// asks whether a change is for that block or the whole series.

/** Monday of the current week: always on screen in the default Work week view, weekends included. */
function mondayOfThisWeek(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  const day = d.getDay()
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day))
  return d
}

const TEAL = '#14b8a6'

describe('Block colour and repeat rules', () => {
  it('repeats a coloured block weekly, then edits and removes one or the whole series', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.contains('select', 'Work week').should('have.value', 'workweek')

      const monday = mondayOfThisWeek()
      const twoWeeksOn = new Date(monday)
      twoWeeksOn.setDate(twoWeeksOn.getDate() + 14)

      chooseFromCalendarMore('block-time-open', '[role=dialog]:contains("Block time")')
      cy.get('.fixed.inset-0.z-50').within(() => {
        cy.contains('label', 'Start date').parent().find('input').clear().type(dateInputValue(monday))
        cy.contains('label', 'End date').parent().find('input').clear().type(dateInputValue(monday))
        cy.contains('label', 'Start time').parent().find('input').clear().type('09:00')
        cy.contains('label', 'End time').parent().find('input').clear().type('10:00')

        cy.get(`[data-cy=block-color][data-color="${TEAL}"]`).click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=block-color-none]').should('have.attr', 'aria-checked', 'false')

        // Weekly starts on the first day's weekday (Monday); add Wednesday.
        cy.get('[data-cy=block-repeat]').select('week')
        cy.get('[data-cy=block-repeat-weekday][data-weekday=1]').should('have.attr', 'aria-pressed', 'true')
        cy.get('[data-cy=block-repeat-weekday][data-weekday=3]').click().should('have.attr', 'aria-pressed', 'true')
        cy.get('[data-cy=block-repeat-until]').clear().type(dateInputValue(twoWeeksOn))
        // Mon, Wed, Mon, Wed, Mon.
        cy.get('[data-cy=block-repeat-summary]').should('contain', '5 blocks')
        cy.contains('button', /^Save$/).click()
      })
      cy.get('.fixed.inset-0.z-50').should('not.exist')

      cy.task<{ color: string; series_id: string }[]>('db:selectRows', { table: 'availability_blocks', columns: 'color, series_id', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(5)
        expect(new Set(rows.map((r) => r.color))).to.deep.equal(new Set([TEAL]))
        expect(rows[0]!.series_id).to.be.a('string')
        expect(new Set(rows.map((r) => r.series_id)).size).to.eq(1)
      })

      // This week's Monday and Wednesday, painted in their colour -- once in
      // every column of the day (a whole-clinic block covers each room), so
      // at least two.
      cy.get(`[data-cy=cal-blocked][data-color="${TEAL}"]`).should('have.length.at.least', 2).each(($b) => expect($b).to.have.class('cal-blocked-tinted'))

      // The whole series moves to 09:00-11:00.
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.contains('h2', 'Edit block').should('be.visible')
      cy.get('[data-cy=block-series-scope]').should('contain', 'one of 5')
      cy.get('[data-cy=block-repeat]').should('not.exist')
      cy.get('[data-cy=block-scope-all]').check()
      cy.contains('label', 'End time').parent().find('input').clear().type('11:00')
      cy.contains('button', /^Save$/).click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<{ starts_at: string; ends_at: string }[]>('db:selectRows', { table: 'availability_blocks', columns: 'starts_at, ends_at', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(5)
        for (const r of rows) expect(new Date(r.ends_at).getTime() - new Date(r.starts_at).getTime()).to.eq(2 * 3600_000)
      })

      // Only this one: the other four stay. (Cypress accepts the confirm.)
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.get('[data-cy=block-scope-one]').should('be.checked')
      cy.get('[data-cy=block-remove]').should('have.text', 'Remove block').click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<any[]>('db:selectRows', { table: 'availability_blocks', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 4)

      // The whole series.
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.get('[data-cy=block-series-scope]').should('contain', 'one of 4')
      cy.get('[data-cy=block-scope-all]').check()
      cy.get('[data-cy=block-remove]').should('have.text', 'Remove series').click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<any[]>('db:selectRows', { table: 'availability_blocks', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
      cy.get('[data-cy=cal-blocked]').should('not.exist')
    })
  })
})
