// Found in the review round after the settings redesign (#495, #497, #498).
// Each of these passed every existing spec, because none of them exercised
// the input or the figure involved.

describe('Settings review fixes', () => {
  it('saves a typed receipt number without breaking the page, onto the counter receipts use', () => {
    // A number input's v-model hands back a Number; the page called .trim()
    // on it, so typing a digit broke Invoicing and Save stuck on "Saving…".
    // And until 30 Sep 2026 it saved a column nothing read: receipts kept
    // their old numbering whatever was typed here.
    cy.seedStaffAccount().then((account) => {
      cy.intercept('POST', '**/rest/v1/rpc/set_receipt_numbering').as('saveReceipts')
      cy.login(account.email, account.password)
      cy.visit('/settings/receipts')
      cy.get('[data-cy="receipt-settings"][data-ready="true"]')

      // Saved when the field is left, not on every keystroke.
      cy.get('[data-cy="receipt-next"]').clear().type('1208')
      cy.get('[data-cy="receipt-preview"]').should('have.text', 'INV-1208')
      cy.get('[data-cy="receipt-next"]').blur()
      cy.wait('@saveReceipts').its('request.body.p_next_receipt').should('eq', 1208)
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.task<string>('db:issueReceiptNumber', { accountId: account.accountId }).should('eq', 'INV-1208')

      // Back would hand out a number already on a receipt.
      cy.reload()
      cy.get('[data-cy="receipt-settings"][data-ready="true"]')
      cy.get('[data-cy="receipt-next"]').should('have.value', '1209').clear().type('5')
      cy.get('[data-cy="receipt-numbering-error"]').should('contain', 'only move forward')
    })
  })

  it('refuses a bono or a plan with no price, rather than saving it at 0 €', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)

      cy.visit('/settings/packages')
      cy.get('[data-cy="settings-list"][data-ready="true"]')
      cy.clickUntil('[data-cy="package-add"]', '[data-cy="package-form"]')
      cy.get('[data-cy="package-name-input"]').type('Bono sin precio')
      cy.get('[data-cy="package-save"]').click()
      cy.get('[data-cy="package-form"]').should('contain', 'a price')
      cy.contains('[data-cy="package-row"]', 'Bono sin precio').should('not.exist')

      cy.visit('/settings/memberships')
      cy.get('[data-cy="settings-list"][data-ready="true"]')
      cy.clickUntil('[data-cy="membership-add"]', '[data-cy="membership-form"]')
      cy.get('[data-cy="membership-name-input"]').type('Plan sin precio')
      cy.get('[data-cy="membership-save"]').click()
      cy.get('[data-cy="membership-form"]').should('contain', 'a price')
      cy.contains('[data-cy="membership-row"]', 'Plan sin precio').should('not.exist')
    })
  })

  it('keeps a charged service, whoever asks to delete it', () => {
    // The page counts only receipts its user can open; the database sees them
    // all and refuses.
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createServiceProduct', { accountId: account.accountId, name: 'Radiografía', priceCents: 4500 }).then((service) => {
        cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rosa' }).then((patient: any) => {
          cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4500, status: 'unpaid' }).then((inv: any) => {
            cy.task('db:chargeService', { accountId: account.accountId, invoiceId: inv.id, serviceId: service.id, priceCents: 4500 })
            cy.task('db:deleteServiceProduct', { serviceId: service.id }).its('code').should('eq', '23503')
          })
        })
      })
    })
  })

  it('prints the account balance the patient list shows', () => {
    // It used to take the statement's running sum, which counts a payment
    // made from credit, and the credit it came from, twice.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Berta', lastName: 'Balance' }).then((patient: any) => {
        cy.task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 11500, method: 'cash' })
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 4000, status: 'unpaid' }).then((inv: any) => {
          cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
          cy.login(account.email, account.password)
          cy.visit('/settings/receipts')
          cy.get('[data-cy="receipt-settings"][data-ready="true"]')
          cy.get('[data-cy="receipt-show-account"]').should('have.attr', 'aria-checked', 'false').click()
          cy.wait('@saveAccount')

          cy.task<number>('db:liveBalance', { patientId: patient.id }).then((cents) => {
            // es-ES, as every amount in this PDF: decimal comma, then Intl's
            // non-breaking space and the euro sign, which the extractor reads
            // back as \u0080 (WinAnsi as latin1). Under 1.000 € here, so no
            // thousands separator to account for.
            const amount = (Math.abs(cents) / 100).toFixed(2).replace('.', ',')
            const expected = new RegExp(`Saldo de la cuenta \\(${cents < 0 ? 'pendiente' : 'a favor'}\\): ${amount}\u00a0\u0080`)
            cy.request({ url: `/api/invoices/${inv.id}/pdf`, encoding: 'binary' })
              .then((res) => cy.task('pdf:text', { binary: res.body }))
              .then((texts) => expect((texts as string[]).join('\n')).to.match(expected))
          })
        })
      })
    })
  })
})

// Found in the review round after #500, #501 and #503.
describe('Settings review fixes, second round', () => {
  it('keeps the manual WhatsApp setup open while its account ID is typed', () => {
    // It was bound to the account ID itself, so the first character folded
    // the section shut around the field being typed in.
    cy.seedStaffAccount().then((account) => {
      // The manual setup is only offered to a clinic on its own Meta app.
      cy.task('db:setWhatsappAppSecret', { accountId: account.accountId, appSecret: 'own-app-secret' })
      cy.login(account.email, account.password)
      // It is a panel off WhatsApp's row in Integraciones now.
      cy.visit('/settings/integrations')
      cy.get('[data-cy="integrations"][data-ready="true"]', { timeout: 30_000 })
      cy.get('[data-cy="integration-connect-whatsapp"]').click()
      cy.get('[data-cy="whatsapp-open-manual"]').click()
      cy.get('[data-cy="whatsapp-manual"]').should('be.visible')
      cy.get('#wa-waba').type('123456789012345')
      cy.get('[data-cy="whatsapp-manual"]').should('be.visible')
      cy.get('#wa-waba').should('have.value', '123456789012345')
      cy.get('#wa-token').should('be.visible')
    })
  })

  it('keeps a saved reply open when its save failed, with the edit still there', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/saved-replies')
      cy.get('[data-cy="replies-settings"][data-ready="true"]')
      // Each reply saves itself a moment after typing stops.
      cy.intercept('PATCH', '**/rest/v1/saved_replies*').as('saveReply')
      // Each reply opens in a side panel (canvas «Ajustes 11»).
      cy.get('[data-cy="reply-new"]').click()
      cy.get('[data-cy="reply-title"]').clear().type('Horario')
      cy.wait('@saveReply')
      cy.contains('[data-cy="reply-row"]', 'Horario')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="reply-editor"]').should('not.exist')
      cy.get('[data-cy="reply-new"]').click()
      cy.get('[data-cy="reply-title"]').clear().type('Parking')
      cy.wait('@saveReply')
      cy.contains('[data-cy="reply-row"]', 'Parking')

      // Closing the panel saves first; a save that fails keeps it open with the edit.
      cy.intercept('PATCH', '**/rest/v1/saved_replies*', { statusCode: 500, body: { message: 'Network down' } }).as('failSave')
      cy.get('[data-cy="reply-body"]').type('Hay un parking enfrente.')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.wait('@failSave')
      cy.get('[data-cy="reply-editor"]').should('exist')
      cy.get('[data-cy="reply-title"]').should('have.value', 'Parking')
      cy.get('[data-cy="reply-body"]').should('have.value', 'Hay un parking enfrente.')
      // The panel says it was not saved; the toast beside it says why.
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'error')
    })
  })

  it('previews each paragraph of the email on its own line', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/messages?open=confirmation')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('[data-cy="message-panel"]').within(() => {
        cy.get('[data-cy="channel-email"]').check()
        cy.get('[contenteditable="true"]').first().clear().type('Hola{enter}Tu cita es mañana')
        cy.get('[data-cy="email-preview"] .whitespace-pre-line').should(($el) => {
          expect($el[0].innerText).to.eq('Hola\nTu cita es mañana')
        })
      })
    })
  })

  it('saves the reminder days picked, and a cleared booking-days box as the default', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)

      cy.visit('/settings/messages?open=reminder')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      // The reminder's lead is a choice of days now (sent at 10:00 that day),
      // so there is no box to clear: what is picked is what is saved, at once.
      cy.get('[data-cy="message-panel"] [data-cy="reminder-days"]').select('2 days before')
      cy.wait('@saveAccount').its('request.body').should('deep.eq', { appointment_reminder_days_before: 2 })
      cy.get('[data-cy="whatsapp-default-row"][data-default-key="reminder"]').should('contain', '2 days before')

      cy.visit('/settings/online-booking')
      cy.get('[data-cy="booking-settings"][data-ready="true"]')
      // A cleared box is not a number Postgres takes: it waits, unsaved, and
      // the number typed next is what is written -- that column alone.
      cy.get('[data-cy="booking-max-days"]').clear().type('120')
      cy.wait('@saveAccount').its('response.statusCode').should('be.lessThan', 300)
      cy.get('@saveAccount').its('request.body').should('deep.eq', { online_booking_max_days_ahead: 120 })
    })
  })

  it('gates Messages and Saved Replies on communication settings, like the menu does', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { settings_access: true, communication_config: false } })
      const email = `nocomms-${Date.now()}@example.test`
      const password = 'Test1234!'
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password, fullName: 'Sin Comunicación' }).then(() => {
        cy.login(email, password)
        for (const path of ['/settings/messages', '/settings/saved-replies']) {
          cy.visit(path)
          cy.location('pathname', { timeout: 20000 }).should('eq', '/dashboard')
        }
      })
    })
  })
})
