// A visit charged against a bono leaves a receipt ("Bono 10 — sesión", at the
// per-session rate) AND the session it drew. The account ledger listed both,
// the same amount twice for one visit, and read as a visit charged twice. It
// is one row now -- the receipt's number, money, status and actions, under
// the bono's name -- and nothing about either record, or about any figure,
// changes. See utils/ledgerBonoVisits.

describe('A bono visit in the account ledger', () => {
  it('is one row for a visit charged here, with the receipt and the visit both reachable from it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rosa', lastName: 'Ledger' }).then((patient: any) => {
        // Paid in full when it was bought: 400,00 for 10, so 40,00 a session.
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 10',
          sessionsTotal: 10,
          sessionsUsed: 0,
          priceCents: 40000,
          owedCents: 40000,
        }).then((purchase: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: purchase.id, amountCents: 40000, method: 'cash', purpose: 'bono', paidAt: new Date(Date.now() - 86400000).toISOString() })
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=money`)

          // The real path: the Money tab's Log session, which charges the
          // visit through chargeBonoVisit exactly as the calendar does.
          cy.openLogSession()
          cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
          cy.contains('9 of 10 sessions left', { timeout: 15000 }).should('exist')

          // Both records are there, as before: a paid receipt with no payment
          // behind it, and the session.
          cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: purchase.id }).then((eff: any) => {
            expect(eff.sessions, 'the session').to.have.length(1)
            expect(eff.invoices, 'its receipt').to.have.length(1)
            expect(eff.invoices[0].total_cents).to.eq(4000)
            expect(eff.payments, 'no money crossed the counter for the visit').to.have.length(0)

            cy.task('db:invoicesForAppointment', { appointmentId: eff.sessions[0].appointment_id }).then((receipts: any) => {
              const number = receipts[0].invoice_number as string

              // One row for the visit, not a receipt row and a session row.
              cy.contains('[data-cy=ledger-row]', 'Bono').should('exist')
              // The visit and the bono's own payment: nothing else.
              cy.get('[data-cy=ledger-count]').should('contain.text', '2')
              cy.contains('Visit from Bono 10').should('not.exist')
              cy.contains('tr', number).as('visit')
              cy.get('@visit').should('contain.text', 'Bono session').and('contain.text', 'Bono 10 · session 1 of 10').and('contain.text', 'Paid from the bono')
              cy.get('@visit').find('[data-cy=ledger-amount]').should('contain.text', '40,00')
              cy.get('@visit').find('[data-cy=ledger-paid-with]').should('have.text', 'Bono 10')
              cy.get('@visit').should('contain.text', 'Paid')

              // By bono, the visit and the bono's own payment are both under it.
              cy.get('[data-cy=ledger-menu]').click()
              cy.get('[data-cy=ledger-view-bono]').click()
              cy.contains('[data-cy=ledger-group]', 'Bono 10').should('contain.text', '2 entries')
              cy.get('[data-cy=ledger-menu]').click()
              cy.get('[data-cy=ledger-view-all]').click()

              // Everything the receipt row offered is still on it, plus the
              // visit -- where its session is given back.
              cy.get('@visit').click()
              cy.get('[data-cy=ledger-row-detail]').within(() => {
                cy.contains('Left after this visit').should('be.visible')
                cy.contains('a', 'Open receipt').should('have.attr', 'href', `/billing/${receipts[0].id}`)
                cy.get('[data-cy=ledger-send]').should('be.visible')
                cy.get('[data-cy=ledger-open-visit]').should('have.attr', 'href', `/calendar?appointment=${eff.sessions[0].appointment_id}`)
              })

              // The balance is what it was: nothing owed, 360,00 left on the
              // bono. The receipt is paid and the session moves no money.
              cy.contains('span', 'Outstanding').should('contain.text', '0,00')
              cy.get('[data-cy=owed-receipt]').should('not.exist')
              cy.get('[data-cy=money-account-figures]').should('have.attr', 'aria-label').and('contain', '360,00')
            })
          })
        })
      })
    })
  })

  it('leaves an imported receipt with no session as a receipt, and a session with no receipt as a session', () => {
    const day = (o: number) => new Date(Date.now() + o * 86400000).toISOString()
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Iker', lastName: 'Importado' }).then((patient: any) => {
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 10',
          sessionsTotal: 10,
          sessionsUsed: 0,
          priceCents: 24500,
          owedCents: 0,
        }).then((purchase: any) => {
          // A Quirocitas-imported visit: a paid receipt with no payment and no
          // session behind it, on a patient who owns a bono.
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, startsAt: day(-9), status: 'completed' })
            .then((imported: any) =>
              cy
                .task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, invoiceNumber: 'QC-V-000123', totalCents: 2450, status: 'paid', appointmentId: imported.id })
                .then((inv: any) => cy.task('db:addInvoiceLine', { accountId: account.accountId, invoiceId: inv.id, description: 'Consulta', priceCents: 2450 })),
            )
            // And a session drawn on another visit that nobody raised a receipt for.
            .then(() => cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, startsAt: day(-2), status: 'completed' }))
            .then((covered: any) =>
              cy.task('db:usePackageSession', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: purchase.id, appointmentId: covered.id, amountCents: 2450 }),
            )
            .then(() => {
              cy.login(account.email, account.password)
              cy.visit(`/patients/${patient.id}?tab=money`)
              cy.contains('[data-cy=ledger-row]', 'Bono').should('exist')

              // Two visits, two rows, each as it always read.
              cy.get('[data-cy=ledger-count]').should('contain.text', '2')
              cy.contains('Bono session').should('not.exist')
              cy.contains('tr', 'QC-V-000123').within(() => {
                cy.contains('Receipt').should('exist')
                cy.get('[data-cy=ledger-amount]').should('contain.text', '24,50')
                cy.contains('Paid').should('exist')
              })
              cy.contains('tr', 'Visit from Bono 10').within(() => {
                cy.get('[data-cy=ledger-amount]').should('have.text', '—')
                cy.get('[data-cy=ledger-paid-with]').should('have.text', 'Bono 10')
                cy.contains('Paid when the bono was bought').should('exist')
              })
              // A session row now names its visit, which is where it is returned.
              cy.contains('tr', 'Visit from Bono 10').click()
              cy.get('[data-cy=ledger-open-visit]').should('have.attr', 'href').and('include', '/calendar?appointment=')

              // By bono: the session under its bono, the imported receipt apart.
              cy.get('[data-cy=ledger-menu]').click()
              cy.get('[data-cy=ledger-view-bono]').click()
              cy.contains('[data-cy=ledger-group]', 'Bono 10').should('contain.text', '1 entry')
              cy.contains('[data-cy=ledger-group]', 'Not on a bono').should('contain.text', '1 entry')
              cy.contains('span', 'Outstanding').should('contain.text', '0,00')
            })
        })
      })
    })
  })
})
