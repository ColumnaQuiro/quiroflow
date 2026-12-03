// A role that cannot see money in reports is told so, instead of being shown
// 0 € everywhere.
//
// The case that reached a clinic: a Front Desk role with Reports on and
// "Only their own figures" (reports_own_only). Every report is then pinned to
// the person looking as a practitioner, and someone who sees no patients has
// no takings of their own -- so Income, Daily Transactions and Income
// Performance drew 0,00 € and looked broken. Now each says "You don't have
// permission to see this report" and who can change it
// (components/reports/NoPermission.vue), a report page locks only its money
// blocks, and a report the role cannot open at all lands on the same message
// rather than on the dashboard.

const PASSWORD = 'Test1234!'

interface Account {
  email: string
  password: string
  accountId: string
  clinicId: string
  teamMemberId: string
}

const block = (title: string, metric: string, i: number) => ({
  id: `b${i}`,
  title,
  span: 3,
  config: { metric, split: 'none', chart: 'number', period: { mode: 'page' } },
})

/** A page made as the owner, through the same policies the app goes through. */
function createPage(account: Account, name: string, blocks: [string, string][]) {
  return cy
    .task<{ changed: number; error: string | null }>('db:settingsWriteAsStaff', {
      email: account.email,
      password: account.password,
      table: 'report_pages',
      op: 'insert',
      values: { account_id: account.accountId, name, blocks: blocks.map(([t, m], i) => block(t, m, i)), settings: { period: 'this_month', compare: 'previous_period' }, created_by: account.teamMemberId },
    })
    .then((r) => {
      expect(r.error).to.eq(null)
      return cy.task<{ id: string }[]>('db:selectRows', { table: 'report_pages', columns: 'id', match: { account_id: account.accountId, name } }).then((rows) => rows[0]!.id)
    })
}

const lock = () => cy.get('[data-cy="report-no-permission"]', { timeout: 20000 })
const blockNamed = (title: string) => cy.contains('[data-cy="report-block"]', title)

describe('Money in reports for a role that cannot see it', () => {
  it('shows a "no permission" state, not 0 €, on every money report and money block', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { reports_access: true, reports_own_only: true, billing_access: false } })
      const email = `front-desk-${Date.now()}@example.test`
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: PASSWORD, fullName: 'Rita Recepción', isPractitioner: false })
      createPage(account, 'Mixed', [
        ['Completed visits', 'visits_completed'],
        ['Income paid', 'income_paid'],
      ]).then((pageId) => {
        cy.login(email, PASSWORD)

        // The money reports this role can open: the lock, and none of the figures.
        for (const path of ['/reports/income', '/reports/daily-transactions', '/reports/income-performance']) {
          cy.visit(path)
          lock().should('contain.text', "You don't have permission to see this report").and('contain.text', 'Only their own figures').and('contain.text', 'Settings → Roles')
          cy.get('[data-test="income-total-paid"]').should('not.exist')
          cy.contains(/€\s?0[.,]00\b|\b0[.,]00\s?€/).should('not.exist')
        }

        // Gestoría needs "Charge and issue receipts", which this role does not have.
        cy.visit('/reports/gestoria')
        lock().should('contain.text', 'Charge and issue receipts')
        cy.get('[data-cy="gestoria"]').should('not.exist')

        // The ones it cannot open at all say why, on the reports' own page.
        cy.visit('/reports/debtors')
        cy.location('pathname', { timeout: 20000 }).should('eq', '/reports/no-access')
        lock().should('contain.text', 'about the whole clinic').and('contain.text', 'Settings → Roles')
        cy.visit('/reports/commissions')
        cy.location('pathname', { timeout: 20000 }).should('eq', '/reports/no-access')
        lock().should('contain.text', 'Only the clinic owner can see it.').and('not.contain.text', 'Settings → Roles')

        // A report page mixing both: the visits show, the money block is locked.
        cy.visit(`/reports/pages/${pageId}`)
        blockNamed('Completed visits').find('[data-cy="report-block-value"]', { timeout: 20000 }).should('exist')
        blockNamed('Income paid').find('[data-cy="report-no-permission"]').should('contain.text', "You don't have permission to see this figure")
        blockNamed('Income paid').find('[data-cy="report-block-value"]').should('not.exist')
      })

      // Turning "Only their own figures" off -- what the owner does in
      // Settings → Roles -- gives the figures back.
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { reports_own_only: false } })
      cy.login(email, PASSWORD)
      cy.visit('/reports/income')
      cy.get('[data-test="income-total-paid"]', { timeout: 20000 }).should('exist')
      cy.get('[data-cy="report-no-permission"]').should('not.exist')
    })
  })
})
