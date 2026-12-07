// The "Visit value & retention" widget, when what its visits were worth
// cannot be read (it reads bono sessions and invoices; it read payments until
// Nov 2026, see utils/visitValue.ts).
//
// It started its two loads in onMounted without handing either promise back,
// so a read that failed -- fetchAllRows throws supabase's error object --
// escaped Vue altogether and reached the browser as a bare unhandled
// rejection: "Object captured as promise rejection with keys: code, details,
// hint, message" (QUIROFLOW-APP-5, from the app's /numbers on Google Play's
// test devices). Sentry had no stack and no component to go on.
//
// Cypress fails a test on an unhandled rejection by itself, so this only has
// to make the read fail and let the failure land. A PostgREST error rather
// than a dropped connection: the error object has the same four keys, and
// nothing retries it -- supabase-js and @nuxtjs/supabase between them retry
// a dropped connection a dozen times over about eight seconds.
describe('The dashboard statistics widget', () => {
  it('hands a failed read to Vue instead of leaving it unhandled, and shows it failed', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', {
        table: 'team_members',
        values: { dashboard_layout: [{ id: '00000000-0000-4000-8000-000000000001', type: 'statistics_mini', size: 'sm' }] },
        match: { id: account.teamMemberId },
      })

      cy.intercept('GET', '**/rest/v1/package_sessions*', {
        statusCode: 500,
        body: { code: 'XX000', message: 'bono sessions refused for this spec', details: null, hint: null },
      }).as('sessions')

      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.contains('Visit value & retention').scrollIntoView().should('be.visible')
      cy.wait('@sessions')
      // Long enough for the rejection to settle after the response; without
      // the fix, the test fails here as an uncaught exception.
      cy.wait(500)
      cy.contains('Visit value & retention').scrollIntoView().should('be.visible')
      // And says so, rather than drawing its skeleton for good: WidgetFrame
      // catches the failure and offers to load it again.
      // Chosen widgets sit below the Panel's own figures, out of view until
      // scrolled to.
      cy.get('[data-cy=widget-error]').scrollIntoView().should('contain', "Couldn't load this widget.").and('contain', 'Try again')
    })
  })
})
