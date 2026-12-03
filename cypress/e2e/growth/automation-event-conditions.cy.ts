import { autoSaved } from '../../support/autoSave'

// "Solo si… › Y el paciente": an event automation's conditions on who the
// patient is, in the same editor a group send uses, kept as filters.rules and
// asked for the one patient by the same evaluator (audience_rule_ids). The old
// filters that only describe the patient are no longer offered beside them.
//
// The rule is in test mode with one email step, so a start is visible as the
// email it records, and its absence as none.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

const stamp = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`
const randomPhone = () => `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`

describe('Event automations: conditions on the patient', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.login(account.email, account.password)
    })
  })

  const cron = (path: string) => cy.request({ method: 'POST', url: `/api/automations/${path}`, headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } }).its('status').should('eq', 200)
  const patient = (extra: Record<string, unknown> = {}) =>
    cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Evento', lastName: 'Prueba', email: `evento.${stamp()}@example.test`, phone: randomPhone(), ...extra })
  const savedFilters = (id: string) =>
    cy.task<{ filters: Record<string, any> }[]>('db:selectRows', { table: 'automation_rules', columns: 'filters', match: { id } }).then((rows) => rows[0]!.filters)

  it('edits them under "And the patient" and saves them as conditions', () => {
    cy.visit('/automations/new')
    cy.get('[data-test="automation-name"]').clear().type('Alta VIP')
    cy.get('[data-test="stage-when"]').click()
    cy.get('[data-test="trigger-subject"]').select('patient')
    cy.get('[data-test="trigger-moment"]').select('created')
    cy.get('[data-test="stage-flow"]').click()
    cy.get('[data-test="node-trigger"]').click()

    // A tag is a condition now, not one of the event's own filters.
    cy.get('[data-test="trigger-filter-add"] option[value="tag_contains"]').should('not.exist')
    cy.get('[data-test="trigger-cond-add-all"]').select('tags')
    cy.get('[data-test="trigger-cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="trigger-cond-all-0"] [data-test="cond-value"]').type('vip')
    cy.get('[data-test="trigger-cond-add-never"]').select('tags')
    cy.get('[data-test="trigger-cond-never-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="trigger-cond-never-0"] [data-test="cond-value"]').type('baja')

    cy.get('[data-test="insert-root-root-0"]').click({ force: true })
    cy.get('[data-test="add-step-delay"]').click()
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    cy.location('pathname').then((path) => {
      savedFilters(path.split('/').pop()!).should((filters) => {
        expect(filters.rules).to.deep.include({
          all: [{ field: 'tags', op: 'contains', value: 'vip' }],
          never: [{ field: 'tags', op: 'contains', value: 'baja' }],
        })
      })
    })
  })

  it('starts only for the patients the conditions describe', () => {
    cy.task('db:createAutomationRule', {
      accountId: account.accountId,
      triggerEvent: 'atom',
      trigger: { subject: 'patient', moment: 'created', timing: null, options: {} },
      dryRun: true,
      filters: { rules: { all: [{ field: 'tags', op: 'contains', value: 'vip' }], never: [{ field: 'tags', op: 'contains', value: 'baja' }] } },
      actions: [{ type: 'email', config: { subject: 'Bienvenida VIP', body: '<p>Hola {{first_name}}</p>' } }],
    })
    patient({ tags: ['VIP-2026'] }).then((vip) => {
      patient({ tags: [] }).then((plain) => {
        patient({ tags: ['vip', 'baja'] }).then((left) => {
          cron('lead-sequence-cron')
          cron('lead-sequence-cron')
          cy.task<{ subject: string | null }[]>('auto:emailsFor', { patientId: vip.id }).should((rows) => expect(rows.map((r) => r.subject)).to.deep.eq(['Bienvenida VIP']))
          cy.task('auto:emailsFor', { patientId: plain.id }).should('have.length', 0)
          cy.task('auto:emailsFor', { patientId: left.id }).should('have.length', 0)
        })
      })
    })
  })
})
