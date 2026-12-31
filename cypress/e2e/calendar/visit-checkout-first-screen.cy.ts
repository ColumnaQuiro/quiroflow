import { SEEDED_PRACTITIONER, assertDayGridShows, dateInputValue, openNewAppointmentPanel, yesterday } from '../../support/calendar'

// The checkout on the appointment panel's first screen (CalendarVisitCheckout):
// open the visit, press one button. Clinics arriving from PracticeHub process
// a visit in two clicks there; here it took the whole stage track and then the
// Cobro tab, and they read that as how it had to be done.
//
// Yesterday, for the reason bono-covered-visit.cy.ts gives: a visit that has
// not happened yet is not offered for charging.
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

describe('Charging a visit from the first screen of its panel', () => {
  it('opens with the bono chosen and takes the session in one press', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30, defaultPriceCents: 5500 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Quima', lastName: 'Quickbono' }).then((patient: any) => {
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 12',
          sessionsTotal: 12,
          sessionsUsed: 8,
          priceCents: 52800,
        }).then((purchase: any) => {
          cy.login(account.email, account.password)
          bookAndOpen('Quima Quickbono', 'Consultation')

          cy.get('[data-cy=appt-sheet]').within(() => {
            // On Resumen, without visiting the Cobro tab.
            cy.get('[data-cy=appt-tab-summary]').should('have.attr', 'aria-selected', 'true')
            cy.get('[data-cy=visit-checkout]').within(() => {
              // The bono, not the walk-in price, is what opens selected.
              cy.get('[data-cy=checkout-bono]').should('have.attr', 'aria-checked', 'true').and('contain.text', 'Bono 12').and('contain.text', '4 left, 3 after this visit')
              cy.get('[data-cy=checkout-money]').should('have.attr', 'aria-checked', 'false')
              cy.get('[data-cy=checkout-process]').should('contain.text', '1 session of Bono 12').click()
            })
            // Charged: the offer goes, and the way back is named for what it does.
            cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')
            cy.get('[data-cy=undo-visit]').should('contain.text', 'Remove bono')
          })

          cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: purchase.id }).then((eff: any) => {
            expect(eff.purchase.sessions_used, 'one session spent').to.eq(9)
            expect(eff.sessions, 'recorded once').to.have.length(1)
            expect(eff.invoices, 'charged once, at the bono rate').to.have.length(1)
            expect(eff.invoices[0].total_cents).to.eq(4400)
            expect(eff.payments, 'no money taken').to.have.length(0)
            expect(eff.appointments[0].status).to.eq('completed')
          })

          // Taken by mistake: undone, the visit is offered again on the spot,
          // with the session back -- not only after closing and reopening it.
          cy.get('[data-cy=undo-visit]').click()
          cy.get('[data-cy=confirm-dialog-confirm]').click()
          // Scrolled to before asking whether it shows: the block comes back
          // at the top of a panel that may have been scrolled down to the
          // undo button, and Cypress calls what is scrolled out not visible.
          cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).scrollIntoView().should('be.visible')
          cy.get('[data-cy=checkout-bono]').should('contain.text', '4 left, 3 after this visit')
        })
      })
    })
  })

  // Their own bono and a family one shared with them: both are offered, the
  // shared one says whose it is, and neither is picked for the front desk --
  // Process waits until someone chooses, then draws from the one chosen.
  it('offers every bono, own and shared, and lets the front desk choose', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30, defaultPriceCents: 5500 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Owner' }).then((owner: any) => {
        cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Dora', lastName: 'Twobonos' }).then((patient: any) => {
          cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 5', sessionsTotal: 5, sessionsUsed: 1, priceCents: 22000 }).then((own: any) => {
            cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId: owner.id, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 2, priceCents: 40000 }).then((family: any) => {
              cy.task('db:sharePackageWith', { accountId: account.accountId, packagePurchaseId: family.id, patientId: patient.id })
              cy.login(account.email, account.password)
              bookAndOpen('Dora Twobonos', 'Consultation')

              cy.get('[data-cy=appt-sheet]').within(() => {
                cy.get('[data-cy=visit-money]').should('contain.text', '2 bonos').and('contain.text', 'choose which one at checkout')
                cy.get('[data-cy=visit-checkout]').within(() => {
                  cy.get('[data-cy=checkout-bono]').should('have.length', 2).each(($b) => expect($b).to.have.attr('aria-checked', 'false'))
                  cy.contains('[data-cy=checkout-bono]', 'Bono 10').should('contain.text', 'Shared by Olga Owner')
                  cy.get('[data-cy=checkout-process]').should('be.disabled').and('contain.text', 'choose a bono')

                  cy.contains('[data-cy=checkout-bono]', 'Bono 10').click().should('have.attr', 'aria-checked', 'true')
                  cy.get('[data-cy=checkout-process]').should('not.be.disabled').and('contain.text', '1 session of Bono 10').click()
                })
                cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')
              })

              cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: family.id }).then((eff: any) => {
                expect(eff.purchase.sessions_used, 'the chosen, shared bono gave the session').to.eq(3)
                expect(eff.sessions).to.have.length(1)
                expect(eff.sessions[0].package_purchase_id).to.eq(family.id)
              })
              cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: own.id }).then((eff: any) => {
                expect(eff.purchase.sessions_used, 'their own bono is untouched').to.eq(1)
              })
            })
          })
        })
      })
    })
  })

  it('charges the price instead when "No bono" is chosen, receipt and payment together', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30, defaultPriceCents: 5500 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nilo', lastName: 'Nobono' }).then((patient: any) => {
        cy.task('db:createPackagePurchase', {
          accountId: account.accountId,
          patientId: patient.id,
          packageName: 'Bono 12',
          sessionsTotal: 12,
          sessionsUsed: 8,
          priceCents: 52800,
        }).then((purchase: any) => {
          cy.login(account.email, account.password)
          bookAndOpen('Nilo Nobono', 'Consultation')

          cy.get('[data-cy=appt-sheet]').within(() => {
            cy.get('[data-cy=visit-checkout]').within(() => {
              cy.get('[data-cy=checkout-money]').click().should('have.attr', 'aria-checked', 'true')
              // Card, not the clinic's first method (cash, as seeded): most
              // visits are paid by card at the desk.
              cy.get('[data-cy=checkout-method]').should('be.visible').and('have.value', 'card')
              // cy.contains: formatEur puts a non-breaking space before the €.
              cy.contains('[data-cy=checkout-process]', 'charge 55,00 €').click()
            })
            cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')
          })

          cy.task('db:paymentsFor', { patientId: patient.id }).then((payments: any) => {
            expect(payments, 'one payment').to.have.length(1)
            expect(payments[0].amount_cents, 'for the whole price').to.eq(5500)
            expect(payments[0].purpose).to.eq('visit')
            expect(payments[0].method, 'taken by card, the method it opened on').to.eq('card')
          })
          cy.task('db:packageSessionEffects', { patientId: patient.id, packagePurchaseId: purchase.id }).then((eff: any) => {
            expect(eff.purchase.sessions_used, 'the bono is untouched').to.eq(8)
            expect(eff.sessions).to.have.length(0)
            expect(eff.invoices.map((i: any) => i.status), 'one receipt, paid').to.deep.eq(['paid'])
            expect(eff.appointments[0].status).to.eq('completed')
          })
        })
      })
    })
  })

  // A deposit paid before the visit -- 50 EUR on account, money with no
  // receipt and no credit row, the shape a booking deposit arrives in -- and a
  // 100 EUR first visit. Credit used to be a method offered only when it
  // covered everything, so the one button charged 100 by card and the deposit
  // stayed where it was. It comes off first now, and only the rest is charged.
  it('takes a deposit on account off first and charges only the rest', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'First visit', durationMinutes: 45, defaultPriceCents: 10000 })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Delia', lastName: 'Deposit' }).then((patient: any) => {
        cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 5000, method: 'transfer', purpose: 'on_account' })
        cy.login(account.email, account.password)
        bookAndOpen('Delia Deposit', 'First visit')

        cy.get('[data-cy=appt-sheet]').within(() => {
          cy.get('[data-cy=visit-checkout]').within(() => {
            cy.get('[data-cy=checkout-money]').should('have.attr', 'aria-checked', 'true')
            // \s: formatEur puts a no-break space before the euro sign.
            cy.get('[data-cy=checkout-use-credit]').invoke('text').should('match', /Use 50,00\s€ from credit on account/)
            cy.get('[data-cy=checkout-use-credit] input').should('be.checked')
            cy.get('[data-cy=checkout-method]').should('have.value', 'card')

            // Unticked, it is the whole price again; ticked, half of it.
            cy.get('[data-cy=checkout-use-credit] input').uncheck()
            cy.get('[data-cy=checkout-process]').invoke('text').should('match', /charge 100,00\s€/)
            cy.get('[data-cy=checkout-use-credit] input').check()
            cy.get('[data-cy=checkout-process]').invoke('text').should('match', /50,00\s€ credit, charge 50,00\s€/)
            cy.get('[data-cy=checkout-process]').click()
          })
          cy.get('[data-cy=visit-checkout]', { timeout: 15000 }).should('not.exist')
        })

        cy.task('db:paymentsFor', { patientId: patient.id }).then((payments: any) => {
          const forVisit = payments.filter((p: any) => p.purpose === 'visit')
          expect(forVisit.map((p: any) => [p.method, p.amount_cents]).sort(), 'the deposit spent, the rest by card').to.deep.eq([
            ['card', 5000],
            ['credit', 5000],
          ])
          expect(new Set(forVisit.map((p: any) => p.invoice_id)).size, 'both on the one receipt').to.eq(1)
        })
        // 100 paid in all, 100 charged: nothing owed and nothing left over.
        cy.task<{ balance_cents: number; outstanding_cents: number }[]>('db:selectRows', {
          table: 'patient_live_balances',
          columns: 'balance_cents, outstanding_cents',
          match: { patient_id: patient.id },
        }).should('deep.equal', [{ balance_cents: 0, outstanding_cents: 0 }])
      })
    })
  })
})
