// Organízate's "Import everything" runs on the server as an import job
// (server/utils/organizateImportJob.ts); the page only watches import_jobs.
// So the spec writes the job's rows itself -- running, then finished -- and
// checks the screen follows them, without a real Organízate behind it.
describe('Organízate import running on the server', () => {
  it('shows the saved connection, and a job until it ends, waiting included', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:insertRows', {
        table: 'account_secrets',
        rows: [
          { account_id: account.accountId, name: 'organizate_centre', value: '123456' },
          { account_id: account.accountId, name: 'organizate_username', value: 'frontdesk' },
          { account_id: account.accountId, name: 'organizate_password', value: 'not-a-real-password' },
        ],
      })
      cy.login(account.email, account.password)

      // The connection is saved, and the password never comes back to the page.
      cy.visit('/settings/import?source=organizate&type=general')
      cy.get('[data-cy="oz-connected"]', { timeout: 15000 }).should('contain', '123456')
      cy.get('[data-cy="oz-centre"]').should('have.value', '123456')
      cy.get('[data-cy="oz-username"]').should('have.value', 'frontdesk')
      cy.get('[data-cy="oz-password"]').should('have.value', '')
      cy.get('[data-cy="import-connection"][data-kind="web"] [data-cy="import-connection-status"]').should('contain', 'Connected')

      // Nothing has run yet.
      cy.visit('/settings/import?source=organizate&type=full')
      // The panel scrolls, and the source picker above it pushes this below the fold.
      cy.get('[data-cy="oz-full-preview"]').scrollIntoView().should('be.visible')
      cy.get('[data-cy="oz-full-start"]').should('contain', 'Import everything')

      // Held by a slice for the next hour, so nothing on the server picks it
      // up while the spec runs.
      cy.task<{ id: string }[]>('db:insertRows', {
        table: 'import_jobs',
        rows: [{
          account_id: account.accountId,
          clinic_id: account.clinicId,
          source: 'organizate',
          steps: ['read', 'patients', 'appointments', 'ledger', 'bonos', 'files'],
          status: 'running',
          options: { quietUpcoming: true },
          progress: {
            phase: 'read', listIndex: 5, listCount: 7, page: 3, pageCount: 29,
            limited: { since: new Date().toISOString(), tries: 1, until: new Date(Date.now() + 600_000).toISOString() },
          },
          locked_until: new Date(Date.now() + 3_600_000).toISOString(),
          started_by: account.teamMemberId,
        }],
      }).then(([job]) => {
        cy.reload()
        cy.get('[data-cy="qc-job"]', { timeout: 15000 }).should('have.attr', 'data-status', 'running')
        cy.get('[data-cy="qc-job-now"]').should('contain', 'Reading Organízate: patients, 3 of 29')
        cy.get('[data-cy="qc-job"]').should('contain', 'Step 1 of 6').and('contain', 'Read Organízate')
        cy.get('[data-cy="qc-job-limited"]').should('contain', 'asking to wait')
        // A second import cannot be started beside it.
        cy.get('[data-cy="oz-full-start"]').should('not.exist')

        cy.task('db:updateRows', {
          table: 'import_jobs',
          match: { id: job!.id },
          values: {
            status: 'done',
            step_index: 6,
            progress: {},
            locked_until: null,
            finished_at: new Date().toISOString(),
            results: [
              { step: 'read', written: 9000, errors: [], warnings: [] },
              { step: 'patients', written: 800, errors: [], warnings: [] },
              { step: 'appointments', written: 6400, errors: [], warnings: [] },
              { step: 'ledger', written: 5100, errors: [], warnings: [] },
              { step: 'bonos', written: 120, errors: [], warnings: [] },
              { step: 'files', written: 130, errors: [], warnings: [] },
            ],
          },
        })
        // Polled every few seconds: it ends without a reload.
        cy.get('[data-cy="qc-job"]', { timeout: 15000 }).should('have.attr', 'data-status', 'done')
        cy.get('[data-cy="qc-job"]').should('contain', '9000 records').and('contain', '800 saved')
        cy.get('[data-cy="oz-full-start"]').should('contain', 'Import everything again')
      })
    })
  })
})
