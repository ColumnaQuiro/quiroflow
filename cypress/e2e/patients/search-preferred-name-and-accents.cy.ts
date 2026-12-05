import { newAppointmentFromTopBar } from '../../support/calendar'
// Every patient search folds accents on both sides and finds the preferred
// name (apodo) as well as the first name and surnames.
//
// The preferred name is often the only name the front desk knows someone by,
// and PracticeHub imports it, but it was shown in Details and searched
// nowhere: patients.search_name, which every search matches, was first + last
// name only. It now carries the preferred name too
// (20261203080454_patient_search_preferred_name.sql), and the searches that
// went around it with a raw ilike on first_name / last_name -- no accents
// folded -- go through it now.

function seed(account: { accountId: string; clinicId: string }) {
  cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'José', lastName: 'Ibáñez Apodo' }).then((jose) => {
    cy.task('db:updateRows', { table: 'patients', match: { id: jose.id }, values: { preferred_name: 'Pepín' } })
  })
  cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Jose', lastName: 'Sinacento Apodo' })
}

describe('Patient search: accents and preferred name', () => {
  it('the patient list finds both spellings and the preferred name', () => {
    cy.seedStaffAccount().then((account) => {
      seed(account)
      cy.login(account.email, account.password)
      cy.visit('/patients')

      const search = () => cy.get('input[name=search][type=search]')
      // Without the accent: both. With it: both, as "José" folds to "jose".
      search().type('jose apodo')
      cy.contains('a', 'José Ibáñez Apodo').should('be.visible')
      cy.contains('a', 'Jose Sinacento Apodo').should('be.visible')
      search().clear().type('José Apodo')
      cy.contains('a', 'José Ibáñez Apodo').should('be.visible')
      cy.contains('a', 'Jose Sinacento Apodo').should('be.visible')

      // By the preferred name, typed without its accent, and with a surname.
      search().clear().type('pepin')
      cy.contains('a', 'José Ibáñez Apodo').should('be.visible')
      cy.contains('a', 'Jose Sinacento Apodo').should('not.exist')
      search().clear().type('Pepín ibanez')
      cy.contains('a', 'José Ibáñez Apodo').should('be.visible')
      cy.contains('a', 'Jose Sinacento Apodo').should('not.exist')
    })
  })

  it('the top-bar search finds the preferred name and shows it', () => {
    cy.seedStaffAccount().then((account) => {
      seed(account)
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.clickUntil('button[title^="Search or jump to"]', '[role=dialog] input')

      cy.get('[role=dialog] input').type('pepin')
      cy.get('[data-cy=palette-patient]').should('have.length', 1).and('contain.text', 'José Ibáñez Apodo')
      cy.get('[data-cy=palette-patient-preferred-name]').should('contain.text', 'Pepín')

      cy.get('[role=dialog] input').clear().type('ibanez')
      cy.get('[data-cy=palette-patient]').should('have.length', 1).and('contain.text', 'José Ibáñez Apodo')
    })
  })

  it("the calendar's new-appointment picker finds the preferred name and either spelling", () => {
    cy.seedStaffAccount().then((account) => {
      seed(account)
      cy.login(account.email, account.password)
      cy.visit('/calendar')
      newAppointmentFromTopBar('[data-cy=create-sheet]')

      cy.get('[data-cy=create-sheet]').within(() => {
        cy.get('[data-cy=create-patient-search]').type('Pepín')
        cy.get('[data-cy=create-patient-result]').should('have.length', 1).and('contain.text', 'José Ibáñez Apodo')
        cy.get('[data-cy=create-patient-preferred-name]').should('contain.text', 'Pepín')

        // Surname first: every word has to match, in any order.
        cy.get('[data-cy=create-patient-search]').clear().type('apodo jose')
        cy.get('[data-cy=create-patient-result]').should('have.length', 2)
        cy.get('[data-cy=create-patient-search]').clear().type('Sinacento José')
        cy.get('[data-cy=create-patient-result]').should('have.length', 1).and('contain.text', 'Jose Sinacento Apodo')
      })
    })
  })

  it('the patient record shows the preferred name beside the name', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Mercedes', lastName: 'Cabecera' }).then((p) => {
        cy.task('db:updateRows', { table: 'patients', match: { id: p.id }, values: { preferred_name: 'Merche' } })
        cy.login(account.email, account.password)
        cy.visit(`/patients/${p.id}`)
        cy.get('[data-cy=banner-preferred-name]').should('contain.text', 'Merche')
      })
    })
  })
})
