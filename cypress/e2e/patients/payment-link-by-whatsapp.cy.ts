// The payment link, one of the ways to pay in Take payment, in a patient's Money tab: the
// WhatsApp already written, or the link on its own to copy.
//
// Sends go to the local Graph stub (db:startMetaGraphStub): nothing here
// reaches Meta or a real phone. Opening the link needs the clinic's Stripe,
// which CI does not have, so the page behind it is not opened.

interface Account {
  email: string
  password: string
  accountId: string
  clinicId: string
}

const TEMPLATE = 'enlace_de_pago_o_tarjeta'
const BODY = 'Hola {{1}}, te escribimos de Clínica Prueba. Con este enlace seguro puedes {{2}}: {{3}}\nSi tienes cualquier duda, responde a este mensaje.'
const approved = [{ name: TEMPLATE, language: 'es', status: 'APPROVED', body: BODY }]
const localNumber = () => `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`

function connect(account: Account) {
  cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: `waba-${Date.now()}` })
  cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'wa-test-token' })
}

function owing(account: Account, phone?: string) {
  return cy
    .task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marta', lastName: 'Prueba', phone })
    .then((patient) =>
      cy
        .task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, invoiceNumber: 'INV-2041', totalCents: 4500, status: 'unpaid' })
        .then((first) => cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, invoiceNumber: 'INV-2042', totalCents: 2000, status: 'unpaid' }).then((second) => cy.wrap({ patientId: patient.id, first: first.id, second: second.id }))),
    )
}

const tokenOf = (invoiceId: string) => cy.task<{ pay_token: string }[]>('db:selectRows', { table: 'invoices', columns: 'pay_token', match: { id: invoiceId } }).its('0.pay_token')

describe('A payment link by WhatsApp', () => {
  let account: Account

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as Account
    })
  })
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('shows the message for the chosen receipt and sends exactly that', () => {
    cy.task('db:startMetaGraphStub', { templates: approved })
    connect(account)
    owing(account, localNumber()).then(({ patientId, second }) => {
      cy.login(account.email, account.password)

      // Not offered where the clinic takes no cards.
      cy.visit(`/patients/${patientId}?tab=money`)
      cy.get('[data-cy="owed-receipt"]').should('contain', 'and 1 more')
      cy.get('[data-cy="charge-open"]').click()
      cy.get('[data-cy="charge-method-cash"]').should('exist')
      cy.get('[data-cy="charge-method-link"]').should('not.exist')

      cy.task('db:setStripePublishableKey', { accountId: account.accountId, key: 'pk_test_payment_link' })
      cy.reload()
      cy.get('[data-cy="charge-open"]').click()
      cy.get('[data-cy="charge-receipt"]').should('have.length', 2)
      cy.get('[data-cy="charge-method-link"]').click()
      // It opens on the latest one.
      cy.get('[data-cy="send-message"]').should('contain', 'pagar el recibo INV-2042, 20,00')
      cy.contains('[data-cy="charge-sheet"] label', 'INV-2041').click()
      cy.get('[data-cy="send-message"]').should('contain', 'pagar el recibo INV-2041, 45,00')
      cy.contains('[data-cy="charge-sheet"] label', 'INV-2042').click()
      cy.get('[data-cy="send-message"]').should('contain', 'Hola Marta').and('contain', 'pagar el recibo INV-2042, 20,00').and('contain', '/api/pay/')

      cy.get('[data-cy="send-submit"]').click()
      cy.get('[data-cy="charge-sheet"]').should('not.exist')
      cy.contains('Sent by WhatsApp').should('be.visible')

      tokenOf(second).then((token) => {
        cy.task<any[]>('db:metaGraphStubSends').then((sends) => {
          expect(sends).to.have.length(1)
          expect(sends[0].template.name).to.eq(TEMPLATE)
          const values = sends[0].template.components.find((c: any) => c.type === 'body').parameters.map((p: any) => p.text)
          expect(values).to.have.length(3)
          expect(values[0]).to.eq('Marta')
          expect(values[1]).to.contain('INV-2042')
          expect(values[2]).to.match(new RegExp(`/api/pay/${token}$`))
        })
        cy.task<any[]>('db:selectRows', { table: 'whatsapp_messages', columns: 'template_name, direction, body_preview', match: { patient_id: patientId } }).then((rows) => {
          expect(rows).to.have.length(1)
          expect(rows[0].direction).to.eq('outbound')
          expect(rows[0].body_preview).to.contain(token)
        })
      })
    })
  })

  it('offers only the link while the message is not approved', () => {
    cy.task('db:startMetaGraphStub', { templates: [{ ...approved[0]!, status: 'PENDING' }] })
    connect(account)
    cy.task('db:setStripePublishableKey', { accountId: account.accountId, key: 'pk_test_payment_link' })
    owing(account, localNumber()).then(({ patientId, second }) => {
      cy.login(account.email, account.password)
      cy.visit(`/patients/${patientId}?tab=money`, {
        onBeforeLoad(win) {
          cy.stub(win.navigator.clipboard, 'writeText').as('copied').resolves()
        },
      })
      cy.get('[data-cy="charge-open"]').click()
      cy.get('[data-cy="charge-method-link"]').click()
      cy.get('[data-cy="payment-link"]').should('contain', 'has not approved')
      cy.get('[data-cy="send-submit"]').should('not.exist')
      cy.get('[data-cy="send-copy"]').click()
      cy.contains('Link copied').should('be.visible')
      tokenOf(second).then((token) => {
        cy.get('@copied').its('firstCall.args.0').should('match', new RegExp(`/api/pay/${token}$`))
      })
      cy.task<any[]>('db:metaGraphStubSends').should('have.length', 0)

      // The server says the same to a request made without the dialog.
      cy.request({ method: 'POST', url: `/api/invoices/${second}/send-payment-link`, failOnStatusCode: false }).its('status').should('eq', 400)
    })
  })

  it('says which visit the receipt is for, on the clinic’s calendar', () => {
    cy.task('db:startMetaGraphStub', { templates: approved })
    connect(account)
    cy.task('db:setStripePublishableKey', { accountId: account.accountId, key: 'pk_test_payment_link' })
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Prueba', phone: localNumber() }).then((patient) => {
      cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, startsAt: '2026-03-10T10:00:00Z' }).then((visit) => {
        cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, appointmentId: visit.id, totalCents: 4500, status: 'unpaid' }).then((invoice) => {
          cy.login(account.email, account.password)
          cy.request({ method: 'POST', url: `/api/invoices/${invoice.id}/payment-link` }).its('body.text').should('contain', 'puedes pagar tu visita del 10 de marzo, 45,00')
        })
      })
    })
  })

  it('does not make a link for another clinic’s receipt', () => {
    cy.seedStaffAccount().then((seeded) => {
      owing(seeded as Account).then(({ first }) => {
        cy.login(account.email, account.password)
        for (const route of ['payment-link', 'send-payment-link']) {
          cy.request({ method: 'POST', url: `/api/invoices/${first}/${route}`, failOnStatusCode: false }).its('status').should('eq', 404)
        }
      })
    })
  })
})
