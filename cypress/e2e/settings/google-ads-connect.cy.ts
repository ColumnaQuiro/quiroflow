// Connecting a clinic's Google Ads in Settings › Integrations, and what Growth
// then shows: what the month cost and the conversions Google counted, beside
// the clinic's own bookings. Against a stub of Google
// (cypress/support/tasks/googleAds.ts). Every name and id here is invented.

interface SeededAccount {
  email: string
  password: string
  accountId: string
}

const AGENCY = '9000000001'
const CLINIC = '1234567890'
const OTHER = '1234567891'

const google = {
  accessible: [AGENCY],
  clients: {
    [AGENCY]: [
      { id: AGENCY, descriptiveName: 'Agencia Demo', manager: true, status: 'ENABLED' },
      { id: CLINIC, descriptiveName: 'Clínica Demo Ads', currencyCode: 'EUR', status: 'ENABLED' },
      { id: OTHER, descriptiveName: 'Otro Cliente', currencyCode: 'EUR', status: 'ENABLED' },
    ],
  },
  month: { [CLINIC]: { costMicros: '158570000', conversions: 2, currencyCode: 'EUR' } },
}

const stored = (accountId: string) =>
  cy.task<any[]>('db:selectRows', { table: 'accounts', columns: 'google_ads_customer_id, google_ads_login_customer_id', match: { id: accountId } }).then((rows) =>
    cy.task<string | null>('db:accountSecretOf', { accountId, name: 'google_ads_refresh_token' }).then((token) => ({ ...rows[0], token })),
  )

describe('Connecting Google Ads', () => {
  let account: SeededAccount

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as SeededAccount
      cy.login(account.email, account.password)
    })
  })
  afterEach(() => cy.task('gads:stop'))

  it('connects, chooses the account an agency manages, and shows spend and conversions in Growth', () => {
    cy.task('gads:start', google)
    cy.task('db:createLead', { accountId: account.accountId, fullName: 'Vino de Google', stage: 'booked', source: 'Google Ads · demo' })

    cy.visit('/settings/integrations?open=googleAds')
    cy.get('[data-cy="google-ads-status"]').should('contain', 'Not connected')
    cy.get('[data-cy="google-ads-connect"]').click()

    // Back from Google: nothing chosen yet, and the agency itself is not offered.
    cy.get('[data-cy="google-ads-choices"]').should('contain', 'Clínica Demo Ads').and('contain', 'Otro Cliente').and('not.contain', 'Agencia Demo')
    stored(account.accountId).should('deep.equal', { google_ads_customer_id: null, google_ads_login_customer_id: null, token: 'STUB-ADS-REFRESH' })
    cy.get(`[data-customer-id="${CLINIC}"]`).click()
    cy.get('[data-cy="google-ads-account"]').should('contain', 'Clínica Demo Ads').and('contain', 'EUR')
    stored(account.accountId).should('deep.equal', { google_ads_customer_id: CLINIC, google_ads_login_customer_id: AGENCY, token: 'STUB-ADS-REFRESH' })

    cy.visit('/growth?growth=1')
    cy.get('[data-test="spend-cell-Google Ads"]').should('contain', '158,57')
    cy.get('[data-test="ad-conversions-Google Ads"]').should('contain', '2')
    // Read through the agency, and never anything but a search.
    cy.task<{ path: string; login: string | null; query: string | null }[]>('gads:calls').then((calls) => {
      expect(calls.find((c) => c.query?.includes('metrics.cost_micros'))).to.deep.include({ path: `customers/${CLINIC}/googleAds:search`, login: AGENCY })
      for (const c of calls) expect(c.path === 'customers:listAccessibleCustomers' || c.path.endsWith('/googleAds:search')).to.eq(true)
    })

    cy.visit('/settings/integrations?open=googleAds')
    cy.get('[data-cy="google-ads-disconnect"]').click()
    cy.get('[data-cy=confirm-dialog-confirm]').click()
    cy.get('[data-cy="google-ads-status"]').should('contain', 'Not connected')
    stored(account.accountId).should('deep.equal', { google_ads_customer_id: null, google_ads_login_customer_id: null, token: null })
  })

  it('says so when the permission is declined, and stores nothing', () => {
    cy.task('gads:start', { ...google, decline: true })
    cy.visit('/settings/integrations?open=googleAds')
    cy.get('[data-cy="google-ads-connect"]').click()
    cy.get('[data-cy="google-ads-error"]').should('contain', 'the permission was not given')
    stored(account.accountId).its('token').should('eq', null)
  })

  it('refuses a return that this browser did not start', () => {
    // A link signed for one clinic and opened by somebody else would connect
    // their ad account to it.
    cy.task('gads:start', google)
    cy.visit('/settings/integrations')
    cy.request('/api/google-ads/connect').then((res) => {
      const state = new URL(res.body.url).searchParams.get('state')!
      cy.clearCookies()
      cy.request({ url: `/api/google-ads/callback?code=stub-code&state=${encodeURIComponent(state)}`, followRedirect: false }).then((back) => {
        expect(back.status).to.eq(302)
        expect(String(back.headers.location)).to.contain('google=expired')
      })
    })
    stored(account.accountId).its('token').should('eq', null)
  })

  it('leaves a closed month typed by hand alone, and corrects the current one', () => {
    cy.task('gads:start', google)
    cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'google_ads_refresh_token', value: 'STUB-ADS-REFRESH' })
    cy.task('db:updateRows', { table: 'accounts', values: { google_ads_customer_id: CLINIC, google_ads_currency: 'EUR' }, match: { id: account.accountId } })
    cy.visit('/settings/integrations')
    cy.request('PUT', '/api/growth/channel-spend', { channel: 'Google Ads', amountCents: 1000, month: '2026-01' })
    cy.request('POST', '/api/growth/sync-google-ads', { month: '2026-01', quiet: true }).its('body').should('deep.include', { imported: false, reason: 'typed_in' })
    cy.request('PUT', '/api/growth/channel-spend', { channel: 'Google Ads', amountCents: 1000 })
    cy.request('POST', '/api/growth/sync-google-ads', { quiet: true }).its('body').should('deep.include', { imported: true, changed: true, amountCents: 15857, conversions: 2 })
  })

  it('raises a connection Google no longer lets it read', () => {
    cy.task('gads:start', { ...google, refuseWith: 'USER_PERMISSION_DENIED' })
    cy.task('db:setAccountSecret', { accountId: account.accountId, name: 'google_ads_refresh_token', value: 'STUB-ADS-REFRESH' })
    cy.task('db:updateRows', { table: 'accounts', values: { google_ads_customer_id: CLINIC, google_ads_account_name: 'Clínica Demo Ads', google_ads_currency: 'EUR' }, match: { id: account.accountId } })
    cy.visit('/settings/integrations')
    cy.get('[data-cy="integration-attention-googleAds"]').should('contain', 'could not be read')
    cy.get('[data-cy="integration-fix-googleAds"]').click()
    cy.get('[data-cy="google-ads-error"]').should('contain', 'cannot read that ad account')
  })
})
