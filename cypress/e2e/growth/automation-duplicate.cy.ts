// "Duplicate" in an automation's Settings: a new automation with the same
// trigger and steps, paused, opened in place of the original -- and the
// original left exactly as it was.

interface SeededAccount {
  email: string
  password: string
  accountId: string
}
interface Step {
  id: string
  action_type: string
  position: number
  parent_id: string | null
  branch: string | null
  config: Record<string, any>
}

/** The tree without its ids: each step's type, place, parent's type, outlet and settings. */
function shape(list: Step[]) {
  const typeOf = new Map(list.map((s) => [s.id, s.action_type]))
  return list
    .map((s) => ({ type: s.action_type, position: s.position, parent: s.parent_id ? typeOf.get(s.parent_id) : null, branch: s.branch, config: s.config }))
    .sort((a, b) => a.type.localeCompare(b.type))
}

describe('Duplicate an automation', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.intercept('GET', '**/api/whatsapp/templates*', { body: { templates: [] } })
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.login(account.email, account.password)
    })
  })
  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  it('makes a paused copy with the same steps, opens it, and leaves the original alone', () => {
    cy.task<{ id: string }>('auto:createFlowRule', {
      accountId: account.accountId,
      name: 'Seguimiento',
      triggerEvent: 'appointment.completed',
      enabled: true,
      steps: [
        {
          type: 'wait_until',
          config: { event: 'appointment.booked', timeout_minutes: 7 * 24 * 60 },
          met: [{ type: 'tag', config: { mode: 'add', tag: 'volvio' } }],
          timeout: [{ type: 'notify', config: { to: { patients_practitioner: true }, title: 'Llamar' } }],
        },
      ],
    }).then((original) => {
      cy.task<Step[]>('auto:actionsForRule', { ruleId: original.id }).then((originalSteps) => {
        cy.intercept('POST', `/api/automations/${original.id}/duplicate`).as('duplicate')
        cy.visit(`/automations/${original.id}?tab=settings`)
        cy.get('[data-cy="automation-menu"]').click()
        cy.get('[data-test="menu-duplicate"]').click()
        cy.wait('@duplicate').its('response.body').then((copy: { id: string; name: string }) => {
          expect(copy.id).not.to.eq(original.id)
          expect(copy.name).to.eq('Seguimiento (copy)')
          cy.location('pathname', { timeout: 15000 }).should('eq', `/automations/${copy.id}`)

          cy.task<{ enabled: boolean; name: string; trigger_event: string }>('auto:ruleRow', { ruleId: copy.id }).then((row) => {
            expect(row.enabled).to.eq(false)
            expect(row.name).to.eq('Seguimiento (copy)')
            expect(row.trigger_event).to.eq('appointment.completed')
          })
          cy.task<Step[]>('auto:actionsForRule', { ruleId: copy.id }).then((steps) => {
            expect(shape(steps)).to.deep.eq(shape(originalSteps))
            // New steps, not the original's moved across.
            expect(steps.some((s) => originalSteps.some((o) => o.id === s.id))).to.eq(false)
          })
        })

        // The original keeps its steps and stays on.
        cy.task<Step[]>('auto:actionsForRule', { ruleId: original.id }).then((steps) => expect(shape(steps)).to.deep.eq(shape(originalSteps)))
        cy.task<{ enabled: boolean }>('auto:ruleRow', { ruleId: original.id }).its('enabled').should('eq', true)

        // A second copy counts on rather than repeating the name.
        cy.visit(`/automations/${original.id}?tab=settings`)
        cy.get('[data-cy="automation-menu"]').click()
        cy.get('[data-test="menu-duplicate"]').click()
        cy.wait('@duplicate').its('response.body.name').should('eq', 'Seguimiento (copy 2)')
      })
    })
  })
})
