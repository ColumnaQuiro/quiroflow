// Reports > Patient Flow: time in the clinic (arrival -> processed) and
// punctuality, from the arrival the desk marks and the time the visit was
// processed. Two visits marked with the steps retired on 6 Dec 2026 (Into
// session, Checkout), which still show their wait, delay and session; one
// marked the new way, arrival then processed; and one completed visit nobody
// checked in. Every figure below follows from those. The arithmetic itself is
// unit-tested (tests/unit/patient-flow-stats.test.ts); this pins the page
// reading it.

describe('Patient Flow report', () => {
  it('shows time in the clinic, punctuality and coverage, and the former steps while there are any', () => {
    // Today, so the default "this month" range always holds them.
    const base = new Date()
    base.setHours(1, 0, 0, 0)
    const m = (min: number) => new Date(base.getTime() + min * 60_000).toISOString()

    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Rosa', lastName: 'Gil' }).then((patient) => {
        const visit = (o: Record<string, unknown>) =>
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, status: 'completed', ...o })
        // Former steps. Arrived 5 early, in 12 late, out at 40: stay 45, wait 17, delay 12, session 28.
        visit({ startsAt: m(0), checkedInAt: m(-5), flowWithPractitionerAt: m(12), flowCheckoutAt: m(40) })
        // Former steps. Arrived 2 early, in 1 late, out at 81: stay 23, wait 3, delay 1, session 20.
        visit({ startsAt: m(60), checkedInAt: m(58), flowWithPractitionerAt: m(61), flowCheckoutAt: m(81) })
        // Arrival only. Arrived 2 early, processed at 150: stay 32.
        visit({ startsAt: m(120), checkedInAt: m(118), completedAt: m(150) })
        // Completed, never checked in: in the coverage denominator only.
        visit({ startsAt: m(180) })
      })

      cy.login(account.email, account.password)
      cy.visit('/reports/patient-flow')
      cy.get('[data-cy="patient-flow"][data-ready="true"]')
      cy.get('[data-cy="flow-tracked"]').should('have.text', '3')
      cy.get('[data-cy="patient-flow"]').should('contain', '75% of completed visits')
      cy.get('[data-cy="flow-stay"]').should('have.text', '33 min')
      cy.get('[data-cy="flow-on-time"]').should('have.text', '100%')
      cy.get('[data-cy="flow-arrival"]').should('have.text', '2 min early')

      // The former steps' cards are there because some visits have them.
      cy.get('[data-cy="flow-former-steps"]').should('be.visible')
      cy.get('[data-cy="flow-stage-wait"]').should('contain', '10 min')
      cy.get('[data-cy="flow-stage-session"]').should('contain', '24 min')

      // The distribution follows the stage picked: the stay in quarter hours first.
      cy.get('[data-cy="flow-distribution"]').should('contain', '33%').and('contain', '45-60 min')
      cy.get('[data-cy="flow-stage-session"]').click()
      cy.get('[data-cy="flow-distribution"] div.flex').eq(4).should('contain', '100%') // 20+ min: both sessions

      cy.get('[data-cy="flow-by-practitioner"] tbody tr').should('have.length', 1).and('contain', '33 min').and('contain', '10 min').and('contain', '24 min')
    })
  })

  it('leaves the former steps out where no visit has them', () => {
    const base = new Date()
    base.setHours(1, 0, 0, 0)
    const m = (min: number) => new Date(base.getTime() + min * 60_000).toISOString()

    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nuevo', lastName: 'Paso' }).then((patient) => {
        cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, status: 'completed', startsAt: m(0), checkedInAt: m(6), completedAt: m(40) })
      })

      cy.login(account.email, account.password)
      cy.visit('/reports/patient-flow')
      cy.get('[data-cy="patient-flow"][data-ready="true"]')
      cy.get('[data-cy="flow-tracked"]').should('have.text', '1')
      cy.get('[data-cy="flow-stay"]').should('have.text', '34 min')
      // Six minutes late: not on time.
      cy.get('[data-cy="flow-on-time"]').should('have.text', '0%')
      cy.get('[data-cy="flow-stage-stay"]').should('exist')
      cy.get('[data-cy="flow-stage-wait"]').should('not.exist')
      cy.get('[data-cy="flow-stage-session"]').should('not.exist')
      cy.get('[data-cy="flow-former-steps"]').should('not.exist')
    })
  })

  it('says the flow is not in use rather than showing zeros', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/reports/patient-flow')
      cy.get('[data-cy="patient-flow-empty"]').should('be.visible')
      cy.get('[data-cy="flow-stay"]').should('have.text', '–')
    })
  })
})
