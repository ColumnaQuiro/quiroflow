// One taxpayer per account: every factura carries the oldest clinic's legal
// name and NIF (fill_factura_issuer, record_factura_alta). Until 30 Sep 2026
// the other clinics asked for a NIF they never used, and the oldest one could
// be deleted -- changing the obligado midway through a VeriFactu chain. And
// IVA on facturas was an account setting nobody could reach from Settings.

function factura(account: { accountId: string; clinicId: string }, opts: { number: string; amountCents: number; taxFromAccount?: boolean }) {
  return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana' }).then((p) =>
    cy.task<{ id: string }>('db:createPayment', { accountId: account.accountId, patientId: p.id, amountCents: opts.amountCents, method: 'cash' }).then((pay) =>
      cy
        .task<{ id: string }>('db:createFactura', {
          accountId: account.accountId,
          patientId: p.id,
          paymentId: pay.id,
          number: opts.number,
          description: 'Sesión',
          amountCents: opts.amountCents,
          taxFromAccount: opts.taxFromAccount,
        })
        .then(() => cy.task<any[]>('db:facturasFor', { patientId: p.id }).its(0)),
    ),
  )
}

describe('The clinic facturas are issued under, and IVA', () => {
  it('keeps the fiscal clinic once facturas exist, and tells the other locations whose NIF they use', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createClinic', { accountId: account.accountId, name: 'Sede Centro' }).then((centro) => {
        factura(account, { number: 'F-2026-0001', amountCents: 4500 })
        cy.login(account.email, account.password)

        // One line under the list names the location whose NIF every factura carries.
        cy.visit('/settings/clinics')
        cy.get('[data-cy="clinic-card-fiscal"]').should('have.length', 1).and('contain.text', 'Main Location')

        // The fiscal data is edited in Invoicing, one row per location: the
        // other location says whose NIF it uses and has no NIF of its own.
        cy.visit(`/settings/invoicing#fiscal-${centro.id}`)
        cy.get(`#fiscal-${centro.id} [data-cy="clinic-fiscal-elsewhere"]`).scrollIntoView().should('be.visible')
        cy.get(`#fiscal-${centro.id} [data-cy="clinic-tax-id"]`).should('not.exist')
        cy.get(`#fiscal-${account.clinicId} [data-cy="fiscal-issuer"]`).should('exist')
        cy.get(`#fiscal-${account.clinicId} [data-cy="fiscal-clinic-toggle"]`).click()
        cy.get(`#fiscal-${account.clinicId} [data-cy="clinic-tax-id"]`).should('exist')

        cy.visit(`/settings/clinics/${account.clinicId}`)
        cy.get('[data-cy="clinic-more"]').click()
        cy.get('[data-cy="clinic-delete-unavailable"]').should('contain', 'facturas are issued under')
        cy.get('[data-cy="clinic-delete"]').should('be.disabled')

        // And the database, whatever the page shows.
        cy.task<{ changed: number; error: string | null }>('db:settingsWriteAsStaff', {
          email: account.email,
          password: account.password,
          table: 'clinics',
          op: 'delete',
          match: { id: account.clinicId },
        }).its('error').should('match', /legal name and NIF/)
      })
    })
  })

  it('issues facturas with IVA once it is switched on, and exempt again once it is off', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/invoicing')
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.get('[data-cy="factura-tax"]').scrollIntoView()
      cy.get('[data-cy="tax-exempt"]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy="tax-exemption-code"]').should('have.value', 'E1')

      // Saved as it is chosen: the rate starts at 21.
      cy.get('[data-cy="tax-taxed"]').click()
      cy.wait('@saveAccount')
      cy.get('[data-cy="tax-rate"]').should('have.value', '21')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')

      // What the patient paid is split, so the total still matches the payment.
      factura(account, { number: 'F-2026-0002', amountCents: 12100, taxFromAccount: true }).then((row: any) => {
        expect(row.tax_rate_bp).to.eq(2100)
        expect(row.tax_base_cents).to.eq(10000)
        expect(row.tax_amount_cents).to.eq(2100)
        expect(row.tax_exemption_code).to.eq(null)
      })

      cy.reload()
      cy.get('[data-cy="tax-taxed"]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy="tax-rate"]').should('have.value', '21')
      cy.get('[data-cy="tax-exempt"]').click()
      cy.wait('@saveAccount')
      factura(account, { number: 'F-2026-0003', amountCents: 4500, taxFromAccount: true }).then((row: any) => {
        expect(row.tax_rate_bp).to.eq(0)
        expect(row.tax_exemption_code).to.eq('E1')
      })
    })
  })

  it('is IGIC for a fiscal address in the Canaries, and can be changed', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateClinic', { clinicId: account.clinicId, address: 'Calle Inventada 1, 35500 Arrecife' })
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/invoicing')
      cy.get('[data-cy="factura-tax"]').scrollIntoView()
      cy.get('[data-cy="tax-type-igic"]').should('have.attr', 'aria-checked', 'true')
      cy.get('[data-cy="tax-exemption-code"]').should('contain', 'Decreto Legislativo 1/2025')

      // A rate starts at the IGIC's general one, and 21 is not one of its own.
      cy.get('[data-cy="tax-taxed"]').click()
      cy.wait('@saveAccount')
      cy.get('[data-cy="tax-rate"]').should('have.value', '7')
      factura(account, { number: 'F-2026-0004', amountCents: 10700, taxFromAccount: true }).then((row: any) => {
        expect(row.tax_type).to.eq('igic')
        expect(row.tax_rate_bp).to.eq(700)
        expect(row.tax_amount_cents).to.eq(700)
      })

      // Changed by hand, against the address: it says so, and it stays.
      cy.get('[data-cy="tax-type-iva"]').click()
      cy.wait('@saveAccount')
      cy.get('[data-cy="tax-rate"]').should('have.value', '21')
      cy.get('[data-cy="tax-type-warning"]').should('be.visible')
      cy.get('[data-cy="tax-exempt"]').click()
      cy.wait('@saveAccount')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')
      cy.reload()
      cy.get('[data-cy="tax-type-iva"]').should('have.attr', 'aria-checked', 'true')
    })
  })

  it('refuses a rate that is not a percentage', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/invoicing')
      cy.get('[data-cy="tax-taxed"]').scrollIntoView().click()
      cy.wait('@saveAccount')
      cy.get('[data-cy="tax-rate"]').clear().type('veintiuno').blur()
      cy.contains('between 0 and 30').should('be.visible')
      // Only the switch to «with IVA», at 21: the word is never saved.
      cy.get('@saveAccount.all').should('have.length', 1)
    })
  })
})
