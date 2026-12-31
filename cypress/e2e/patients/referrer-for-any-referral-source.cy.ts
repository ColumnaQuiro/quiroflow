import type { StaffAccount } from '../../support/commands'

// "Referred by (existing patient)" used to appear only when the referral
// source was the exact text "Patient". A clinic with a "Referral" source
// picked it and had no way to say who sent the patient.
describe('Referred by, for any referral source', () => {
  it('asks who referred them when the source is "Referral", and keeps it', () => {
    cy.seedStaffAccount().then((account: StaffAccount) => {
      cy.task('db:createReferralSource', { accountId: account.accountId, name: 'Referral' })
      cy.task('db:createReferralSource', { accountId: account.accountId, name: 'Instagram' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Quien', lastName: 'Recomienda' }).then((referrer) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nueva', lastName: 'Paciente' }).then((patient) => {
          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}`)
          cy.get('button[aria-label="Edit all details"]', { timeout: 15000 }).click()
          cy.get('[data-cy=patient-details-more]').click()

          cy.get('[data-cy=referral-source-select]').scrollIntoView().select('Instagram')
          cy.get('[data-cy=referred-by-picker]').should('not.exist')

          cy.get('[data-cy=referral-source-select]').select('Referral')
          cy.get('[data-cy=referred-by-search]').should('be.visible').type('Quien')
          cy.get('[data-cy=referred-by-picker]').contains('button', 'Quien Recomienda').click()
          cy.get('[data-cy=patient-details-save]').click()
          cy.contains('Patient saved').should('be.visible')

          cy.task<{ referred_by_patient_id: string | null }>('db:patientMergeFields', { patientId: patient.id }).its('referred_by_patient_id').should('eq', referrer.id)
        })
      })
    })
  })

  // Every account has one fixed patient option, whatever the clinic calls
  // it: «Otro paciente» was not on the list of names the record knew, so a
  // clinic could never say who sent someone. Asked when adding them too.
  it('asks who recommended them for the fixed patient option, renamed, when adding a patient', () => {
    cy.seedStaffAccount().then((account: StaffAccount) => {
      cy.task<{ id: string; name: string }[]>('db:selectRows', { table: 'referral_sources', columns: 'id, name', match: { account_id: account.accountId, is_patient_referral: true } }).then((rows) => {
        expect(rows.map((r) => r.name)).to.deep.equal(['Paciente'])
        cy.task('db:updateRows', { table: 'referral_sources', values: { name: 'Nos lo dijo alguien' }, match: { id: rows[0]!.id } })
      })
      cy.task('db:createReferralSource', { accountId: account.accountId, name: 'Instagram' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Quien', lastName: 'Recomienda' }).then((referrer) => {
        cy.login(account.email, account.password)
        cy.visit('/patients')
        cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-patient]')
        cy.get('[data-cy=new-menu-patient]').click()
        cy.get('#first-name').should('be.visible').type('Recien')
        cy.get('#last-name').type('Llegada')

        cy.get('#referral-source').select('Instagram')
        cy.get('[data-cy=add-referred-by-picker]').should('not.exist')
        cy.get('#referral-source').select('Nos lo dijo alguien')
        cy.get('[data-cy=add-referred-by-search]').should('be.visible').type('Quien')
        cy.get('[data-cy=add-referred-by-picker]').contains('button', 'Quien Recomienda').click()
        cy.get('[data-cy=add-referred-by-name]').should('have.text', 'Quien Recomienda')
        cy.get('[data-cy=add-patient-save]').click()

        cy.location('pathname', { timeout: 15000 }).should('match', /^\/patients\/[0-9a-f-]+$/)
        cy.location('pathname').then((path) => {
          const id = path.split('/').pop()!
          cy.task<{ referral_source: string; referred_by_patient_id: string | null }[]>('db:selectRows', { table: 'patients', columns: 'referral_source, referred_by_patient_id', match: { id } }).then((r) => {
            expect(r[0]!.referral_source).to.eq('Nos lo dijo alguien')
            expect(r[0]!.referred_by_patient_id).to.eq(referrer.id)
          })
        })
      })
    })
  })
})
