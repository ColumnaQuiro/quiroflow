// Settings > Rooms, Origen (referral sources), Packages / Bonos and
// Memberships: the list pages redesigned together.

describe('Settings list pages', () => {
  it('adds a room under its clinic and renames it in place', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/rooms')
      cy.get('[data-cy="settings-list"][data-ready="true"]')

      cy.get('[data-cy="room-add"]').click()
      cy.get('[data-cy="room-new-name"]').type('Sala Norte')
      cy.get('[data-cy="room-new-save"]').click()
      cy.contains('[data-cy="room-name"]', 'Sala Norte').should('be.visible')

      // Esc leaves the name as it was; Enter saves.
      cy.get('button[aria-label="Rename Sala Norte"]').click()
      cy.get('[data-cy="room-rename"]').clear().type('Otra{esc}')
      cy.contains('[data-cy="room-name"]', 'Sala Norte').should('be.visible')
      cy.get('button[aria-label="Rename Sala Norte"]').click()
      cy.get('[data-cy="room-rename"]').clear().type('Sala Sur{enter}')
      cy.contains('[data-cy="room-name"]', 'Sala Sur').should('be.visible')

      // Deleting says what happens to the calendar before it happens.
      cy.get('button[aria-label="Delete Sala Sur"]').click()
      cy.get('[data-cy="confirm-dialog"]').should('contain', 'without a room').contains('button', 'Delete room').click()
      cy.contains('[data-cy="room-name"]', 'Sala Sur').should('not.exist')
    })
  })

  it('orders the Origen options by dragging, renames one with its patients, and switches one off with the eye', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createReferralSource', { accountId: account.accountId, name: 'Cartel del barrio' })
      cy.task('db:createReferralSource', { accountId: account.accountId, name: 'Radio local' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nuria', referralSource: 'Cartel del barrio' }).as('nuria')

      cy.intercept('POST', '**/rest/v1/rpc/rename_referral_source').as('rename')
      cy.login(account.email, account.password)
      cy.visit('/settings/referral-sources')
      cy.get('[data-cy="settings-list"][data-ready="true"]')
      const expectOrder = (names: string[]) =>
        cy.get('[data-cy="source-row"]').should(($rows) => {
          expect([...$rows].map((r) => `${r.getAttribute('data-name')}:${r.getAttribute('data-status')}`)).to.deep.equal(names)
        })

      // Every account starts with its fixed patient option, at the top: it
      // can be renamed and moved, never switched off.
      // Status in words; no counts and no bin, whether or not anybody has it.
      expectOrder(['Paciente:active', 'Cartel del barrio:active', 'Radio local:active'])
      cy.get('[data-cy="source-row"][data-name="Paciente"] [data-cy="source-status"]').should('have.text', 'Always on')
      cy.get('[data-cy="source-row"][data-name="Paciente"] [data-cy="source-toggle"]').should('not.exist')
      cy.get('[data-cy="source-row"][data-name="Cartel del barrio"] [data-cy="source-status"]').should('have.text', 'Active')
      cy.get('[data-cy="settings-list"]').should('not.contain', 'patient')
      cy.get('[data-cy="source-delete"]').should('not.exist')

      // A new option goes last, and is moved up with its handle.
      cy.get('[data-cy="source-add"]').click()
      cy.get('[data-cy="source-new-name"]').type('Folleto{enter}')
      expectOrder(['Paciente:active', 'Cartel del barrio:active', 'Radio local:active', 'Folleto:active'])
      cy.get('[data-cy="source-row"][data-name="Folleto"] [data-cy="source-drag-handle"]').trigger('keydown', { key: 'ArrowUp' })
      expectOrder(['Paciente:active', 'Cartel del barrio:active', 'Folleto:active', 'Radio local:active'])
      cy.get('[data-cy="source-row"][data-name="Folleto"] [data-cy="source-drag-handle"]').trigger('keydown', { key: 'ArrowUp' })
      expectOrder(['Paciente:active', 'Folleto:active', 'Cartel del barrio:active', 'Radio local:active'])
      // How many saves that took is not fixed: the seeded options have no
      // order, so adding one renumbers the list first. cy.task does not retry,
      // so read the table until the last save has landed.
      const savedOrder = (want: string[], triesLeft = 40): void => {
        cy.task<{ name: string; sort_order: number }[]>('db:selectRows', { table: 'referral_sources', columns: 'name, sort_order', match: { account_id: account.accountId } }).then((rows) => {
          const got = rows.sort((x, y) => x.sort_order - y.sort_order).map((r) => r.name)
          if (triesLeft > 0 && JSON.stringify(got) !== JSON.stringify(want)) {
            cy.wait(250)
            savedOrder(want, triesLeft - 1)
          } else {
            expect(got).to.deep.equal(want)
          }
        })
      }
      savedOrder(['Paciente', 'Folleto', 'Cartel del barrio', 'Radio local'])

      // Dragged by the handle instead: the row lifts, and lands past its neighbour.
      const folleto = '[data-cy="source-row"][data-name="Folleto"]'
      cy.get(`${folleto} [data-cy="source-drag-handle"]`).then(($handle) => {
        const box = $handle[0]!.getBoundingClientRect()
        const at = (dy: number) => ({ button: 0, pointerId: 1, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 + dy, force: true })
        cy.wrap($handle).trigger('pointerdown', at(0)).trigger('pointermove', at(10)).trigger('pointermove', at(50))
        cy.get(folleto).should('have.attr', 'data-lifted', 'up')
        cy.wrap($handle).trigger('pointerup', at(50))
      })
      expectOrder(['Paciente:active', 'Cartel del barrio:active', 'Folleto:active', 'Radio local:active'])
      cy.get(folleto).should('not.have.attr', 'data-lifted')
      cy.get(`${folleto} [data-cy="source-drag-handle"]`).trigger('keydown', { key: 'ArrowUp' })
      expectOrder(['Paciente:active', 'Folleto:active', 'Cartel del barrio:active', 'Radio local:active'])
      savedOrder(['Paciente', 'Folleto', 'Cartel del barrio', 'Radio local'])

      // Renaming takes the patients who have it along.
      cy.get('button[aria-label="Rename Cartel del barrio"]').click()
      cy.get('[data-cy="source-rename"]').clear().type('Cartel{enter}')
      cy.wait('@rename').its('response.statusCode').should('eq', 200)
      cy.get('[data-cy="source-row"][data-name="Cartel"]').should('exist')
      cy.get<{ id: string }>('@nuria').then((nuria) => {
        cy.task<{ referral_source: string }[]>('db:selectRows', { table: 'patients', columns: 'referral_source', match: { id: nuria.id } }).its('0.referral_source').should('eq', 'Cartel')
      })

      // Off with the eye: to the end, inactive, and still on the patient.
      cy.get('[data-cy="source-row"][data-name="Cartel"] [data-cy="source-toggle"]').click()
      expectOrder(['Paciente:active', 'Folleto:active', 'Radio local:active', 'Cartel:inactive'])
      cy.get('[data-cy="source-row"][data-name="Cartel"] [data-cy="source-status"]').should('have.text', 'Inactive')
      cy.get('[data-cy="source-row"][data-name="Cartel"] [data-cy="source-drag-handle"]').should('not.exist')

      // Add patient offers the active ones, in this order.
      cy.visit('/patients')
      cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-patient]')
      cy.get('[data-cy=new-menu-patient]').click()
      cy.get('#referral-source option').should(($o) => {
        expect([...$o].map((o) => (o as HTMLOptionElement).value)).to.deep.equal(['', 'Paciente', 'Folleto', 'Radio local'])
      })

      // The same eye brings it back, at the end of the active ones.
      cy.visit('/settings/referral-sources')
      cy.get('[data-cy="settings-list"][data-ready="true"]')
      cy.get('[data-cy="source-row"][data-name="Cartel"] [data-cy="source-toggle"]').click()
      expectOrder(['Paciente:active', 'Folleto:active', 'Radio local:active', 'Cartel:active'])
    })
  })

  it('creates a bono showing its price per session, then edits it in its panel', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/packages')
      cy.get('[data-cy="settings-list"][data-ready="true"]')

      cy.clickUntil('[data-cy="package-add"]', '[data-cy="package-form"]')
      cy.get('[data-cy="package-name-input"]').type('Bono prueba')
      cy.get('[data-cy="package-sessions-input"]').clear().type('8')
      cy.get('[data-cy="package-price-input"]').type('200,00')
      cy.get('[data-cy="package-per-session"]').should('contain', '25,00')
      cy.get('[data-cy="package-save"]').click()

      // Settings shows no sales: the row is the bono, its price and its rate.
      cy.contains('[data-cy="package-row"]', 'Bono prueba').as('row')
      cy.get('@row').should('contain', '8 sessions').and('contain', '25,00').and('not.contain', 'sold')

      // Already open, the panel now saves each field as it is left.
      cy.get('[data-cy="package-sessions-input"]').clear().type('10').blur()
      cy.get('[data-cy="settings-saved"]').should('exist')
      cy.contains('[data-cy="package-row"]', 'Bono prueba').should('contain', '10 sessions').and('contain', '20,00')
      cy.task<{ session_count: number }[]>('db:selectRows', { table: 'packages', columns: 'session_count', match: { account_id: account.accountId } }).its('0.session_count').should('eq', 10)
    })
  })

  it('keeps how often a membership plan charges', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/memberships')
      cy.get('[data-cy="settings-list"][data-ready="true"]')

      cy.clickUntil('[data-cy="membership-add"]', '[data-cy="membership-form"]')
      cy.get('[data-cy="membership-name-input"]').type('Trimestral')
      cy.get('[data-cy="membership-price-input"]').type('120,00')
      cy.get('[data-cy="membership-period-input"]').select('3 months')
      cy.get('[data-cy="membership-save"]').click()

      cy.contains('[data-cy="membership-row"]', 'Trimestral').find('[data-cy="membership-price"]').should('contain', '/ 3 months')
      cy.task<{ name: string; billing_interval: string; billing_interval_count: number }[]>('db:membershipTemplatesFor', { accountId: account.accountId }).then((rows) => {
        const plan = rows.find((r) => r.name === 'Trimestral')
        expect(plan).to.include({ billing_interval: 'month', billing_interval_count: 3 })
      })
    })
  })

  it('puts memberships in the order the clinic drags them to, and keeps it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/memberships')
      cy.get('[data-cy="settings-list"][data-ready="true"]')
      for (const name of ['Alfa', 'Beta', 'Gamma']) {
        cy.clickUntil('[data-cy="membership-add"]', '[data-cy="membership-form"]')
        cy.get('[data-cy="membership-name-input"]').type(name)
        cy.get('[data-cy="membership-price-input"]').type('50,00')
        cy.get('[data-cy="membership-save"]').click()
        cy.contains('[data-cy="membership-row"]', name).should('exist')
      }
      const order = (names: string[]) =>
        cy.get('[data-cy="membership-row"]').should(($r) => expect([...$r].map((r) => names.find((n) => r.textContent!.includes(n)))).to.deep.eq(names))
      order(['Alfa', 'Beta', 'Gamma'])

      // Twice in a row with the arrows: the focus follows the row.
      cy.get('[data-cy="membership-drag-handle"]').last().focus().trigger('keydown', { key: 'ArrowUp' })
      order(['Alfa', 'Gamma', 'Beta'])
      cy.focused().should('have.attr', 'data-cy', 'membership-drag-handle').trigger('keydown', { key: 'ArrowUp' })
      order(['Gamma', 'Alfa', 'Beta'])
      cy.get('[data-cy="settings-saved"]').should('exist')
      cy.reload()
      order(['Gamma', 'Alfa', 'Beta'])
    })
  })
})
