// Reports > Sent forms: one row per form sent, on its latest send, with how
// far the patient has got. And what the desk does from it: see the history,
// and cancel a form, after which its link takes no more answers.
const FIELDS = [
  { id: 'q-why', type: 'short_text', label: 'Motivo de la visita', value: null },
  { id: 'q-since', type: 'short_text', label: 'Desde cuándo', value: null },
]
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

interface Seeded { accountId: string; email: string; password: string; docs: Record<string, { docId: string; publicToken: string }> }

/** Four patients, one form each; `sends` is what was recorded for it. */
function seed(): Cypress.Chainable<Seeded> {
  return cy.seedStaffAccount().then((account) => {
    const docs: Seeded['docs'] = {}
    const people: [string, string, { channel: string; recipient: string | null; sent_at: string; automatic?: boolean }[], Record<string, unknown>][] = [
      ['Lucía', 'Ferrer', [{ channel: 'email', recipient: 'lucia@example.test', sent_at: ago(600), automatic: true }, { channel: 'whatsapp', recipient: '+34600000011', sent_at: ago(10) }], {}],
      ['Marcos', 'Vidal', [{ channel: 'email', recipient: 'marcos@example.test', sent_at: ago(20) }], { first_opened_at: ago(15) }],
      ['Tomás', 'Aguilar', [{ channel: 'sms', recipient: '+34600000037', sent_at: ago(30) }], { completed_at: ago(25), completed_ip: '203.0.113.4' }],
      ['Nora', 'Beltrán', [], {}],
    ]
    for (const [firstName, lastName, sends, state] of people) {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName }).then((p) => {
        cy.task<{ docId: string; publicToken: string }>('db:createPatientDoc', { accountId: account.accountId, patientId: p.id, title: 'Primera visita', fields: FIELDS }).then((doc) => {
          docs[firstName] = doc
          if (sends.length) cy.task('db:insertRows', { table: 'patient_doc_sends', rows: sends.map((s) => ({ automatic: false, ...s, account_id: account.accountId, doc_id: doc.docId })) })
          if (Object.keys(state).length) cy.task('db:updateRows', { table: 'patient_docs', values: state, match: { id: doc.docId } })
        })
      })
    }
    return cy.then(() => ({ accountId: account.accountId, email: account.email, password: account.password, docs }))
  })
}
const ready = () => cy.get('[data-cy="sent-forms"][data-ready="true"]')
const rows = () => cy.get('[data-cy="sent-forms-row"]')

describe('Sent forms report', () => {
  it('lists each form once with its latest send, and filters by status and name', () => {
    seed().then((s) => {
      cy.login(s.email, s.password)
      cy.visit('/reports')
      cy.get('a[href="/reports/sent-forms"]').should('exist')
      cy.visit('/reports/sent-forms')
      ready()
      // Nora's was made and never sent.
      rows().should('have.length', 3)
      rows().eq(0).should('contain', 'Lucía Ferrer').and('contain', 'WhatsApp').and('contain', '+34600000011').and('contain', 'Pending').and('contain', 'Send again')
      rows().eq(1).should('contain', 'Marcos Vidal').and('contain', 'Seen')
      rows().eq(2).should('contain', 'Tomás Aguilar').and('contain', 'Completed').and('contain', 'View answers')
      cy.get('[data-cy="sent-forms-tab-all"]').should('contain', '3')
      cy.get('[data-cy="sent-forms-tab-opened"]').should('contain', '1').click()
      rows().should('have.length', 1).and('contain', 'Marcos Vidal')
      cy.get('[data-cy="sent-forms-tab-all"]').click()
      cy.get('[data-cy="sent-forms-search"]').type('lucía')
      rows().should('have.length', 1).and('contain', 'Lucía Ferrer')
    })
  })

  it('cancels a form from its history, and the link stops working', () => {
    seed().then((s) => {
      cy.login(s.email, s.password)
      cy.visit('/reports/sent-forms')
      ready()
      cy.contains('[data-cy="sent-forms-open"]', 'Lucía Ferrer').click()
      cy.get('[data-cy="sent-form-history"] li').should('have.length', 2)
      cy.get('[data-cy="sent-form-history"] li').eq(0).should('contain', 'Sent by email').and('contain', 'Automation')
      cy.get('[data-cy="sent-form-cancel"]').click()
      cy.get('[data-cy="confirm-dialog"]').should('contain', 'Lucía Ferrer')
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.get('[data-cy="sent-form-detail-status"]').should('contain', 'Cancelled')
      cy.get('[data-cy="sent-form-history"]').should('contain', 'Test Owner')
      cy.get('[data-cy="sent-form-cancel"]').should('not.exist')

      cy.then(() => {
        const token = s.docs['Lucía']!.publicToken
        cy.task<{ error: string | null }>('db:callRpcAsAnon', { fn: 'save_public_patient_doc', args: { p_token: token, p_fields: [{ id: 'q-why', value: 'Tarde' }], p_complete: true } }).then((r) => expect(r.error).to.contain('has been cancelled'))
        cy.visit(`/doc/${token}`)
        cy.contains(/no longer valid|ya no es válido/).should('be.visible')
      })
    })
  })

  it('a form goes from pending to seen to half done as the patient fills it in', () => {
    seed().then((s) => {
      const { docId, publicToken } = s.docs['Lucía']!
      const state = () => cy.task<Record<string, string | null>[]>('db:selectRows', { table: 'patient_docs', columns: 'first_opened_at, started_at, updated_at, created_at', match: { id: docId } }).then(([d]) => d!)
      // Reading the form is not opening it: a link preview does that much.
      cy.task('db:callRpcAsAnon', { fn: 'get_public_patient_doc', args: { p_token: publicToken } })
      state().then((d) => expect(d.first_opened_at).to.eq(null))
      cy.task('db:callRpcAsAnon', { fn: 'mark_public_patient_doc_opened', args: { p_token: publicToken } })
      state().then((d) => {
        expect(d.first_opened_at).to.not.eq(null)
        expect(d.started_at).to.eq(null)
      })
      cy.task('db:callRpcAsAnon', { fn: 'save_public_patient_doc_draft', args: { p_token: publicToken, p_fields: [{ id: 'q-why', value: 'Dolor lumbar' }] } })
      state().then((d) => expect(d.started_at).to.not.eq(null))

      cy.login(s.email, s.password)
      cy.visit('/reports/sent-forms')
      ready()
      cy.contains('[data-cy="sent-forms-row"]', 'Lucía Ferrer').should('contain', 'Half done')
      cy.contains('[data-cy="sent-forms-open"]', 'Lucía Ferrer').click()
      cy.get('[data-cy="sent-form-history"]').should('contain', '1 of 2 answers')
    })
  })

  it('a copied link is recorded as a send', () => {
    seed().then((s) => {
      cy.login(s.email, s.password)
      cy.visit('/reports/sent-forms')
      ready()
      cy.window().then((win) => cy.stub(win.navigator.clipboard, 'writeText').as('copied').resolves())
      cy.contains('[data-cy="sent-forms-open"]', 'Marcos Vidal').click()
      cy.get('[data-cy="sent-form-copy"]').click()
      cy.get('[data-cy="sent-form-copy"]').should('contain', 'Copied')
      cy.get('[data-cy="sent-form-history"]').should('contain', 'Link copied').and('contain', 'Test Owner')
    })
  })

  // To the local Graph stub: nothing here reaches Meta or a real phone.
  it('sends it again by WhatsApp, and the row says so', () => {
    const local = `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    cy.seedStaffAccount().then((account) => {
      cy.task('db:startMetaGraphStub', { templates: [] })
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: `waba-${Date.now()}` })
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'wa-test-token' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Julia', lastName: 'Navas', phone: local }).then((p) => {
        // They wrote an hour ago, so it can go as a message in the chat.
        cy.task('db:insertRows', { table: 'whatsapp_messages', rows: [{ account_id: account.accountId, patient_id: p.id, direction: 'inbound', status: 'received', phone_number: `34${local}`, body_preview: 'Hola', created_at: ago(60) }] })
        cy.task<{ docId: string }>('db:createPatientDoc', { accountId: account.accountId, patientId: p.id, title: 'Primera visita', fields: FIELDS }).then((doc) => {
          cy.task('db:insertRows', { table: 'patient_doc_sends', rows: [{ account_id: account.accountId, doc_id: doc.docId, channel: 'email', recipient: 'julia@example.test', automatic: true, sent_at: ago(600) }] })
          cy.login(account.email, account.password)
          cy.visit('/reports/sent-forms')
          ready()
          rows().should('have.length', 1).and('contain', 'Email')
          cy.get('[data-cy="sent-forms-action"]').click()
          cy.get('[data-cy="send-channel-whatsapp"]').click()
          cy.get('[data-cy="send-submit"]').click()
          cy.contains('Sent by WhatsApp').should('be.visible')
          rows().should('have.length', 1).and('contain', 'WhatsApp').and('contain', `+34${local}`)
          cy.task<any[]>('db:selectRows', { table: 'patient_doc_sends', columns: 'channel, automatic, sent_by', match: { doc_id: doc.docId, channel: 'whatsapp' } }).then((sends) => {
            expect(sends).to.have.length(1)
            expect(sends[0].automatic).to.eq(false)
            expect(sends[0].sent_by).to.eq(account.teamMemberId)
          })
        })
      })
    })
    cy.task('db:stopMetaGraphStub')
  })
})
