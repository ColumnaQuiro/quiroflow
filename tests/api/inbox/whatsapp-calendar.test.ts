import { asMeta } from '../../support/metaFlow'

// The calendar inside WhatsApp, end to end and without a browser: switched on
// in Settings (Meta is the stub), sent when somebody taps the reminder's
// button to change their visit, answered screen by screen as their phone asks,
// and the visit moved and confirmed in the chat, once.

const APP_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

interface Scene {
  account: any
  patientId: string
  appointmentId: string
  typeId: string
  phoneNumberId: string
  phone: string
  publicKey: string
}

const signed = (url: string, body: string, failOnStatusCode = true) =>
  cy
    .task<{ signature: string }>('db:signWhatsappBody', { body, appSecret: APP_SECRET })
    .then(({ signature }) => cy.request({ method: 'POST', url, body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature }, failOnStatusCode }))

/** One message from the patient's phone, as Meta delivers it. */
const fromPhone = (x: Scene, message: Record<string, unknown>) =>
  signed('/api/whatsapp/webhook', JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: x.phoneNumberId }, messages: [{ id: `wamid.${Date.now()}${Math.random()}`, from: `34${x.phone}`, ...message }] } }] }] }))

/** One screen asked for by their phone, and what it is given. */
const screen = (x: Scene, request: Record<string, unknown>) => {
  const meta = asMeta({ version: '3.0', ...request }, x.publicKey)
  return signed(`/api/whatsapp/flow/${x.account.accountId}`, JSON.stringify(meta.envelope)).then((response) => meta.read(response.body as string))
}

const flowsSent = () => cy.task<any[]>('db:metaGraphStubSends').then((sends) => sends.map((s) => s.body ?? s).filter((s) => s.interactive?.type === 'flow'))
const textsSent = (starting: string) => cy.task<any[]>('db:metaGraphStubSends').then((sends) => sends.map((s) => s.body ?? s).filter((s) => s.text?.body?.startsWith(starting)))
const visit = (id: string) => cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'id, starts_at, status, practitioner_id, appointment_type_id, confirmation_status', match: { id } }).its('0')

/** A clinic open every day with the calendar on, and a patient with a visit tomorrow who was sent its reminder. */
function setUp(run: (x: Scene) => void) {
  const phoneNumberId = `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
  const phone = `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
  cy.seedStaffAccount().then((account: any) => {
    cy.task('db:enableOnlineBooking', { clinicId: account.clinicId, everyDay: true })
    cy.task('db:updateRows', { table: 'team_members', values: { is_practitioner: true, online_booking_enabled: true }, match: { id: account.teamMemberId } })
    cy.task('db:setWhatsappAppSecret', { accountId: account.accountId, appSecret: APP_SECRET })
    cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'stub-token' })
    cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: 'waba-calendar', phoneNumberId })
    cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Seguimiento', durationMinutes: 30, defaultPriceCents: 4000, onlineBookingEnabled: true }).then((type) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: 'Ferrer' }).then((patient) => {
        cy.task<{ appointmentId: string }>('db:seedWhatsappReplyScenario', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, phoneNumberId, phone })
        cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'id', match: { patient_id: patient.id } }).then(([appointment]) => {
          cy.task('db:updateRows', { table: 'appointments', values: { appointment_type_id: type.id, practitioner_id: account.teamMemberId }, match: { id: appointment.id } })
          cy.login(account.email, account.password)
          cy.request({ method: 'POST', url: '/api/whatsapp/calendar', body: { enabled: true } }).its('status').should('eq', 200)
          cy.task<any[]>('db:metaGraphStubFlowCalls').then((calls) => {
            run({ account, patientId: patient.id, appointmentId: appointment.id, typeId: type.id, phoneNumberId, phone, publicKey: calls.find((c) => c.step === 'whatsapp_business_encryption').body.business_public_key })
          })
        })
      })
    })
  })
}

const tapsChange = (x: Scene) => fromPhone(x, { type: 'button', button: { text: 'Cambiar cita', payload: 'Cambiar cita' } })

/** Picks the last day and its first time from a day screen, and confirms. */
function finish(x: Scene, token: string, from: string, day: any) {
  const choice = { type: day.data.type, practitioner: day.data.practitioner, day: day.data.max_date }
  const ask = (at: string, data: Record<string, unknown>) => screen(x, { action: 'data_exchange', screen: at, flow_token: token, data: { ...choice, ...data } })
  return ask(from, { step: 'day' }).then((hour) => ask('REVIEW', { step: 'save', time: (hour.data.few ? hour.data.few_times : hour.data.many_times)[0].id }))
}
const throughTo = (x: Scene, token: string, from: string) => screen(x, { action: 'INIT', flow_token: token }).then((day) => finish(x, token, from, day))

describe('The calendar inside WhatsApp', () => {
  beforeEach(() => {
    cy.task('db:startMetaGraphStub', {})
  })
  afterEach(() => {
    cy.task('db:stopMetaGraphStub')
  })

  it('is published at Meta by the switch, and answers its sign of life', () => {
    setUp((x) => {
      cy.task<any[]>('db:metaGraphStubFlowCalls').then((calls) => {
        expect(calls.map((c) => c.step)).to.deep.eq(['whatsapp_business_encryption', 'flows', 'connect', 'publish'])
        expect(calls[1].body.endpoint_uri).to.match(new RegExp(`/api/whatsapp/flow/${x.account.accountId}$`))
        expect(calls[2].body.application_id).to.eq('STUBAPP')
      })
      screen(x, { action: 'ping' }).should('deep.eq', { data: { status: 'active' } })
      cy.request('/api/whatsapp/calendar').then(({ body }) => {
        expect(body.on).to.eq(true)
        expect(body.types).to.deep.eq([{ id: x.typeId, name: 'Seguimiento' }])
      })
      // Off and on again: what is published there serves.
      cy.request({ method: 'POST', url: '/api/whatsapp/calendar', body: { enabled: false } })
      cy.request('/api/whatsapp/calendar').its('body.on').should('eq', false)
      cy.request({ method: 'POST', url: '/api/whatsapp/calendar', body: { enabled: true } })
      cy.task<any[]>('db:metaGraphStubFlowCalls').then((calls) => expect(calls.filter((c) => c.step === 'publish')).to.have.length(1))
    })
  })

  it('refuses a request Meta did not sign, and one made for another key', () => {
    setUp((x) => {
      const url = `/api/whatsapp/flow/${x.account.accountId}`
      const body = JSON.stringify(asMeta({ action: 'ping' }, x.publicKey).envelope)
      cy.request({ method: 'POST', url, body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` }, failOnStatusCode: false }).its('status').should('eq', 432)
      signed(url, JSON.stringify({ encrypted_flow_data: 'AAAA', encrypted_aes_key: 'AAAA', initial_vector: 'AAAA' }), false).its('status').should('eq', 421)
    })
  })

  it('moves the visit to the day and time they pick, with the same person, and says so once', () => {
    setUp((x) => {
      tapsChange(x).its('status').should('eq', 200)
      flowsSent().then((flows) => {
        expect(flows).to.have.length(1)
        const token = flows[0].interactive.action.parameters.flow_token
        const ask = (from: string, data: Record<string, unknown>) => screen(x, { action: 'data_exchange', screen: from, flow_token: token, data })

        screen(x, { action: 'INIT', flow_token: token }).then((day) => {
          expect(day.screen).to.eq('DAY')
          expect(day.data.practitioner).to.eq(x.account.teamMemberId)
          const chosen = day.data.max_date
          ask('DAY', { step: 'day', type: day.data.type, practitioner: day.data.practitioner, day: chosen }).then((hour) => {
            expect(hour.screen).to.eq('HOUR')
            const time = (hour.data.few ? hour.data.few_times : hour.data.many_times)[0].id
            const choice = { type: day.data.type, practitioner: day.data.practitioner, day: chosen }
            ask('HOUR', { step: 'hour', ...choice, few_time: time, many_time: time }).then((review) => {
              expect(review.screen).to.eq('REVIEW')
              expect(review.data.moves).to.eq(true)
              ask('REVIEW', { step: 'save', ...choice, time }).its('screen').should('eq', 'SUCCESS')
              // The button tapped twice.
              ask('REVIEW', { step: 'save', ...choice, time }).its('screen').should('eq', 'SUCCESS')
            })
          })
          visit(x.appointmentId).then((moved) => {
            expect(moved.starts_at.slice(0, 10)).to.eq(chosen)
            expect(moved.practitioner_id).to.eq(x.account.teamMemberId)
            expect(moved.appointment_type_id).to.eq(x.typeId)
          })
          cy.task('db:selectRows', { table: 'appointments', columns: 'id', match: { patient_id: x.patientId } }).should('have.length', 1)

          // Their phone says the calendar closed; twice, as Meta may.
          const closed = { type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: JSON.stringify({ flow_token: token }) } } }
          fromPhone(x, closed)
          fromPhone(x, closed)
          textsSent('Cita cambiada, Lucía.').should('have.length', 1)
        })
      })
    })
  })

  it('answers «Otro día» under the times the receptionist offered, unless the clinic turned that off', () => {
    setUp((x) => {
      const tapsOtherDay = () => fromPhone(x, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'slot:other', title: 'Otro día' } } })
      // Nothing offered: nothing to open a calendar for.
      tapsOtherDay().its('status').should('eq', 200)
      flowsSent().should('have.length', 0)
      visit(x.appointmentId).then((booked) => {
        const on = new Date(booked.starts_at).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16)
        cy.task('db:insertRows', {
          table: 'receptionist_offers',
          rows: [{ account_id: x.account.accountId, conversation_key: x.patientId, slots: [{ date: '2030-01-07', time: '10:00', practitionerId: x.account.teamMemberId, practitionerName: null }], move_visit_on: on, auto: true }],
        })
      })
      tapsOtherDay().its('status').should('eq', 200)
      flowsSent().then((flows) => {
        expect(flows).to.have.length(1)
        expect(flows[0].interactive.body.text).to.eq('Aquí tienes todos los días con horas libres.')
        expect(flows[0].interactive.action.parameters.flow_cta).to.eq('Elegir otro día')
        throughTo(x, flows[0].interactive.action.parameters.flow_token, 'DAY').its('screen').should('eq', 'SUCCESS')
      })
      cy.task('db:selectRows', { table: 'appointments', columns: 'id', match: { patient_id: x.patientId } }).should('have.length', 1)

      cy.task('db:updateRows', { table: 'receptionist_offers', values: { status: 'open' }, match: { conversation_key: x.patientId } })
      cy.task('db:updateRows', { table: 'accounts', values: { whatsapp_calendar_in_offers: false }, match: { id: x.account.accountId } })
      tapsOtherDay().its('status').should('eq', 200)
      flowsSent().should('have.length', 1)
    })
  })

  it('is not sent again to somebody with no changes left', () => {
    setUp((x) => {
      cy.task('db:updateRows', { table: 'accounts', values: { patient_app_max_changes: 1 }, match: { id: x.account.accountId } })
      tapsChange(x)
      flowsSent().then((flows) => {
        const token = flows[0].interactive.action.parameters.flow_token
        throughTo(x, token, 'DAY').its('screen').should('eq', 'SUCCESS')
      })
      tapsChange(x).its('status').should('eq', 200)
      flowsSent().should('have.length', 1)
    })
  })

  it('books a new visit, asking for what and with whom, and never on a day they already have one', () => {
    setUp((x) => {
      cy.task('db:createAppointmentType', { accountId: x.account.accountId, name: 'Revisión', durationMinutes: 30, onlineBookingEnabled: true })
      cy.task('db:createAppointmentType', { accountId: x.account.accountId, name: 'Primera visita', durationMinutes: 60, onlineBookingEnabled: true, stage: 'first_visit' })
      visit(x.appointmentId).then((existing) => {
        cy.task<any[]>('db:insertRows', {
          table: 'whatsapp_calendar_links',
          rows: [{ account_id: x.account.accountId, patient_id: x.patientId, sent_to_patient_id: x.patientId, source: 'recall', kind: 'book', clinic_id: x.account.clinicId, language: 'es', expires_at: new Date(Date.now() + 86_400_000).toISOString() }],
        }).then(([link]) => {
          screen(x, { action: 'INIT', flow_token: link.id }).then((type) => {
            expect(type.screen).to.eq('TYPE')
            expect(type.data.types.map((t: any) => t.title).sort()).to.deep.eq(['Revisión', 'Seguimiento'])
            const choice = { type: x.typeId, practitioner: x.account.teamMemberId }
            screen(x, { action: 'data_exchange', screen: 'TYPE', flow_token: link.id, data: { step: 'type', ...choice } }).then((day) => {
              expect(day.screen).to.eq('DAY_AFTER_TYPE')
              const taken = existing.starts_at.slice(0, 10)
              expect(day.data.unavailable.includes(taken) || taken < day.data.min_date).to.eq(true)
              finish(x, link.id, 'DAY_AFTER_TYPE', day).its('screen').should('eq', 'SUCCESS')
            })
          })
          cy.task<any[]>('db:selectRows', { table: 'appointments', columns: 'id, source, status, practitioner_id, appointment_type_id', match: { patient_id: x.patientId, source: 'online' } }).then((booked) => {
            expect(booked).to.have.length(1)
            expect(booked[0].practitioner_id).to.eq(x.account.teamMemberId)
            expect(booked[0].appointment_type_id).to.eq(x.typeId)
          })
        })
      })
    })
  })

  it('believes nothing a phone says about whose visit it is', () => {
    setUp((x) => {
      screen(x, { action: 'INIT', flow_token: '00000000-0000-4000-8000-000000000000' }).its('screen').should('eq', 'NOTICE')
      screen(x, { action: 'data_exchange', screen: 'REVIEW', flow_token: 'unused', data: { step: 'save', type: x.typeId, practitioner: 'any', day: '2030-01-07', time: '10:00' } }).its('screen').should('eq', 'NOTICE_AFTER')
      cy.task('db:selectRows', { table: 'appointments', columns: 'id', match: { patient_id: x.patientId } }).should('have.length', 1)
    })
  })
})
