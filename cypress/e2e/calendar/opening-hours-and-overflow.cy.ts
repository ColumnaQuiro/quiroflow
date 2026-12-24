// Three things a clinic asked of the calendar on moving from Quirocitas:
//
// - "Opening hours only": the grid always ran from 08:00, so a clinic that
//   opens at 16:00 scrolled past eight grey hours to reach its first patient.
//   (Out of the settings on 6 Dec 2026, back on 15 Dec.)
// - The display switches are remembered. "Hide rescheduled" reset on every
//   reload, so the moved-visit markers came back each morning and read as
//   the visits still being there.
// - Every visit at a crowded time is on the grid. Day view used to fold the
//   seventh one on into a "+N more" chip (and week view the fifth), which
//   read as visits missing from the diary (15 Dec 2026).

/** Today at hh:mm, local -- the grid ranges from local midnight. */
function todayAt(h: number, m = 0) {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

const everyDay = (from: string, to: string) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [[from, to]]]))

/** An hour on the grid, by its own label or its half hour's: a label steps
 *  aside for the "now" tag, so at 08:02 there is no "08:00" to find. The two
 *  are too far apart for the tag to hide both. */
const hourMark = (hour: string) => cy.get('[data-cy=grid-scroller]').contains('[data-cy=hour-label], [data-cy=hour-half]', new RegExp(`^${hour}:(00|30)$`))

describe('Calendar: opening hours, remembered switches, every visit at a crowded time', () => {
  it('fits the grid to the opening hours when asked, and remembers the switches', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: everyDay('16:00', '20:30') })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paula', lastName: 'Tarde' }).then((patient) =>
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(17) }),
      )

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      cy.contains('[data-cy=appt-block]', 'Paula Tarde').should('exist')

      // Off by default: the grid starts at 08:00, grey until 16:00.
      hourMark('08').should('exist')
      hourMark('20').should('exist')

      // «Solo horario de apertura» is in the calendar's settings panel.
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=display-openHoursOnly]').should('have.attr', 'aria-checked', 'false').click().should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=calendar-settings-done]').click()
      cy.get('[data-cy=calendar-display-panel]').should('not.exist')
      hourMark('08').should('not.exist')
      hourMark('15').should('not.exist')
      hourMark('16').should('exist')
      hourMark('20').should('exist')
      cy.contains('[data-cy=appt-block]', 'Paula Tarde').should('exist')

      // Moved visits are Ajustes › Qué citas se ven (on = shown).
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-show-rescheduled]').should('have.attr', 'aria-checked', 'true').click().should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy=calendar-settings-done]').click()

      // Both stay as they were left after a reload.
      cy.reload()
      cy.contains('[data-cy=appt-block]', 'Paula Tarde').should('exist')
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-show-rescheduled]').should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy=display-openHoursOnly]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=calendar-settings-done]').click()
      hourMark('08').should('not.exist')
      hourMark('16').should('exist')
    })
  })

  it('draws all seven visits at the same time side by side, in day and week view, with no "+N" chip', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: everyDay('09:00', '19:00') })
      cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
        // Seven at 10:00 in one room: seven lanes, one visit each.
        for (const name of ['Ana', 'Bea', 'Carla', 'Dani', 'Eva', 'Fran', 'Gema']) {
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: name, lastName: 'Diez' }).then((patient) =>
            cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, roomId: room.id, startsAt: todayAt(10) }),
          )
        }
      })

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')

      cy.get('[data-cy=appt-block]').should('have.length', 7)
      cy.get('[data-cy=grid-scroller]').contains(/^\+\d/).should('not.exist')
      // Side by side and not on top of each other: seven different lefts.
      cy.get('[data-cy=appt-block]').then(($els) => {
        const lefts = new Set([...$els].map((el) => Math.round(el.getBoundingClientRect().left)))
        expect(lefts.size, 'distinct lanes').to.eq(7)
      })

      // The week, whose cap was four: all seven there too.
      cy.calendarView('week')
      cy.get('[data-cy=grid-scroller][data-view=week]').should('exist')
      cy.get('[data-cy=appt-block]').should('have.length', 7)
      cy.get('[data-cy=grid-scroller]').contains(/^\+\d/).should('not.exist')
    })
  })
})
