import type { StaffAccount } from '../../support/commands'

// The photo in a patient's file, beside their conversation: in the list and
// over the open thread. Whoever has none keeps their initials.
describe('Inbox: profile photos', () => {
  it("shows the photo from the patient's file, and the initials without one", () => {
    cy.seedStaffAccount().then((account: StaffAccount) => {
      const person = (firstName: string, lastName: string, phoneNumber: string) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName }).then((p) => {
          cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: p.id, phoneNumber, direction: 'inbound', bodyPreview: 'Hola, una pregunta' })
          return cy.wrap(p.id)
        })
      person('Fotina', 'Conface', '+34600111222').then((patientId) => {
        cy.task('db:setPatientPhoto', { accountId: account.accountId, patientId })
      })
      person('Sinfo', 'Tografía', '+34600111333')

      cy.login(account.email, account.password)
      cy.visit('/inbox')

      cy.contains('[data-cy=inbox-row]', 'Fotina Conface').find('[data-cy=patient-avatar] img')
        .should(($img) => expect(($img[0] as HTMLImageElement).naturalWidth).to.be.greaterThan(0))
      cy.contains('[data-cy=inbox-row]', 'Sinfo Tografía').should('contain.text', 'ST').find('[data-cy=patient-avatar]').should('not.exist')

      cy.contains('[data-cy=inbox-row]', 'Fotina Conface').click()
      cy.get('[data-cy=thread-name]').should('contain.text', 'Fotina Conface').parent().parent().find('[data-cy=patient-avatar] img').should('be.visible')
    })
  })
})
