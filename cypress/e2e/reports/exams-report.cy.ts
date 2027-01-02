// Reports › Exams (pages/reports/exams.vue, composables/useExamReport.ts):
// each exam in the period with the adjustments since. One patient had a first
// exam, three adjustments, a re-exam and one more; another only a first exam
// and a visit that was missed. The counting itself is
// tests/unit/exam-report.test.ts; this is that the right visits are read.
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

describe('Exams report', () => {
  it('lists each exam with the adjustments up to the next one, by type and sorted', () => {
    cy.seedStaffAccount().then((account) => {
      // A free trial cannot export.
      cy.task('db:setSubscriptionStatus', { accountId: account.accountId, status: 'active' })
      const type = (name: string, stage: string) => cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name, stage })
      const visit = (patientId: string, appointmentTypeId: string, days: number, status = 'completed') =>
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, practitionerId: account.teamMemberId, appointmentTypeId, startsAt: daysAgo(days), status })
      const patient = (firstName: string) => cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Ejemplo' })

      type('Detailed Exam', 'first_visit').then((first) => {
        type('Reassessment', 'revision').then((again) => {
          type('Adjustment', 'adjustment').then((adjustment) => {
            patient('Ana').then((ana) => {
              visit(ana.id, first.id, 25)
              for (const d of [22, 19, 16]) visit(ana.id, adjustment.id, d)
              visit(ana.id, again.id, 10)
              visit(ana.id, adjustment.id, 5)
            })
            patient('Bruno').then((bruno) => {
              visit(bruno.id, first.id, 8)
              visit(bruno.id, adjustment.id, 4, 'no_show')
              // Before the period: not listed.
              visit(bruno.id, again.id, 90)
            })
          })
        })
      })

      cy.login(account.email, account.password)
      cy.visit('/reports')
      cy.get('a[href="/reports/exams"]').first().click()
      cy.get('[data-cy=exams-report][data-ready=true]', { timeout: 20000 })

      // Newest first.
      cy.get('[data-cy=exams-row]').should('have.length', 3)
      cy.get('[data-cy=exams-row]').eq(0).should('contain', 'Bruno Ejemplo').and('contain', 'Detailed Exam').find('[data-cy=exams-adjustments]').should('have.text', '0')
      cy.get('[data-cy=exams-row]').eq(1).should('contain', 'Ana Ejemplo').and('contain', 'Reassessment').find('[data-cy=exams-adjustments]').should('have.text', '1')
      cy.get('[data-cy=exams-row]').eq(2).should('contain', 'Ana Ejemplo').and('contain', 'Detailed Exam').find('[data-cy=exams-adjustments]').should('have.text', '3')

      cy.get('[data-cy=exams-sort-adjustments]').click()
      cy.get('[data-cy=exams-row]').eq(0).find('[data-cy=exams-adjustments]').should('have.text', '3')

      cy.get('[data-cy=exams-stage-revision]').click()
      cy.get('[data-cy=exams-row]').should('have.length', 1).and('contain', 'Reassessment')
      cy.get('[data-cy=exams-count]').should('have.text', '1 exam')

      cy.get('[data-cy=report-export]').click()
      cy.get('[data-cy=exams-export-xlsx]').should('be.visible')
      cy.get('[data-cy=exams-export-csv]').should('be.visible')
      cy.get('[data-cy=exams-export-pdf]').should('be.visible')
    })
  })
})
