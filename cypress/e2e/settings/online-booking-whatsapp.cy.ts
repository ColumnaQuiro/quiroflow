// Settings > Online Booking (one page instead of five tabs) and Settings >
// WhatsApp (one table for the five message templates).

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
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      // Meta's list is held back so "···" is clicked while it is still on its
      // way. Every row used to open by itself until the list arrived, so that
      // click closed the row instead -- which failed this test whenever CI
      // was slow enough to land there.
      cy.intercept('GET', '**/api/whatsapp/templates*', (req) => {
        req.on('response', (res) => {
          res.setDelay(2500)
        })
      }).as('templates')
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp?tab=conexion')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')
      cy.get('[data-cy="whatsapp-templates-count"]').should('contain', '0 of 6')

      // Another template than QuiroFlow's own is chosen behind "···".
      cy.get('[data-cy="whatsapp-tab-plantillas"]').click()
      cy.get('[data-default-key="staff_lead"] [data-cy="whatsapp-use-other"]').click()
      cy.get('[data-default-key="staff_lead"] [data-cy="whatsapp-use-other"]').should('have.attr', 'aria-expanded', 'true')
      cy.wait('@templates')
      cy.get('[data-template-use="staff-lead"] [data-cy="whatsapp-template-select"] option').contains('recordatorio_cita').then((option) => {
        cy.get('[data-template-use="staff-lead"] [data-cy="whatsapp-template-select"]').select(String(option.val()))
      })
      cy.get('[data-cy="whatsapp-tab-conexion"]').click()
      cy.get('[data-cy="whatsapp-templates-count"]').should('contain', '1 of 6')
      cy.get('[data-cy="whatsapp-save"]').click()
      cy.wait('@saveAccount')
      cy.task<{ new_lead_notify_whatsapp_template_name: string }>('db:bookingAndWhatsappSettingsOf', { accountId: account.accountId })
        .its('new_lead_notify_whatsapp_template_name')
        .should('eq', 'recordatorio_cita')
    })
  })

  it('lets a template be typed by hand when Meta’s list is not available', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp?tab=plantillas')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')

      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-template-name"]').type('recordatorio_manual')
      cy.get('[data-cy="whatsapp-save"]').click()
      cy.wait('@saveAccount').its('request.body.whatsapp_reminder_template_name').should('eq', 'recordatorio_manual')
    })
  })

  it('turns a typed name into one Meta can accept, and flags one stored before', () => {
    // A clinic typed "confirmación_cita" before connecting, and every
    // confirmation after that was refused by Meta with nothing on screen.
    cy.seedStaffAccount().then((account) => {
      cy.task('auto:setReminderTemplate', { accountId: account.accountId, name: 'recordatorio_próximo' })
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp?tab=plantillas')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')

      // Stored with an accent before names were cleaned: said, not hidden.
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-use-invalid-name"]').should('be.visible')

      // Typed now: the accent, the capital and the space never make it in.
      cy.get('[data-template-use="confirmation"] [data-cy="whatsapp-template-name"]').type('Confirmación cita')
      cy.get('[data-template-use="confirmation"] [data-cy="whatsapp-template-name"]').should('have.value', 'confirmacion_cita')
      cy.get('[data-template-use="confirmation"] [data-cy="whatsapp-use-invalid-name"]').should('not.exist')
      // Not connected: nothing to check the name against, so no claim about Meta.
      cy.get('[data-template-use="confirmation"] [data-cy="whatsapp-use-missing-at-meta"]').should('not.exist')

      cy.get('[data-cy="whatsapp-save"]').click()
      cy.wait('@saveAccount').its('request.body').should((body) => {
        expect(body.whatsapp_confirmation_template_name).to.eq('confirmacion_cita')
        expect(body.whatsapp_reminder_template_name).to.eq('recordatorio_proximo')
      })
    })
  })

  it('warns that a chosen template Meta does not have is not being sent', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:startMetaGraphStub', {})
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })
      cy.task('auto:setReminderTemplate', { accountId: account.accountId, name: 'plantilla_que_no_existe' })
      cy.login(account.email, account.password)
      cy.visit('/settings/whatsapp')
      cy.get('[data-cy="whatsapp-settings"][data-ready="true"]')

      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-use-missing-at-meta"]').should('contain', 'plantilla_que_no_existe')
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-template-select"] option').contains('recordatorio_cita').then((option) => {
        cy.get('[data-template-use="reminder"] [data-cy="whatsapp-template-select"]').select(String(option.val()))
      })
      cy.get('[data-template-use="reminder"] [data-cy="whatsapp-use-missing-at-meta"]').should('not.exist')
    })
  })
})
