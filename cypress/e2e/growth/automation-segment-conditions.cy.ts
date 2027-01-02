// "Guardar como segmento" with conditions the Patients page's own filters
// cannot say -- an "or also" group and a "never" -- saved as they are
// (filters.rules), answered by the same evaluator as the send everywhere the
// segment is read: the snapshot the engine sends to, the Patients list it
// opens on, and a new send that copies its conditions back.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

describe('Segments that hold conditions', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.login(account.email, account.password)
    })
  })

  it('saves the conditions, opens on the same patients, and copies back', () => {
    const p = `seg${Math.random().toString(36).slice(2, 8)}`
    const seed = (firstName: string, tags: string[]) => cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags })
    seed('Uno', [`${p}-a`])
    seed('Dos', [`${p}-b`])
    seed('Tres', [`${p}-a`, `${p}-x`])
    seed('Cuatro', [`${p}-c`])

    const conditions = () => {
      cy.get('[data-test="service-toggle"]').click()
      cy.get('[data-test="service-reason"]').select('clinic')
    }

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    conditions()
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(`${p}-a`)
    cy.get('[data-test="cond-add-group"]').click()
    cy.get('[data-test="cond-add-new-group"]').select('tags')
    cy.get('[data-test="cond-any-0-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-any-0-0"] [data-test="cond-value"]').type(`${p}-b`)
    cy.get('[data-test="cond-add-never"]').select('tags')
    cy.get('[data-test="cond-never-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-never-0"] [data-test="cond-value"]').type(`${p}-x`)
    cy.get('[data-test="segment-count"]').should('contain', '2')

    // Nothing refused: the dialog opens with the conditions in it.
    cy.get('[data-test="segment-more"]').click()
    cy.get('[data-test="audience-save"]').click()
    cy.get('[data-test="audience-save-unsupported"]').should('not.exist')
    cy.get('[data-test="audience-save-conditions"]').should('contain', `${p}-b`).and('contain', `${p}-x`)
    cy.get('[data-test="audience-save-link"]').uncheck()
    cy.get('[data-cy=segment-name]').type(`Condiciones ${p}`)
    cy.get('[data-cy=confirm-dialog-confirm]').click()

    cy.task<{ id: string } | null>('db:segmentByName', { accountId: account.accountId, name: `Condiciones ${p}` }).then((segment) => {
      expect(segment).to.not.equal(null)
      const id = segment!.id

      // What a send aimed at the segment reaches.
      cy.task('db:refreshSegmentMembers')
      cy.task('db:audience', { kind: 'segment', id }).should('deep.equal', ['Dos', 'Uno'])

      // The Patients list opens on the same two, and says what it is filtering on.
      cy.visit(`/patients?segment=${id}`)
      cy.contains('Conditions:').should('be.visible')
      cy.contains('tr', 'Uno').should('exist')
      cy.contains('tr', 'Dos').should('exist')
      cy.contains('tr', 'Tres').should('not.exist')
      cy.contains('tr', 'Cuatro').should('not.exist')

      // A new send copies them back as its own conditions.
      cy.visit('/automations/new?kind=broadcast')
      // A send starts with an empty email; this one builds its own steps.
      cy.get('[data-test^="node-"]').contains('Email').click()
      cy.get('[data-test="step-menu"]').click()
      cy.get('[data-test="step-remove"]').click()
      cy.get('[data-test="node-trigger"]').click()
      conditions()
      cy.get('[data-test="segment-load"]').click()
      cy.get(`[data-test="audience-load-segment-${id}"]`).click()
      cy.get('[data-test="audience-load-copy"]').should('not.be.disabled').click()
      cy.get('[data-test="audience-load-apply"]').click()
      cy.get('[data-test="cond-any-0-0"]').should('exist')
      cy.get('[data-test="cond-never-0"]').should('exist')
      cy.get('[data-test="segment-count"]').should('contain', '2')
    })
  })
})
