// The clinic's own logo, name and colour (accounts.patient_app_brand_*).
//
// The logo and colour are free on the booking page, set in Reserva online ›
// Aspecto; inside the patient app they need the «Marca propia» add-on, set up
// in App de pacientes › Marca. None of it reaches a patient's app until the
// account has the add-on -- which the database decides (get_clinic_branding),
// since that is what the app asks, signed out, with nothing but the join code.

interface Branding { name: string; color: string | null; logo_path: string | null; active: boolean }

function brandingFor(slug: string) {
  return cy.task<{ error: string | null; data: Branding | null }>('db:callRpcAsAnon', { fn: 'get_clinic_branding', args: { p_slug: slug } })
}

describe('Settings > clinic brand', () => {
  it('sets the colour free in Online Booking, and gives the app nothing without the add-on', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking#aspecto')

      cy.get('[data-cy=booking-brand-preset-0f766e]').click()
      cy.wait('@saveAccount').its('request.body').should('deep.include', { patient_app_brand_color: '#0f766e' })
      cy.get('[data-cy=booking-brand-colour]').should('have.value', '#0f766e')

      // Saved, and still nothing for a patient's phone to draw with.
      brandingFor(account.accountSlug).then((r) => {
        expect(r.error).to.be.null
        expect(r.data).to.be.null
      })

      // In the app's settings, Marca offers the plans instead of the fields.
      cy.visit('/settings/app#marca')
      cy.get('[data-cy=app-brand]').should('have.attr', 'data-active', 'false')
      cy.get('[data-cy=app-plan-brand-add]').should('contain', '15')
      cy.get('[data-cy=branding-name]').should('not.exist')
    })
  })

  it('edits the name in the app once the account has the add-on, and stops when it is locked', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { patient_app_brand_color: '#be123c' }, match: { id: account.accountId } })
      cy.task('db:updateRows', { table: 'subscriptions', values: { branding_addon: true }, match: { account_id: account.accountId } })
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')

      cy.login(account.email, account.password)
      cy.visit('/settings/app#marca')
      cy.get('[data-cy=app-brand]').should('have.attr', 'data-active', 'true')
      cy.get('[data-cy=app-brand-status]').should('contain', 'Your own brand')
      cy.get('[data-cy=branding-name]').type('Clínica Demo').blur()
      cy.wait('@saveAccount').its('request.body').should('deep.include', { patient_app_brand_name: 'Clínica Demo' })
      cy.get('[data-cy=branding-preview-light] [data-cy=branding-preview-name]').should('have.text', 'Clínica Demo')
      cy.get('[data-cy=branding-preview-light]').should('have.attr', 'style').and('contain', '--color-brand:')

      brandingFor(account.accountSlug).then((r) => {
        expect(r.error).to.be.null
        expect(r.data).to.deep.include({ name: 'Clínica Demo', color: '#be123c', active: true })
      })

      // A locked account keeps nothing it had bought.
      cy.setSubscriptionStatus(account.accountId, 'locked')
      brandingFor(account.accountSlug).then((r) => expect(r.data).to.be.null)
    })
  })

  it('falls back to the clinic name, and answers nothing for an unknown code', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'subscriptions', values: { branding_addon: true }, match: { account_id: account.accountId } })
      brandingFor(account.accountSlug).then((r) => {
        expect(r.data).to.deep.include({ name: account.accountName, color: null, active: true })
      })
      brandingFor('no-such-clinic-code').then((r) => {
        expect(r.error).to.be.null
        expect(r.data).to.be.null
      })
      // Asking for the preview is for the clinic's own staff: a stranger
      // adding the flag to another clinic's code gets what a patient gets.
      cy.task('db:updateRows', { table: 'subscriptions', values: { branding_addon: false }, match: { account_id: account.accountId } })
      cy.task<{ data: Branding | null }>('db:callRpcAsAnon', { fn: 'get_clinic_branding', args: { p_slug: account.accountSlug, p_preview: true } }).then((r) => expect(r.data).to.be.null)
    })
  })

  it('refuses a colour that is not one', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/online-booking#aspecto')
      cy.get('[data-cy=booking-brand-colour]').type('teal').blur()
      cy.get('[data-cy=booking-brand-colour]').should('have.attr', 'aria-invalid', 'true')
      cy.get('@saveAccount.all').should('have.length', 0)
    })
  })
})
