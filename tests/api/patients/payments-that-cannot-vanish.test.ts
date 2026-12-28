// What the database refuses to forget about a payment, whatever the screen
// offers (20261228160000_payments_that_cannot_vanish.sql).
//
// An autopay instalment that carried only its Stripe invoice was taken for
// money recorded by hand: it could be rewritten or deleted. A payment already
// refunded could be deleted from under its refund. And a bono deleted with its
// payments left its visits as paid with nothing paying for them.
interface Refusal { changed: number; error: string | null }

describe('Payments that cannot vanish', () => {
  it('keeps what a processor charged and what was refunded, and lets an ordinary payment go', () => {
    cy.seedStaffAccount().then((account: any) => {
      const asStaff = (op: 'update' | 'delete', id: string, values?: Record<string, unknown>) =>
        cy.task<Refusal>('db:settingsWriteAsStaff', { email: account.email, password: account.password, table: 'payments', op, values, match: { id } })
      const row = { account_id: account.accountId, amount_cents: 4000, method: 'card', purpose: 'visit' }

      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Prueba', lastName: 'Pagos' }).then((patient: any) => {
        cy.task('db:insertRows', { table: 'payments', rows: [{ ...row, patient_id: patient.id, stripe_invoice_id: `in_${patient.id}` }] })
        cy.task('db:selectRows', { table: 'payments', columns: 'id', match: { patient_id: patient.id } }).then((rows: any) => {
          const autopay = rows[0].id
          asStaff('update', autopay, { amount_cents: 100 }).then((r) => expect(r.error).to.contain('payment processor'))
          asStaff('update', autopay, { method: 'cash' }).then((r) => expect(r.error).to.contain('payment processor'))
          asStaff('delete', autopay).then((r) => expect(r.error).to.contain('payment processor'))
        })

        cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 4000, method: 'cash' }).then((payment: any) => {
          cy.task('db:insertRows', {
            table: 'invoices',
            rows: [{ account_id: account.accountId, patient_id: patient.id, invoice_number: 'REF-T1', status: 'paid', total_cents: -1000, is_refund: true, refunds_payment_id: payment.id }],
          })
          asStaff('delete', payment.id).then((r) => expect(r.error).to.contain('already been refunded'))
        })

        cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 4000, method: 'cash' }).then((payment: any) => {
          asStaff('delete', payment.id).then((r) => expect(r).to.deep.eq({ changed: 1, error: null }))
        })
      })
    })
  })

  it('owes a bono’s visits again when the bono goes with its payments, and not when they stay', () => {
    cy.seedStaffAccount().then((account: any) => {
      for (const [choice, status] of [['delete', 'unpaid'], ['keep', 'paid']]) {
        cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Prueba', lastName: choice }).then((patient: any) => {
          cy.task('db:createPackagePurchase', { accountId: account.accountId, patientId: patient.id, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 1, priceCents: 30000 }).then((bono: any) => {
            cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, packagePurchaseId: bono.id, purpose: 'bono', amountCents: 30000, method: 'cash' })
            cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 3000, status: 'paid' }).then((invoice: any) => {
              cy.task('db:insertRows', {
                table: 'invoice_line_items',
                rows: [{ account_id: account.accountId, invoice_id: invoice.id, description: 'Bono 10', quantity: 1, price_cents: 3000, package_purchase_id: bono.id }],
              })
              cy.task('db:rpcAsStaff', { email: account.email, password: account.password, fn: 'void_bono', args: { p_package_purchase_id: bono.id, p_payments: choice } }).then((r: any) => {
                expect(r.error).to.eq(null)
              })
              cy.task('db:invoiceById', { invoiceId: invoice.id }).its('status').should('eq', status)
            })
          })
        })
      }
    })
  })
})
