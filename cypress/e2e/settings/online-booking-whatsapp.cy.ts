// Settings > Online Booking (one page instead of five tabs), and the template
// each message QuiroFlow sends is sent with -- Settings > WhatsApp once,
// chosen in that message's panel in Settings > Messages since 11 Dec 2026.

describe('Online Booking settings', () => {
  it('saves the practitioner heading under the key the booking page reads', () => {
    // The page used to save it as 'choose_practitioner', which the booking
    // page never looked up. One saved that way is carried across.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setBookingTextOverrides', { accountId: account.accountId, overrides: { choose_practitioner: 'Elige fisio' } })
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking')
      cy.get('[data-cy="booking-settings"][data-ready="true"]')
      cy.get('[data-cy="booking-tab-aspecto"]').click()
      cy.get('[data-cy="booking-texts-count"]').should('contain', '1 changed of 9')
      cy.get('[data-cy="booking-texts-toggle"]').click()

      cy.get('[data-text-key="select_heading"] input').should('have.value', 'Elige fisio')
      // The three the page could not change before.
      cy.get('[data-text-key="any_practitioner_label"] input').clear().type('Primera cita libre')
      cy.get('[data-text-key="app_promo_heading"]').should('exist')
      // Saved on its own once the typing stops.
      cy.wait('@saveAccount')
      cy.get('[data-cy="booking-saved"]').should('have.attr', 'data-state', 'saved')

      cy.task<{ online_booking_text_overrides: Record<string, string> }>('db:bookingAndWhatsappSettingsOf', { accountId: account.accountId }).then((row) => {
        expect(row.online_booking_text_overrides).to.deep.eq({ select_heading: 'Elige fisio', any_practitioner_label: 'Primera cita libre' })
      })
    })
  })

  it('keeps the practitioner order, and no longer asks for a referral URL nothing used', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking')
      cy.get('[data-cy="booking-settings"][data-ready="true"]')

      cy.contains('Patient referral URL').should('not.exist')
      cy.get('[data-cy="booking-status"]').should('have.attr', 'data-status')
      // A choice saves at once, and only itself.
      cy.get('[data-cy="booking-order-alphabetical"]').click().should('have.attr', 'aria-checked', 'true')
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { online_booking_practitioner_order: 'alphabetical' })
      cy.task<{ online_booking_practitioner_order: string }>('db:bookingAndWhatsappSettingsOf', { accountId: account.accountId }).its('online_booking_practitioner_order').should('eq', 'alphabetical')
    })
  })
})

describe('WhatsApp settings', () => {
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('picks each message’s template from Meta’s list, the new-lead alert included', () => {
    // The old page had a "Use for …" button per message on each template,
    // and none at all for the new-lead alert.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:startMetaGraphStub', {})
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
      // An alert with nobody to WhatsApp has no template to choose.
      cy.task('db:updateRows', { table: 'accounts', values: { new_lead_notify_whatsapp: '+34600999888' }, match: { id: account.accountId } })
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      // The old address still lands on the message.
      cy.visit('/settings/whatsapp?open=staff_lead')
      cy.location('pathname').should('eq', '/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      // Another template than QuiroFlow's own is chosen behind "Use another",
      // and saved as soon as it is picked.
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-use-other"]').click()
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-use-other"]').should('have.attr', 'aria-expanded', 'true')
      cy.get('[data-template-use="staff_lead"] [data-cy="whatsapp-template-select"]').select('recordatorio_cita|es')
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { new_lead_notify_whatsapp_template_name: 'recordatorio_cita', new_lead_notify_whatsapp_template_language: 'es' })
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.task<{ new_lead_notify_whatsapp_template_name: string }>('db:bookingAndWhatsappSettingsOf', { accountId: account.accountId })
        .its('new_lead_notify_whatsapp_template_name')
        .should('eq', 'recordatorio_cita')
    })
  })

  it('warns that a chosen template Meta does not have is not being sent', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:startMetaGraphStub', {})
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
      cy.task('auto:setReminderTemplate', { accountId: account.accountId, name: 'plantilla_que_no_existe' })
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      cy.get('[data-cy="whatsapp-default-row"][data-default-key="reminder"]').should('have.attr', 'data-state', 'not_at_meta')
      cy.get('[data-default-key="reminder"] [data-cy="whatsapp-default-status"]').should('contain', 'Not at Meta: not sent')
      cy.get('[data-default-key="reminder"] [data-cy="message-open"]').click()
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-default-status"]').should('contain', 'Not at Meta')
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-use-other"]').click()
      // The one chosen is still shown, marked, so it is clear what is being replaced.
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-template-select"]').should('have.value', 'plantilla_que_no_existe|es').select('recordatorio_cita|es')
      cy.get('[data-cy="message-panel"] [data-cy="whatsapp-default-status"]').should('contain', 'Ready')
      cy.get('[data-cy="whatsapp-default-row"][data-default-key="reminder"]').should('have.attr', 'data-state', 'approved')
    })
  })
})
