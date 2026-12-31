// The help assistant in the top bar: a panel beside the page that answers,
// takes the person to the control, opens a visit on a free time, and passes
// what it cannot answer to the QuiroFlow team
// (20261228190000_help_assistant_panel.sql). What the model says is stood in
// for here: /api/help/ask is the only route that needs it.

interface Account { email: string; password: string; accountId: string; clinicId: string; teamMemberId: string }
const at = () => new Date().toISOString()
function answer(body: string, payload: Record<string, unknown>, source: string | null = null) {
  cy.intercept('POST', '/api/help/ask', (req) => {
    req.reply({
      conversationId: '00000000-0000-4000-8000-000000000001',
      question: { id: 'q', from: 'me', body: req.body.question, at: at() },
      answer: { id: 'a', from: 'assistant', body, at: at(), payload, source, feedback: null },
    })
  }).as('ask')
}
function openHelp(path: string) {
  cy.visit(path)
  cy.get('[data-cy=sidebar]', { timeout: 20000 }).should('have.attr', 'data-ready', 'true')
  cy.get('[data-cy=top-bar-help]').click()
  cy.get('[data-cy=help-panel]').should('be.visible')
}

describe('The help assistant', () => {
  beforeEach(() => cy.viewport(1440, 900))

  it('answers, and points at the control on its screen while the steps tick', () => {
    answer('Two steps:', { outcome: 'answered', steps: ['Open **Settings**.', 'Choose your region.', 'Turn it on.'], screen: '/settings/clinics', guide: 'holidays' })
    cy.seedStaffAccount().then((account: Account) => {
      cy.login(account.email, account.password)
      openHelp('/patients')
      cy.get('[data-cy=help-suggestion]').should('have.length', 3).first().click()
      cy.wait('@ask').its('request.body.screen').should('eq', '/patients')
      cy.get('[data-cy=help-answer]').should('contain.text', 'Open Settings.')
      cy.get('[data-cy=help-go]').click()
      cy.location('pathname').should('eq', `/settings/clinics/${account.clinicId}`)
      cy.get('[data-cy=help-guide]', { timeout: 15000 }).should('contain.text', '1 of 2')
      cy.get('[data-cy=help-panel] [data-step=done]').should('have.length', 1)
      cy.get('[data-cy=help-guide-next]').click()
      cy.get('[data-cy=help-guide]').should('contain.text', '2 of 2')
      cy.get('[data-cy=help-guide-next]').click()
      cy.get('[data-cy=help-guide]').should('not.exist')
      cy.get('[data-cy=help-panel] [data-step=done]').should('have.length', 3)
      // One panel at a time.
      cy.get('[data-cy=top-bar-bell]').click()
      cy.get('[data-cy=bell-panel]').should('be.visible')
      cy.get('[data-cy=help-panel]').should('not.exist')
    })
  })

  it('opens the visit on the free time pressed', () => {
    cy.seedStaffAccount().then((account: Account) => {
      answer('For a visit:', {
        outcome: 'answered',
        slots: { typeId: '', clinicId: account.clinicId, days: [{ date: '2030-03-05', people: [{ id: account.teamMemberId, name: 'Ana Beltrán', times: ['09:30', '12:00'] }] }] },
      })
      cy.login(account.email, account.password)
      openHelp('/patients')
      cy.get('[data-cy=help-input]').type('Free times?{enter}')
      cy.get('[data-cy=help-slot]').should('have.length', 2).last().click()
      cy.location('pathname').should('eq', '/calendar')
      cy.get('input[data-time-field]', { timeout: 20000 }).first().should('have.value', '12:00')
      cy.get('input[data-date-field]').first().should('have.attr', 'data-value', '2030-03-05')
      cy.location('search').should('not.contain', 'new=1')
    })
  })

  it('passes a question to the team, and shows their answer with a dot', () => {
    cy.seedStaffAccount().then((account: Account) => {
      cy.login(account.email, account.password)
      openHelp('/billing')
      cy.get('[data-cy=help-talk]').click()
      cy.get('[data-cy=help-input]').type('The payment is not on the record{enter}')
      cy.get('[data-cy=help-team-draft]').should('contain.text', 'The payment is not on the record').and('contain.text', 'Billing')
      cy.get('[data-cy=help-team-send]').click()
      cy.get('[data-cy=help-sent]').should('be.visible')
      cy.get('[data-cy=help-close]').click()

      cy.task<{ id: string; opened_by_team_member_id: string }[]>('db:selectRows', { table: 'support_conversations', columns: 'id, opened_by_team_member_id', match: { account_id: account.accountId } }).then(([thread]) => {
        expect(thread!.opened_by_team_member_id).to.eq(account.teamMemberId)
        cy.task('db:insertRows', { table: 'support_messages', rows: [{ conversation_id: thread!.id, account_id: account.accountId, direction: 'from_support', body: 'It is there now.', author_name: 'Raquel' }] })
        cy.task('db:updateRows', { table: 'support_conversations', match: { id: thread!.id }, values: { clinic_unread: true, status: 'answered' } })
      })
      cy.reload()
      cy.get('[data-cy=top-bar-help] [data-cy=help-dot]', { timeout: 20000 }).should('exist')
      cy.get('[data-cy=top-bar-help]').click()
      cy.get('[data-cy=help-team-message]').should('contain.text', 'Raquel, QuiroFlow team').and('contain.text', 'It is there now.')
      cy.get('[data-cy=top-bar-help] [data-cy=help-dot]').should('not.exist')
    })
  })
})
