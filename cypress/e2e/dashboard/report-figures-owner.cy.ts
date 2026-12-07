// Every figure on the dashboard and on every report, as the clinic's owner
// sees them, pinned against a generated clinic.
//
// Written before the reports were reworked for speed, and recorded from the
// pages as they were then (cypress/fixtures/report-figures-owner.json), so
// that rework -- fewer requests, different queries, figures computed
// elsewhere -- has to land on exactly the same numbers. See
// cypress/support/reportFigures.ts for what is compared and how.
//
// The browser's Date is frozen to NOW, the instant the clinic was generated
// against, so "this month", "this week" and "today" mean the same days on
// every run.
import { defaultLocale, expectFigures, pickPreset, saveRecordedFigures, type FigureSnapshot } from '../../support/reportFigures'

const FIXTURE = 'report-figures-owner.json'
// A Wednesday in the middle of a month, mid-morning: this week, this month,
// last month and the day so far all have something in them.
const NOW = new Date(2026, 5, 17, 10, 30, 0, 0)

describe('Report and dashboard figures, as the owner', () => {
  const recorded: Record<string, FigureSnapshot> = {}
  let owner: { email: string; password: string; accountId: string }

  before(() => {
    cy.seedStaffAccount().then((account) => {
      owner = { email: account.email, password: account.password, accountId: account.accountId }
      cy.task('db:seedReportDataset', { accountId: account.accountId, clinicId: account.clinicId, ownerTeamMemberId: account.teamMemberId, nowIso: NOW.toISOString() }, { timeout: 120000 })
    })
  })
  after(() => saveRecordedFigures(FIXTURE, recorded))

  function open(path: string) {
    cy.login(owner.email, owner.password)
    cy.clock(NOW.getTime(), ['Date'])
    cy.visit(path, {
      onBeforeLoad: (win) => {
        defaultLocale(win)
        // The generated clinic never finishes Puesta en marcha (no WhatsApp,
        // no VeriFactu), so the owner's dashboard would carry its progress
        // line (DashboardSetupProgress) above the figures. Hidden the way the
        // owner hides it: these are figures, and that line is not one.
        win.localStorage.setItem(`setup-progress-hidden:${owner.accountId}`, '1')
      },
    })
  }
  const figures = (key: string) => expectFigures(FIXTURE, recorded, key)
  const practitioner = (name: string) => cy.get('[data-cy="report-practitioner-filter"]').select(name)
  // The generated account has a second clinic, "Norte". Until the clinic
  // picker was fixed it never rendered, so these are the first figures ever
  // pinned through it.
  // It lives under the funnel («Más filtros»), which closes again once picked
  // so the open panel cannot sit over the figures being read.
  const clinic = (name: string) => {
    cy.get('[data-cy="report-more-filters"]').click()
    cy.get('[data-cy="report-clinic-filter"]').select(name)
    cy.get('body').type('{esc}')
    cy.get('[data-cy="report-more-filters-panel"]').should('not.exist')
  }

  // The Panel opens on this week; its period is a plain <select>, not the
  // reports' range picker.
  it('dashboard', () => {
    open('/dashboard')
    figures('dashboard')
    cy.get('[data-cy=dashboard-period]').select('Last 30 days')
    figures('dashboard / last 30 days')
    practitioner('Beatriz Ferrando')
    figures('dashboard / last 30 days / Beatriz')
  })

  it('income', () => {
    open('/reports/income')
    figures('income')
    practitioner('Beatriz Ferrando')
    figures('income / Beatriz')
    practitioner('All practitioners')
    pickPreset('Last month')
    figures('income / last month')
    practitioner('Natacha Ruiz')
    figures('income / last month / Natacha')
    practitioner('All practitioners')
    clinic('Norte')
    figures('income / last month / Norte')
  })

  it('daily transactions', () => {
    open('/reports/daily-transactions')
    figures('daily transactions')
    practitioner('Olga Owner')
    figures('daily transactions / Olga')
    practitioner('All practitioners')
    cy.get('button[aria-label="Previous day"]').click()
    figures('daily transactions / yesterday')
    clinic('Norte')
    figures('daily transactions / yesterday / Norte')
  })

  it('income performance', () => {
    open('/reports/income-performance')
    figures('income performance')
    practitioner('Beatriz Ferrando')
    figures('income performance / Beatriz')
    practitioner('All practitioners')
    pickPreset('Last month')
    figures('income performance / last month')
    clinic('Norte')
    figures('income performance / last month / Norte')
  })

  it('statistics', () => {
    open('/reports/statistics')
    figures('statistics')
    practitioner('Natacha Ruiz')
    figures('statistics / Natacha')
    practitioner('All practitioners')
    pickPreset('Last month')
    figures('statistics / last month')
    clinic('Norte')
    figures('statistics / last month / Norte')
  })

  it('scheduled reminders', () => {
    open('/reports/scheduled-reminders')
    figures('scheduled reminders')
    pickPreset('Last month')
    figures('scheduled reminders / last month')
  })

  it('upcoming visits and appointment distribution', () => {
    open('/reports/upcoming-visits')
    figures('upcoming visits')
    cy.get('button[aria-label="Previous month"]').click()
    figures('upcoming visits / last month')

    open('/reports/appointment-distribution')
    figures('appointment distribution')
    practitioner('Olga Owner')
    figures('appointment distribution / Olga')
    practitioner('All practitioners')
    clinic('Norte')
    figures('appointment distribution / Norte')
  })

  it('debtors and memberships', () => {
    open('/reports/debtors')
    figures('debtors')
    open('/reports/memberships')
    figures('memberships')
  })
})
