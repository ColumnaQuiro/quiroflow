import { dateInputValue, openNewAppointmentPanel } from '../../support/calendar'

// "Send WhatsApp confirmation" decides everything that goes to the patient
// because of the booking, the clinic's own "booked" automations included:
// unticked, none of them starts (fire.post.ts `quiet`). It used to stop only
// the confirmation, and a clinic's "booked" message went out regardless with
// nothing on screen saying so -- so the box now names them.

const tomorrow = (h: number) => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, 0, 0, 0)
  return d
}

describe('The confirmation box and the "booked" automations', () => {
  it('names the automation this visit would start, and says it is held back when unticked', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30 })
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', durationMinutes: 45 }).then((first) => {
        cy.task('db:insertRows', {
          table: 'automation_rules',
          rows: [
            {
              account_id: account.accountId,
              name: 'Bienvenida a primera visita',
              enabled: true,
              dry_run: false,
              entry_mode: 'every_time',
              trigger_event: 'appointment.booked',
              trigger: { subject: 'appointment', moment: 'booked', timing: null, options: {} },
              filters: { appointment_type_ids: [first.id] },
            },
          ],
        })
      })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marina', lastName: 'Soto' })

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      cy.calendarView('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      openNewAppointmentPanel()

      cy.get('[data-cy=create-sheet]').within(() => {
        cy.get('[data-cy=create-patient-search]').type('Marina')
        cy.contains('[data-cy=create-patient-result]', 'Marina Soto').click()
        cy.get('input[data-date-field]').clear().type(dateInputValue(tomorrow(10)))
        cy.get('input[data-time-field]').clear().type('10:00')

        // Not this type: nothing to name, the box reads as it always did.
        cy.contains('[data-cy=create-type]', 'Ajuste').click()
        cy.get('[data-cy=create-booked-automations]').should('not.exist')

        cy.contains('[data-cy=create-type]', 'Primera visita').click()
        cy.get('[data-cy=create-send-confirmation]').should('be.checked')
        cy.get('[data-cy=create-booked-automations]').should('contain.text', 'Also sent: Bienvenida a primera visita')

        cy.get('[data-cy=create-send-confirmation]').uncheck()
        cy.get('[data-cy=create-booked-automations]').should('contain.text', 'Not sent either: Bienvenida a primera visita')

        cy.get('[data-cy=create-submit]').should('not.be.disabled').click()
      })
      cy.get('[data-cy=create-sheet]').should('not.exist')
    })
  })
})
