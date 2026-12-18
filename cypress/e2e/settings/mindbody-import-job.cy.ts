// Mindbody's "Import everything" runs on the server as an import job
// (server/utils/mindbodyImportJob.ts); the page only watches import_jobs.
// So the spec writes the job's rows itself -- running, then finished -- and
// checks the screen follows them, without a real Mindbody behind it.
describe('Mindbody import running on the server', () => {
  it('shows the saved connection, the patients-or-everyone choice, and a job until it ends', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:insertRows', {
        table: 'account_secrets',
        rows: [
          { account_id: account.accountId, name: 'mindbody_site_id', value: '123456' },
          { account_id: account.accountId, name: 'mindbody_site_name', value: 'Test Chiropractic' },
          { account_id: account.accountId, name: 'mindbody_username', value: 'frontdesk' },
          { account_id: account.accountId, name: 'mindbody_password', value: 'not-a-real-password' },
        ],
      })
      cy.login(account.email, account.password)

      // The connection is saved, and the password never comes back to the page.
      cy.visit('/settings/import?source=mindbody&type=general')
      cy.get('[data-cy="mb-connected"]', { timeout: 15000 }).should('contain', 'Test Chiropractic')
      cy.get('[data-cy="mb-site"]').should('have.value', '123456')
      cy.get('[data-cy="mb-username"]').should('have.value', 'frontdesk')
      cy.get('[data-cy="mb-password"]').should('have.value', '')
      cy.get('[data-cy="import-connection"][data-kind="web"] [data-cy="import-connection-status"]').should('contain', 'Connected')
      // Clinical notes are not in Mindbody's API, and the screen says so.
      cy.contains('No clinical notes.').should('exist')

      // Nothing has run: the clinic chooses who comes in, patients by default.
      cy.visit('/settings/import?source=mindbody&type=full')
      cy.get('[data-cy="mb-who-patients"]', { timeout: 15000 }).should('be.checked')
      cy.get('[data-cy="mb-who-everyone"]').should('not.be.checked')
      // The panel scrolls, and the source picker above it pushes this below the fold.
      cy.get('[data-cy="mb-full-preview"]').scrollIntoView().should('be.visible')
      cy.get('[data-cy="mb-full-start"]').should('contain', 'Import everything')

      // Held by a slice for the next hour, so nothing on the server picks it
      // up while the spec runs.
      cy.task<{ id: string }[]>('db:insertRows', {
        table: 'import_jobs',
        rows: [{
          account_id: account.accountId,
          clinic_id: account.clinicId,
          source: 'mindbody',
          steps: ['read', 'patients', 'appointments', 'ledger', 'bonos'],
          status: 'running',
          options: { who: 'patients', quietUpcoming: true },
          progress: { phase: 'read', listIndex: 9, listCount: 12, page: 3, pageCount: 29 },
          locked_until: new Date(Date.now() + 3_600_000).toISOString(),
          started_by: account.teamMemberId,
        }],
      }).then(([job]) => {
        cy.reload()
        cy.get('[data-cy="qc-job"]', { timeout: 15000 }).should('have.attr', 'data-status', 'running')
        cy.get('[data-cy="qc-job-now"]').should('contain', 'Reading Mindbody: sales, 3 of 29')
        cy.get('[data-cy="qc-job"]').should('contain', 'Step 1 of 5').and('contain', 'Read Mindbody')
        // A second import cannot be started beside it.
        cy.get('[data-cy="mb-full-start"]').should('not.exist')

        cy.task('db:updateRows', {
          table: 'import_jobs',
          match: { id: job!.id },
          values: {
            status: 'done',
            step_index: 5,
            progress: {},
            locked_until: null,
            finished_at: new Date().toISOString(),
            results: [
              { step: 'read', written: 9000, errors: [], warnings: [] },
              { step: 'patients', written: 800, errors: [], warnings: ['300 Mindbody clients never booked or bought anything (prospects, mostly) and are left out. Choose "Everyone" to bring them as well.'] },
              { step: 'appointments', written: 6400, errors: [], warnings: [] },
              { step: 'ledger', written: 5100, errors: [], warnings: [] },
              { step: 'bonos', written: 120, errors: [], warnings: [] },
            ],
          },
        })
        // Polled every few seconds: it ends without a reload.
        cy.get('[data-cy="qc-job"]', { timeout: 15000 }).should('have.attr', 'data-status', 'done')
        cy.get('[data-cy="qc-job"]').should('contain', '9000 records').and('contain', '800 saved').and('contain', 'Packages and memberships')
        cy.get('[data-cy="mb-full-start"]').should('contain', 'Import everything again')
      })
    })
  })
})
