// A task added by hand from the patient's record (Resumen › Tareas,
// 20261211174017_staff_add_patient_tasks.sql): saved for the patient and the
// person it is for, listed there, and ticked off. Until then only automations
// and the receptionist could make one.
describe('Tasks on a patient record', () => {
  it('adds one, lists it and ticks it off', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Tarea', lastName: 'Pendiente' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        cy.get('[data-cy=summary-add]', { timeout: 20000 }).click()
        cy.url().should('include', 'sub=tasks')
        cy.get('[data-cy=task-title]').type('Call to confirm the report')
        cy.get('[data-cy=task-save]').click()

        cy.contains('[data-cy=task-row]', 'Call to confirm the report').should('be.visible')
        cy.task<{ team_member_id: string; done_at: string | null }[]>('db:selectRows', { table: 'staff_tasks', columns: 'team_member_id, done_at', match: { patient_id: patient.id } }).then((rows) => {
          expect(rows).to.have.length(1)
          expect(rows[0].team_member_id).to.equal(account.teamMemberId)
          expect(rows[0].done_at).to.equal(null)
        })

        cy.intercept('PATCH', '**/rest/v1/staff_tasks*').as('tick')
        cy.contains('[data-cy=task-row]', 'Call to confirm the report').find('[data-cy=task-done]').check()
        cy.wait('@tick')
        cy.task<{ done_at: string | null }[]>('db:selectRows', { table: 'staff_tasks', columns: 'done_at', match: { patient_id: patient.id } })
          .its('0.done_at')
          .should('not.equal', null)
      })
    })
  })
})
