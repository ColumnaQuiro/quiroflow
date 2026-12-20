// A free trial cannot take its data out of QuiroFlow: exports are disabled
// with an «i» saying why, the routes behind them refuse, and the public API
// answers `trial_account` (dataExportBlocked in utils/billing.ts). Otherwise
// the trial is a free migration bridge: import from a system that will not
// let a clinic go, then export everything into a third one.
describe('A free trial cannot export its data', () => {
  it('disables exports with the reason, refuses the routes, and turns them on once the clinic is paid for', () => {
    // A seeded account is a free trial: exactly what this is about.
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Prueba' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit('/patients')
        // Export is in the selection's «···».
        cy.get('[data-cy=select-page]', { timeout: 20000 }).check()
        cy.get('[data-cy=bulk-more]').click()
        cy.get('[data-cy=patients-export]').should('be.disabled')
        cy.get('[data-cy=export-trial-tip]').first().should('have.attr', 'aria-label').and('match', /free trial/i)

        cy.task<string>('db:accessTokenFor', { email: account.email, password: account.password }).then((session) => {
          cy.request({ method: 'POST', url: `/api/patients/${patient.id}/gdpr-export`, headers: { Authorization: `Bearer ${session}` }, failOnStatusCode: false }).then((res) => {
            expect(res.status).to.eq(403)
            expect(res.body.data.reason).to.eq('trial_no_data_export')
          })
        })

        cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['patients:read'] }).then(({ token }) => {
          const me = () => cy.request({ url: '/api/public/v1/me', headers: { Authorization: `Bearer ${token}` }, failOnStatusCode: false })
          me().then((res) => {
            expect(res.status).to.eq(403)
            expect(res.body.error.code).to.eq('trial_account')
          })

          // The same token works the moment the account no longer is a
          // trial: nothing to reissue.
          cy.setComped(account.accountId, true)
          me().its('status').should('eq', 200)
          cy.visit('/patients')
          cy.get('[data-cy=select-page]', { timeout: 20000 }).check()
          cy.get('[data-cy=bulk-more]').click()
          cy.get('[data-cy=patients-export]').should('not.be.disabled')
          cy.get('[data-cy=export-trial-tip]').should('not.exist')
        })
      })
    })
  })

  it('stays closed after the trial ends unpaid, so waiting it out is no way round', () => {
    cy.seedStaffAccount().then((account) => {
      cy.setSubscriptionStatus(account.accountId, 'locked')
      cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['patients:read'] }).then(({ token }) => {
        cy.request({ url: '/api/public/v1/patients', headers: { Authorization: `Bearer ${token}` }, failOnStatusCode: false }).then((res) => {
          expect(res.status).to.eq(403)
          expect(res.body.error.code).to.eq('trial_account')
        })
      })
    })
  })
})
