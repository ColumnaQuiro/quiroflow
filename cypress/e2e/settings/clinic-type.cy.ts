// Settings › Clinic › Clinic type (canvas AegJeeBE… «Tipo de clínica»): the
// owner changes what kind of clinic it is and which modules it uses. A module
// switched off is hidden for staff (the menu and the route) and for patients
// (get_patient_app_extras folds it into the features map the app reads);
// nothing is deleted.

interface Extras {
  features: Record<string, boolean>
  clinic_types: string[]
}

function seedPatientLogin(account: { accountId: string; clinicId: string }) {
  const email = `clinic-type-${Date.now()}@example.test`
  const password = 'valencia2026'
  return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Vidal' }).then((p) => {
    cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: p.id, email, password })
    return cy.wrap({ email, password })
  })
}

describe('Settings › Clinic type', () => {
  it('changes the kind, loads its modules, and hides what it switched off', () => {
    cy.seedStaffAccount().then((account) => {
      seedPatientLogin(account).then((login) => {
        cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
        cy.login(account.email, account.password)
        cy.visit('/settings/clinic-type')
        cy.get('[data-cy=clinic-type-settings]').should('have.attr', 'data-ready', 'true')

        // A clinic from before the question is chiropractic with everything on.
        // The kinds are a multi-pick dropdown: its pills say what is chosen.
        cy.get('[data-cy=clinic-type-pill]').should('have.length', 1).and('contain', 'Chiropractic')
        cy.get('[data-cy=clinic-type-kinds]').click()
        cy.get('[data-test=clinic-type-chiropractic]').should('have.attr', 'aria-checked', 'true')
        for (const key of ['pain', 'exercises', 'posture', 'listings', 'rom']) cy.get(`[data-cy=clinic-module-${key}]`).should('have.attr', 'aria-checked', 'true')

        // Psychology alone: none of the five.
        cy.get('[data-test=clinic-type-psychology]').click()
        cy.wait('@saveAccount').its('request.body').should('deep.equal', { clinic_types: ['chiropractic', 'psychology'], hidden_modules: [] })
        cy.get('[data-test=clinic-type-chiropractic]').click()
        cy.wait('@saveAccount').its('request.body').should('deep.equal', { clinic_types: ['psychology'], hidden_modules: ['pain', 'exercises', 'posture', 'listings', 'rom'] })
        cy.get('[data-cy=clinic-module-exercises]').should('have.attr', 'aria-checked', 'false')
        cy.get('[data-cy=clinic-type-words]').should('contain', 'Session')
        cy.get('[data-cy=clinic-type-settings]').should('contain', 'Treatment plan')

        // The last kind cannot be unticked.
        cy.get('[data-test=clinic-type-psychology]').click()
        cy.get('[data-test=clinic-type-psychology]').should('have.attr', 'aria-checked', 'true')
        cy.get('[data-cy=clinic-type-pill]').should('have.length', 1).and('contain', 'Psychology')
        cy.get('body').type('{esc}')
        cy.get('[data-test=clinic-type-psychology]').should('not.exist')

        // One module back on, by itself.
        cy.get('[data-cy=clinic-module-exercises]').click()
        cy.wait('@saveAccount').its('request.body').should('deep.equal', { hidden_modules: ['pain', 'posture', 'listings', 'rom'] })

        extrasFor(login).then((r) => {
          expect(r.error).to.be.null
          expect(r.data!.clinic_types).to.deep.equal(['psychology'])
          expect(r.data!.features).to.include({ posture: false, pain: false })
          expect(r.data!.features).not.to.have.property('exercises')
        })

        // Posture off: its capture page is closed by address too.
        cy.visit('/patients/posture/00000000-0000-0000-0000-000000000000')
        cy.location('pathname').should('eq', '/dashboard')

        // Exercises off again: out of the menu and closed by address.
        cy.visit('/settings/clinic-type')
        cy.get('[data-cy=clinic-type-settings]').should('have.attr', 'data-ready', 'true')
        cy.get('[data-cy=clinic-module-exercises]').click()
        cy.wait('@saveAccount')
        cy.visit('/exercises')
        cy.location('pathname').should('eq', '/dashboard')
        cy.get('a[href="/exercises"]').should('not.exist')
        extrasFor(login).then((r) => {
          expect(r.data!.features).to.include({ exercises: false, exercise_reminder: false })
        })
      })
    })
  })
})

function extrasFor(login: { email: string; password: string }) {
  return cy.task<{ data: Extras | null; error: string | null }>('db:callRpcAsPatient', { ...login, fn: 'get_patient_app_extras' })
}
