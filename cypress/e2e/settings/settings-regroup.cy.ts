// The Settings menu regrouped (21 Nov 2026): eleven short groups instead of
// seven long ones, and three settings that were in the wrong place moved --
// the staff alerts for a booking and a lead into one Team alerts page, the
// default phone country into New Patient Fields (since 11 Dec 2026 Fields,
// which New Patient Fields and Custom Fields became), and the Google review link
// out of Messages into Reviews. The two that changed page changed permission
// with it (20261121193000_settings_regroup_permissions.sql).
//
// Since 11 Dec 2026 the two alerts are rows of Settings > Messages, beside
// the WhatsApp templates (Settings > WhatsApp merged in too), and the old
// addresses redirect there.

const PASSWORD = 'Test1234!'

function staff(account: { accountId: string; clinicId: string }, patch: Record<string, unknown>) {
  const email = `regroup-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`
  cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch })
  return cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: PASSWORD, fullName: 'Regroup Test' }).then(() => email)
}

function update(email: string, accountId: string, values: Record<string, unknown>) {
  return cy.task<{ changed: number; error: string | null }>('db:settingsWriteAsStaff', { email, password: PASSWORD, table: 'accounts', op: 'update', values, match: { id: accountId } })
}

function accountRow(accountId: string, columns: string) {
  return cy.task<Record<string, unknown>[]>('db:selectRows', { table: 'accounts', columns, match: { id: accountId } }).its(0)
}

describe('Settings, regrouped', () => {
  it('shows the menu in its new groups', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      // The Settings home (index C, 9 Dec 2026) lists every group, the ones
      // used every week first.
      cy.visit('/settings')
      cy.get('[data-cy="settings-home"] h2').then(($groups) => {
        expect($groups.toArray().map((g) => g.textContent?.trim())).to.deep.equal([
          'Scheduling',
          'Payments & invoices',
          'Communication',
          'Clinic',
          'What you sell',
          'Patient record',
          'For your patients',
          'Clinical content',
          'Acquisition',
          // Integrations, on its own (29 Nov 2026).
          'Connections',
          'Data & security',
          'Developers',
        ])
      })
      cy.get('[data-cy="settings-home-link-messages"]').should('have.attr', 'href', '/settings/messages')
      cy.get('[data-cy="settings-home-link-team-alerts"]').should('not.exist')
      cy.get('[data-cy="settings-home-link-whatsapp"]').should('not.exist')
      cy.get('[data-cy="settings-home-link-reviews"]').should('have.attr', 'href', '/settings/reviews')
      cy.get('[data-cy="settings-home-link-reschedule-reasons"]').should('have.attr', 'href', '/settings/reschedule-reasons')
      cy.get('[data-cy="settings-home-link-rooms"]').should('have.attr', 'href', '/settings/rooms')
      // Inside a page, its own group across the top, and "Ajustes" goes back.
      cy.visit('/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('[data-cy="settings-tabs"] a').then(($tabs) => {
        expect($tabs.toArray().map((a) => a.textContent?.trim())).to.deep.equal(['Messages', 'Website chat', 'Saved Replies'])
      })
      cy.get('[data-cy="settings-tabs"] a[aria-current="page"]').should('have.attr', 'href', '/settings/messages')
      cy.get('[data-cy="top-bar-settings-home"]').should('have.attr', 'href', '/settings')
      // The settings it used to hold are not back.
      cy.get('[data-cy="default-phone-country"]').should('not.exist')
      cy.get('[data-cy="review-url"]').should('not.exist')
    })
  })

  it('saves the booking alert in Messages, without touching the lead one', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking')
      cy.get('[data-cy="booking-team-alerts-link"]').click()
      cy.location('pathname').should('eq', '/settings/messages')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      // The booking alert's panel opens, and each field saves when it is left.
      cy.get('[data-cy="message-panel"] [data-cy="booking-notify-email"]').type('reservas@example.test').blur()
      cy.wait('@saveAccount').its('request.body').should((body) => {
        expect(body.online_booking_notify_email).to.eq('reservas@example.test')
        expect(body).not.to.have.property('new_lead_notify_email')
      })
      cy.get('[data-cy="message-panel"] [data-cy="booking-notify-whatsapp"]').type('600 222 333').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { online_booking_notify_whatsapp: '+34600222333' })
      cy.get('[data-cy="booking-notify-whatsapp"]').should('have.value', '+34600222333')
      accountRow(account.accountId, 'online_booking_notify_email, online_booking_notify_whatsapp').should('deep.equal', {
        online_booking_notify_email: 'reservas@example.test',
        online_booking_notify_whatsapp: '+34600222333',
      })
    })
  })

  it('keeps the default phone country in Fields, saved as it changes', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/fields')
      cy.get('[data-cy="fields-settings"][data-ready="true"]')
      // Ficha del paciente is four tabs since 11 Dec 2026: the two field pages are one.
      cy.get('[data-cy="settings-tabs"] a').then(($tabs) => {
        expect($tabs.toArray().map((a) => a.textContent?.trim())).to.deep.equal(['Patient types', 'Origin', 'Tags', 'Fields'])
      })
      cy.get('[data-cy="settings-tabs"] a[aria-current="page"]').should('have.attr', 'href', '/settings/fields')
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.get('[data-cy="default-phone-country"]').select('PT')
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { default_phone_country: 'PT' })
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      accountRow(account.accountId, 'default_phone_country').its('default_phone_country').should('eq', 'PT')
    })
  })

  it('saves the Google review link in Reviews, and refuses one patients could not open', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/reviews')
      cy.get('[data-cy="reviews-settings"][data-ready="true"]')
      // Saved when the field is left; there is no Save button any more.
      cy.get('[data-cy="review-url"]').type('g.page/r/clinica/review').blur()
      cy.contains('has to start with https://').should('be.visible')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'error')
      cy.get('[data-cy="review-url"]').clear().type('https://g.page/r/clinica/review').blur()
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      // Below the link, where it is asked for: nothing is set up on a new account.
      cy.get('[data-cy="review-place-review_request"]').should('have.attr', 'data-status', 'missing')
      cy.get('[data-cy="review-place-app"] [data-cy="review-place-open-app"]').should('have.attr', 'href', '/settings/app#resenas')
      accountRow(account.accountId, 'google_review_url').its('google_review_url').should('eq', 'https://g.page/r/clinica/review')
    })
  })

  it('asks for the permission of the page each moved setting is on now', () => {
    cy.seedStaffAccount().then((account) => {
      staff(account, { settings_access: true, clinic_config: true, communication_config: false }).then((email) => {
        update(email, account.accountId, { default_phone_country: 'FR' }).its('changed').should('eq', 1)
        update(email, account.accountId, { online_booking_notify_email: 'x@example.test' }).its('error').should('match', /needs communication_config/)
        // The rest of Online Booking is still clinic settings.
        update(email, account.accountId, { online_booking_max_days_ahead: 45 }).its('changed').should('eq', 1)
      })
      staff(account, { settings_access: true, clinic_config: false, communication_config: true }).then((email) => {
        update(email, account.accountId, { online_booking_notify_email: 'y@example.test', online_booking_notify_whatsapp_template_name: 'aviso_reserva' }).its('changed').should('eq', 1)
        update(email, account.accountId, { google_review_url: 'https://g.page/r/x/review' }).its('changed').should('eq', 1)
        update(email, account.accountId, { default_phone_country: 'IT' }).its('error').should('match', /needs clinic_config/)

        // And the pages open for them, where the menu says they are.
        cy.login(email, PASSWORD)
        cy.visit('/settings/messages?open=staff_booking')
        cy.get('[data-cy="messages-settings"][data-ready="true"]')
        cy.get('[data-cy="message-panel"] [data-cy="booking-notify-email"]').should('have.value', 'y@example.test')
        cy.visit('/settings/reviews')
        cy.get('[data-cy="reviews-settings"][data-ready="true"]')
        cy.visit('/settings')
        cy.get('[data-cy="settings-home-link-reviews"]')
        cy.get('[data-cy="settings-home-link-fields"]').should('not.exist')
      })
    })
  })
})
