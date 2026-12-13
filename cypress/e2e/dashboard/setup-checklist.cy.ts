// Puesta en marcha (/setup, useSetupChecklist): everything a new clinic sets
// up, each step read from the clinic's own data. These specs do the work
// through db tasks and check only what the list makes of it.
describe('Setup checklist', () => {
  it('ticks steps from the clinic data, and lets the optional ones be skipped', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/setup')
      cy.get('[data-cy=setup][data-ready=true]', { timeout: 20000 })

      // A fresh account: WhatsApp is not connected, so no reminder would go out.
      cy.get('[data-cy=setup-whatsapp]').should('have.attr', 'data-state', 'open').and('contain', 'no confirmation or reminder goes out')
      cy.get('[data-cy=setup-services]').should('have.attr', 'data-state', 'open')
      cy.get('[data-cy=setup-import]').should('have.attr', 'data-state', 'open')
      // The step to do now carries the primary button.
      cy.get('[aria-current=step]').should('have.length', 1)

      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita' })
      cy.task('db:setWhatsappPhoneNumberId', { accountId: account.accountId, phoneNumberId: `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}` })
      cy.task('db:updateRows', { table: 'accounts', values: { whatsapp_reminder_template_name: 'recordatorio_cita' }, match: { id: account.accountId } })
      // A patient typed in by hand is not a migration; an imported one is.
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'A', lastName: 'Mano' })

      cy.reload()
      cy.get('[data-cy=setup][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=setup-services]').should('have.attr', 'data-state', 'done')
      cy.get('[data-cy=setup-whatsapp]').should('have.attr', 'data-state', 'done')
      cy.get('[data-cy=setup-reminders]').should('have.attr', 'data-state', 'done')
      cy.get('[data-cy=setup-import]').should('have.attr', 'data-state', 'open')

      // Working alone: the team step is skipped, stays skipped, and can be undone.
      cy.get('[data-cy=setup-team-skip]').click()
      cy.get('[data-cy=setup-team]').should('have.attr', 'data-state', 'skipped')
      cy.reload()
      cy.get('[data-cy=setup-team]', { timeout: 20000 }).should('have.attr', 'data-state', 'skipped')
      cy.get('[data-cy=setup-team-unskip]').click()
      cy.get('[data-cy=setup-team]').should('have.attr', 'data-state', 'open')

      // A step that has to be done cannot be skipped.
      cy.get('[data-cy=setup-fiscal-skip]').should('not.exist')
    })
  })

  // Reminding through an automation is as good as the built-in reminder,
  // which such a clinic has rightly switched off.
  it('counts a reminder automation as the reminder being set up', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'accounts', values: { appointment_reminder_enabled: false }, match: { id: account.accountId } })
      cy.task('db:createAutomationRule', {
        accountId: account.accountId,
        triggerEvent: 'appointment.hours_before',
        name: 'Recordatorio 24h antes',
        filters: { hours_before: 24 },
        actions: [{ type: 'whatsapp_template', config: { template_name: 'recordatorio_cita', template_language: 'es' } }],
      })
      cy.login(account.email, account.password)
      cy.visit('/setup')
      cy.get('[data-cy=setup-reminders]', { timeout: 20000 }).should('have.attr', 'data-state', 'done')
    })
  })

  // Booking switched on is not yet a booking page: with no hours anywhere it
  // offers nobody, and the list used to tick it all the same.
  it('ticks online booking only once a patient could book', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', onlineBookingEnabled: true })
      cy.task('db:updateRows', { table: 'clinics', values: { online_booking_enabled: true }, match: { id: account.clinicId } })
      cy.login(account.email, account.password)
      cy.visit('/setup')
      cy.get('[data-cy=setup][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=setup-online_booking]').should('have.attr', 'data-state', 'open')

      // The owner has no hours of their own; the clinic's are enough.
      cy.task('db:updateRows', {
        table: 'clinics',
        values: { business_hours: { mon: [['09:00', '14:00']], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } },
        match: { id: account.clinicId },
      })
      cy.reload()
      cy.get('[data-cy=setup][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=setup-online_booking]').should('have.attr', 'data-state', 'done')
    })
  })

  // Bonos and automatic charges are optional; the hours onboarding filled in
  // ask to be looked at once; VeriFactu is not on the list before it applies.
  it('ticks bonos, asks to review the default hours, and leaves VeriFactu out', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', {
        table: 'clinics',
        values: { business_hours: { mon: [['09:00', '14:00'], ['16:00', '20:00']], tue: [['09:00', '14:00'], ['16:00', '20:00']], wed: [['09:00', '14:00'], ['16:00', '20:00']], thu: [['09:00', '14:00'], ['16:00', '20:00']], fri: [['09:00', '14:00'], ['16:00', '20:00']], sat: [], sun: [] } },
        match: { id: account.clinicId },
      })
      cy.login(account.email, account.password)
      cy.window().then((win) => win.localStorage.setItem(`setup-hours-review:${account.accountId}`, '1'))
      cy.visit('/setup')
      cy.get('[data-cy=setup][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=setup-verifactu]').should('not.exist')
      cy.get('[data-cy=setup-account]').should('have.attr', 'data-state', 'done')

      cy.get('[data-cy=setup-hours]').should('have.attr', 'data-state', 'open').and('contain', 'Review your hours')
      cy.get('[data-cy=setup-hours-confirm]').click()
      cy.get('[data-cy=setup-hours]').should('have.attr', 'data-state', 'done').and('contain', 'Monday to Friday, 9:00–14:00 and 16:00–20:00')

      cy.get('[data-cy=setup-bonos]').should('have.attr', 'data-state', 'open').and('contain', 'Optional')
      cy.get('[data-cy=setup-automatic_charges]').should('have.attr', 'data-state', 'open').and('contain', 'Optional')
      cy.get('[data-cy=setup-automatic_charges-skip]').should('contain', 'Not now').click()
      cy.get('[data-cy=setup-automatic_charges]').should('have.attr', 'data-state', 'skipped')

      cy.task('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 5', sessionCount: 5, priceCents: 20000 })
      cy.reload()
      cy.get('[data-cy=setup][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=setup-bonos]').should('have.attr', 'data-state', 'done')
      cy.get('[data-cy=setup-hours]').should('have.attr', 'data-state', 'done')
    })
  })

  it('shows the owner where it stands from the dashboard', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.get('[data-cy=setup-progress]', { timeout: 20000 }).should('contain', 'Getting set up')
      cy.get('[data-cy=setup-progress-open]').click()
      cy.location('pathname').should('eq', '/setup')
    })
  })

  it('is the owner’s alone', () => {
    cy.seedStaffAccount().then((account) => {
      const email = `front-desk-${Date.now()}@example.test`
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: account.password, fullName: 'Recepción' })
      cy.login(email, account.password)
      cy.visit('/dashboard')
      cy.get('h1', { timeout: 20000 }).should('contain', 'Recepción')
      cy.get('[data-cy=setup-progress]').should('not.exist')
      cy.visit('/setup')
      cy.location('pathname', { timeout: 20000 }).should('not.eq', '/setup')
    })
  })
})
