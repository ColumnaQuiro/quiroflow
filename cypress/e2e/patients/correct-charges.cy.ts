// Putting a charge right from where it is seen (Dinero): gift a bono, annul a
// factura with its payment, correct what a factura says, correct what was
// taken for a bono, and swap a bono for another. Each used to take several
// steps in two tabs, in an order nobody could guess. The screen asks one
// question -- what happened to the money -- and the facturas follow from it:
// one never taken is annulled, one given back is rectified, and neither is
// ever edited.

type Row = Record<string, any>

/** A patient with a 12-session bono, 4 used, paid in cash with its factura. */
function withPaidBono(run: (ctx: { account: Row; patient: Row; bono: Row; payment: Row }) => void, last = 'Bono') {
  cy.seedStaffAccount().then((account: Row) => {
    cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: last }).then((patient: any) => {
      cy.task('db:createPackagePurchase', {
        accountId: account.accountId,
        patientId: patient.id,
        packageName: 'Bono 12 sesiones',
        sessionsTotal: 12,
        sessionsUsed: 4,
        priceCents: 48000,
        owedCents: 48000,
      }).then((bono: any) => {
        cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: bono.id, amountCents: 48000, method: 'cash', purpose: 'bono' }).then((payment: any) => {
          cy.task('db:createFactura', { accountId: account.accountId, patientId: patient.id, paymentId: payment.id, number: 'F-2026-0001', kind: 'simplified', description: 'Bono 12 sesiones', amountCents: 48000 }).then(() => {
            cy.login(account.email, account.password)
            run({ account, patient, bono, payment })
          })
        })
      })
    })
  })
}
const facturasOf = (patientId: string) => cy.task<Row[]>('db:facturasFor', { patientId })
const bonoOf = (id: string) => cy.task<Row[]>('db:selectRows', { table: 'package_purchases', columns: 'package_name, price_cents, owed_cents, sessions_total, sessions_used, gifted_at, gift_reason', match: { id } }).then((rows) => rows[0]!)
const openFacturas = () => cy.contains('button', 'Facturas & receipts').click()
const facturaRow = (number: string | RegExp) => cy.contains('[data-cy=factura-row]', number)

describe('Gifting a bono', () => {
  it('takes the payment off and annuls its factura when it was never made', () => {
    withPaidBono(({ account, patient, bono }) => {
      cy.visit(`/patients/${patient.id}?tab=money`)
      cy.openBonoMenu()
      cy.get('[data-cy=bono-gift]').click()
      cy.get('[data-cy=gift-bono-dialog]').within(() => {
        cy.contains('It keeps the 8 sessions left.').should('be.visible')
        cy.get('[data-cy=gift-bono-payment]').should('contain', '480,00').and('contain', 'in cash')
        cy.contains('The payment is removed and factura F-2026-0001 annulled.').should('be.visible')
        cy.get('[data-cy=outcome-not-made]').should('be.checked')
        cy.get('[data-cy=gift-bono-reason]').type('regalo de la clínica')
        cy.get('[data-cy=gift-bono-confirm]').click()
      })
      cy.get('[data-cy=gift-bono-dialog]').should('not.exist')
      cy.get('[data-cy=bono-price]').should('have.text', '0,00\u00a0€')
      cy.get('[data-cy=bono-status]').should('contain', 'Gifted on').and('contain', ' by ')
      cy.contains('8 of 12 sessions left').should('be.visible')
      // It is a gift now: neither given twice nor swapped for a paid one.
      cy.openBonoMenu()
      cy.get('[data-cy=bono-expiry-open]').should('exist')
      cy.get('[data-cy=bono-gift]').should('not.exist')
      cy.get('[data-cy=bono-swap]').should('not.exist')

      cy.task('db:paymentsFor', { patientId: patient.id }).should('have.length', 0)
      bonoOf(bono.id).should('include', { price_cents: 0, sessions_used: 4, sessions_total: 12, gift_reason: 'regalo de la clínica' })
      facturasOf(patient.id).then((rows) => {
        expect(rows, 'the one factura, annulled').to.have.length(1)
        expect(rows[0]!.annulled_at).to.be.a('string')
      })
      cy.task('db:verifyFacturaChain', { accountId: account.accountId }).should('deep.eq', [])

      openFacturas()
      facturaRow('F-2026-0001').find('[data-cy=factura-date]').should('contain', 'Annulled on')
    })
  })

  it('records the refund and rectifies its factura when the money was returned', () => {
    withPaidBono(({ account, patient, bono }) => {
      cy.visit(`/patients/${patient.id}?tab=money`)
      cy.openBonoMenu()
      cy.get('[data-cy=bono-gift]').click()
      cy.get('[data-cy=outcome-refunded]').check()
      // The way it was paid comes chosen; another one can be picked.
      cy.get('[data-cy=refund-method-cash]').should('have.attr', 'aria-pressed', 'true')
      cy.get('[data-cy=refund-method-transfer]').click().should('have.attr', 'aria-pressed', 'true')
      cy.get('[data-cy=gift-bono-confirm]').click()
      cy.get('[data-cy=gift-bono-dialog]').should('not.exist')

      cy.task<Row[]>('db:paymentsFor', { patientId: patient.id }).then((rows) => {
        expect(rows.map((r) => [r.amount_cents, r.method]).sort(), 'in and back out').to.deep.eq([[-48000, 'transfer'], [48000, 'cash']])
      })
      facturasOf(patient.id).then((rows) => {
        expect(rows.map((r) => [r.kind, r.amount_cents, !!r.annulled_at])).to.deep.eq([['simplified', 48000, false], ['rectificativa', -48000, false]])
      })
      bonoOf(bono.id).its('price_cents').should('eq', 0)
      cy.task('db:verifyFacturaChain', { accountId: account.accountId }).should('deep.eq', [])
    })
  })
})

describe('Facturas', () => {
  it('annuls one with its payment, and the bono is owed again', () => {
    withPaidBono(({ patient }) => {
      cy.visit(`/patients/${patient.id}?tab=money`)
      openFacturas()
      facturaRow('F-2026-0001').find('[data-cy=factura-menu]').click()
      cy.get('[data-cy=factura-pdf]').should('have.attr', 'target', '_blank')
      cy.get('[data-cy=factura-annul]').click()
      cy.get('[data-cy=factura-annul-subtitle]').should('contain', 'Bono 12 sesiones, 480,00').and('contain', 'in cash')
      cy.get('[data-cy=outcome-not-made]').should('be.checked')
      cy.get('[data-cy=factura-annul-confirm]').click()
      cy.get('[data-cy=annul-factura-dialog]').should('not.exist')
      facturaRow('F-2026-0001').find('[data-cy=factura-date]').should('contain', 'Annulled on')
      cy.task('db:paymentsFor', { patientId: patient.id }).should('have.length', 0)
      cy.visit(`/patients/${patient.id}?tab=money`)
      cy.get('[data-cy=bono-owed]').should('contain', '480,00')
    })
  })

  it('refunds a visit from its factura, through the same refund as the ledger', () => {
    cy.seedStaffAccount().then((account: Row) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rita', lastName: 'Reembolso' }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4500, status: 'paid' }).then((invoice: any) => {
          cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, invoiceId: invoice.id, amountCents: 4500, method: 'card' }).then((payment: any) => {
            cy.task('db:createFactura', { accountId: account.accountId, patientId: patient.id, paymentId: payment.id, number: 'F-2026-0001', kind: 'simplified', description: 'Sesión de quiropráctica', amountCents: 4500 })
            cy.login(account.email, account.password)
            cy.visit(`/patients/${patient.id}?tab=money`)
            openFacturas()
            facturaRow('F-2026-0001').find('[data-cy=factura-menu]').click()
            cy.get('[data-cy=factura-annul]').click()
            cy.get('[data-cy=outcome-refunded]').check()
            cy.get('[data-cy=refund-method-card]').should('have.attr', 'aria-pressed', 'true')
            cy.get('[data-cy=factura-annul-confirm]').click()
            cy.get('[data-cy=annul-factura-dialog]').should('not.exist')
            facturaRow(/R-/).should('contain', '-45,00')
            cy.task<Row[]>('db:paymentsFor', { patientId: patient.id }).then((rows) => {
              expect(rows.map((r) => r.amount_cents).sort((a, b) => a - b)).to.deep.eq([-4500, 4500])
            })
            // Nothing left to annul on it.
            facturaRow('F-2026-0001').find('[data-cy=factura-menu]').click()
            cy.get('[data-cy=factura-pdf]').should('exist')
            cy.get('[data-cy=factura-annul]').should('not.exist')
          })
        })
      })
    })
  })

  it('corrects who one is for with a rectificativa that replaces it', () => {
    withPaidBono(({ account, patient, payment }) => {
      cy.visit(`/patients/${patient.id}?tab=money`)
      openFacturas()
      facturaRow('F-2026-0001').find('[data-cy=factura-menu]').click()
      cy.get('[data-cy=factura-correct]').click()
      cy.get('[data-cy=correct-factura-dialog]').within(() => {
        cy.get('[data-cy=correct-factura-name]').should('have.value', 'Lucía Bono')
        cy.get('[data-cy=correct-factura-concept]').should('have.value', 'Bono 12 sesiones')
        // Nothing changed is nothing to correct.
        cy.get('[data-cy=correct-factura-confirm]').should('be.disabled')
        cy.get('[data-cy=correct-factura-name]').clear().type('Taller Demo SL')
        cy.get('[data-cy=correct-factura-nif]').clear().type('B12345674')
        cy.get('[data-cy=correct-factura-address]').clear().type('Calle Mayor 1, 28013 Madrid')
        cy.get('[data-cy=correct-factura-confirm]').click()
      })
      cy.get('[data-cy=correct-factura-dialog]').should('not.exist')
      facturaRow('F-2026-0001').within(() => {
        cy.get('[data-cy=factura-date]').should('contain', 'Rectified on')
        cy.get('[data-cy=factura-note]').should('contain', 'Replaced by R-')
        cy.get('[data-cy=factura-amount]').should('have.class', 'line-through')
      })
      facturaRow('In the name of Taller Demo SL').should('contain', '480,00')

      facturasOf(patient.id).then((rows) => {
        expect(rows).to.have.length(2)
        const [original, rect] = rows as [Row, Row]
        expect(original.payment_id, 'the payment does not move').to.eq(payment.id)
        expect(original.annulled_at).to.eq(null)
        expect(rect.rectifies_factura_id).to.eq(original.id)
        expect(rect.amount_cents, 'the whole amount, because it replaces it').to.eq(48000)
        cy.request({ url: `/api/facturas/${rect.id}/pdf`, encoding: 'binary' }).then((res) => {
          cy.task<string[]>('pdf:text', { binary: res.body }).then((texts) => {
            const text = texts.join(' ')
            expect(text).to.contain('Taller Demo SL').and.to.contain('B12345674').and.to.contain('F-2026-0001')
          })
        })
      })
      cy.task('db:verifyFacturaChain', { accountId: account.accountId }).should('deep.eq', [])
    })
  })
})

describe('Correcting what was taken for a bono', () => {
  const correct = (patientId: string, choice: string) => {
    cy.visit(`/patients/${patientId}?tab=money`)
    cy.contains('[data-cy=ledger-row]', '480,00').first().click()
    cy.get('[data-cy=payment-correct-amount]', { timeout: 10000 }).should('exist').click()
    cy.get('[data-cy=payment-amount-modal]').within(() => {
      cy.contains('Bono 12 sesiones. 480,00').should('be.visible')
      cy.get('[data-cy=payment-amount-input]').clear().type('420')
      cy.get('[data-cy=payment-amount-missing]').should('contain', '60,00')
      cy.get('[data-cy=payment-amount-rectificativa]').should('contain', '−60,00')
      cy.get(`[data-cy=${choice}]`).check()
      cy.get('[data-cy=payment-amount-save]').click()
    })
    cy.contains('rectifying factura R-').should('be.visible')
  }
  it('lowers the price when the bono cost less', () => {
    withPaidBono(({ patient, bono }) => {
      correct(patient.id, 'payment-amount-bono-price')
      bonoOf(bono.id).should('include', { price_cents: 42000 })
      cy.get('[data-cy=bono-price]').should('contain', '420,00')
      cy.get('[data-cy=bono-owed]').should('not.exist')
    })
  })
  it('leaves the rest owed when it is still to be paid', () => {
    withPaidBono(({ patient, bono }) => {
      correct(patient.id, 'payment-amount-bono-owed')
      bonoOf(bono.id).should('include', { price_cents: 48000 })
      cy.get('[data-cy=bono-owed]').should('contain', '60,00')
    })
  })
})

describe('Swapping a bono for another', () => {
  it('carries the sessions and the payment over, and refunds what is left', () => {
    withPaidBono(({ account, patient, bono }) => {
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 10 sesiones', sessionCount: 10, priceCents: 42000 })
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 3 sesiones', sessionCount: 3, priceCents: 15000 })
      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 20 sesiones', sessionCount: 20, priceCents: 70000 })
      cy.visit(`/patients/${patient.id}?tab=money`)
      cy.openBonoMenu()
      cy.get('[data-cy=bono-swap]').click()
      cy.get('[data-cy=swap-bono-dialog]').within(() => {
        // Four are used, so a bono of three does not fit.
        cy.get('[data-cy=swap-bono-select]').select('Bono 3 sesiones, 150,00\u00a0€')
        cy.contains('fewer sessions than have already been used').should('be.visible')
        cy.get('[data-cy=swap-bono-confirm]').should('be.disabled')
        // Dearer: the difference is owed, and there is nothing to choose.
        cy.get('[data-cy=swap-bono-select]').select('Bono 20 sesiones, 700,00\u00a0€')
        cy.get('[data-cy=swap-bono-summary]').should('contain', '220,00').and('contain', 'still to be paid')
        cy.get('input[type=radio]').should('not.exist')
        cy.get('[data-cy=swap-bono-select]').select('Bono 10 sesiones, 420,00\u00a0€')
        cy.get('[data-cy=swap-bono-summary]').should('contain', 'The 4 sessions used and the 480,00').and('contain', 'is left over')
        cy.get('[data-cy=swap-leftover-credit]').should('be.checked')
        cy.get('[data-cy=swap-leftover-refund]').check()
        cy.get('[data-cy=refund-method-cash]').should('have.attr', 'aria-pressed', 'true')
        cy.get('[data-cy=swap-bono-confirm]').click()
      })
      cy.get('[data-cy=swap-bono-dialog]').should('not.exist')
      cy.contains('[data-cy=bono-card]', 'Bono 10 sesiones').should('contain', '6 of 10 sessions left')
      bonoOf(bono.id).should('include', { package_name: 'Bono 10 sesiones', price_cents: 42000, sessions_total: 10, sessions_used: 4 })
      facturasOf(patient.id).then((rows) => {
        expect(rows.map((r) => r.amount_cents)).to.deep.eq([48000, -6000])
      })
    })
  })
})
