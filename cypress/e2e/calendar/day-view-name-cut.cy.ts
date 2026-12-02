import { todayAt } from '../../support/calendar'

// A day column split into lanes is as narrow as a week column: four visits
// at once on a phone leave each about a quarter of the screen. The name is
// cut where the block ends, as in the week view, never "Vale…": the dots
// cost a letter and a half of the name.
describe('The day view', () => {
  it('cuts a name that does not fit, without an ellipsis', () => {
    cy.viewport(1280, 900)
    cy.seedStaffAccount().then((account) => {
      // Four at once, so the column splits into four lanes.
      for (const first of ['Bartolomeazar', 'Maximilianoa', 'Hermenegilda', 'Anastasiadis']) {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: 'Villalobos-Echeverría' }).then((p) =>
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: todayAt(10) }),
        )
      }
      cy.login(account.email, account.password)
      cy.visit('/calendar', { onBeforeLoad: (win) => win.localStorage.setItem('quiroflow-calendar-view-mode', 'day') })

      cy.get('[data-cy=appt-block] [data-cy=appt-block-name]', { timeout: 30000 }).should('have.length', 4)
      cy.get('[data-cy=appt-block] [data-cy=appt-block-name]').each(($n) => {
        const el = $n[0]!
        expect(el.textContent, 'never dots').not.to.contain('…')
        // Whichever element ends up holding the cut (the name, or its first
        // name inside it), none of them ellipsises.
        for (const part of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) {
          expect(getComputedStyle(part).textOverflow, 'cut, not ellipsised').to.equal('clip')
        }
      })
    })
  })
})
