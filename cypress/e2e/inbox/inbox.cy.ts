import { connectWhatsapp } from '../../support/whatsapp'

describe('WhatsApp Inbox', () => {
  it('starts a new conversation with a patient who has no WhatsApp history', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nadia', lastName: 'Novak', phone: '600000006' }).then(() => {
        connectWhatsapp(account.accountId)
        cy.login(account.email, account.password)
        cy.visit('/inbox')

        cy.contains('No conversations yet').should('be.visible')

        cy.clickUntil('[data-cy=inbox-new]', 'input[placeholder="Search patients…"]')
        cy.get('input[placeholder="Search patients…"]').type('Nadia')
        cy.contains('li', 'Nadia Novak').click()

        cy.contains('WhatsApp').should('be.visible')
        cy.contains("Nadia Novak hasn't written to you on WhatsApp yet, so the first message has to be an approved template.").should('be.visible')
        cy.contains('button', 'Send template').should('be.visible')

        // No free-text composer for a conversation with no inbound history yet --
        // WhatsApp only allows template sends until the patient has messaged in.
        cy.get('[data-cy=composer-text]').should('not.exist')
      })
    })
  })

  it('says so when the clinic has neither WhatsApp nor texts', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nadia', lastName: 'Novak', phone: '600000006' }).then(() => {
        cy.login(account.email, account.password)
        cy.visit('/inbox')
        cy.clickUntil('[data-cy=inbox-new]', 'input[placeholder="Search patients…"]')
        cy.get('input[placeholder="Search patients…"]').type('Nadia')
        cy.contains('li', 'Nadia Novak').click()
        cy.get('[data-cy=thread-blocked]').should('contain', 'no WhatsApp or text messages connected')
        cy.contains('button', 'Send template').should('not.exist')
      })
    })
  })

  it('starts by text at a US clinic, and says why somebody cannot be texted', () => {
    cy.seedStaffAccount().then((account) => {
      const us = (firstName: string, phone: string) => cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName: 'Texan', phone, phoneCountryCode: 'US' })
      us('Dana', '8175550142').then((dana) => {
        cy.task('db:setSmsClinic', { accountId: account.accountId, phoneNumber: `+1888555${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`, patientId: dana.id })
        us('Ezra', '8175550143')
        cy.intercept('POST', '/api/sms/send', { ok: true }).as('text')
        cy.login(account.email, account.password)
        cy.visit('/inbox')
        const start = (name: string) => {
          cy.clickUntil('[data-cy=inbox-new]', 'input[placeholder="Search patients…"]')
          cy.get('input[placeholder="Search patients…"]').type(name)
          cy.contains('li', `${name} Texan`).click()
        }
        // Never agreed to texts: said, and no box to type in.
        start('Ezra')
        cy.get('[data-cy=thread-blocked]').should('contain', 'have not agreed to receive texts')
        cy.get('[data-cy=composer-text]').should('not.exist')

        start('Dana')
        cy.get('[data-cy=composer-text]').type('Your visit is ready{enter}')
        cy.wait('@text').its('request.body').should('deep.include', { patientId: dana.id, text: 'Your visit is ready' })
      })
    })
  })

  it('closes the "+ New" compose dropdown when clicking outside it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/inbox')

      cy.clickUntil('[data-cy=inbox-new]', 'input[placeholder="Search patients…"]')

      cy.get('body').click(10, 10)
      cy.get('input[placeholder="Search patients…"]').should('not.exist')
    })
  })

  it('lists an existing conversation with a WhatsApp channel badge and the normal composer', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Oren', lastName: 'Ortiz' }).then((patient: any) => {
        cy.task('db:createWhatsappMessage', {
          accountId: account.accountId,
          patientId: patient.id,
          phoneNumber: '+34600000001',
          direction: 'inbound',
          bodyPreview: 'Hola, quiero confirmar mi cita',
        }).then((message: any) => {
          expect(message.channel).to.eq('whatsapp')

          cy.login(account.email, account.password)
          cy.visit('/inbox')

          cy.contains('Oren Ortiz').should('be.visible')
          cy.contains('Hola, quiero confirmar mi cita').should('be.visible')
          cy.get('[title="WhatsApp"]').should('be.visible')

          cy.contains('Oren Ortiz').click()
          cy.contains('+34600000001').should('be.visible')

          // Recent inbound message keeps the free-text composer open (within
          // WhatsApp's 24h customer-service window), unlike a brand-new conversation.
          cy.get('[data-cy=composer-text]').should('be.visible')
          cy.contains('button', 'Send template').should('not.exist')
        })
      })
    })
  })
})
