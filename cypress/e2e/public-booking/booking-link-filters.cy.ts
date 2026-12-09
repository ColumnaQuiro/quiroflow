// A booking link (or website widget) that offers part of the page:
// ?practitioner=, ?type= and ?clinic=, one id or several (utils/bookingLink.ts).
//
// Clinics moving from PracticeHub have a widget per practitioner on their
// sites and a "book a first visit" button that goes straight to that service.
// What is pinned here is that the page offers exactly what the link names,
// skips a step the link has already answered, and treats a link it cannot
// read as no link at all -- a stale widget on a site nobody edits must still
// book, not break.

describe('Booking links that offer part of the page', () => {
  beforeEach(() => {
    cy.seedStaffAccount().as('acct')
    cy.get('@acct').then((account: any) => {
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId })
      cy.setExtraProfessionals(account.accountId, 3)
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email: `segunda-${Date.now()}@example.test`,
        password: 'Test1234!',
        fullName: 'Sara Segunda',
        isPractitioner: true,
      }).then((m) => cy.wrap(m.teamMemberId).as('sara'))
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', onlineBookingEnabled: true, sortOrder: 1 }).as('first')
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', onlineBookingEnabled: true, sortOrder: 2 }).as('adjust')
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Masaje', onlineBookingEnabled: true, sortOrder: 3 }).as('massage')
    })
  })

  const services = () => cy.get('[data-cy=booking-service-option]')

  it('offers everything without parameters', () => {
    cy.get('@acct').then((account: any) => {
      cy.visit(`/book/${account.accountSlug}`)
      services().should('have.length', 3)
      cy.clickUntil('[data-cy=booking-service-option]:contains("Ajuste")', '[data-cy=booking-practitioner]')
      cy.get('[data-cy=booking-practitioner]').should('have.length', 2)
      cy.get('[data-cy=booking-any-practitioner]').should('be.visible')
    })
  })

  it('a practitioner’s link books only with them, and skips choosing one', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@sara').then((sara) => {
        cy.visit(`/book/${account.accountSlug}?practitioner=${sara}`)
        services().should('have.length', 3)
        cy.get('[data-cy=booking-practitioner]').should('not.exist')
        cy.clickUntil('[data-cy=booking-service-option]:contains("Ajuste")', '[data-cy=booking-calendar]')
        // Nobody left to choose between: straight to the calendar, with her.
        cy.contains('Elija su fecha y hora').should('be.visible')
        cy.contains('Sara Segunda').should('be.visible')
      })
    })
  })

  it('a practitioner and a service together open on the calendar', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@sara').then((sara) => {
        cy.get<{ id: string }>('@first').then((first) => {
          cy.visit(`/book/${account.accountSlug}?practitioner=${sara}&type=${first.id}`)
          cy.contains('Elija su fecha y hora').should('be.visible')
          cy.contains('Primera visita').should('be.visible')
          cy.contains('Sara Segunda').should('be.visible')
        })
      })
    })
  })

  it('several of each offers just those, and still lets the patient choose among them', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@sara').then((sara) => {
        cy.get<{ id: string }>('@first').then((first) => {
          cy.get<{ id: string }>('@massage').then((massage) => {
            cy.visit(`/book/${account.accountSlug}?practitioner=${account.teamMemberId},${sara}&type=${first.id},${massage.id}`)
            services().should('have.length', 2)
            services().should('contain', 'Primera visita').and('contain', 'Masaje').and('not.contain', 'Ajuste')
            cy.clickUntil('[data-cy=booking-service-option]:contains("Masaje")', '[data-cy=booking-practitioner]')
            cy.get('[data-cy=booking-practitioner]').should('have.length', 2)
          })
        })
      })
    })
  })

  it('a practitioner’s link leaves out the services only somebody else does', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@sara').then((sara) => {
        cy.get<{ id: string }>('@massage').then((massage) => {
          cy.task('db:setAppointmentTypePractitioners', { id: massage.id, practitionerIds: [account.teamMemberId] })
          cy.visit(`/book/${account.accountSlug}?practitioner=${sara}`)
          services().should('have.length', 2).and('not.contain', 'Masaje')
        })
      })
    })
  })

  it('ignores ids it does not know, and offers the whole page', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<{ id: string }>('@adjust').then((adjust) => {
        // A practitioner who left, a typo, and a name instead of an id.
        cy.visit(`/book/${account.accountSlug}?practitioner=00000000-0000-4000-8000-000000000000&type=primera-visita&clinic=nope`)
        services().should('have.length', 3)
        cy.clickUntil('[data-cy=booking-service-option]:contains("Ajuste")', '[data-cy=booking-practitioner]')
        cy.get('[data-cy=booking-practitioner]').should('have.length', 2)

        // One good id among bad ones is still that one.
        cy.visit(`/book/${account.accountSlug}?type=nope,${adjust.id}`)
        services().should('not.exist')
        cy.contains('Ajuste').should('be.visible')
      })
    })
  })

  it('Settings makes the link and the embed for a practitioner and a service', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@sara').then((sara) => {
        cy.get<{ id: string }>('@first').then((first) => {
          cy.login(account.email, account.password)
          cy.visit('/settings/online-booking#avanzado')
          cy.get('[data-cy=booking-link-builder]').should('be.visible')
          // The whole page until something is ticked.
          cy.get('[data-cy=booking-link-url]').invoke('text').should('not.contain', '?')
          cy.get(`[data-cy=booking-link-practitioners-option][data-id="${sara}"]`).click().should('have.attr', 'aria-checked', 'true')
          cy.get(`[data-cy=booking-link-types-option][data-id="${first.id}"]`).click()
          cy.get('[data-cy=booking-link-url]').invoke('text').should('contain', `?practitioner=${sara}&type=${first.id}`)
          cy.get('[data-cy=booking-link-snippet]')
            .invoke('val')
            .should('contain', `data-practitioner="${sara}"`)
            .and('contain', `data-type="${first.id}"`)
            .and('contain', '/embed.js')

          // Where it goes and the language are the link's alone: the embed
          // takes the host page's own utm_* and language (public/embed.js).
          cy.get('[data-cy=booking-link-channel-option][data-channel=google_maps]').click().should('have.attr', 'aria-checked', 'true')
          cy.get('[data-cy=booking-link-campaign]').type('ficha')
          cy.get('[data-cy=booking-link-lang]').select('en')
          cy.get('[data-cy=booking-link-url]')
            .invoke('text')
            .should('contain', `?practitioner=${sara}&type=${first.id}&lang=en&utm_source=Google%20Maps&utm_medium=organic&utm_campaign=ficha`)
          cy.get('[data-cy=booking-link-reported-as]').should('contain', 'Google Maps')
          cy.get('[data-cy=booking-link-snippet]').invoke('val').should('not.contain', 'utm_').and('not.contain', 'lang')

          // "Other" takes what the clinic types; empty, it adds nothing.
          cy.get('[data-cy=booking-link-channel-option][data-channel=other]').click()
          cy.get('[data-cy=booking-link-url]').invoke('text').should('not.contain', 'utm_source')
          cy.get('[data-cy=booking-link-other-source]').type('Flyer gimnasio')
          cy.get('[data-cy=booking-link-url]').invoke('text').should('contain', 'utm_source=Flyer%20gimnasio&utm_medium=referral')

          // And the link it made opens where it says.
          cy.visit(`/book/${account.accountSlug}?practitioner=${sara}&type=${first.id}`)
          cy.contains('Elija su fecha y hora').should('be.visible')
        })
      })
    })
  })

  // A clinic pasted the appointment type's settings address into Google Maps,
  // because the service's own booking link was shown nowhere.
  it('an appointment type shows its own link, and opens the builder with it ticked', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<{ id: string }>('@first').then((first) => {
        cy.login(account.email, account.password)
        cy.visit(`/settings/appointment-types/${first.id}#online`)
        cy.get('[data-cy=type-booking-link-url]').invoke('text').should('contain', `?type=${first.id}`).and('not.contain', '/settings/')
        cy.get('[data-cy=type-booking-link-unsaved]').should('not.exist')
        cy.get('[data-cy=type-booking-link-builder]').click()
        cy.location('pathname').should('eq', '/settings/online-booking')
        cy.get(`[data-cy=booking-link-types-option][data-id="${first.id}"]`).should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=booking-link-url]').invoke('text').should('contain', `?type=${first.id}`)
      })
    })
  })
})
