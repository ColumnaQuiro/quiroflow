// GET /me, Idempotency-Key and metadata (developer API, second batch).
//
// The point of Idempotency-Key is that a retried POST cannot make a second
// record, so the checks count rows in the database, not only responses.

const HOUR = 3600 * 1000

describe('Public API: /me, Idempotency-Key and metadata', () => {
  beforeEach(() => {
    cy.seedStaffAccount({ comped: true }).as('acct')
  })

  function headers(account: any, scopes: string[]) {
    return cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes }).then(({ token }) => ({ Authorization: `Bearer ${token}` }))
  }

  it('GET /me answers any valid token with its account and scopes', () => {
    cy.get('@acct').then((account: any) => {
      headers(account, ['appointments:read']).then((auth) => {
        cy.request({ method: 'GET', url: '/api/public/v1/me', headers: auth }).then((res) => {
          expect(res.status).to.eq(200)
          expect(res.body.data.account.id).to.eq(account.accountId)
          expect(res.body.data.token.scopes).to.deep.eq(['appointments:read'])
          expect(res.body.data.api_version).to.eq('v1')
          expect(res.body.data.rate_limit.requests).to.be.a('number')
        })
      })
      cy.request({ method: 'GET', url: '/api/public/v1/me', headers: { Authorization: 'Bearer qf_live_nope' }, failOnStatusCode: false }).its('status').should('eq', 401)
    })
  })

  it('a POST retried with the same Idempotency-Key creates one patient', () => {
    cy.get('@acct').then((account: any) => {
      headers(account, ['patients:write']).then((auth) => {
        const key = `retry-${Date.now()}`
        const body = { first_name: 'Reintento', last_name: 'Idempotente' }

        cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: { ...auth, 'Idempotency-Key': key }, body }).then((first) => {
          expect(first.status).to.eq(201)
          expect(first.headers['idempotent-replayed']).to.eq(undefined)

          // The same fields in another order are the same request.
          cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: { ...auth, 'Idempotency-Key': key }, body: { last_name: 'Idempotente', first_name: 'Reintento' } }).then((again) => {
            expect(again.status).to.eq(201)
            expect(again.headers['idempotent-replayed']).to.eq('true')
            expect(again.body.data.id).to.eq(first.body.data.id)
          })
        })
        cy.task<unknown[]>('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId, first_name: 'Reintento' } }).should('have.length', 1)

        // The same key for a different body is refused, and creates nothing.
        cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: { ...auth, 'Idempotency-Key': key }, body: { first_name: 'Otra' }, failOnStatusCode: false }).then((res) => {
          expect(res.status).to.eq(409)
          expect(res.body.error.field).to.eq('Idempotency-Key')
        })
        cy.task<unknown[]>('db:selectRows', { table: 'patients', columns: 'id', match: { account_id: account.accountId, first_name: 'Otra' } }).should('have.length', 0)

        // A request that failed keeps no key: fixing the body and retrying
        // with the same key runs it.
        const failedKey = `failed-${Date.now()}`
        cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: { ...auth, 'Idempotency-Key': failedKey }, body: { last_name: 'Sin nombre' }, failOnStatusCode: false }).its('status').should('eq', 400)
        cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: { ...auth, 'Idempotency-Key': failedKey }, body: { first_name: 'Corregido' } }).then((res) => {
          expect(res.status).to.eq(201)
          expect(res.headers['idempotent-replayed']).to.eq(undefined)
        })
      })
    })
  })

  it('keeps metadata on patients and appointments, merging on PATCH', () => {
    cy.get('@acct').then((account: any) => {
      headers(account, ['patients:write', 'patients:read', 'appointments:write']).then((auth) => {
        cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: auth, body: { first_name: 'Metadatos', metadata: { crm_id: 'C-1042', campaign: 'spring' } } }).then((created) => {
          expect(created.body.data.metadata).to.deep.eq({ crm_id: 'C-1042', campaign: 'spring' })
          const id = created.body.data.id

          cy.request({ method: 'PATCH', url: `/api/public/v1/patients/${id}`, headers: auth, body: { metadata: { campaign: null, segment: 'returning' } } })
            .its('body.data.metadata')
            .should('deep.eq', { crm_id: 'C-1042', segment: 'returning' })

          // Strings only, and a refused write changes nothing.
          cy.request({ method: 'PATCH', url: `/api/public/v1/patients/${id}`, headers: auth, body: { metadata: { visits: 3 } }, failOnStatusCode: false }).then((res) => {
            expect(res.status).to.eq(400)
            expect(res.body.error.field).to.eq('metadata')
          })
          const tooMany = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, 'v']))
          cy.request({ method: 'PATCH', url: `/api/public/v1/patients/${id}`, headers: auth, body: { metadata: tooMany }, failOnStatusCode: false }).its('status').should('eq', 400)
          cy.request({ method: 'GET', url: `/api/public/v1/patients/${id}`, headers: auth })
            .its('body.data.metadata')
            .should('deep.eq', { crm_id: 'C-1042', segment: 'returning' })

          const start = new Date(Date.now() + 8 * 24 * HOUR)
          start.setUTCHours(11, 0, 0, 0)
          cy.request({
            method: 'POST',
            url: '/api/public/v1/appointments',
            headers: auth,
            body: {
              patient_id: id,
              clinic_id: account.clinicId,
              practitioner_id: account.teamMemberId,
              starts_at: start.toISOString(),
              ends_at: new Date(start.getTime() + 30 * 60000).toISOString(),
              metadata: { booking_id: 'B-7' },
            },
          }).then((booked) => {
            expect(booked.status).to.eq(201)
            expect(booked.body.data.metadata).to.deep.eq({ booking_id: 'B-7' })
            // Only metadata: no time check, and the visit stays where it was.
            cy.request({ method: 'PATCH', url: `/api/public/v1/appointments/${booked.body.data.id}`, headers: auth, body: { metadata: { source: 'crm' } } }).then((patched) => {
              expect(patched.body.data.metadata).to.deep.eq({ booking_id: 'B-7', source: 'crm' })
              expect(patched.body.data.starts_at).to.eq(booked.body.data.starts_at)
              expect(patched.body.data.rescheduled).to.eq(booked.body.data.rescheduled)
            })
          })
        })
      })
    })
  })
})
