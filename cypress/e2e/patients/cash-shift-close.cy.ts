// Closing the cash (CashShiftModal), as the calendar redesign left it:
//
// - It waits on today's unprocessed visits -- ended, not a no-show, and not
//   completed with their charge recorded -- while the clinic asks it to
//   (accounts.cash_close_requires_processed, on by default).
// - It counts only today's cash, never the change already in the drawer: the
//   opening float is gone. When the clinic counts (cash_close_count_cash),
//   whoever closes types what they counted, is told what is missing or over,
//   and both figures are kept on the shift.
// - Both are the clinic's, changed in the dialog itself under "Options" (they
//   left the calendar's settings on 6 Dec 2026).
//
// Amounts carry a non-breaking space before €, as formatEur prints them.
import { openCashShift } from '../../support/calendar'

// A visit of today that has already ended: 40 minutes ago for 30 minutes,
// kept inside today so the shift (opened at the start of the day) holds it.
function endedToday(): string {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return new Date(Math.max(startOfToday.getTime(), Date.now() - 40 * 60000)).toISOString()
}

function openCash() {
  cy.visit('/calendar')
  openCashShift()
}

describe('Closing the cash', () => {
  it('waits on visits left unprocessed, until the clinic says otherwise', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olvido', lastName: 'Sincobrar' }).then((patient) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: endedToday(), durationMinutes: 30 })
      })

      cy.login(account.email, account.password)
      openCash()
      cy.get('[data-cy=shift-unprocessed]').should('contain', 'Olvido Sincobrar')
      cy.get('[data-cy=shift-close]').should('be.disabled').and('contain', '1 left')

      // The clinic lets the cash close over them, from the dialog's own
      // Options: still listed, no longer in the way.
      cy.get('[data-cy=shift-option-requires-processed]').should('not.exist')
      cy.get('[data-cy=shift-options]').click()
      cy.get('[data-cy=shift-option-requires-processed]').should('have.attr', 'aria-checked', 'true').click()
      cy.get('[data-cy=shift-option-requires-processed]').should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy=shift-unprocessed]').should('contain', 'Olvido Sincobrar')
      cy.get('[data-cy=shift-close]').should('not.be.disabled')
      cy.task<{ cash_close_requires_processed: boolean }[]>('db:selectRows', { table: 'accounts', columns: 'cash_close_requires_processed', match: { id: account.accountId } }).then((rows) => {
        expect(rows[0]!.cash_close_requires_processed).to.eq(false)
      })
    })
  })

  it("counts today's cash and keeps what was counted with the shift", () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { cash_close_requires_processed: false }, match: { id: account.accountId } })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Caja', lastName: 'Contada' }).then((patient) => {
        cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 3000, status: 'paid' }).then((inv) => {
          cy.task('db:createPayment', { accountId: account.accountId, invoiceId: inv.id, amountCents: 3000, method: 'cash' })
        })
      })

      cy.login(account.email, account.password)
      openCash()
      // Counting is switched on in the dialog itself.
      cy.get('[data-cy=shift-counted]').should('not.exist')
      cy.get('[data-cy=shift-options]').click()
      cy.get('[data-cy=shift-option-count-cash]').should('have.attr', 'aria-checked', 'false').click()
      cy.get('[data-cy=shift-option-count-cash]').should('have.attr', 'aria-checked', 'true')
      // No opening change: what should have come in is the day's cash alone.
      cy.get('[data-cy=shift-expected]').should('contain', '30,00 €')
      cy.get('[data-cy=shift-counted]').type('25')
      cy.get('[data-cy=shift-difference]').should('contain', 'Missing').and('contain', '5,00 €')
      cy.get('[data-cy=shift-close]').click()
      cy.get('[data-cy=shift-closed-at]').should('be.visible')

      cy.task<{ closed_at: string | null; counted_cash_cents: number | null; expected_cash_cents: number | null }[]>('db:selectRows', {
        table: 'cash_shifts',
        columns: 'closed_at, counted_cash_cents, expected_cash_cents',
        match: { account_id: account.accountId },
      }).then((rows) => {
        const closed = rows.filter((r) => r.closed_at !== null)
        expect(closed).to.have.length(1)
        expect(closed[0]!.counted_cash_cents).to.eq(2500)
        expect(closed[0]!.expected_cash_cents).to.eq(3000)
      })
    })
  })

  it('keeps the first count when a second screen closes the same cash', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { cash_close_requires_processed: false, cash_close_count_cash: true }, match: { id: account.accountId } })

      cy.login(account.email, account.password)
      openCash()
      cy.get('[data-cy=shift-counted]').type('10')
      // Meanwhile a colleague counts and closes it from another screen.
      cy.task('db:updateRows', {
        table: 'cash_shifts',
        values: { closed_at: new Date().toISOString(), closed_by: account.teamMemberId, counted_cash_cents: 6500, expected_cash_cents: 6500 },
        match: { account_id: account.accountId },
      })
      cy.get('[data-cy=shift-close]').click()
      cy.get('[data-cy=shift-error]').should('contain', 'Someone else has just closed this cash')

      cy.task<{ closed_at: string | null; counted_cash_cents: number | null }[]>('db:selectRows', {
        table: 'cash_shifts',
        columns: 'closed_at, counted_cash_cents',
        match: { account_id: account.accountId },
      }).then((rows) => {
        const closed = rows.filter((r) => r.closed_at !== null)
        expect(closed).to.have.length(1)
        expect(closed[0]!.counted_cash_cents).to.eq(6500)
      })
    })
  })
})
