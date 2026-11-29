import { autoSaved } from '../../support/autoSave'
// The builder's four steps (pages/automations/[id].vue): what it is and its
// channel, when it goes, the flow on the canvas with "who" on its entry node,
// and the review. A one-off send and an automation, each made from nothing by
// going through them in order, and what each step wrote on the rule.
describe('Creating an automation step by step', () => {
  let account: { email: string; password: string; accountId: string; clinicId: string }

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as any
      cy.login(account.email, account.password)
    })
  })
  afterEach(() => {
    if (account) cy.task('auto:disableRules', { accountId: account.accountId })
  })

  const ruleId = () => cy.location('pathname').then((path) => path.split('/').pop()!)

  it('makes a one-off send: kind and channel, when, who with the count everywhere, and a service reason', () => {
    const tag = `wiz-${Math.random().toString(36).slice(2, 8)}`
    cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana', tags: [tag] })
    cy.task('auto:patient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Bea', tags: [tag] })

    cy.visit('/automations/new')
    // Step 1: kind, name, channel.
    cy.get('[data-test="setup-type"]').should('be.visible')
    cy.get('[data-test="setup-kind-send"]').click().should('have.attr', 'aria-checked', 'true')
    cy.get('[data-test="setup-name"]').clear().type('Horario de Navidad')
    cy.get('[data-test="setup-channel-email"]').click().should('have.attr', 'aria-checked', 'true')
    cy.get('[data-test="setup-next"]').click()

    // Step 2: a send goes once, now or on a date.
    cy.get('[data-test="setup-when"]').should('contain', 'When does it go out?')
    cy.get('[data-test="segment-once-now"]').should('have.attr', 'aria-pressed', 'true')
    cy.get('[data-test="setup-next"]').click()

    // Step 3: the flow, its entry node is who it reaches.
    cy.get('[data-test="node-trigger"]').should('be.visible')
    cy.get('[data-test="cond-add-all"]').select('tags')
    cy.get('[data-test="cond-all-0"] [data-test="cond-op"]').select('contains')
    cy.get('[data-test="cond-all-0"] [data-test="cond-value"]').type(tag)
    // A closure notice reaches everyone, consent or not -- and says why.
    cy.get('[data-test="service-toggle"]').click()
    cy.get('[data-test="service-reason-missing"]').should('be.visible')
    cy.get('[data-test="service-reason-clinic"]').check()
    cy.get('[data-test="service-reason-missing"]').should('not.exist')
    // The same count on the entry panel, the node and the steps bar.
    cy.get('[data-test="segment-count"]').should('contain', '2')
    cy.get('[data-test="node-trigger"]').should('contain', '2 patients today')
    cy.get('[data-test="builder-count"]').should('contain', '2')

    // Step 4: the review says all of it, and what is still missing (the email is empty).
    cy.get('[data-test="stage-review"]').click()
    cy.get('[data-test="review-kind"]').should('contain', 'One-off send').and('contain', 'Email')
    cy.get('[data-test="review-count"]').should('contain', '2')
    cy.get('[data-test="review-who"]').should('contain', 'did not accept marketing')
    cy.get('[data-test="review-problem"]').should('have.length.at.least', 1)
    cy.get('[data-test="builder-count"]').should('contain', '2')

    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    ruleId().then((id) => {
      cy.task<any>('auto:ruleRow', { ruleId: id }).should((rule) => {
        expect(rule.name).to.eq('Horario de Navidad')
        expect(rule.trigger.subject).to.eq('group')
        expect(rule.segment.schedule.kind).to.eq('once')
        expect(rule.is_marketing).to.eq(false)
        expect(rule.service_reason).to.eq('clinic')
      })
    })
  })

  it('makes an automation that starts when a patient meets some conditions', () => {
    cy.visit('/automations/new')
    cy.get('[data-test="setup-kind-automation"]').should('have.attr', 'aria-checked', 'true')
    cy.get('[data-test="setup-name"]').clear().type('Recuperar sin venir')
    cy.get('[data-test="setup-next"]').click()

    // Step 2: conditions rather than an event; again after 90 days; weekday hours; leaves on booking.
    cy.get('[data-test="setup-when"]').should('contain', 'What starts it?')
    cy.get('[data-test="setup-start-conditions"]').click().should('have.attr', 'aria-checked', 'true')
    cy.get('[data-test="trigger-subject"]').should('not.exist')
    cy.get('[data-test="segment-reentry-after"]').check()
    cy.get('[data-test="quiet-hours-toggle"]').click()
    cy.get('[data-test="quiet-day-6"]').click().should('have.attr', 'aria-pressed', 'false')
    cy.get('[data-test="exit-appointment.booked"]').click()
    cy.get('[data-test="setup-next"]').click()

    // Step 3: the entry node is a group; "when" is summarised on its panel with a way back.
    cy.get('[data-test="node-trigger"]').should('be.visible')
    cy.get('[data-test="entry-when"]').should('contain', 'Every day')
    cy.get('[data-test="segment-count"]').should('be.visible')
    cy.get('[data-test="entry-change-when"]').click()
    cy.get('[data-test="setup-when"]').should('be.visible')

    autoSaved()
    cy.location('pathname').should('match', /^\/automations\/[0-9a-f-]{36}$/)
    ruleId().then((id) => {
      cy.task<any>('auto:ruleRow', { ruleId: id }).should((rule) => {
        expect(rule.trigger.subject).to.eq('group')
        expect(rule.segment.schedule.kind).to.eq('daily')
        expect(rule.segment.reentry_days).to.eq(90)
        expect(rule.entry_mode).to.eq('one_at_a_time')
        expect(rule.quiet_hours.days).not.to.include(6)
        expect(rule.exit_on).to.include('appointment.booked')
      })
    })

    // A saved one opens on the flow, not on step 1.
    cy.reload()
    cy.get('[data-test="node-trigger"]').should('be.visible')
    cy.get('[data-test="setup-type"]').should('not.exist')
  })
})
