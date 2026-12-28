// A clinic's question, passed from the help assistant to the QuiroFlow team:
// it lands in the Inbox of the account that answers (support_platform), with
// what had been said before it as a note, and the answer written there comes
// back to the clinic. No other clinic can read, write or answer it.

type Row = Record<string, any>
const rows = (table: string, match: Row, columns = '*') => cy.task<Row[]>('db:selectRows', { table, columns, match })
const ask = (url: string, body: Row) => cy.request({ method: 'POST', url, body, failOnStatusCode: false })

describe('A question passed to the QuiroFlow team', () => {
  let before: Row[] = []
  afterEach(() => {
    cy.task('db:deleteRows', { table: 'support_platform', match: { singleton: true } }).then(() => {
      if (before.length) cy.task('db:insertRows', { table: 'support_platform', rows: before })
    })
  })

  it('reaches their Inbox, and only their answer comes back', () => {
    rows('support_platform', { singleton: true }).then((r) => (before = r))
    cy.task('db:deleteRows', { table: 'support_platform', match: { singleton: true } })
    cy.seedStaffAccount().then((quiroflow) => {
      cy.task('db:insertRows', { table: 'support_platform', rows: [{ account_id: quiroflow.accountId }] })
      cy.seedStaffAccount().then((clinic) => {
        cy.seedStaffAccount().then((stranger) => {
          cy.login(clinic.email, clinic.password)
          ask('/api/help/team', { message: 'The payment is missing', screen: '/billing' }).then((sent) => {
            expect(sent.status).to.eq(200)
            const { threadId, conversationId } = sent.body
            const recipientId = `support:${threadId}`

            rows('whatsapp_messages', { external_contact_id: recipientId }).then((copies) => {
              expect(copies.map((m) => [m.account_id, m.channel, m.direction, m.body_preview])).to.deep.eq([[quiroflow.accountId, 'support', 'inbound', 'The payment is missing']])
            })
            rows('inbox_notes', { conversation_key: recipientId }).then((notes) => {
              expect(notes).to.have.length(1)
              expect(notes[0]!.account_id).to.eq(quiroflow.accountId)
              expect(notes[0]!.author_id).to.eq(null)
              expect(notes[0]!.body).to.contain('Pantalla: ')
            })

            // Not even the clinic itself can answer as QuiroFlow.
            ask('/api/support/reply', { recipientId, text: 'Me' }).its('status').should('eq', 403)

            cy.login(stranger.email, stranger.password)
            ask('/api/help/team', { threadId, message: 'Mine now' }).its('status').should('eq', 404)
            ask('/api/help/team', { conversationId, message: 'Mine now' }).its('status').should('eq', 404)
            cy.request({ url: `/api/help/conversations/one?thread=${threadId}`, failOnStatusCode: false }).its('status').should('eq', 404)
            cy.request({ url: `/api/help/conversations/one?id=${conversationId}`, failOnStatusCode: false }).its('status').should('eq', 404)
            ask('/api/support/reply', { recipientId, text: 'Me' }).its('status').should('eq', 403)

            cy.login(quiroflow.email, quiroflow.password)
            ask('/api/support/reply', { recipientId, text: 'It is there now' }).its('status').should('eq', 200)
            rows('whatsapp_messages', { external_contact_id: recipientId, direction: 'outbound' }).then((copies) => {
              expect(copies.map((m) => m.body_preview)).to.deep.eq(['It is there now'])
            })

            cy.login(clinic.email, clinic.password)
            cy.request(`/api/help/conversations/one?id=${conversationId}`).then((one) => {
              expect(one.body.messages.map((m: Row) => [m.from, m.body])).to.deep.eq([['me', 'The payment is missing'], ['team', 'It is there now']])
            })
          })
        })
      })
    })
  })
})
