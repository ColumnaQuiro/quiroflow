// «No vino» pressed on the wrong visit: it had no way back from the visit.

type Row = Record<string, any>

describe('Undoing a no-show', () => {
  it('puts the visit back to booked, after asking', () => {
    cy.seedStaffAccount().then((account: Row) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: 'Novino' }).then((patient: any) => {
        cy.task('db:createAppointment', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          patientId: patient.id,
          practitionerId: account.teamMemberId,
          startsAt: new Date(Date.now() - 60_000).toISOString(),
          status: 'no_show',
        }).then((appointment: any) => {
          cy.login(account.email, account.password)
          cy.visit('/calendar')
          cy.calendarView('day')
          cy.contains('Lucía Novino', { timeout: 20000 }).click({ force: true })
          cy.get('[data-cy=undo-no-show]').click()
          cy.contains('Undo the no-show?').should('be.visible')
          cy.get('[data-cy=confirm-dialog]').contains('button', 'Undo no-show').click()
          cy.get('[data-cy=undo-no-show]').should('not.exist')
          cy.get('[data-cy=confirm-dialog]').should('not.exist')
          cy.task<Row>('db:appointmentById', { appointmentId: appointment.id }).its('status').should('eq', 'booked')
        })
      })
    })
  })
})
