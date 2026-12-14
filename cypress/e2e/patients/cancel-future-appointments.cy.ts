// «Cancelar todas», from the ⋯ of a patient's Próximas (Citas tab;
// components/patients/CancelFutureAppointmentsModal.vue): every visit ahead
// of them, listed and ticked, cancelled in one go with a reason. A past visit
// is not touched, one unticked visit is kept, "let the patient know" fires the
// clinic's appointment-cancelled automation once, for the soonest visit, and
// their care plan can be closed with it.
describe('Cancelling all upcoming appointments', () => {
  it('cancels the visits ahead that are ticked, closes the plan, and tells the patient once', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Teo', lastName: 'Baja' }).then((patient) => {
        const day = 86_400_000
        const book = (offsetDays: number) =>
          cy.task<{ id: string }>('db:createAppointment', {
            accountId: account.accountId,
            clinicId: account.clinicId,
            patientId: patient.id,
            practitionerId: account.teamMemberId,
            startsAt: new Date(Date.now() + offsetDays * day).toISOString(),
          })
        cy.task('db:insertRows', {
          table: 'automation_rules',
          rows: [{ account_id: account.accountId, name: 'Cita cancelada', trigger_event: 'appointment.cancelled', enabled: true, entry_mode: 'every_time' }],
        })
        cy.task<{ id: string }>('db:createCarePlan', { accountId: account.accountId, patientId: patient.id, totalVisits: 12, name: 'Plan de prueba', startedAt: new Date(Date.now() - 30 * day).toISOString().slice(0, 10) }).then((plan) => {
          book(-3).then((past) =>
            book(2).then((soonest) =>
              book(9).then((next) =>
                book(16).then((kept) => {
                  cy.intercept('POST', '/api/automations/fire', { ok: true }).as('fire')
                  cy.login(account.email, account.password)
                  cy.visit(`/patients/${patient.id}?tab=appointments`)
                  // Only in Próximas now, no longer in the record's own menu.
                  cy.get('[aria-label="More actions"]').click()
                  cy.get('[data-cy=patient-cancel-future]').should('not.exist')
                  cy.get('body').type('{esc}')
                  cy.get('[data-cy=upcoming-more]').click()
                  cy.get('[data-cy=upcoming-cancel-all]').should('have.text', 'Cancel all').click()

                  cy.get('[data-cy=cancel-future-row]').should('have.length', 3)
                  cy.get('[data-cy=cancel-future-summary]').should('contain', '3 visits')
                  cy.get('[data-cy=cancel-future-row]').last().find('input').uncheck()
                  cy.get('[data-cy=cancel-future-summary]').should('contain', '2 visits')
                  cy.get('[data-cy=cancel-future-reason] select').should('have.value', 'left_treatment')
                  cy.get('[data-cy=cancel-future-close-plan]').should('be.checked')
                  cy.get('[data-cy=cancel-future-notify]').check()
                  cy.get('[data-cy=cancel-future-confirm]').should('have.text', 'Cancel 2 appointments').click()
                  cy.contains('2 appointments cancelled').should('be.visible')
                  cy.wait('@fire').its('request.body').should('deep.include', { triggerEvent: 'appointment.cancelled', patientId: patient.id, appointmentId: soonest.id })

                  const rowOf = (id: string) => cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'status, cancellation_reason', match: { id } }).its('0')
                  rowOf(soonest.id).should('deep.include', { status: 'cancelled', cancellation_reason: 'left_treatment' })
                  rowOf(next.id).should('deep.include', { status: 'cancelled', cancellation_reason: 'left_treatment' })
                  rowOf(kept.id).its('status').should('not.eq', 'cancelled')
                  rowOf(past.id).its('status').should('not.eq', 'cancelled')
                  cy.get('@fire.all').should('have.length', 1)
                  cy.task<any[]>('db:selectRows', { table: 'care_plans', columns: 'ended_at', match: { id: plan.id } }).its('0.ended_at').should('be.a', 'string')
                }),
              ),
            ),
          )
        })
      })
    })
  })

  it('offers it only with two or more visits ahead', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Uma', lastName: 'Baja' }).then((patient) => {
        cy.task('db:createAppointment', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          patientId: patient.id,
          practitionerId: account.teamMemberId,
          startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=appointments`)
        cy.get('#appts-upcoming-heading').should('contain', '1')
        cy.get('[data-cy=upcoming-more]').should('not.exist')
      })
    })
  })
})
