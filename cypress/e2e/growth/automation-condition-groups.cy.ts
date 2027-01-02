import { autoSaved } from '../../support/autoSave'
// The condition editor's three blocks on a one-off send -- "all of these",
// an "or also" group and "never" -- counted live, stored as conditions, and
// enrolled by the cron as exactly the patients the count showed. All three
// go through the one SQL evaluator (audience_rule_ids).

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

describe('Condition groups', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.login(account.email, account.password)
    })
  })
  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  it('"or also" adds a group, "never" takes people out, and the cron agrees', () => {
    const p = `cnd${Math.random().toString(36).slice(2, 8)}`
    const ids: Record<string, string> = {}
    const seed = (firstName: string, tags: string[]) =>
      cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags }).then((row) => (ids[firstName] = row.id))
    seed('Uno', [`${p}-a`])
    seed('Dos', [`${p}-b`])
    seed('Tres', [`${p}-a`, `${p}-x`])
    seed('Cuatro', [`${p}-c`])

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    // Who the conditions pick, not marketing consent: as a service notice it reaches everyone who matches.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason"]').select('clinic')
    cy.get('[data-test="cond-empty"]').scrollIntoView().should('be.visible')

    // All of these: tagged "a" -- Uno and Tres.
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(`${p}-a`)
    cy.get('[data-test="segment-count"]').should('contain', '2')

    // Or also: tagged "b" -- Dos joins.
    cy.get('[data-test="cond-add-group"]').click()
    cy.get('[data-test="cond-add-new-group"]').select('tags')
    cy.get('[data-test="cond-any-0-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-any-0-0"] [data-test="cond-value"]').type(`${p}-b`)
    cy.get('[data-test="segment-count"]').should('contain', '3')

    // Never: tagged "x" -- Tres goes, whatever else matched.
    cy.get('[data-test="cond-add-never"]').select('tags')
    cy.get('[data-test="cond-never-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-never-0"] [data-test="cond-value"]').type(`${p}-x`)
    cy.get('[data-test="segment-count"]').should('contain', '2')
    cy.get('[data-test="segment-see-list"]').click()
    cy.get('[data-test="audience-table"]').should('contain', 'Uno').and('contain', 'Dos').and('not.contain', 'Tres').and('not.contain', 'Cuatro')
    cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()

    cy.get('[data-test="insert-root-root-0"]').click({ force: true })
    cy.get('[data-test="add-step-tag"]').click()
    cy.get('[data-test="tag-input"]').type('contactado')
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    cy.get('[data-test="automation-activate"]').click()
    cy.get('[data-test="segment-activate"]').should('contain', '2 patients')
    cy.get('[data-test="segment-activate-test"]').click()
    cy.get('[data-test="automation-status"]').should('have.attr', 'data-active', 'true')

    cy.location('pathname').then((path) => {
      const ruleId = path.split('/').pop()!
      cy.task<{ segment: any }>('auto:ruleRow', { ruleId }).then((rule) => {
        expect(rule.segment.filters).to.deep.eq({})
        expect(rule.segment.rules).to.deep.eq({
          all: [{ field: 'tags', op: 'contains', value: `${p}-a` }],
          any_of: [[{ field: 'tags', op: 'contains', value: `${p}-b` }]],
          never: [{ field: 'tags', op: 'contains', value: `${p}-x` }],
        })
      })
      cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).then((runs) => {
        expect(runs.map((r) => r.patient_id).sort()).to.deep.eq([ids.Uno, ids.Dos].sort())
      })
    })
  })
})
