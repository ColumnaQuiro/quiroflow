// "Reserva una cita" automations for a booking nobody at the clinic made.
//
// The calendar raises appointment.booked from the browser after the desk saves
// a visit, and nothing else raised it: a clinic's "Bienvenida a primera visita"
// (health form, address, what to bring) reached every first visit booked by
// phone and none booked online (Dec 2026). Now the doors that book without
// staff fire it too, once per booking, under the same claim as the patient's
// automatic confirmation.
//
// Asserted through dry run, as growth-automation-fire.cy.ts does: the step runs
// everything but the provider call and records what would have gone out.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

interface WhatsAppRow {
  status: string
  template_name: string
  appointment_id: string | null
}

const randomPhone = () => `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const inDays = (days: number) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString()
const minutesAgo = (m: number) => new Date(Date.now() - m * 60 * 1000).toISOString()

describe('Online bookings fire the clinic\'s "Reserva una cita" automations', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.task('db:createAutomationRule', {
        accountId: account.accountId,
        name: 'Bienvenida a primera visita',
        dryRun: true,
        triggerEvent: 'appointment.booked',
        actions: [{ type: 'whatsapp_template', config: { template_name: 'primera_visita_bienvenida', template_language: 'es' } }],
      })
    })
  })

  function patient() {
    return cy.task<{ id: string }>('auto:patient', {
      accountId: account.accountId,
      clinicId: account.clinicId,
      firstName: 'Ana',
      lastName: 'Prueba',
      email: `ana.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.test`,
      phone: randomPhone(),
    })
  }

  function onlineBooking(patientId: string, createdAt?: string) {
    return cy.task<{ id: string }>('db:createAppointment', {
      accountId: account.accountId,
      clinicId: account.clinicId,
      patientId,
      startsAt: inDays(3),
      source: 'online',
      ...(createdAt ? { createdAt } : {}),
    })
  }

  const welcomesTo = (patientId: string) =>
    cy.task<WhatsAppRow[]>('auto:whatsappFor', { patientId }).then((rows) => rows.filter((r) => r.template_name === 'primera_visita_bienvenida'))

  it('fires once from the booking page, however many times the page asks', () => {
    patient().then((p) =>
      onlineBooking(p.id).then((appt) => {
        cy.task<{ slug: string }[]>('db:selectRows', { table: 'accounts', columns: 'slug', match: { id: account.accountId } }).then((rows) => {
          const confirm = () => cy.request({ method: 'POST', url: '/api/public-booking/send-confirmation', body: { accountSlug: rows[0]!.slug, appointmentId: appt.id } })
          confirm()
          confirm()
        })
        welcomesTo(p.id).then((rows) => {
          expect(rows).to.have.length(1)
          expect(rows[0]!.status).to.eq('would_send')
          expect(rows[0]!.appointment_id).to.eq(appt.id)
        })
      }),
    )
  })

  it('fires from the reminders cron for a booking the page never confirmed', () => {
    patient().then((p) =>
      onlineBooking(p.id, minutesAgo(5)).then((appt) => {
        const runCron = () => cy.request({ method: 'POST', url: '/api/automations/appointment-reminders-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
        runCron()
        runCron()
        welcomesTo(p.id).then((rows) => {
          expect(rows).to.have.length(1)
          expect(rows[0]!.appointment_id).to.eq(appt.id)
        })
      }),
    )
  })
})
