// Settings › Ficha del paciente › Etiquetas: every tag the clinic's patients
// carry, in a clean list (no counts, no merging), each renamed or deleted
// from its own row. A rename onto an existing spelling joins the two and
// says so first; a delete says how many patients lose it; every patient
// changed is in the audit trail under the person who did it.

describe('Settings › Tags', () => {
  it('lists the tags without counts, searches and sorts them, renames one onto another and deletes one', () => {
    cy.seedStaffAccount().then((account) => {
      const make = (firstName: string, tags: string[]) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Prueba' }).then((p) => {
          cy.task('db:setPatientTags', { patientId: p.id, tags })
          return cy.wrap(p)
        })
      make('Nerea', ['lumbar', 'vip']).as('one')
      make('Iker', ['Lumbar', 'cervical']).as('two')
      make('Olga', ['lumbar', 'antiguo', 'otro']).as('three')

      cy.login(account.email, account.password)
      cy.visit('/settings/tags')
      cy.get('[data-cy="settings-list"][data-ready="true"]', { timeout: 20000 })

      // Most used first, but no counts on the list and nothing to merge with.
      cy.get('[data-cy="tag-row"]').should('have.length', 6)
      cy.get('[data-cy="tags-heading"]').should('have.text', 'Tag · 6')
      cy.get('[data-cy="tag-row"]').first().should('have.attr', 'data-tag', 'lumbar')
      cy.get('[data-cy="settings-list"]').should('not.contain', 'patient')
      cy.get('[data-cy="tag-select"], [data-cy="tags-select-all"], [data-cy="tag-merge"], [data-cy="tags-bulk-merge"]').should('not.exist')

      // Search and sort.
      cy.get('[data-cy="tags-search"]').type('LUMB')
      cy.get('[data-cy="tag-row"]').should('have.length', 2)
      cy.get('[data-cy="tags-search"]').clear()
      cy.get('[data-cy="tags-sort"]').select('name')
      cy.get('[data-cy="tag-row"]').first().should('have.attr', 'data-tag', 'antiguo')
      cy.get('[data-cy="tags-sort"]').select('count')

      // Renaming onto an existing spelling joins the two.
      cy.get('[data-cy="tag-row"][data-tag="Lumbar"] [data-cy="tag-rename"]').click()
      cy.get('[data-cy="tag-rename-input"]').clear().type('lumbar')
      cy.get('[data-cy="confirm-dialog"]').should('contain', 'already exists').contains('button', 'Rename and merge').click()
      cy.contains('“Lumbar” is now “lumbar” on 1 patient')
      cy.get('[data-cy="tag-row"][data-tag="Lumbar"]').should('not.exist')
      cy.get<{ id: string }>('@two').then((two) => {
        cy.task('db:patientTags', { patientId: two.id }).should('deep.equal', ['lumbar', 'cervical'])
        // In the audit trail, under the person who did it.
        cy.task<{ action: string; team_member_id: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }[]>('db:auditLogFor', { entityId: two.id }).then((log) => {
          const change = log.filter((r) => r.action === 'updated' && r.changes?.tags).pop()
          expect(change, 'tag change audited').to.exist
          expect(change!.changes!.tags.to).to.deep.equal(['lumbar', 'cervical'])
          expect(change!.team_member_id, 'attributed to the person').to.be.a('string')
        })
      })

      // Deleting one from its row says how many patients lose it first.
      cy.get('[data-cy="tag-row"][data-tag="antiguo"] [data-cy="tag-delete"]').click()
      cy.get('[data-cy="tags-delete-affected"]').should('contain', 'Removes it from 1 patient.')
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Delete').click()
      cy.contains('“antiguo” deleted from 1 patient')
      cy.get('[data-cy="tag-row"]').should('have.length', 4)
      cy.get<{ id: string }>('@three').then((three) => cy.task('db:patientTags', { patientId: three.id }).should('deep.equal', ['lumbar', 'otro']))
      cy.get<{ id: string }>('@one').then((one) => cy.task('db:patientTags', { patientId: one.id }).should('deep.equal', ['lumbar', 'vip']))
    })
  })
})
