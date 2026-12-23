import { chooseFromCalendarMore, dateInputValue } from '../../support/calendar'

// The calendar's dialogs change several visits at once. When something they
// need to know cannot be read they say so and change nothing; and a visit they
// cancel gives back the bono session it had already drawn.
const tomorrowAt = (h: number) => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, 0, 0, 0)
  return d
}
/** Refuses the request while `down` is true, and lets it through afterwards. */
function breakable(method: string, url: RegExp) {
  const state = { down: true }
  cy.intercept({ method, url }, (req) => (state.down ? req.reply({ statusCode: 400, body: { message: 'down' } }) : req.continue()))
  return state
}

describe('Calendar dialogs when a read fails', () => {
  function visitWithBono(startsAt: Date) {
    return cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Bonos' }).then((patient) =>
        cy
          .task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: startsAt.toISOString() })
          .then((visit) =>
            cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 3 }).then((bono) => {
              cy.task('db:usePackageSession', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: bono.id, appointmentId: visit.id, amountCents: 2450 })
              return cy.wrap({ account, patient, visit, bono })
            }),
          ),
      ),
    )
  }
  function openAbsence() {
    cy.get('[data-cy=calendar-more]', { timeout: 20000 })
    chooseFromCalendarMore('absence-open', '[data-cy=absence]')
    cy.get('[data-cy=absence-who]').select('Test Owner')
    cy.get('[data-cy=absence-from]').clear().type(dateInputValue(tomorrowAt(10)))
    cy.get('[data-cy=absence-to]').clear().type(dateInputValue(tomorrowAt(10)))
    cy.get('[data-cy=absence-visit]').should('have.length', 1)
  }

  it('moves nobody to a colleague whose diary could not be read', () => {
    visitWithBono(tomorrowAt(10)).then(({ account, visit }) => {
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Practitioner', email: `cover-${Date.now()}@example.test`, password: 'valencia2026', fullName: 'Pablo Gil', isPractitioner: true }).then((cover) => {
        cy.login(account.email, account.password)
        cy.visit('/calendar')
        openAbsence()
        cy.get('[data-cy=absence-action-move]').check()
        cy.get('[data-cy=absence-substitute]').select('Pablo Gil')
        const diary = breakable('GET', new RegExp(`/rest/v1/availability_blocks.*${cover.teamMemberId}`))
        cy.get('[data-cy=absence-apply]').click()
        cy.get('[data-cy=absence-error]').should('contain', 'nothing has been moved or blocked')
        cy.task('db:appointmentById', { appointmentId: visit.id }).its('practitioner_id').should('eq', account.teamMemberId)
        cy.task('db:selectRows', { table: 'availability_blocks', columns: 'id', match: { account_id: account.accountId } })
          .should('have.length', 0)
          .then(() => {
            diary.down = false
          })
        // The same button works once the diary can be read.
        cy.get('[data-cy=absence-apply]').click()
        cy.get('[data-cy=absence-moved]').should('contain', '1 moved')
        cy.task('db:appointmentById', { appointmentId: visit.id }).its('practitioner_id').should('eq', cover.teamMemberId)
      })
    })
  })

  it('gives the bono session back when an absence cancels the visit', () => {
    visitWithBono(tomorrowAt(10)).then(({ account, patient, visit, bono }) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      openAbsence()
      cy.get('[data-cy=absence-action-cancel]').check()
      cy.get('[data-cy=absence-apply]').click()
      cy.get('[data-cy=absence-cancelled]').should('contain', '1 cancelled')
      cy.get('[data-cy=absence-bono-failed]').should('not.exist')
      cy.task('db:appointmentById', { appointmentId: visit.id }).its('status').should('eq', 'cancelled')
      cy.task<{ purchase: { sessions_used: number }; sessions: unknown[] }>('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: bono.id }).then((after) => {
        expect(after.sessions).to.have.length(0)
        expect(after.purchase.sessions_used).to.eq(3)
      })
    })
  })

  it('says a class could not be read, then gives back the session of whoever had a place', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }[]>('db:insertRows', { table: 'appointment_types', rows: [{ account_id: account.accountId, name: 'Escuela de espalda', duration_minutes: 60, class_capacity: 4 }] }).then(([type]) => {
        const startsAt = tomorrowAt(10)
        cy.task<{ id: string }[]>('db:insertRows', {
          table: 'class_sessions',
          rows: [{ account_id: account.accountId, clinic_id: account.clinicId, appointment_type_id: type!.id, practitioner_id: account.teamMemberId, starts_at: startsAt.toISOString(), ends_at: new Date(startsAt.getTime() + 3600_000).toISOString(), capacity: 4 }],
        }).then(([session]) => {
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Clase' }).then((patient) => {
            cy.task<{ id: string }[]>('db:insertRows', {
              table: 'appointments',
              rows: [{ account_id: account.accountId, clinic_id: account.clinicId, patient_id: patient.id, appointment_type_id: type!.id, practitioner_id: account.teamMemberId, starts_at: startsAt.toISOString(), ends_at: startsAt.toISOString(), class_session_id: session!.id }],
            }).then(([place]) => {
              cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 3 }).then((bono) => {
                cy.task('db:usePackageSession', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: bono.id, appointmentId: place!.id, amountCents: 2450 })
                cy.login(account.email, account.password)
                cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'day') })
                cy.get('[data-cy=calendar-next]', { timeout: 20000 }).click()
                cy.get(`[data-cy=class-block][data-session-id=${session!.id}]`, { timeout: 20000 })
                  .should('contain', '1/4')
                  .then(() => {
                    // The panel's own read of this one session, not the grid's.
                    const read = breakable('GET', new RegExp(`/rest/v1/class_sessions.*[?&]id=eq\\.${session!.id}`))
                    cy.get(`[data-cy=class-block][data-session-id=${session!.id}]`).scrollIntoView().click({ force: true })
                    cy.get('[data-cy=class-load-failed]')
                      .should('be.visible')
                      .then(() => {
                        read.down = false
                      })
                  })
                cy.get('[data-cy=class-load-failed]').contains('button', 'Try again').click()
                cy.get('[data-cy=class-places]').should('contain', '1 of 4')
                cy.get('[data-cy=class-cancel]').click()
                cy.get('[data-cy=class-cancel-confirm]').click()
                cy.get('[data-cy=class-panel]').should('not.exist')
                cy.task('db:appointmentById', { appointmentId: place!.id }).its('status').should('eq', 'cancelled')
                cy.task<{ purchase: { sessions_used: number }; sessions: unknown[] }>('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: bono.id }).then((after) => {
                  expect(after.sessions).to.have.length(0)
                  expect(after.purchase.sessions_used).to.eq(3)
                })
              })
            })
          })
        })
      })
    })
  })
})
