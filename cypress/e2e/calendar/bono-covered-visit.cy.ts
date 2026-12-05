import { SEEDED_PRACTITIONER, assertDayGridShows, dateInputValue, openNewAppointmentPanel, yesterday } from '../../support/calendar'

// Books yesterday rather than the panel's default of 09:00 today --
// AppointmentBillingTab raises no invoice for a visit that hasn't happened
// yet, so a 09:00-today appointment leaves this spec with no billing UI on
// any CI run starting before 09:00 UTC. See the same note in
// appointment-booking-and-billing.cy.ts.
//
// Yesterday, not a fixed weekday -- see yesterday() for why the weekday
// makes no difference to this grid.
const bookedDay = yesterday()

describe('Taking a visit from a bono in the calendar', () => {
  it('records the session and charges the visit at the bono rate', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Bea', lastName: 'Bonocover' }).then((patient: any) => {
        // 12 sessions at €528 => €44 a visit.
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 12',
          sessionsTotal: 12,
          sessionsUsed: 0,
          priceCents: 52800,
        }).then((purchase: any) => {
          cy.login(account.email, account.password)
          cy.visit('/calendar')
          cy.contains('select', 'Work week').select('day')
          cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
          openNewAppointmentPanel()

          cy.get('[data-cy=create-sheet]').within(() => {
            cy.get('[data-cy=create-patient-search]').type('Bea')
            cy.contains('[data-cy=create-patient-result]', 'Bea Bonocover').click()
            cy.contains('[data-cy=create-type]', 'Consultation').click()
            // Named explicitly rather than left to the panel's prefill. An
            // appointment with no practitioner is filtered out of every
            // practitioner tab by loadAppointments() and so never reaches
            // the grid -- see openNewAppointmentPanel().
            cy.contains('[data-cy=create-practitioner]', SEEDED_PRACTITIONER).click()
            cy.get('input[type="date"]').clear().type(dateInputValue(bookedDay))
            cy.get('[data-cy=create-submit]').click()
          })
          cy.get('[data-cy=create-sheet]').should('not.exist')
          // Booked for yesterday, so step the calendar back a day to see
          // it -- and check the grid actually got there before reading it.
          cy.get('[aria-label="Previous"]').click()
          assertDayGridShows(bookedDay)
          cy.contains('Bea Bonocover').should('be.visible').click({ force: true })
          cy.get('[data-cy=appt-sheet]').should('be.visible')

          cy.get('[data-cy=appt-sheet]').within(() => {
            cy.get('[data-cy=appt-tab-billing]').click()
            // Opening the tab used to raise an invoice eagerly, before anyone
            // had said how the visit would be paid -- which is how bono visits
            // ended up carrying a phantom debt. Nothing is billed until a
            // person chooses, so there is no invoice to clean up here.
            cy.contains('Not charged yet').should('be.visible')
            cy.contains('INV-').should('not.exist')

            cy.contains('button', 'Bono 12').click()

            // The visit is charged at the bono rate, and the panel says which
            // bono it came off -- a EUR 44 charge with nothing explaining it
            // would read as a second bill.
            cy.contains('Covered by', { timeout: 15000 }).should('be.visible')
            cy.contains('Bono 12').should('be.visible')
            cy.contains('Total: 44,00 €').should('be.visible')
          })

          cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: purchase.id }).then((eff: any) => {
            expect(eff.purchase.sessions_used, 'one session spent').to.eq(1)

            expect(eff.sessions, 'the visit recorded on the bono').to.have.length(1)
            expect(eff.sessions[0].amount_cents, 'worth the bono rate, not the walk-in price').to.eq(4400)

            // The whole point: the bono was paid for once, at the sale. A
            // covered visit must not raise a second charge, nor spend an
            // account-credit balance standing in for the same money.
            // Charged at the bono's own rate, which is what consumes the
            // money the patient paid up front -- and nothing collected today.
            expect(eff.invoices, 'the visit is charged').to.have.length(1)
            expect(eff.invoices[0].total_cents, 'at the bono rate').to.eq(4400)
            expect(eff.payments, 'nothing collected for it').to.have.length(0)
            expect(eff.credits, 'no credit written either way').to.have.length(0)

            expect(eff.appointments, 'the appointment').to.have.length(1)
            expect(eff.appointments[0].status, 'completed by taking the session').to.eq('completed')
          })

          // Taken by mistake: undo the visit. One patient's was drawn from
          // their bono on the wrong day, and nothing short of SQL undid it.
          cy.get('[data-cy=appt-sheet]').within(() => {
            cy.get('[data-cy=appt-tab-summary]').click()
            cy.get('[data-cy=undo-visit]').click()
          })
          cy.get('[data-cy=confirm-dialog]').should('contain.text', 'The session goes back to Bono 12')
          cy.get('[data-cy=confirm-dialog-confirm]').click()
          cy.get('[data-cy=undo-visit]').should('not.exist')

          cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: purchase.id }).then((eff: any) => {
            expect(eff.purchase.sessions_used, 'the session is back on the bono').to.eq(0)
            expect(eff.sessions, 'and no longer recorded against the visit').to.have.length(0)
            expect(eff.invoices.map((i: any) => i.status), 'its charge voided, not deleted').to.deep.eq(['void'])
            expect(eff.appointments[0].status, 'the visit is open again').to.eq('booked')
          })
        })
      })
    })
  })
})
