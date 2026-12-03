import type { StaffAccount } from '../../support/commands'

// Each row of the patient list carries the patient's profile photo, set in
// their file, and the initials for anyone without one. The photos are public
// URLs built from the path the list already reads: no request per row.
describe('Patient list: profile photos', () => {
  it('shows the photo where there is one and the initials where there is not', () => {
    cy.intercept('POST', '**/storage/v1/object/sign/**').as('signUrl')

    cy.seedStaffAccount().then((account: StaffAccount) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Fotina', lastName: 'Conface' }).then((p) => {
        cy.task('db:setPatientPhoto', { accountId: account.accountId, patientId: p.id })
      })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Sinfo', lastName: 'Tografía' })

      cy.login(account.email, account.password)
      cy.visit('/patients')

      cy.contains('tr', 'Fotina Conface').within(() => {
        cy.get('[data-cy=patient-avatar]').should('have.attr', 'data-photo', 'yes')
        cy.get('[data-cy=patient-avatar] img')
          .should('have.attr', 'src')
          .and('include', '/storage/v1/object/public/patient-photos/')
        cy.get('[data-cy=patient-avatar] img').should(($img) => expect(($img[0] as HTMLImageElement).naturalWidth).to.be.greaterThan(0))
      })
      cy.contains('tr', 'Sinfo Tografía').within(() => {
        cy.get('[data-cy=patient-avatar]').should('have.attr', 'data-photo', 'no').and('have.text', 'ST')
      })

      cy.get('@signUrl.all').should('have.length', 0)
    })
  })
})
