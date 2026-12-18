// Developer API, sync additions: GET /deleted, ?metadata[key]=value on the
// lists, the Postman collection, and the request log's CSV export.

const HOUR = 3600 * 1000

describe('Public API: deleted feed, metadata filters, Postman, log export', () => {
  beforeEach(() => {
    cy.seedStaffAccount({ comped: true }).as('acct')
  })

  function headers(account: any, scopes: string[]) {
    return cy.task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes }).then(({ token }) => ({ Authorization: `Bearer ${token}` }))
  }

  // All on one day, an hour apart, the day the other public API specs book on.
  function book(account: any, auth: Record<string, string>, patientId: string, hourUtc: number, metadata?: Record<string, string>) {
    const start = new Date(Date.now() + 8 * 24 * HOUR)
    start.setUTCHours(hourUtc, 0, 0, 0)
    return cy
      .request({
        method: 'POST',
        url: '/api/public/v1/appointments',
        headers: auth,
        body: {
          patient_id: patientId,
          clinic_id: account.clinicId,
          practitioner_id: account.teamMemberId,
          starts_at: start.toISOString(),
          ends_at: new Date(start.getTime() + 30 * 60000).toISOString(),
          ...(metadata ? { metadata } : {}),
        },
      })
      .then((res) => res.body.data.id as string)
  }

  function createPatient(auth: Record<string, string>, body: Record<string, unknown>) {
    return cy.request({ method: 'POST', url: '/api/public/v1/patients', headers: auth, body }).then((res) => res.body.data.id as string)
  }

  it('lists deleted patients and appointments, not cancelled ones, by the scopes of the token', () => {
    cy.get('@acct').then((account: any) => {
      // A minute back, so a clock a little apart from the database's cannot
      // leave out something deleted in this test.
      const since = new Date(Date.now() - 60_000).toISOString()
      headers(account, ['patients:read', 'patients:write', 'appointments:read', 'appointments:write']).then((auth) => {
        const deleted = (query: Record<string, string>) => cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since, ...query } }).its('body')

        createPatient(auth, { first_name: 'Borrado', last_name: 'Entero' }).then((goneId) => {
          createPatient(auth, { first_name: 'Sigue', last_name: 'Aquí' }).then((keptId) => {
            book(account, auth, goneId, 9).then((withPatientId) => {
              book(account, auth, keptId, 10).then((softId) => {
                book(account, auth, keptId, 11).then((cancelledId) => {
                  // Deleted from the calendar (soft), cancelled through the
                  // API, and a patient deleted with their appointment.
                  cy.task('db:updateRows', { table: 'appointments', values: { deleted_at: new Date().toISOString() }, match: { id: softId } })
                  cy.request({ method: 'DELETE', url: `/api/public/v1/appointments/${cancelledId}`, headers: auth }).its('body.data.status').should('eq', 'cancelled')
                  cy.task('db:deleteRows', { table: 'patients', match: { id: goneId } })

                  deleted({}).then((body: any) => {
                    const got = body.data.map((r: any) => `${r.type}:${r.id}`).sort()
                    expect(got).to.deep.eq([`appointment:${softId}`, `appointment:${withPatientId}`, `patient:${goneId}`].sort())
                    expect(body.total_entries).to.eq(3)
                    // Ids, type and time: nothing of the record.
                    expect(Object.keys(body.data[0]).sort()).to.deep.eq(['deleted_at', 'id', 'type'])
                    // Oldest first.
                    const times = body.data.map((r: any) => r.deleted_at)
                    expect(times).to.deep.eq([...times].sort())
                  })
                  deleted({ type: 'patient' }).then((body: any) => {
                    expect(body.data.map((r: any) => r.id)).to.deep.eq([goneId])
                  })
                  // Nothing deleted after now.
                  cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since: new Date(Date.now() + HOUR).toISOString() } }).its('body.total_entries').should('eq', 0)

                  // Undoing the calendar delete takes it back off the feed.
                  cy.task('db:updateRows', { table: 'appointments', values: { deleted_at: null }, match: { id: softId } })
                  deleted({ type: 'appointment' }).then((body: any) => {
                    expect(body.data.map((r: any) => r.id)).to.deep.eq([withPatientId])
                  })
                })
              })
            })
          })
        })
      })

      // Each type is read with the scope of the records themselves.
      headers(account, ['patients:read']).then((auth) => {
        cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since } }).its('body.data').then((rows: any) => {
          expect(rows.map((r: any) => r.type)).to.deep.eq(['patient'])
        })
        cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since, type: 'appointment' }, failOnStatusCode: false }).then((res) => {
          expect(res.status).to.eq(403)
          expect(res.body.error.message).to.contain('appointments:read')
        })
        cy.request({ url: '/api/public/v1/deleted', headers: auth, failOnStatusCode: false }).then((res) => {
          expect(res.status).to.eq(400)
          expect(res.body.error.field).to.eq('since')
        })
        cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since, from: since }, failOnStatusCode: false }).its('status').should('eq', 400)
        cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since, type: 'invoice' }, failOnStatusCode: false }).its('status').should('eq', 400)
      })
      headers(account, ['catalog:read']).then((auth) => {
        cy.request({ url: '/api/public/v1/deleted', headers: auth, qs: { since }, failOnStatusCode: false }).its('status').should('eq', 403)
      })
    })
  })

  it('filters patients and appointments on metadata, every key matching exactly', () => {
    cy.get('@acct').then((account: any) => {
      headers(account, ['patients:read', 'patients:write', 'appointments:read', 'appointments:write']).then((auth) => {
        createPatient(auth, { first_name: 'Primavera', metadata: { campaign: 'spring', crm_id: 'C-1' } }).then((springId) => {
          createPatient(auth, { first_name: 'Otoño', metadata: { campaign: 'autumn', crm_id: 'C-2' } }).then((autumnId) => {
            const ids = (qs: Record<string, string>) =>
              cy.request({ url: '/api/public/v1/patients', headers: auth, qs }).then((res) => res.body.data.map((r: any) => r.id))

            ids({ 'metadata[campaign]': 'spring' }).should('deep.eq', [springId])
            ids({ 'metadata[campaign]': 'spring', 'metadata[crm_id]': 'C-1' }).should('deep.eq', [springId])
            ids({ 'metadata[campaign]': 'spring', 'metadata[crm_id]': 'C-2' }).should('deep.eq', [])
            // Exact, not "contains", and combined with the other filters.
            ids({ 'metadata[campaign]': 'spr' }).should('deep.eq', [])
            ids({ 'metadata[crm_id]': 'C-2', first_name: 'Otoño' }).should('deep.eq', [autumnId])
            // Brackets written raw rather than encoded mean the same.
            cy.request({ url: '/api/public/v1/patients?metadata[campaign]=autumn', headers: auth }).then((res) => {
              expect(res.body.data.map((r: any) => r.id)).to.deep.eq([autumnId])
            })

            const refused = (qs: Record<string, string>) =>
              cy.request({ url: '/api/public/v1/patients', headers: auth, qs, failOnStatusCode: false }).its('status').should('eq', 400)
            refused({ metadata: 'spring' })
            refused({ 'metadata[]': 'x' })
            refused({ [`metadata[${'k'.repeat(41)}]`]: 'x' })
            refused({ 'metadata[campaign]': 'x'.repeat(501) })

            book(account, auth, springId, 10, { booking: 'B-1' }).then((tagged) => {
              book(account, auth, springId, 11).then(() => {
                cy.request({ url: '/api/public/v1/appointments', headers: auth, qs: { 'metadata[booking]': 'B-1' } }).then((res) => {
                  expect(res.body.total_entries).to.eq(1)
                  expect(res.body.data[0].id).to.eq(tagged)
                })
              })
            })
          })
        })
      })
      // Lists without metadata refuse the filter rather than ignore it.
      headers(account, ['catalog:read']).then((catalog) => {
        cy.request({ url: '/api/public/v1/practitioners', headers: catalog, qs: { 'metadata[a]': 'b' }, failOnStatusCode: false }).its('status').should('eq', 400)
      })
    })
  })

  it('serves a Postman collection built from the OpenAPI document', () => {
    cy.request('/api/public/v1/postman.json').then((res) => {
      expect(res.status).to.eq(200)
      const collection = res.body
      expect(collection.info.schema).to.contain('v2.1.0')
      expect(collection.auth).to.deep.eq({ type: 'bearer', bearer: [{ key: 'token', value: '{{apiToken}}', type: 'string' }] })
      expect(collection.variable.map((v: any) => v.key)).to.deep.eq(['baseUrl', 'apiToken'])

      const requests = collection.item.flatMap((folder: any) => folder.item.map((item: any) => ({ folder: folder.name, ...item })))
      const deleted = requests.find((r: any) => r.request.url.path.join('/') === 'deleted')
      expect(deleted.folder).to.eq('Sync')
      expect(deleted.request.url.query.find((q: any) => q.key === 'since').disabled).to.eq(false)

      const create = requests.find((r: any) => r.request.method === 'POST' && r.request.url.path.join('/') === 'patients')
      expect(create.request.header.map((h: any) => h.key)).to.include.members(['Idempotency-Key', 'Content-Type'])
      expect(JSON.parse(create.request.body.raw)).to.be.an('object')

      const detail = requests.find((r: any) => r.request.method === 'GET' && r.request.url.path.join('/') === 'patients/:id')
      expect(detail.request.url.variable[0].key).to.eq('id')

      // Every operation in the OpenAPI document is in the collection.
      cy.request('/api/public/v1/openapi.json').then((spec) => {
        const operations = Object.values<any>(spec.body.paths).flatMap((item) => ['get', 'post', 'patch', 'put', 'delete'].filter((m) => item[m]))
        expect(requests).to.have.length(operations.length)
      })
    })
  })

  it('exports the request log to CSV with the filters on screen', () => {
    cy.get('@acct').then((account: any) => {
      headers(account, ['patients:read']).then((auth) => {
        cy.request({ url: '/api/public/v1/patients', headers: auth })
        cy.request({ url: '/api/public/v1/patients/00000000-0000-4000-8000-000000000000', headers: auth, failOnStatusCode: false }).its('status').should('eq', 404)

        cy.login(account.email, account.password)
        cy.visit('/settings/developers')
        cy.get('[data-cy="developers-settings"][data-ready="true"]')
        cy.get('[data-cy="log-row"]').should('have.length', 2)
        cy.get('[data-cy="log-errors-only"]').check()
        cy.get('[data-cy="log-row"]').should('have.length', 1).and('have.attr', 'data-status', '404')
        // A line opens to its request id, the one to quote when asking about it.
        cy.get('[data-cy="log-row"]').find('button').first().click()
        cy.get('[data-cy="log-request-id"]').should('have.length', 1).invoke('text').should('not.be.empty')
        cy.get('[data-cy="log-export"]').should('not.be.disabled').click()

        const day = new Date().toISOString().slice(0, 10)
        cy.readFile(`cypress/downloads/api-requests-${day}.csv`, { timeout: 15000 }).should((csv: string) => {
          const lines = csv.replace(/^﻿/, '').trim().split(/\r\n/)
          expect(lines[0]).to.eq('created_at,method,path,status_code,duration_ms,token_name,token_prefix,request_id,error_message')
          // Errors only: the 404, not the 200.
          expect(lines).to.have.length(2)
          expect(lines[1]).to.contain('/api/public/v1/patients/00000000-0000-4000-8000-000000000000').and.contain(',404,')
        })
      })
    })
  })
})
