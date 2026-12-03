// "WhatsApp isn't reaching them": a patient who has stopped receiving the
// clinic's WhatsApps -- usually because WhatsApp is waiting for them to
// accept its updated terms, which they only see when they open the app -- is
// flagged where the clinic would otherwise find out from a no-show.
//
// The rule is in the database (20261203094258_whatsapp_unreachable.sql):
//   - a message we sent refused with 131026 is enough on its own;
//   - messages typed on the clinic's phone (Coexistence echoes) that never got
//     past one tick count only two or more in a row, the oldest over a day
//     old, and only at a clinic whose echoes normally do get delivered --
//     at one where Meta sends almost no statuses, a single tick means nothing.
// Anything from them, or of ours delivered, clears it.

function hoursAgo(n: number) {
  return new Date(Date.now() - n * 3_600_000).toISOString()
}
function tomorrowAt(h: number) {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}
// By ?open=, as a push notification does: the list opens on "Needs reply",
// and a thread whose last message is ours -- every one here -- is folded out
// of it.
function openThread(key: string) {
  cy.visit(`/inbox?open=${encodeURIComponent(key)}`)
  cy.get('[data-cy=thread-name]').should('be.visible')
}

describe('WhatsApp not reaching a patient', () => {
  it('flags a patient whose message was refused as undeliverable, first in Needs confirming and on the thread, until they write', () => {
    cy.seedStaffAccount().then((account) => {
      const patient = (first: string) => cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: 'Aviso' })
      patient('Llega').then((fine) => {
        patient('Bloqueada').then((blocked) => {
          // Both have a visit tomorrow; the one we can reach is earlier.
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: fine.id, practitionerId: account.teamMemberId, startsAt: tomorrowAt(9) })
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: blocked.id, practitionerId: account.teamMemberId, startsAt: tomorrowAt(12) })
          cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: fine.id, phoneNumber: '34600444001', direction: 'outbound', status: 'delivered', createdAt: hoursAgo(20) })
          cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: blocked.id, phoneNumber: '34600444002', direction: 'outbound', status: 'read', createdAt: hoursAgo(200) })
          cy.task('db:createWhatsappMessage', {
            accountId: account.accountId,
            patientId: blocked.id,
            phoneNumber: '34600444002',
            direction: 'outbound',
            status: 'failed',
            errorCode: '131026',
            errorMessage: 'Message undeliverable',
            createdAt: hoursAgo(20),
          })

          cy.login(account.email, account.password)
          cy.visit('/practitioner')
          cy.get('[data-cy=needs-confirming-row]').should('have.length', 2)
          // First, though later in the day, and saying why.
          cy.get('[data-cy=needs-confirming-row]').first().should('contain.text', 'Bloqueada').find('[data-cy=needs-confirming-no-whatsapp]').should('contain.text', "WhatsApp isn't reaching them")
          cy.get('[data-cy=needs-confirming-row]').last().should('contain.text', 'Llega').find('[data-cy=needs-confirming-no-whatsapp]').should('not.exist')

          openThread(blocked.id)
          cy.get('[data-cy=thread-whatsapp-unreachable]').should('contain.text', "WhatsApp messages haven't been reaching them since").and('contain.text', 'accept its updated terms')

          openThread(fine.id)
          cy.get('[data-cy=thread-whatsapp-unreachable]').should('not.exist')

          // They accepted the terms and wrote: the warning goes.
          cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: blocked.id, phoneNumber: '34600444002', direction: 'inbound', bodyPreview: 'Ya lo he visto, perdona', createdAt: hoursAgo(0.1) })
          openThread(blocked.id)
          cy.contains('Ya lo he visto, perdona').should('be.visible')
          cy.get('[data-cy=thread-whatsapp-unreachable]').should('not.exist')
        })
      })
    })
  })

  it('reads phone-typed messages stuck on one tick as not reaching them only where those normally get delivered', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Tick', lastName: 'Gris' }).then((p) => {
        const echo = (phoneNumber: string, status: string, createdAt: string, patientId?: string) =>
          cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId, phoneNumber, direction: 'outbound', origin: 'business_app', status, createdAt })

        // Two reminders typed on the phone, a day and more apart, neither
        // ever delivered -- after earlier ones that were.
        echo('34600555001', 'read', hoursAgo(300), p.id)
        echo('34600555001', 'sent', hoursAgo(50), p.id)
        echo('34600555001', 'sent', hoursAgo(26), p.id)
        // Somebody who is not a patient, the same.
        echo('34600555099', 'sent', hoursAgo(49))
        echo('34600555099', 'sent', hoursAgo(30))

        // So far the clinic's phone messages have no delivery record to
        // speak of, so a missing tick proves nothing: no warning.
        cy.login(account.email, account.password)
        openThread(p.id)
        cy.get('[data-cy=thread-whatsapp-unreachable]').should('not.exist')

        // Now the clinic's other phone messages are delivered as a rule:
        // the same two stuck ones mean something.
        for (let i = 0; i < 20; i++) echo(`3460066${String(i).padStart(4, '0')}`, 'delivered', hoursAgo(48 + i))
        openThread(p.id)
        cy.get('[data-cy=thread-whatsapp-unreachable]').should('be.visible')
        openThread('34600555099')
        cy.get('[data-cy=thread-whatsapp-unreachable]').should('be.visible')
        cy.get('[data-cy=thread-whatsapp-unreachable-call]').should('have.attr', 'href', 'tel:+34600555099')
      })
    })
  })
})
