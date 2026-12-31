// Found in the settings QA round (30 Sep 2026). Each of these passed every
// existing spec, because none of them exercised the input or the state
// involved.

describe('Settings QA: page fixes', () => {
  it('keeps a discount code working all through the day it expires, and asks before deleting it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking')
      cy.get('[data-cy="booking-settings"][data-ready="true"]')
      cy.get('[data-cy="booking-tab-descuentos"]').click()
      cy.get('input[placeholder="BIENVENIDA"]').scrollIntoView().type('OTONO')
      // 31 January next year: always ahead, and in winter time (CET, +01:00)
      // like the 31 October this was found on, which itself passed on 1 Nov 2026.
      const year = new Date().getFullYear() + 1
      cy.get('input[data-date-field]').type(`{selectall}${year}-01-31`)
      cy.contains('button', /^(Add|Añadir)/).click()
      // Stored as the start of 1 February in Madrid, not UTC midnight on the
      // 31st, which stopped it at 01:00 that morning.
      cy.task<{ expires_at: string }[]>('db:selectRows', { table: 'online_booking_discount_codes', columns: 'expires_at', match: { account_id: account.accountId, code: 'OTONO' } }).then((rows) => {
        expect(new Date(rows[0]!.expires_at).toISOString()).to.eq(`${year}-01-31T23:00:00.000Z`)
      })
      cy.contains(`expires 31/01/${year}`).should('exist')

      cy.get('[data-cy="code-delete"]').click()
      cy.get('[data-cy="confirm-dialog"]').should('contain', 'OTONO').contains('button', 'Cancel').click()
      cy.contains('OTONO').should('exist')
      cy.get('[data-cy="code-delete"]').click()
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Delete code').click()
      cy.contains('OTONO').should('not.exist')
    })
  })

  it('reads a lead value the Spanish way: 1.500 is fifteen hundred', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/leads')
      cy.get('[data-cy="leads-settings"][data-ready="true"]')
      // Saved when the field is left: there is no Save button any more.
      cy.get('[data-test="default-lead-value"]').clear().type('1.500').blur()
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.task<{ lead_default_value_cents: number }[]>('db:selectRows', { table: 'accounts', columns: 'lead_default_value_cents', match: { id: account.accountId } })
        .its('0.lead_default_value_cents')
        .should('eq', 150000)
      cy.reload()
      cy.get('[data-test="default-lead-value"]').should('have.value', '1500,00')
    })
  })

  it('saves the notice from its menu, and sends nothing until a notice is confirmed', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.intercept('POST', '/api/patient-push/send').as('send')
      cy.login(account.email, account.password)
      cy.visit('/settings/app#visibilidad')
      // The notice only applies while patients may cancel or move a visit.
      cy.get('[data-cy=app-cancel]').then(($s) => {
        if ($s.attr('aria-checked') !== 'true') {
          cy.wrap($s).click()
          cy.wait('@saveAccount')
        }
      })
      // A menu of whole hours: a cleared box or 1.5 can no longer be typed.
      cy.get('[data-cy=app-notice-hours]').select('48')
      cy.wait('@saveAccount').its('request.body').should('deep.include', { patient_app_change_notice_hours: 48 })
      cy.get('[data-cy=settings-saved]').should('have.attr', 'data-state', 'saved')

      cy.visit('/settings/app#avisos')
      cy.get('[data-cy=app-notice-new]').click()
      cy.get('[data-cy=app-notice-title]').type('Cerrado el viernes')
      cy.get('[data-cy=app-notice-body]').type('Por festivo local.')
      cy.get('[data-cy=app-notice-send]').should('contain', 'Send to').and('not.be.disabled')
      cy.get('[data-cy=modal-close]').click()
      cy.get('[data-cy=app-notice-dialog]').should('not.exist')
      cy.get('@send.all').should('have.length', 0)
    })
  })

  it('adds a payment method called Credit without colliding with the hidden credit one', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/payments')
      cy.get('[data-cy="payments-settings"][data-ready="true"]')
      // «Añadir método» is the last row of the list, and opens its own field.
      cy.get('[data-cy="method-add-open"]').click()
      cy.get('[data-cy="method-new-name"]').type('Credit')
      cy.get('[data-cy="method-add"]').click()
      cy.contains('[data-cy="method-name"]', 'Credit').should('exist')
      cy.contains('duplicate key').should('not.exist')
    })
  })

  it('asks before the Docs editor drops unsaved edits', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createDocTemplate', { accountId: account.accountId, title: 'Consentimiento', category: 'consent' })
      cy.login(account.email, account.password)
      cy.visit('/settings/docs')
      cy.contains('[data-cy="doc-title"]', 'Consentimiento').click()
      cy.get('[data-cy="doc-editor"] input[type="text"]').first().clear().type('Consentimiento informado')
      cy.get('[data-cy="doc-editor-back"]').click()
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Keep editing').click()
      cy.get('[data-cy="doc-editor"] input[type="text"]').first().should('have.value', 'Consentimiento informado')
      cy.get('[data-cy="doc-editor-back"]').click()
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Leave without saving').click()
      cy.contains('[data-cy="doc-title"]', 'Consentimiento').should('have.text', 'Consentimiento')
    })
  })

  it('offers a clinic to a practitioner whose only clinic was archived', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createClinic', { accountId: account.accountId, name: 'Sede Centro' }).then((centro) => {
        cy.task('db:setExtraProfessionals', { accountId: account.accountId, extraProfessionals: 3 })
        cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
          accountId: account.accountId,
          clinicId: centro.id,
          roleName: 'Practitioner',
          email: `stranded-${Date.now()}@example.test`,
          password: 'Test1234!',
          fullName: 'Paula Centro',
          isPractitioner: true,
        }).then((m) => {
          cy.task('db:archiveClinic', { clinicId: centro.id })
          cy.login(account.email, account.password)
          cy.visit(`/settings/team/${m.teamMemberId}#agenda`)
          cy.get('[data-cy="member-clinic"]').should('have.length', 1)
          cy.contains('Pick at least one clinic.').scrollIntoView().should('be.visible')
        })
      })
    })
  })
})
