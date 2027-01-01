// Settings > Exercise Library: the clinic's home exercises, edited in one
// place. Counts say who is doing each now; anything a patient has ever had
// is archived rather than deleted, because deleting the library row would
// cascade to their assignment and its ticked days.

/** What is in a row's ⋯, which shows on hover. */
const rowMenu = (row: string, name: string, item: string) => {
  cy.contains(`[data-cy="${row}-row"]`, name).find(`[data-cy="${row}-row-menu"]`).click({ force: true })
  cy.get(`[data-cy="${item}"]`).click({ force: true })
}

describe('Exercise library', () => {
  it('adds, edits, counts, archives and only deletes what was never assigned', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Eva', lastName: 'Soler' }).then((patient) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Hugo', lastName: 'Ruiz' }).then((past) => {
          cy.task<{ id: string }[]>('db:insertRows', {
            table: 'exercises',
            rows: [
              { account_id: account.accountId, name: 'Puente de glúteo' },
              { account_id: account.accountId, name: 'Rotación torácica' },
            ],
          }).then(([bridge, rotation]) => {
            cy.task('db:insertRows', {
              table: 'patient_exercises',
              rows: [
                { account_id: account.accountId, patient_id: patient.id, exercise_id: bridge.id },
                // Stopped: counts as "ever", not "now".
                { account_id: account.accountId, patient_id: past.id, exercise_id: rotation.id, ended_at: new Date().toISOString() },
              ],
            })
          })
        })
      })

      cy.login(account.email, account.password)
      cy.visit('/settings/exercises')
      cy.get('[data-cy="settings-list"][data-ready="true"]')
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').find('[data-cy="library-row-count"]').should('contain.text', '1 patient')
      cy.contains('[data-cy="library-row"]', 'Rotación torácica').find('[data-cy="library-row-count"]').should('contain.text', '0 patients')

      // Add one.
      cy.get('[data-cy="library-new"]').click()
      cy.get('[data-cy="library-name"]').type('Plancha lateral')
      cy.get('[data-cy="library-link"]').type('not a link')
      cy.get('[data-cy="library-save"]').click()
      cy.get('[data-cy="library-form"]').should('contain', 'https://')
      cy.get('[data-cy="library-link"]').clear().type('https://youtu.be/dQw4w9WgXcQ')
      cy.get('[data-cy="library-form-player"]').should('exist')
      cy.get('[data-cy="library-media-change"]').click()
      cy.get('[data-cy="library-link-note"]').should('contain', 'inside the app and the portal')
      cy.get('[data-cy="library-link"]').clear().type('https://example.com/plancha')
      cy.get('[data-cy="library-link-note"]').should('contain', 'Only YouTube and Vimeo')
      cy.get('[data-cy="library-save"]').click()
      cy.get('[data-cy="library-form"]').should('not.exist')
      cy.contains('[data-cy="library-row"]', 'Plancha lateral').should('exist')

      // Found by search, accent-blind, and by who is doing it.
      cy.get('[data-cy="library-search"]').type('rotacion')
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Rotación torácica')
      cy.get('[data-cy="library-search"]').clear().type('nada parecido')
      cy.get('[data-cy="library-no-match"]').contains('button', 'Show all').click()
      cy.get('[data-cy="library-search"]').should('have.value', '')
      cy.get('[data-cy="library-filters-toggle"]').click()
      cy.contains('[data-cy="library-filter-use"]', 'Somebody now').click()
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Puente de glúteo')
      cy.get('[data-cy="library-filters-panel"]').should('contain', '1 exercise')
      cy.contains('[data-cy="library-filter-use"]', 'Never assigned').click()
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Plancha lateral')
      cy.get('[data-cy="library-chosen"]').should('have.length', 1).find('button').click()
      cy.get('[data-cy="library-row"]').should('have.length', 3)

      // A new one half written is not lost by a click beside the panel.
      cy.get('[data-cy="library-new"]').click()
      cy.get('[data-cy="library-name"]').type('A medias')
      cy.get('[data-cy="library-form"]').parent().click(10, 200)
      cy.get('[data-cy="library-form"]').should('exist')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.get('[data-cy="library-form"]').should('not.exist')

      // Edit one: the change is on the library row every patient points at.
      // The panel says who it reaches, and saves by itself.
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').find('[data-cy="library-open"]').click()
      cy.get('[data-cy="library-form-reach"]').should('contain', '1 patient has it')
      cy.get('[data-cy="library-instructions"]').type('Sube la cadera y aguanta 3 segundos.')
      cy.contains('[data-cy="library-form"]', 'Saved')
      cy.get('[data-cy="library-form"]').parent().click(10, 200)
      cy.get('[data-cy="library-form"]').should('not.exist')
      cy.task<{ instructions: string | null }[]>('db:selectRows', { table: 'exercises', columns: 'instructions', match: { account_id: account.accountId, name: 'Puente de glúteo' } })
        .its('0.instructions').should('eq', 'Sube la cadera y aguanta 3 segundos.')

      // A second language from the dropdown, with a name of its own, and a
      // zone shared by both: the row says the zone, search finds the
      // translated name, and the language filter finds what still lacks it.
      rowMenu('library', 'Puente de glúteo', 'library-edit')
      cy.get('[data-cy="library-add-language"] select').select('pt')
      cy.get('[data-cy="library-lang-tab-pt"]').should('have.attr', 'aria-selected', 'true')
      cy.get('[data-cy="library-video-same"]').should('have.attr', 'aria-checked', 'true')
      // Without a name it is not saved, and leaving says so.
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="confirm-dialog"]').should('contain', 'Give it a name in Português')
      cy.get('[data-cy="confirm-dialog-cancel"]').click()
      cy.get('[data-cy="library-name"]').type('Ponte de glúteos')
      cy.get('[data-cy="library-region"]').select('back')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="library-form"]').should('not.exist')
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').should('contain', 'Low back and core')
      cy.get('[data-cy="library-search"]').type('ponte de')
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Puente de glúteo')
      cy.get('[data-cy="library-search"]').clear()
      cy.get('[data-cy="library-filters-toggle"]').click()
      cy.contains('[data-cy="library-filter-language"]', 'Missing Portuguese').click()
      cy.get('[data-cy="library-row"]').should('have.length', 2).and('not.contain', 'Puente de glúteo')
      cy.get('[data-cy="library-filters-clear"]').click()
      cy.get('[data-cy="library-filters-toggle"]').click()
      cy.get('[data-cy="library-row"]').should('have.length', 3)

      // Archive both unused and once-used: only the never-assigned one can be deleted.
      rowMenu('library', 'Plancha lateral', 'library-archive')
      cy.get('[data-cy="library-row"]').should('have.length', 2)
      rowMenu('library', 'Rotación torácica', 'library-archive')
      cy.get('[data-cy="library-row"]').should('have.length', 1)
      cy.get('[data-cy="library-filters-toggle"]').click()
      cy.get('[data-cy="library-state-archived"]').should('contain', '2').click()
      cy.get('[data-cy="library-filters-toggle"]').click()
      cy.contains('[data-cy="library-archived-row"]', 'Rotación torácica').find('[data-cy="library-row-menu"]').click({ force: true })
      cy.get('[data-cy="library-restore"]').should('exist')
      cy.get('[data-cy="library-delete"]').should('not.exist')
      cy.get('body').type('{esc}')
      cy.contains('[data-cy="library-archived-row"]', 'Plancha lateral').find('[data-cy="library-row-menu"]').click({ force: true })
      cy.get('[data-cy="library-delete"]').click({ force: true })
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.contains('[data-cy="library-archived-row"]', 'Plancha lateral').should('not.exist')

      // Restore brings it back to the picker's list.
      cy.contains('[data-cy="library-archived-row"]', 'Rotación torácica').find('[data-cy="library-row-menu"]').click({ force: true })
      cy.get('[data-cy="library-restore"]').click({ force: true })
      cy.get('[data-cy="library-archived-row"]').should('not.exist')
      cy.get('[data-cy="library-chosen"]').find('button').click()
      cy.contains('[data-cy="library-row"]', 'Rotación torácica').should('exist')
    })
  })
})
