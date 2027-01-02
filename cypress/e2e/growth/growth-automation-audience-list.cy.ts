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
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    // A service notice, so marketing consent does not decide who is in it.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason"]').select('clinic')
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    cy.get('[data-test="segment-count"]').should('contain', '3')

    cy.intercept('POST', '/api/automations/audience-patients').as('list')
    cy.get('[data-test="segment-see-list"]').click()
    cy.wait('@list')
    cy.get('[data-test="audience-table"]').within(() => {
      // The title says the count; each group in the select, its own.
      cy.root().should('contain', '3 patients')
      const says = (tab: string, n: number) => cy.get(`[data-test="audience-tab"] option[value="${tab}"]`).should('contain', `(${n})`)
      says('receive', 3)
      says('whatsapp', 1)
      says('email', 1)
      says('no_contact', 1)
      says('left_out', 2)
      cy.get('[data-test="audience-row"]').should('have.length', 3)
      cy.contains('[data-test="audience-row"]', 'Celia').should('exist')
      cy.root().should('not.contain', 'Ajena')

      cy.get('[data-test="audience-table-search"]').type('bru')
      cy.get('[data-test="audience-row"]').should('have.length', 1).and('contain', 'Bruno')
      cy.get('[data-test="audience-table-search"]').clear()

      cy.get('[data-test="audience-tab"] select').select('no_contact')
      cy.get('[data-test="audience-row"]').should('have.length', 1).and('contain', 'Celia')

      cy.get('[data-test="audience-tab"] select').select('left_out')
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
