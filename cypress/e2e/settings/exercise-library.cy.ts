// Settings > Exercise Library: the clinic's home exercises, edited in one
// place. Counts say who is doing each now; anything a patient has ever had
// is archived rather than deleted, because deleting the library row would
// cascade to their assignment and its ticked days.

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
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').find('[data-cy="library-row-count"]').should('have.text', '1 patient')
      cy.contains('[data-cy="library-row"]', 'Rotación torácica').find('[data-cy="library-row-count"]').should('have.text', 'Nobody now')

      // Add one.
      cy.get('[data-cy="library-new"]').click()
      cy.get('[data-cy="library-name"]').type('Plancha lateral')
      cy.get('[data-cy="library-link"]').type('not a link')
      cy.get('[data-cy="library-save"]').click()
      cy.get('[data-cy="library-form"]').should('contain', 'https://')
      cy.get('[data-cy="library-link"]').clear().type('https://youtu.be/dQw4w9WgXcQ')
      cy.get('[data-cy="library-link-note"]').should('contain', 'inside the app and the portal')
      cy.get('[data-cy="library-link"]').clear().type('https://example.com/plancha')
      cy.get('[data-cy="library-link-note"]').should('contain', 'Only YouTube and Vimeo')
      cy.get('[data-cy="library-save"]').click()
      cy.get('[data-cy="library-form"]').should('not.exist')
      cy.contains('[data-cy="library-row"]', 'Plancha lateral').should('contain', 'Never assigned')
        .find('[data-cy="library-row-link"]').should('have.attr', 'href', 'https://example.com/plancha')

      // Found by search, accent-blind, and by who is doing it.
      cy.get('[data-cy="library-search"]').type('rotacion')
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Rotación torácica')
      cy.get('[data-cy="library-search"]').clear().type('nada parecido')
      cy.get('[data-cy="library-no-match"]').contains('button', 'Show all').click()
      cy.get('[data-cy="library-search"]').should('have.value', '')
      cy.get('[data-cy="library-filter-use"] select').select('now')
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Puente de glúteo')
      cy.get('[data-cy="library-filters-count"]').should('contain', '1 of 3')
      cy.get('[data-cy="library-filter-use"] select').select('never')
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Plancha lateral')
      cy.get('[data-cy="library-chosen-use"]').click()
      cy.get('[data-cy="library-row"]').should('have.length', 3)

      // Edit one: the change is on the library row every patient points at.
      // It opens as a panel over the list and says who the change reaches.
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').find('[data-cy="library-edit"]').click()
      cy.get('[data-cy="library-form-reach"]').should('contain', '1 patient is doing it now')
      cy.get('[data-cy="library-name"]').should('have.focus')
      // A click beside an untouched panel closes it; once typed in, it stays.
      cy.get('[data-cy="library-form"]').parent().click(10, 200)
      cy.get('[data-cy="library-form"]').should('not.exist')
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').find('[data-cy="library-edit"]').click()
      cy.get('[data-cy="library-instructions"]').type('Sube la cadera y aguanta 3 segundos.')
      cy.get('[data-cy="library-form"]').parent().click(10, 200)
      cy.get('[data-cy="library-form"]').should('exist')
      cy.get('[data-cy="library-save"]').click()
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').should('contain', 'Sube la cadera')

      // A second language from the dropdown, with a name of its own, and a
      // zone shared by both: the row says both, search finds the translated
      // name, and the language filter finds what is still missing it.
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').find('[data-cy="library-edit"]').click()
      cy.get('[data-cy="library-add-language"] select').select('pt')
      cy.get('[data-cy="library-lang-tab-pt"]').should('have.attr', 'aria-selected', 'true')
      cy.get('[data-cy="library-video-same"]').should('be.checked')
      cy.get('[data-cy="library-save"]').click()
      cy.get('[data-cy="library-form"]').should('contain', 'Give it a name in Português')
      cy.get('[data-cy="library-name"]').type('Ponte de glúteos')
      cy.get('[data-cy="library-region"]').select('back')
      cy.get('[data-cy="library-save"]').click()
      cy.get('[data-cy="library-form"]').should('not.exist')
      cy.contains('[data-cy="library-row"]', 'Puente de glúteo').should('contain', 'Low back and core')
      cy.get('[data-cy="library-search"]').type('ponte de')
      cy.get('[data-cy="library-row"]').should('have.length', 1).and('contain', 'Puente de glúteo')
      cy.get('[data-cy="library-search"]').clear()
      cy.get('[data-cy="library-filter-language"] select').select('missing:pt')
      cy.get('[data-cy="library-row"]').should('have.length', 2).and('not.contain', 'Puente de glúteo')
      cy.get('[data-cy="library-clear-filters"]').click()
      cy.get('[data-cy="library-row"]').should('have.length', 3)

      // Archive both unused and once-used: only the never-assigned one can be deleted.
      cy.contains('[data-cy="library-row"]', 'Plancha lateral').find('[data-cy="library-archive"]').click()
      cy.contains('[data-cy="library-row"]', 'Rotación torácica').find('[data-cy="library-archive"]').click()
      cy.get('[data-cy="exercises-tab-archived"]').should('contain', '2').click()
      cy.contains('[data-cy="library-archived-row"]', 'Rotación torácica').find('[data-cy="library-delete"]').should('not.exist')
      cy.contains('[data-cy="library-archived-row"]', 'Plancha lateral').find('[data-cy="library-delete"]').click()
      cy.contains('[data-cy="library-archived-row"]', 'Plancha lateral').should('not.exist')

      // Restore brings it back to the picker's list.
      cy.contains('[data-cy="library-archived-row"]', 'Rotación torácica').find('[data-cy="library-restore"]').click()
      cy.contains('[data-cy="library-row"]', 'Rotación torácica').should('exist')
      cy.get('[data-cy="library-archived"]').should('not.exist')
    })
  })
})
