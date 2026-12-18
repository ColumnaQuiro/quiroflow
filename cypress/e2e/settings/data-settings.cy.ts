// Settings > Data and Developers after the redesign: Import says how far each
// step got (canvas «Ajustes 10», proposal B), Files is no longer a tab -- its
// missing files are fetched from Import and compression runs by itself -- and
// Webhooks moves under Developers beside API & Tokens.

describe('Data and developer settings', () => {
  it('lists Import under Data, Webhooks under Developers, and sends the old file pages to Import', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/import')
      cy.get('[data-cy="import-settings"][data-ready="true"]')
      // Its own group across the top; the rest are on the Settings home.
      cy.get('[data-cy="settings-tabs"]').contains('a', 'Import').should('have.attr', 'href', '/settings/import')
      cy.get('[data-cy="settings-tabs"]').should('not.contain', 'Files')
      cy.visit('/settings')
      cy.get('[data-group="data"]').should('contain', 'Import').and('not.contain', 'Files').and('not.contain', 'Migrate Attachments').and('not.contain', 'Compress Files')
      cy.get('[data-group="developers"] [data-cy="settings-home-link-webhooks"]').should('have.attr', 'href', '/settings/webhooks')

      for (const old of ['/settings/files', '/settings/migrate-attachments', '/settings/compress-files']) {
        cy.visit(old)
        cy.location('pathname').should('eq', '/settings/import')
      }

      // Stripe subscriptions left Import for Settings › Payments, under the
      // Stripe connection; the old address opens them there.
      cy.visit('/settings/import?source=stripe')
      cy.location('pathname').should('eq', '/settings/payments')
      cy.location('search').should('contain', 'open=stripe-subscriptions')
      cy.get('[data-cy="stripe-subscriptions-panel"]').should('be.visible')
    })
  })

  it('says which files came across without content, fetches them from Import, and compresses the rest without a button', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Pedro', lastName: 'Sanz' }).then((p) => {
        const base = { accountId: account.accountId, patientId: p.id }
        cy.task('db:createPatientFile', { ...base, fileName: 'Radiografia.pdf', storagePath: null, externalReference: '4411' })
        cy.task('db:createPatientFile', { ...base, fileName: 'Informe.pdf', externalReference: '4412' })
        cy.task('db:createPatientFile', { ...base, fileName: 'Consentimiento.pdf', compressed: true })
      })
      cy.intercept('POST', '/api/internal/compress-existing-files').as('compress')
      cy.login(account.email, account.password)
      cy.visit('/settings/import?source=practicehub')
      cy.get('[data-cy="import-settings"][data-ready="true"]')

      // PracticeHub listed two files; one came with its content.
      cy.get('[data-cy="import-step"][data-step="file_attachments"][data-state="done"]').within(() => {
        cy.get('[data-cy="import-step-source"]').should('have.text', '2')
        cy.get('[data-cy="import-step-status"]').should('have.text', '1')
        cy.get('[data-cy="import-step-note"]').should('have.text', '1 without content')
        cy.get('[data-cy="import-fetch-missing"]').should('contain.text', 'Fetch 1').click()
      })
      cy.get('[data-cy="import-panel"] h2').first().should('have.text', 'Files · PracticeHub')
      cy.location('search').should('contain', 'type=file_attachments')

      // The file never compressed is, with nobody pressing anything. (The
      // seeded file has no bytes in storage: the job marks it done anyway so
      // it is not retried for ever.)
      cy.wait('@compress')
      cy.task<{ file_name: string; compressed_at: string | null }[]>('db:selectRows', { table: 'patient_files', columns: 'file_name, compressed_at', match: { account_id: account.accountId } }).then((rows) => {
        const informe = rows.find((r) => r.file_name === 'Informe.pdf')
        expect(informe?.compressed_at, 'Informe.pdf compressed').to.not.eq(null)
      })
    })
  })

  it('says under each import step how many records it has brought across', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana', externalReference: 'PH-100' })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Luis', externalReference: 'PH-101' })
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Typed by hand' })
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita' })
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste' })
      cy.login(account.email, account.password)
      cy.visit('/settings/import?type=not-a-step')
      cy.get('[data-cy="import-settings"][data-ready="true"]')

      // An address naming no step opens nothing rather than a blank panel;
      // a clinic that has imported before lands on PracticeHub.
      cy.get('[data-cy="import-panel"]').should('not.exist')
      cy.get('[data-cy="import-source"]').should('have.value', 'practicehub')
      cy.get('[data-step="patients"][data-state="done"] [data-cy="import-step-status"]').should('have.text', '2')
      // Types carry no PracticeHub reference: the step is done once the
      // clinic has them, which it needs before Appointments runs.
      cy.get('[data-step="appointment_types"][data-state="done"] [data-cy="import-step-status"]').should('have.text', '2')
      // Appointments is next: nothing of it has come across.
      cy.get('[data-cy="import-next"]').should('have.attr', 'data-step', 'appointments')
      cy.get('[data-cy="import-progress"]').should('have.attr', 'data-done', '2')
      // Nothing has run «Comprobar la migración» here: PracticeHub's own count is unknown, not made up.
      cy.get('[data-step="patients"] [data-cy="import-step-source"]').should('have.text', '—')

      cy.get('[data-cy="import-source"]').select('other')
      cy.location('search').should('include', 'source=other')
      cy.get('[data-cy="import-next"]').should('have.attr', 'data-step', 'patients')
      cy.get('[data-cy="import-next-open"]').click()
      cy.get('[data-cy="import-panel"] input[type=file]').should('exist')
    })
  })

  it('makes a token in a side panel, shows it once, and revokes it through a dialog', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/developers')
      cy.get('[data-cy="developers-settings"][data-ready="true"]')

      cy.get('[data-cy="token-new"]').click()
      cy.get('[data-cy="token-panel"]').within(() => {
        cy.get('[data-cy="token-name"]').should('have.focus').type('Booking widget')
        cy.get('[data-cy="token-create"]').click()
        cy.get('[data-cy="token-error"]').should('contain', 'at least one')
        cy.get('[data-cy="token-scope"][value="appointments:read"]').check()
        cy.get('[data-cy="token-create"]').click()
      })
      cy.get('[data-cy="token-panel"]').should('not.exist')
      cy.get('[data-cy="token-raw"]').invoke('text').should('match', /^qf_live_[0-9a-f]{48}$/)
      // What it can do, in words rather than scope names.
      cy.contains('[data-cy="token-row"]', 'Booking widget').should('contain', 'Appointments: view').and('not.contain', 'appointments:read').and('contain', 'Never')

      cy.contains('[data-cy="token-row"]', 'Booking widget').find('[data-cy="token-menu"]').click()
      cy.contains('[data-cy="token-row"]', 'Booking widget').find('[data-cy="token-revoke"]').click()
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Revoke token').click()
      cy.get('[data-cy="token-row"]').should('not.exist')
    })
  })

  it('rotates a token: the new one shown once, the old one kept for the grace period', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes: ['patients:read'] }).then(({ token: oldRaw }) => {
        const call = (raw: string) => cy.request({ url: '/api/public/v1/patients', headers: { Authorization: `Bearer ${raw}` }, failOnStatusCode: false }).its('status')

        cy.login(account.email, account.password)
        cy.visit('/settings/developers')
        cy.get('[data-cy="developers-settings"][data-ready="true"]')
        cy.get('[data-cy="token-row"]').should('have.length', 1)

        cy.get('[data-cy="token-row"]').find('[data-cy="token-menu"]').click()
        cy.get('[data-cy="token-row"]').find('[data-cy="token-rotate"]').click()
        cy.get('[data-cy="token-rotate-dialog"]').find('[data-cy="token-grace-24"]').should('be.checked')
        cy.get('[data-cy="confirm-dialog"]').contains('button', 'Make the new token').click()

        cy.get('[data-cy="token-raw"]').invoke('text').should('match', /^qf_live_[0-9a-f]{48}$/).then((newRaw) => {
          expect(newRaw).not.to.eq(oldRaw)
          // Both work while the old one is in its grace period; the new one
          // carries the same scopes.
          call(newRaw).should('eq', 200)
          call(oldRaw).should('eq', 200)
          cy.task<{ scopes: string[] }[]>('db:selectRows', { table: 'api_tokens', columns: 'scopes', match: { account_id: account.accountId } }).then((rows) => {
            expect(rows.map((r) => r.scopes)).to.deep.eq([['patients:read'], ['patients:read']])
          })

          cy.get('[data-cy="token-row"]').should('have.length', 2)
          cy.get('[data-cy="token-expires-soon"]').should('have.length', 1).and('contain', '24 h')

          // Rotating the new one with no grace period stops it at once.
          cy.contains('[data-cy="token-row"]', newRaw.slice(0, 16)).find('[data-cy="token-menu"]').click()
          cy.contains('[data-cy="token-row"]', newRaw.slice(0, 16)).find('[data-cy="token-rotate"]').click()
          cy.get('[data-cy="token-grace-0"]').check()
          cy.get('[data-cy="confirm-dialog"]').contains('button', 'Make the new token').click()
          cy.get('[data-cy="token-raw"]').invoke('text').should('not.eq', newRaw)
          call(newRaw).should('eq', 401)
        })
      })
    })
  })

  it('adds an endpoint, logs what the database sends it, and deletes it through a dialog', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/webhooks')
      cy.get('[data-cy="webhooks-settings"][data-ready="true"]')
      cy.get('[data-cy="webhooks-empty"]')

      cy.get('[data-cy="webhook-new"]').click()
      cy.get('[data-cy="webhook-panel"]')
      cy.get('[data-cy="webhook-url"]').should('have.focus').type('http://insecure.example.test/hook')
      cy.get('[data-event="appointment.created"]').check()
      cy.get('[data-cy="webhook-save"]').click()
      // Patient data goes out in the body; plain http is refused.
      cy.get('[data-cy="webhook-error"]').should('contain', 'https://')
      cy.get('[data-cy="webhook-url"]').clear().type('https://hooks.example.test/quiroflow')
      cy.get('[data-cy="webhook-save"]').click()
      cy.get('[data-cy="webhook-panel"]').should('not.exist')
      cy.contains('[data-cy="webhook-row"]', 'https://hooks.example.test/quiroflow').should('contain', 'Appointments: created').and('contain', 'Nothing sent yet')

      // The trigger writes a delivery row whatever the far end answers.
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Marta' }).then((p) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, startsAt: new Date(Date.now() + 86400000).toISOString() })
      })
      cy.get('[data-cy="webhook-open"]').click()
      cy.get('[data-cy="webhook-log"]').should('contain', 'appointment.created')

      // The panel saves as it changes: another event, kept after a reload.
      cy.get('[data-cy="webhook-panel"] [data-event="patient.created"]').check()
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="webhook-panel"]').should('not.exist')

      cy.get('[data-cy="webhook-enabled"]').click().should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.reload()
      cy.get('[data-cy="webhooks-settings"][data-ready="true"]')
      cy.get('[data-cy="webhook-enabled"]').should('have.attr', 'aria-checked', 'false')
      cy.get('[data-cy="webhook-events"]').should('contain', 'Patients: created').and('contain', 'Appointments: created')

      cy.get('[data-cy="webhook-open"]').click()
      cy.get('[data-cy="webhook-delete"]').click()
      cy.get('[data-cy="confirm-dialog"]').contains('button', 'Delete endpoint').click()
      cy.get('[data-cy="webhooks-empty"]')
    })
  })

  it('keeps Webhooks for whoever can see API & Tokens, not whoever can import', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { settings_access: true, data_admin: true, developers_access: false } })
      const email = `datanodev-${Date.now()}@example.test`
      const password = 'Test1234!'
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password, fullName: 'Data Sin Dev' }).then(() => {
        cy.login(email, password)
        cy.visit('/settings/import')
        cy.get('[data-cy="import-settings"][data-ready="true"]')
        cy.visit('/settings')
        cy.get('[data-cy="settings-home-link-import"]')
        cy.get('[data-cy="settings-home-link-webhooks"]').should('not.exist')
        cy.visit('/settings/webhooks')
        cy.location('pathname', { timeout: 20000 }).should('eq', '/dashboard')
      })
    })
  })
})
