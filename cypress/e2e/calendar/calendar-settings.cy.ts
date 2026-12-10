// The calendar's gear (the toolbar button that was "Display and key"), one
// panel over the grid since the D1 design:
//
// - "Tu vista" is the person's own, kept in this browser: Compacta draws each
//   visit as one line, the name with its flags as coloured stripes, and a
//   fixed list of switches says which flags a visit shows.
// - "De la clínica" is shared and saved on the account: which steps a visit
//   goes through. A clinic that marks only arrival sees the panel's next step
//   go from "Check in" straight to charging.
import { seedVisit } from '../../support/calendar'

describe('The calendar settings', () => {
  it("draws the visits compact for this person, and saves the clinic's steps", () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Vista', 'Compacta', 16, 0, {})
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'day') })

      cy.contains('[data-cy=appt-block]', 'Vista Compacta', { timeout: 20000 }).find('[data-size]').should('have.attr', 'data-size', 'normal')
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-size-compact]').click()
      cy.contains('[data-cy=appt-block]', 'Vista Compacta').find('[data-size]').should('have.attr', 'data-size', 'compact')
      cy.window().then((win) => expect(JSON.parse(win.localStorage.getItem('quiroflow-calendar-view')!).size).to.eq('compact'))

      // What a visit shows: one fixed list, a switch each, every one on by
      // default. Switching one off is kept in the same view.
      cy.get('[data-cy=calendar-avisos] [role=switch]').should(($s) => {
        expect($s.toArray().map((el) => el.getAttribute('data-cy'))).to.deep.equal(
          ['pending', 'resched', 'owes', 'redFlag', 'forms', 'noNext', 'birthday', 'note'].map((k) => `calendar-aviso-${k}`),
        )
        for (const el of $s.toArray()) expect(el.getAttribute('aria-checked')).to.eq('true')
      })
      cy.get('[data-cy=calendar-aviso-noNext]').click().should('have.attr', 'aria-checked', 'false')
      cy.window().then((win) => {
        const view = JSON.parse(win.localStorage.getItem('quiroflow-calendar-view')!)
        expect(view.size).to.eq('compact')
        expect(view.avisos).to.deep.equal({ pending: true, resched: true, owes: true, redFlag: true, forms: true, noNext: false, birthday: true, note: true })
      })

      // The clinic's steps, in the panel's own column: an owner turns
      // "Mark arrival" off, and on again; «En consulta» starts off.
      cy.get('[data-cy=calendar-clinic-settings]').within(() => {
        cy.get('[data-cy=clinic-step-withp]').should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=clinic-step-checkout]').should('not.exist')
        cy.get('[data-cy=clinic-step-arrived]').should('contain.text', 'Mark arrival').and('have.attr', 'aria-checked', 'true').click()
        cy.get('[data-cy=clinic-step-arrived]').should('have.attr', 'aria-checked', 'false')
      })
      cy.task<{ calendar_flow_steps: string[] }[]>('db:selectRows', { table: 'accounts', columns: 'calendar_flow_steps', match: { id: account.accountId } }).then((rows) => {
        expect(rows[0]!.calendar_flow_steps).to.deep.equal([])
      })
      cy.get('[data-cy=calendar-clinic-settings] [data-cy=clinic-step-arrived]').click().should('have.attr', 'aria-checked', 'true')
      cy.task<{ calendar_flow_steps: string[] }[]>('db:selectRows', { table: 'accounts', columns: 'calendar_flow_steps', match: { id: account.accountId } }).then((rows) => {
        expect(rows[0]!.calendar_flow_steps).to.deep.equal(['arrived'])
      })
      // «En consulta» on: saved beside the arrival, for the panel and the report.
      cy.get('[data-cy=calendar-clinic-settings] [data-cy=clinic-step-withp]').click().should('have.attr', 'aria-checked', 'true')
      cy.task<{ calendar_flow_steps: string[] }[]>('db:selectRows', { table: 'accounts', columns: 'calendar_flow_steps', match: { id: account.accountId } }).then((rows) => {
        expect(rows[0]!.calendar_flow_steps).to.deep.equal(['arrived', 'withp'])
      })
    })
  })
})
