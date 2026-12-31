import { todayAt } from '../../support/calendar'

// The day's visits by type, in the two places a clinic looks for them: "Hoy en
// la clínica" beside the calendar, and the Panel's "Visitas por tipo", which
// counts the same way (utils/visitTypeCounts). A free adjustment is one
// charged at nothing; a no-show is counted beside the first visits, never in.
describe('Visits by type', () => {
  it("counts today's on the calendar and in the Panel's widget", () => {
    cy.seedStaffAccount().then((account) => {
      const a = account.accountId
      const types: Record<string, string> = {}
      for (const [name, stage] of [['Primera visita', 'first_visit'], ['Ajuste', 'adjustment']] as const) {
        cy.task<{ id: string }>('db:createAppointmentType', { accountId: a, name, stage }).then((type) => {
          types[name] = type.id
        })
      }
      cy.task<{ id: string }>('db:createPatient', { accountId: a, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Prieto' }).then((patient) => {
        const visit = (type: string, hour: number, status: string) =>
          cy.task<{ id: string }>('db:createAppointment', { accountId: a, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, appointmentTypeId: types[type], startsAt: todayAt(hour, 0), status })
        cy.then(() => {
          visit('Primera visita', 9, 'completed')
          visit('Primera visita', 10, 'no_show')
          visit('Ajuste', 11, 'completed').then((v) => {
            cy.task<{ id: string }>('db:createInvoice', { accountId: a, patientId: patient.id, totalCents: 4500, status: 'paid', appointmentId: v.id }).then((inv) => {
              cy.task('db:createPayment', { accountId: a, invoiceId: inv.id, amountCents: 4500, method: 'card' })
            })
          })
          visit('Ajuste', 12, 'completed').then((v) => {
            cy.task('db:createInvoice', { accountId: a, patientId: patient.id, totalCents: 0, status: 'paid', appointmentId: v.id })
          })
        })
      })
      cy.task('db:updateRows', { table: 'team_members', match: { id: account.teamMemberId }, values: { dashboard_layout: [{ id: 'by-type', type: 'visits_by_type', size: 'sm' }] } })

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      const today = (key: string, n: string) => cy.get(`[data-cy="glance-type-${key}"]`, { timeout: 20000 }).find('span').last().should('have.text', n)
      today('first', '1')
      today('report', '0')
      today('revision', '0')
      today('adjustment', '1')
      today('free', '1')

      cy.visit('/dashboard')
      cy.get('[data-cy="visits-by-type"]', { timeout: 20000 })
      cy.get('[data-cy="visits-by-type-first"]').should('contain', '1 did not come').find('td').should('have.text', '1')
      cy.get('[data-cy="visits-by-type-free"] td').should('have.text', '1')
      cy.get('[data-cy="visits-by-type-total"] td').should('have.text', '3')
      cy.get('[data-cy="visits-by-type-collected"]').should('contain', '45,00')
    })
  })
})
