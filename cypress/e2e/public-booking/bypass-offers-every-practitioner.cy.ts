// A type that skips choosing a practitioner on the booking page
// (appointment_types.online_bypass_practitioner) offers the times of everybody
// who does it, each with their own length for the type, and the time picked
// says whose visit it is.
//
// It used to take the first practitioner and offer only their diary: at one
// clinic the first-visit offer showed one chiropractor's week, full, while the
// other had free times nobody was offered (12 Dec 2026). And "any
// practitioner" built everyone's times with the type's length, so somebody who
// takes 45 minutes where the type says 60 lost the times only 45 fit.
describe('Skipping the practitioner offers every practitioner', () => {
  const mornings = { mon: [['08:00', '13:00']], tue: [['08:00', '13:00']], wed: [['08:00', '13:00']], thu: [['08:00', '13:00']], fri: [['08:00', '13:00']], sat: [], sun: [] }
  const afternoons = { mon: [['13:00', '19:00']], tue: [['13:00', '19:00']], wed: [['13:00', '19:00']], thu: [['13:00', '19:00']], fri: [['13:00', '19:00']], sat: [], sun: [] }

  beforeEach(() => {
    cy.seedStaffAccount().as('acct')
    cy.get('@acct').then((account: any) => {
      // Monday to Friday, 08:00-19:00.
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId })
      cy.setExtraProfessionals(account.accountId, 3)
      // The owner works the mornings; a second practitioner the afternoons,
      // so the morning times can only be the owner's and the afternoon ones
      // only theirs, whichever of the two comes first.
      cy.task('db:updateRows', { table: 'team_members', values: { business_hours: mornings }, match: { id: account.teamMemberId } })
      cy.task<{ teamMemberId: string }>('db:createTeamMemberWithRole', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        roleName: 'Practitioner',
        email: `tarde-${Date.now()}@example.test`,
        password: 'Test1234!',
        fullName: 'Ana Antes',
        isPractitioner: true,
      }).then((m) => {
        cy.task('db:updateRows', { table: 'team_members', values: { business_hours: afternoons, online_booking_enabled: true }, match: { id: m.teamMemberId } })
        cy.wrap(m.teamMemberId).as('ana')
      })
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Oferta primera visita', durationMinutes: 60, onlineBookingEnabled: true }).then((type) => {
        cy.task('db:updateRows', { table: 'appointment_types', values: { online_bypass_practitioner: true }, match: { id: type.id } })
        cy.wrap(type.id).as('typeId')
      })
    })
    // Hers is 45 minutes; the owner's is the type's 60.
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@ana').then((ana) => {
        cy.get<string>('@typeId').then((typeId) => {
          cy.task('db:insertRows', { table: 'appointment_type_overrides', rows: [{ account_id: account.accountId, appointment_type_id: typeId, team_member_id: ana, duration_minutes: 45 }] })
        })
      })
    })
  })

  const daySlots = () => cy.get('[data-cy=booking-slot]').then(($slots) => [...$slots].map((s) => s.textContent?.trim()))

  it('offers both diaries, each with its own length, and books the one the time belongs to', () => {
    cy.get('@acct').then((account: any) => {
      cy.get<string>('@typeId').then((typeId) => {
        cy.visit(`/book/${account.accountSlug}?type=${typeId}`)
        cy.contains('Elija su fecha y hora').should('be.visible')
        cy.get('[data-cy=booking-practitioner]').should('not.exist')
        // The furthest day on show: nothing booked, and not today.
        cy.get('.grid.grid-cols-7 button:not([disabled])').should('have.length.greaterThan', 0).last().click()
        daySlots().should('deep.eq', [
          // The owner's mornings, an hour each.
          '08:00', '09:00', '10:00', '11:00', '12:00',
          // Her afternoons, 45 minutes each: 18:15 ends at 19:00.
          '13:00', '13:45', '14:30', '15:15', '16:00', '16:45', '17:30', '18:15',
        ])

        cy.contains('[data-cy=booking-slot]', '13:45').click()
        cy.contains('Ana Antes').should('be.visible')
        cy.contains('45 min').should('be.visible')
        cy.get('[data-cy=booking-continue]:visible').click()
        cy.contains('Introduzca sus datos').should('be.visible')
        cy.contains('Ana Antes').should('be.visible')
      })
    })
  })
})
