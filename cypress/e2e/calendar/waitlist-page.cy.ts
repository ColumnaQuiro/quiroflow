// The Waitlist page lists who is on it. Its read embeds appointment_types,
// which waitlist_entries references twice (appointment_type_id and
// offered_appointment_type_id): a bare embed is refused as ambiguous, the
// whole select fails, and the page used to say "No one on the waitlist"
// with people waiting.
describe('Waitlist page', () => {
  it('shows the people waiting', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Montse', lastName: 'Aguilar' }).then((montse) => {
        cy.task('db:createWaitlistEntry', { accountId: account.accountId, clinicId: account.clinicId, patientId: montse.id, createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() })
      })
      cy.login(account.email, account.password)
      cy.visit('/waitlist')
      cy.contains('tr', 'Montse Aguilar').should('be.visible').and('contain.text', 'Waiting')
      cy.contains('No one on the waitlist').should('not.exist')
    })
  })

  // A patient can now join from the app or the portal (join_my_waitlist). The
  // front desk sees those beside its own and has to be able to tell them
  // apart: it did not add that person, and may want to call them.
  it("marks the people who joined it themselves", () => {
    const email = `waitlist-self-${Date.now()}@example.test`
    const password = 'valencia2026'
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rocío', lastName: 'Gil' }).then((self) => {
        cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: self.id, email, password })
        cy.task<{ error: string | null }>('db:callRpcAsPatient', { email, password, fn: 'join_my_waitlist', args: { p_clinic_id: account.clinicId } }).its('error').should('be.null')
      })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nuria', lastName: 'Sanz' }).then((byDesk) => {
        cy.task('db:createWaitlistEntry', { accountId: account.accountId, clinicId: account.clinicId, patientId: byDesk.id })
      })
      cy.login(account.email, account.password)
      cy.visit('/waitlist')
      cy.contains('tr', 'Rocío Gil').find('[data-cy="waitlist-self-added"]').should('contain.text', 'Joined themselves')
      cy.contains('tr', 'Nuria Sanz').find('[data-cy="waitlist-self-added"]').should('not.exist')
    })
  })

  // When they can come: any time, at one time, or between two
  // (preferred_time_from/to). Shown on the list, set when adding someone, and
  // changed afterwards from the row's pencil.
  it('shows, sets and changes the hours someone can come', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lidia', lastName: 'Ferrer' }).then((p) => {
        cy.task('db:createWaitlistEntry', { accountId: account.accountId, clinicId: account.clinicId, patientId: p.id, preferredTimeFrom: '11:00', preferredTimeTo: '13:00' })
      })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Inés', lastName: 'Vidal' })
      cy.login(account.email, account.password)
      cy.visit('/waitlist')
      cy.contains('tr', 'Lidia Ferrer').find('[data-cy="waitlist-row-time"]').should('have.text', '11:00–13:00')

      // Adding someone who can only come at one time.
      cy.contains('button', '+ Add to waitlist').click()
      cy.get('[role="dialog"] input[type="search"]').type('Vidal')
      cy.contains('button', 'Inés Vidal').click()
      cy.get('[data-cy="waitlist-time-at"]').click()
      cy.get('[data-cy="waitlist-save"]').click()
      cy.contains('Choose the time.').should('be.visible')
      cy.get('[data-cy="waitlist-time-at-input"]').type('09:30')
      cy.get('[data-cy="waitlist-save"]').click()
      cy.contains('tr', 'Inés Vidal').find('[data-cy="waitlist-row-time"]').should('have.text', 'at 09:30')

      // A backwards range is refused; changing it to any time clears it.
      cy.contains('tr', 'Lidia Ferrer').find('[data-cy="waitlist-edit"]').click()
      cy.get('[data-cy="waitlist-time-from"]').should('have.value', '11:00')
      cy.get('[data-cy="waitlist-time-from"]').clear().type('14:00')
      cy.get('[data-cy="waitlist-save"]').click()
      cy.contains('The first time has to be before the second.').should('be.visible')
      cy.get('[data-cy="waitlist-time-any"]').click()
      cy.get('[data-cy="waitlist-save"]').click()
      cy.contains('tr', 'Lidia Ferrer').find('[data-cy="waitlist-row-time"]').should('have.text', 'Any time')
      cy.task<{ preferred_time_from: string | null; preferred_time_to: string | null }[]>('db:selectRows', { table: 'waitlist_entries', columns: 'preferred_time_from, preferred_time_to', match: { account_id: account.accountId } }).then((rows) => {
        expect(rows).to.deep.include({ preferred_time_from: null, preferred_time_to: null })
        expect(rows).to.deep.include({ preferred_time_from: '09:30:00', preferred_time_to: '09:30:00' })
      })
    })
  })
})
