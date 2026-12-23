import type { StaffAccount } from '../../support/commands'
import { seedVisit, todayAt } from '../../support/calendar'

// The checkout on a visit that costs nothing. A report visit is free, but at
// it the practitioner often adjusts the patient there and then -- charged as
// an adjustment, or as the first session of a bono sold on the spot. With no
// price to charge the visit had no checkout at all, so either meant leaving
// the appointment for the patient's record or the Cobro tab.

const EVERY_DAY_9_TO_7 = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [['09:00', '19:00']]]))

function seed(first: string, last: string, extra: Record<string, unknown> = {}): Cypress.Chainable<{ account: StaffAccount; patientId: string; appointmentId: string }> {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      cy.task('db:createServiceProduct', { accountId: account.accountId, name: 'Ajuste', priceCents: 8500 })
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 12', sessionCount: 12, priceCents: 52800 })
      return cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Informe', durationMinutes: 30, defaultPriceCents: 0 }).then((type) =>
        // Checked in, so it is chargeable whatever the runner's clock says.
        seedVisit(account, room.id, first, last, 10, 0, { appointmentTypeId: type.id, confirmationStatus: 'confirmed', checkedInAt: todayAt(10, 0), ...extra }).then((v) => ({ account, ...v })),
      )
    }),
  )
}

function open(account: StaffAccount, name: string) {
  cy.login(account.email, account.password)
  cy.visit('/calendar')
  cy.calendarView('day')
  cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
  cy.contains('[data-cy=appt-block]', name).click()
  cy.get('[data-cy=appt-sheet]').should('be.visible')
}

// By value: the option's label carries formatEur's non-breaking space.
function selectByText(selector: string, text: string) {
  cy.get(`${selector} option`).contains(text).then(($o) => {
    cy.get(selector).select(String($o.val()))
  })
}

describe('The checkout on a free visit', () => {
  it('charges a service added to it, on the visit’s own receipt', () => {
    seed('Irene', 'Informe').then(({ account, appointmentId }) => {
      open(account, 'Irene Informe')
      cy.get('[data-cy=visit-checkout]').within(() => {
        // Nothing to charge until something is added.
        cy.get('[data-cy=checkout-money]').should('have.attr', 'aria-checked', 'true').and('contain.text', 'Charge a service')
        cy.get('[data-cy=checkout-process]').should('be.disabled').and('contain.text', 'add a service')
        cy.get('[data-cy=checkout-sell-bono]').should('exist')

        selectByText('[data-cy=checkout-add-service]', 'Ajuste')
        cy.get('[data-cy=checkout-extras]').should('contain.text', 'Ajuste')
        cy.contains('[data-cy=checkout-money]', 'Charge 85,00 €').should('exist')
        // Taken off and put back: what is charged is what is listed.
        cy.get('[data-cy=checkout-extra-off]').click()
        cy.get('[data-cy=checkout-extras]').should('not.exist')
        cy.get('[data-cy=checkout-process]').should('be.disabled')
        selectByText('[data-cy=checkout-add-service]', 'Ajuste')
        cy.contains('[data-cy=checkout-process]', 'charge 85,00 €').should('not.be.disabled').click()
      })
      cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')

      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).then((invoices) => {
        expect(invoices, 'one receipt for the visit').to.have.length(1)
        expect(invoices[0].status).to.eq('paid')
        expect(invoices[0].total_cents).to.eq(8500)
        const charged = invoices[0].invoice_line_items.filter((l: any) => l.price_cents > 0)
        expect(charged.map((l: any) => [l.description, l.price_cents])).to.deep.equal([['Ajuste', 8500]])
        expect(invoices[0].payments.reduce((n: number, p: any) => n + p.amount_cents, 0)).to.eq(8500)
      })
      cy.task<any>('db:appointmentById', { appointmentId }).its('status').should('eq', 'completed')
    })
  })

  it('sells a bono at it, with this visit as its first session', () => {
    seed('Bruno', 'Informe').then(({ account, patientId }) => {
      open(account, 'Bruno Informe')
      cy.get('[data-cy=visit-checkout]').within(() => {
        cy.get('[data-cy=checkout-sell-bono]').click()
        selectByText('[data-cy=checkout-sell-select]', 'Bono 12')
        cy.get('[data-cy=checkout-process]').should('contain.text', 'sell Bono 12, use 1 session').click()
      })
      cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')
      cy.task<any[]>('db:packagePurchasesFor', { patientId }).then((purchases) => {
        expect(purchases).to.have.length(1)
        cy.task<any>('db:packageSessionEffects', { patientId, packagePurchaseId: purchases[0].id }).then((eff) => {
          expect(eff.purchase.sessions_used, 'this visit is its first session').to.eq(1)
        })
      })
    })
  })

  it('closes it from the one-screen checkout when nothing is sold at it', () => {
    // The button said "Listo" and only shut the window: the report stayed
    // booked, never crossed off, however many times it was pressed.
    seed('Rita', 'Informe').then(({ account, appointmentId }) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', {
        onBeforeLoad: (win) => {
          win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
          win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
        },
      })
      cy.contains('[data-cy=appt-block]', 'Rita Informe', { timeout: 20000 }).click()
      cy.get('[data-cy=checkout-dialog]').within(() => {
        cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('contain.text', 'Charge a service')
        cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Close the visit')
        cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
      })
      cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
      cy.task<any>('db:appointmentById', { appointmentId }).its('status').should('eq', 'completed')
      cy.task<any[]>('db:invoicesForAppointment', { appointmentId }).then((invoices) => {
        const paid = invoices.flatMap((i: any) => i.payments ?? []).reduce((n: number, p: any) => n + p.amount_cents, 0)
        expect(paid, 'nothing charged').to.eq(0)
      })
    })
  })

  it('closes it without spending a session of the bono they hold', () => {
    // The one bono opened selected, so closing a free review took a session.
    seed('Nora', 'Informe').then(({ account, patientId, appointmentId }) => {
      cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 0, priceCents: 40000 }).then((bono) => {
        cy.login(account.email, account.password)
        cy.visit('/calendar', {
          onBeforeLoad: (win) => {
            win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
            win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
          },
        })
        cy.contains('[data-cy=appt-block]', 'Nora Informe', { timeout: 20000 }).click()
        cy.get('[data-cy=checkout-dialog]').within(() => {
          // Still there to be picked on purpose, only not picked for them.
          cy.get('[data-cy=checkout-bono]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'false')
          cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Close the visit')
          cy.get('[data-cy=checkout-dialog-primary]').click()
        })
        cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
        cy.task<any>('db:appointmentById', { appointmentId }).its('status').should('eq', 'completed')
        cy.task<{ sessions_used: number }[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: bono.id } }).its('0.sessions_used').should('eq', 0)
      })
    })
  })

  it('offers nothing once the free visit is done', () => {
    seed('Olga', 'Informe', { flowWithPractitionerAt: todayAt(10, 5), flowCheckoutAt: todayAt(10, 30) }).then(({ account }) => {
      open(account, 'Olga Informe')
      cy.get('[data-cy=visit-checkout]').should('exist')
      cy.get('[data-cy=mark-done]').click()
      cy.contains('[data-cy=appt-block]', 'Olga Informe').should('have.attr', 'data-stage', 'completed')
      cy.get('[data-cy=visit-checkout]').should('not.exist')
    })
  })
})
