// A bono priced by how many plazos it is paid in.
//
// "Bono 10 sesiones" costs 500 EUR paid at once, 2 x 250 EUR, or 3 x 180 EUR
// (540 EUR in all): each option is priced by the clinic, and a split may cost
// more than paying up front. A sale records the option, its total becomes the
// bono's price, each plazo gets its own factura, and a plazo is only a debt
// once the sessions already paid for have been used -- until then it is still
// to come, and Debtors leaves it alone.
describe('Bonos priced by plazos', () => {
  it('lets the clinic price each way of paying a bono in Settings', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 10 sesiones', sessionCount: 10, priceCents: 50000 })
      cy.login(account.email, account.password)
      cy.visit('/settings/packages')
      cy.get('[data-cy="settings-list"][data-ready="true"]', { timeout: 20000 })

      cy.clickUntil('[data-cy="package-row"]:contains("Bono 10 sesiones")', '[data-cy="package-form"]')
      // A new option starts at the price split evenly, and ✓ saves it...
      cy.get('[data-cy="package-option-add"]').click()
      cy.get('[data-cy="package-option-row"]').within(() => {
        cy.get('[data-cy="package-option-installments"]').should('have.value', '2')
        cy.get('[data-cy="package-option-amount"]').should('have.value', '250,00')
        cy.get('[data-cy="package-option-save"]').click()
      })
      cy.get('[data-cy="package-installment-option"]').should('have.length', 1)
      // ...and is priced freely: three plazos costing more than paying at once.
      cy.get('[data-cy="package-option-add"]').click()
      cy.get('[data-cy="package-option-row"]').within(() => {
        cy.get('[data-cy="package-option-installments"]').clear().type('3')
        cy.get('[data-cy="package-option-amount"]').clear().type('180,00')
        cy.get('[data-cy="package-option-total"]').should('contain', '540,00')
        cy.get('[data-cy="package-option-save"]').click()
      })
      cy.get('[data-cy="settings-saved"]').should('exist')

      cy.get('[data-cy="package-installment-option"]').should('have.length', 2).and('contain', '540,00')
      cy.contains('[data-cy="package-row"]', 'Bono 10 sesiones').find('[data-cy="package-note"]').should('contain', 'or in 2 or 3 plazos')
      cy.task('db:selectRows', { table: 'packages', columns: 'price_cents, installment_options', match: { account_id: account.accountId } }).then((rows: any) => {
        expect(rows[0].price_cents).to.eq(50000)
        expect(rows[0].installment_options).to.deep.eq([
          { installments: 2, installment_cents: 25000 },
          { installments: 3, installment_cents: 18000 },
        ])
      })

      // Two options with the same number of plazos are refused, not saved.
      cy.get('[data-cy="package-option-edit"]').eq(1).click()
      cy.get('[data-cy="package-option-row"]').find('[data-cy="package-option-installments"]').clear().type('2')
      cy.get('[data-cy="package-option-save"]').click()
      cy.get('[data-cy="package-option-error"]').should('contain', 'Two options have the same number of plazos')
      cy.task('db:selectRows', { table: 'packages', columns: 'installment_options', match: { account_id: account.accountId } }).its('0.installment_options').should('have.length', 2)
    })
  })

  it('sells under the option chosen, at its price, with a factura for the first plazo', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Tres', lastName: 'Plazos' }).then((patient: any) => {
        cy.task('db:createPackageTemplate', {
          accountId: account.accountId,
          name: 'Bono 10',
          sessionCount: 10,
          priceCents: 50000,
          installmentOptions: [
            { installments: 2, installmentCents: 25000 },
            { installments: 3, installmentCents: 18000 },
          ],
        })

        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=billing`)

        // Amounts are formatted with a non-breaking space before the euro sign,
        // which select() and should('contain') match literally.
        cy.get('[data-cy="sell-package-select"]').should('exist').click()
        cy.contains('[data-cy="sell-package-option"]', 'Bono 10').click()
        cy.get('[data-cy="sell-package-installments"]').select('3 plazos of 180,00\u00a0€ · 540,00\u00a0€')
        // What is taken now is the first plazo, not the whole price.
        cy.contains('label', 'Paid now (€)').parent().find('input').should('have.value', '180.00')
        cy.contains('button', /^Sell$/).click()
        cy.contains('button', 'Selling…').should('not.exist')

        cy.task('db:selectRows', { table: 'package_purchases', columns: 'price_cents, owed_cents, installments, installment_cents', match: { patient_id: patient.id } }).then((rows: any) => {
          expect(rows).to.have.length(1)
          expect(rows[0]).to.deep.eq({ price_cents: 54000, owed_cents: 54000, installments: 3, installment_cents: 18000 })
        })
        cy.task('db:facturasFor', { patientId: patient.id }).then((rows: any) => {
          expect(rows, 'one factura for the one plazo').to.have.length(1)
          expect(rows[0].amount_cents).to.eq(18000)
          expect(rows[0].description).to.contain('plazo 1 de 3: 180,00 € de 540,00 €')
        })

        // Nothing is due until the three sessions the first plazo paid for
        // are used, and the card says when the next one is.
        cy.contains('[data-cy="bono-card"]', 'Bono 10').within(() => {
          cy.get('[data-cy="bono-up-to-date"]').should('be.visible')
          cy.get('[data-cy="bono-owed"]').should('not.exist')
          cy.get('[data-cy="bono-installments"]').should('contain', '1 of 3 plazos paid').and('contain', 'after session 3')
          // Each session is worth the option's total over its sessions.
          cy.contains('worth 540,00 €').should('exist')
        })
      })
    })
  })

  it('owes the next plazo once the sessions paid for are used, and names it on its factura', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Dos', lastName: 'Plazos' }).then((patient: any) => {
        // 2 x 250 on a 10-session bono, the first plazo paid, five sessions used.
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 10',
          sessionsTotal: 10,
          sessionsUsed: 5,
          priceCents: 50000,
          owedCents: 50000,
          installments: 2,
          installmentCents: 25000,
        }).then((bono: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: bono.id, amountCents: 25000, method: 'card', purpose: 'bono' })

          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}?tab=billing`)

          cy.contains('[data-cy="bono-card"]', 'Bono 10').within(() => {
            cy.get('[data-cy="bono-owed"]').should('contain', '250,00\u00a0€')
            cy.contains('button', 'Take payment').click()
            cy.get('input[type="number"]').should('have.value', '250.00')
            cy.contains('button', 'Record payment').click()
            cy.get('[data-cy="bono-owed"]').should('not.exist')
          })
          cy.task('db:facturasFor', { patientId: patient.id }).then((rows: any) => {
            expect(rows).to.have.length(1)
            expect(rows[0].description).to.contain('plazo 2 de 2: 250,00 € de 500,00 €')
          })
        })
      })
    })
  })

  it('lists only the plazos already due on Debtors', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Aun', lastName: 'Novence' }).then((early: any) => {
        cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ya', lastName: 'Vence' }).then((due: any) => {
          // Both on a 2 x 250 bono with the first plazo paid. Two sessions used
          // leaves the second plazo still to come; six makes it due.
          const seed = (patientId: string, sessionsUsed: number) =>
            cy
              .task('db:createPackagePurchase', {
                accountId: account.accountId,
                patientId,
                packageName: 'Bono 10',
                sessionsTotal: 10,
                sessionsUsed,
                priceCents: 50000,
                owedCents: 50000,
                installments: 2,
                installmentCents: 25000,
              })
              .then((bono: any) => cy.task('db:createPayment', { accountId: account.accountId, patientId, packagePurchaseId: bono.id, amountCents: 25000, method: 'cash', purpose: 'bono' }))
          seed(early.id, 2)
          seed(due.id, 6)

          cy.login(account.email, account.password)
          cy.visit('/reports/debtors')

          cy.contains('tr', 'Ya Vence').should('contain', '250,00\u00a0€')
          cy.contains('tr', 'Aun Novence').should('not.exist')
          cy.contains('Total outstanding across 1 purchase(s)').should('exist')
        })
      })
    })
  })

  // "Bono 8 a plazos: 160 € el primer pago y 140 € el segundo" -- plazos that
  // are not all the same amount.
  it('prices plazos of different amounts, sells them and names each by its own amount', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ocho', lastName: 'Desigual' }).then((patient: any) => {
        cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 8', sessionCount: 8, priceCents: 28000 })
        cy.login(account.email, account.password)
        cy.visit('/settings/packages')
        cy.get('[data-cy="settings-list"][data-ready="true"]', { timeout: 20000 })

        cy.clickUntil('[data-cy="package-row"]:contains("Bono 8")', '[data-cy="package-form"]')
        cy.get('[data-cy="package-option-add"]').click()
        cy.get('[data-cy="package-option-row"]').within(() => {
          cy.get('[data-cy="package-option-uneven"]').click()
          cy.get('[data-cy="package-option-amount"]').should('not.exist')
          cy.get('[data-cy="package-option-plazo-amount"]').should('have.length', 2)
          cy.get('[data-cy="package-option-plazo-amount"]').eq(0).clear().type('160,00')
          cy.get('[data-cy="package-option-plazo-amount"]').eq(1).clear().type('140,00')
          cy.get('[data-cy="package-option-total"]').should('contain', '300,00')
          cy.get('[data-cy="package-option-save"]').click()
        })
        cy.get('[data-cy="package-installment-option"]').should('contain', '160,00').and('contain', '140,00').and('contain', '300,00')
        cy.task('db:selectRows', { table: 'packages', columns: 'installment_options', match: { account_id: account.accountId } }).then((rows: any) => {
          expect(rows[0].installment_options).to.deep.eq([{ installments: 2, amounts_cents: [16000, 14000] }])
        })

        cy.visit(`/patients/${patient.id}?tab=billing`)
        cy.get('[data-cy="sell-package-select"]').should('exist').click()
        cy.contains('[data-cy="sell-package-option"]', 'Bono 8').click()
        cy.get('[data-cy="sell-package-installments"]').select('2 plazos: 160,00\u00a0€ + 140,00\u00a0€ · 300,00\u00a0€')
        // What is taken now is the first plazo.
        cy.contains('label', 'Paid now (€)').parent().find('input').should('have.value', '160.00')
        cy.contains('button', /^Sell$/).click()
        cy.contains('button', 'Selling…').should('not.exist')

        cy.task('db:selectRows', {
          table: 'package_purchases',
          columns: 'price_cents, owed_cents, installments, installment_cents, installment_amounts',
          match: { patient_id: patient.id },
        }).then((rows: any) => {
          expect(rows).to.have.length(1)
          expect(rows[0]).to.deep.eq({ price_cents: 30000, owed_cents: 30000, installments: 2, installment_cents: null, installment_amounts: [16000, 14000] })
        })
        cy.task('db:facturasFor', { patientId: patient.id }).then((rows: any) => {
          expect(rows).to.have.length(1)
          expect(rows[0].amount_cents).to.eq(16000)
          expect(rows[0].description).to.contain('plazo 1 de 2')
        })

        // The second plazo is 140, due after four of the eight sessions.
        cy.contains('[data-cy="bono-card"]', 'Bono 8').within(() => {
          cy.get('[data-cy="bono-up-to-date"]').should('be.visible')
          cy.get('[data-cy="bono-installments"]').should('contain', '1 of 2 plazos paid').and('contain', '140,00').and('contain', 'after session 4')
        })
      })
    })
  })
})
