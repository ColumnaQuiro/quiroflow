// "Ajuste 2": each visit done carries which one of its kind it was, and the
// past visits say how many of each there have been. One missed takes no number.
describe("The number of each visit on the patient's record", () => {
  it('counts the visits done, by type, and skips a no-show', () => {
    cy.seedStaffAccount().then((account) => {
      const a = account.accountId
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: a, name: 'Ajuste', stage: 'adjustment' }).then((type) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: a, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Reyes' }).then((patient) => {
          for (const [daysAgo, status] of [[21, 'completed'], [14, 'no_show'], [7, 'completed']] as const) {
            const at = new Date()
            at.setDate(at.getDate() - daysAgo)
            at.setHours(10, 0, 0, 0)
            cy.task('db:createAppointment', { accountId: a, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, appointmentTypeId: type.id, startsAt: at.toISOString(), status })
          }
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=appointments`)
          cy.get('[data-cy=visits-summary]').should('have.text', '2 adjustments')
          // Newest first.
          cy.get('[data-cy=patient-appointment-row]').should('have.length', 3)
          cy.get('[data-cy=patient-appointment-row]').eq(0).find('[data-cy=visit-number]').invoke('text').should('match', /^\s*2$/)
          cy.get('[data-cy=patient-appointment-row]').eq(1).find('[data-cy=visit-number]').should('not.exist')
          cy.get('[data-cy=patient-appointment-row]').eq(2).find('[data-cy=visit-number]').invoke('text').should('match', /^\s*1$/)
        })
      })
    })
  })
})
