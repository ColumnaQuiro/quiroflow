import { APP_PAGES, sweepAuthenticatedPages } from '../../support/pageInventory'

// One of two authenticated sweeps -- this one covers everything outside
// /settings, plus the dynamic detail pages, which need real fixtures and so
// can only run where a patient and invoice have been seeded.
describe('Every authenticated app page renders for the account owner', () => {
  it('smoke-tests the app pages plus dynamic patient/billing/role/clinic/team member detail pages', () => {
    cy.seedStaffAccount().then((account) => {
      // The accounts reports exist only in a clinic with collaborators.
      cy.task('db:updateRows', { table: 'accounts', match: { id: account.accountId }, values: { collaborators_enabled: true } })
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Smoke',
        lastName: 'Test',
      }).then((patient: any) => {
        cy.task('db:createInvoice', { accountId: account.accountId, patientId: patient.id }).then((invoice: any) => {
          cy.login(account.email, account.password)

          sweepAuthenticatedPages(APP_PAGES)

          cy.visit(`/patients/${patient.id}`)
          cy.location('pathname').should('eq', `/patients/${patient.id}`)
          cy.contains('Smoke Test').should('be.visible')

          cy.visit(`/billing/${invoice.id}`)
          cy.location('pathname').should('eq', `/billing/${invoice.id}`)

          const practitionerRole = account.roles.find((r) => r.name === 'Practitioner')!
          cy.visit(`/settings/roles/${practitionerRole.id}`)
          cy.location('pathname').should('eq', `/settings/roles/${practitionerRole.id}`)
          cy.get('[data-cy=role-page]').should('have.attr', 'data-ready', 'true')
          cy.get('[data-cy=role-name]').should('be.visible')

          cy.visit(`/settings/clinics/${account.clinicId}#horario`)
          cy.location('pathname').should('eq', `/settings/clinics/${account.clinicId}`)
          // On the «Horario y calendario» tab.
          cy.contains('Opening hours').scrollIntoView().should('be.visible')

          cy.visit(`/settings/team/${account.teamMemberId}#agenda`)
          cy.location('pathname').should('eq', `/settings/team/${account.teamMemberId}`)
          cy.get('[data-cy=member-page][data-ready=true]').should('contain', 'Sees patients')

          cy.task<{ id: string }>('db:createAppointmentType', { accountId: account.accountId, name: 'Smoke type' }).then((type) => {
            cy.visit(`/settings/appointment-types/${type.id}`)
            cy.location('pathname').should('eq', `/settings/appointment-types/${type.id}`)
            cy.get('[data-cy=type-page][data-ready=true]').should('exist')
            cy.get('[data-cy=type-tab-tipo]').should('be.visible').and('contain', 'The type')
          })
        })
      })
    })
  })
})
