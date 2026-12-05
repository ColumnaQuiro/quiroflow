import { SEEDED_PRACTITIONER, assertDayGridShows, openNewAppointmentPanel } from '../../support/calendar'

describe('Reschedule mode (cross-week move)', () => {
  it('moves an appointment to a different week via Reschedule button + slot click, not drag', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Alice', lastName: 'Anderson' }).then(() => {
        cy.login(account.email, account.password)
        cy.visit('/calendar')

        // Day view keeps the appointment (and, later, the target slot a week
        // out) in a single always-visible column -- same reasoning as the
        // booking/billing spec.
        cy.contains('select', 'Work week').select('day')
        cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')

        openNewAppointmentPanel()

        cy.get('[data-cy=create-sheet]').within(() => {
          cy.get('[data-cy=create-patient-search]').type('Alice')
          cy.contains('[data-cy=create-patient-result]', 'Alice Anderson').click()
          cy.contains('[data-cy=create-type]', 'Consultation').click()
          // Named explicitly rather than left to the panel's prefill. An
          // appointment with no practitioner is filtered out of every
          // practitioner tab by loadAppointments() and so never reaches the
          // grid -- see openNewAppointmentPanel().
          cy.contains('[data-cy=create-practitioner]', SEEDED_PRACTITIONER).click()
          cy.get('[data-cy=create-submit]').click()
        })
        cy.get('[data-cy=create-sheet]').should('not.exist')
        cy.contains('Alice Anderson').should('be.visible')

        // Open the appointment and enter reschedule mode instead of dragging.
        cy.contains('Alice Anderson').click({ force: true })
        cy.get('[data-cy=appt-sheet]').should('be.visible')
        cy.get('[data-cy=move-appointment]').click()

        // The panel closes and the picking banner takes its place -- the
        // whole point being that navigation still works from here.
        cy.get('[data-cy=appt-sheet]').should('not.exist')
        cy.contains('Rescheduling').should('be.visible')
        cy.contains('Alice Anderson').should('be.visible') // still on the original day, untouched so far

        // Navigate a full week forward, one day at a time, while still in
        // reschedule mode -- this is exactly the gap drag-and-drop can't
        // cross (it only ever sees whatever day/room columns are already
        // rendered in the DOM right now).
        for (let i = 0; i < 7; i++) {
          cy.get('[aria-label="Next"]').click()
        }
        // Each nav click re-triggers an async reload of the visible range;
        // firing all 7 back-to-back can leave an earlier one still in
        // flight. Its result would only ever be a stale *render* (the slot
        // click below reads anchorDate directly, not the appointments list),
        // but a stale render could still cover the target pixel with a leftover
        // block. Giving the last reload a moment to land avoids that.
        cy.wait(300)

        // Click a clearly empty part of the day column (well within the
        // initial viewport, no scrolling needed) to pick the new slot.
        cy.get('[data-cal-col]').first().click(30, 60)

        cy.contains('h2', 'Reschedule appointment').should('be.visible')
        cy.contains('Alice Anderson').should('be.visible')
        cy.contains('button', 'Move appointment').click()
        cy.contains('h2', 'Reschedule appointment').should('not.exist')
        cy.contains('Rescheduling').should('not.exist') // banner gone, mode exited

        // It's now on this (one-week-later) day...
        cy.contains('Alice Anderson').should('be.visible')

        // ...and gone from the original day, seven days back. Gone as a visit:
        // the slot it left keeps a faded "Moved to ..." marker
        // (rescheduled-markers.cy.ts), so "the name is nowhere" only ever
        // passed when this ran before the range's moves had loaded.
        for (let i = 0; i < 7; i++) {
          cy.get('[aria-label="Previous"]').click()
        }
        assertDayGridShows(new Date())
        // Looked for as the grid's own blocks, not anywhere on the page: the
        // month strip over the grid (CalendarMonthStrip) keeps the last
        // hovered patient's name on purpose, and the click that opened the
        // visit above can be read as a hover once its 550 ms wait runs out on
        // a slow runner.
        cy.contains('[data-cy=moved-away-marker]', 'Alice Anderson').should('contain.text', 'Moved to')
        cy.contains('[data-cy=appt-block]', 'Alice Anderson').should('not.exist')
      })
    })
  })
})
