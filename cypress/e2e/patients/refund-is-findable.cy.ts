// Where the refund is, rather than what it does.
//
// Refunding worked, and could not be found. The action existed only inside a
// ledger row's expanded detail panel, so a collapsed ledger showed no sign of
// it, and /billing/<id> -- the page "Open receipt" takes you to, and the
// obvious place to act on one receipt -- offered nothing at all. Worse, on a
// paid receipt that page DISABLES "Void receipt" with a tooltip telling staff
// to "refund the payments first", then gave them no refund and no way to
// reach one. It named an action it did not provide.
//
// The refund still happens in exactly one place: the modal writes a REF-
// invoice, a matching negative payment and a VeriFactu rectificativa, and a
// second implementation of that drifting from the first is a fiscal problem.
// So the receipt page navigates to the ledger with the receipt selected, and
// these assert the route rather than a second refund path.
describe('Finding the refund', () => {
  const seedPaidReceipt = () =>
    cy.seedStaffAccount().then((account) =>
      cy
        .task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Fina', lastName: 'Findable' })
        .then((patient: any) =>
          cy
            .task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 5000, status: 'paid' })
            .then((invoice: any) =>
              cy
                .task('db:createPayment', { accountId: account.accountId, patientId: patient.id, invoiceId: invoice.id, amountCents: 5000, method: 'card' })
                .then(() => ({ account, patient, invoice })),
            ),
        ),
    )

  it('offers Refund one click from the ledger row', () => {
    cy.viewport(1440, 900)
    seedPaidReceipt().then(({ account, patient }) => {
      cy.login(account.email, account.password)
      cy.visit(`/patients/${patient.id}?tab=money`)

      // A row has no menu of its own any more: opening it shows the receipt,
      // its payments and every action on it as buttons. So Refund is one
      // click on the row away, and it has to be visible when it gets there.
      //
      // Scrolled to first: the ledger sits below the bonos and memberships
      // now, so the row starts off-screen at 900px.
      cy.contains('tr', 'Receipt').scrollIntoView().should('be.visible').click()
      cy.get('[data-cy=ledger-row-actions]').click()
      cy.contains('[role=menuitem]', /^Refund…$/).as('refund').should('be.visible')

      // Visible in the sense that matters: be.visible would not catch the
      // button being pushed off the side of a table that widened the page.
      cy.document().then((doc) => {
        expect(doc.documentElement.scrollWidth, 'the ledger did not widen the page').to.be.at.most(doc.documentElement.clientWidth + 1)
      })
      cy.get('@refund').then(($b) => {
        const box = $b[0].getBoundingClientRect()
        expect(box.width, 'the button has been laid out').to.be.greaterThan(0)
        expect(box.right, 'and sits inside the viewport').to.be.at.most(Cypress.config('viewportWidth'))
      })
      cy.get('@refund').click()
      cy.contains('Reason (optional)').should('be.visible')
    })
  })

  it('gets from the receipt page to the refund, which the void tooltip promises', () => {
    seedPaidReceipt().then(({ account, patient, invoice }) => {
      cy.login(account.email, account.password)
      cy.visit(`/billing/${invoice.id}`)

      // The dead end: Void is refused and points at refunding instead, so a
      // refund has to be reachable from here.
      cy.contains('button', 'Void receipt').should('be.disabled')
      cy.contains('button', 'Refund…').click()

      cy.location('pathname').should('eq', `/patients/${patient.id}`)
      cy.location('search').should('contain', `refund=${invoice.id}`)

      // Landed with the modal already open and the full amount pre-filled --
      // arriving on the Money tab and having to find the row again would not
      // have fixed anything.
      cy.contains('Reason (optional)').should('be.visible')
      cy.get('[data-cy=refund-modal] input[type=number]').should('have.value', '50.00')
    })
  })

  it('does not offer a refund on a receipt with no money on it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana', lastName: 'Unpaid' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 5000, status: 'unpaid' }).then((invoice: any) => {
          cy.login(account.email, account.password)

          // Nothing was collected, so there is nothing to give back -- the
          // open amount is a write-off's job, not a refund's.
          cy.visit(`/billing/${invoice.id}`)
          cy.contains('button', 'Refund…').should('not.exist')
          cy.contains('button', 'Void receipt').should('not.be.disabled')

          cy.visit(`/patients/${patient.id}?tab=money`)
          cy.contains('tr', 'Receipt').scrollIntoView().should('be.visible')
          cy.contains('button', 'Refund…').should('not.exist')
        })
      })
    })
  })
})
