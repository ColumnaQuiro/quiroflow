// What fills each {{n}} of an appointment confirmation, and which template is
// the same message in another language.
//
// A clinic wrote its confirmation as "your appointment with {{2}} is
// reserved for {{3}} at {{4}}h" -- practitioner, date, time -- while QuiroFlow
// filled every template name, date, time, type, so its patients read "your
// appointment with 10 March 2026 is reserved for 10:30 at Adjustment h". And
// it made its English and Spanish versions as two templates of two names, so
// QuiroFlow could not tell they were one message and every patient got the
// English one. Both are now said in the confirmation's panel in Settings >
// Messages, and the send obeys.
//
// Meta is the local Graph stub (db:startMetaGraphStub). The staff UI runs in
// English here. Names are invented.

interface Account {
  email: string
  password: string
  accountId: string
  clinicId: string
}

const EN_BODY = 'Hello {{1}}, your appointment with {{2}} is reserved for {{3}} at {{4}}h. See you soon!'
const ES_BODY = 'Hola {{1}}, tu cita con {{2}} ha quedado reservada para el {{3}} a las {{4}}h. ¡Te esperamos!'
const randomPhone = () => `+346${Math.floor(10000000 + Math.random() * 89999999)}`
const inTwoDays = () => new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()

const sendsTo = (phone: string) => cy.task<any[]>('db:metaGraphStubSends').then((all) => all.filter((m) => m?.to === phone.replace(/\D/g, '')))
const bodyParams = (send: any): string[] => send.template.components.find((c: any) => c.type === 'body').parameters.map((p: any) => p.text)

describe('What fills an appointment template, and its other languages', () => {
  afterEach(() => cy.task('db:stopMetaGraphStub'))

  it('fills each blank with what the clinic chose, and sends a Spanish patient the Spanish template', () => {
    cy.seedStaffAccount().then((seeded) => {
      const account = seeded as unknown as Account
      cy.task('db:startMetaGraphStub', {
        templates: [
          { name: 'appointment_confirm_en', language: 'en', status: 'APPROVED', body: EN_BODY, examples: ['Ana', 'Dr. Martín', '10 March', '10:30'] },
          { name: 'appointment_confirm_es', language: 'es', status: 'APPROVED', body: ES_BODY, examples: ['Ana', 'Dr. Martín', '10 de marzo', '10:30'] },
        ],
      })
      cy.task('db:setAutomaticMessages', { accountId: account.accountId, confirmation: true, reminder: false, templateName: 'appointment_confirm_en', templateLanguage: 'en' })
      cy.task('db:setWhatsappBusinessAccount', { accountId: account.accountId, businessAccountId: '232335383285622' })
      cy.task('db:setAccountWhatsappToken', { accountId: account.accountId, token: 'EAAT-stub-token' })

      cy.intercept('PUT', '**/api/whatsapp/template-fields').as('saveFields')
      cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
      cy.login(account.email, account.password)
      cy.visit('/settings/messages?open=confirmation')
      cy.get('[data-cy="messages-settings"][data-ready="true"]')

      const fill = () => {
        // Each choice is saved as it is made.
        cy.get('[data-slot="2"]').select('practitioner')
        cy.wait('@saveFields')
        cy.get('[data-slot="3"]').select('date')
        cy.wait('@saveFields')
        cy.get('[data-slot="4"]').select('time')
        cy.wait('@saveFields')
      }
      const chooseTemplate = (value: string) => {
        cy.get('[data-cy="message-panel"] [data-cy="whatsapp-use-other"]').then(($b) => {
          if ($b.attr('aria-expanded') !== 'true') cy.wrap($b).click()
        })
        cy.get('[data-template-use="confirmation"] [data-cy="whatsapp-template-select"]').select(value)
        cy.wait('@saveAccount')
      }

      cy.get('[data-cy="message-panel"]').within(() => {
        // Nothing chosen yet: the old order, and the preview shows what is wrong with it.
        cy.get('[data-template-fields="appointment_confirm_en.en"] [data-cy="whatsapp-template-fields-preview"]').should('contain', 'your appointment with 10 March 2026')
        cy.get('[data-template-fields="appointment_confirm_en.en"]').within(() => {
          fill()
          cy.get('[data-cy="whatsapp-template-fields-preview"]').should('contain', 'your appointment with Dr. Martín is reserved for 10 March 2026 at 10:30h')
        })
      })

      // Its Spanish version is a template of another name: what fills it is
      // said with it chosen, and then it is linked to the English one.
      chooseTemplate('appointment_confirm_es|es')
      cy.get('[data-cy="message-panel"] [data-template-fields="appointment_confirm_es.es"]').within(() => {
        fill()
        cy.get('[data-cy="whatsapp-template-fields-preview"]').should('contain', 'tu cita con Dr. Martín ha quedado reservada para el 10 de marzo de 2026')
      })
      chooseTemplate('appointment_confirm_en|en')
      cy.get('[data-cy="message-panel"] [data-template-fields="appointment_confirm_en.en"] [data-slot="2"]').should('have.value', 'practitioner')
      cy.contains('[data-cy="message-panel"] [data-cy="whatsapp-template-languages"] label', 'Appointment confirm es').find('input[type="checkbox"]').check()
      cy.wait('@saveFields')
      cy.get('[data-cy="settings-saved"]').should('have.attr', 'data-state', 'saved')

      cy.task<{ send_values: any }[]>('db:selectRows', {
        table: 'whatsapp_template_send_values',
        columns: 'send_values',
        match: { account_id: account.accountId, template_name: 'appointment_confirm_en', template_language: 'en' },
      }).then((rows) => {
        expect(rows[0]!.send_values.body).to.deep.equal(['first_name', 'practitioner', 'date', 'time'])
        expect(rows[0]!.send_values.translations).to.deep.equal([{ name: 'appointment_confirm_es', language: 'es' }])
      })

      // The choices survive a reload.
      cy.reload()
      cy.get('[data-cy="messages-settings"][data-ready="true"]')
      cy.get('[data-cy="message-panel"] [data-template-fields="appointment_confirm_en.en"] [data-slot="2"]').should('have.value', 'practitioner')
      cy.contains('[data-cy="message-panel"] [data-cy="whatsapp-template-languages"] label', 'Appointment confirm es').find('input[type="checkbox"]').should('be.checked')

      // Now a booking each, one English-speaking patient and one Spanish.
      cy.task<{ id: string; full_name: string }[]>('db:selectRows', { table: 'team_members', columns: 'id, full_name', match: { account_id: account.accountId } }).then((members) => {
        const practitioner = members[0]!
        cy.task<{ slug: string }[]>('db:selectRows', { table: 'accounts', columns: 'slug', match: { id: account.accountId } }).then((accounts) => {
          const confirm = (firstName: string, preferredLanguage: string) => {
            const phone = randomPhone()
            return cy
              .task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, phone, preferredLanguage })
              .then((patient) =>
                cy.task<{ id: string }>('db:createAppointment', {
                  accountId: account.accountId,
                  clinicId: account.clinicId,
                  patientId: patient.id,
                  practitionerId: practitioner.id,
                  startsAt: inTwoDays(),
                  source: 'online',
                }),
              )
              .then((appt) => cy.request({ method: 'POST', url: '/api/public-booking/send-confirmation', body: { accountSlug: accounts[0]!.slug, appointmentId: appt.id } }))
              .then(() => phone)
          }

          confirm('Grace', 'en').then((phone) => {
            sendsTo(phone).should('have.length', 1).then((sends) => {
              expect(sends[0].template.name).to.eq('appointment_confirm_en')
              const [name, who, date, time] = bodyParams(sends[0])
              expect(name).to.eq('Grace')
              expect(who).to.eq(practitioner.full_name)
              expect(date).to.match(/\d{4}$/)
              expect(time).to.match(/^\d{2}:\d{2}$/)
            })
          })

          confirm('Lucía', 'es').then((phone) => {
            sendsTo(phone).should('have.length', 1).then((sends) => {
              expect(sends[0].template.name).to.eq('appointment_confirm_es')
              expect(sends[0].template.language.code).to.eq('es')
              const [name, who, date] = bodyParams(sends[0])
              expect(name).to.eq('Lucía')
              expect(who).to.eq(practitioner.full_name)
              expect(date).to.contain(' de ')
            })
          })
        })
      })
    })
  })
})
