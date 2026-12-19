// Settings > Messages (was Communication > General), Saved Replies, Docs and
// Leads, redesigned together. The new-lead alerts moved from Messages to
// Leads, then to Settings > Team alerts with the booking alert, and are back
// in Messages as two rows of their own (11 Dec 2026). Everything there saves
// as it changes.

describe('Communication settings', () => {
  it('renames General to Messages, and keeps the old address working', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/communications-general')
      cy.location('pathname').should('eq', '/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('nav').contains('a', 'Messages').should('have.attr', 'href', '/settings/messages')
      // The team alerts are rows of this page now, not a page of their own.
      cy.get('[data-cy="whatsapp-default-row"][data-default-key="staff_lead"]').should('exist')
      cy.get('[data-cy="whatsapp-default-row"][data-default-key="staff_booking"]').should('exist')
    })
  })

  it('shows the email only for a channel that sends one, and previews it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/messages?open=confirmation')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      cy.get('[data-cy="message-panel"]').within(() => {
        cy.get('[data-cy="email-subject"]').should('not.exist')
        // Ticking Email saves the channels at once.
        cy.get('[data-cy="channel-email"]').check()
      })
      cy.wait('@saveAccount').its('request.body').should((body) => {
        expect(body.appointment_confirmation_channels).to.include('email')
        expect(body).not.to.have.property('new_lead_notify_email')
      })
      cy.get('[data-cy="message-panel"]').within(() => {
        // An email with no subject and message sends nothing, and says so.
        cy.get('[data-cy="messages-email-incomplete"]').should('be.visible')
        cy.get('[data-cy="email-subject"]').clear().type('Hola {{first_name}}', { parseSpecialCharSequences: false }).blur()
        cy.get('[data-cy="email-preview"]').should('contain', 'Hola Lucía')
      })
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { email_confirmation_subject: 'Hola {{first_name}}' })
      cy.get('[data-cy="message-panel"] [contenteditable="true"]').first().type('Te esperamos.')
      // The message saves a moment after typing stops.
      cy.wait('@saveAccount').its('request.body.email_confirmation_body').should('contain', 'Te esperamos.')
      cy.get('[data-cy="messages-email-incomplete"]').should('not.exist')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.task<{ appointment_confirmation_channels: string[]; email_confirmation_subject: string }>('db:commsSettingsOf', { accountId: account.accountId }).then((row) => {
        expect(row.appointment_confirmation_channels).to.include('email')
        expect(row.email_confirmation_subject).to.eq('Hola {{first_name}}')
      })

      cy.get('[data-cy="message-panel"] [data-cy="channel-email"]').uncheck()
      cy.get('[data-cy="message-panel"] [data-cy="email-subject"]').should('not.exist')
    })
  })

  it('keeps the new-lead alerts in Messages now, linked from Leads', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/leads')
      cy.get('[data-cy="leads-settings"][data-ready="true"]')

      cy.get('[data-cy="lead-stages"] [data-stage="booked"]').should('contain', 'Automatic').and('have.attr', 'data-auto', 'true')
      cy.get('[data-cy="lead-notify-email"]').should('not.exist')
      // The alert is a row saying who is told, and its icon opens Messages.
      cy.get('[data-cy="lead-alert-who"]').should('contain', 'Nobody is told yet')
      cy.get('[data-cy="leads-team-alerts-link"]').click()
      cy.location('pathname').should('eq', '/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      // Each field saves when it is left.
      cy.get('[data-cy="message-panel"] [data-cy="lead-notify-email"]').type('recepcion@example.test').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { new_lead_notify_email: 'recepcion@example.test' })
      cy.get('[data-cy="message-panel"] [data-cy="lead-notify-whatsapp"]').type('+34600111222').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { new_lead_notify_whatsapp: '+34600111222' })
      cy.task<{ new_lead_notify_email: string; new_lead_notify_whatsapp: string }>('db:commsSettingsOf', { accountId: account.accountId }).then((row) => {
        expect(row.new_lead_notify_email).to.eq('recepcion@example.test')
        expect(row.new_lead_notify_whatsapp).to.eq('+34600111222')
      })
    })
  })

  it('edits a saved reply in its panel, and saves it on closing', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/saved-replies')
      cy.get('[data-cy="replies-settings"][data-ready="true"]')

      cy.intercept('PATCH', '**/rest/v1/saved_replies*').as('saveReply')
      cy.get('[data-cy="reply-new"]').click()
      cy.get('[data-cy="reply-title"]').clear().type('Horario')
      cy.get('[data-cy="reply-body"]').type('Abrimos de 9 a 20.')
      // No Save button: it saves itself a moment after typing stops.
      cy.wait('@saveReply')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.contains('[data-cy="reply-row"]', 'Horario').should('be.visible')

      // Each reply opens in a side panel (canvas «Ajustes 11»). Closing it
      // straight after typing saves what is still waiting rather than
      // dropping it.
      cy.get('[data-cy="reply-new"]').click()
      cy.get('[data-cy="reply-title"]').clear().type('Parking')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="reply-editor"]').should('not.exist')
      cy.contains('[data-cy="reply-row"]', 'Parking').should('be.visible')

      cy.contains('[data-cy="reply-row"]', 'Horario').click()
      cy.get('[data-cy="reply-body"]').should('have.value', 'Abrimos de 9 a 20.')
      cy.get('[data-cy="reply-delete"]').click()
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Delete reply').click()
      cy.contains('[data-cy="reply-row"]', 'Horario').should('not.exist')
    })
  })

  it('says how many patients each document template reached', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createDocTemplate', { accountId: account.accountId, title: 'Consentimiento', category: 'consent' }).then((tpl) => {
        cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana' }).then((p: any) => {
          cy.task('db:createPatientDoc', { accountId: account.accountId, patientId: p.id, title: 'Consentimiento', templateId: tpl.id, completed: true })
          cy.task('db:createPatientDoc', { accountId: account.accountId, patientId: p.id, title: 'Consentimiento', templateId: tpl.id })
        })
      })
      cy.login(account.email, account.password)
      // Counted in Reports since canvas «Ajustes 8», not in Settings.
      cy.visit('/reports/clinical-content')
      cy.get('[data-cy="clinical-content-report"][data-ready="true"]')
      cy.contains('[data-cy="report-doc-row"]', 'Consentimiento').find('[data-cy="doc-counts"]').should('have.text', '2 sent · 1 completed')
    })
  })
})
