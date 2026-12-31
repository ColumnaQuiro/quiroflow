// The record leads with what needs doing, not with an address.
//
// It used to open with four counters and then the fourteen-field
// administrative record. Those answer "who is this on paper" -- a question
// asked while correcting a typo or chasing an insurer, not one anyone has
// four minutes before a patient walks in. Since 11 Dec 2026 what needs doing
// is the left column's Avisos, on every tab; the record is behind one button.
describe('The patient record', () => {
  it('leads with what needs attention, and the action that clears it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Aurora',
        lastName: 'Pendiente',
      }).then((patient: any) => {
        cy.task('db:createInvoice', {
          accountId: account.accountId,
          patientId: patient.id,
          invoiceNumber: 'INV-OV-1',
          totalCents: 8800,
          status: 'unpaid',
        })

        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        // The sentence names the thing and its date, and carries one action.
        cy.get('[data-cy=record-unpaid]', { timeout: 20000 }).should('contain', '88,00')
        cy.get('[data-cy=record-unpaid]').contains('button', 'Collect').click()
        cy.url().should('include', 'tab=money')
      })
    })
  })

  it('says nothing is owed when nothing is, and that no visit is booked', () => {
    // No "all clear" line for money: a permanently-present one trains people
    // to skip the top of the column, which is exactly where the things that
    // DO need attention appear. A missing next visit is itself a notice.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Tranquila',
        lastName: 'Sinnada',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)
        cy.get('[data-cy=record-next]', { timeout: 20000 }).should('contain', 'No future appointment')
        cy.get('[data-cy=record-unpaid]').should('not.exist')
      })
    })
  })

  it('shows no KPI strip, because those figures now live where they belong', () => {
    // One home per fact. The balance is one line of the left column and
    // Money; the visit counters are Appointments.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Sinkpis',
        lastName: 'Resumen',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)
        cy.get('[data-cy=record-next]', { timeout: 20000 }).should('be.visible')

        for (const gone of ['Visits, last 12 months', 'Attendance', 'Show rate', 'Lifetime value']) {
          cy.contains(gone).should('not.exist')
        }
      })
    })
  })

  it('keeps the full record one button away, and still saves it', () => {
    // The riskiest part of this change: a fourteen-field form was lifted out
    // of the page into a dialog. If it saves, it survived the move.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Ficha',
        lastName: 'Completa',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        cy.get('button[aria-label="Edit all details"]').click()
        cy.get('[data-cy=patient-details-more]').click()
        cy.get('[role="dialog"]').should('be.visible')

        // A field that is NOT among the six on the summary card, so this
        // proves the dialog carries the whole record.
        cy.get('[role="dialog"]').contains('label', 'Occupation').parent().find('input').clear().type('Carpintera')
        cy.get('[role="dialog"]').contains('button', 'Save').click()

        cy.contains('Patient saved').should('be.visible')
        cy.get('[role="dialog"]').should('not.exist')

        // And it really reached the database, not just the screen.
        cy.visit(`/patients/${patient.id}`)
        cy.get('button[aria-label="Edit all details"]').click()
        cy.get('[data-cy=patient-details-more]').click()
        cy.get('[role="dialog"]').contains('label', 'Occupation').parent().find('input').should('have.value', 'Carpintera')
      })
    })
  })
})
