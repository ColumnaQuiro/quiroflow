// POST /history/*: migrating a clinic's past in over the API.
//
// What matters most is what these must NOT do, so the checks read the
// database: no factura or VeriFactu record is ever written, a receipt's
// status is never moved by a payment, a duplicate external_reference writes
// nothing, and a clinical write needs a token made by someone who could
// write clinical notes themselves.

const API = '/api/public/v1'

describe('Public API: migrating history', () => {
  beforeEach(() => {
    cy.seedStaffAccount({ comped: true }).as('acct')
  })

  function auth(account: any, scopes: string[], createdBy?: string) {
    return cy
      .task<{ token: string }>('db:createApiToken', { accountId: account.accountId, scopes, ...(createdBy ? { createdBy } : {}) })
      .then(({ token }) => ({ Authorization: `Bearer ${token}` }))
  }

  function patientOf(account: any) {
    return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Historia', lastName: 'Migrada' })
  }

  it('writes past invoices and payments as imported, never as facturas', () => {
    cy.get('@acct').then((account: any) => {
      patientOf(account).then((patient) => {
        auth(account, ['billing_history:write']).then((headers) => {
          const invoice = { patient_id: patient.id, number: 'R-2021-0412', total_cents: 4500, status: 'unpaid', issued_at: '2021-05-04', external_reference: 'old-receipt-412', metadata: { source_id: 'R-412' } }

          cy.request({ method: 'POST', url: `${API}/history/invoices`, headers, body: invoice }).then((res) => {
            expect(res.status).to.eq(201)
            expect(res.body.data.invoice_number).to.eq('R-2021-0412')
            expect(res.body.data.status).to.eq('unpaid')
            expect(res.body.data.external_reference).to.eq('old-receipt-412')
            expect(res.body.data.metadata).to.deep.eq({ source_id: 'R-412' })
            // On its own day, read as midday UTC.
            expect(res.body.data.created_at).to.match(/^2021-05-04T12:00:00/)
            const invoiceId = res.body.data.id

            // The same receipt again writes nothing.
            cy.request({ method: 'POST', url: `${API}/history/invoices`, headers, body: invoice, failOnStatusCode: false }).then((dup) => {
              expect(dup.status).to.eq(409)
              expect(dup.body.error.field).to.eq('external_reference')
            })
            cy.task<unknown[]>('db:selectRows', { table: 'invoices', columns: 'id', match: { account_id: account.accountId, external_reference: 'old-receipt-412' } }).should('have.length', 1)

            // A payment against it, which leaves its status alone.
            cy.request({ method: 'POST', url: `${API}/history/payments`, headers, body: { invoice_id: invoiceId, amount_cents: 4500, method: 'card', paid_at: '2021-05-04T10:12:00Z', external_reference: 'old-pay-9931' } }).then((pay) => {
              expect(pay.status).to.eq(201)
              expect(pay.body.data.patient_id).to.eq(patient.id)
              expect(pay.body.data.invoice_id).to.eq(invoiceId)
              expect(pay.body.data.paid_at).to.match(/^2021-05-04T10:12:00/)
            })
            cy.task<{ status: string }[]>('db:selectRows', { table: 'invoices', columns: 'status', match: { id: invoiceId } }).its('0.status').should('eq', 'unpaid')
          })

          // An unallocated refund on the patient.
          cy.request({ method: 'POST', url: `${API}/history/payments`, headers, body: { patient_id: patient.id, amount_cents: -1500, method: 'cash', paid_at: '2021-06-01', external_reference: 'old-refund-7' } })
            .its('status')
            .should('eq', 201)

          // Never into the VeriFactu chain.
          cy.task<unknown[]>('db:selectRows', { table: 'facturas', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
          cy.task<unknown[]>('db:selectRows', { table: 'factura_records', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
        })
      })
    })
  })

  it('refuses what is not history', () => {
    cy.get('@acct').then((account: any) => {
      patientOf(account).then((patient) => {
        auth(account, ['billing_history:write']).then((headers) => {
          const future = new Date(Date.now() + 2 * 86400000).toISOString()
          cy.request({ method: 'POST', url: `${API}/history/invoices`, headers, body: { patient_id: patient.id, total_cents: 100, status: 'paid', issued_at: future, external_reference: 'future-1' }, failOnStatusCode: false }).then((res) => {
            expect(res.status).to.eq(400)
            expect(res.body.error.field).to.eq('issued_at')
          })
          // external_reference and status are required.
          cy.request({ method: 'POST', url: `${API}/history/invoices`, headers, body: { patient_id: patient.id, total_cents: 100, status: 'paid', issued_at: '2020-01-01' }, failOnStatusCode: false })
            .its('body.error.field')
            .should('eq', 'external_reference')
          cy.request({ method: 'POST', url: `${API}/history/invoices`, headers, body: { patient_id: patient.id, total_cents: 100, issued_at: '2020-01-01', external_reference: 'no-status' }, failOnStatusCode: false })
            .its('body.error.field')
            .should('eq', 'status')

          // Spending credit is not money arriving.
          cy.request({ method: 'POST', url: `${API}/history/payments`, headers, body: { patient_id: patient.id, amount_cents: 500, method: 'credit', paid_at: '2020-01-01', external_reference: 'credit-1' }, failOnStatusCode: false })
            .its('body.error.field')
            .should('eq', 'method')

          // A receipt raised in QuiroFlow itself cannot take a back-dated payment.
          cy.task<{ id: string }>('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 3000, status: 'unpaid' }).then((native) => {
            cy.request({ method: 'POST', url: `${API}/history/payments`, headers, body: { invoice_id: native.id, amount_cents: 3000, method: 'cash', paid_at: '2020-01-01', external_reference: 'onto-native' }, failOnStatusCode: false })
              .its('body.error.field')
              .should('eq', 'invoice_id')
          })
          cy.task<unknown[]>('db:selectRows', { table: 'payments', columns: 'id', match: { account_id: account.accountId } }).should('have.length', 0)
        })

        // Scopes are separate: a token that can read billing cannot rewrite it.
        auth(account, ['billing:read', 'patients:write']).then((headers) => {
          cy.request({ method: 'POST', url: `${API}/history/invoices`, headers, body: {}, failOnStatusCode: false }).its('status').should('eq', 403)
          cy.request({ method: 'POST', url: `${API}/history/notes`, headers, body: {}, failOnStatusCode: false }).its('status').should('eq', 403)
        })
      })
    })
  })

  it('files back-dated notes on the visit or on the history', () => {
    cy.get('@acct').then((account: any) => {
      patientOf(account).then((patient) => {
        cy.task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, startsAt: '2021-05-04T10:00:00Z', status: 'completed' }).then((visit) => {
          auth(account, ['clinical_history:write'], account.teamMemberId).then((headers) => {
            cy.request({ method: 'POST', url: `${API}/history/notes`, headers, body: { patient_id: patient.id, appointment_id: visit.id, body: 'Lumbar, mejor que la semana pasada.', written_at: '2021-05-04T10:05:00Z', external_reference: 'note-1' } }).then((res) => {
              expect(res.status).to.eq(201)
              expect(res.body.data.kind).to.eq('visit_note')
              expect(res.body.data.external_reference).to.eq('note-1')
            })
            cy.task<{ body: string; created_at: string; created_by: string | null }[]>('db:selectRows', { table: 'visit_notes', columns: 'body, created_at, created_by', match: { appointment_id: visit.id } }).then((rows) => {
              expect(rows).to.have.length(1)
              expect(rows[0].created_at).to.match(/^2021-05-04T10:05:00/)
              expect(rows[0].created_by).to.eq(null)
            })

            cy.request({ method: 'POST', url: `${API}/history/notes`, headers, body: { patient_id: patient.id, body: 'Antecedentes: hernia L5 en 2015.', written_at: '2019-02-01', external_reference: 'note-2' } }).then((res) => {
              expect(res.body.data.kind).to.eq('history_note')
            })
            // On the history as an imported note, which the timeline tells from a call.
            cy.task<{ action: string; external_reference: string }[]>('db:selectRows', { table: 'contact_log', columns: 'action, external_reference', match: { patient_id: patient.id } }).then((rows) => {
              expect(rows).to.have.length(1)
              expect(rows[0].action).to.eq('other')
              expect(rows[0].external_reference).to.eq('API-note-note-2')
            })

            // One reference space for both places.
            cy.request({ method: 'POST', url: `${API}/history/notes`, headers, body: { patient_id: patient.id, body: 'Otra', written_at: '2019-02-01', external_reference: 'note-1' }, failOnStatusCode: false })
              .its('status')
              .should('eq', 409)
          })
        })
      })
    })
  })

  it('writes clinical history only through a token made by someone who could write it', () => {
    cy.get('@acct').then((account: any) => {
      patientOf(account).then((patient) => {
        const note = { patient_id: patient.id, body: 'Nota', written_at: '2020-03-03', external_reference: 'gate-1' }

        // Nobody recorded as its maker.
        auth(account, ['clinical_history:write']).then((headers) => {
          cy.request({ method: 'POST', url: `${API}/history/notes`, headers, body: note, failOnStatusCode: false }).its('status').should('eq', 403)
        })

        // Made by someone whose role cannot edit visit notes.
        cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { visit_notes_access: false, visit_notes_edit: false } })
        cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
          accountId: account.accountId,
          clinicId: account.clinicId,
          roleName: 'Front Desk',
          email: `desk-${Date.now()}@example.com`,
          password: 'Password123!',
        }).then((desk) => {
          auth(account, ['clinical_history:write'], desk.teamMemberId).then((headers) => {
            cy.request({ method: 'POST', url: `${API}/history/notes`, headers, body: note, failOnStatusCode: false }).then((res) => {
              expect(res.status).to.eq(403)
              expect(res.body.error.message).to.contain('cannot edit visit notes')
            })
          })
        })
        cy.task<unknown[]>('db:selectRows', { table: 'contact_log', columns: 'id', match: { patient_id: patient.id } }).should('have.length', 0)
      })
    })
  })

  it('uploads a file to the patient’s Files, and a retry with another boundary is the same request', () => {
    cy.get('@acct').then((account: any) => {
      patientOf(account).then((patient) => {
        auth(account, ['clinical_history:write'], account.teamMemberId).then((headers) => {
          // Built by hand: cy.request has no FormData. Each attempt gets its
          // own boundary, as a real client's retry would.
          const multipart = (boundary: string) =>
            [
              ['patient_id', patient.id],
              ['created_at', '2021-05-04'],
              ['external_reference', 'file-118'],
              ['metadata', '{"source_id":"F-118"}'],
            ]
              .map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
              .join('') +
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="informe.txt"\r\nContent-Type: text/plain\r\n\r\nInforme de 2021.\r\n--${boundary}--\r\n`
          const send = (boundary: string, key: string) =>
            cy.request({
              method: 'POST',
              url: `${API}/history/files`,
              headers: { ...headers, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Idempotency-Key': key },
              body: multipart(boundary),
              failOnStatusCode: false,
            })

          const key = `file-${Date.now()}`
          send('first-boundary-1a2b', key).then((res) => {
            expect(res.status).to.eq(201)
            expect(res.body.data.file_name).to.eq('informe.txt')
            expect(res.body.data.content_type).to.eq('text/plain')
            expect(res.body.data.metadata).to.deep.eq({ source_id: 'F-118' })
            expect(res.body.data.created_at).to.match(/^2021-05-04/)

            send('second-boundary-3c4d', key).then((again) => {
              expect(again.status).to.eq(201)
              expect(again.headers['idempotent-replayed']).to.eq('true')
              expect(again.body.data.id).to.eq(res.body.data.id)
            })
          })
          cy.task<{ storage_path: string }[]>('db:selectRows', { table: 'patient_files', columns: 'storage_path', match: { patient_id: patient.id } }).then((rows) => {
            expect(rows).to.have.length(1)
            expect(rows[0].storage_path.startsWith(`${account.accountId}/${patient.id}/`)).to.eq(true)
            cy.task('db:storageObjectExists', { bucket: 'patient-files', path: rows[0].storage_path }).should('eq', true)
          })

          // Without the key, the reference still refuses a second copy.
          send('third-boundary-5e6f', `other-${Date.now()}`).its('status').should('eq', 409)
        })
      })
    })
  })

  it('puts the history endpoints in the Postman collection, the file upload as form-data', () => {
    cy.request('/api/public/v1/postman.json').then((res) => {
      const requests = res.body.item.flatMap((folder: any) => folder.item.map((item: any) => ({ folder: folder.name, ...item })))
      const history = requests.filter((r: any) => r.request.url.path[0] === 'history')
      expect(history.map((r: any) => r.request.url.path.join('/')).sort()).to.deep.eq(['history/files', 'history/invoices', 'history/notes', 'history/payments'])
      history.forEach((r: any) => expect(r.folder).to.eq('Migration'))

      const upload = history.find((r: any) => r.request.url.path[1] === 'files')
      expect(upload.request.body.mode).to.eq('formdata')
      expect(upload.request.header.map((h: any) => h.key)).not.to.include('Content-Type')
      const file = upload.request.body.formdata.find((f: any) => f.key === 'file')
      expect(file).to.include({ type: 'file', disabled: false })
      expect(upload.request.body.formdata.find((f: any) => f.key === 'metadata').disabled).to.eq(true)
    })
  })
})
