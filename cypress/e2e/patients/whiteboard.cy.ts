// The Pizarra from the Files tab (components/whiteboard): drawing, leaving it,
// and filing it. The note for the patient belongs to one drawing: discarded,
// it must not be waiting in the next one, which in My Day can be another
// patient's.
function draw() {
  cy.get('[data-cy=whiteboard-canvas]')
    .trigger('pointerdown', 200, 200, { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, force: true })
    .trigger('pointermove', 260, 260, { pointerId: 1, pointerType: 'mouse', buttons: 1, force: true })
    .trigger('pointerup', 260, 260, { pointerId: 1, pointerType: 'mouse', force: true })
  cy.get('[data-cy=whiteboard-undo]').should('not.be.disabled')
}
function openBoard() {
  cy.get('[data-cy=files-whiteboard]').click()
  cy.get('[data-cy=whiteboard-picker]').should('be.visible')
  cy.get('[data-cy=whiteboard-open]').click()
  cy.get('[data-cy=whiteboard-canvas]').should('be.visible')
}

describe('Whiteboard', () => {
  it('asks before discarding, starts the next one blank, and files the drawing', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rita' }).then((p) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${p.id}?tab=attachments`)
        openBoard()
        draw()
        cy.get('[data-cy=whiteboard-done]').click()
        cy.get('[data-cy=whiteboard-patient-note]').type('Nota del primer dibujo')

        // Escape goes back to the drawing, with the note kept.
        cy.get('[data-cy=whiteboard-patient-note]').type('{esc}')
        cy.get('[data-cy=whiteboard-save]').should('not.exist')
        cy.get('[data-cy=whiteboard-done]').click()
        cy.get('[data-cy=whiteboard-patient-note]').should('have.value', 'Nota del primer dibujo').type('{esc}')

        // Leaving it asks, on top of the board.
        cy.get('[data-cy=whiteboard-close]').click()
        cy.get('[data-cy=confirm-dialog]').should('be.visible')
        cy.get('[data-cy=confirm-dialog-cancel]').click()
        cy.get('[data-cy=whiteboard]').should('be.visible')
        cy.get('[data-cy=whiteboard-close]').click()
        cy.get('[data-cy=confirm-dialog-confirm]').click()
        cy.get('[data-cy=whiteboard]').should('not.exist')

        openBoard()
        draw()
        cy.get('[data-cy=whiteboard-done]').click()
        cy.get('[data-cy=whiteboard-patient-note]').should('have.value', '')
        cy.get('[data-cy=whiteboard-send]').click().should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=whiteboard-name]').type('{selectall}Lumbares')
        cy.get('[data-cy=whiteboard-save-btn]').click()
        cy.get('[data-cy=whiteboard]').should('not.exist')
        cy.contains('[data-cy=file-name]', 'Lumbares.png').should('be.visible')
      })
    })
  })
})
