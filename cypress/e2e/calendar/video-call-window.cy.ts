import { todayAt } from '../../support/calendar'

// A videoconsulta's call has a window of its own (pages/llamada), so moving
// around the app or changing account does not cut it off; the note stays on
// the visit's screen (pages/videoconsulta). Cypress drives one window, so
// each side is tested with the spec playing the other over their channel.

function seedOnlineVisit() {
  return cy.seedStaffAccount().then((account) =>
    cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Revisión online', visitMode: 'online' }).then((type) =>
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Iris', lastName: 'Molina' }).then((patient) =>
        cy
          .task<{ id: string }>('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, appointmentTypeId: type.id, startsAt: todayAt(10, 0) })
          .then((appointment) => ({ account, id: appointment.id })),
      ),
    ),
  )
}

/** The other side of the conversation; `heard` is what the app has said. */
function otherSide(id: string) {
  const channel = new BroadcastChannel(`quiroflow-llamada-${id}`)
  const heard: string[] = []
  channel.onmessage = (e) => heard.push(e.data)
  return { heard, say: (message: string) => channel.postMessage(message) }
}

describe('The video call has its own window', () => {
  it('opens from the visit, says it is open after coming back, and is brought to the front', () => {
    seedOnlineVisit().then(({ account, id }) => {
      cy.login(account.email, account.password)
      cy.visit(`/videoconsulta/${id}`, {
        onBeforeLoad(win) {
          cy.stub(win, 'open').as('open').returns({ focus: () => {}, location: { href: '' } })
        },
      })
      cy.get('[data-cy=video-staff-patient]', { timeout: 20000 }).should('contain', 'Iris Molina')
      cy.get('[data-cy=myday-today]').should('be.visible')
      cy.get('[data-cy=video-staff-start]').should('contain', 'Start the video call').click()
      cy.get('@open').should('have.been.calledWith', `/llamada/${id}`, `quiroflow-llamada-${id}`)

      cy.wrap(null).then(() => {
        const call = otherSide(id)
        call.say('open')
        cy.get('[data-cy=video-staff-start]').should('contain', 'Show the call').click()
        // By name only: an address would load the window again and drop the call.
        cy.get('@open').should('have.been.calledWith', '', `quiroflow-llamada-${id}`)

        cy.then(() => call.say('closed'))
        cy.get('[data-cy=video-staff-start]').should('not.contain', 'Show the call')
      })
    })
  })

  it('stays in the call when the account changes, and closes when the visit is finished', () => {
    seedOnlineVisit().then(({ account, id }) => {
      cy.seedStaffAccount().then((other) => {
        cy.intercept('https://*.daily.co/**', { headers: { 'content-type': 'text/html' }, body: '<html></html>' })
        cy.intercept('POST', `/api/video/${id}/start`, { url: 'https://example.daily.co/room', token: 'token' }).as('start')
        cy.login(account.email, account.password)
        cy.visit(`/llamada/${id}`, {
          onBeforeLoad(win) {
            cy.stub(win, 'close').as('close')
          },
        })
        cy.wait('@start')
        cy.get('[data-cy=video-window]').should('have.attr', 'data-phase', 'in_call')

        cy.window().then(async (win: any) => {
          win.stillHere = true
          const app = win.document.querySelector('#__nuxt').__vue_app__.$nuxt
          const { error } = await app.$supabase.client.auth.signInWithPassword({ email: other.email, password: other.password })
          expect(error).to.equal(null)
          win.document.dispatchEvent(new win.Event('visibilitychange'))
        })
        // Long enough for the reload this used to cause.
        cy.wait(2000)
        cy.window().its('stillHere').should('equal', true)
        cy.get('[data-cy=video-window]').should('have.attr', 'data-phase', 'in_call')

        cy.wrap(null).then(() => {
          const screen = otherSide(id)
          screen.say('ping')
          cy.wrap(screen.heard).should('include', 'open').then(() => screen.say('end'))
          cy.get('[data-cy=video-window]').should('have.attr', 'data-phase', 'ended')
          cy.get('@close').should('have.been.called')
        })
      })
    })
  })
})
