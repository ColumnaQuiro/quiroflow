import { todayAt } from '../../support/calendar'
import { openMyDayVisit } from '../../support/myday'

// My Day charts a visit as one document: under each field, in grey, what it
// said on the previous visit (reference only, nothing to copy); the listing
// inside Action, each segment a chip that opens L · P · R · L/R (P is
// posterior) and writes itself into Action as "Adjusted: …", with "Same as last time"
// while nothing is listed. Reopening the visit loads the note already
// written for it rather than starting a second one. "Finish visit" signs,
// completes and opens the appointment window; closing it goes back to the day.
// A visit already completed offers "View the appointment" instead.

const PREVIOUS_NOTE = 'Subjective: Pain 6/10, worse sitting.\n\nObjective: Restricted L5.\n\nAction: Adjusted L5.\n\nPlan: Weekly plan, reassess at visit 6.'

describe('My Day visit notes', () => {
  it('writes the listing into the note, brings over the last visit, and reopens the same note', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Iris', lastName: 'Molina' }).then((patient) => {
        const lastWeek = new Date(todayAt(10, 0))
        lastWeek.setDate(lastWeek.getDate() - 7)
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: lastWeek.toISOString(), status: 'completed' }).then((prev) => {
          cy.task('db:addVisitNote', { accountId: account.accountId, appointmentId: prev.id, body: PREVIOUS_NOTE })
          cy.task('db:insertRows', { table: 'visit_listings', rows: [{ account_id: account.accountId, appointment_id: prev.id, listings: { Sacrum: 'R', L5: 'B' } }] })
        })
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(10, 0) }).then((today) => {
          cy.intercept({ url: '**/rest/v1/visit_notes*', method: /^(POST|PATCH)$/ }).as('noteSave')
          cy.login(account.email, account.password)
          cy.visit('/practitioner')
          openMyDayVisit('Iris Molina')

          // Last time, under each field: reference only.
          cy.get('[data-cy=soap-last-Subjective]').should('contain', 'Pain 6/10, worse sitting.')
          cy.get('[data-cy=soap-last-Plan]').should('contain', 'Weekly plan, reassess at visit 6.')
          cy.get('[data-cy=myday-today]').should('not.contain', 'Bring over')

          // The last visit's listing, used today: the Action line follows it.
          cy.get('[data-cy=listings-copy-previous]').click()
          cy.get('[data-cy=soap-action]').should('have.value', 'Adjusted: L5 L/R · Sacrum R')
          cy.wait('@noteSave')
          // Nothing to copy over any more once something is listed.
          cy.get('[data-cy=listings-copy-previous]').should('not.exist')

          // A chip opens a bar of choices: right for C5, posterior for T4.
          // Action follows, head to foot.
          cy.get('[data-cy=myday-today] [data-cy="listing-C5"]').click()
          cy.get('[data-cy=myday-today] [data-cy=listing-menu]').should('contain', 'C5').find('[data-cy=listing-choice-R]').click()
          cy.get('[data-cy=myday-today] [data-cy=listing-menu]').should('not.exist')
          cy.get('[data-cy=myday-today] [data-cy="listing-C5"]').should('have.attr', 'data-side', 'R').and('have.attr', 'aria-pressed', 'true')
          cy.get('[data-cy=myday-today] [data-cy="listing-T4"]').click()
          cy.get('[data-cy=myday-today] [data-cy=listing-menu] [data-cy=listing-choice-P]').click()
          cy.get('[data-cy=myday-today] [data-cy="listing-T4"]').should('have.attr', 'data-side', 'P').and('contain', 'T4 P')
          cy.get('[data-cy=soap-action]').should('have.value', 'Adjusted: C5 R · T4 P · L5 L/R · Sacrum R')
          cy.wait('@noteSave')
          cy.task<{ listings: Record<string, string> }[]>('db:selectRows', { table: 'visit_listings', columns: 'listings', match: { appointment_id: today.id } })
            .its('0.listings').should('deep.equal', { Sacrum: 'R', L5: 'B', C5: 'R', T4: 'P' })

          cy.get('[data-cy=soap-plan]').type('Weekly plan, reassess at visit 6.', { delay: 0 })
          cy.wait('@noteSave')

          // Reopened, it is the same note -- not a second one.
          cy.reload()
          openMyDayVisit('Iris Molina')
          cy.get('[data-cy=soap-action]').should('have.value', 'Adjusted: C5 R · T4 P · L5 L/R · Sacrum R')
          cy.get('[data-cy=soap-plan]').should('have.value', 'Weekly plan, reassess at visit 6.')
          cy.get('[data-cy=soap-subjective]').type('Pain 3/10.')
          cy.get('[data-cy=myday-sign]').click()
          cy.wait('@noteSave')
          cy.task<{ body: string }[]>('db:selectRows', { table: 'visit_notes', columns: 'body', match: { appointment_id: today.id } }).then((rows) => {
            expect(rows).to.have.length(1)
            expect(rows[0]!.body).to.include('Pain 3/10.')
            expect(rows[0]!.body).to.include('Adjusted: C5 R · T4 P · L5 L/R · Sacrum R')
            expect(rows[0]!.body).to.include('Weekly plan, reassess at visit 6.')
          })

          // Signed and completed, the visit closes and the appointment window
          // opens over the day's list. Closed without charging or booking, the
          // toast says only that the visit is done; the list has it folded
          // into "Before", and opened, its row says what was adjusted.
          cy.get('[data-cy=soap-subjective]').should('not.exist')
          cy.get('[data-cy=checkout-dialog]', { timeout: 20000 }).should('be.visible')
          cy.get('body').type('{esc}')
          cy.get('[data-cy=checkout-dialog]').should('not.exist')
          cy.contains('Iris Molina: visit completed').should('be.visible')
          cy.get('[data-cy=myday-worklist]').should('have.attr', 'data-folded', 'false')
          cy.get('[data-cy=myday-before]').should('contain.text', 'Iris Molina, done').click()
          cy.contains('[data-cy=myday-before-list] [data-cy=myday-row]', 'Iris Molina')
            .should('have.attr', 'data-state', 'done')
            .find('[data-cy=worklist-listing]')
            .should('have.text', 'C5 R · T4 P · L5 L/R · Sacrum R')
          cy.task('db:appointmentById', { appointmentId: today.id }).its('status').should('eq', 'completed')

          // Reopened once completed, it is not finished a second time: it says
          // it is done, the note is still there to edit, and "View the
          // appointment" opens it with nothing signed (the suite pins the side
          // panel, so it is the panel here).
          cy.contains('[data-cy=myday-before-list] [data-cy=myday-row]', 'Iris Molina').find('[data-cy=myday-row-open]').click()
          cy.get('[data-cy=myday-visit-completed]').should('contain', 'Visit completed')
          cy.get('[data-cy=myday-sign]').should('not.exist')
          cy.get('[data-cy=soap-plan]').should('have.value', 'Weekly plan, reassess at visit 6.').and('not.be.disabled')
          cy.get('[data-cy=myday-view-appointment]').should('contain', 'View the appointment').click()
          cy.get('[data-cy=appt-sheet]', { timeout: 20000 }).should('contain', 'Iris Molina')
          cy.get('[data-cy=checkout-dialog]').should('not.exist')
        })
      })
    })
  })

  it('stays open on the note when signing could not save it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Sinred' }).then((patient) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: todayAt(12, 0) })
        cy.intercept({ url: '**/rest/v1/visit_notes*', method: /^(POST|PATCH)$/ }, { statusCode: 500, body: { message: 'down' } }).as('noteSave')
        cy.login(account.email, account.password)
        cy.visit('/practitioner')
        openMyDayVisit('Nora Sinred')
        cy.get('[data-cy=soap-subjective]').type('Pain 4/10.')
        cy.get('[data-cy=myday-sign]').click()
        cy.wait('@noteSave')
        // Closing it would hide the one thing still to do.
        cy.contains("The note couldn't be saved yet").should('be.visible')
        cy.get('[data-cy=soap-subjective]').should('have.value', 'Pain 4/10.')
        cy.contains('visit completed').should('not.exist')
      })
    })
  })
})
