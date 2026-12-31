import { SEEDED_PRACTITIONER, assertDayGridShows, dateInputValue, openNewAppointmentPanel, yesterday } from '../../support/calendar'

// The visit's own payment form, given more than the visit costs: the receipt
// takes its part and the rest goes on the bono they owe with one click. The
// Billing tab's form is patients/overpaid-receipt-leaves-credit.cy.ts.
//
// Yesterday, for the reason split-payment.cy.ts gives: no billing UI for a
// visit that has not happened yet.
const bookedDay = yesterday()

describe('Paying more than a visit costs', () => {
  it('leaves the rest as credit and puts it on the bono with one click', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30 })
      cy.task<{ id: string }>('db:createServiceProduct', { accountId: account.accountId, name: 'Adjustment', priceCents: 5000 }).as('service')
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Sobrante' }).then((patient) => {
        // Every session used and part of it unpaid: owed, but not offered for the visit.
        cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 6', sessionsTotal: 6, sessionsUsed: 6, priceCents: 24000, owedCents: 10000 })

        cy.login(account.email, account.password)
        cy.visit('/calendar')
        cy.calendarView('day')
        cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
        openNewAppointmentPanel()

        cy.get('[data-cy=create-sheet]').within(() => {
          cy.get('[data-cy=create-patient-search]').type('Nora')
          cy.contains('[data-cy=create-patient-result]', 'Nora Sobrante').click()
          cy.contains('[data-cy=create-type]', 'Consultation').click()
          cy.contains('[data-cy=create-practitioner]', SEEDED_PRACTITIONER).click()
          cy.get('input[data-date-field]').clear().type(dateInputValue(bookedDay))
          cy.get('[data-cy=create-submit]').click()
        })
        cy.get('[data-cy=create-sheet]').should('not.exist')
        cy.get('[aria-label="Previous"]').click()
        assertDayGridShows(bookedDay)
        cy.contains('Nora Sobrante').click({ force: true })
        cy.get('[data-cy=appt-sheet]').should('be.visible')

        cy.get('[data-cy=appt-sheet]').within(() => {
          cy.get('[data-cy=appt-tab-billing]').click()
          cy.contains('button', 'Charge this visit').click()
          cy.get<{ id: string }>('@service').then((service) => {
            cy.get(`select option[value="${service.id}"]`).should('exist').parent().select(service.id)
          })
          cy.contains('Balance due: 50,00 €').should('be.visible')

          cy.contains('button', 'Process').parents('form').as('paymentForm')
          cy.get('@paymentForm').find('input[type="number"]').eq(0).clear().type('200')
          cy.get('@paymentForm').contains('button', 'Process').click()
          cy.contains('Balance due: 0,00 €').should('be.visible')
          cy.get('[data-cy=excess-credit]').should('contain', '150,00 €')
          // Only what the bono owes: the other 50 stay as credit.
          cy.get('[data-cy=excess-use-on-bono]').should('contain', '100,00 €').click()
          cy.get('[data-cy=excess-credit]').should('not.exist')
        })

        cy.task<{ amount_cents: number; is_spend: boolean }[]>('db:creditsFor', { patientId: patient.id }).should((credits) => {
          expect(credits.map((c) => [c.amount_cents, c.is_spend])).to.deep.equal([
            [15000, false],
            [-10000, true],
          ])
        })
        // One document per payment taken, for the money that came in and no more.
        cy.task<unknown[]>('db:facturasFor', { patientId: patient.id }).should('have.length', 2)
      })
    })
  })
})
