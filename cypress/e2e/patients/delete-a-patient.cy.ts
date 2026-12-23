// Deleting a patient record, and the case where it cannot be done.
//
// The old flow was a browser confirm() that named two counts and then fired
// the delete. For most of a clinic's patients that worked. For any patient
// who had ever been handed a factura it did not, and the failure was raw:
// facturas.patient_id cascades, but factura_records.factura_id is RESTRICT,
// so Postgres refuses the whole statement and the screen showed
//
//   update or delete on table "facturas" violates foreign key constraint
//   "factura_records_factura_id_fkey" on table "factura_records"
//
// The restriction is right -- a factura_record is a chain-signed link in the
// VeriFactu sequence and removing one invalidates every record after it --
// so the fix is not to loosen the FK. It is for the dialog to know, and to
// say so before the clinic presses anything.
describe('Deleting a patient', () => {
  it('refuses a patient who holds an issued factura, and offers to archive', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Felipa',
        lastName: 'Facturada',
      }).then((patient: any) => {
        cy.task('db:createPayment', {
          accountId: account.accountId,
          patientId: patient.id,
          amountCents: 4400,
          method: 'card',
        }).then((payment: any) => {
          cy.task('db:createFactura', {
            accountId: account.accountId,
            patientId: patient.id,
            paymentId: payment.id,
            number: 'F2026-0001',
            description: 'Sesion',
            amountCents: 4400,
          })

          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}`)

          cy.get('button[aria-label="More actions"]').click()
          cy.contains('button', 'Delete patient').click()

          // No confirm field to type into: there is nothing to confirm.
          cy.contains('This record cannot be deleted').should('be.visible')
          cy.contains('VeriFactu').should('be.visible')
          cy.contains('button', 'Delete permanently').should('not.exist')

          // The way out that does what the clinic actually wanted.
          cy.contains('button', 'Mark as inactive instead').click()
          cy.contains('Marked as inactive').should('be.visible')
          cy.get('[data-cy=record-inactive]').should('contain', 'Inactive')

          // And the record is still there, which is the whole point.
          cy.location('pathname').should('eq', `/patients/${patient.id}`)
        })
      })
    })
  })

  it('deletes a patient with nothing fiscal attached, once the name is typed', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', {
        accountId: account.accountId,
        clinicId: account.clinicId,
        firstName: 'Nuria',
        lastName: 'Nueva',
      }).then((patient: any) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)

        cy.get('button[aria-label="More actions"]').click()
        cy.contains('button', 'Delete patient').click()

        cy.contains('Delete Nuria Nueva?').should('be.visible')
        // Armed only by the full name -- the old confirm() took any keypress.
        cy.contains('button', 'Delete permanently').should('be.disabled')
        cy.get('[data-cy=delete-patient-name]').type('Nuria Nueva')
        cy.contains('button', 'Delete permanently').should('not.be.disabled').click()

        cy.location('pathname', { timeout: 15000 }).should('eq', '/patients')
        cy.task('db:patientByName', { accountId: account.accountId, firstName: 'Nuria', lastName: 'Nueva' }).should('eq', null)
      })
    })
  })

  // The rows cascade; Storage objects do not. Until 12 Nov 2026 the delete
  // ran from the browser and every deleted patient left their files in the
  // bucket with nothing pointing at them. It goes through the server now,
  // which reads the paths before the delete and removes the objects after.
  it('takes the patient\'s stored files with it', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olga', lastName: 'Olvidada' }).then((patient) => {
        cy.task<{ id: string; path: string }>('db:storePatientFile', { accountId: account.accountId, patientId: patient.id, fileName: 'resonancia.pdf' }).then((file) => {
          cy.task('db:patientFileStored', { path: file.path }).should('eq', true)

          cy.login(account.email, account.password)
          cy.visit(`/patients/${patient.id}`)
          cy.get('button[aria-label="More actions"]').click()
          cy.contains('button', 'Delete patient').click()
          cy.get('[data-cy=delete-patient-name]').type('Olga Olvidada')
          cy.intercept('DELETE', `/api/patients/${patient.id}`).as('deletePatient')
          cy.contains('button', 'Delete permanently').should('not.be.disabled').click()

          cy.wait('@deletePatient').its('response.body').should('deep.include', { deleted: true })
          cy.location('pathname', { timeout: 15000 }).should('eq', '/patients')
          cy.task('db:patientByName', { accountId: account.accountId, firstName: 'Olga', lastName: 'Olvidada' }).should('eq', null)
          cy.task('db:patientFileStored', { path: file.path }).should('eq', false)
        })
      })
    })
  })
})
