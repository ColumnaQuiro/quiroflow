// Two dialogs on the patient record that could lose something on the way out.
//
// Transferring credit wrote two rows one after the other and read neither
// answer: if the second failed, the money left one patient, reached nobody,
// and the dialog closed as if it had worked. It is one insert now.
//
// The notices dialog closes on Escape, and the field being typed in saves as
// it is left; the record must show the new text, not the one from before.
describe('Dialogs on the patient record', () => {
  it('transfers credit whole, or not at all', () => {
    cy.seedStaffAccount().then((account) => {
      const patient = (firstName: string) => cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Traspaso' })
      patient('Alba').then((alba) => {
        patient('Berta').then((berta) => {
          const credits = (id: string) => cy.task<{ amount_cents: number }[]>('db:selectRows', { table: 'account_credits', columns: 'amount_cents', match: { patient_id: id } }).then((rows) => rows.map((r) => r.amount_cents).sort((a, b) => a - b))
          cy.task('db:insertRows', { table: 'account_credits', rows: [{ account_id: account.accountId, patient_id: alba.id, amount_cents: 5000, reason: 'Seed' }] })
          cy.login(account.email, account.password)
          cy.visit(`/patients/${alba.id}?tab=money`)
          cy.get('[data-cy=ledger-menu]', { timeout: 20000 }).click()
          cy.contains('button', 'Transfer credit').click()
          cy.get('[data-cy=credit-transfer-modal]').within(() => {
            cy.get('input[type=search]').type('Berta')
            cy.contains('li', 'Berta').click()
            cy.get('input[type=number]').type('20')
          })

          cy.intercept({ method: 'POST', url: '**/rest/v1/account_credits*', times: 1 }, { statusCode: 500, body: { message: 'down' } }).as('refused')
          cy.contains('[data-cy=credit-transfer-modal] button', 'Transfer').click()
          cy.wait('@refused').its('request.body').should('have.length', 2)
          cy.contains('[data-cy=credit-transfer-modal]', 'Nothing was moved').should('be.visible')
          credits(alba.id).should('deep.equal', [5000])
          credits(berta.id).should('deep.equal', [])

          cy.contains('[data-cy=credit-transfer-modal] button', 'Transfer').click()
          cy.get('[data-cy=credit-transfer-modal]').should('not.exist')
          credits(alba.id).should('deep.equal', [-2000, 5000])
          credits(berta.id).should('deep.equal', [2000])
        })
      })
    })
  })

  it('shows a notice typed and closed with Escape', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Carla', lastName: 'Aviso' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)
        cy.get('[data-cy=record-notice-add]', { timeout: 20000 }).click()
        cy.get('[data-cy=flags-dialog] textarea[placeholder^="Urgent findings"]').type('Marcapasos{esc}')
        cy.get('[data-cy=flags-dialog]').should('not.exist')
        cy.get('[data-cy=record-notices]').should('contain', 'Marcapasos')
      })
    })
  })
})
