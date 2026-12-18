describe('CSV patient import (PracticeHub)', () => {
  it('previews and imports patients from a CSV file', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      // PracticeHub's Patients step, opened straight from the address: its
      // panel takes PracticeHub's own patients CSV beside the API. («Otro
      // sistema» is a different importer, which asks to match columns first.)
      cy.intercept('GET', '**/rest/v1/team_members*').as('teamMembersFetch')
      cy.visit('/settings/import?source=practicehub&type=patients')
      cy.get('[data-cy="import-settings"][data-ready="true"]')
      cy.get('[data-cy="import-panel"] input[type=file]').should('exist')
      // The importer's onMounted fetches team_members before it's ready to
      // handle a file drop; selecting a file before that resolves is a
      // silent no-op, so wait for the request rather than a blind delay.
      cy.wait('@teamMembersFetch')

      cy.get('[data-cy="import-panel"] input[type=file]').selectFile('cypress/fixtures/practicehub-patients.csv', { force: true })

      cy.contains('Will import', { timeout: 15000 }).should('be.visible')
      cy.contains('dd', '2').should('be.visible')
      cy.contains('td', 'TestOne').scrollIntoView().should('be.visible')
      cy.contains('td', 'TestTwo').scrollIntoView().should('be.visible')

      cy.contains('button', /Import \d+, update \d+/).click()
      // Exact count, not just /\d+ new patients imported/ -- that regex is
      // satisfied just as well by "0 new patients imported" if every row
      // silently failed to insert, which would otherwise pass this
      // assertion and only surface as a confusing failure two steps later.
      // \b keeps "12 new patients" from passing for 2.
      cy.contains(/\b2 new patients imported/, { timeout: 15000 }).scrollIntoView().should('be.visible')

      cy.visit('/patients')
      cy.contains('Import TestOne').should('be.visible')
      cy.contains('Import TestTwo').should('be.visible')
    })
  })
})
