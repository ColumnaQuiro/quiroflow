import { dateInputValue, newAppointmentFromTopBar, openNewAppointmentPanel, waitForPractitioner } from '../../support/calendar'

// Deleting a visit leaves its row, with deleted_at set and the status still
// 'booked'. Two readers took that row for a real booking: the calendar's
// "Sin próxima" check, which then stayed quiet for a patient with nothing
// ahead, and the create panel's care-plan count, which booked one session
// too few for every deleted one. And the panel's own clash list could be
// overwritten by the answer for a date no longer on screen.

/** Today at hh:mm, local -- the grid ranges from local midnight. */
function today(h: number, m = 0) {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}
function daysFromNow(days: number, h = 10) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(h, 0, 0, 0)
  return d
}

describe('Deleted visits are not bookings', () => {
  it('flags "No next visit" when the only visit ahead was deleted', () => {
    cy.seedStaffAccount().then((account) => {
      const visit = (first: string, extra: Record<string, unknown>) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: 'Prueba' }).then((p) => {
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: today(10), status: 'completed' })
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: daysFromNow(7).toISOString(), ...extra })
        })
      visit('Borrada', { deletedAt: new Date().toISOString() })
      visit('Reservada', {})

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      cy.contains('[data-cy=appt-block]', 'Borrada Prueba').find('[data-cy=appt-block-no-next]').should('have.attr', 'title', 'No next visit booked')
      cy.contains('[data-cy=appt-block]', 'Reservada Prueba').should('exist').find('[data-cy=appt-block-no-next]').should('not.exist')
    })
  })

  // With "Hide deleted" off, a deleted visit used to look exactly like a live
  // one, so deleting it seemed to do nothing and the panel offered the delete
  // again. It is struck through now, says so, and is not deletable twice.
  it('draws a shown deleted visit as deleted, and does not offer to delete it again', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ya', lastName: 'Borrada' }).then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: today(11), deletedAt: new Date().toISOString() })
      })

      cy.login(account.email, account.password)
      cy.visit('/calendar', {
        onBeforeLoad: (win) => {
          win.localStorage.setItem('quiroflow-calendar-view-mode', 'day')
          win.localStorage.setItem('quiroflow-calendar-display', JSON.stringify({ hideDeleted: false }))
        },
      })
      cy.contains('[data-cy=appt-block]', 'Ya Borrada').within(() => {
        cy.get('[data-stage]').should('have.attr', 'data-stage', 'cancelled')
        cy.get('[data-cy=appt-block-name]').should('have.class', 'line-through')
        // No pill on the block any more: its label says it.
        cy.get('[data-cy=appt-block-stage]').should('not.exist')
        cy.get('[data-size]').should('have.attr', 'aria-label').and('contain', 'Deleted')
      })
      cy.contains('[data-cy=appt-block]', 'Ya Borrada').click()
      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.get('[data-cy=appt-deleted-note]').should('contain.text', 'This appointment was deleted.')
        cy.get('[data-cy=delete-appointment]').should('not.exist')
      })
    })
  })

  it('offers the care-plan sessions a deleted booking no longer holds', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: 'Marín' }).then((patient) => {
        const started = daysFromNow(-14)
        cy.task('db:createCarePlan', { accountId: account.accountId, patientId: patient.id, totalVisits: 6, startedAt: dateInputValue(started) })
        const appt = (startsAt: Date, extra: Record<string, unknown>) =>
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: startsAt.toISOString(), ...extra })
        appt(daysFromNow(-7), { status: 'completed' })
        appt(daysFromNow(7), {})
        appt(daysFromNow(14), { deletedAt: new Date().toISOString() })

        cy.login(account.email, account.password)
        cy.visit(`/calendar?patient=${patient.id}`)
        cy.get('[data-cy=booking-for]').should('contain.text', 'Lucía Marín')
        waitForPractitioner('Test Owner')
        newAppointmentFromTopBar('[data-cy=create-sheet]')
        cy.get('[data-cy=create-patient-selected]').should('contain.text', 'Lucía Marín')
        // 6 in the plan, 1 done, 1 booked: 4 to book. The deleted one is not
        // a booking.
        cy.get('[data-cy=create-sheet] option[value=care_plan]').should('contain.text', '4 sessions left')
      })
    })
  })

  it('keeps the clash of the date on screen when an older date answers late', () => {
    cy.seedStaffAccount().then((account) => {
      const later = daysFromNow(30, 11)
      const laterEnd = daysFromNow(30, 12)
      cy.task('db:createAvailabilityBlock', { accountId: account.accountId, clinicId: account.clinicId, practitionerId: account.teamMemberId, startsAt: later.toISOString(), endsAt: laterEnd.toISOString() })
      const laterFrom = new Date(later)
      laterFrom.setHours(0, 0, 0, 0)
      // The panel's own read of the blocks: every one of them is held back,
      // except the one for the date the test moves to.
      cy.intercept({ method: 'GET', url: '**/rest/v1/availability_blocks*' }, (req) => {
        const url = decodeURIComponent(req.url)
        if (!url.includes('select=starts_at,ends_at,practitioner_id,room_id,clinic_id')) return
        if (url.includes(`ends_at=gt.${laterFrom.toISOString()}`)) return
        req.on('response', (res) => {
          res.setDelay(4000)
        })
      }).as('blocks')

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      openNewAppointmentPanel()
      cy.get('[data-cy=create-sheet]').within(() => {
        cy.get('input[data-time-field]').clear().type('11:00')
        cy.get('input[data-date-field]').clear().type(dateInputValue(later))
        cy.get('[data-cy=create-clash]').should('contain.text', 'a block at 11:00')
      })
      // The held-back answer for the first date lands now; it must not wipe
      // out the clash on the date being booked.
      cy.wait(5000)
      cy.get('[data-cy=create-clash]').should('contain.text', 'a block at 11:00')
    })
  })
})
