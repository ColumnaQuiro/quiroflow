// A WhatsApp step that cannot go by WhatsApp sends its email instead
// ("Si no se puede por WhatsApp: Enviarlo por email").
//
// The email goes through every gate an email step has -- the marketing
// consent for email above all -- and is attributed to the WhatsApp step, so
// People shows "Enviado por email (sin WhatsApp)" on it. Sends are asserted
// through test mode, as in growth-automation-engine: CI has no Resend key,
// and a dry run is recorded exactly where a real send is.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

interface EmailRow {
  dry_run: boolean
  rule_id: string | null
  patient_id: string | null
  recipient_email: string
  subject: string | null
}

interface WhatsAppRow {
  status: string
  template_name: string
}

interface Run {
  id: string
  status: string
}

interface RunEvent {
  outcome: string
  detail: string | null
}

const randomPhone = () => `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`

describe('WhatsApp step: by email when it cannot go by WhatsApp', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
      cy.login(account.email, account.password)
    })
  })

  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  const fallbackEmail = {
    subject: 'Hola {{first_name}}, te escribimos por email',
    design: { version: 1, blocks: [{ id: 'b1', type: 'text', html: '<p>Hace {{time_since_last_visit}} que no te vemos.</p>' }] },
  }
  const whatsapp = (fallback: 'email' | null) => ({
    type: 'whatsapp_template',
    config: { template_name: 'revision', template_language: 'es', fallback, fallback_email: fallbackEmail },
  })

  function rule(opts: { fallback: 'email' | null; isMarketing?: boolean }) {
    return cy.task<{ id: string }>('auto:createFlowRule', {
      accountId: account.accountId,
      triggerEvent: 'appointment.completed',
      isMarketing: opts.isMarketing ?? false,
      dryRun: true,
      // A wait after it makes this a rule the engine runs step by step, which
      // is what keeps a history of what each step did.
      steps: [whatsapp(opts.fallback), { type: 'delay', config: { delay_minutes: 1440 } }],
    })
  }

  function patient(extra: Record<string, unknown>) {
    return cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Irene', lastName: 'Sinmovil', ...extra })
  }

  function fireFor(patientId: string) {
    return cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId, startsAt: new Date().toISOString() }).then((appt) =>
      cy.request({ method: 'POST', url: '/api/automations/fire', body: { triggerEvent: 'appointment.completed', patientId, appointmentId: appt.id } }),
    )
  }

  const emails = (patientId: string) => cy.task<EmailRow[]>('auto:emailsFor', { patientId })
  const whatsapps = (patientId: string) => cy.task<WhatsAppRow[]>('auto:whatsappFor', { patientId })
  const stepEvents = (ruleId: string) =>
    cy.task<Run[]>('auto:runsForRule', { ruleId }).then((runs) => {
      expect(runs).to.have.length(1)
      return cy.task<RunEvent[]>('db:runEvents', { runId: runs[0]!.id }).then((events) => events.filter((e) => !['started', 'finished', 'waiting'].includes(e.outcome)))
    })

  it('sends the email to a patient with no phone', () => {
    rule({ fallback: 'email' }).then((r) => {
      patient({ email: 'irene.sinmovil@example.com' }).then((p) => {
        fireFor(p.id)
        whatsapps(p.id).should('have.length', 0)
        emails(p.id).then((rows) => {
          expect(rows).to.have.length(1)
          // Merged and attributed like an email step, and only recorded: test mode.
          expect(rows[0]!.subject).to.eq('Hola Irene, te escribimos por email')
          expect(rows[0]!.recipient_email).to.eq('irene.sinmovil@example.com')
          expect(rows[0]!.rule_id).to.eq(r.id)
          expect(rows[0]!.dry_run).to.eq(true)
        })
        stepEvents(r.id).then((events) => {
          expect(events.map((e) => e.outcome)).to.deep.eq(['dry_run'])
          expect(events[0]!.detail).to.eq('Test mode: recorded as an email (no WhatsApp): no phone number to send WhatsApp to.')
        })
      })
    })
  })

  it('still sends WhatsApp, and no email, to a patient who has it', () => {
    rule({ fallback: 'email' }).then(() => {
      patient({ email: 'irene.conmovil@example.com', phone: randomPhone() }).then((p) => {
        fireFor(p.id)
        whatsapps(p.id).then((rows) => {
          expect(rows.map((w) => w.status)).to.deep.eq(['would_send'])
        })
        emails(p.id).should('have.length', 0)
      })
    })
  })

  it('sends nothing to a patient with no phone when the step says so', () => {
    rule({ fallback: null }).then((r) => {
      patient({ email: 'irene.nada@example.com' }).then((p) => {
        fireFor(p.id)
        emails(p.id).should('have.length', 0)
        stepEvents(r.id).then((events) => {
          expect(events.map((e) => e.outcome)).to.deep.eq(['skipped'])
          expect(events[0]!.detail).to.contain('No phone number')
        })
      })
    })
  })

  it('on a marketing rule, emails only those who accepted marketing email', () => {
    rule({ fallback: 'email', isMarketing: true }).then(() => {
      // WhatsApp is not among their marketing channels, email is.
      patient({ email: 'irene.email@example.com', phone: randomPhone(), marketingChannels: ['email'] }).then((p) => {
        fireFor(p.id)
        whatsapps(p.id).should('have.length', 0)
        emails(p.id).then((rows) => {
          expect(rows).to.have.length(1)
          expect(rows[0]!.dry_run).to.eq(true)
        })
      })
    })
  })

  it('on a marketing rule, sends nothing at all to someone who accepted neither', () => {
    rule({ fallback: 'email', isMarketing: true }).then((r) => {
      patient({ email: 'irene.ninguno@example.com', phone: randomPhone(), marketingChannels: [] }).then((p) => {
        fireFor(p.id)
        whatsapps(p.id).should('have.length', 0)
        emails(p.id).should('have.length', 0)
        stepEvents(r.id).then((events) => {
          expect(events.map((e) => e.outcome)).to.deep.eq(['skipped'])
          expect(events[0]!.detail).to.contain('Nor by email instead')
        })
      })
    })
  })

  it('never emails someone marked do-not-contact', () => {
    rule({ fallback: 'email' }).then(() => {
      patient({ email: 'irene.nocontactar@example.com', doNotContact: true }).then((p) => {
        fireFor(p.id)
        emails(p.id).should('have.length', 0)
      })
    })
  })
})
