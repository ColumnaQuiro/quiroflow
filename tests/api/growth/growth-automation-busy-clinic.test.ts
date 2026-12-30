// What a busy clinic's automations used to miss, and what they counted that
// was no longer there.
//
//  - The 15-minute check read the OLDEST 200 rows of the last two days. With
//    more than that (166 invoices in two days is a real clinic) the newest were
//    not reached until the old ones left the window.
//  - Someone marked inactive was still wished a happy birthday, when every
//    automation aimed at a group leaves them out.
//  - A completed visit deleted from the calendar kept counting as a visit.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

const DAY = 24 * 3600 * 1000
const MARK = 'visto'

describe('Automations at a busy clinic', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as unknown as SeededAccount
    })
  })

  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  const cron = (path: string) =>
    cy
      .request({ method: 'POST', url: `/api/automations/${path}`, headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' }, timeout: 120000 })
      .its('status')
      .should('eq', 200)

  const patient = (extra: Record<string, unknown> = {}) =>
    cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ada', lastName: 'Ejemplo', ...extra })

  /** Counts the runs a patient has in a rule. */
  const runsOf = (ruleId: string, patientId: string) => cy.task<unknown[]>('db:selectRows', { table: 'automation_sequence_runs', columns: 'id', match: { rule_id: ruleId, patient_id: patientId } })

  it('starts on the newest row when more than 200 came before it', () => {
    cy.task<{ id: string }>('auto:createFlowRule', { accountId: account.accountId, triggerEvent: 'appointment.booked', steps: [{ type: 'delay', config: { delay_minutes: 2880 } }, { type: 'tag', config: { tag: MARK } }] }).then((rule) => {
      cy.task('db:updateRows', {
        table: 'automation_rules',
        match: { id: rule.id },
        values: { trigger_event: 'atom', trigger: { subject: 'waitlist', moment: 'joined', timing: null, options: {} }, created_at: new Date(Date.now() - 5 * DAY).toISOString() },
      })
      patient().then((earlier) => {
        patient().then((newest) => {
          const row = (patientId: string, minutesAgo: number) => ({ account_id: account.accountId, clinic_id: account.clinicId, patient_id: patientId, created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() })
          cy.task<{ id: string }[]>('db:insertRows', { table: 'waitlist_entries', rows: Array.from({ length: 230 }, (_, i) => row(earlier.id, 600 + i)) })
          // The earlier ones have all been told already.
          cy.task<{ id: string }[]>('db:selectRows', { table: 'waitlist_entries', columns: 'id', match: { account_id: account.accountId } }).then((rows) => {
            expect(rows).to.have.length(230)
            cy.task('db:insertRows', { table: 'automation_trigger_claims', rows: rows.map((r) => ({ rule_id: rule.id, source_id: r.id, account_id: account.accountId })) })
          })
          cy.task('db:insertRows', { table: 'waitlist_entries', rows: [row(newest.id, 5)] })

          cron('lead-sequence-cron')
          runsOf(rule.id, newest.id).should('have.length', 1)
          runsOf(rule.id, earlier.id).should('have.length', 0)
        })
      })
    })
  })

  it('does not wish a happy birthday to someone marked inactive', () => {
    cy.task('auto:setClinicTimezone', { clinicId: account.clinicId, timezone: 'Etc/UTC' })
    const born = `1990-${new Date().toISOString().slice(5, 10)}`
    cy.task<{ id: string }>('db:createAutomationRule', {
      accountId: account.accountId,
      name: 'Cumple',
      dryRun: true,
      triggerEvent: 'patient.birthday',
      actions: [{ type: 'whatsapp_template', config: { template_name: 'feliz_cumple', template_language: 'es' } }],
    })
    patient({ dateOfBirth: born, phone: '611222333' }).then((active) => {
      patient({ dateOfBirth: born, phone: '611222444' }).then((left) => {
        cy.task('db:updateRows', { table: 'patients', match: { id: left.id }, values: { status: 'inactive' } })
        cron('birthday-cron')
        cy.task('auto:whatsappFor', { patientId: active.id }).should('have.length', 1)
        cy.task('auto:whatsappFor', { patientId: left.id }).should('have.length', 0)
      })
    })
  })

  it('does not count a completed visit that was deleted', () => {
    patient({ dateOfBirth: '1980-01-01' }).then((p) => {
      const visit = (daysAgo: number) =>
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: new Date(Date.now() - daysAgo * DAY).toISOString(), status: 'completed' })
      visit(20).then((deleted) => {
        cy.task('db:updateRows', { table: 'appointments', match: { id: deleted.id }, values: { deleted_at: new Date().toISOString() } })
        visit(1).then((first) => {
          // "Only their first completed visit": this one is, the other never happened.
          cy.task<{ id: string }>('auto:createFlowRule', {
            accountId: account.accountId,
            triggerEvent: 'appointment.completed',
            filters: { total_visits: 1 },
            steps: [{ type: 'delay', config: { delay_minutes: 2880 } }, { type: 'tag', config: { tag: MARK } }],
          }).then((rule) => {
            cy.login(account.email, account.password)
            cy.request({ method: 'POST', url: '/api/automations/fire', body: { triggerEvent: 'appointment.completed', patientId: p.id, appointmentId: first.id } })
            runsOf(rule.id, p.id).should('have.length', 1)
          })
          cy.task<{ data: { visits: number } }>('db:rpcAsStaff', {
            email: account.email,
            password: account.password,
            fn: 'dashboard_visit_stats',
            args: { p_from: new Date(Date.now() - 30 * DAY).toISOString(), p_to: new Date().toISOString() },
          }).then((res) => expect(res.data.visits, 'visits on the dashboard').to.eq(1))
        })
      })
    })
  })
})
