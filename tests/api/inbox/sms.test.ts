import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'

// Text messages for a US clinic: what goes out, what comes back, and STOP.
// Twilio is a stand-in on the port NUXT_TWILIO_API_BASE_URL names
// (.github/e2e.env); its webhooks are posted here, signed as Twilio signs them.

const ACCOUNT_SID = Cypress.env('TWILIO_ACCOUNT_SID') as string
const TOKEN = Cypress.env('TWILIO_AUTH_TOKEN') as string
const ORIGIN = 'https://sms.example.test'

let server: Server | null = null
let sent: Record<string, string>[] = []
/** What the stand-in answers the next send with; null is "queued". */
let refuseWith: number | null = null

const digits = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0')
const sid = () => `SM${digits(16)}${digits(16)}`

function sign(path: string, params: Record<string, string>, token = TOKEN) {
  const text = Object.keys(params).sort().reduce((all, name) => all + name + params[name], ORIGIN + path)
  return createHmac('sha1', token).update(text).digest('base64')
}

function twilio(path: '/api/sms/webhook' | '/api/sms/status', params: Record<string, string>, token = TOKEN) {
  const all = { AccountSid: ACCOUNT_SID, ...params }
  return cy.request({
    method: 'POST',
    url: path,
    body: new URLSearchParams(all).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sign(path, all, token) },
    failOnStatusCode: false,
  })
}

interface Clinic {
  account: { accountId: string; clinicId: string; email: string; password: string }
  patientId: string
  /** The clinic's number and the patient's, with their "+". */
  number: string
  phone: string
}

function seed(opts: { consent?: boolean; status?: string }, then: (clinic: Clinic) => void) {
  const number = `+1888555${digits(4)}`
  const phone = `+1817555${digits(4)}`
  cy.seedStaffAccount().then((account: any) => {
    cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paula', lastName: 'Prueba', phone: phone.slice(2), phoneCountryCode: 'US' }).then((patient: any) => {
      cy.task('db:setSmsClinic', { accountId: account.accountId, phoneNumber: number, status: opts.status, patientId: patient.id, consent: opts.consent }).then(() => then({ account, patientId: patient.id, number, phone }))
    })
  })
}

const messages = (accountId: string) =>
  cy.task<any[]>('db:selectRows', { table: 'whatsapp_messages', columns: 'id, wamid, patient_id, phone_number, channel, direction, status, body_preview, sms_segments, appointment_id', match: { account_id: accountId } })
const optOuts = (accountId: string) => cy.task<any[]>('db:selectRows', { table: 'sms_opt_outs', columns: 'phone_number, source', match: { account_id: accountId } })
const text = (clinic: Clinic, body: string, id = sid()) => twilio('/api/sms/webhook', { MessageSid: id, From: clinic.phone, To: clinic.number, Body: body, NumMedia: '0', NumSegments: '1' })
const reply = (clinic: Clinic, body: string) => cy.request({ method: 'POST', url: '/api/sms/send', body: { patientId: clinic.patientId, text: body }, failOnStatusCode: false })

describe('Text messages', () => {
  before(() => {
    server = createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        res.setHeader('content-type', 'application/json')
        if (refuseWith) {
          res.statusCode = 400
          return res.end(JSON.stringify({ code: refuseWith, message: 'Refused', status: 400 }))
        }
        sent.push({ ...Object.fromEntries(new URLSearchParams(raw)), _path: req.url ?? '', _auth: String(req.headers.authorization) })
        res.statusCode = 201
        res.end(JSON.stringify({ sid: sid(), num_segments: '1', status: 'queued', error_code: null }))
      })
    }).listen(9150, '127.0.0.1')
  })
  after(() => {
    server?.close()
    server = null
  })
  beforeEach(() => {
    sent = []
    refuseWith = null
  })

  it('refuses a webhook Twilio did not sign', () => {
    seed({}, (clinic) => {
      twilio('/api/sms/webhook', { MessageSid: sid(), From: clinic.phone, To: clinic.number, Body: 'STOP' }, 'not-the-token').its('status').should('eq', 403)
      cy.request({ method: 'POST', url: '/api/sms/status', body: 'MessageStatus=failed', headers: { 'content-type': 'application/x-www-form-urlencoded' }, failOnStatusCode: false }).its('status').should('eq', 403)
      messages(clinic.account.accountId).should('have.length', 0)
      optOuts(clinic.account.accountId).should('have.length', 0)
    })
  })

  it('files what a patient texts in their conversation, once', () => {
    seed({}, (clinic) => {
      const id = sid()
      text(clinic, 'Can I come at 11 instead?', id).then((res: any) => {
        expect(res.status).to.eq(200)
        expect(res.body).to.eq('<Response></Response>')
      })
      text(clinic, 'Can I come at 11 instead?', id).its('status').should('eq', 200)
      messages(clinic.account.accountId).then((rows) => {
        expect(rows).to.have.length(1)
        expect(rows[0]).to.include({ wamid: id, patient_id: clinic.patientId, channel: 'sms', direction: 'inbound', body_preview: 'Can I come at 11 instead?', phone_number: clinic.phone.slice(1) })
        // Nothing answers by itself.
        expect(sent).to.have.length(0)
      })
    })
  })

  it('confirms a booking by text to a patient who agreed, saying no more than the day and the clinic', () => {
    seed({}, (clinic) => {
      cy.task('db:setAutomaticMessages', { accountId: clinic.account.accountId, confirmation: true, channels: ['sms', 'email'] })
      const startsAt = new Date(Date.now() + 5 * 86_400_000).toISOString()
      cy.task('db:createAppointment', { accountId: clinic.account.accountId, clinicId: clinic.account.clinicId, patientId: clinic.patientId, startsAt }).then((appointment: any) => {
        cy.login(clinic.account.email, clinic.account.password)
        cy.request({ method: 'POST', url: '/api/appointments/send-confirmation', body: { appointmentId: appointment.id } }).then(() => {
          expect(sent).to.have.length(1)
          expect(sent[0]).to.include({ From: clinic.number, To: clinic.phone, StatusCallback: `${ORIGIN}/api/sms/status`, _path: `/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json` })
          expect(sent[0]!.Body).to.contain('Your appointment is booked for')
          expect(sent[0]!.Body).to.contain('Reply STOP to opt out')
          expect(sent[0]!.Body).not.to.contain('Paula')
        })
        messages(clinic.account.accountId).then((rows) => {
          expect(rows).to.have.length(1)
          expect(rows[0]).to.include({ channel: 'sms', direction: 'outbound', status: 'sent', sms_segments: 1, appointment_id: appointment.id })
        })
      })
    })
  })

  it('says how a patient can be written to, and why not by text', () => {
    seed({ consent: false }, (clinic) => {
      cy.login(clinic.account.email, clinic.account.password)
      const routes = (purpose = '') => cy.request(`/api/patients/${clinic.patientId}/send-routes${purpose}`).its('body')
      // No WhatsApp at this clinic, so it is not a row at all.
      routes().then((body: any) => {
        expect(body.preferred).to.eq(null)
        expect(body.routes.map((r: any) => [r.channel, r.blocker])).to.deep.eq([['sms', 'no_consent'], ['email', 'no_email']])
      })
      cy.task('db:updateRows', { table: 'patients', values: { sms_consent_at: new Date().toISOString(), email: 'paula@example.test' }, match: { id: clinic.patientId } })
      routes().then((body: any) => {
        expect(body.preferred).to.eq('sms')
        expect(body.routes.every((r: any) => r.blocker === null)).to.eq(true)
      })
      // Advertising never goes by text, and by email only to who agreed to it.
      routes('?for=marketing').then((body: any) => expect(body.routes.map((r: any) => [r.channel, r.blocker])).to.deep.eq([['email', 'no_marketing']]))
      text(clinic, 'STOP').then(() => {
        routes().then((body: any) => {
          expect(body.preferred).to.eq('email')
          expect(body.routes.find((r: any) => r.channel === 'sms').blocker).to.eq('stopped')
        })
      })
    })
  })

  it('confirms on the channel picked at the desk, over the clinic\'s own', () => {
    seed({}, (clinic) => {
      // Automatic confirmations are off: only the pick sends this one.
      cy.task('db:setAutomaticMessages', { accountId: clinic.account.accountId, confirmation: false, channels: ['email'] })
      cy.task('db:createAppointment', { accountId: clinic.account.accountId, clinicId: clinic.account.clinicId, patientId: clinic.patientId, startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }).then((appointment: any) => {
        cy.login(clinic.account.email, clinic.account.password)
        cy.request({ method: 'POST', url: '/api/appointments/send-confirmation', body: { appointmentId: appointment.id, channel: 'sms' } }).then(() => {
          expect(sent).to.have.length(1)
          expect(sent[0]!.To).to.eq(clinic.phone)
        })
      })
    })
  })

  it('does not say how to reach another clinic\'s patient', () => {
    seed({}, (theirs) => {
      seed({}, (mine) => {
        cy.login(mine.account.email, mine.account.password)
        cy.request({ url: `/api/patients/${theirs.patientId}/send-routes`, failOnStatusCode: false }).its('status').should('eq', 404)
        cy.request({ method: 'POST', url: '/api/patients/send-routes', body: { patientIds: [theirs.patientId] } }).its('body').should('deep.eq', [])
      })
    })
  })

  it('takes a brought-over patient as one who can be texted, in a US clinic only, and keeps an unticked box', () => {
    const consent = (id: string) => cy.task<any[]>('db:selectRows', { table: 'patients', columns: 'sms_consent_at, sms_consent_source', match: { id } }).then((rows) => rows[0])
    const bring = (accountId: string, reference: string | null) =>
      cy.task<any[]>('db:insertRows', { table: 'patients', rows: [{ account_id: accountId, first_name: 'Olga', last_name: 'Prueba', external_reference: reference }] }).then((rows) => rows[0].id as string)
    seed({}, (clinic) => {
      bring(clinic.account.accountId, 'MB-1').then((id) => {
        consent(id).should('include', { sms_consent_source: 'import' })
        cy.task('db:updateRows', { table: 'patients', values: { sms_consent_at: null, sms_consent_source: null }, match: { id } })
        cy.task('db:updateRows', { table: 'patients', values: { last_name: 'Otra' }, match: { id } })
        consent(id).should('deep.eq', { sms_consent_at: null, sms_consent_source: null })
      })
      // Nobody at the clinic made this one: a booking page asks for itself.
      bring(clinic.account.accountId, null).then((id) => consent(id).should('include', { sms_consent_at: null }))
    })
    cy.seedStaffAccount().then((other: any) => bring(other.accountId, 'MB-1').then((id) => consent(id).should('include', { sms_consent_at: null })))
  })

  it('does not text a patient who has not agreed', () => {
    seed({ consent: false }, (clinic) => {
      cy.task('db:setAutomaticMessages', { accountId: clinic.account.accountId, confirmation: true, channels: ['sms'] })
      cy.task('db:createAppointment', { accountId: clinic.account.accountId, clinicId: clinic.account.clinicId, patientId: clinic.patientId, startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }).then((appointment: any) => {
        cy.login(clinic.account.email, clinic.account.password)
        cy.request({ method: 'POST', url: '/api/appointments/send-confirmation', body: { appointmentId: appointment.id } })
        reply(clinic, 'Hello').then((res: any) => {
          expect(res.status).to.eq(400)
          expect(sent).to.have.length(0)
        })
      })
      // They text the clinic: now a person may answer them.
      text(clinic, 'Hi, is this the clinic?')
      reply(clinic, 'Yes, how can we help?').then((res: any) => {
        expect(res.status).to.eq(200)
        expect(sent).to.have.length(1)
      })
    })
  })

  it('stops at STOP, for people and for automatic messages, until START', () => {
    seed({}, (clinic) => {
      cy.login(clinic.account.email, clinic.account.password)
      text(clinic, 'Stop')
      optOuts(clinic.account.accountId).should('deep.equal', [{ phone_number: clinic.phone.slice(1), source: 'reply' }])
      reply(clinic, 'Are you sure?').then((res: any) => {
        expect(res.status).to.eq(400)
        expect(res.body.statusMessage).to.contain('STOP')
        expect(sent).to.have.length(0)
      })
      cy.task('db:setAutomaticMessages', { accountId: clinic.account.accountId, confirmation: true, channels: ['sms'] })
      cy.task('db:createAppointment', { accountId: clinic.account.accountId, clinicId: clinic.account.clinicId, patientId: clinic.patientId, startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }).then((appointment: any) => {
        cy.request({ method: 'POST', url: '/api/appointments/send-confirmation', body: { appointmentId: appointment.id } }).then(() => expect(sent).to.have.length(0))
      })
      text(clinic, 'START')
      optOuts(clinic.account.accountId).should('have.length', 0)
      reply(clinic, 'Welcome back').its('status').should('eq', 200)
    })
  })

  it('answers HELP with how to reach the clinic', () => {
    seed({}, (clinic) => {
      text(clinic, 'HELP').then(() => {
        expect(sent).to.have.length(1)
        expect(sent[0]!.To).to.eq(clinic.phone)
        expect(sent[0]!.Body).to.contain('Reply STOP to opt out')
      })
    })
  })

  it('learns of a STOP the network kept to itself, from the send and from the status', () => {
    seed({}, (clinic) => {
      cy.login(clinic.account.email, clinic.account.password)
      reply(clinic, 'See you at 5').its('status').should('eq', 200)
      messages(clinic.account.accountId).then((rows) => {
        twilio('/api/sms/status', { MessageSid: rows[0].wamid, MessageStatus: 'delivered', From: clinic.number, To: clinic.phone }).its('status').should('eq', 200)
        messages(clinic.account.accountId).then((after) => expect(after[0].status).to.eq('delivered'))
      })
      cy.wrap(null).then(() => void (refuseWith = 21610))
      reply(clinic, 'Or at 6').its('status').should('eq', 400)
      optOuts(clinic.account.accountId).should('deep.equal', [{ phone_number: clinic.phone.slice(1), source: 'carrier' }])
    })
    seed({}, (clinic) => {
      cy.wrap(null).then(() => void (refuseWith = null))
      cy.login(clinic.account.email, clinic.account.password)
      reply(clinic, 'See you at 5').its('status').should('eq', 200)
      messages(clinic.account.accountId).then((rows) => {
        twilio('/api/sms/status', { MessageSid: rows[0].wamid, MessageStatus: 'undelivered', ErrorCode: '21610', From: clinic.number, To: clinic.phone }).its('status').should('eq', 200)
        messages(clinic.account.accountId).then((after) => expect(after[0].status).to.eq('failed'))
        optOuts(clinic.account.accountId).should('have.length', 1)
      })
    })
  })

  it('sends nothing while the number is still being verified, and keeps what arrives', () => {
    seed({ status: 'pending' }, (clinic) => {
      cy.login(clinic.account.email, clinic.account.password)
      text(clinic, 'HELP')
      reply(clinic, 'Hello').then((res: any) => {
        expect(res.status).to.eq(400)
        expect(sent).to.have.length(0)
      })
      messages(clinic.account.accountId).should('have.length', 1)
    })
  })

  it('leaves patients and strangers who text to the receptionist, where the clinic has one', () => {
    const number = `+1888555${digits(4)}`
    const patientPhone = `+1817555${digits(4)}`
    const strangerPhone = `+1682555${digits(4)}`
    const quietPhone = `+1469555${digits(4)}`
    const write = (From: string, Body: string) => twilio('/api/sms/webhook', { MessageSid: sid(), From, To: number, Body, NumMedia: '0', NumSegments: '1' })
    const leads = (accountId: string) => cy.task<any[]>('db:selectRows', { table: 'leads', columns: 'id, phone, channel, source, ai_state', match: { account_id: accountId } })
    cy.seedStaffAccount({ comped: true }).then((account: any) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paula', lastName: 'Prueba', phone: patientPhone.slice(2), phoneCountryCode: 'US' }).then((patient: any) => {
        cy.task('db:setSmsClinic', { accountId: account.accountId, phoneNumber: number, patientId: patient.id, consent: true })
        // Without it, a stranger's text is only kept.
        write(quietPhone, 'Hi')
        leads(account.accountId).should('have.length', 0)

        cy.task('db:setReceptionistEnabled', { accountId: account.accountId, enabled: true })
        write(patientPhone, 'Can I come at 3pm tomorrow?')
        write(strangerPhone, 'How much is a first visit?')
        write(strangerPhone, 'And are you open Friday?')
        write(`+1972555${digits(4)}`, 'STOP')
        leads(account.accountId).then((rows) => {
          expect(rows, 'one lead for the stranger, none for the STOP').to.have.length(1)
          expect(rows[0]).to.include({ phone: strangerPhone.slice(1), channel: 'sms', source: 'SMS', ai_state: 'handling' })
          cy.request({ method: 'POST', url: '/api/automations/receptionist-draft-cron', headers: { 'x-cron-secret': Cypress.env('CRON_SECRET') ?? '' }, body: { typingPauseSeconds: 0 } }).then((res) => {
            expect(res.body.consideredLeadIds).to.include(rows[0].id)
            expect(res.body.consideredPatientIds).to.include(patient.id)
          })
        })
      })
    })
  })

  it('counts the month for the clinic, and tells nobody else', () => {
    seed({}, (clinic) => {
      cy.login(clinic.account.email, clinic.account.password)
      text(clinic, 'Hi')
      reply(clinic, 'Hello').its('status').should('eq', 200)
      const ask = (who: { email: string; password: string }) => cy.task<any>('db:callRpcAs', { email: who.email, password: who.password, fn: 'sms_monthly_usage', args: { p_account_id: clinic.account.accountId } })
      ask(clinic.account).then((res) => expect(res.data).to.deep.eq([{ sent_messages: 1, sent_segments: 1, received_messages: 1, received_segments: 1 }]))
      cy.seedStaffAccount().then((other: any) => ask(other).then((res) => expect(res).to.deep.eq({ data: null, error: 'Not allowed' })))
    })
  })
})
