// Settings › Integrations: every outside service on one page, as rows grouped
// by what each is for, connected ones with how they are doing, the rest
// offered without being nagged about.
//
// What these hold it to: an integration a clinic does not use is never shown
// as a problem, one that has stopped working is, and nobody sees a card for an
// integration whose own settings page they could not open.
//
// Every name and id here is invented.

const PASSWORD = 'Test1234!'

function frontDesk(account: { accountId: string; clinicId: string }, patch: Record<string, unknown>) {
  const email = `integrations-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`
  cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch })
  return cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: PASSWORD, fullName: 'Recepción Demo' }).then(() => email)
}

const ready = () => cy.get('[data-cy="integrations"][data-ready="true"]', { timeout: 30_000 })

describe('Settings › Integrations', () => {
  afterEach(() => cy.task('gc:stop'))

  it('offers what is not connected without calling it missing', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integration-status"]').should('not.exist')
      cy.get('[data-cy^="integration-attention-"]').should('not.exist')
      // Grouped, in the design's order: messaging, payments, leads and reviews.
      cy.get('[data-cy="integrations"] section h3').then(($h) => {
        expect($h.toArray().map((h) => h.textContent?.trim())).to.deep.equal(['Messaging', 'Payments', 'Leads and reviews'])
      })
      cy.get('[data-cy="integrations-messaging"]').within(() => {
        cy.get('[data-cy="integration-whatsapp"]').should('contain.text', 'WhatsApp')
        // Connected from here: the button opens Meta's panel, not another page.
        cy.get('[data-cy="integration-connect-whatsapp"]').should('match', 'button').and('contain.text', 'Connect')
      })
      cy.get('[data-cy="integrations"]').should('not.contain.text', 'Not connected')
      // Instagram is managed here now, so its own page is gone from the menu.
      cy.get('[data-cy="settings-tabs"] a[href="/settings/instagram"]').should('not.exist')
      cy.visit('/settings')
      cy.get('[data-cy="settings-home-link-integrations"]').should('have.attr', 'href', '/settings/integrations')
    })
  })

  it('shows what is connected, and raises the one that has stopped working', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', {
        table: 'accounts',
        values: {
          whatsapp_phone_number_id: '100200300400500',
          whatsapp_business_account_id: '900800700600500',
          stripe_connect_account_id: 'acct_demo123',
          gocardless_organisation_id: 'OR-DEMO-1',
          gocardless_environment: 'sandbox',
          gocardless_verification_status: 'successful',
          google_business_location: 'locations/456',
          google_business_location_title: 'Clínica Demo Centro',
        },
        match: { id: account.accountId },
      })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'whatsapp_access_token', value: 'EAA-not-a-real-token' })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'gocardless_access_token', value: 'STUB-GC-TOKEN' })
      // GoCardless has since asked for more information: the page reads it
      // live, as the Payments card does, rather than trusting what was stored.
      cy.task('gc:start', { organisationName: 'Clínica Demo', verificationStatus: 'action_required' })

      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integration-whatsapp"]').should('contain.text', 'Connected')
      cy.get('[data-cy="integration-stripe"]').should('contain.text', 'Connected').and('contain.text', 'Card at the desk')
      cy.get('[data-cy="integration-gocardless"]').should('contain.text', 'Verification needed')
      // Made in Growth › Reputation, so that is where its ⋯ goes.
      cy.get('[data-cy="integration-googleBusiness"]').should('contain.text', 'Connected').and('contain.text', 'Clínica Demo Centro')
      cy.get('[data-cy="integration-menu-googleBusiness"]').click()
      cy.get('[data-cy="googleBusiness-settings"]').should('have.attr', 'href', '/growth/reputation')
      cy.get('body').type('{esc}')
      // Each row carries its own brand's mark.
      cy.get('[data-cy="integration-whatsapp"] [data-brand="whatsapp"]').should('exist')
      cy.get('[data-cy="integration-stripe"] [data-brand="stripe"]').should('exist')
      // No raw ids on screen: a clinic knows its number and its account, not these.
      for (const id of ['900800700600500', '100200300400500', 'acct_demo123', 'OR-DEMO-1', 'locations/456']) cy.get('[data-cy="integrations"]').should('not.contain.text', id)

      cy.get('[data-cy="integration-attention-gocardless"]').should('contain.text', 'More information is needed before this account can collect')
      cy.get('[data-cy^="integration-attention-"]').should('have.length', 1)
      // Connected ones are not offered again.
      cy.get('[data-cy="integration-connect-whatsapp"]').should('not.exist')
      cy.get('[data-cy="integration-connect-stripe"]').should('not.exist')
    })
  })

  it('raises a Google connection that never chose its listing', () => {
    cy.seedStaffAccount().then((account) => {
      // Back from Google's consent screen without picking the clinic's listing:
      // Google holds the permission and no review is being read.
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'google_business_refresh_token', value: 'not-a-real-refresh-token' })
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integration-googleBusiness"]').should('contain.text', 'No listing chosen')
      cy.get('[data-cy="integration-attention-googleBusiness"]').should('contain.text', 'no listing has been chosen')
      cy.get('[data-cy="integration-fix-googleBusiness"]').should('contain.text', 'Choose listing').and('have.attr', 'href', '/growth/reputation?google=choose')
    })
  })

  it('keeps the Meta connections that bring leads here, each in its own panel', () => {
    // Moved off Settings › Leads (canvas «Ajustes 9 · Captación»): the
    // Conversions API is a row like the rest, and Leads only links to it.
    cy.seedStaffAccount().then((account) => {
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'meta_capi_dataset_id', value: '1234567890123456' })
      cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'meta_capi_access_token', value: 'CAPI-DEMO-TOKEN' })
      cy.login(account.email, account.password)
      cy.visit('/settings/integrations')
      ready()
      cy.get('[data-cy="integrations-growth"] [data-cy="integration-metaConversions"]').should('contain.text', 'Connected').and('contain.text', 'Nothing sent yet').and('not.contain.text', '1234567890123456')
      cy.get('[data-cy="integration-menu-metaConversions"]').click()
      cy.get('[data-cy="metaConversions-settings"]').click()
      cy.get('[data-cy="meta-capi"] [data-test="meta-capi-dataset"]').should('have.value', '1234567890123456')
      // The token is never sent back: it shows as stored, not as itself.
      cy.get('[data-cy="meta-capi"] [data-test="meta-capi-token"]').should('have.value', '').and('have.attr', 'placeholder', '••••••••••••••••••••')
      cy.get('[data-cy="side-panel-close"]').click()
      cy.get('[data-cy="meta-capi"]').should('not.exist')

      // Not connected: «Conectar» on the row opens the same kind of panel.
      cy.get('[data-cy="integration-connect-metaAds"]').should('match', 'button').click()
      cy.get('[data-cy="meta-ads"]').should('be.visible')
      cy.get('[data-cy="side-panel-close"]').click()

      // Settings › Leads says how each is, and opens it here.
      cy.visit('/settings/leads')
      cy.get('[data-cy="leads-settings"][data-ready="true"]')
      cy.get('[data-cy="lead-source-metaConversions"]').should('have.attr', 'data-state', 'connected')
      cy.get('[data-cy="lead-source-metaAds"]').should('have.attr', 'data-state', 'off')
      cy.get('[data-cy="meta-capi"]').should('not.exist')
      cy.get('[data-cy="lead-source-open-metaConversions"]').click()
      cy.location('pathname').should('eq', '/settings/integrations')
      cy.get('[data-cy="meta-capi"] [data-test="meta-capi-dataset"]').should('have.value', '1234567890123456')
      // An old link to the card on Leads lands on the panel too.
      cy.visit('/settings/leads#h-meta-ads')
      cy.location('search').should('eq', '?open=metaAds')
      cy.get('[data-cy="meta-ads"]').should('be.visible')
    })
  })

  it('shows each person only the integrations they could open', () => {
    cy.seedStaffAccount().then((account) => {
      frontDesk(account, { settings_access: true, communication_config: true, billing_config: false }).then((email) => {
        cy.login(email as string, PASSWORD)
        cy.visit('/settings/integrations')
        ready()
        cy.get('[data-cy="integration-whatsapp"]').should('exist')
        cy.get('[data-cy="integration-stripe"]').should('not.exist')
        cy.get('[data-cy="integration-gocardless"]').should('not.exist')
      })
    })
  })

  it('is closed to someone who can open neither payments nor communication settings', () => {
    cy.seedStaffAccount().then((account) => {
      frontDesk(account, { settings_access: true, communication_config: false, billing_config: false }).then((email) => {
        cy.login(email as string, PASSWORD)
        cy.visit('/settings/integrations')
        cy.location('pathname').should('not.eq', '/settings/integrations')
      })
    })
  })
})
