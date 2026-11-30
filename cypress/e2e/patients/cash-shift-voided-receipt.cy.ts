// The cash shift lists the visits of today still to process, by the
// calendar's rule (utils/cashClose): a visit is processed once the charge for
// it stands -- a receipt that is not void, or a bono session. What a raised
// receipt still owes is listed apart, as charged and not paid: it does not
// hold the close, the money is the patient's balance. A
// visit can carry two receipts, one voided and raised again; it is judged by
// the one that stands, never by whichever the query returned last.

import { chooseFromCalendarMore } from '../../support/calendar'

function todayAt(h: number) {
  const d = new Date()
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}

describe('The cash shift, a visit with a voided receipt', () => {
  it('judges the visit by the receipt that stands, not the voided one', () => {
    cy.seedStaffAccount().then((account) => {
      const visit = (first: string, receipts: string[]) =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: 'Caja' }).then((p) =>
          cy
            .task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, practitionerId: account.teamMemberId, startsAt: todayAt(0), status: 'completed' })
            .then((appt) => {
              receipts.forEach((status, i) =>
                cy.task('db:createInvoice', { accountId: account.accountId, patientId: p.id, appointmentId: appt.id, totalCents: 4500, status, invoiceNumber: `CS-${first}-${i}-${Date.now()}` }),
              )
            }),
        )
      // Its only receipt was voided: nothing stands, so it is still to process.
      visit('Anulada', ['void'])
      // Raised again after a void: the open receipt stands. Inserted first,
      // so the void is the row read last.
      visit('Rehecha', ['unpaid', 'void'])
      // Paid, with a voided first attempt beside it: settled.
      visit('Pagada', ['paid', 'void'])

      cy.login(account.email, account.password)
      cy.visit('/calendar')
      chooseFromCalendarMore('cash-shift-open', '[role=dialog]:contains("Cash shift")')
      cy.get('[data-cy=shift-unprocessed]').should('contain', 'Anulada Caja').and('not.contain', 'Rehecha Caja')
      cy.get('[data-cy=shift-unpaid]').should('contain', 'Rehecha Caja').and('not.contain', 'Anulada Caja')
      cy.contains('li', 'Pagada Caja').should('not.exist')
    })
  })
})
