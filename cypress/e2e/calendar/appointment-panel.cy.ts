import type { StaffAccount } from '../../support/commands'
import { seedVisit, todayAt } from '../../support/calendar'

// Opening a visit: the read-only hover card, and the side panel that replaced
// the edit modal. The card's content is reached by keyboard -- moving the
// grid's cell cursor onto a block -- so it is assertable without pointer
// timing; the pointer's own rules (rest before showing, travel onto the card,
// none while pressing) are checked with synthetic pointer events.

const EVERY_DAY_9_TO_7 = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [['09:00', '19:00']]]))

function seed(): Cypress.Chainable<{ account: StaffAccount; roomId: string }> {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
      cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
      seedVisit(account, room.id, 'Laura', 'Gómez', 10, 30, { checkedInAt: todayAt(10, 16), confirmationStatus: 'confirmed', confirmationSentAt: todayAt(8, 0) }).then(({ patientId }) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId, totalCents: 4500, status: 'unpaid' })
        cy.task('db:setStickyNote', { patientId, note: 'Hernia discal L5.' })
        cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Bono Ajustes 10', sessionsTotal: 10, sessionsUsed: 7, priceCents: 40000 })
      })
      seedVisit(account, room.id, 'Sergio', 'Navarro', 11, 30, { confirmationStatus: 'pending', reminderSentAt: todayAt(9, 0) }).then(({ patientId }) => {
        // His next visit, a week on: the header names its time as well as its day.
        const nextWeek = new Date(todayAt(12, 15))
        nextWeek.setDate(nextWeek.getDate() + 7)
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, practitionerId: account.teamMemberId, roomId: room.id, startsAt: nextWeek.toISOString() })
      })
      return cy.wrap({ account, roomId: room.id })
    }),
  )
}

function openCalendar(account: StaffAccount, waitFor = 'Laura Gómez') {
  cy.login(account.email, account.password)
  cy.visit('/calendar')
  cy.contains('select', 'Work week').select('day')
  cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
  cy.contains('[data-cy=appt-block]', waitFor).should('exist')
}

function block(name: string) {
  return cy.contains('[data-cy=appt-block]', name)
}

describe('Opening a visit', () => {
  it('shows the read-only card on keyboard focus, and none for a touch', () => {
    seed().then(({ account }) => {
      openCalendar(account)

      // 08:00 in Room 1, one column right to Sala 1, five slots down to 10:30.
      cy.get('[data-cy=calendar-grid]').focus().type(`${'{uparrow}'.repeat(30)}{rightarrow}${'{downarrow}'.repeat(5)}`)
      cy.get('[data-cy=appt-hover]').within(() => {
        cy.contains('Laura Gómez').should('exist')
        cy.contains('10:30–11:00').should('exist')
        cy.get('[data-cy=appt-hover-stage]').should('contain.text', 'Arrived at 10:16').and('contain.text', 'had confirmed')
        cy.get('[data-cy=appt-hover-owes]').should('contain.text', 'Owes').and('contain.text', '45,00').and('contain.text', '1 unpaid visit')
        cy.get('[data-cy=appt-hover-bono]').should('contain.text', 'Bono Ajustes 10').and('contain.text', '3 left')
        cy.get('[data-cy=appt-hover-note]').should('contain.text', 'Hernia discal L5.')
        // Read-only: nothing to press or type in.
        cy.get('button, input, textarea, select').should('not.exist')
      })
      block('Laura Gómez').children().first().should('have.class', 'ring-2')

      // Enter opens it; Escape closes it and hands focus back to the grid.
      cy.get('[data-cy=calendar-grid]').type('{enter}')
      cy.get('[data-cy=appt-sheet]').should('be.visible')
      cy.get('[data-cy=appt-hover]').should('not.exist')
      cy.get('body').type('{esc}')
      cy.get('[data-cy=appt-sheet]').should('not.exist')
      cy.focused().should('have.attr', 'data-cy', 'calendar-grid')
      cy.get('[data-cy=calendar-grid]').blur()

      // A touch gets no card; a mouse does.
      block('Sergio Navarro').trigger('pointerenter', { pointerType: 'touch' })
      cy.wait(400)
      cy.get('[data-cy=appt-hover]').should('not.exist')
      block('Sergio Navarro').trigger('pointerenter', { pointerType: 'mouse' })
      cy.get('[data-cy=appt-hover]').should('contain.text', 'Sergio Navarro').and('contain.text', 'Reminder sent today 09:00 · no reply')
      cy.get('[data-cy=appt-hover-visits]').should('contain.text', 'next').and('contain.text', '12:15')

      // The pointer can leave the block for the card, and the card stays to
      // be read; a click on it opens the visit.
      block('Sergio Navarro').trigger('pointerleave', { pointerType: 'mouse' })
      cy.get('[data-cy=appt-hover]').trigger('pointerenter', { pointerType: 'mouse' })
      cy.wait(500)
      cy.get('[data-cy=appt-hover]').should('be.visible').click()
      cy.get('[data-cy=appt-sheet]').should('be.visible').and('contain.text', 'Sergio Navarro')
      cy.get('[data-cy=appt-sheet-facts]').should('contain.text', 'next').and('contain.text', '12:15')
      cy.get('[data-cy=appt-hover]').should('not.exist')
    })
  })

  it('keeps the card shut while a block is pressed to be dragged', () => {
    seed().then(({ account }) => {
      openCalendar(account, 'Sergio Navarro')
      block('Sergio Navarro').trigger('pointerenter', { pointerType: 'mouse' })
      block('Sergio Navarro').trigger('pointerdown', { pointerId: 3, button: 0, pointerType: 'mouse' })
      cy.wait(900)
      cy.get('[data-cy=appt-hover]').should('not.exist')
      cy.window().trigger('pointerup', { pointerId: 3 })
    })
  })

  it('walks the visit through its stages from the panel', () => {
    seed().then(({ account }) => {
      openCalendar(account)
      block('Laura Gómez').click()

      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.get('#appt-name').should('have.text', 'Laura Gómez')
        cy.get('[data-cy=appt-sheet-facts]').should('contain.text', 'no next visit')
        cy.get('[data-cy=stage-track] [aria-current=step]').should('contain.text', 'Arrived').and('contain.text', '10:16')
        // cy.contains, not contain.text: formatEur puts a non-breaking space
        // before the €, which only cy.contains normalises.
        cy.get('[data-cy=visit-money]').should('contain.text', 'Bono Ajustes 10').and('contain.text', '3 of 10 left')
        cy.contains('[data-cy=visit-money]', 'uses 1 session at 40,00 €').should('exist')
        cy.get('[data-cy=patient-balance]').should('contain.text', 'Owes').and('not.contain.text', 'Nothing owed')
        cy.get('[data-cy=collect-balance]').should('have.attr', 'href').and('include', '?tab=money')
        cy.get('[data-cy=messages-sent]').should('contain.text', 'Confirmation · today 08:00')
        // In the building: "No-show" is not an option any more.
        cy.get('[data-cy=mark-no-show]').should('be.disabled')

        cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'withp').click()
        cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'checkout').click()
        cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'charge')
      })
      block('Laura Gómez').should('have.attr', 'data-stage', 'checkout')

      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.get('[data-cy=undo-stage]').click()
        cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'checkout')
        // "Cobrar" goes to the Cobro tab -- the existing billing tab.
        cy.get('[data-cy=advance-stage]').click()
        cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'charge').click()
        cy.get('[data-cy=appt-tab-billing]').should('have.attr', 'aria-selected', 'true')
        // Chargeable because she has checked in -- not because 10:30 has
        // passed. Before 10:30 on the runner's clock this is an early
        // arrival, which used to be refused with "hasn't happened yet".
        cy.contains('Not charged yet').should('be.visible')
      })
    })
  })

  it('closes a visit at checkout whose receipt is already paid, instead of charging it', () => {
    // A clinic charging in PracticeHub: walked through to checkout here, the
    // paid receipt brought in by the sync. "Charge" would open a tab with
    // nothing left to charge.
    cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
        cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
        seedVisit(account, room.id, 'Elena', 'Prieto', 10, 0, {
          confirmationStatus: 'confirmed',
          checkedInAt: todayAt(10, 0),
          flowWithPractitionerAt: todayAt(10, 5),
          flowCheckoutAt: todayAt(10, 20),
        }).then(({ patientId, appointmentId }) => {
          cy.task('db:createInvoice', { accountId: account.accountId, patientId, appointmentId, invoiceNumber: 'PHI-900', totalCents: 5500, status: 'paid' })
        })
        openCalendar(account, 'Elena Prieto')
        block('Elena Prieto').should('have.attr', 'data-stage', 'checkout').click()
        cy.get('[data-cy=appt-sheet]').within(() => {
          cy.get('[data-cy=visit-money]').should('contain.text', 'Paid').and('contain.text', 'PHI-900')
          cy.get('[data-cy=mark-done]').should('not.exist')
          cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'charge').and('contain.text', 'Mark as done').click()
          cy.get('[data-cy=appt-tab-billing]').should('have.attr', 'aria-selected', 'false')
        })
        block('Elena Prieto').should('have.attr', 'data-stage', 'completed')
      }),
    )
  })

  it('says a patient who owes and holds no credit owes -- and nothing else', () => {
    // Laura above holds a bono, so her balance row has credit to show. With no
    // credit at all, the row used to fall through to "Nothing owed" under
    // "Owes 45,00 €".
    cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createRoom', { accountId: account.accountId, clinicId: account.clinicId, name: 'Sala 1' }).then((room) => {
        cy.task('db:setTeamMemberHours', { teamMemberId: account.teamMemberId, hours: EVERY_DAY_9_TO_7 })
        seedVisit(account, room.id, 'Marta', 'Ruiz', 12, 0, { confirmationStatus: 'confirmed' }).then(({ patientId }) => {
          cy.task('db:createInvoice', { accountId: account.accountId, patientId, totalCents: 4500, status: 'unpaid' })
        })
        openCalendar(account, 'Marta Ruiz')
        block('Marta Ruiz').click()
        cy.get('[data-cy=appt-sheet]').within(() => {
          cy.contains('[data-cy=patient-balance]', 'Owes 45,00 €').should('be.visible')
          cy.get('[data-cy=patient-balance]').should('not.contain.text', 'Nothing owed').and('not.contain.text', 'available')
          cy.contains('[data-cy=collect-balance]', 'Collect 45,00 €').should('be.visible')
        })
      }),
    )
  })

  it('confirms by hand, marks a no-show, keeps the notes and edits the time inline', () => {
    seed().then(({ account }) => {
      openCalendar(account)
      block('Sergio Navarro').click()

      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.get('[data-cy=stage-track] li').first().should('have.attr', 'data-state', 'waiting').and('contain.text', 'Unconfirmed')
        cy.get('[data-cy=mark-confirmed]').click()
        cy.get('[data-cy=mark-confirmed]').should('not.exist')
        cy.get('[data-cy=advance-stage]').should('have.attr', 'data-next', 'checkin')

        cy.get('[data-cy=visit-note]').type('Viene por molestia cervical.').blur()
        cy.contains('Note for this visit').should('contain.text', 'saved')
        cy.get('[data-cy=appt-tab-history]').click()
        cy.get('[data-cy=appt-history]').should('contain.text', 'Reminder sent')
      })
      block('Sergio Navarro').should('have.attr', 'data-stage', 'confirmed')

      // Change the time inline: 11:30 -> 12:30.
      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.get('[data-cy=appt-tab-summary]').click()
        cy.get('[data-cy=appt-edit]').click()
        cy.get('[data-cy=appt-edit-form] input[type=time]').clear().type('12:30')
        cy.get('[data-cy=appt-edit-save]').click()
        cy.get('[data-cy=appt-sheet-when]').should('contain.text', '12:30–13:00')
        cy.get('[data-cy=mark-no-show]').should('not.be.disabled').click()
        cy.get('[data-cy=stage-off-track]').should('contain.text', 'No-show')
      })
      block('Sergio Navarro').should('have.attr', 'data-stage', 'noshow')

      // The note survived a reload.
      cy.get('body').type('{esc}')
      cy.reload()
      cy.contains('select', 'Work week').select('day')
      cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
      block('Sergio Navarro').click()
      cy.get('[data-cy=visit-note]').should('have.value', 'Viene por molestia cervical.')

      // The history says who did what (audit_logs): the seeded booking was
      // nobody signed in, the time change and the no-show were this user.
      cy.get('[data-cy=appt-sheet]').within(() => {
        cy.get('[data-cy=appt-tab-history]').click()
        cy.contains('[data-cy=appt-history] li', 'Marked no-show').should('contain.text', 'Test Owner')
        // An inline time change is logged as a move (appointment_reschedules),
        // so the history gives its exact times -- and the audit row still
        // says who made it.
        cy.contains('[data-cy=appt-history] li', 'Moved from').should('contain.text', 'Test Owner')
        cy.contains('[data-cy=appt-history] li', 'Time changed').should('not.exist')
        cy.contains('[data-cy=appt-history] li', 'Booked').should('contain.text', 'System')
        // Confirming and arriving are not audited fields: no owner is claimed for them.
        cy.contains('[data-cy=appt-history] li', 'Reminder sent').find('[data-cy=appt-history-who]').should('not.exist')
      })
    })
  })
})
