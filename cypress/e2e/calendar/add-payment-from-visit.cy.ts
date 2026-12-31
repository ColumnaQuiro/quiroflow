// «Añadir un pago» from a visit that is already done (composables/useAddPayment).
// A clinic took a plan's instalment, forgot to write it down, and looked for it
// on the visit it was paid at -- where nothing could be added. Now it can, on
// the day of the visit, for the bono or as credit.
import { assertDayGridShows, yesterday } from '../../support/calendar'

const visitDay = yesterday()
const localDay = (iso: string | Date) => new Date(iso).toDateString()
// Money is written with a no-break space before the €.
const text = ($el: JQuery<HTMLElement>) => $el.text().replace(/\s/g, ' ')

function seedDoneVisit(first: string, last: string) {
  const startsAt = new Date(visitDay)
  startsAt.setHours(10, 0, 0, 0)
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: last }).then((patient) =>
      cy
        .task('db:createAppointment', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          patientId: patient.id,
          practitionerId: account.teamMemberId,
          startsAt: startsAt.toISOString(),
          status: 'completed',
          completedAt: startsAt.toISOString(),
        })
        .then(() => ({ account, patientId: patient.id })),
    ),
  )
}

function openYesterdays(name: string) {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
    },
  })
  cy.get('[data-cy=grid-scroller][data-view=day]', { timeout: 20000 }).should('exist')
  cy.get('[aria-label="Previous"]').click()
  assertDayGridShows(visitDay)
  cy.contains('[data-cy=appt-block]', name, { timeout: 20000 }).click()
}

describe('Adding a payment from a visit already done', () => {
  it('pays what a bono still owes, on the day of the visit', () => {
    seedDoneVisit('Plazo', 'Olvidado').then(({ account, patientId }) => {
      cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Plan 24', sessionsTotal: 24, sessionsUsed: 2, priceCents: 96000, owedCents: 48000 })
      cy.login(account.email, account.password)
      openYesterdays('Plazo Olvidado')

      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=add-payment-open]', { timeout: 15000 }).should('contain', 'Add a payment').click()
        // The bono is what it opens on, with what it owes and the visit's day.
        cy.contains('[data-cy=add-payment-target]', 'Plan 24', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=add-payment-amount]').should('have.value', '480,00')
        cy.get('[data-cy=add-payment-date]').then(($date) => {
          expect(localDay(`${$date.attr('data-value')}T12:00:00`)).to.equal(localDay(visitDay))
        })
        cy.get('[data-cy=add-payment-outcome]').should('contain', 'It is paid off.')
        cy.get('[data-cy=add-payment-method]').select('cash')
        // One button in the window, and it says what it saves.
        cy.get('[data-cy=checkout-dialog-primary]').should('not.exist')
        cy.get('[data-cy=add-payment-save]').should(($b) => expect(text($b)).to.contain('Save payment · 480,00 €')).click()

        cy.get('[data-cy=add-payment-form]', { timeout: 15000 }).should('not.exist')
        cy.get('[data-cy=visit-paid-lines]').should(($l) => expect(text($l)).to.contain('Payment of Plan 24').and.contain('480,00 €'))
        cy.get('[data-cy=add-payment-open]').should('contain', 'Add another payment')
      })

      cy.task<any[]>('db:paymentsFor', { patientId }).then((payments) => {
        expect(payments).to.have.length(1)
        expect(payments[0]).to.include({ amount_cents: 48000, method: 'cash', purpose: 'bono' })
        expect(payments[0].package_purchase_id, 'on the bono').to.be.a('string')
        expect(localDay(payments[0].paid_at)).to.equal(localDay(visitDay))
      })
      cy.task<any[]>('db:facturasFor', { patientId }).should('have.length', 1)
    })
  })

  it('puts what is over the bono on credit, and Back writes nothing', () => {
    seedDoneVisit('Pago', 'Demas').then(({ account, patientId }) => {
      cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Plan 24', sessionsTotal: 24, sessionsUsed: 2, priceCents: 96000, owedCents: 10000 })
      cy.login(account.email, account.password)
      openYesterdays('Pago Demas')

      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=add-payment-open]', { timeout: 15000 }).click()
        cy.get('[data-cy=add-payment-amount]').should('have.value', '100,00')
        cy.get('[data-cy=add-payment-back]').click()
        cy.get('[data-cy=add-payment-form]').should('not.exist')
        cy.get('[data-cy=add-payment-open]').click()
        cy.contains('[data-cy=add-payment-target]', 'Plan 24').should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=add-payment-amount]').should('have.value', '100,00').clear().type('130')
        cy.get('[data-cy=add-payment-outcome]').should(($p) => expect(text($p)).to.contain('30,00 € goes to their credit'))
        cy.get('[data-cy=add-payment-save]').click()
        cy.get('[data-cy=add-payment-form]', { timeout: 15000 }).should('not.exist')
      })

      cy.task<any[]>('db:paymentsFor', { patientId }).then((payments) => {
        expect(payments.map((p) => [p.purpose, p.amount_cents]).sort()).to.deep.equal([['bono', 10000], ['on_account', 3000]])
      })
      cy.task<any[]>('db:creditsFor', { patientId }).then((credits) => {
        expect(credits.map((c) => c.amount_cents)).to.deep.equal([3000])
        expect(credits[0].payment_id, 'restates its payment').to.be.a('string')
      })
    })
  })
})
