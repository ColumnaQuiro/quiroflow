// "Ver los pacientes" and "Exportar" under a group send's count
// (components/automations/AudienceTools.vue): the full list behind the
// number, by tab, with why each one left out is left out, and the export of
// it -- both written to the access log. The list comes from the same
// computation as the count (segmentAudience), so its first tab is the count.

// The access log is written fire-and-forget (useAccessLog), so it is asked
// again until the row is there rather than once, too early.
function loggedRow<T extends { detail: Record<string, unknown> }>(accountId: string, kind: string, pick: (r: T) => boolean, tries = 20): Cypress.Chainable<T> {
  return cy.task<T[]>('db:selectRows', { table: 'patient_access_log', columns: 'detail', match: { account_id: accountId, kind } }).then((rows) => {
    const row = rows.find(pick)
    if (row) return cy.wrap(row)
    if (tries <= 1) throw new Error(`no ${kind} row in the access log`)
    return cy.wait(250).then(() => loggedRow(accountId, kind, pick, tries - 1))
  })
}

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

describe('Automation audience list and export', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount({ comped: true }).then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.login(account.email, account.password)
    })
  })
  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  it('lists who receives it, by which channel, who is left out and why; exports it, logged', () => {
    const tag = `lista-${Math.random().toString(36).slice(2, 8)}`
    const seed = (firstName: string, extra: Record<string, unknown> = {}) =>
      cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Prueba', tags: [tag], ...extra })
    seed('Alba', { phone: '600000001' })
    seed('Bruno', { email: `bruno-${tag}@example.test` })
    seed('Celia')
    seed('Menor', { isMinor: true, phone: '600000002' })
    seed('Nocontactar', { doNotContact: true, email: `nc-${tag}@example.test` })
    // Matches nothing: neither listed nor left out.
    cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ajena', tags: ['otro'] })

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    // A service notice, so marketing consent does not decide who is in it.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason-clinic"]').check()
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    cy.get('[data-test="segment-count"]').should('contain', '3')

    cy.intercept('POST', '/api/automations/audience-patients').as('list')
    cy.get('[data-test="audience-view"]').click()
    cy.wait('@list')
    cy.get('[data-test="audience-table"]').within(() => {
      // The first tab is the count above it.
      cy.get('[data-test="audience-table-count"]').should('have.text', '3')
      cy.get('[data-test="audience-tab-receive"]').should('contain', '3')
      cy.get('[data-test="audience-tab-whatsapp"]').should('contain', '1')
      cy.get('[data-test="audience-tab-email"]').should('contain', '1')
      cy.get('[data-test="audience-tab-no_contact"]').should('contain', '1')
      cy.get('[data-test="audience-tab-left_out"]').should('contain', '2')
      cy.get('[data-test="audience-row"]').should('have.length', 3)
      cy.contains('[data-test="audience-row"]', 'Alba').should('contain', 'WhatsApp')
      cy.contains('[data-test="audience-row"]', 'Bruno').should('contain', 'Email')
      cy.contains('[data-test="audience-row"]', 'Celia').should('contain', 'No contact')
      cy.root().should('not.contain', 'Ajena')

      cy.get('[data-test="audience-table-search"]').type('bru')
      cy.get('[data-test="audience-row"]').should('have.length', 1).and('contain', 'Bruno')
      cy.get('[data-test="audience-table-search"]').clear()

      cy.get('[data-test="audience-tab-no_contact"]').click()
      cy.get('[data-test="audience-row"]').should('have.length', 1).and('contain', 'Celia')

      cy.get('[data-test="audience-tab-left_out"]').click()
      cy.get('[data-test="audience-row"]').should('have.length', 2)
      cy.contains('[data-test="audience-row"]', 'Menor').find('[data-test="audience-row-reason"]').should('contain', 'A minor')
      cy.contains('[data-test="audience-row"]', 'Nocontactar').find('[data-test="audience-row-reason"]').should('contain', 'do not contact')
    })

    // Opening the list is a look at patient data: it is in the access log.
    loggedRow<{ detail: { view?: string; patients?: number } }>(account.accountId, 'record_opened', (r) => r.detail?.view === 'automation_audience').then((viewed) => {
      expect(viewed.detail.patients).to.eq(3)
    })

    // Export from the list: everyone, the left out with why, as CSV.
    cy.get('[data-test="audience-table-export"]').click()
    cy.get('[data-test="audience-export"]').within(() => {
      cy.get('[data-test="audience-export-all"]').click()
      cy.get('[data-test="audience-export-all"]').should('contain', '5')
      cy.get('[data-test="audience-export-col-reason"]').should('be.checked')
      cy.get('[data-test="audience-export-format-csv"]').click()
      cy.get('[data-test="audience-export-download"]').should('contain', '5').click()
    })
    cy.get('[data-test="audience-export"]').should('not.exist')
    // Back on the list it was opened from.
    cy.get('[data-test="audience-table"]').should('be.visible')

    const day = new Date().toISOString().slice(0, 10)
    cy.readFile(`cypress/downloads/automation-patients-${day}.csv`, { timeout: 15000 }).should((csv: string) => {
      const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
      expect(lines[0]).to.contain('Full name').and.contain('Why they are in')
      expect(lines).to.have.length(6)
      expect(csv).to.contain('Alba Prueba').and.contain(`bruno-${tag}@example.test`).and.contain('Left out: a minor')
      expect(csv).not.to.contain('Ajena')
    })

    loggedRow<{ detail: { export?: string; rows?: number; left_out?: boolean } }>(account.accountId, 'export', (r) => r.detail?.export === 'automation_audience').then((exported) => {
      expect(exported.detail.rows).to.eq(5)
      expect(exported.detail.left_out).to.eq(true)
    })
  })
})
