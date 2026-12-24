// Connecting an AI assistant to a clinic: the clinic MCP server at /api/mcp,
// signed into with Supabase Auth's OAuth server and our consent page
// (/oauth/consent).
//
// What matters is who gets in. An assistant reads as the person who approved
// it, only when the approval went through our page (which records it, and
// with it whether a second factor was used), only while their role allows it,
// and only until they disconnect it. The client's side of OAuth -- registering,
// PKCE, swapping the code -- is in cypress/support/tasks/oauth.ts; the
// person's side is the browser's.

const MCP_TOOLS = ['get_clinic_overview', 'search_patients', 'get_patient', 'list_appointments', 'find_free_slots']

// The redirect has to land on a page that exists, so the browser has
// somewhere to go after Allow; the code is read from the decide response.
const appUrl = () => Cypress.config('baseUrl') as string
const redirectUri = () => `${appUrl()}/developers/ai-assistants`

function startAuthorization(clientName: string) {
  return cy.task<{ clientId: string; verifier: string; redirectUri: string; authorizationId: string }>('oauth:startAuthorization', {
    redirectUri: redirectUri(),
    resource: `${appUrl()}/api/mcp`,
    clientName,
  })
}

function exchange(auth: { clientId: string; verifier: string; redirectUri: string }, redirectUrl: string) {
  const code = new URL(redirectUrl).searchParams.get('code')
  expect(code, 'code in the redirect').to.be.a('string')
  return cy.task<{ accessToken: string }>('oauth:exchangeCode', { ...auth, code }).its('accessToken')
}

function mcp(token: string, body: Record<string, unknown>) {
  return cy.request({
    method: 'POST',
    url: '/api/mcp',
    headers: { Authorization: `Bearer ${token}` },
    body: { jsonrpc: '2.0', id: 1, ...body },
    failOnStatusCode: false,
  })
}

describe('Connecting an AI assistant', () => {
  it('lets an owner connect one that reads the clinic, read-only, until they disconnect it', () => {
    cy.seedStaffAccount({ comped: true, clinicName: 'Centro Asistente' }).then((account) => {
      cy.login(account.email, account.password)
      startAuthorization('Cypress assistant').then((auth) => {
        cy.intercept('POST', '/api/oauth/decide').as('decide')
        cy.visit(`/oauth/consent?authorization_id=${auth.authorizationId}`)
        cy.get('[data-cy=consent-title]').should('contain', 'Cypress assistant')
        cy.get('[data-cy=consent-approve]').click()

        cy.wait('@decide').then(({ response }) => {
          expect(response?.statusCode).to.eq(200)
          exchange(auth, response!.body.redirect_url).then((token) => {
            mcp(token, { method: 'tools/list' }).then((list) => {
              expect(list.status).to.eq(200)
              expect(list.body.result.tools.map((t: { name: string }) => t.name)).to.deep.eq(MCP_TOOLS)
              // Claude's connector directory reads the title from the annotations.
              for (const tool of list.body.result.tools as { title: string; annotations: { title?: string; readOnlyHint?: boolean } }[]) {
                expect(tool.annotations.title, 'annotations.title').to.eq(tool.title)
                expect(tool.annotations.readOnlyHint, 'readOnlyHint').to.eq(true)
              }
            })

            mcp(token, { method: 'tools/call', params: { name: 'get_clinic_overview', arguments: {} } }).then((call) => {
              expect(call.status).to.eq(200)
              expect(call.body.result.isError, 'tool error').to.not.eq(true)
              const overview = JSON.parse(call.body.result.content[0].text)
              expect(overview.locations.map((l: { name: string }) => l.name)).to.include('Centro Asistente')
            })

            // The token reaches PostgREST too, as any OAuth token does; the
            // database refuses it every write, even an owner's.
            cy.task<number>('oauth:patchWithToken', {
              token,
              table: 'clinics',
              id: account.clinicId,
              values: { name: 'Cambiado por el asistente' },
            }).should('eq', 403)

            // Nor is it a sign-in to the app's own routes.
            cy.request({ url: '/api/import/practicehub-connection', headers: { Authorization: `Bearer ${token}` }, failOnStatusCode: false }).then((res) => {
              expect(res.status).to.eq(403)
              // An owner's own session gets past this check: the token is what is refused.
              expect(res.body.statusMessage).to.eq('Not signed in as a team member')
            })

            // Account settings lists it, and Disconnect ends it at once.
            cy.visit('/account?tab=assistants')
            cy.get('[data-cy=account-ai-assistant]').should('have.length', 1).and('contain', 'Cypress assistant').and('contain', 'Connected')
            // Disconnect is in the row's ⋯.
            cy.get('[data-cy=account-ai-menu]').click()
            cy.get('[data-cy=account-ai-disconnect]').click()
            cy.get('[data-cy=account-ai-empty]').should('be.visible')
            mcp(token, { method: 'tools/list' }).its('status').should('eq', 401)
          })
        })
      })
    })
  })

  it('refuses an assistant approved around the consent page', () => {
    // supabase-js can approve an authorization by itself; nothing then records
    // it, so the session it makes is not one /api/mcp accepts.
    cy.seedStaffAccount({ comped: true }).then((account) => {
      startAuthorization('Unrecorded assistant').then((auth) => {
        cy.task<string>('oauth:approveDirectly', { email: account.email, password: account.password, authorizationId: auth.authorizationId }).then((redirectUrl) => {
          exchange(auth, redirectUrl).then((token) => {
            mcp(token, { method: 'tools/list' }).then((response) => {
              expect(response.status).to.eq(401)
              expect(response.headers['www-authenticate']).to.contain('resource_metadata=')
            })
          })
        })
      })
    })
  })

  it("does not offer Allow to someone whose role doesn't include it", () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      const email = `ai-front-desk-${Date.now()}@example.test`
      const password = 'Test-password-123'
      cy.task('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Front Desk',
        email,
        password,
        fullName: 'Recepción',
      })
      cy.login(email, password)
      startAuthorization('Cypress assistant').then((auth) => {
        cy.visit(`/oauth/consent?authorization_id=${auth.authorizationId}`)
        cy.get('[data-cy=consent-not-allowed]').should('be.visible')
        cy.get('[data-cy=consent-approve]').should('not.exist')
      })
    })
  })

  it('answers an unauthenticated client with where to sign in', () => {
    cy.request({ method: 'POST', url: '/api/mcp', body: { jsonrpc: '2.0', id: 1, method: 'initialize' }, failOnStatusCode: false }).then((response) => {
      expect(response.status).to.eq(401)
      expect(response.headers['www-authenticate']).to.contain('/.well-known/oauth-protected-resource/api/mcp')
    })
    cy.request('/.well-known/oauth-protected-resource/api/mcp').then((response) => {
      expect(response.body.resource).to.match(/\/api\/mcp$/)
      expect(response.body.authorization_servers[0]).to.match(/\/auth\/v1$/)
    })
  })
})
