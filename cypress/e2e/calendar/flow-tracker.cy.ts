import type { StaffAccount } from '../../support/commands'

// "Today in the clinic", under the months at the calendar's left: who is in
// the building, one row each with how long they have waited or been in
// session, and the one step each needs next; and the day in one bar, with its
// figures under it. Below 1280px, or with the months hidden, the same block is
// in the toolbar's "Today" drawer (the last two tests).
// Both describe the real calendar day whatever the grid is navigated to.

/** Today at hh:mm, local -- the calendar's day starts at local midnight. */
function today(h: number, m = 0) {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}
function tomorrow(h: number) {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}

const EVERY_DAY_9_TO_7 = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [['09:00', '19:00']]]))

function seedDay(): Cypress.Chainable<StaffAccount> {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      const visit = (first: string, last: string, startsAt: string, extra: Record<string, unknown> = {}) =>
        cy
          .task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: last })
          .then((patient) =>
            cy
              .task<{ id: string }>('db:createAppointment', {
                accountId: account.accountId,
                clinicId: account.clinicId,
                patientId: patient.id,
                practitionerId: account.teamMemberId,
                roomId: room.id,
                startsAt,
                ...extra,
              })
              .then((appt) => ({ patientId: patient.id, appointmentId: appt.id })),
          )

      visit('Laura', 'Gómez', today(10, 30), { checkedInAt: today(10, 16), confirmationStatus: 'confirmed' })
      visit('Jordi', 'Mas', today(10), { checkedInAt: today(9, 55), flowWithPractitionerAt: today(10, 2) })
      visit('Íñigo', 'Romero', today(11), { checkedInAt: today(10, 55), flowWithPractitionerAt: today(11), flowCheckoutAt: today(11, 25) }).then(({ patientId }) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId, totalCents: 4000, status: 'unpaid' })
      })
      visit('Sergio', 'Navarro', today(12), { confirmationStatus: 'pending' })
      visit('Pablo', 'Ferrer', today(12, 30), { status: 'completed' })
      visit('Nuria', 'Sala', today(13), { status: 'no_show' })
      visit('Carla', 'Cancel', today(13, 30), { status: 'cancelled' })
      // Deleted: never happened, so neither booked nor in the building.
      visit('Borja', 'Borrado', today(14), { checkedInAt: today(13, 50), deletedAt: today(9) })
      // Booked for today, then moved to tomorrow: counts as today's, as rescheduled.
      visit('Marta', 'Movida', tomorrow(16)).then(({ appointmentId }) => {
        cy.task('db:createReschedule', { accountId: account.accountId, appointmentId, fromStartsAt: today(16), toStartsAt: tomorrow(16) })
      })
      return cy.wrap(account)
    }),
  )
}

function rowIn(stage: 'arrived' | 'withp', name: string) {
  return cy.contains(`[data-cy=flow-row][data-stage=${stage}]`, name)
}
/** The months hidden: the row of days over the grid, and today in its drawer. */
const withoutMonths = (win: Cypress.AUTWindow) => win.localStorage.setItem('quiroflow-calendar-months', '0')

describe('Calendar: today at a glance and the flow tracker', () => {
  it("counts today's visits, whatever day the grid shows", () => {
    seedDay().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      // 8 = seven live visits today + the one moved away; Borja's deletion is not counted.
      cy.get('[data-cy=glance-seen]').should('contain.text', '1 of 8 seen')
      cy.get('[data-cy=glance-pct]').should('contain.text', '13')
      cy.get('[data-cy=glance-rescheduled]').should('contain.text', '1')
      cy.get('[data-cy=glance-cancelled]').should('contain.text', '1')
      cy.get('[data-cy=glance-missed]').should('contain.text', '1')

      // Stepping the grid to tomorrow leaves today's numbers alone.
      cy.get('button[aria-label="Next"]').first().click()
      cy.get('[data-cy=glance-seen]').should('contain.text', '1 of 8 seen')
      rowIn('arrived', 'Laura Gómez').should('exist')
    })
  })

  it('shows who is in the building and takes each one to the charge', () => {
    seedDay().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      cy.get('[data-cy=calendar-month-column] [data-cy=flow-tracker]').should('be.visible')
      // The row says how long; when they came and what they owe is its tooltip.
      rowIn('arrived', 'Laura Gómez').should('contain.text', 'Waiting').find('[data-cy=flow-open]').should('have.attr', 'title').and('contain', 'arrived 10:16 · booked 10:30')
      // Marked «En consulta» and not out of the room: in session, since then
      // -- even at a clinic that has the step switched off.
      rowIn('withp', 'Jordi Mas').should('contain.text', 'In session').find('[data-cy=flow-open]').should('have.attr', 'title').and('contain', 'since 10:02 · booked 10:00')
      rowIn('arrived', 'Íñigo Romero').find('[data-cy=flow-open]').should('have.attr', 'title').and('contain', 'owes 40,00')
      cy.get('[data-cy=flow-count]').should('contain.text', '3')
      cy.get('[data-cy=flow-row]').should('have.length', 3)
      // Not in the building: waiting to come, done, gone, or deleted.
      cy.get('[data-cy=flow-tracker]').should('not.contain.text', 'Sergio Navarro').and('not.contain.text', 'Pablo Ferrer').and('not.contain.text', 'Borja Borrado')

      // The name opens the visit on its summary.
      rowIn('withp', 'Jordi Mas').find('[data-cy=flow-open]').click()
      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.contains('Jordi Mas').should('exist')
        cy.get('[data-cy=appt-tab-summary]').should('have.attr', 'aria-selected', 'true')
      })
      cy.get('body').type('{esc}')
      cy.get('[data-cy=appt-sheet]').should('not.exist')

      // "Cobrar" writes nothing: it opens the visit's checkout, as the list's does.
      rowIn('arrived', 'Íñigo Romero').find('[data-cy=flow-advance]').should('contain.text', 'Charge').click()
      cy.get('[data-cy=checkout-dialog]').should('contain.text', 'Íñigo Romero')
      cy.contains('[data-cy=appt-block]', 'Íñigo Romero').should('have.attr', 'data-stage', 'arrived')
    })
  })

  it('opens a visit from the tracker while the grid is on another day', () => {
    seedDay().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      cy.get('button[aria-label="Next"]').first().click()
      rowIn('withp', 'Jordi Mas').find('[data-cy=flow-open]').click()
      cy.get('[data-cy=appt-sheet]').should('contain.text', 'Jordi Mas')
    })
  })

  it('without the months, opens from the toolbar, counting who is in, and stays as it was left', () => {
    seedDay().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: withoutMonths })
      cy.get('[data-cy=flow-tracker]').should('not.exist')
      // Laura, Jordi and Íñigo: three in the building.
      cy.get('[data-cy=calendar-today-toggle]').should('have.attr', 'title').and('contain', '3 in')
      cy.clickUntil('[data-cy=calendar-today-toggle]', '[data-cy=flow-tracker]')
      cy.get('[data-cy=flow-tracker]').should('be.visible')
      cy.get('[data-cy=calendar-today-toggle]').should('have.attr', 'aria-expanded', 'true')

      cy.reload()
      cy.get('[data-cy=flow-tracker]').should('be.visible')
      cy.clickUntil('[data-cy=calendar-today-close]', '[data-cy=calendar-today-toggle][aria-expanded=false]')
      cy.get('[data-cy=flow-tracker]').should('not.exist')

      cy.reload()
      cy.get('[data-cy=calendar-today-toggle]').should('have.attr', 'aria-expanded', 'false')
      cy.get('[data-cy=calendar-today-toggle]').should('have.attr', 'title').and('contain', '3 in')
      cy.get('[data-cy=flow-tracker]').should('not.exist')
    })
  })

  // A clinic that marks «En consulta» charges people as they arrive and sends
  // them back to the waiting room: charging keeps the visit open, in its
  // place, paid, and «Terminar» closes it after the session.
  it('keeps a visit charged on arrival in the queue until it is finished', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { calendar_flow_steps: ['arrived', 'withp'] }, match: { id: account.accountId } })
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, defaultPriceCents: 4500 }).then((type) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Pagó', lastName: 'Llegando' }).then((patient) => {
          cy.task<{ id: string }>('db:createAppointment', {
            accountId: account.accountId,
            clinicId: account.clinicId,
            patientId: patient.id,
            practitionerId: account.teamMemberId,
            appointmentTypeId: type.id,
            startsAt: today(10),
            checkedInAt: today(9, 55),
          }).then((appt) => {
            cy.login(account.email, account.password)
            // A click on the visit opens its checkout, not the side panel.
            cy.visit('/calendar', {
              onBeforeLoad: (win) => {
                win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
                win.localStorage.setItem('quiroflow-calendar-click-opens-panel', '0')
                withoutMonths(win)
              },
            })
            cy.contains('[data-cy=appt-block]', 'Pagó Llegando', { timeout: 20000 }).click()
            cy.get('[data-cy=checkout-dialog]', { timeout: 15000 }).within(() => {
              cy.get('[data-cy=checkout-money]', { timeout: 15000 }).should('have.attr', 'aria-checked', 'true')
              cy.get('[data-cy=checkout-dialog-primary]').should('contain', 'Process').click()
            })
            cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('not.exist')
            cy.task<{ status: string }[]>('db:selectRows', { table: 'invoices', columns: 'status', match: { appointment_id: appt.id } }).its('0.status').should('eq', 'paid')
            cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appt.id } }).its('0.status').should('eq', 'booked')

            cy.clickUntil('[data-cy=calendar-today-toggle]', '[data-cy=flow-tracker]')
            rowIn('arrived', 'Pagó Llegando').find('[data-cy=flow-open]').should('have.attr', 'title').and('contain', 'paid')
            rowIn('arrived', 'Pagó Llegando').find('[data-cy=flow-advance]').click()
            rowIn('withp', 'Pagó Llegando').find('[data-cy=flow-advance]').should('contain.text', 'Finish').click()
            cy.task<{ status: string }[]>('db:selectRows', { table: 'appointments', columns: 'status', match: { id: appt.id } }).its('0.status').should('eq', 'completed')
            cy.get('[data-cy=flow-tracker]').should('not.contain.text', 'Pagó Llegando')
          })
        })
      })
    })
  })
})
