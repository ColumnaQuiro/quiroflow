// Bonos before the visit happens: a session of a bono the patient holds drawn
// on tomorrow's visit, or a bono sold there and then with it as its first
// session -- the same checkout as on the day. It used to be money only: a bono
// could be neither sold nor applied ahead.
//
// Neither may count twice. The visit stays booked until they come; closing it
// then draws nothing more, and cancelling it gives the session back with its
// charge voided, so the bono is whole and nothing is left owed.
//
// The suite pins clicks to the full panel (cypress/support/e2e.ts); these
// take the app's own behaviour, where every click opens the salida.
import { seedVisit } from '../../support/calendar'

function tomorrowAt(h: number): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}

// An hour ago, or midnight: today and already over (a one-minute visit),
// whatever hour the suite runs.
function anHourAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 60 * 60000)).toISOString()
}

function openCalendar() {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
    },
  })
}

// Nothing is ticked for the next visit until the desk picks a time, so the
// button only charges and these specs book nothing beside it.
function untickNextVisit() {
  cy.get('[data-cy=checkout-slot]', { timeout: 15000 }).should('have.length.greaterThan', 0)
  cy.get('[data-cy=checkout-slot][data-state=picked]').should('not.exist')
}

type Row = Record<string, any>

describe('Bonos before the visit', () => {
  it('draws a session of a bono they hold on tomorrow’s visit, and gives it back when the visit is cancelled', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        seedVisit(account, null, 'Bono', 'Antes', 10, 0, { appointmentTypeId: type.id, startsAt: tomorrowAt(10) }).then(({ patientId, appointmentId }) => {
          cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 0, priceCents: 40000 }).then((bono) => {
            cy.login(account.email, account.password)
            openCalendar()
            cy.get('[aria-label="Next"]').click()
            cy.contains('[data-cy=appt-block]', 'Bono Antes', { timeout: 20000 }).click()

            cy.get('[data-cy=checkout-dialog]').within(() => {
              // The bono is offered as on the day, but not ticked: opening a
              // future visit must not be one press from spending a session.
              cy.contains('[data-cy=checkout-bono]', 'Bono 10', { timeout: 15000 }).should('have.attr', 'aria-checked', 'false')
              untickNextVisit()
              cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('not.contain', 'Charge')
              cy.get('[data-cy=checkout-bono]').click().should('have.attr', 'aria-checked', 'true')
              cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Charge with the bono')
              cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
            })
            cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

            cy.task<{ sessions_used: number }[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: bono.id } }).its('0.sessions_used').should('eq', 1)
            cy.task<Row[]>('db:selectRows', { table: 'package_sessions', columns: 'appointment_id', match: { patient_id: patientId } }).then((sessions) => {
              expect(sessions.map((s) => s.appointment_id)).to.deep.equal([appointmentId])
            })
            // Drawn, and still to come: not completed, nobody has arrived.
            cy.task<Row[]>('db:selectRows', { table: 'appointments', columns: 'status, checked_in_at', match: { id: appointmentId } }).then(([visit]) => {
              expect(visit!.status).to.eq('booked')
              expect(visit!.checked_in_at).to.eq(null)
            })

            cy.contains('[data-cy=appt-block]', 'Bono Antes').click()
            cy.get('[data-cy=checkout-dialog]').within(() => {
              cy.get('[data-cy=visit-checkout-paid-ahead]', { timeout: 15000 }).should('contain', 'Covered by Bono 10')
              cy.get('[data-cy=checkout-bono]').should('not.exist')
              cy.get('[data-cy=checkout-dialog-cancel]').click()
            })
            cy.get('[data-cy=cancel-bono-session]', { timeout: 15000 }).should('contain', 'Bono 10')
            cy.get('[data-cy=cancel-summary]').should('contain', 'the session goes back to Bono 10')
            cy.get('[data-cy=confirm-cancel]').click()
            cy.get('[data-cy=cancel-sheet]', { timeout: 20000 }).should('not.exist')

            cy.task<Row[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).its('0.status').should('eq', 'cancelled')
            // The bono whole again, and nothing left standing against them.
            cy.task<{ sessions_used: number }[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: bono.id } }).its('0.sessions_used').should('eq', 0)
            cy.task<Row[]>('db:selectRows', { table: 'package_sessions', columns: 'id', match: { patient_id: patientId } }).should('have.length', 0)
            cy.task<Row[]>('db:selectRows', { table: 'invoices', columns: 'status', match: { appointment_id: appointmentId } }).then((invoices) => {
              expect(invoices.every((i) => i.status === 'void'), 'the session’s charge is voided').to.eq(true)
            })
          })
        })
      })
    })
  })

  it('gives a session drawn ahead back when the visit is deleted instead', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        seedVisit(account, null, 'Borra', 'Bono', 10, 0, { appointmentTypeId: type.id, startsAt: tomorrowAt(10) }).then(({ patientId, appointmentId }) => {
          cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 0, priceCents: 40000 }).then((bono) => {
            cy.task('db:usePackageSession', { accountId: account.accountId, patientId, packagePurchaseId: bono.id, appointmentId, amountCents: 4000 })
            cy.login(account.email, account.password)
            openCalendar()
            cy.get('[aria-label="Next"]').click()
            cy.contains('[data-cy=appt-block]', 'Borra Bono', { timeout: 20000 }).click()
            cy.get('[data-cy=checkout-dialog]').within(() => {
              cy.get('[data-cy=visit-checkout-paid-ahead]', { timeout: 15000 }).should('contain', 'Covered by Bono 10')
              cy.get('[data-cy=checkout-dialog-delete]').click()
              cy.get('[data-cy=confirm-dialog-confirm]').click()
            })
            cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
            cy.task<Row[]>('db:selectRows', { table: 'appointments', columns: 'deleted_at', match: { id: appointmentId } }).its('0.deleted_at').should('not.eq', null)
            cy.task<{ sessions_used: number }[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: bono.id } }).its('0.sessions_used').should('eq', 0)
            cy.task<Row[]>('db:selectRows', { table: 'package_sessions', columns: 'id', match: { patient_id: patientId } }).should('have.length', 0)
          })
        })
      })
    })
  })

  it('sells a bono on tomorrow’s visit with it as the first session, and leaves the visit booked', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Consulta', durationMinutes: 30, defaultPriceCents: 5500 }).then((type) => {
        cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 12', sessionCount: 12, priceCents: 52800 })
        seedVisit(account, null, 'Compra', 'Antes', 10, 0, { appointmentTypeId: type.id, startsAt: tomorrowAt(10) }).then(({ patientId, appointmentId }) => {
          cy.login(account.email, account.password)
          openCalendar()
          cy.get('[aria-label="Next"]').click()
          cy.contains('[data-cy=appt-block]', 'Compra Antes', { timeout: 20000 }).click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-sell-bono]', { timeout: 15000 }).should('contain', 'Sell a bono').click()
            // By value: the option's label carries formatEur's non-breaking space.
            cy.get('[data-cy=checkout-sell-select] option').contains('Bono 12').then(($o) => {
              cy.get('[data-cy=checkout-sell-select]').select(String($o.val()))
            })
            untickNextVisit()
            cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'selling Bono 12')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<Row[]>('db:packagePurchasesFor', { patientId }).then((purchases) => {
            expect(purchases, 'one bono sold').to.have.length(1)
            cy.task<Row>('db:packageSessionEffects', { patientId, packagePurchaseId: purchases[0]!.id }).then((eff) => {
              expect(eff.purchase.sessions_used, 'this visit is its first session').to.eq(1)
              expect(eff.sessions.map((s: Row) => s.appointment_id)).to.deep.equal([appointmentId])
              // The session's charge, settled by the money just paid for the bono.
              expect(eff.invoices.map((i: Row) => [i.status, i.total_cents])).to.deep.equal([['paid', 4400]])
            })
          })
          cy.task<Row[]>('db:paymentsFor', { patientId }).then((payments) => {
            expect(payments.map((p) => [p.amount_cents, p.purpose])).to.deep.equal([[52800, 'bono']])
          })
          cy.task<Row[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).its('0.status').should('eq', 'booked')
        })
      })
    })
  })

  it('closes a visit whose bono session was drawn ahead without drawing or charging it again', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        seedVisit(account, null, 'Ya', 'Cubierta', 10, 0, { appointmentTypeId: type.id, startsAt: anHourAgo(), durationMinutes: 1 }).then(({ patientId, appointmentId }) => {
          cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 0, priceCents: 40000 }).then((bono) => {
            // Drawn ahead, yesterday: the session is on the visit, which is still booked.
            cy.task('db:usePackageSession', { accountId: account.accountId, patientId, packagePurchaseId: bono.id, appointmentId, amountCents: 4000 })
            cy.login(account.email, account.password)
            openCalendar()
            cy.contains('[data-cy=appt-block]', 'Ya Cubierta', { timeout: 20000 }).click()

            cy.get('[data-cy=checkout-dialog]').within(() => {
              cy.get('[data-cy=visit-checkout-finish]', { timeout: 15000 }).should('contain', 'Covered by Bono 10')
              cy.get('[data-cy=checkout-bono]').should('not.exist')
              cy.get('[data-cy=checkout-money]').should('not.exist')
              untickNextVisit()
              cy.get('[data-cy=checkout-dialog-primary]').should('have.attr', 'title').and('contain', 'Close the visit').and('not.contain', 'Charge')
              cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
            })
            cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

            cy.task<Row[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).its('0.status').should('eq', 'completed')
            cy.task<Row>('db:packageSessionEffects', { patientId, packagePurchaseId: bono.id }).then((eff) => {
              expect(eff.purchase.sessions_used, 'one session, not two').to.eq(1)
              expect(eff.sessions).to.have.length(1)
              expect(eff.invoices, 'no new charge at arrival').to.have.length(0)
              expect(eff.payments).to.have.length(0)
            })
          })
        })
      })
    })
  })
})
