// Settings › Mensajes («lujo y simplicidad», canvas 3, 11 Dec 2026): one row
// per message QuiroFlow sends on its own, each opening a side panel, with
// the clinic's own WhatsApp templates below. It merged three pages --
// Mensajes, WhatsApp and Avisos al equipo -- and the other two redirect here.
// Nothing on it has a Save button: every change is written as it is made
// and the corner says «Guardado».
//
// No Meta stub runs here: the page has to work without Meta's list, saying
// it does not know rather than guessing. The staff UI runs in English.

const ORDER = ['confirmation', 'reminder', 'recall', 'invoice', 'payment_link', 'deposit_pending', 'deposit_released', 'deposit_paid', 'staff_booking', 'staff_lead']

function ready() {
  cy.get('[data-cy="messages-settings"][data-ready="true"]')
}

const row = (key: string) => cy.get(`[data-cy="whatsapp-default-row"][data-default-key="${key}"]`)

function accountRow(accountId: string, columns: string) {
  return cy.task<Record<string, unknown>[]>('db:selectRows', { table: 'accounts', columns, match: { id: accountId } }).its(0)
}

describe('Settings › Messages, merged', () => {
  it('takes the old WhatsApp and Team alerts addresses to the right place', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)

      cy.visit('/settings/whatsapp')
      cy.location('pathname').should('eq', '/settings/messages')
      ready()
      cy.get('[data-cy="message-panel"]').should('not.exist')

      // ?open= keeps pointing at the same message.
      cy.visit('/settings/whatsapp?open=reminder')
      cy.location('pathname').should('eq', '/settings/messages')
      cy.location('search').should('contain', 'open=reminder')
      ready()
      cy.get('[data-cy="message-panel"]').should('be.visible').and('contain', 'Appointment reminder')
      cy.get('[data-cy="message-panel"] [data-cy="reminder-days"]').should('exist')

      // The old Conexión tab: the number is managed in Integrations now.
      cy.visit('/settings/whatsapp?tab=conexion')
      cy.location('pathname').should('eq', '/settings/integrations')

      // Team alerts open the booking alert's panel.
      cy.visit('/settings/team-alerts')
      cy.location('pathname').should('eq', '/settings/messages')
      ready()
      cy.get('[data-cy="message-panel"]').should('contain', 'New online booking')
      cy.get('[data-cy="message-panel"] [data-cy="booking-notify-email"]').should('exist')

      // Either spelling of a key opens it.
      cy.visit('/settings/messages?open=staff-booking')
      ready()
      cy.get('[data-cy="message-panel"] [data-cy="booking-notify-email"]').should('exist')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="message-panel"]').should('not.exist')
    })
  })

  it('lists Communication as Messages, Website chat and Saved Replies', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      ready()
      cy.get('[data-cy="settings-tabs"] a').then(($tabs) => {
        expect($tabs.toArray().map((a) => a.textContent?.trim())).to.deep.equal(['Messages', 'Website chat', 'Saved Replies'])
      })
      cy.get('[data-cy="settings-tabs"] a[aria-current="page"]').should('have.attr', 'href', '/settings/messages')
    })
  })

  it('shows every message in its group without Meta, and a switch saves at once', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      ready()

      // Not connected: said once at the top, with the way to connect.
      cy.get('[data-cy="messages-whatsapp-status"]').should('contain', 'WhatsApp not connected')
      cy.get('[data-cy="messages-integrations-link"]').should('have.attr', 'href', '/settings/integrations')
      // Patients' appointments, then payments and deposits, then the team.
      cy.get('[data-cy="whatsapp-default-row"]').then(($rows) => {
        expect($rows.toArray().map((r) => r.getAttribute('data-default-key'))).to.deep.equal(ORDER)
      })
      cy.contains('h4', 'To patients · appointments').should('exist')
      cy.contains('h4', 'To patients · payments and deposits').should('exist')
      cy.contains('h4', 'To the team').should('exist')
      // Meta's list is not read without a connection: no claim about any template.
      cy.get('[data-cy="whatsapp-default-row"][data-state="unknown"]').should('have.length', 10)
      row('reminder').find('[data-cy="whatsapp-default-status"]').should('contain', 'WhatsApp not connected')
      cy.get('[data-cy="whatsapp-defaults-send-missing"]').should('not.exist')
      cy.get('[data-cy="whatsapp-own-templates"]').should('exist')
      cy.get('[data-cy="whatsapp-template-new"]').should('not.exist')
      // No Save button anywhere.
      cy.get('[data-cy="messages-settings"]').contains('button', /^Save/).should('not.exist')

      // Only the two appointment messages have a switch.
      cy.get('[role="switch"][data-cy^="message-switch-"]').should('have.length', 2)
      cy.get('[data-cy="message-switch-reminder"]').should('have.attr', 'aria-checked', 'true').click()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { appointment_reminder_enabled: false })
      cy.get('[data-cy="message-switch-reminder"]').should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      row('reminder').find('[data-cy="message-channels"]').should('contain', 'Off')
      // The switch is not a way into the panel.
      cy.get('[data-cy="message-panel"]').should('not.exist')
      accountRow(account.accountId, 'appointment_reminder_enabled').its('appointment_reminder_enabled').should('eq', false)
    })
  })

  it('ticking Email in the confirmation saves the channels and shows the email to write', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      ready()

      row('confirmation').click('left')
      cy.get('[data-cy="message-panel"]').within(() => {
        cy.get('[data-cy="channel-whatsapp"]').should('be.checked')
        cy.get('[data-cy="channel-email"]').should('not.be.checked')
        cy.get('[data-cy="email-subject"]').should('not.exist')
        cy.get('[data-cy="email-preview"]').should('not.exist')

        cy.get('[data-cy="channel-email"]').check()
      })
      cy.wait('@saveAccount').its('request.body.appointment_confirmation_channels').should('have.members', ['whatsapp', 'email'])
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.get('[data-cy="message-panel"]').within(() => {
        cy.get('[data-cy="email-subject"]').should('be.visible').and('have.value', '')
        cy.get('[data-cy="email-preview"]').should('exist')
        // Nothing written yet: the email would not be sent, and it says so.
        cy.get('[data-cy="messages-email-incomplete"]').should('be.visible')
      })
      row('confirmation').find('[data-cy="message-channels"]').should('contain', 'WhatsApp · Email')
      accountRow(account.accountId, 'appointment_confirmation_channels').its('appointment_confirmation_channels').should('have.members', ['whatsapp', 'email'])
    })
  })

  it('saves who receives the booking alert when the field is left', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/messages')
      ready()

      row('staff_booking').should('contain', 'Nobody receives it yet')
      row('staff_booking').find('[data-cy="message-open"]').click()
      cy.get('[data-cy="message-panel"] [data-cy="booking-notify-email"]').type('recepcion@clinica-prueba.test').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { online_booking_notify_email: 'recepcion@clinica-prueba.test' })
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      accountRow(account.accountId, 'online_booking_notify_email, new_lead_notify_email').should('deep.equal', {
        online_booking_notify_email: 'recepcion@clinica-prueba.test',
        new_lead_notify_email: null,
      })

      cy.get('[data-cy="side-panel-close"]').click()
      row('staff_booking').should('contain', 'To recepcion@clinica-prueba.test')
      row('staff_booking').find('[data-cy="message-channels"]').should('contain', 'Email')
    })
  })

  it('saves the website chat as it changes, with no Save button', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/webchat')
      cy.get('[data-cy="webchat-settings"][data-ready="true"]')

      cy.get('[data-cy="webchat-enabled"]').should('have.attr', 'role', 'switch').and('have.attr', 'aria-checked', 'false').click()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { webchat_enabled: true })
      cy.get('[data-cy="webchat-enabled"]').should('have.attr', 'aria-checked', 'true')

      cy.get('[data-cy="webchat-greeting"]').type('Hola, ¿en qué te ayudamos?').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { webchat_greeting: 'Hola, ¿en qué te ayudamos?' })
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      accountRow(account.accountId, 'webchat_enabled, webchat_greeting').should('deep.equal', { webchat_enabled: true, webchat_greeting: 'Hola, ¿en qué te ayudamos?' })
    })
  })
})
