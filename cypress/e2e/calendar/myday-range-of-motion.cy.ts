import { todayAt } from '../../support/calendar'
import { openMyDayVisit } from '../../support/myday'

// Range of motion (canvas Fyh9H8Xf…): the cross opened from beside the note
// on My Day, marked in quarters with a circle where it hurts, written into
// Objective as one line, saved per visit and zone, and compared with the
// earlier visit in Ficha › Progreso › Movilidad.
describe('Range of motion', () => {
  it('marks the cross beside the note and shows the change in Progress', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rosa', lastName: 'Giro' }).then((patient) => {
        const lastWeek = new Date(Date.now() - 7 * 86_400_000)
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: lastWeek.toISOString(), status: 'completed' }).then((prev) => {
          cy.task('db:insertRows', { table: 'visit_range_of_motion', rows: [{ account_id: account.accountId, appointment_id: prev.id, region: 'cx', ranges: { flex: 0.25, rl: 0.5, ext: 1 }, painful: [] }] })
        })
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(10, 0) }).then((today) => {
          cy.intercept({ url: '**/rest/v1/visit_range_of_motion*', method: 'POST' }).as('romSave')
          cy.login(account.email, account.password)
          cy.visit('/practitioner')
          openMyDayVisit('Rosa Giro')

          cy.get('[data-cy=rom-open]').should('contain', 'Mark the cross').click()
          cy.get('[data-cy=rom-panel][data-ready=true]')
          // Where they were last time, in grey, on the three lines marked then.
          cy.get('[data-cy=rom-ghost]').should('have.length', 3)

          // Half the flexion from the buttons, half the left rotation from the cross, and it hurts.
          cy.get('[data-cy=rom-step-flex-2]').click().should('have.attr', 'aria-pressed', 'true')
          cy.wait('@romSave')
          cy.get('[data-cy=rom-target-rl-2]').click({ force: true })
          cy.wait('@romSave')
          cy.get('[data-cy=rom-pain-rl]').click().should('have.attr', 'aria-pressed', 'true')
          cy.wait('@romSave')
          cy.get('[data-cy=rom-pain]').should('have.length', 1)
          cy.task<{ ranges: Record<string, number>; painful: string[] }[]>('db:selectRows', { table: 'visit_range_of_motion', columns: 'ranges, painful', match: { appointment_id: today.id, region: 'cx' } }).then((rows) => {
            expect(rows).to.have.length(1)
            expect(rows[0]!.ranges).to.deep.equal({ flex: 0.5, rl: 0.5 })
            expect(rows[0]!.painful).to.deep.equal(['rl'])
          })
          cy.get('[data-cy=side-panel-close]').click()

          // One line in Objective, kept in step.
          cy.get('[data-cy=soap-objective]').should('have.value', 'Range of motion CX: flexion ½, left rot. ½ with pain')
          cy.get('[data-cy=rom-open]').should('contain', 'Change')

          // Progress compares the two visits on the same cross.
          cy.visit(`/patients/${patient.id}?tab=progress`)
          cy.get('[data-cy=posture-mode-rom]').click()
          cy.get('[data-cy=rom-progress][data-ready=true]', { timeout: 20000 })
          cy.get('[data-cy=rom-progress-verdict]').should('contain', 'Better in 1 of 2 movements').and('contain', 'The same in 1')
          cy.get('[data-cy=rom-progress] [data-cy=rom-ghost]').should('have.length', 3)
          cy.get('[data-cy=rom-progress-table]').should('contain', '½, hurts')
        })
      })
    })
  })
})
