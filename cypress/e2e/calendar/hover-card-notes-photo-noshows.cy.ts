import type { StaffAccount } from '../../support/commands'
import { seedVisit } from '../../support/calendar'

// The calendar's hover card shows both notes -- the one written on the
// appointment and the patient's sticky note -- each labelled and each left
// out when empty, and the patient's profile photo where the initials were.
// The display options hide no-shows the way they show or hide cancellations,
// and the choice survives a reload.
//
// Today, at times well inside the seeded hours, so the day view shows them all.

const EVERY_DAY_9_TO_7 = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [['09:00', '19:00']]]))

function block(name: string) {
  return cy.contains('[data-cy=appt-block]', name)
}

function hover(name: string) {
  block(name).trigger('pointerenter', { pointerType: 'mouse' })
  return cy.get('[data-cy=appt-hover]').should('contain.text', name)
}

function leave(name: string) {
  block(name).trigger('pointerleave', { pointerType: 'mouse' })
  cy.get('[data-cy=appt-hover]').should('not.exist')
}

function openDay(account: StaffAccount) {
  cy.login(account.email, account.password)
  cy.visit('/calendar')
  cy.calendarView('day')
  cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
}

describe('Calendar hover card: notes and photo', () => {
  it('shows the appointment note and the patient note apart, and the photo or the initials', () => {
    // A photo is a public URL built from the path: nothing is signed per row.
    cy.intercept('POST', '**/storage/v1/object/sign/**').as('signUrl')

    cy.seedStaffAccount().then((account: StaffAccount) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      // Both notes, and a photo.
      seedVisit(account, null, 'Ana', 'Ambas', 10, 0).then(({ patientId, appointmentId }) => {
        cy.task('db:updateRows', { table: 'appointments', values: { note: 'Traer la resonancia' }, match: { id: appointmentId } })
        cy.task('db:updateRows', { table: 'patients', values: { sticky_note: 'Prefiere por la tarde' }, match: { id: patientId } })
        cy.task('db:setPatientPhoto', { accountId: account.accountId, patientId })
      })
      // Only the appointment's note, no photo.
      seedVisit(account, null, 'Bruno', 'Cita', 12, 0).then(({ appointmentId }) => {
        cy.task('db:updateRows', { table: 'appointments', values: { note: 'Primera revisión' }, match: { id: appointmentId } })
      })
      // Only the patient's note.
      seedVisit(account, null, 'Clara', 'Paciente', 14, 0).then(({ patientId }) => {
        cy.task('db:updateRows', { table: 'patients', values: { sticky_note: 'Alergia al látex' }, match: { id: patientId } })
      })
      // Neither.
      seedVisit(account, null, 'Diego', 'Nada', 16, 0)

      openDay(account)

      hover('Ana Ambas').within(() => {
        cy.get('[data-cy=appt-hover-appt-note]').should('contain.text', 'Appointment note').and('contain.text', 'Traer la resonancia')
        cy.get('[data-cy=appt-hover-note]').should('contain.text', 'Patient note').and('contain.text', 'Prefiere por la tarde')
        cy.get('[data-cy=patient-avatar]')
          .should('have.attr', 'data-photo', 'yes')
          .find('img')
          .should('have.attr', 'src')
          .and('include', '/storage/v1/object/public/patient-photos/')
        // Loaded, not a broken image.
        cy.get('[data-cy=patient-avatar] img').should(($img) => expect(($img[0] as HTMLImageElement).naturalWidth).to.be.greaterThan(0))
      })
      leave('Ana Ambas')

      hover('Bruno Cita').within(() => {
        cy.get('[data-cy=appt-hover-appt-note]').should('contain.text', 'Primera revisión')
        cy.get('[data-cy=appt-hover-note]').should('not.exist')
        cy.get('[data-cy=patient-avatar]').should('have.attr', 'data-photo', 'no').and('have.text', 'BC')
      })
      leave('Bruno Cita')

      hover('Clara Paciente').within(() => {
        cy.get('[data-cy=appt-hover-appt-note]').should('not.exist')
        cy.get('[data-cy=appt-hover-note]').should('contain.text', 'Alergia al látex')
      })
      leave('Clara Paciente')

      hover('Diego Nada').within(() => {
        cy.get('[data-cy=appt-hover-notes]').should('not.exist')
      })
      leave('Diego Nada')

      cy.get('@signUrl.all').should('have.length', 0)
    })
  })
})

describe('Calendar display: hide no-shows', () => {
  it('hides and shows no-shows, and remembers the choice', () => {
    cy.seedStaffAccount().then((account: StaffAccount) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      seedVisit(account, null, 'Nora', 'Novino', 10, 0, { status: 'no_show' })
      seedVisit(account, null, 'Vera', 'Vino', 12, 0)

      openDay(account)

      // Shown by default.
      block('Nora Novino').should('be.visible')
      block('Vera Vino').should('be.visible')

      // The switch is Ajustes del calendario › Qué citas se ven › No vino,
      // beside "Canceladas": on means shown.
      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-show-noShows]').should('have.attr', 'aria-checked', 'true').click().should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy=calendar-settings-done]').click()
      cy.get('[data-cy=calendar-display-panel]').should('not.exist')
      cy.contains('[data-cy=appt-block]', 'Nora Novino').should('not.exist')
      block('Vera Vino').should('be.visible')

      // Remembered in this browser, like the other display switches.
      cy.reload()
      block('Vera Vino').should('be.visible')
      cy.contains('[data-cy=appt-block]', 'Nora Novino').should('not.exist')

      cy.clickUntil('[data-cy=calendar-display]', '[data-cy=calendar-display-panel]')
      cy.get('[data-cy=calendar-show-noShows]').should('have.attr', 'aria-checked', 'false').click().should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy=calendar-settings-done]').click()
      block('Nora Novino').should('be.visible')
    })
  })
})
