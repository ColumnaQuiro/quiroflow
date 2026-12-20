// A first visit is for somebody who has not been yet.
//
// A returning patient booked the clinic's "Primera visita" from the public
// booking page -- twice -- because that type's "Who can book it" was left at
// "Everyone", and that setting was all create_public_booking looked at. A
// type whose stage is a first visit now refuses anybody whose record has a
// completed visit, whatever the setting says; the receptionist already drew
// the line in the same place (utils/receptionistTypes.ts).
//
// What must still work: a record with no completed visit (a lead, a missed
// first visit), and a parent booking their child's first visit under their
// own email, which finds the parent's record.
describe('Online booking: a first visit is only for patients not seen yet', () => {
  let n = 0
  const slot = () => {
    const d = new Date()
    d.setDate(d.getDate() + 3)
    d.setHours(8 + (n++ % 10), 0, 0, 0)
    return d.toISOString()
  }
  const daysAgo = (days: number) => {
    const d = new Date()
    d.setDate(d.getDate() - days)
    d.setHours(10, 0, 0, 0)
    return d.toISOString()
  }

  function book(account: any, typeId: string, overrides: Record<string, unknown> = {}) {
    return cy.task<{ error: string | null; data: any }>('db:callPublicBookingAsAnon', {
      p_account_slug: account.accountSlug,
      p_clinic_id: account.clinicId,
      p_team_member_id: account.teamMemberId,
      p_appointment_type_id: typeId,
      p_starts_at: slot(),
      p_first_name: 'Lucía',
      p_last_name: 'Habitual',
      p_email: 'lucia.habitual@example.test',
      p_phone: '600111222',
      p_country_code: 'ES',
      p_note: '',
      ...overrides,
    })
  }

  function pastVisit(account: any, patientId: string, status: string) {
    return cy.task('db:createAppointment', {
      accountId: account.accountId,
      clinicId: account.clinicId,
      patientId,
      practitionerId: account.teamMemberId,
      startsAt: daysAgo(14),
      status,
    })
  }

  beforeEach(() => {
    n = 0
    cy.seedStaffAccount().as('acct')
    cy.get('@acct').then((account: any) => {
      cy.task('db:enableOnlineBooking', { clinicId: account.clinicId, everyDay: true })
      // "Everyone" -- the setting that let it through.
      cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Primera visita', durationMinutes: 30, onlineBookingEnabled: true, stage: 'first_visit' }).then((t) => {
        cy.task('db:setAppointmentTypeBookingRules', { id: t.id, bookableBy: 'all' })
        cy.wrap(t).as('firstVisit')
      })
      cy.task('db:createAppointmentType', { accountId: account.accountId, name: 'Ajuste', durationMinutes: 30, onlineBookingEnabled: true, stage: 'adjustment' }).as('adjustment')
      cy.task<{ id: string }>('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Lucía',
        lastName: 'Habitual',
        email: 'lucia.habitual@example.test',
        phone: '600111222',
      }).as('patient')
    })
  })

  it('refuses a first visit to a patient who has been, and still books them anything else', () => {
    cy.get('@acct').then((account: any) => {
      cy.get('@patient').then((patient: any) => {
        pastVisit(account, patient.id, 'completed')
        cy.get('@firstVisit').then((type: any) => {
          book(account, type.id).then((r) => {
            expect(r.error, 'a returning patient booking a first visit').to.contain('only for patients who have not been before')
          })
        })
        cy.get('@adjustment').then((type: any) => {
          book(account, type.id).then((r) => {
            expect(r.error, 'the same patient booking an adjustment').to.eq(null)
          })
        })
      })
    })
  })

  it('still books a first visit for a record with no completed visit', () => {
    cy.get('@acct').then((account: any) => {
      cy.get('@patient').then((patient: any) => {
        // Booked once and never came: they have still not been.
        pastVisit(account, patient.id, 'no_show')
        cy.get('@firstVisit').then((type: any) => {
          book(account, type.id).then((r) => {
            expect(r.error).to.eq(null)
          })
        })
      })
    })
  })

  it('still books a child\'s first visit under a parent\'s email', () => {
    cy.get('@acct').then((account: any) => {
      cy.get('@patient').then((patient: any) => {
        pastVisit(account, patient.id, 'completed')
        cy.get('@firstVisit').then((type: any) => {
          // The lookup finds the mother's record (same email, same number);
          // the name typed is somebody else's, so it is not her first visit
          // being booked twice.
          book(account, type.id, { p_first_name: 'Pablo' }).then((r) => {
            expect(r.error).to.eq(null)
          })
        })
      })
    })
  })
})
