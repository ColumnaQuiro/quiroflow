import { SEEDED_PRACTITIONER, assertDayGridShows, dateInputValue, openNewAppointmentPanel, yesterday } from '../../support/calendar'

// What a clinic with collaborators has at the visit's checkout: the proof of
// a card or Bizum payment, and selling a bono without spending its first
// session on the visit, which is then charged apart.
const bookedDay = yesterday()

function bookAndOpen(patientName: string, typeName: string) {
  cy.visit('/calendar')
  cy.calendarView('day')
  cy.get('[data-cy=grid-scroller][data-view=day]').should('exist')
  openNewAppointmentPanel()
  cy.get('[data-cy=create-sheet]').within(() => {
    cy.get('[data-cy=create-patient-search]').type(patientName.split(' ')[0])
    cy.contains('[data-cy=create-patient-result]', patientName).click()
    cy.contains('[data-cy=create-type]', typeName).click()
    cy.contains('[data-cy=create-practitioner]', SEEDED_PRACTITIONER).click()
    cy.get('input[data-date-field]').clear().type(dateInputValue(bookedDay))
    cy.get('[data-cy=create-submit]').click()
  })
  cy.get('[data-cy=create-sheet]').should('not.exist')
  cy.get('[aria-label="Previous"]').click()
  assertDayGridShows(bookedDay)
  cy.contains(patientName).should('be.visible').click({ force: true })
  cy.get('[data-cy=appt-sheet]').should('be.visible')
}

function chooseBono12() {
  // By value: the option's label carries formatEur's non-breaking space.
  cy.get('[data-cy=checkout-sell-select] option').contains('Bono 12').then(($o) => {
    cy.get('[data-cy=checkout-sell-select]').select(String($o.val()))
  })
}

function seed(accountValues: Record<string, unknown>) {
  return cy.seedStaffAccount().then((account) => {
    cy.task('db:updateRows', { table: 'accounts', match: { id: account.accountId }, values: accountValues })
    cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30, defaultPriceCents: 5500 })
    cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 12', sessionCount: 12, priceCents: 52800 })
    return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Eva', lastName: 'Lozano' }).then((patient) => {
      cy.login(account.email, account.password)
      bookAndOpen('Eva Lozano', 'Consultation')
      return cy.wrap({ account, patientId: patient.id })
    })
  })
}

describe('Checkout in a clinic with collaborators', () => {
  it('will not charge a card without its proof when the clinic asks for it', () => {
    seed({ collaborators_enabled: true, collaborator_receipts_required: true }).then(({ account, patientId }) => {
      cy.get('[data-cy=visit-checkout]').within(() => {
        cy.get('[data-cy=checkout-method]').select('card')
        cy.get('[data-cy=checkout-receipt]').should('be.visible')
        cy.get('[data-cy=checkout-process]').click()
        cy.get('[data-cy=checkout-receipt-error]').should('be.visible')
      })
      cy.task('db:paymentsFor', { patientId }).should('have.length', 0)
      cy.get('[data-cy=checkout-receipt-input]').selectFile({ contents: Cypress.Buffer.from('%PDF-1.4\n%%EOF'), fileName: 'proof.pdf', mimeType: 'application/pdf' }, { force: true })
      cy.get('[data-cy=checkout-process]').click()
      cy.get('[data-cy=undo-visit]', { timeout: 15000 }).should('exist')
      cy.task('db:paymentsFor', { patientId }).should('have.length', 1)
      cy.task<{ payment_id: string }[]>('db:selectRows', { table: 'payment_receipts', columns: 'payment_id', match: { account_id: account.accountId } }).then(([proof, ...rest]) => {
        expect(rest).to.have.length(0)
        cy.task('db:selectRows', { table: 'payments', columns: 'id', match: { id: proof!.payment_id, patient_id: patientId, method: 'card' } }).should('have.length', 1)
      })
    })
  })

  it('sells a bono whole, with the visit charged apart', () => {
    seed({ collaborators_enabled: true }).then(({ patientId }) => {
      cy.get('[data-cy=visit-checkout]').within(() => {
        cy.get('[data-cy=checkout-sell-bono]').click()
        chooseBono12()
        cy.get('[data-cy=checkout-bono-uses-session]').click()
        cy.get('[data-cy=checkout-bono-lines]').should('contain.text', '583')
        cy.get('[data-cy=checkout-process]').click()
      })
      cy.get('[data-cy=undo-visit]', { timeout: 15000 }).should('exist')
      cy.task<{ id: string; sessions_used?: number }[]>('db:packagePurchasesFor', { patientId }).then((b) => {
        expect(b).to.have.length(1)
        cy.task('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: b[0]!.id } }).then((r: any) => expect(r[0].sessions_used, 'the bono is whole').to.eq(0))
      })
      cy.task<{ amount_cents: number }[]>('db:paymentsFor', { patientId }).then((p) => expect(p.map((x) => x.amount_cents).sort((a, b) => a - b)).to.deep.eq([5500, 52800]))
    })
  })
})
