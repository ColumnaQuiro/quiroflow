// Editing a home exercise the patient already has: the practitioner changes
// its note ("standing, not on all fours") and its dose from the record, the
// days the patient ticked stay (removing and assigning again lost them), the
// patient is pushed "Ejercicio actualizado", and the portal shows the new
// note with "Updated" and the date.

describe('Editing an assigned home exercise', () => {
  it('changes the note and dose in place, keeps the ticks, and the patient sees it', () => {
    const email = `exercise-edit-${Date.now()}@example.test`
    const password = 'valencia2026'
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Irene', lastName: 'Soler' }).then((patient) => {
        cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: patient.id, email, password })

        // Assigned with a note.
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=clinical`)
        cy.get('[data-cy="exercises-assign-open"]').click()
        cy.get('[data-cy="exercise-new"]').click()
        cy.get('[data-cy="exercise-name"]').type('Bird-dog')
        cy.get('[data-cy="exercise-new-dose-sets"]').type('3')
        cy.get('[data-cy="exercise-new-dose-reps"]').type('10')
        cy.get('[data-cy="exercise-new-dose-menu"]').click()
        cy.get('[data-cy="exercise-new-dose-note"]').click()
        cy.get('[data-cy="exercise-new-dose-notes"]').type('On all fours')
        cy.get('[data-cy="exercise-save"]').click()
        cy.get('[data-cy="exercise-row"]').should('have.length', 1).and('contain.text', '3 × 10')
        cy.get('[data-cy="exercise-row-note"]').should('have.text', 'On all fours')
        cy.logout()

        // The patient ticks today.
        cy.login(email, password)
        cy.visit('/portal/exercises')
        cy.get('[data-cy="exercise-open"]').click()
        cy.get('[data-cy="exercise-note"]').should('have.text', 'On all fours')
        cy.get('[data-cy="modal-close"]').click()
        cy.get('[data-cy="exercise-updated"]').should('not.exist')
        cy.get('[data-cy="exercise-done-today"]').click()
        cy.get('[data-cy="exercise-done-today"]').should('have.attr', 'aria-pressed', 'true')
        cy.clearAllCookies()
        cy.clearAllLocalStorage()

        // The practitioner edits it: new note, new dose. The tick stays, and
        // the push goes out because the note and dose really changed.
        cy.intercept('POST', '/api/exercises/notify-updated').as('notifyUpdated')
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=clinical`)
        cy.get('[data-cy="exercise-adherence"]').should('contain.text', '1 of 7')
        cy.get('[data-cy="exercise-row-menu"]').click()
        cy.get('[data-cy^="exercise-edit-"]').filter('button').click()
        cy.get('[data-cy="exercise-edit-form"]').should('be.visible')
        cy.get('[data-cy="exercise-edit-notes"]').should('have.value', 'On all fours').clear().type('Standing, not on all fours')
        cy.get('[data-cy="exercise-edit-sets"]').clear().type('2')
        cy.get('[data-cy="exercise-edit-reps"]').clear().type('12')
        cy.get('[data-cy="exercise-edit-save"]').click()
        cy.get('[data-cy="exercise-edit-form"]').should('not.exist')
        cy.wait('@notifyUpdated').its('response.body').should('deep.include', { ok: true, sent: true })
        cy.get('[data-cy="exercise-row"]').should('contain.text', '2 × 12')
        cy.get('[data-cy="exercise-row-note"]').should('have.text', 'Standing, not on all fours')
        cy.reload()
        cy.get('[data-cy="exercise-row-note"]').should('have.text', 'Standing, not on all fours')
        cy.get('[data-cy="exercise-adherence"]').should('contain.text', '1 of 7')
        cy.logout()

        // The patient sees the new note, marked as updated, and still today's tick.
        cy.login(email, password)
        cy.visit('/portal/exercises')
        cy.get('[data-cy="patient-exercise"]').should('have.length', 1).and('contain.text', 'Bird-dog')
        cy.get('[data-cy="exercise-dose"]').should('contain.text', '2 × 12')
        cy.get('[data-cy="exercise-updated"]').should('contain.text', 'Updated')
        cy.get('[data-cy="exercise-done-today"]').should('have.attr', 'aria-pressed', 'true')
        cy.get('[data-cy="exercise-open"]').click()
        cy.get('[data-cy="exercise-note"]').should('have.text', 'Standing, not on all fours')
      })
    })
  })
})
