// The visit's "salida" (CalendarCheckoutDialog): with the patient in the
// clinic, a click on their visit opens one screen that charges the visit and
// books the next one, behind one button -- where the panel took five clicks
// (open, check in, process, book next, book).
//
// The suite pins clicks to the full panel (cypress/support/e2e.ts); this spec
// takes the app's own behaviour, where every click opens the salida.
import { seedVisit } from '../../support/calendar'

// Checked in ten minutes ago: in the clinic now, whatever hour the suite runs.
function tenMinutesAgo(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 10 * 60000)).toISOString()
}

// Five minutes ago, or midnight: today and not over, whatever hour the suite runs.
function justStarted(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 5 * 60000)).toISOString()
}

function openSalida(name: string) {
  cy.visit('/calendar', {
    onBeforeLoad: (win) => {
      win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
      win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
    },
  })
  cy.contains('[data-cy=appt-block]', name, { timeout: 20000 }).click()
}

describe('The one-screen checkout', () => {
  it('charges the visit and books the next one in one press', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Salida', 'Rapida', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId }) => {
          cy.login(account.email, account.password)
          cy.visit('/calendar', {
            onBeforeLoad: (win) => {
              win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
              win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
            },
          })
          cy.contains('[data-cy=appt-block]', 'Salida Rapida', { timeout: 20000 }).click()

          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
            // No visit after today: the first free time is proposed and ticked.
            cy.get('[data-cy=checkout-slot][data-state=picked]').should('have.length', 1).and('have.attr', 'aria-checked', 'true')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Charge').and('contain', 'book').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ status: string; total_cents: number }[]>('db:selectRows', { table: 'invoices', columns: 'status, total_cents', match: { patient_id: patientId } }).then((invoices) => {
            expect(invoices.map((i) => i.status)).to.deep.equal(['paid'])
            expect(invoices[0]!.total_cents).to.eq(4500)
          })
          cy.task<{ status: string; starts_at: string }[]>('db:selectRows', { table: 'appointments', columns: 'status, starts_at', match: { patient_id: patientId } }).then((visits) => {
            expect(visits).to.have.length(2)
            expect(visits.filter((v) => v.status === 'completed')).to.have.length(1)
            const next = visits.find((v) => v.status === 'booked')!
            expect(new Date(next.starts_at).getTime(), 'the next visit is ahead').to.be.greaterThan(Date.now())
          })
        })
      })
    })
  })
  // A clinic that checks patients in: a visit nobody has marked opens with
  // "Marcar llegada" as the main button, the charge beside it.
  it('leads with check-in where the clinic marks arrivals', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Llega', 'Ahora', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        openSalida('Llega Ahora')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-charge]').should('be.visible')
          cy.get('[data-cy=checkout-dialog-primary]').should('not.exist')
          cy.get('[data-cy=checkout-dialog-checkin]').should('contain', 'Mark arrived').click()
        })
        cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
        cy.task<{ checked_in_at: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'checked_in_at', match: { id: appointmentId } }).then((rows) => {
          expect(rows[0]!.checked_in_at, 'checked in').to.be.a('string')
        })
      })
    })
  })

  // One that does not: the same visit leads with the charge, and arrival is
  // not offered as a step at all.
  it('leads with the charge where the clinic does not check in', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { calendar_flow_steps: ['checkout'] }, match: { id: account.accountId } })
      seedVisit(account, null, 'Paga', 'Directo', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(() => {
        cy.login(account.email, account.password)
        openSalida('Paga Directo')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-primary]', { timeout: 15000 }).should('be.visible')
          cy.get('[data-cy=checkout-dialog-checkin]').should('not.exist')
          cy.get('[data-cy=checkout-step-arrived]').should('not.exist')
          cy.get('[data-cy=checkout-step-checkout]').should('exist')
        })
      })
    })
  })

  // Cancelling happens in the salida's own window, not the side panel:
  // back returns to the salida, confirming cancels and closes.
  it('cancels the visit inside the window', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Cancela', 'Aqui', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        openSalida('Cancela Aqui')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-cancel]', { timeout: 15000 }).click()
          cy.get('[data-cy=cancel-sheet]').should('be.visible')
          cy.get('[data-cy=cancel-back]').click()
          cy.get('[data-cy=cancel-sheet]').should('not.exist')
          cy.get('[data-cy=checkout-dialog-cancel]').click()
          cy.get('[data-cy=confirm-cancel]').should('not.be.disabled').click()
        })
        cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
        cy.get('[data-cy=appt-sheet]').should('not.exist')
        cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).then((rows) => {
          expect(rows[0]!.status).to.eq('cancelled')
        })
      })
    })
  })

  // "La cita" is what the side panel was: the visit's facts, history and the
  // no-show, inside the window -- no side panel anywhere.
  it('shows the visit in its own tab and marks a no-show from the footer', () => {
    cy.seedStaffAccount().then((account) => {
      seedVisit(account, null, 'Falta', 'Hoy', 10, 0, { startsAt: justStarted(), durationMinutes: 45 }).then(({ appointmentId }) => {
        cy.login(account.email, account.password)
        openSalida('Falta Hoy')
        cy.get('[data-cy=checkout-dialog]').within(() => {
          cy.get('[data-cy=checkout-dialog-tab-cita]', { timeout: 15000 }).click()
          cy.get('[data-cy=appt-embedded]').should('be.visible').within(() => {
            cy.get('[data-cy=appt-sheet-when]').should('be.visible')
            cy.get('[data-cy=appt-embedded-history]').should('exist')
          })
          cy.get('[data-cy=checkout-dialog-no-show]').click()
        })
        cy.get('[data-cy=appt-sheet]').should('not.exist')
        cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appointmentId } }).then((rows) => {
          expect(rows[0]!.status).to.eq('no_show')
        })
      })
    })
  })

  // "Split the payment or change a price" opens the Cobro tab of the same
  // window, and the Salida tab is still there to go back to.
  it('opens the detailed charge inside the window', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Divide', 'Pago', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(() => {
          cy.login(account.email, account.password)
          openSalida('Divide Pago')
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-details]', { timeout: 15000 }).click()
            cy.get('[data-cy=checkout-dialog-billing]').should('be.visible')
            cy.get('[data-cy=checkout-dialog-tab-cobro]').should('have.attr', 'aria-selected', 'true')
            cy.get('[data-cy=checkout-dialog-primary]').should('not.exist')
            cy.get('[data-cy=checkout-dialog-tab-salida]').click()
            cy.get('[data-cy=checkout-dialog-billing]').should('not.exist')
            cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('exist')
          })
          cy.get('[data-cy=appt-sheet]').should('not.exist')
        })
      })
    })
  })

  // The week of free times covers the quick case; "Elegir en el calendario"
  // is for the whole diary. The window closes, the time is picked on the
  // calendar itself -- no side panel -- and the window comes back with it
  // ticked, so its one button charges and books it.
  it('picks the next visit on the calendar and books it from the window', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Elige', 'Calendario', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ patientId, appointmentId }) => {
          cy.login(account.email, account.password)
          openSalida('Elige Calendario')
          cy.get('[data-cy=checkout-dialog]').find('[data-cy=checkout-book-on-calendar]', { timeout: 15000 }).should('contain.text', 'Pick on the calendar').click()

          // Picking: the window is gone and nothing opens in its place.
          cy.get('[data-cy=checkout-dialog]').should('not.exist')
          cy.get('[data-cy=create-sheet]').should('not.exist')
          cy.get('[data-cy=appt-sheet]').should('not.exist')
          cy.get('[data-cy=pick-next-banner]').should('contain', 'Elige Calendario').and('contain', 'Ajuste')

          // Cancelling the pick goes back to the window, as it was.
          cy.get('[data-cy=pick-next-cancel]').click()
          cy.get('[data-cy=pick-next-banner]').should('not.exist')
          cy.get('[data-cy=checkout-dialog]').find('[data-cy=checkout-book-on-calendar]', { timeout: 15000 }).click()
          cy.get('[data-cy=pick-next-banner]').should('be.visible')

          // Tomorrow at 09:30: the day grid is twelve hours (08:00-20:00) tall.
          const expected = new Date()
          expected.setDate(expected.getDate() + 1)
          expected.setHours(9, 30, 0, 0)
          cy.get('[aria-label="Next"]').click()
          cy.get('[data-cal-col]').first().then(($c) => {
            const px = $c[0]!.getBoundingClientRect().height / 12
            cy.wrap($c).click(30, px * 1.5 + 5)
          })
          // A day nobody works asks first, as a move there would.
          cy.get('[data-cy=checkout-dialog], [data-cy=confirm-dialog]', { timeout: 15000 }).then(($el) => {
            if ($el.is('[data-cy=confirm-dialog]')) cy.get('[data-cy=confirm-dialog-confirm]').click()
          })
          cy.get('[data-cy=pick-next-banner]').should('not.exist')

          cy.get('[data-cy=checkout-dialog]', { timeout: 15000 }).within(() => {
            cy.get('[data-cy=checkout-dialog-new]', { timeout: 15000 }).should('contain', '09:30')
            cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Charge').and('contain', 'book').and('contain', '09:30').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')

          cy.task<{ id: string; starts_at: string; status: string }[]>('db:selectRows', { table: 'appointments', columns: 'id, starts_at, status', match: { patient_id: patientId } }).then((rows) => {
            const next = rows.find((r) => r.id !== appointmentId)
            expect(next, 'the next visit').to.exist
            expect(new Date(next!.starts_at).getTime()).to.eq(expected.getTime())
            expect(next!.status).to.eq('booked')
          })
          cy.task<{ status: string }[]>('db:selectRows', { table: 'invoices', columns: 'status', match: { appointment_id: appointmentId } }).then((invoices) => {
            expect(invoices.map((i) => i.status)).to.deep.equal(['paid'])
          })
        })
      })
    })
  })

  // "Eliminar cita" from the footer's menu, with the window on its first tab:
  // the question used to open inside the hidden "La cita" tab, so nothing
  // showed, nothing was deleted, and it took a second try from that tab.
  it('deletes the visit from the footer on the first try, whatever tab is open', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        const startsAt = tenMinutesAgo()
        seedVisit(account, null, 'Borra', 'Primera', 10, 0, { appointmentTypeId: type.id, startsAt, checkedIn: true, checkedInAt: startsAt }).then(({ appointmentId }) => {
          cy.login(account.email, account.password)
          openSalida('Borra Primera')
          cy.get('[data-cy=checkout-dialog]').within(() => {
            cy.get('[data-cy=checkout-dialog-tab-salida]').should('have.attr', 'aria-selected', 'true')
            cy.get('[data-cy=checkout-dialog-more]', { timeout: 15000 }).click()
            cy.get('[data-cy=checkout-dialog-delete]').click()
            cy.get('[data-cy=confirm-dialog]').should('be.visible').and('contain', 'Delete this appointment?')
            cy.get('[data-cy=confirm-dialog-confirm]').click()
          })
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
          cy.task<{ deleted_at: string | null }[]>('db:selectRows', { table: 'appointments', columns: 'deleted_at', match: { id: appointmentId } }).its('0.deleted_at').should('not.eq', null)
          cy.contains('[data-cy=appt-block]', 'Borra Primera').should('not.exist')
        })
      })
    })
  })
})
