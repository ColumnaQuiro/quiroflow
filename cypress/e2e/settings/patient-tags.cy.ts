// Settings > Tags: every tag the clinic's patients carry, with how many carry
// it, and tidying them in bulk. The count opens the Patients list filtered by
// the tag; a rename onto an existing spelling joins the two; deleting several
// says how many patients lose one first, and every patient changed is in the
// audit trail under the person who did it.

describe('Settings › Tags', () => {
  it('counts each tag, links to its patients, renames and deletes several at once', () => {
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

      // Counts, most used first.
      cy.get('[data-cy="tag-row"]').should('have.length', 6)
      cy.get('[data-cy="tag-row"]').first().should('have.attr', 'data-tag', 'lumbar').find('[data-cy="tag-count"]').should('have.text', '2 patients')
      cy.get('[data-cy="tag-row"][data-tag="Lumbar"] [data-cy="tag-count"]').should('have.text', '1 patient')

      // Search and sort.
      cy.get('[data-cy="tags-search"]').type('LUMB')
      cy.get('[data-cy="tag-row"]').should('have.length', 2)
      cy.get('[data-cy="tags-search"]').clear()
      cy.get('[data-cy="tags-sort"]').select('name')
      cy.get('[data-cy="tag-row"]').first().should('have.attr', 'data-tag', 'antiguo')
      cy.get('[data-cy="tags-sort"]').select('count')

      // The count opens the Patients list filtered by that tag.
      cy.get('[data-cy="tag-row"][data-tag="lumbar"] [data-cy="tag-count"]').click()
      cy.location('pathname').should('eq', '/patients')
      cy.location('search').should('include', 'tags=lumbar').and('include', 'status=any')
      cy.get('[data-cy="select-row"]').should('have.length', 2)

      // Renaming onto an existing spelling joins the two.
      cy.visit('/settings/tags')
      cy.get('[data-cy="settings-list"][data-ready="true"]', { timeout: 20000 })
      cy.get('[data-cy="tag-row"][data-tag="Lumbar"] [data-cy="tag-rename"]').click()
      cy.get('[data-cy="tag-rename-input"]').clear().type('lumbar')
      cy.get('[data-cy="confirm-dialog"]').should('contain', 'already exists').contains('button', 'Rename and merge').click()
      cy.contains('“Lumbar” is now “lumbar” on 1 patient')
      cy.get('[data-cy="tag-row"][data-tag="Lumbar"]').should('not.exist')
      cy.get('[data-cy="tag-row"][data-tag="lumbar"] [data-cy="tag-count"]').should('have.text', '3 patients')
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

      // Delete several at once: the confirmation counts patients, not tags.
      cy.get('[data-cy="tag-row"][data-tag="cervical"] [data-cy="tag-select"]').check()
      cy.get('[data-cy="tag-row"][data-tag="antiguo"] [data-cy="tag-select"]').check()
      cy.get('[data-cy="tag-row"][data-tag="otro"] [data-cy="tag-select"]').check()
      cy.get('[data-cy="tags-selected"]').should('have.text', '3 selected')
      cy.get('[data-cy="tags-bulk-delete"]').click()
      cy.get('[data-cy="tags-delete-affected"]').should('contain', 'Removes at least one of them from 2 patients.')
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Delete').click()
      cy.contains('3 tags deleted from 2 patients')
      cy.get('[data-cy="tag-row"]').should('have.length', 2)
      cy.get<{ id: string }>('@three').then((three) => cy.task('db:patientTags', { patientId: three.id }).should('deep.equal', ['lumbar']))
      cy.get<{ id: string }>('@one').then((one) => cy.task('db:patientTags', { patientId: one.id }).should('deep.equal', ['lumbar', 'vip']))
    })
  })
})
