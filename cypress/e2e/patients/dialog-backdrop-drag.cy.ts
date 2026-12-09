// A dialog closes on a click on its backdrop, and not on a drag that only
// ENDS there.
//
// The browser sends `click` to the nearest element holding both the press and
// the release. Selecting the amount in the input and letting go past the
// panel's edge is therefore a click on the backdrop, and with `@click.self`
// it closed the dialog with what had been typed in it. v-backdrop-close
// (plugins/backdrop-close.ts) closes only when the press and the release were
// both on the backdrop. The events below are the ones the browser sends for
// each gesture, in its order, to the elements it sends them to.
//
// Shown on the payment-amount dialog in the patient's billing tab, where it
// was reported; every backdrop in the app goes through the same directive.
describe('Dialog backdrop', () => {
  beforeEach(() => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Bruno', lastName: 'Borde' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4400, status: 'unpaid' })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=billing`)
      })
    })
    cy.contains('INV-').should('exist')
    cy.contains('button', 'Take payment').click()
    cy.contains('button', 'Record payment').parents('form').as('form')
    cy.get('@form').contains('button', 'Record payment').click()
    cy.contains('button', 'Recording…').should('not.exist')
    cy.contains('tr', 'Receipt').click()
    cy.contains('[data-cy=ledger-payment]', 'Cash').find('[data-cy=ledger-payment-actions]').click()
    cy.get('[data-cy=payment-correct-amount]').click()
    cy.get('[data-cy=payment-amount-modal]').should('be.visible')
  })

  it('stays open when a press inside it is released over the backdrop, and the other way round', () => {
    cy.get('[data-cy=payment-amount-input]').clear().type('40')

    // Select the amount and drag past the panel's edge.
    cy.get('[data-cy=payment-amount-input]').trigger('pointerdown').trigger('mousedown')
    cy.get('[data-cy=payment-amount-backdrop]').trigger('pointerup', 'topLeft').trigger('mouseup', 'topLeft').trigger('click', 'topLeft')
    cy.get('[data-cy=payment-amount-modal]').should('be.visible')
    cy.get('[data-cy=payment-amount-input]').should('have.value', '40')

    // Pressed on the backdrop, released inside the panel.
    cy.get('[data-cy=payment-amount-backdrop]').trigger('pointerdown', 'topLeft').trigger('mousedown', 'topLeft')
    cy.get('[data-cy=payment-amount-input]').trigger('pointerup').trigger('mouseup')
    cy.get('[data-cy=payment-amount-backdrop]').trigger('click', 'topLeft')
    cy.get('[data-cy=payment-amount-modal]').should('be.visible')
    cy.get('[data-cy=payment-amount-input]').should('have.value', '40')

    // A click inside the panel was never a close, and still is not.
    cy.get('[data-cy=payment-amount-input]').click()
    cy.get('[data-cy=payment-amount-modal]').should('be.visible')
  })

  it('closes on a click on the backdrop itself', () => {
    cy.get('[data-cy=payment-amount-backdrop]').click('topLeft')
    cy.get('[data-cy=payment-amount-modal]').should('not.exist')
  })
})
