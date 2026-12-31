import type { StaffAccount } from '../../support/commands'

// The calendar grid as the front desk reads it: every visit drawn in its
// stage, the day counted in the toolbar's filter, each count a filter, the hours
// nobody works hatched, and a slot freed for the waitlist marked as taken.
// Every state here is asserted through data-cy / data-stage hooks, never by
// hovering, so none of it depends on pointer timing.

/** Today at hh:mm, local -- the grid ranges from local midnight. */
function today(h: number, m = 0) {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

const EVERY_DAY_9_TO_7 = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [['09:00', '19:00']]]))

interface Seeded {
  account: StaffAccount
  roomId: string
}

function seedDay(): Cypress.Chainable<Seeded> {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      const visit = (first: string, last: string, h: number, m: number, extra: Record<string, unknown> = {}) =>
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
                startsAt: today(h, m),
                ...extra,
              })
              .then((appt) => ({ patientId: patient.id, appointmentId: appt.id })),
          )

      visit('Jordi', 'Mas', 10, 0, { checkedInAt: today(9, 55), flowWithPractitionerAt: today(10, 2) })
      visit('Laura', 'Gómez', 10, 30, { checkedInAt: today(10, 16), confirmationStatus: 'confirmed' }).then(({ patientId }) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId, totalCents: 4500, status: 'unpaid' })
        cy.task('db:setStickyNote', { patientId, note: 'Hernia discal L5.' })
      })
      visit('Sergio', 'Navarro', 11, 0, { confirmationStatus: 'pending' }).then(({ appointmentId }) => {
        cy.task('db:createReschedule', { accountId: account.accountId, appointmentId, fromStartsAt: today(17), toStartsAt: today(11) })
        cy.task('db:createReschedule', { accountId: account.accountId, appointmentId, fromStartsAt: today(16), toStartsAt: today(17) })
      })
      visit('Elena', 'Castro', 11, 30, { source: 'online', confirmationStatus: 'pending' })
      visit('David', 'Ramos', 12, 0, { confirmationStatus: 'reschedule_requested' })
      visit('Raúl', 'Iglesias', 12, 30, { confirmationStatus: 'confirmed' })
      visit('Íñigo', 'Romero', 13, 0, { checkedInAt: today(12, 55), flowWithPractitionerAt: today(13, 0), flowCheckoutAt: today(13, 25) })
      visit('Nuria', 'Sala', 13, 30, { status: 'no_show' })
      visit('Pablo', 'Ferrer', 14, 0, { status: 'completed' })
      visit('Carla', 'Cancel', 14, 30, { status: 'cancelled' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Teresa', lastName: 'Llorens' }).then((teresa) => {
        const tomorrow = new Date()
        tomorrow.setDate(tomorrow.getDate() + 1)
        cy.task('db:createWaitlistEntry', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          patientId: teresa.id,
          status: 'offered',
          offered: { startsAt: today(15), endsAt: today(15, 30), roomId: room.id, practitionerId: account.teamMemberId, expiresAt: tomorrow.toISOString() },
        })
      })
      return cy.wrap({ account, roomId: room.id })
    }),
  )
}

function block(name: string) {
  return cy.contains('[data-cy=appt-block]', name)
}

describe('Calendar: the day at a glance', () => {
  it('draws each visit in its stage, with what it owes and what to watch for', () => {
    seedDay().then(({ account }) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')

      block('Sergio Navarro').should('have.attr', 'data-stage', 'pending')
      block('Elena Castro').should('have.attr', 'data-stage', 'online')
      block('David Ramos').should('have.attr', 'data-stage', 'resched')
      block('Raúl Iglesias').should('have.attr', 'data-stage', 'confirmed')
      block('Laura Gómez').should('have.attr', 'data-stage', 'arrived')
      // Marked "En consulta" / "Pasa a cobro" before those steps were
      // retired: in the building, so arrived.
      block('Jordi Mas').should('have.attr', 'data-stage', 'withp')
      block('Íñigo Romero').should('have.attr', 'data-stage', 'arrived')
      block('Nuria Sala').should('have.attr', 'data-stage', 'noshow')
      block('Pablo Ferrer').should('have.attr', 'data-stage', 'completed')

      // Where the patient is in the visit is no longer a pill on the block (the
      // hover card says it); the block's label still carries it, with the time.
      block('Laura Gómez').find('[data-cy=appt-block-stage]').should('not.exist')
      block('Laura Gómez').find('[data-size]').should('have.attr', 'aria-label').and('contain', 'Arrived 10:16')
      // A no-show keeps its warning sign.
      block('Nuria Sala').find('[data-cy=appt-block-stage]').should('have.attr', 'title', 'No-show')
      // Money: a euro icon on the block, the amount in its label.
      block('Laura Gómez').find('[data-cy=appt-block-owes]').should('have.attr', 'data-flag', 'owes')
      block('Laura Gómez').find('[data-cy=appt-block-owes]').should('have.attr', 'aria-label').and('contain', 'Owes').and('contain', '45,00')
      // The patient's note marks the block too, as the hover card shows it (10 Dec 2026: a desk wrote one and saw no icon).
      block('Laura Gómez').find('[data-cy=appt-block-note]').should('have.attr', 'aria-label', 'Patient note')
      // How many times a visit was moved is the history's, not a mark on the block.
      block('Sergio Navarro').find('[data-cy=appt-block-moved]').should('not.exist')
      // In the building with nothing booked after: the moment to book the next one.
      block('Jordi Mas').find('[data-cy=appt-block-no-next]').should('have.attr', 'title', 'No next visit booked')
      // ...and not on a visit still to come.
      block('Raúl Iglesias').find('[data-cy=appt-block-no-next]').should('not.exist')

      // Cancelled visits leave the grid until asked for.
      cy.contains('[data-cy=appt-block]', 'Carla Cancel').should('not.exist')
      // The switch is in Ajustes del calendario › Qué citas se ven.
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-show-cancelled]').should('have.attr', 'aria-checked', 'false').click().should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=calendar-settings-done]').click()
      block('Carla Cancel').should('have.attr', 'data-stage', 'cancelled')
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-show-cancelled]').click().should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy=calendar-settings-done]').click()
      cy.get('[data-cy=calendar-display-panel]').should('not.exist')
      cy.contains('[data-cy=appt-block]', 'Carla Cancel').should('not.exist')

      // Hours nobody works are hatched (08:00-09:00 here).
      cy.get('[data-cy=closed-hours]').should('exist')

      // The slot freed for the waitlist is marked, not offered as free.
      cy.get('[data-cy=freed-slot]').should('contain.text', 'Slot offered to Teresa Llorens').and('contain.text', 'replies by')
    })
  })

  it('counts the day, and each count dims everything it does not match', () => {
    seedDay().then(({ account }) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')

      // The counts are the rows of the toolbar's filter: the label, then how many.
      const countRow = (key: string, label: string, n: number) =>
        cy.get(`[data-cy=day-filter-popover] [data-cy=day-filter-${key}]`).should('contain.text', label).children().last().should('have.text', String(n))
      cy.get('[data-cy=day-filter-menu]').click()
      cy.get('[data-cy=day-filter-all]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=day-counts-total]').should('have.text', '9')
      countRow('pending', 'Unconfirmed', 2)
      countRow('resched', 'Want to move', 1)
      // Everyone in the building, whichever step they were marked at.
      countRow('arrived', 'Arrived', 3)
      cy.get('[data-cy=day-filter-withp]').should('not.exist')
      cy.get('[data-cy=day-filter-checkout]').should('not.exist')
      countRow('owes', 'Owe', 1)
      cy.get('[data-cy=day-filter-owes]').should('contain.text', '45,00')

      // Picking one closes the menu, and the funnel becomes a pill naming it.
      cy.get('[data-cy=day-filter-owes]').click()
      cy.get('[data-cy=day-filter-popover]').should('not.exist')
      cy.get('[data-cy=day-filter-active]').should('contain.text', 'Owe').and('contain.text', '45,00').and('contain.text', '· 1')
      block('Laura Gómez').should('not.have.attr', 'data-dimmed')
      block('Sergio Navarro').should('have.attr', 'data-dimmed')
      cy.get('[data-cy=appt-block]:not([data-dimmed])').should('have.length', 1)

      // Switching filter: online bookings count as unconfirmed too.
      cy.get('[data-cy=day-filter-active]').click()
      cy.get('[data-cy=day-filter-owes]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=day-filter-pending]').click()
      cy.get('[data-cy=day-filter-active]').should('contain.text', 'Unconfirmed · 2')
      cy.get('[data-cy=appt-block]:not([data-dimmed])').should('have.length', 2)
      block('Elena Castro').should('not.have.attr', 'data-dimmed')

      cy.get('[data-cy=day-filter-clear]').click()
      cy.get('[data-cy=appt-block][data-dimmed]').should('not.exist')
      cy.get('[data-cy=day-filter-active]').should('not.exist')
      cy.get('[data-cy=day-filter-menu]').should('exist')

      // Week view no longer repeats those counts in every day's header (6 Dec
      // 2026): the header says the day and how many visits it has, and the
      // counts stay in the filter above.
      cy.calendarView('week')
      cy.get('[data-cy=day-header-counts]').should('not.exist')
      cy.get('[data-cy=day-filter-menu]').should('exist')
    })
  })

  it('moves a cell cursor with the arrow keys and books the free cell on Enter', () => {
    seedDay().then(({ account }) => {
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      block('Laura Gómez').should('exist')

      // Room 1 is the first column and empty. To the top of the day (08:00,
      // hatched -- nobody works then, so no booking prompt), then two slots
      // down to 09:00, which is free.
      cy.get('[data-cy=calendar-grid]').focus().type('{uparrow}'.repeat(30))
      cy.get('[data-cy=calendar-grid] [aria-live=polite]').should('contain.text', 'Room 1, 08:00').and('contain.text', 'unavailable')
      cy.get('[data-cy=slot-ghost]').should('not.exist')
      cy.get('[data-cy=calendar-grid]').type('{downarrow}{downarrow}')
      cy.get('[data-cy=slot-ghost]').should('contain.text', 'Book 09:00').and('contain.text', 'Enter')

      // Onto a booked cell: the ghost goes, the visit is announced.
      cy.get('[data-cy=calendar-grid]').type('{rightarrow}{downarrow}{downarrow}')
      cy.get('[data-cy=calendar-grid] [aria-live=polite]').should('contain.text', 'Sala 1, 10:00').and('contain.text', 'Jordi Mas')
      cy.get('[data-cy=slot-ghost]').should('not.exist')

      cy.get('[data-cy=calendar-grid]').type('{leftarrow}{enter}')
      cy.get('input[data-time-field]').should('have.value', '10:00')
    })
  })
})
