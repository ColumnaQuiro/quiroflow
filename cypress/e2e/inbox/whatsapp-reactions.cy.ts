// A WhatsApp reaction is shown on the message it reacts to, as on the
// patient's phone, rather than as a message of its own
// (whatsapp_messages.contact_reaction). A new emoji replaces theirs, an empty
// one -- taken back -- clears it, and none of it is a message: nothing new in
// the thread. A reaction to a message QuiroFlow does not have still arrives as
// the "Ha reaccionado con" line, so nothing is lost.
let phoneNumberId = ''
let phone = ''
let appSecret = ''

function deliver(message: Record<string, unknown>) {
  const body = JSON.stringify({
    entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ id: `wamid.r${Date.now()}${Math.random()}`, from: `34${phone}`, ...message }] } }] }],
  })
  return cy.task<{ signature: string }>('db:signWhatsappBody', { body, appSecret }).then((signed) =>
    cy.request({ method: 'POST', url: '/api/whatsapp/webhook', body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signed.signature } }),
  )
}
const react = (messageId: string, emoji: string) => deliver({ type: 'reaction', reaction: { message_id: messageId, emoji } })

type Row = { id: string; wamid: string | null; direction: string; body_preview: string | null; contact_reaction: string | null }

describe('WhatsApp reactions', () => {
  it('shows a reaction on the message it is about, replaces it, and clears it when taken back', () => {
    phoneNumberId = `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
    phone = `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    appSecret = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')

    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Elena', lastName: 'Reacciona' }).then((patient) => {
        cy.task('db:setWhatsappAppSecret', { accountId: account.accountId, appSecret })
        cy.task('db:seedWhatsappReplyScenario', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, phoneNumberId, phone, confirmationStatus: null })
        const wamid = `wamid.ours${Date.now()}`
        cy.task('db:insertRows', {
          table: 'whatsapp_messages',
          rows: [{ account_id: account.accountId, patient_id: patient.id, phone_number: `34${phone}`, wamid, direction: 'outbound', status: 'read', body_preview: 'Tu cita queda el martes a las 10:00.', channel: 'whatsapp' }],
        })
        const rows = () => cy.task<Row[]>('db:selectRows', { table: 'whatsapp_messages', columns: 'id, wamid, direction, body_preview, contact_reaction', match: { patient_id: patient.id } })
        // The scenario seeds a reminder of its own; ours is the one with this wamid.
        const ours = () => rows().then((list) => list.find((r) => r.wamid === wamid)!)

        react(wamid, '👍')
        ours().its('contact_reaction').should('eq', '👍')
        // Not a message: nothing inbound was stored for it.
        rows().then((list) => expect(list.filter((r) => r.direction === 'inbound')).to.have.length(0))

        cy.login(account.email, account.password)
        cy.visit('/inbox')
        cy.showAllConversations()
        cy.contains('Elena Reacciona').click()
        cy.contains('[data-cy=thread-message]', 'Tu cita queda el martes').find('[data-cy=message-reaction]').should('have.text', '👍')

        // Changed on the phone: replaced, not added. (The open thread patches
        // it in place from the realtime UPDATE, as it does ticks; the thread is
        // reopened here because local realtime does not deliver to Cypress.)
        const reopen = () => {
          cy.reload()
          cy.showAllConversations()
          cy.contains('Elena Reacciona').click()
        }
        react(wamid, '❤️')
        ours().its('contact_reaction').should('eq', '❤️')
        reopen()
        cy.contains('[data-cy=thread-message]', 'Tu cita queda el martes').find('[data-cy=message-reaction]').should('have.text', '❤️')

        // Taken back: gone.
        react(wamid, '')
        ours().its('contact_reaction').should('be.null')
        reopen()
        cy.contains('[data-cy=thread-message]', 'Tu cita queda el martes').should('be.visible').find('[data-cy=message-reaction]').should('not.exist')

        // About a message QuiroFlow never had: kept as the line, drawn small.
        react('wamid.unknown-to-us', '🙏')
        rows().then((list) => expect(list.filter((r) => r.direction === 'inbound').map((r) => r.body_preview)).to.deep.eq(['Ha reaccionado con 🙏']))
        reopen()
        cy.get('[data-cy=thread-reaction-line]').should('contain', '🙏')
        rows().then((list) => expect(list.filter((r) => r.direction === 'outbound')).to.have.length(2))
      })
    })
  })

  // The clinic's own reaction (clinic_reaction): made on the WhatsApp Business
  // app the number is shared with, it arrives as an echo and used to be
  // dropped; made in the Inbox, it goes to WhatsApp as a real reaction.
  function scenario() {
    phoneNumberId = `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
    phone = `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    appSecret = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
    const wamid = `wamid.theirs${Date.now()}`
    return cy.seedStaffAccount().then((account) =>
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Bruno', lastName: 'Reacciones' }).then((patient) => {
        cy.task('db:setWhatsappAppSecret', { accountId: account.accountId, appSecret })
        cy.task('db:seedWhatsappReplyScenario', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, phoneNumberId, phone, confirmationStatus: null })
        // They wrote an hour ago: the window is open.
        cy.task('db:insertRows', {
          table: 'whatsapp_messages',
          rows: [{ account_id: account.accountId, patient_id: patient.id, phone_number: `34${phone}`, wamid, direction: 'inbound', status: 'received', body_preview: '¿Me confirmáis la cita del jueves?', channel: 'whatsapp', created_at: new Date(Date.now() - 3600_000).toISOString() }],
        })
        const row = () => cy.task<{ contact_reaction: string | null; clinic_reaction: string | null }[]>('db:selectRows', { table: 'whatsapp_messages', columns: 'contact_reaction, clinic_reaction', match: { wamid } }).its(0)
        return cy.wrap({ account, patient, wamid, row })
      }),
    )
  }

  function echo(messageId: string, emoji: string) {
    const body = JSON.stringify({
      entry: [{ changes: [{ field: 'smb_message_echoes', value: { metadata: { phone_number_id: phoneNumberId }, message_echoes: [{ id: `wamid.e${Date.now()}${Math.random()}`, from: '34910000000', to: `34${phone}`, type: 'reaction', reaction: { message_id: messageId, emoji } }] } }] }],
    })
    return cy.task<{ signature: string }>('db:signWhatsappBody', { body, appSecret }).then((signed) =>
      cy.request({ method: 'POST', url: '/api/whatsapp/webhook', body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signed.signature } }),
    )
  }

  it('shows a reaction made on the WhatsApp Business app, as the clinic\'s', () => {
    scenario().then(({ account, wamid, row }) => {
      echo(wamid, '❤️')
      row().should('deep.eq', { contact_reaction: null, clinic_reaction: '❤️' })
      // Not a message of the thread.
      cy.task<unknown[]>('db:selectRows', { table: 'whatsapp_messages', columns: 'id', match: { account_id: account.accountId, origin: 'business_app' } }).should('have.length', 0)

      cy.login(account.email, account.password)
      cy.visit('/inbox')
      cy.showAllConversations()
      cy.contains('Bruno Reacciones').click()
      cy.contains('[data-cy=thread-message]', 'Me confirmáis').find('[data-cy=message-reaction]').should('have.text', '❤️')

      echo(wamid, '')
      row().its('clinic_reaction').should('be.null')
    })
  })

  it('reacts from the Inbox as a WhatsApp reaction, and takes it back', () => {
    cy.task('db:startMetaGraphStub', {})
    scenario().then(({ account, wamid, row }) => {
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'wa-test-token' })
      cy.login(account.email, account.password)
      cy.visit('/inbox')
      cy.showAllConversations()
      cy.contains('Bruno Reacciones').click()

      const bubble = () => cy.contains('[data-cy=thread-message]', 'Me confirmáis')
      bubble().find('[data-cy=message-react]').click({ force: true })
      cy.get('[data-cy="message-react-👍"]').click()
      bubble().find('[data-cy=message-reaction]').should('have.text', '👍')
      row().its('clinic_reaction').should('eq', '👍')
      cy.task<any[]>('db:metaGraphStubSends').then((sends) => {
        const sent = sends.at(-1)
        expect(sent.type).to.eq('reaction')
        expect(sent.to).to.eq(`34${phone}`)
        expect(sent.reaction).to.deep.eq({ message_id: wamid, emoji: '👍' })
      })

      // The one already chosen, chosen again: taken back, on WhatsApp too.
      bubble().find('[data-cy=message-react]').click({ force: true })
      cy.get('[data-cy="message-react-👍"]').should('have.attr', 'aria-checked', 'true').click()
      bubble().find('[data-cy=message-reaction]').should('not.exist')
      row().its('clinic_reaction').should('be.null')
      cy.task<any[]>('db:metaGraphStubSends').then((sends) => expect(sends.at(-1).reaction).to.deep.eq({ message_id: wamid, emoji: '' }))
    })
    cy.task('db:stopMetaGraphStub')
  })
})
