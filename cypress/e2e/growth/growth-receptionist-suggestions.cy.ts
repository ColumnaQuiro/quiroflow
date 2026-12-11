// "Mejoras sugeridas": changes to the receptionist's knowledge cards,
// proposed from what the team answered when it could not, and approved,
// edited or dismissed by the clinic (20261202093000_receptionist_suggestions.sql).
//
// Writing the suggestions needs a model key, which CI has none of, so they
// are seeded here as the weekly run would write them. What is tested is what
// a clinic does with them: approving changes the cards the receptionist
// reads, and nothing else does.
//
// Since "Lo que sabe" became a sheet of sections (utils/receptionistKnowledge.ts)
// the cards seeded here are an old clinic's: each is read into the section it
// is about, and a suggestion written against its old id lands there.

interface SeededAccount {
  email: string
  password: string
  accountId: string
  clinicId: string
}

const CARDS = [
  { id: 'c1', title: 'Pagos y seguros', lines: ['Se puede pagar con tarjeta o en efectivo.'] },
  { id: 'c2', title: 'La primera visita', lines: ['Incluye historial y el primer ajuste.', 'Dura unos 45 minutos.'] },
]

describe('Receptionist suggested improvements', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as SeededAccount
      cy.login(account.email, account.password)
      cy.request({ method: 'PUT', url: '/api/growth/receptionist/config', body: { knowledge: CARDS } })
      // Every row with every column: a batch insert sends the union of the
      // rows' keys and fills a missing one with null, not its default.
      const row = (r: Record<string, unknown>) => ({ account_id: account.accountId, card_id: null, remove_lines: [], asked: [], team_said: null, ai_said: null, conversation_keys: [], ...r })
      cy.task('db:tryInsertRows', {
        table: 'receptionist_suggestions',
        rows: [
          row({ kind: 'new_card', title: 'Aparcamiento', add_lines: ['Hay zona azul en la misma calle.'], asked: ['¿Hay sitio para aparcar?'], team_said: 'Hay zona azul en la calle.', times: 3, conversation_keys: ['lead:00000000-0000-0000-0000-000000000001'] }),
          row({ kind: 'add_lines', card_id: 'c1', title: 'Pagos y seguros', add_lines: ['También se puede pagar con Bizum.'], team_said: 'Sí, aceptamos Bizum.', times: 2 }),
          row({ kind: 'correct_line', card_id: 'c2', title: 'La primera visita', add_lines: ['Dura alrededor de una hora.'], remove_lines: ['Dura unos 45 minutos.'], ai_said: 'Dura unos 45 minutos.', team_said: 'Cuenta con una hora.', times: 1 }),
        ],
      }).then((res) => expect((res as { error: string | null }).error).to.equal(null))
    })
  })

  function suggestion(title: string) {
    return cy.contains('[data-test="suggestion"]', title)
  }

  // What the receptionist is given: the sheet as cards, one per section.
  function card(title: string) {
    return cy.request('/api/growth/receptionist/config').its('body.config.knowledge').then((knowledge) => {
      const found = (knowledge as { title: string; lines: string[] }[]).find((k) => k.title === title)
      return found ? found.lines.join('\n') : null
    })
  }

  function rowOf(title: string) {
    return cy.task('db:selectRows', { table: 'receptionist_suggestions', columns: 'status, dismiss_reason, add_lines', match: { account_id: account.accountId, title } }).then((rows) => (rows as { status: string; dismiss_reason: string | null; add_lines: string[] }[])[0])
  }

  it('says on the Overview that suggestions are waiting, and takes you to them', () => {
    cy.visit('/growth/receptionist?growth=1')
    cy.get('[data-test="suggestions-notice"]').should('contain', '3 improvements for')
    cy.get('[data-test="receptionist-suggestions-count"]').should('have.text', '3')
    cy.get('[data-test="suggestions-notice-review"]').click()
    cy.get('[data-test="receptionist-tab-knowledge"]').should('have.attr', 'aria-selected', 'true')
    cy.get('[data-test="suggestion"]').should('have.length', 3)
    // Most conversations first.
    cy.get('[data-test="suggestion-title"]').first().should('have.text', 'Aparcamiento')
  })

  it('adds a new card on approval, and the receptionist has it', () => {
    cy.visit('/growth/receptionist?growth=1&tab=knowledge')
    suggestion('Aparcamiento').find('[data-test="suggestion-apply"]').click()
    cy.contains('[data-test="suggestion-decided"]', 'Aparcamiento').should('have.attr', 'data-outcome', 'applied')
    cy.get('[data-test="receptionist-suggestions-count"]').should('have.text', '2')
    rowOf('Aparcamiento').its('status').should('equal', 'applied')
    // Saved where the receptionist reads it, in the section it is about, and
    // shown there on the sheet.
    card('Cómo llegar y aparcar').should('contain', 'Hay zona azul en la misma calle.')
    cy.get('[data-test="knowledge-section-gettingThere"]').click()
    cy.get('[data-test="knowledge-extra-line"]').should('have.value', 'Hay zona azul en la misma calle.')
  })

  it('shows a correction against the card, and replaces the line where it was', () => {
    cy.visit('/growth/receptionist?growth=1&tab=knowledge')
    suggestion('La primera visita').within(() => {
      cy.get('[data-change="remove"]').should('contain', 'Dura unos 45 minutos.')
      cy.get('[data-change="add"]').should('contain', 'Dura alrededor de una hora.')
      cy.get('[data-test="suggestion-apply"]').click()
    })
    cy.contains('[data-test="suggestion-decided"]', 'La primera visita').should('have.attr', 'data-outcome', 'applied')
    card('Primera visita').should('contain', 'Dura alrededor de una hora.').and('not.contain', '45 minutos')
  })

  it('adds what the person edited, not what was suggested', () => {
    cy.visit('/growth/receptionist?growth=1&tab=knowledge')
    suggestion('Pagos y seguros').within(() => {
      cy.get('[data-test="suggestion-edit-start"]').click()
      // The old card's id is the section its lines went to.
      cy.get('[data-test="suggestion-edit-target"]').should('have.value', 'payments')
      cy.get('[data-test="suggestion-edit-lines"]').clear().type('Aceptamos Bizum y transferencia.')
      cy.get('[data-test="suggestion-edit-save"]').click()
    })
    cy.contains('[data-test="suggestion-decided"]', 'Pagos y seguros').should('have.attr', 'data-outcome', 'applied')
    card('Pagos y mutuas').should('contain', 'Aceptamos Bizum y transferencia.').and('not.contain', 'También se puede pagar con Bizum.')
    rowOf('Pagos y seguros').its('add_lines').should('deep.equal', ['Aceptamos Bizum y transferencia.'])
  })

  it('dismisses with a reason, leaves the cards alone, and can be undone', () => {
    cy.visit('/growth/receptionist?growth=1&tab=knowledge')
    suggestion('Aparcamiento').within(() => {
      cy.get('[data-test="suggestion-dismiss-start"]').click()
      cy.get('[data-test="dismiss-reason-team_answers"]').check()
      cy.get('[data-test="suggestion-dismiss-confirm"]').click()
    })
    cy.contains('[data-test="suggestion-decided"]', 'Aparcamiento').should('have.attr', 'data-outcome', 'dismissed')
    card('Cómo llegar y aparcar').should('equal', null)
    rowOf('Aparcamiento').should((row) => {
      expect(row.status).to.equal('dismissed')
      expect(row.dismiss_reason).to.equal('team_answers')
    })

    cy.get('[data-test="suggestion-restore"]').click()
    suggestion('Aparcamiento').should('exist')
    rowOf('Aparcamiento').its('status').should('equal', 'pending')
  })

  it('refuses a suggestion that is not this clinic\'s, and the weekly run without the cron secret', () => {
    cy.request({ method: 'POST', url: '/api/growth/receptionist/suggestions/00000000-0000-0000-0000-000000000000/apply', body: {}, failOnStatusCode: false }).its('status').should('equal', 404)
    cy.request({ method: 'POST', url: '/api/automations/receptionist-suggestions', body: { accountId: account.accountId }, failOnStatusCode: false }).its('status').should('equal', 401)
  })
})
