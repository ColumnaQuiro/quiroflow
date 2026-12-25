// A bono session drawn on a visit before it happens goes back to the bono
// when the visit is cancelled. The calendar's own cancel has done that since
// 20261203080707 (calendar/charge-bono-ahead.cy.ts); these are the
// cancellations nobody at the desk makes. Each one used to leave the visit
// cancelled and the session spent.
import type { StaffAccount } from '../../../cypress/support/commands'

type Row = Record<string, any>

interface Seeded { account: StaffAccount; patientId: string; appointmentId: string; bonoId: string; invoiceId: string }

function inNineDaysAtNoon(): string {
  const d = new Date()
  d.setDate(d.getDate() + 9)
  d.setHours(12, 0, 0, 0)
  return d.toISOString()
}

/** One session of the bono drawn on the visit, with its own charge, as the checkout leaves it. */
function drawSession(account: StaffAccount, patientId: string, appointmentId: string): Cypress.Chainable<Seeded> {
  return cy.task<{ id: string }>('db:createPackagePurchase', { accountId: account.accountId, patientId, packageName: 'Bono 10', sessionsTotal: 10, sessionsUsed: 3, priceCents: 40000 }).then((bono) => {
    cy.task('db:usePackageSession', { accountId: account.accountId, patientId, packagePurchaseId: bono.id, appointmentId, amountCents: 4000 })
    return cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId, appointmentId, totalCents: 4000, status: 'paid' }).then((invoice) => {
      cy.task('db:addInvoiceLine', { accountId: account.accountId, invoiceId: invoice.id, description: 'Bono 10', priceCents: 4000 })
      cy.task('db:updateRows', { table: 'invoice_line_items', values: { package_purchase_id: bono.id }, match: { invoice_id: invoice.id } })
      sessionsUsed(bono.id).should('eq', 4)
      return cy.wrap({ account, patientId, appointmentId, bonoId: bono.id, invoiceId: invoice.id }, { log: false })
    })
  })
}

function seed(): Cypress.Chainable<Seeded> {
  return cy.seedStaffAccount({ comped: true }).then((account) =>
    cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Sergio', lastName: 'Navarro' }).then((patient) =>
      cy
        .task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: inNineDaysAtNoon() })
        .then((appt) => drawSession(account, patient.id, appt.id)),
    ),
  )
}

const sessionsUsed = (bonoId: string) => cy.task<Row[]>('db:selectRows', { table: 'package_purchases', columns: 'sessions_used', match: { id: bonoId } }).its('0.sessions_used')
const sessionRows = (appointmentId: string) => cy.task<Row[]>('db:selectRows', { table: 'package_sessions', columns: 'id', match: { appointment_id: appointmentId } })
const statusOf = (table: string, id: string) => cy.task<Row[]>('db:selectRows', { table, columns: 'status', match: { id } }).its('0.status')

function assertSessionReturned(s: Seeded) {
  statusOf('appointments', s.appointmentId).should('eq', 'cancelled')
  sessionRows(s.appointmentId).should('have.length', 0)
  sessionsUsed(s.bonoId).should('eq', 3)
  statusOf('invoices', s.invoiceId).should('eq', 'void')
}

function apiHeaders(account: StaffAccount) {
  return cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['appointments:read', 'appointments:write'] }).then(({ token }) => ({ Authorization: `Bearer ${token}` }))
}

describe('A visit cancelled by the server gives its bono session back', () => {
  it('cancelled by the patient, from the app or the portal', () => {
    seed().then((s) => {
      const email = `bono-cancel-${Date.now()}@example.test`
      const password = 'valencia2026'
      cy.task('db:givePatientAppLogin', { accountId: s.account.accountId, patientId: s.patientId, email, password })
      cy.task('db:setPatientCancel', { accountId: s.account.accountId, enabled: true })
      cy.task<string>('db:accessTokenFor', { email, password }).then((token) => {
        cy.request({ method: 'POST', url: '/api/portal/appointments/cancel', headers: { Authorization: `Bearer ${token}` }, body: { appointmentId: s.appointmentId } })
          .its('body.cancelled')
          .should('eq', true)
        assertSessionReturned(s)
      })
    })
  })

  it('cancelled with the button on a WhatsApp reminder', () => {
    const phoneNumberId = `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
    const phone = `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Montse', lastName: 'Aguilar' }).then((patient) => {
        cy.task<{ id: string }>('db:seedWhatsappReplyScenario', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, phoneNumberId, phone, confirmationStatus: null }).then((appt) => {
          drawSession(account, patient.id, appt.id).then((s) => {
            cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['whatsapp:webhook'] }).then(({ token }) => {
              cy.request({
                method: 'POST',
                url: '/api/whatsapp/webhook',
                headers: { Authorization: `Bearer ${token}` },
                body: {
                  entry: [{ changes: [{ value: {
                    metadata: { phone_number_id: phoneNumberId },
                    messages: [{ id: `wamid.${Date.now()}${Math.random()}`, from: `34${phone}`, type: 'button', button: { text: 'Cancelar' } }],
                  } }] }],
                },
              })
              assertSessionReturned(s)
            })
          })
        })
      })
    })
  })

  it('cancelled through the public API, by DELETE or by PATCH', () => {
    seed().then((s) => {
      apiHeaders(s.account).then((headers) => {
        cy.request({ method: 'DELETE', url: `/api/public/v1/appointments/${s.appointmentId}`, headers }).its('status').should('eq', 200)
        assertSessionReturned(s)
        // A retry gives nothing back twice.
        cy.request({ method: 'DELETE', url: `/api/public/v1/appointments/${s.appointmentId}`, headers }).its('status').should('eq', 200)
        sessionsUsed(s.bonoId).should('eq', 3)
      })
    })
    seed().then((s) => {
      apiHeaders(s.account).then((headers) => {
        cy.request({ method: 'PATCH', url: `/api/public/v1/appointments/${s.appointmentId}`, headers, body: { status: 'cancelled' } }).its('status').should('eq', 200)
        assertSessionReturned(s)
      })
    })
  })

  it('cancelled by the job that releases an unpaid booking', () => {
    seed().then((s) => {
      cy.task<{ id: string }>('db:createInvoice', { accountId: s.account.accountId, patientId: s.patientId, appointmentId: s.appointmentId, invoiceNumber: `DEP-${Date.now()}`, totalCents: 500, status: 'unpaid' }).then((deposit) => {
        cy.task('db:updateRows', { table: 'appointments', values: { deposit_invoice_id: deposit.id, payment_due_at: new Date(Date.now() - 60_000).toISOString() }, match: { id: s.appointmentId } })
        cy.request({ method: 'POST', url: '/api/automations/handover-reminder-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } }).its('status').should('eq', 200)
        assertSessionReturned(s)
      })
    })
  })

  it('stays cancelled, and keeps the session, when the session’s charge has money on it', () => {
    // What happens to money that came in is a person's decision, so the
    // database refuses -- and that must not undo or fail the cancellation.
    seed().then((s) => {
      cy.task('db:createPayment', { accountId: s.account.accountId, patientId: s.patientId, invoiceId: s.invoiceId, amountCents: 4000, method: 'cash' })
      apiHeaders(s.account).then((headers) => {
        cy.request({ method: 'DELETE', url: `/api/public/v1/appointments/${s.appointmentId}`, headers }).its('status').should('eq', 200)
        statusOf('appointments', s.appointmentId).should('eq', 'cancelled')
        sessionRows(s.appointmentId).should('have.length', 1)
        sessionsUsed(s.bonoId).should('eq', 4)
        statusOf('invoices', s.invoiceId).should('eq', 'paid')
      })
    })
  })
})
