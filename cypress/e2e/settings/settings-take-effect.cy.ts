// Each settings page is tested on its own; these follow a setting from the
// page where it is changed to the place it takes effect. That is the half a
// settings spec cannot see: the Online Booking text override that saved
// happily under a key the booking page never read was exactly this gap.

describe('Settings take effect where they are used', () => {
  it('Online Booking texts appear on the public booking page', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId })
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, onlineBookingEnabled: true })
      // A second bookable practitioner, so the page asks the patient to choose
      // one -- the step whose heading was the broken override.
      cy.setExtraProfessionals(account.accountId, 3).then(() =>
        cy.task('db:createTeamMemberWithRole', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          roleName: 'Practitioner',
          email: `second-${Date.now()}-${Math.floor(Math.random() * 100000)}@example.test`,
          password: 'Test1234!',
          fullName: 'Segunda Fisio',
          isPractitioner: true,
        }),
      )

      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking')
      cy.get('[data-cy="booking-settings"][data-ready="true"]')
      cy.get('[data-cy="booking-tab-aspecto"]').click()
      cy.get('[data-cy="booking-texts-toggle"]').click()
      cy.get('[data-text-key="heading"] input').type('Pide tu cita')
      cy.get('[data-text-key="select_heading"] input').type('¿Con quién quieres venir?')
      cy.get('[data-text-key="any_practitioner_label"] input').type('Primer hueco libre')
      // Saved on its own once the typing stops.
      cy.wait('@saveAccount').its('request.body.online_booking_text_overrides').should('deep.include', { any_practitioner_label: 'Primer hueco libre' })

      cy.visit(`/book/${account.accountSlug}`)
      cy.contains('h1', 'Pide tu cita').should('be.visible')
      cy.contains('¿Con quién quieres venir?').should('be.visible')
      cy.contains('Primer hueco libre').should('be.visible')
      cy.contains('Elija un profesional').should('not.exist')
    })
  })

  it('a saved reply is offered in the Inbox composer', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rita', lastName: 'Respuesta' }).then((patient: any) => {
        cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: patient.id, phoneNumber: '+34600000071', direction: 'inbound', bodyPreview: '¿A qué hora abrís?' })
      })
      cy.login(account.email, account.password)
      cy.visit('/settings/saved-replies')
      cy.get('[data-cy="replies-settings"][data-ready="true"]')
      // Saved on its own a moment after typing stops: wait for the save that carries the text.
      cy.intercept('PATCH', '**/rest/v1/saved_replies*', (req) => {
        if (req.body?.body === 'Abrimos de 9 a 20.') req.alias = 'savedBody'
      })
      cy.get('[data-cy="reply-new"]').click()
      cy.get('[data-cy="reply-title"]').clear().type('Horario')
      cy.get('[data-cy="reply-body"]').type('Abrimos de 9 a 20.')
      cy.wait('@savedBody').its('response.statusCode').should('be.lessThan', 300)

      cy.visit('/inbox')
      cy.contains('Rita Respuesta').click()
      cy.get('textarea[placeholder="Type a message…"]').should('be.visible')
      // force: under `nuxt dev` the DevTools launcher floats over the bottom
      // of the composer; the production build CI runs has no such overlay.
      cy.get('[data-cy="composer-attach"]').click({ force: true })
      cy.get('[data-cy="composer-menu-saved"]').click()
      cy.contains('[data-cy="saved-replies-list"] button', 'Horario').click()
      cy.get('textarea[placeholder="Type a message…"]').should('have.value', 'Abrimos de 9 a 20.')
    })
  })

  it('a form sent from a patient’s record is counted in Reports › Documents and readings', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createDocTemplate', { accountId: account.accountId, title: 'Consentimiento informado', category: 'consent' })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Dora', lastName: 'Docs' }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit('/reports/clinical-content')
        cy.get('[data-cy="clinical-content-report"][data-ready="true"]')
        cy.contains('[data-cy="report-doc-row"]', 'Consentimiento informado').find('[data-cy="doc-counts"]').should('have.text', 'Not sent yet')

        cy.visit(`/patients/${patient.id}?tab=attachments`)
        cy.contains('button', 'Send a form').click()
        cy.contains('button', 'Consentimiento informado').click()
        cy.visit('/reports/clinical-content')
        cy.get('[data-cy="clinical-content-report"][data-ready="true"]')
        cy.contains('[data-cy="report-doc-row"]', 'Consentimiento informado').find('[data-cy="doc-counts"]').should('have.text', '1 sent · 0 completed')
      })
    })
  })

  it('new-lead alerts saved in Messages are what a new lead notifies', () => {
    // The alert fields moved from Communication > General to Leads, then to
    // Team alerts, and are a row of Messages now; the notifier
    // (server/utils/leadNotifications) reads the same columns.
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/messages?open=staff_lead')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('[data-cy="message-panel"] [data-cy="lead-notify-email"]').type('avisos@example.test').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { new_lead_notify_email: 'avisos@example.test' })

      // Nor do Leads, or another message saved beside them, clear them.
      cy.visit('/settings/leads')
      cy.get('[data-cy="leads-settings"][data-ready="true"]')
      cy.get('[data-cy="lead-alert-who"]').should('contain', 'avisos@example.test')
      cy.get('[data-test="default-lead-value"]').clear().type('90').blur()
      cy.wait('@saveAccount').its('request.body').should('not.have.property', 'new_lead_notify_email')
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('[data-cy="message-switch-reminder"]').click()
      cy.wait('@saveAccount').its('request.body').should('not.have.property', 'new_lead_notify_email')
      cy.task<{ new_lead_notify_email: string }>('db:commsSettingsOf', { accountId: account.accountId }).its('new_lead_notify_email').should('eq', 'avisos@example.test')
    })
  })
})
