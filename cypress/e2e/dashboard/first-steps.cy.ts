// «Para empezar» on the Dashboard (DashboardFirstSteps): what a clinic that
// has just signed up sees above its figures -- its clinic, hours and team,
// what it offers, WhatsApp, and its first visit -- with one line under it
// pointing at Puesta en marcha. Each row is read from the clinic's own data,
// so it ticks however the thing got done; these specs do the work through db
// tasks and only check what the card makes of it.

const WEEKDAYS = { mon: [['09:00', '14:00']], tue: [['09:00', '14:00']], wed: [['09:00', '14:00']], thu: [['09:00', '14:00']], fri: [['09:00', '14:00']], sat: [], sun: [] }

describe('Dashboard first steps', () => {
  it('walks a new owner to the first booked visit, then leaves only the setup line', () => {
    cy.seedStaffAccount().then((account) => {
      // What onboarding leaves behind: the clinic's hours, and an owner who
      // works alone.
      cy.task('db:updateRows', { table: 'clinics', values: { business_hours: WEEKDAYS }, match: { id: account.clinicId } })
      cy.login(account.email, account.password)
      cy.window().then((win) => win.localStorage.setItem(`setup-skipped:${account.accountId}`, JSON.stringify(['team'])))
      cy.visit('/dashboard')
      cy.get('[data-cy=first-steps]', { timeout: 20000 }).should('contain', 'Getting started').and('contain', '1 of 4')
      cy.get('[data-cy=first-steps-clinic]').should('have.attr', 'data-done', 'true')
      cy.get('[data-cy=first-steps-type]').should('have.attr', 'aria-current', 'step').and('have.attr', 'data-done', 'false')
      cy.get('[data-cy=first-steps-type-import]').should('have.attr', 'href', '/settings/import')
      cy.get('[data-cy=first-steps-whatsapp]').should('have.attr', 'data-done', 'false')
      cy.get('[data-cy=first-steps-visit]').should('have.attr', 'data-done', 'false')
      cy.get('[data-cy=first-steps] [data-cy=setup-progress-open]').should('have.attr', 'href', '/setup')

      // The step's button opens the form itself, not an empty list.
      cy.get('[data-cy=first-steps-type]').contains('a', 'Add a type').click()
      cy.contains('New appointment type', { timeout: 20000 }).should('be.visible')
      cy.location('search').should('eq', '')

      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', durationMinutes: 45, defaultPriceCents: 4000 })
      cy.task('db:setWhatsappPhoneNumberId', { accountId: account.accountId, phoneNumberId: `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}` })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: 'Prueba' }).then((patient) => {
        cy.visit('/dashboard')
        cy.get('[data-cy=first-steps-type]', { timeout: 20000 }).should('have.attr', 'data-done', 'true')
        cy.get('[data-cy=first-steps-whatsapp]').should('have.attr', 'data-done', 'true')
        // Booking starts with the patient just added already chosen.
        cy.get('[data-cy=first-steps-visit]')
          .should('have.attr', 'aria-current', 'step')
          .contains('a', 'Open the calendar')
          .should('have.attr', 'href', `/calendar?patient=${patient.id}`)

        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString() })
      })

      // All four done: the card goes; what is left of Puesta en marcha stays
      // as one line.
      cy.visit('/dashboard')
      cy.get('[data-cy=first-steps-root][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=first-steps]').should('not.exist')
      cy.get('[data-cy=setup-progress]').should('contain', 'Getting set up')
      cy.get('[data-cy=setup-progress-hide]').click()
      cy.get('[data-cy=setup-progress]').should('not.exist')
      cy.reload()
      cy.get('[data-cy=first-steps-root][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=setup-progress]').should('not.exist')
    })
  })

  // Onboarding's "Configure later" on its hours step leaves the default week
  // in place and asks the owner to look at it.
  it('asks to review the hours onboarding filled in, until the owner says they are fine', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'clinics', values: { business_hours: WEEKDAYS }, match: { id: account.clinicId } })
      cy.login(account.email, account.password)
      cy.window().then((win) => {
        win.localStorage.setItem(`setup-skipped:${account.accountId}`, JSON.stringify(['team']))
        win.localStorage.setItem(`setup-hours-review:${account.accountId}`, '1')
      })
      cy.visit('/dashboard')
      cy.get('[data-cy=first-steps-clinic]', { timeout: 20000 })
        .should('have.attr', 'data-done', 'false')
        .and('have.attr', 'aria-current', 'step')
        .contains('a', 'Review')
        .should('have.attr', 'href', '/settings/clinics')
      cy.get('[data-cy=first-steps-clinic-confirm]').click()
      cy.get('[data-cy=first-steps-clinic]').should('have.attr', 'data-done', 'true')
      cy.get('[data-cy=first-steps-type]').should('have.attr', 'aria-current', 'step')
    })
  })

  // The source onboarding's Import step named goes with the import link.
  it('points the import at the source the new clinic named', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.window().then((win) => win.localStorage.setItem(`first-steps-import:${account.accountId}`, 'practicehub'))
      cy.visit('/dashboard')
      cy.get('[data-cy=first-steps-type-import]', { timeout: 20000 }).should('have.attr', 'href', '/settings/import?source=practicehub')
    })
  })

  it('hides itself, and the setup line with it, when the owner says so', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.get('[data-cy=first-steps-dismiss]', { timeout: 20000 }).click()
      cy.get('[data-cy=first-steps]').should('not.exist')
      cy.get('[data-cy=setup-progress]').should('not.exist')

      // Dismissed stays dismissed.
      cy.reload()
      cy.get('[data-cy=first-steps-root][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=first-steps]').should('not.exist')
      cy.get('[data-cy=setup-progress]').should('not.exist')
    })
  })

  it('is never shown to a clinic that has already booked visits', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ya', lastName: 'Establecida' }).then((patient) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() })
      })
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.get('[data-cy=first-steps-root][data-ready=true]', { timeout: 20000 })
      // Not even with WhatsApp still to connect: this browser never saw a step open.
      cy.get('[data-cy=first-steps]').should('not.exist')
    })
  })

  it('is shown to the owner only', () => {
    cy.seedStaffAccount().then((account) => {
      const email = `front-desk-${Date.now()}@example.test`
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: account.password, fullName: 'Recepción' })
      cy.login(email, account.password)
      cy.visit('/dashboard')
      cy.get('h1', { timeout: 20000 }).should('contain', 'Recepción')
      cy.get('[data-cy=first-steps-root]').should('not.exist')
    })
  })
})
