// Informes › Exportar datos › Pacientes: "new patients last month, with how
// they came". The period can read the first completed visit instead of the
// created date (an import creates every old patient on the import's day), and
// the CSV carries Origen, Recomendado por and Primera visita.
const day = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const at = (offset: number) => new Date(`${day(offset)}T10:00:00`).toISOString()

describe('Patients export by first visit', () => {
  it('lists only the patients whose first visit falls in the period, with origin and who referred them', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      const base = { accountId: account.accountId, clinicId: account.clinicId }
      cy.task<{ id: string }>('db:createPatient', { ...base, firstName: 'Marta', lastName: 'Antigua' }).then((old) => {
        cy.task<{ id: string }>('db:createPatient', { ...base, firstName: 'Nora', lastName: 'Nueva', referralSource: 'Otro paciente' }).then((fresh) => {
          cy.task('db:createPatient', { ...base, firstName: 'Sin', lastName: 'Visita' })
          cy.task('db:updateRows', { table: 'patients', values: { referred_by_patient_id: old.id }, match: { id: fresh.id } })
          const visit = (patientId: string, offset: number) =>
            cy.task('db:createAppointment', { ...base, patientId, startsAt: at(offset), practitionerId: account.teamMemberId, status: 'completed' })
          // Marta came a year ago and again this week: not new.
          visit(old.id, -400)
          visit(old.id, -2)
          visit(fresh.id, -3)

          cy.login(account.email, account.password)
          cy.visit('/reports/data-exports')
          cy.get('[data-cy=data-export-date-basis]').select('first_visit')
          cy.get('[data-cy=data-export-range]').click()
          cy.get('input[data-date-field]').first().type(`{selectall}${day(-10)}`)
          cy.get('input[data-date-field]').last().type(`{selectall}${day(0)}`)
          cy.get('[data-cy=data-export-range-apply]').click()
          cy.get('[data-cy=data-export-count]').should('have.attr', 'data-count', '1')

          cy.window().then((win) => cy.spy(win.URL, 'createObjectURL').as('blob'))
          cy.get('[data-cy=data-export-generate]').click()
          cy.get('@blob').should('have.been.calledOnce').then((spy: any) => {
            const blob: Blob = spy.getCall(0).args[0]
            return cy.wrap(blob.text())
          }).then((csv) => {
            const [header, ...rows] = String(csv).trim().split('\n')
            // In the interface's language: English for the seeded account.
            expect(header).to.match(/Origin|Origen/).and.to.match(/Referred by|Recomendado por/).and.to.match(/First visit|Primera visita/)
            expect(rows).to.have.length(1)
            expect(rows[0]).to.contain('Nora').and.contain('Otro paciente').and.contain('Marta Antigua').and.contain(day(-3))
          })
        })
      })
    })
  })
})
