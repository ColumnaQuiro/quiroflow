import { chooseFromCalendarMore, dateInputValue, fieldByLabel } from '../../support/calendar'

// "Bloquear horario" as PracticeHub's "Create Availability": a type, a colour
// per block and repeat rules -- one select whose choices are read off the
// chosen day, and "Custom…" for anything else. A repeated block is one availability_blocks row per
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
  it('repeats a coloured break weekly, then edits and removes one or the whole series', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.get('[data-cy=calendar-view][data-view=workweek]').should('exist')

      const monday = mondayOfThisWeek()
      const twoWeeksOn = new Date(monday)
      twoWeeksOn.setDate(twoWeeksOn.getDate() + 14)

      chooseFromCalendarMore('block-time-open', '[role=dialog]:contains("Block time")')
      cy.get('.fixed.inset-0.z-50').within(() => {
        fieldByLabel('Start date').clear().type(dateInputValue(monday))
        fieldByLabel('End date').clear().type(dateInputValue(monday))
        fieldByLabel('Start time').clear().type('09:00')
        fieldByLabel('End time').clear().type('10:00')

        // Tipo: a plain block unless told otherwise.
        cy.get('[data-cy=block-kind]').should('have.value', 'block').select('break')

        cy.get(`[data-cy=block-color][data-color="${TEAL}"]`).click().should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=block-color-none]').should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=block-color-preview]').should('have.attr', 'title', 'Teal')

        // The calendar's practitioner tab is the column: the switch is off
        // and can be turned on, which would make it the whole clinic.
        cy.get('[data-cy=block-apply-all]').should('have.attr', 'aria-checked', 'false').and('not.be.disabled')

        // The choices name the chosen day.
        cy.get('[data-cy=block-repeat] option[value=week]').should('have.text', 'Every week, on Monday')
        cy.get('[data-cy=block-repeat] option[value=month]').should('have.text', `Every month, on day ${monday.getDate()}`)

        // Every 2 weeks, on Monday: this Monday and the one two weeks on.
        cy.get('[data-cy=block-repeat]').select('week2')
        cy.get('[data-cy=block-repeat-custom]').should('not.exist')
        cy.get('[data-cy=block-repeat-until]').clear().type(dateInputValue(twoWeeksOn))
        cy.get('[data-cy=block-repeat-summary]').should('contain', '2 blocks')

        // "No end date" stops a year on, and back.
        cy.get('[data-cy=block-repeat-no-end]').click()
        cy.get('[data-cy=block-repeat-until]').should('not.exist')
        cy.get('[data-cy=block-repeat-no-end-label]').should('have.text', 'no end date')
        cy.get('[data-cy=block-repeat-summary]').should('contain', '27 blocks')
        cy.get('[data-cy=block-repeat-no-end]').click()
        cy.get('[data-cy=block-repeat-until]').should('have.attr', 'data-value', dateInputValue(twoWeeksOn))

        // Custom starts from what was chosen (every 2 weeks, on Monday): make
        // it every week, and add Wednesday.
        cy.get('[data-cy=block-repeat]').select('custom')
        cy.get('[data-cy=block-repeat-unit]').should('have.value', 'week')
        cy.get('[data-cy=block-repeat-every]').should('have.value', '2').clear().type('1')
        cy.get('[data-cy=block-repeat-weekday][data-weekday=1]').should('have.attr', 'aria-pressed', 'true')
        cy.get('[data-cy=block-repeat-weekday][data-weekday=3]').click().should('have.attr', 'aria-pressed', 'true')
        // Mon, Wed, Mon, Wed, Mon.
        cy.get('[data-cy=block-repeat-summary]').should('contain', '5 blocks')
        cy.contains('button', /^Save$/).click()
      })
      cy.get('.fixed.inset-0.z-50').should('not.exist')

      cy.task<{ color: string; series_id: string; kind: string }[]>('db:selectRows', { table: 'availability_blocks', columns: 'color, series_id, kind', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(5)
        expect(new Set(rows.map((r) => r.color))).to.deep.equal(new Set([TEAL]))
        expect(new Set(rows.map((r) => r.kind))).to.deep.equal(new Set(['break']))
        expect(rows[0]!.series_id).to.be.a('string')
        expect(new Set(rows.map((r) => r.series_id)).size).to.eq(1)
      })

      // This week's Monday and Wednesday, painted in their colour -- once in
      // every column of the day (a whole-clinic block covers each room), so
      // at least two.
      cy.get(`[data-cy=cal-blocked][data-color="${TEAL}"]`).should('have.length.at.least', 2).each(($b) => expect($b).to.have.class('cal-blocked-tinted'))
      // No note, so the block says what it is.
      cy.get('[data-cy=cal-blocked]').first().should('contain.text', 'Break')

      // The whole series moves to 09:00-11:00.
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.contains('h2', 'Edit block').should('be.visible')
      // Editing: the day is context, not a field, and the type is kept.
      cy.get('[data-cy=block-context]').should('contain', 'Monday')
      cy.contains('label', 'Start date').should('not.exist')
      cy.get('[data-cy=block-kind]').should('have.value', 'break')
      cy.get('[data-cy=block-series-scope]').should('contain', 'one of 5')
      cy.get('[data-cy=block-repeat]').should('not.exist')
      cy.get('[data-cy=block-scope-all]').check()
      fieldByLabel('End time').clear().type('11:00')
      cy.contains('button', /^Save$/).click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<{ starts_at: string; ends_at: string }[]>('db:selectRows', { table: 'availability_blocks', columns: 'starts_at, ends_at', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(5)
        for (const r of rows) expect(new Date(r.ends_at).getTime() - new Date(r.starts_at).getTime()).to.eq(2 * 3600_000)
      })

      // Between two dates: only next week's two are painted another colour,
      // from a code that is none of the presets.
      const nextMonday = new Date(monday)
      nextMonday.setDate(nextMonday.getDate() + 7)
      const nextFriday = new Date(monday)
      nextFriday.setDate(nextFriday.getDate() + 11)
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.get('[data-cy=block-scope-dates]').should('not.exist')
      cy.get('[data-cy=block-scope-between]').check()
      cy.get('[data-cy=block-scope-from]').clear().type(dateInputValue(nextMonday))
      cy.get('[data-cy=block-scope-to]').clear().type(dateInputValue(nextFriday))
      cy.get('[data-cy=block-color-code]').clear().type('24B3').blur()
      cy.get('[data-cy=block-color-error]').should('contain', '6 characters')
      cy.get('[data-cy=block-color-code]').clear().type('24B357')
      cy.get('[data-cy=block-color-error]').should('not.exist')
      cy.get('[data-cy=block-color-preview]').should('have.attr', 'title', '#24b357')
      cy.contains('button', /^Save$/).click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<{ starts_at: string; color: string }[]>('db:selectRows', { table: 'availability_blocks', columns: 'starts_at, color', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.have.length(5)
        const inside = rows.filter((r) => new Date(r.starts_at) >= nextMonday && new Date(r.starts_at) <= nextFriday)
        expect(inside).to.have.length(2)
        for (const r of rows) expect(r.color).to.eq(inside.includes(r) ? '#24b357' : TEAL)
      })

      // Only this one: the other four stay.
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.get('[data-cy=block-scope-one]').should('be.checked')
      cy.get('[data-cy=block-remove]').should('have.text', 'Remove block').click()
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<any[]>('db:selectRows', { table: 'availability_blocks', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 4)

      // The whole series.
      cy.get('[data-cy=cal-blocked]').first().click()
      cy.get('[data-cy=block-series-scope]').should('contain', 'one of 4')
      cy.get('[data-cy=block-scope-all]').check()
      cy.get('[data-cy=block-remove]').should('have.text', 'Remove series').click()
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('.fixed.inset-0.z-50').should('not.exist')
      cy.task<any[]>('db:selectRows', { table: 'availability_blocks', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
      cy.get('[data-cy=cal-blocked]').should('not.exist')
    })
  })
})
