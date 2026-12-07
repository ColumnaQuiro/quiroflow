// The dashboard's collected and pending figures (the Panel's row of figures,
// components/dashboard/PanelFigures.vue; until Dec 2026 the income card),
// filtered to one practitioner.
//
// One practitioner's first month read "2320,00 €, -56% vs previous period"
// — their September against the WHOLE CLINIC's late August, because the
// previous-period total was summed account-wide while the figure above it was
// filtered. They had gone from nothing to 2,320 and the card called it a 56%
// collapse.
//
// "Last 30 days" rather than the default "this week": that preset's previous
// window is the 30 days before it, whatever the date. On a Monday morning
// the default range is a few hours long and its previous window is too, so a
// seeded payment lands outside both and the test passes without testing
// anything.
describe('The dashboard income card', () => {
  it('compares a practitioner against their own previous period, not the clinic', () => {
    cy.seedStaffAccount().then((account) => {
      // The seeded plan covers one practitioner and the owner holds that seat.
      cy.setExtraProfessionals(account.accountId, 1)
      cy.task('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email: `nueva-${Date.now()}@example.test`,
        password: 'Test1234!',
        fullName: 'Nueva Nadia',
        isPractitioner: true,
      }).then((nadia: any) => {
        const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString()

        // Nadia's only money, inside the current window. No appointment and no
        // invoice behind it -- a bono or money on account -- so it is placed by
        // the patient's own practitioner, which is the common case here.
        cy.task('db:createPatient', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          firstName: 'Paula',
          lastName: 'Primera',
          defaultPractitionerId: nadia.teamMemberId,
        }).then((patient: any) => {
          cy.task('db:createPayment', {
            accountId: account.accountId,
            patientId: patient.id,
            amountCents: 232000,
            method: 'card',
            paidAt: daysAgo(3),
          })
        })

        // Somebody else's money, in the PREVIOUS window. This is what the card
        // used to divide by.
        cy.task('db:createPatient', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          firstName: 'Otro',
          lastName: 'Practicante',
          defaultPractitionerId: account.teamMemberId,
        }).then((patient: any) => {
          cy.task('db:createPayment', {
            accountId: account.accountId,
            patientId: patient.id,
            amountCents: 527800,
            method: 'card',
            paidAt: daysAgo(40),
          })
        })

        cy.login(account.email, account.password)
        cy.visit('/dashboard')

        // Plain <select>s. Set after hydration: the choose-what-shows button
        // is enabled only once the page is running, and a value set on the
        // server-rendered control before that would be lost.
        cy.get('[data-cy=dashboard-choose]', { timeout: 20000 }).should('not.be.disabled')
        cy.get('[data-cy=dashboard-period]').select('Last 30 days')
        cy.get('[data-cy=report-practitioner-filter]').select('Nueva Nadia')

        // Her own takings, and nothing else's.
        cy.get('[data-cy=panel-figure-collected]').contains('2320,00 €').should('be.visible')
        // No comparison at all: she has no previous period. It used to read
        // "-56% vs previous period", measured against the 5,278 above.
        cy.get('[data-cy=panel-figure-collected]').should('not.contain.text', ' vs ')
      })
    })
  })

  it("reports what is unpaid on the period's invoices, never a negative", () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Bruna', lastName: 'Bono' }).then((patient: any) => {
        // A bono: EUR 528 collected against no invoice at all, which is most
        // of what this clinic takes. Plus one EUR 44 visit, half paid.
        cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 52800, method: 'card' })
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4400, status: 'unpaid' }).then((invoice: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, invoiceId: invoice.id, amountCents: 2200, method: 'cash' })

          cy.login(account.email, account.password)
          cy.visit('/dashboard')

          // Charged 44, collected 550. The old arithmetic was charged minus
          // collected, so it showed "Outstanding -506.00" -- a debt owed
          // backwards. What is actually unpaid is the other half of the visit.
          cy.contains('22,00 €').should('be.visible')
          cy.contains('€-506.00').should('not.exist')
        })
      })
    })
  })

  it('does not call a settled invoice a debt just because no payment points at it', () => {
    // Outstanding measured every invoice as total minus the payments linked to
    // it, and never looked at whether the invoice was settled. Two whole
    // populations here are settled and will never have a linked payment:
    //
    //   - everything imported from PracticeHub. The ledger importer carries
    //     the invoice across marked paid; the money comes over as unallocated
    //     payments. All 136 of one September's imports had zero linked.
    //   - every bono session's recibo, which the bono already paid for. That
    //     is the model, not a gap in it.
    //
    // Counting those read 7,509 EUR of September debt against 272 EUR really
    // owed, while /billing -- which has always filtered on status -- showed
    // 850 EUR for all of history.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Reci', lastName: 'Bono' }).then((patient: any) => {
        // The recibo for a bono session: settled, nothing linked to it.
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4400, status: 'paid' })
        // And a real debt, so the card is asserted against a figure rather
        // than against zero -- which it would also show if it had stopped
        // counting altogether.
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 5000, status: 'unpaid' })

        cy.login(account.email, account.password)
        cy.visit('/dashboard')

        // Scoped to the figure itself (the Panel's "pending"), so no other
        // amount on the page can answer for it.
        // 94 here would be the settled recibo counted as debt alongside the
        // real one.
        cy.get('[data-test="income-outstanding"]').should('have.text', '50,00 €')
      })
    })
  })
})
