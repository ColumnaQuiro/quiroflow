import { autoSaved } from '../../support/autoSave'
// «Nueva automatización › Desde cero» (components/automations/NewDialog.vue):
// a name and what starts it, then the flow with the trigger's panel open. It
// replaced a four-step setup wizard.
describe('Creating an automation from scratch', () => {
  let account: { email: string; password: string; accountId: string; clinicId: string }

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as any
      cy.login(account.email, account.password)
    })
  })
  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  const ruleId = () => cy.location('pathname').then((path) => path.split('/').pop()!)

  it('asks for a name and what starts it, and opens the flow on its trigger', () => {
    cy.visit('/automations')
    cy.get('[data-test="new-automation"]').should('not.be.disabled').click()
    cy.get('[data-test="new-blank"]').click()
    cy.get('[data-cy="new-dialog"]').should('be.visible')
    cy.get('[data-test="new-name"]').type('Seguimiento de prueba')
    cy.get('[data-test="new-start-event"]').should('be.checked')
    cy.get('[data-test="new-create"]').click()

    // The flow, its name and its trigger's panel: what starts it, then who.
    cy.get('[data-test="automation-name"]').should('have.value', 'Seguimiento de prueba')
    cy.get('[data-test="trigger-panel"]').should('be.visible')
    cy.get('[data-test="trigger-subject"]').should('have.value', 'appointment')
    cy.get('[data-test="automation-status"]').should('have.attr', 'data-active', 'false').and('contain', 'Draft')

    // Choosing to create it is a change: it is saved, paused, and the URL loses the dialog's answers.
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    cy.location('search').should('not.contain', 'name=')
    ruleId().then((id) => {
      cy.task<{ name: string; enabled: boolean }>('auto:ruleRow', { ruleId: id }).then((row) => {
        expect(row.name).to.eq('Seguimiento de prueba')
        expect(row.enabled).to.eq(false)
      })
    })
  })

  it('starts from a segment of patients when asked', () => {
    cy.visit('/automations')
    cy.get('[data-test="new-automation"]').should('not.be.disabled').click()
    cy.get('[data-test="new-blank"]').click()
    cy.get('[data-test="new-name"]').type('Tres meses sin venir')
    cy.get('[data-test="new-start-segment"]').check()
    cy.get('[data-test="new-create"]').click()

    cy.get('[data-test="trigger-panel"]').should('be.visible')
    cy.get('[data-test="trigger-subject"]').should('have.value', 'group')
    cy.get('[data-test="builder-count"]').should('be.visible')
  })

  it('closes the step panel with Esc', () => {
    cy.visit('/automations/new')
    cy.get('[data-test="inspector"]').should('be.visible')
    cy.get('body').type('{esc}')
    cy.get('[data-test="inspector"]').should('not.exist')
    cy.get('[data-test="node-trigger"]').click()
    cy.get('[data-test="inspector"]').should('be.visible')
  })
})
