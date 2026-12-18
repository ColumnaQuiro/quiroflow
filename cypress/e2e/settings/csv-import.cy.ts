describe('CSV patient import (PracticeHub)', () => {
  it('previews and imports patients from a CSV file', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      // A clinic that has never imported or connected anything chooses the
      // system first (canvas «Ajustes 10», B0): «Otro sistema» has one step,
      // Patients, from a file. clickUntil (see commands.ts) rather than a
      // plain click: the first click after a fresh visit can land before Vue
      // finishes hydrating and attaching the handler, a silent no-op that a
      // plain click can't detect.
      cy.intercept('GET', '**/rest/v1/team_members*').as('teamMembersFetch')
      cy.visit('/settings/import')
      cy.get('[data-cy="import-settings"][data-ready="true"]')
      // No system chosen yet. Read the DOM value: jQuery reports a selected
      // disabled option (the «Choose the system» placeholder) as null.
      cy.get<HTMLSelectElement>('[data-cy="import-source"]').should(($s) => expect($s[0].value).to.eq(''))
      cy.get('[data-cy="import-source"]').select('other')
      cy.clickUntil('[data-cy="import-next-open"]', 'input[type=file]')
      // The importer's onMounted fetches team_members before it's ready to
      // handle a file drop; selecting a file before that resolves is a
      // silent no-op, so wait for the request rather than a blind delay.
      cy.wait('@teamMembersFetch')

      cy.get('input[type=file]').selectFile('cypress/fixtures/practicehub-patients.csv', { force: true })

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
