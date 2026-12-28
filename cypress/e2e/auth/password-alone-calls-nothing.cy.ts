// The restrictive two-factor policy covers tables, and a security-definer
// function reads past every policy. So with a stolen password and no code,
// each table came back empty while the functions still answered: the audit
// log, the next factura number, merging two patients. Asked straight to
// PostgREST, because no screen gets that far without the code.
describe('A password alone, against the functions behind the app', () => {
  it('answers once two-factor is not asked for, and refuses when it is', () => {
    cy.seedStaffAccount().then((account) => {
      const as = { email: account.email, password: account.password }
      const auditLog = { fn: 'get_audit_log', args: { p_account_id: account.accountId } }
      cy.task<{ error: string | null }>('db:callRpcAsPatient', { ...as, fn: 'get_receipt_numbering', args: { p_account_id: account.accountId } }).then((r) => {
        expect(r.error, 'no two-factor asked for').to.equal(null)
      })
      cy.task('db:setRequireTwoFactor', { accountId: account.accountId, required: true })
      for (const call of [auditLog, { fn: 'get_receipt_numbering', args: { p_account_id: account.accountId } }]) {
        cy.task<{ error: string | null }>('db:callRpcAsPatient', { ...as, ...call }).then((r) => {
          expect(r.error, call.fn).to.equal('Two-factor login is required')
        })
      }
    })
  })

  it('does not open an upload page for a patient of another clinic', () => {
    cy.seedStaffAccount().then((other) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: other.accountId, clinicId: other.clinicId, firstName: 'Otra', lastName: 'Clínica' }).then((patient) => {
        cy.seedStaffAccount().then((mine) => {
          cy.login(mine.email, mine.password)
          cy.request({ method: 'POST', url: '/api/photo-upload/create-token', body: { patientId: patient.id }, failOnStatusCode: false }).its('status').should('eq', 404)
        })
      })
    })
  })
})
