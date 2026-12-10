import { weekdayKeyOf } from '../../../utils/bookingSlots'
import { clinicDateOf, wallClockToUtc } from '../../../utils/clinicClock'

// The deposit that releases the slot (20261210062226_deposit_releases_the_slot.sql,
// server/utils/depositRelease.ts).
//
// A type that takes payment when booked online, and gives the patient a time
// to pay it, leaves a deadline on the visit. The 15-minute job
// (handover-reminder-cron) cancels a visit still unpaid at its deadline, as
// 'unpaid', and voids its invoice so the ledger shows no debt; a visit paid in
// time keeps its place and loses the deadline.
//
// The booking is made the way the page makes it (create_public_booking, as
// anon); the deadline is moved into the past rather than waited for.
const MADRID = 'Europe/Madrid'

function nextDay(day: string, fromDays = 2): string {
  for (let n = fromDays; n < fromDays + 8; n++) {
    const date = clinicDateOf(new Date(Date.now() + n * 86400000), MADRID)
    if (weekdayKeyOf(date) === day) return date
  }
  throw new Error(`no ${day} ahead`)
}
const at = (date: string, hhmm: string) => new Date(wallClockToUtc(date, hhmm, MADRID)).toISOString()
const cron = () => cy.request({ method: 'POST', url: '/api/automations/handover-reminder-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })

interface Visit { status: string; cancellation_reason: string | null; payment_due_at: string | null; deposit_invoice_id: string | null; confirmation_status: string | null }
const visitOf = (id: string) =>
  cy.task<Visit[]>('db:selectRows', { table: 'appointments', columns: 'status, cancellation_reason, payment_due_at, deposit_invoice_id, confirmation_status', match: { id } }).its('0')
const invoiceStatus = (id: string) => cy.task<{ status: string }[]>('db:selectRows', { table: 'invoices', columns: 'status', match: { id } }).its('0.status')

describe('A deposit not paid in time releases the slot', () => {
  let stamp = 0
  function publicBooking(account: any, typeId: string, startsAt: string) {
    stamp += 1
    return cy.task<{ error: string | null; data: any }>('db:callPublicBookingAsAnon', {
      p_account_slug: account.accountSlug,
      p_clinic_id: account.clinicId,
      p_team_member_id: account.teamMemberId,
      p_appointment_type_id: typeId,
      p_starts_at: startsAt,
      p_first_name: 'Reserva',
      p_last_name: 'Online',
      p_email: `deposit-${Date.now()}-${stamp}@example.test`,
      p_phone: '600111222',
      p_country_code: 'ES',
      p_note: '',
    })
  }

  beforeEach(() => {
    cy.seedStaffAccount().as('acct')
    cy.get('@acct').then((account: any) => {
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId })
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', durationMinutes: 30, defaultPriceCents: 4000, onlineBookingEnabled: true }).then((type) => {
        cy.task('db:setAppointmentTypeBookingRules', { id: type.id, paymentRequired: true, depositCents: 500 })
        cy.task('db:updateRows', { table: 'appointment_types', values: { deposit_hours_to_pay: 24, deposit_reminder_hours: 6 }, match: { id: type.id } })
        cy.wrap(type).as('type')
      })
    })
  })

  it('cancels an unpaid online booking at its deadline, as unpaid, and voids its invoice', () => {
    cy.get('@acct').then((account: any) => {
      cy.get('@type').then((type: any) => {
        publicBooking(account, type.id, at(nextDay('mon', 3), '10:00')).then((r) => {
          expect(r.error).to.eq(null)
          const appointmentId = r.data.appointment_id as string
          // The booking started the clock: a day to pay, on the booking's own invoice.
          visitOf(appointmentId).then((visit) => {
            expect(visit.status).to.eq('booked')
            expect(visit.deposit_invoice_id).to.eq(r.data.invoice_id)
            expect(Date.parse(visit.payment_due_at!)).to.be.closeTo(Date.now() + 24 * 3600_000, 10 * 60_000)
          })

          // Not due yet: the job leaves it be.
          cron().its('status').should('eq', 200)
          visitOf(appointmentId).its('status').should('eq', 'booked')

          cy.task('db:updateRows', { table: 'appointments', values: { payment_due_at: new Date(Date.now() - 60_000).toISOString() }, match: { id: appointmentId } })
          cron().then((res) => {
            expect(res.status).to.eq(200)
            const outcome = (res.body.deposits as { id: string; outcome: string }[]).find((d) => d.id === appointmentId)?.outcome
            expect(outcome, 'what the job did with it').to.match(/^released/)
          })
          visitOf(appointmentId).then((visit) => {
            expect(visit.status).to.eq('cancelled')
            expect(visit.cancellation_reason).to.eq('unpaid')
            expect(visit.payment_due_at).to.eq(null)
          })
          invoiceStatus(r.data.invoice_id).should('eq', 'void')

          // Released once: the next tick has nothing left to do with it.
          cron().then((res) => {
            expect((res.body.deposits as { id: string }[]).map((d) => d.id)).not.to.include(appointmentId)
          })
        })
      })
    })
  })

  it('keeps a visit paid before its deadline, and lifts the deadline', () => {
    cy.get('@acct').then((account: any) => {
      cy.get('@type').then((type: any) => {
        publicBooking(account, type.id, at(nextDay('tue', 3), '11:00')).then((r) => {
          expect(r.error).to.eq(null)
          const appointmentId = r.data.appointment_id as string
          cy.task<{ patient_id: string }[]>('db:selectRows', { table: 'appointments', columns: 'patient_id', match: { id: appointmentId } }).its('0.patient_id').then((patientId) => {
            cy.task('db:insertRows', { table: 'payments', rows: [{ account_id: account.accountId, patient_id: patientId, invoice_id: r.data.invoice_id, amount_cents: 500, method: 'card' }] })
          })
          // Paid, then the deadline passes: paid wins.
          cy.task('db:updateRows', { table: 'appointments', values: { payment_due_at: new Date(Date.now() - 60_000).toISOString() }, match: { id: appointmentId } })
          cron().its('status').should('eq', 200)
          visitOf(appointmentId).then((visit) => {
            expect(visit.status).to.eq('booked')
            expect(visit.cancellation_reason).to.eq(null)
            expect(visit.payment_due_at).to.eq(null)
            expect(visit.confirmation_status).to.eq('confirmed')
          })
        })
      })
    })
  })

  it('starts no clock for a type that does not release', () => {
    cy.get('@acct').then((account: any) => {
      cy.get('@type').then((type: any) => {
        cy.task('db:updateRows', { table: 'appointment_types', values: { deposit_hours_to_pay: null }, match: { id: type.id } })
        publicBooking(account, type.id, at(nextDay('wed', 3), '12:00')).then((r) => {
          expect(r.error).to.eq(null)
          visitOf(r.data.appointment_id).its('payment_due_at').should('eq', null)
        })
      })
    })
  })
})
