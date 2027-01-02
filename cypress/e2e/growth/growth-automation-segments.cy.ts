import { autoSaved } from '../../support/autoSave'
// The segment trigger, from the builder: a group of patients, the live
// "N match today" count while the filters are edited, the activation dialog,
// and -- the point -- that the count is exactly who the cron then enrols.
// The count is computed in bulk (server/utils/segmentAudience.ts) and the
// enrolment per patient (automationEngine: enrolDueSegments), so this is
// what keeps the two honest with each other.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

describe('Segment trigger', () => {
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

  it('counts who matches today, and the cron enrols exactly them', () => {
    const tag = `grupo-${Math.random().toString(36).slice(2, 8)}`
    const seed = (firstName: string, extra: Record<string, unknown> = {}) =>
      cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags: [tag], ...extra })
    seed('Ana')
    seed('Bea')
    seed('Carla')
    // Never enrolled: a minor, and someone who asked not to be contacted.
    seed('Menor', { isMinor: true })
    seed('Nocontactar', { doNotContact: true })
    // Nor someone archived: archiving says it stops reminders.
    seed('Archivada', { status: 'inactive' })
    cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Fuera', tags: ['otro'] })

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    // Who the filters pick, not marketing consent: as a service notice it reaches everyone who matches.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason"]').select('clinic')
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    cy.get('[data-test="segment-count"]').should('contain', '3')
    cy.get('[data-test="segment-see-list"]').click()
    cy.get('[data-test="audience-table"]').should('contain', 'Ana').and('not.contain', 'Menor').and('not.contain', 'Archivada').and('not.contain', 'Fuera')
    cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()

    cy.get('[data-test="insert-root-root-0"]').click({ force: true })
    cy.get('[data-test="add-step-tag"]').click()
    // The clinic's own tags are offered as chips (not a <datalist>, whose
    // popup crashes headless Electron), and picking one fills the field.
    cy.get('[data-test="tag-input"]').type(tag.slice(0, 5))
    cy.get('[data-test="tag-suggestions"]').contains('button', tag).click()
    cy.get('[data-test="tag-input"]').should('have.value', tag)
    cy.get('[data-test="tag-input"]').clear().type('contactado')
    // Auto-saved: wait for it to land rather than pressing Save.
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)

    // Switching it on says how many, and offers test mode first.
    cy.get('[data-test="automation-activate"]').click()
    cy.get('[data-test="segment-activate"]').should('contain', '3 patients')
    cy.get('[data-test="segment-activate-test"]').click()
    cy.get('[data-test="automation-status"]').should('have.attr', 'data-active', 'true')

    cy.location('pathname').then((path) => {
      const ruleId = path.split('/').pop()!
      cy.task<{ dry_run: boolean; entry_mode: string; segment: any }>('auto:ruleRow', { ruleId }).then((rule) => {
        expect(rule.dry_run, 'switched on in test mode').to.eq(true)
        expect(rule.segment.schedule.kind).to.eq('once')
        expect(rule.segment.rules.all).to.deep.eq([{ field: 'tags', op: 'contains', value: tag }])
        expect(rule.segment.filters).to.deep.eq({})
      })
      cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 3)
      // Once is once: the next tick enrols nobody new.
      cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 3)
    })
  })

  it('a band of last visits and a visit-count range: counted, then enrolled', () => {
    const tag = `franja-${Math.random().toString(36).slice(2, 8)}`
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
    const withVisits = (firstName: string, visitDaysAgo: number[]) =>
      cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags: [tag] }).then((p) => {
        for (const d of visitDaysAgo) {
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: daysAgo(d), status: 'completed' })
        }
      })
    // One visit, two months ago: the "second visit pending" band.
    withVisits('Unavisita', [60])
    // Two visits, the last three months ago: in the band, but not a first-timer.
    withVisits('Dosvisitas', [200, 100])
    // Too recent, and too long ago, for a 21-to-120-day band.
    withVisits('Reciente', [5])
    withVisits('Antigua', [400])
    // Never came at all: not lapsed.
    cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nunca', tags: [tag] })
    // In the band like Dosvisitas, but set aside on the Recalls page: Posponer
    // (snoozed for a month) and Descartar (dismissed last week, not seen
    // since). A tag alone is not a recall and counts them; "last visit more
    // than N days ago" is, and leaves them out of the count and the cron.
    const parked = (firstName: string, extra: Record<string, unknown>) =>
      cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags: [tag], ...extra }).then((p) => {
        for (const d of [200, 100]) {
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: daysAgo(d), status: 'completed' })
        }
      })
    parked('Pospuesta', { recallSnoozedUntil: daysAgo(-30).slice(0, 10) })
    parked('Descartada', { recallDismissedAt: daysAgo(7) })

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    // Who the filters pick, not marketing consent: as a service notice it reaches everyone who matches.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason"]').select('clinic')
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    cy.get('[data-test="segment-count"]').should('contain', '7')
    // More than 21 days ago...
    cy.get('[data-test="cond-add-all"]').select('last_visit')
    cy.get('[data-test="cond-all-1"] [data-test="cond-op"]').should('have.value', 'more_than_days')
    cy.get('[data-test="cond-all-1"] [data-test="cond-value"]').type('{selectall}21')
    cy.get('[data-test="segment-count"]').should('contain', '3')
    cy.get('[data-test="segment-see-list"]').click()
    cy.get('[data-test="audience-table"]').should('contain', 'Dosvisitas').and('not.contain', 'Pospuesta').and('not.contain', 'Descartada')
    cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()
    // ...and at most 120 days ago.
    cy.get('[data-test="cond-add-all"]').select('last_visit')
    cy.get('[data-test="cond-all-2"] [data-test="cond-op"]').select('less_than_days')
    cy.get('[data-test="cond-all-2"] [data-test="cond-value"]').type('{selectall}120')
    // Each row says how many it leaves.
    cy.get('[data-test="cond-all-0"] [data-test="cond-left"]').should('contain', '7')
    cy.get('[data-test="cond-all-1"] [data-test="cond-left"]').should('contain', '3')
    cy.get('[data-test="cond-all-2"] [data-test="cond-left"]').should('contain', '2')
    cy.get('[data-test="segment-count"]').should('contain', '2')
    // Only those who came once.
    cy.get('[data-test="cond-add-all"]').select('visits_count')
    cy.get('[data-test="cond-all-3"] [data-test="cond-op"]').select('lte')
    cy.get('[data-test="cond-all-3"] [data-test="cond-value"]').type('{selectall}1')
    cy.get('[data-test="segment-count"]').should('contain', '1')
    cy.get('[data-test="segment-see-list"]').click()
    cy.get('[data-test="audience-table"]').should('contain', 'Unavisita').and('not.contain', 'Dosvisitas').and('not.contain', 'Reciente').and('not.contain', 'Antigua').and('not.contain', 'Nunca')
    cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()
    // Two or more: the other side of the split.
    cy.get('[data-test="cond-all-3"] [data-test="cond-op"]').select('gte')
    cy.get('[data-test="cond-all-3"] [data-test="cond-value"]').type('{selectall}2')
    cy.get('[data-test="segment-count"]').should('contain', '1')
    cy.get('[data-test="segment-see-list"]').click()
    cy.get('[data-test="audience-table"]').should('contain', 'Dosvisitas').and('not.contain', 'Unavisita')
    cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()

    cy.get('[data-test="insert-root-root-0"]').click({ force: true })
    cy.get('[data-test="add-step-tag"]').click()
    cy.get('[data-test="tag-input"]').type('contactado')
    // Auto-saved: wait for it to land rather than pressing Save.
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    cy.get('[data-test="automation-activate"]').click()
    cy.get('[data-test="segment-activate"]').should('contain', '1 patient')
    cy.get('[data-test="segment-activate-test"]').click()
    cy.location('pathname').then((path) => {
      const ruleId = path.split('/').pop()!
      cy.task<{ segment: any }>('auto:ruleRow', { ruleId }).then((rule) => {
        expect(rule.segment.rules.all).to.deep.eq([
          { field: 'tags', op: 'contains', value: tag },
          { field: 'last_visit', op: 'more_than_days', value: 21 },
          { field: 'last_visit', op: 'less_than_days', value: 120 },
          { field: 'visits_count', op: 'gte', value: 2 },
        ])
      })
      cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 1)
    })
  })

  it('a one-off send by visit type: counted, then enrolled', () => {
    const tag = `tipo-${Math.random().toString(36).slice(2, 8)}`
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
    const suffix = Math.random().toString(36).slice(2, 6)
    cy.task<{ id: string; name: string }>('db:createAppointmentType', { accountId: account.accountId, name: `Masaje ${suffix}` }).as('massage')
    cy.task<{ id: string; name: string }>('db:createAppointmentType', { accountId: account.accountId, name: `Ajuste ${suffix}` }).as('adjustment')
    cy.get<{ id: string; name: string }>('@massage').then((massage) => {
      cy.get<{ id: string; name: string }>('@adjustment').then((adjustment) => {
        const withVisits = (firstName: string, visits: { typeId: string; daysAgo: number; status?: string }[]) =>
          cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags: [tag] }).then((p) => {
            for (const v of visits) {
              cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: daysAgo(v.daysAgo), status: v.status ?? 'completed', appointmentTypeId: v.typeId })
            }
          })
        // Two massages: in by type, and in with "at least 2".
        withVisits('Dosmasajes', [{ typeId: massage.id, daysAgo: 90 }, { typeId: massage.id, daysAgo: 30 }])
        // One massage and one adjustment: in by type, out of "at least 2"
        // because only the massages count once a type is chosen.
        withVisits('Unmasaje', [{ typeId: massage.id, daysAgo: 60 }, { typeId: adjustment.id, daysAgo: 20 }])
        // Adjustments only, and a massage booked but not yet had: out.
        withVisits('Ajustes', [{ typeId: adjustment.id, daysAgo: 40 }, { typeId: adjustment.id, daysAgo: 10 }])
        withVisits('Reservada', [{ typeId: massage.id, daysAgo: -7, status: 'booked' }])
        cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nunca', tags: [tag] })

        cy.visit('/automations/new?kind=broadcast')
        // A send starts with an empty email; this one builds its own steps.
        cy.get('[data-test^="node-"]').contains('Email').click()
        cy.get('[data-test="step-menu"]').click()
        cy.get('[data-test="step-remove"]').click()
        cy.get('[data-test="node-trigger"]').click()
        // Who the filters pick, not marketing consent: as a service notice it reaches everyone who matches.
        cy.get('[data-test="service-toggle"]').click()
        cy.get('[data-test="service-reason"]').select('clinic')
        // Archived patients never receive a send, so "Estado" is not offered.
        cy.get('[data-test="cond-add-all"] option[value="status"]').should('not.exist')
        cy.get('[data-test="cond-add-all"]').select('tags')
        cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
        cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
        cy.get('[data-test="segment-count"]').should('contain', '5')
        // At least one visit, counting only massages.
        cy.get('[data-test="cond-add-all"]').select('visits_count')
        cy.get('[data-test="cond-all-1"] [data-test="cond-op"]').select('gte')
        cy.get('[data-test="cond-all-1"] [data-test="cond-value"]').type('{selectall}1')
        cy.get('[data-test="cond-all-1"] [data-test="cond-types"]').click()
        cy.get('[data-test="cond-all-1"]').contains('label', massage.name).find('input').check()
        cy.get('[data-test="segment-count"]').should('contain', '2')
        cy.get('[data-test="segment-see-list"]').click()
        cy.get('[data-test="audience-table"]').should('contain', 'Dosmasajes').and('contain', 'Unmasaje').and('not.contain', 'Ajustes').and('not.contain', 'Reservada').and('not.contain', 'Nunca')
        cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()
        cy.get('[data-test="cond-all-1"] [data-test="cond-value"]').type('{selectall}2')
        cy.get('[data-test="segment-count"]').should('contain', '1')

        cy.get('[data-test="insert-root-root-0"]').click({ force: true })
        cy.get('[data-test="add-step-tag"]').click()
        cy.get('[data-test="tag-input"]').type('contactado')
        autoSaved()
        cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
        cy.get('[data-test="automation-activate"]').click()
        cy.get('[data-test="segment-activate"]').should('contain', '1 patient')
        cy.get('[data-test="segment-activate-test"]').click()
        cy.get('[data-test="automation-status"]').should('have.attr', 'data-active', 'true')
        cy.location('pathname').then((path) => {
          const ruleId = path.split('/').pop()!
          cy.task<{ segment: any }>('auto:ruleRow', { ruleId }).then((rule) => {
            expect(rule.segment.schedule.kind).to.eq('once')
            expect(rule.segment.rules.all).to.deep.eq([
              { field: 'tags', op: 'contains', value: tag },
              { field: 'visits_count', op: 'gte', value: 2, types: [massage.id] },
            ])
          })
          cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
          cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 1)
        })
      })
    })
  })

  it('a daily cap takes the most recently seen first and the rest the next day', () => {
    const tag = `tope-${Math.random().toString(36).slice(2, 8)}`
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
    const ids: Record<string, string> = {}
    const seen = (firstName: string, lastVisitDaysAgo: number) =>
      cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags: [tag] }).then((p) => {
        ids[firstName] = p.id
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: daysAgo(lastVisitDaysAgo), status: 'completed' })
      })
    seen('Ayer', 1)
    seen('Semana', 7)
    seen('Mes', 30)

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    cy.get('[data-test="node-trigger"]').click()
    cy.get('[data-test="segment-more"]').click()
    cy.get('[data-test="segment-daily-limit"]').type('2').blur()
    // Who the filters pick, not marketing consent: as a service notice it reaches everyone who matches.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason"]').select('clinic')
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    cy.get('[data-test="segment-count"]').should('contain', '3')
    cy.get('[data-test="insert-root-root-0"]').click({ force: true })
    cy.get('[data-test="add-step-tag"]').click()
    cy.get('[data-test="tag-input"]').type('contactado')
    // Auto-saved: wait for it to land rather than pressing Save.
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    cy.get('[data-test="automation-activate"]').click()
    // The dialog says how it will be paced.
    cy.get('[data-test="segment-activate-pace"]').should('contain', '2 per day').and('contain', '2 days')
    cy.get('[data-test="segment-activate-test"]').click()
    cy.get('[data-test="automation-status"]').should('have.attr', 'data-active', 'true')

    const cron = () => cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
    cy.location('pathname').then((path) => {
      const ruleId = path.split('/').pop()!
      cy.task<{ segment: any }>('auto:ruleRow', { ruleId }).then((rule) => expect(rule.segment.daily_limit).to.eq(2))
      cron()
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).then((runs) => {
        expect(runs.map((r) => r.patient_id).sort(), 'the two most recently seen').to.deep.eq([ids.Ayer, ids.Semana].sort())
      })
      // The same day again: nothing more.
      cron()
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 2)
      // The next day (the last run reads as yesterday): the rest come in.
      cy.task('auto:setSegmentLastRunAt', { ruleId, at: new Date(Date.now() - 86_400_000).toISOString() })
      cron()
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 3)
      // Everyone is in: another day adds nobody, and once a day enrols fewer than the cap the carry-over stops on its own.
      cy.task('auto:setSegmentLastRunAt', { ruleId, at: new Date(Date.now() - 86_400_000).toISOString() })
      cron()
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 3)
    })
  })

  it('a group of patients behind on their care plan: counted, then enrolled', () => {
    const tag = `plan-${Math.random().toString(36).slice(2, 8)}`
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
    const day = (d: Date) => d.toISOString().slice(0, 10)
    const withPlan = (firstName: string, opts: { futureVisit?: boolean } = {}) =>
      cy.task<{ id: string }>('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName, tags: [tag] }).then((p) => {
        // Weekly, ten visits, one done a month ago: three weeks overdue.
        cy.task('db:createCarePlan', { accountId: account.accountId, patientId: p.id, totalVisits: 10, startedAt: day(daysAgo(60)) })
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: daysAgo(30).toISOString(), status: 'completed' })
        if (opts.futureVisit) cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() })
      })
    withPlan('Atrasada')
    // Booked again: not behind any more.
    withPlan('Reservada', { futureVisit: true })
    // No plan at all.
    cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Sinplan', tags: [tag] })

    cy.visit('/automations/new?kind=broadcast')
    // A send starts with an empty email; this one builds its own steps.
    cy.get('[data-test^="node-"]').contains('Email').click()
    cy.get('[data-test="step-menu"]').click()
    cy.get('[data-test="step-remove"]').click()
    cy.get('[data-test="node-trigger"]').click()
    // Who the filters pick, not marketing consent: as a service notice it reaches everyone who matches.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason"]').select('clinic')
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    cy.get('[data-test="segment-count"]').should('contain', '3')
    cy.get('[data-test="cond-add-all"]').select('care_plan')
    cy.get('[data-test="cond-all-1"] [data-test="cond-op"]').select('overdue_days')
    cy.get('[data-test="cond-all-1"] [data-test="cond-value"]').type('{selectall}7')
    cy.get('[data-test="segment-count"]').should('contain', '1')
    cy.get('[data-test="segment-see-list"]').click()
    cy.get('[data-test="audience-table"]').should('contain', 'Atrasada').and('not.contain', 'Reservada').and('not.contain', 'Sinplan')
    cy.get('[data-test="audience-table"] [data-cy=modal-close]').click()

    cy.get('[data-test="insert-root-root-0"]').click({ force: true })
    cy.get('[data-test="add-step-tag"]').click()
    cy.get('[data-test="tag-input"]').type('plan sin terminar')
    // Auto-saved: wait for it to land rather than pressing Save.
    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    cy.get('[data-test="automation-activate"]').click()
    cy.get('[data-test="segment-activate"]').should('contain', '1 patient')
    cy.get('[data-test="segment-activate-test"]').click()
    cy.location('pathname').then((path) => {
      const ruleId = path.split('/').pop()!
      cy.request({ method: 'POST', url: '/api/automations/lead-sequence-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' } })
      cy.task<{ patient_id: string }[]>('auto:runsForRule', { ruleId }).should('have.length', 1)
    })
  })
})
