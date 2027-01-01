// Exercise programmes: built in Settings > Exercise Library, assigned whole
// from a patient's record (skipping what the patient already has), and made
// from what a patient has via "Save as programme". A programme is a template:
// assigning copies its items, so deleting it leaves the patient's exercises.

/** What is in a row's ⋯, which shows on hover. */
const rowMenu = (row: string, name: string, item: string) => {
  cy.contains(`[data-cy="${row}-row"]`, name).find(`[data-cy="${row}-row-menu"]`).click({ force: true })
  cy.get(`[data-cy="${item}"]`).click({ force: true })
}

describe('Exercise programmes', () => {
  it('is built in Settings, assigned whole on the record, and deleting it keeps what patients have', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }[]>('db:insertRows', {
        table: 'exercises',
        rows: [
          { account_id: account.accountId, name: 'Puente de glúteo' },
          { account_id: account.accountId, name: 'Gato-camello' },
          { account_id: account.accountId, name: 'Plancha lateral' },
        ],
      }).then(([bridge]) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Irene', lastName: 'Casas' }).then((patient) => {
          // Already has one of the programme's exercises.
          cy.task('db:insertRows', { table: 'patient_exercises', rows: [{ account_id: account.accountId, patient_id: patient.id, exercise_id: bridge.id, sets: 2, reps: '8' }] })

          cy.login(account.email, account.password)
          cy.visit('/settings/exercises')
          cy.get('[data-cy="settings-list"][data-ready="true"]')

          cy.get('[data-cy="exercises-tab-programs"]').click()
          cy.location('search').should('contain', 'tab=programs')
          cy.get('[data-cy="program-new"]').click()
          cy.get('[data-cy="program-name"]').type('Lumbalgia básica')
          cy.get('[data-cy="program-item-add"]').click()
          cy.contains('[data-cy="program-item-option"]', 'Puente de glúteo').click()
          cy.contains('[data-cy="program-item-option"]', 'Gato-camello').click()
          cy.get('[data-cy="program-item"]').eq(0).within(() => {
            cy.get('[data-cy="program-item-sets"]').type('3')
            cy.get('[data-cy="program-item-reps"]').type('12')
          })
          cy.get('[data-cy="program-item"]').eq(1).find('[data-cy="program-item-reps"]').type('10')
          cy.get('[data-cy="program-item"]').eq(1).find('[data-cy="program-item-frequency"]').type('2 veces al día')
          // Progressive: no fixed number, so the reps typed go.
          cy.get('[data-cy="program-item"]').eq(1).find('[data-cy="program-item-menu"]').click()
          cy.get('[data-cy="program-item-progressive"]').click()
          cy.get('[data-cy="program-item"]').eq(1).find('[data-cy="program-item-reps"]').should('not.exist')
          cy.get('[data-cy="program-save"]').click()
          cy.get('[data-cy="program-form"]').should('not.exist')
          cy.contains('[data-cy="program-row"]', 'Lumbalgia básica').should('contain', '2 exercises').and('contain', 'Gato-camello')

          // In a programme, so the library will not offer to delete it even archived.
          cy.get('[data-cy="exercises-tab-exercises"]').click()
          rowMenu('library', 'Gato-camello', 'library-archive')
          cy.get('[data-cy="library-row"]').should('have.length', 2)
          cy.get('[data-cy="exercises-tab-programs"]').click()
          cy.contains('[data-cy="program-row"]', 'Lumbalgia básica').find('[data-cy="program-open"]').click()
          cy.contains('[data-cy="program-item"]', 'Gato-camello').should('contain', 'archived').and('contain', 'Progressive')
          cy.contains('[data-cy="program-item"]', 'Puente de glúteo').find('[data-cy="program-item-reps"]').should('have.value', '12')
          cy.get('[data-cy="side-panel-close"]').click()
          cy.get('[data-cy="exercises-tab-exercises"]').click()
          cy.get('[data-cy="library-filters-toggle"]').click()
          cy.get('[data-cy="library-state-archived"]').click()
          cy.get('[data-cy="library-filters-toggle"]').click()
          cy.contains('[data-cy="library-archived-row"]', 'Gato-camello').find('[data-cy="library-row-menu"]').click({ force: true })
          cy.get('[data-cy="library-delete"]').should('not.exist')
          cy.get('[data-cy="library-restore"]').click({ force: true })
          cy.get('[data-cy="library-archived-row"]').should('not.exist')

          // On the record: one is new, the other they already have.
          cy.visit(`/patients/${patient.id}?tab=clinical`)
          cy.get('[data-cy="exercise-row"]').should('have.length', 1)
          cy.get('[data-cy="exercises-assign-open"]').click()
          // The programme ticks only the one they lack, with its dose to adjust.
          cy.contains('[data-cy="exercise-option"]', 'Puente de glúteo').should('contain', 'Already has it').find('input').should('be.disabled')
          cy.contains('[data-cy="exercise-group"]', 'Lumbalgia básica · 2').find('[data-cy="exercise-group-pick"]').should('contain', 'Choose 1').click()
          cy.get('[data-cy="exercise-chosen"]').should('have.length', 1).and('contain', 'Gato-camello')
          cy.get('[data-cy="exercise-chosen-frequency"]').should('have.value', '2 veces al día')
          cy.get('[data-cy="exercise-chosen"]').should('contain', 'Progressive')
          cy.get('[data-cy="exercise-save"]').should('contain', 'Assign 1').click()
          cy.get('[data-cy="exercise-row"]').should('have.length', 2)
          // The existing one keeps its own dose; the new one takes the programme's.
          cy.contains('[data-cy="exercise-row"]', 'Puente de glúteo').should('contain', '2 × 8')
          cy.contains('[data-cy="exercise-row"]', 'Gato-camello').should('contain', 'Progressive · 2 veces al día').and('not.contain', '10')

          // Deleting the programme leaves the patient's exercises alone.
          cy.visit('/settings/exercises?tab=programs')
          rowMenu('program', 'Lumbalgia básica', 'program-delete')
          cy.get('[data-cy="confirm-dialog"]').contains('button', 'Delete programme').click()
          cy.get('[data-cy="program-row"]').should('not.exist')
          cy.visit(`/patients/${patient.id}?tab=clinical`)
          cy.get('[data-cy="exercise-row"]').should('have.length', 2)
        })
      })
    })
  })

  it("saves a patient's exercises as a programme from the record", () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }[]>('db:insertRows', {
        table: 'exercises',
        rows: [
          { account_id: account.accountId, name: 'Rotación torácica' },
          { account_id: account.accountId, name: 'Bird-dog' },
        ],
      }).then(([rotation, birdDog]) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marcos', lastName: 'Peña' }).then((patient) => {
          cy.task('db:insertRows', {
            table: 'patient_exercises',
            rows: [
              { account_id: account.accountId, patient_id: patient.id, exercise_id: rotation.id, sets: 2, reps: '10' },
              { account_id: account.accountId, patient_id: patient.id, exercise_id: birdDog.id, reps: '30 s', frequency: 'diario' },
            ],
          })
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=clinical`)
          cy.get('[data-cy="exercise-row"]').should('have.length', 2)
          cy.get('[data-cy="exercises-menu"]').click()
          cy.get('[data-cy="exercises-save-as-program"]').click()
          cy.get('[data-cy="exercises-program-save"]').click()
          cy.get('[data-cy="exercises-program-form"]').should('contain', 'Give the programme a name.')
          cy.get('[data-cy="exercises-program-name"]').type('Dorsal')
          cy.get('[data-cy="exercises-program-save"]').click()
          cy.get('[data-cy="exercises-notice"]').should('contain', 'Saved as “Dorsal”.')

          cy.visit('/settings/exercises')
          cy.contains('[data-cy="program-row"]', 'Dorsal').should('contain', '2 exercises')
          cy.get('[data-cy="exercises-tab-programs"]').click()
          cy.contains('[data-cy="program-row"]', 'Dorsal').find('[data-cy="program-open"]').click()
          cy.contains('[data-cy="program-item"]', 'Rotación torácica').find('[data-cy="program-item-sets"]').should('have.value', '2')
          cy.contains('[data-cy="program-item"]', 'Bird-dog').find('[data-cy="program-item-frequency"]').should('have.value', 'diario')
        })
      })
    })
  })

  it("will not create or overwrite another clinic's programme", () => {
    cy.seedStaffAccount().then((other) => {
      cy.task<{ id: string }[]>('db:insertRows', { table: 'exercise_programs', rows: [{ account_id: other.accountId, name: 'Ajeno' }] }).then(([program]) => {
        cy.seedStaffAccount().then((mine) => {
          const as = { email: mine.email, password: mine.password, fn: 'save_exercise_program' }
          // Overwriting: RLS hides the row from the update, so nothing is found.
          cy.task<{ error: string | null }>('db:rpcAsStaff', { ...as, args: { p_account_id: mine.accountId, p_program_id: program.id, p_name: 'Mío', p_description: null, p_items: [] } })
            .its('error').should('match', /not found/i)
          // Creating one in their account: refused by the insert policy.
          cy.task<{ error: string | null }>('db:rpcAsStaff', { ...as, args: { p_account_id: other.accountId, p_program_id: null, p_name: 'Mío', p_description: null, p_items: [] } })
            .its('error').should('match', /row-level security/i)
          cy.task<{ name: string }[]>('db:selectRows', { table: 'exercise_programs', columns: 'name', match: { account_id: other.accountId } }).then((rows) => {
            expect(rows.map((r) => r.name)).to.deep.eq(['Ajeno'])
          })
        })
      })
    })
  })
})
