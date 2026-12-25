// Three dialogs on the patient record took a read that failed for "there is
// nothing": the delete dialog counted zero facturas and offered to delete,
// «Cancelar todas» would have cancelled a visit without giving its bono
// session back, and the merge preview showed 0 of everything on the record
// about to go. They say it now, and offer nothing until it has been read.
//
// And the details dialog gave its form to someone who may only look: the
// database changes nothing for them and answers with no error, so Save said
// "Patient saved".
const PASSWORD = 'Test1234!'
const refuse = { statusCode: 400, body: { message: 'down' } }

describe('Patient record dialogs when something cannot be read', () => {
  it('does not offer to delete a record it could not count', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Nora', lastName: 'Recuento' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)
        let down = true
        cy.intercept('HEAD', '**/rest/v1/facturas*', (req) => (down ? req.reply(refuse) : req.continue()))
        cy.get('button[aria-label="More actions"]').click()
        cy.contains('button', 'Delete patient').click()
        cy.contains('[data-cy=delete-patient]', 'cannot be deleted yet').should('be.visible')
        cy.get('[data-cy=delete-patient-name]').should('not.exist')
        cy.contains('[data-cy=delete-patient] button', 'Delete permanently').should('not.exist')
        cy.then(() => { down = false })
        cy.contains('[data-cy=delete-patient] button', 'Try again').click()
        cy.get('[data-cy=delete-patient-name]').should('be.visible')
      })
    })
  })

  it('does not cancel the visits ahead without knowing what is paid on them', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Olmo', lastName: 'Sesiones' }).then((patient) => {
        for (const days of [2, 9]) {
          cy.task('db:createAppointment', { accountId: account.accountId, clinicId: account.clinicId, patientId: patient.id, practitionerId: account.teamMemberId, startsAt: new Date(Date.now() + days * 86_400_000).toISOString() })
        }
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}?tab=appointments`)
        cy.get('[data-cy=upcoming-more]').click()
        let down = true
        cy.intercept('GET', '**/rest/v1/package_sessions*appointment_id=in.*', (req) => (down ? req.reply(refuse) : req.continue()))
        cy.get('[data-cy=upcoming-cancel-all]').click()
        cy.get('[data-cy=cancel-future-failed]').should('contain', 'Nothing has been cancelled')
        cy.get('[data-cy=cancel-future-confirm]').should('not.exist')
        cy.then(() => { down = false })
        cy.get('[data-cy=cancel-future-retry]').click()
        cy.get('[data-cy=cancel-future-row]').should('have.length', 2)
        cy.get('[data-cy=cancel-future-confirm]').should('not.be.disabled')
      })
    })
  })

  it('does not merge records it could not count', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paz', lastName: 'Duplicada' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Paz', lastName: 'Original' }).then((patient) => {
        cy.login(account.email, account.password)
        cy.visit(`/patients/${patient.id}`)
        let down = true
        cy.intercept('HEAD', '**/rest/v1/package_purchases*', (req) => (down ? req.reply(refuse) : req.continue()))
        cy.get('button[aria-label="More actions"]').click()
        cy.contains('button', 'Merge with another record').click()
        cy.get('#merge-search').type('Duplicada')
        cy.contains('[data-cy=merge-patient] button', 'Paz Duplicada').click()
        cy.contains('[data-cy=merge-patient]', 'cannot be merged yet').should('be.visible')
        cy.get('[data-cy=merge-submit]').should('not.exist')
        cy.then(() => { down = false })
        cy.contains('[data-cy=merge-patient] button', 'Try again').click()
        cy.get('[data-cy=merge-submit]').should('not.be.disabled')
      })
    })
  })

  it('shows the details to read, not to edit, to someone who may only look', () => {
    cy.seedStaffAccount().then((account) => {
      const email = `look-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`
      cy.task('db:setRolePermissions', { accountId: account.accountId, roleName: 'Front Desk', patch: { patients_scope: 'all', patients_edit: false } })
      cy.task('db:createTeamMemberWithRole', { accountId: account.accountId, clinicId: account.clinicId, roleName: 'Front Desk', email, password: PASSWORD, fullName: 'Recepción' })
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lola', lastName: 'Lectura' }).then((patient) => {
        cy.login(email, PASSWORD)
        cy.visit(`/patients/${patient.id}`)
        cy.get('button[aria-label="View all details"]', { timeout: 15000 }).click()
        cy.get('[data-cy=patient-details] [data-cy=patient-dob]').should('be.visible')
        cy.get('[data-cy=patient-details-save]').should('not.exist')
        cy.get('[data-cy=patient-details] button[aria-label="Edit"]').should('not.exist')
      })
    })
  })

  it('keeps a half-filled form when the page behind it is clicked, and asks on Escape', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.clickUntil('[data-cy=new-menu]', '[data-cy=new-menu-patient]')
      cy.get('[data-cy=new-menu-patient]').click()
      cy.get('#first-name').should('have.focus').type('Media')
      cy.get('[data-cy=add-patient]').parent().click(10, 200)
      cy.get('#first-name').should('have.value', 'Media')
      cy.get('[data-cy=confirm-dialog]').should('not.exist')
      cy.get('#first-name').type('{esc}')
      cy.get('[data-cy=confirm-dialog]').should('be.visible')
      cy.get('[data-cy=confirm-dialog-cancel]').click()
      cy.get('#first-name').should('have.value', 'Media')
      cy.get('#first-name').type('{esc}')
      cy.get('[data-cy=confirm-dialog-confirm]').click()
      cy.get('[data-cy=add-patient]').should('not.exist')
    })
  })
})
