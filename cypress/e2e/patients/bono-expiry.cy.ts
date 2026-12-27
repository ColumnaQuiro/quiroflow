// Bonos that expire (20261214161824_bonos_that_expire.sql; canvas "Bonos que
// caducan", 14 Dec 2026). A bono template can say it lasts N months; a bono
// past its date is closed, says "Expired", offers no session, and "Extend
// expiry" on its card reopens it.

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const daysFromToday = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return isoDay(d)
}

describe('Bonos that expire', () => {
  it('a template says how long its bonos last', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/packages')
      cy.get('[data-cy="settings-list"][data-ready="true"]').should('exist')

      // clickUntil, as settings-lists does: a click before hydration opens
      // nothing, and the panel then re-renders under the next command.
      cy.clickUntil('[data-cy="package-add"]', '[data-cy="package-form"]')
      cy.get('[data-cy="package-name-input"]').type('Bono caduca')
      cy.get('[data-cy="package-sessions-input"]').clear().type('10')
      cy.get('[data-cy="package-price-input"]').type('380')
      cy.get('[data-cy="package-expiry-select"]').select('Expires')
      cy.get('[data-cy="package-expiry-count"]').should('have.value', '12')
      cy.get('[data-cy="package-expiry-count"]').clear()
      cy.get('[data-cy="package-expiry-count"]').type('6')
      cy.get('[data-cy="package-expiry-example"]').should('contain', 'Sold today, it expires on')
      cy.get('[data-cy="package-save"]').click()

      cy.contains('[data-cy="package-row"]', 'Bono caduca').find('[data-cy="package-note"]').should('contain', 'expires after 6 months')
      cy.task('db:selectRows', { table: 'packages', columns: 'expires_after_count, expires_after_unit, expires_from', match: { account_id: account.accountId, name: 'Bono caduca' } }).then((rows: any) => {
        expect(rows[0]).to.deep.equal({ expires_after_count: 6, expires_after_unit: 'month', expires_from: 'purchase' })
      })
    })
  })

  it('an expired bono offers no session until its expiry is extended', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Elena', lastName: 'Caducada' }).then((patient: any) => {
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono viejo',
          sessionsTotal: 10,
          sessionsUsed: 6,
          priceCents: 38000,
          expiresAt: daysFromToday(-3),
        })
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono pronto',
          sessionsTotal: 5,
          sessionsUsed: 2,
          priceCents: 20000,
          expiresAt: daysFromToday(10),
        })

        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=billing`)

        // Closed by its date on insert, and said as expired rather than closed.
        cy.contains('[data-cy="bono-card"]', 'Bono viejo').within(() => {
          cy.get('[data-cy="bono-expired"]').should('contain', 'Expired')
          cy.get('[data-cy="bono-expired-line"]').should('contain', '4 unused')
        })
        cy.openBonoMenu('Bono viejo')
        cy.get('[data-cy="log-session-open"]').should('be.disabled')
        cy.get('body').type('{esc}')
        // The other one is live, with its date in amber.
        cy.contains('[data-cy="bono-card"]', 'Bono pronto').within(() => {
          cy.get('[data-cy="bono-expiry-note"]').should('contain', 'expires in 10 days')
        })
        cy.openBonoMenu('Bono pronto')
        cy.get('[data-cy="log-session-open"]').should('not.be.disabled')
        cy.get('body').type('{esc}')

        cy.openBonoMenu('Bono viejo')
        cy.get('[data-cy="bono-expiry-open"]').should('contain', 'Extend expiry').click()
        cy.get('[data-cy="bono-expiry-dialog"]').within(() => {
          cy.get('[data-cy="bono-expiry-choice-3"]').click()
          cy.get('[data-cy="bono-expiry-result"]').should('contain', 'It is open again with 4 sessions until')
        })
        cy.get('[data-cy="confirm-dialog-confirm"]').click()

        cy.contains('[data-cy="bono-card"]', 'Bono viejo').within(() => {
          cy.get('[data-cy="bono-expired"]').should('not.exist')
          cy.contains('4 of 10 sessions left').should('be.visible')
          cy.get('[data-cy="bono-expiry-note"]').should('contain', 'expires on')
        })
        cy.openBonoMenu('Bono viejo')
        cy.get('[data-cy="log-session-open"]').should('not.be.disabled')
        cy.task('db:selectRows', { table: 'package_purchases', columns: 'is_closed, expires_at', match: { patient_id: patient.id, package_name: 'Bono viejo' } }).then((rows: any) => {
          expect(rows[0].is_closed).to.equal(false)
          expect(rows[0].expires_at > daysFromToday(80)).to.equal(true)
        })
      })
    })
  })
})
