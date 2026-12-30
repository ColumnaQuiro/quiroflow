import { todayAt } from '../../support/calendar'

// An open treatment room: one room, several tables, many visits at the same
// time. Side by side ("columns", the default) they split the column into
// lanes, one per visit however many there are (until 15 Dec 2026 the seventh
// on folded into a "+N more" chip). Rows mode stacks them one under the other
// at full width, the hour growing to fit, and the choice is remembered across
// a reload.

const PATIENTS = ['Ana Ruiz', 'Bruno Vidal', 'Clara Soler', 'Diego Mora', 'Elena Paz', 'Félix Gil', 'Gloria Sanz', 'Hugo León']

function boxes() {
  return cy.get('[data-cy=appt-block]').then(($els) => [...$els].map((el) => el.getBoundingClientRect()))
}

/** Columns: every visit on the grid, each in a lane of its own, no "+N" chip. */
function expectLanes() {
  cy.get('[data-cy=appt-block]').should('have.length', PATIENTS.length)
  cy.get('[data-cy=grid-scroller]').contains(/^\+\d/).should('not.exist')
  boxes().then((rects) => expect(new Set(rects.map((r) => Math.round(r.left))).size, 'distinct lanes').to.eq(PATIENTS.length))
}

describe('Visits at the same time, in rows', () => {
  it('stacks a crowded hour one under the other, full width, and remembers it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala abierta' }).then((room) => {
        for (const name of PATIENTS) {
          const [first, last] = name.split(' ')
          cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: last }).then((patient) =>
            cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, roomId: room.id, startsAt: todayAt(10, 0), durationMinutes: 45 }),
          )
        }
      })

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')

      // Columns: eight lanes, one per visit. The switch is in the toolbar's
      // display popover.
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=stack-mode-columns]').should('have.attr', 'aria-pressed', 'true')
      expectLanes()

      cy.get('[data-cy=stack-mode-rows]').click()
      cy.get('[data-cy=stack-mode-rows]').should('have.attr', 'aria-pressed', 'true')
      cy.get('[data-cy=appt-block]').should('have.length', PATIENTS.length)
      for (const name of PATIENTS) cy.contains('[data-cy=appt-block-name]', name).should('exist')
      // Each row says its time, since rows are not drawn at their exact times:
      // before the name on a one-row block, on the line under it on the last
      // row, which runs down to its end and so has room for one.
      cy.get('[data-cy=appt-block]').each(($el) => {
        expect($el.find('[data-cy=appt-block-lead-time], [data-cy=appt-block-time]').first().text().trim()).to.eq('10:00')
      })

      cy.get('[data-cal-col]')
        .then(($cols) => $cols.filter((_, el) => !!el.querySelector('[data-cy=appt-block]'))[0].getBoundingClientRect())
        .then((col) => {
          boxes().then((rects) => {
            const sorted = [...rects].sort((a, b) => a.top - b.top)
            for (const [i, r] of sorted.entries()) {
              // Full width, not a lane.
              expect(r.width, `row ${i} width`).to.be.greaterThan(col.width * 0.9)
              // Under the one before, not over it.
              if (i > 0) expect(r.top, `row ${i} top`).to.be.at.least(sorted[i - 1].bottom - 0.5)
            }
            // The last row is not cut at the next one: it lasts 45 minutes
            // and is drawn down to 10:45, taller than a row.
            expect(sorted[sorted.length - 1].height, 'last row height').to.be.greaterThan(sorted[0].height * 1.5)
            // The 10:00 hour grew past its usual height to hold eight rows,
            // so the eleven o'clock line sits below the last of them.
            cy.document().then((doc) => {
              // The line, not its label in the gutter: the label steps aside
              // for the "now" tag, so near eleven o'clock it is not there.
              const eleven = doc.querySelector('[data-cy=grid-scroller] [data-slot="11:00"]')
              expect(eleven, '11:00 line').to.exist
              expect(eleven!.getBoundingClientRect().top).to.be.at.least(sorted[sorted.length - 1].bottom - 0.5)
            })
          })
        })

      // Remembered: a reload opens in rows.
      cy.reload()
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=stack-mode-rows]').should('have.attr', 'aria-pressed', 'true')
      cy.get('[data-cy=appt-block]').should('have.length', PATIENTS.length)

      // And back.
      cy.get('[data-cy=stack-mode-columns]').click()
      expectLanes()
      cy.reload()
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=stack-mode-columns]').should('have.attr', 'aria-pressed', 'true')
      expectLanes()
    })
  })
})
