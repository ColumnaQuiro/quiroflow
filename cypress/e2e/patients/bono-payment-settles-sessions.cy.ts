// Paying the rest of a bono pays the sessions already drawn from it.
//
// A session drawn while the bono's money had run out is charged unpaid -- that
// is right, nothing had been paid for it yet. What was wrong is that paying
// the bono afterwards left that charge unpaid for good: the bono read paid in
// full while the patient's Overview kept asking for the money. A family bono
// paid 240 + 240 on 19 Nov 2026 left four session charges (160 EUR) open on
// three records with the family 80 EUR in credit.
// 20261119194013_bono_payment_settles_session_charges.
describe('Paying a bono after sessions were drawn on credit', () => {
  it('settles the session charges the money now covers, and only those', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paga', lastName: 'Despues' }).then((patient: any) => {
        // Three sessions at 40 EUR, 40 paid down: enough for the first.
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 3',
          sessionsTotal: 3,
          sessionsUsed: 0,
          priceCents: 12000,
          owedCents: 12000,
        }).then((pkg: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 4000, method: 'cash', purpose: 'bono', packagePurchaseId: pkg.id })

          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=billing`)
          cy.contains('[data-cy="bono-card"]', 'Bono 3').should('be.visible')

          // First session: the 40 already paid covers it.
          cy.openLogSession()
          cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
          cy.contains('2 of 3 sessions left', { timeout: 15000 }).should('be.visible')

          // Second session: nothing left to cover it, so it is owed. Today
          // already has a visit on the bono, so the dialog picks nothing for
          // itself -- record this one yesterday, "not on the calendar".
          const yesterday = new Date()
          yesterday.setDate(yesterday.getDate() - 1)
          const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
          cy.openLogSession()
          cy.get('[data-cy="log-session-new"]').click()
          cy.get('[data-cy="log-session-date"]').type(`{selectall}${yesterdayStr}`)
          cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
          cy.contains('1 of 3 sessions left', { timeout: 15000 }).should('be.visible')

          cy.task('db:invoicesFor', { patientId: patient.id }).then((invoices: any) => {
            expect(invoices.map((i: any) => i.status), 'first covered, second owed').to.deep.eq(['paid', 'unpaid'])
          })

          // 20 EUR towards the bono is not the 40 the session costs: it stays owed.
          cy.get('[data-cy=bono-collect]').click()
          cy.get(`input[id$="-collectAmount-${pkg.id}"]`).clear().type('20')
          cy.contains('button', 'Record payment').click()
          cy.contains('Recording…').should('not.exist')
          cy.contains('60,00 € owed').scrollIntoView().should('be.visible')

          cy.task('db:invoicesFor', { patientId: patient.id }).then((invoices: any) => {
            expect(invoices.map((i: any) => i.status), 'part of a session pays none of it').to.deep.eq(['paid', 'unpaid'])
          })

          // The rest of the bono: the drawn session is paid for now.
          cy.get('[data-cy=bono-collect]').click()
          cy.contains('button', 'Record payment').click()
          cy.contains('Recording…').should('not.exist')
          cy.get('[data-cy=bono-paid]').scrollIntoView().should('contain', 'Paid on')

          cy.task('db:invoicesFor', { patientId: patient.id }).then((invoices: any) => {
            expect(invoices.map((i: any) => i.status), 'the bono paid in full pays its drawn sessions').to.deep.eq(['paid', 'paid'])
          })

          // And the record's notices stop asking for it, which is where it
          // was seen. The next-visit notice only renders once the summary
          // has loaded.
          cy.visit(`/patients/${patient.id}`)
          cy.get('[data-cy=record-next]', { timeout: 15000 }).should('contain.text', 'No future appointment')
          cy.get('[data-cy=record-unpaid]').should('not.exist')
        })
      })
    })
  })

  // Sessions imported from another system were each rounded to the cent, so a
  // balance can sit 0,05 below zero with every bono paid. That is not a
  // session anybody owes (20261230130000_bono_rounding_is_not_a_debt).
  it('does not leave a session owed over a few cents of rounding', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Cinco', lastName: 'Centimos' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 5, status: 'paid' })
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 3',
          sessionsTotal: 3,
          sessionsUsed: 0,
          priceCents: 12000,
          owedCents: 12000,
        }).then((pkg: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 4000, method: 'cash', purpose: 'bono', packagePurchaseId: pkg.id })

          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=billing`)
          cy.contains('[data-cy="bono-card"]', 'Bono 3').should('be.visible')

          // 39,95 on the account against a 40,00 session.
          cy.openLogSession()
          cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
          cy.contains('2 of 3 sessions left', { timeout: 15000 }).should('be.visible')
          cy.task('db:invoicesFor', { patientId: patient.id }).then((invoices: any) => {
            expect(invoices.map((i: any) => i.status), 'the session is paid').to.deep.eq(['paid', 'paid'])
          })

          // The next one has nothing behind it: owed, until its money arrives.
          const yesterday = new Date()
          yesterday.setDate(yesterday.getDate() - 1)
          const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
          cy.openLogSession()
          cy.get('[data-cy="log-session-new"]').click()
          cy.get('[data-cy="log-session-date"]').type(`{selectall}${yesterdayStr}`)
          cy.get('[data-cy="confirm-dialog-confirm"]').should('not.be.disabled').click()
          cy.contains('1 of 3 sessions left', { timeout: 15000 }).should('be.visible')
          cy.task('db:invoicesFor', { patientId: patient.id }).then((invoices: any) => {
            expect(invoices.filter((i: any) => i.status === 'unpaid'), 'real money missing is still owed').to.have.length(1)
          })

          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 4000, method: 'cash', purpose: 'bono', packagePurchaseId: pkg.id })
          cy.task('db:invoicesFor', { patientId: patient.id }).then((invoices: any) => {
            expect(invoices.map((i: any) => i.status), 'its money settles it, five cents short').to.deep.eq(['paid', 'paid', 'paid'])
          })
        })
      })
    })
  })
})
