// A report whose data could not be read says so and can be tried again. These
// pages used to show their skeletons for ever, or worse, zeros: "no income",
// "nobody owes anything".
const REPORTS: [string, string][] = [
  ['income', '**/rest/v1/payments*'],
  ['daily-transactions', '**/rest/v1/payments*'],
  ['memberships', '**/rest/v1/patient_memberships*'],
  ['patient-flow', '**/rest/v1/appointments*'],
  ['retention', '**/rest/v1/rpc/report_retention_rows*'],
  ['data-exports', '**/rest/v1/patients*'],
]

describe('A report that cannot be loaded', () => {
  it('says so, and loads when tried again', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      for (const [report, url] of REPORTS) {
        let refuse = true
        cy.intercept(url, (req) => {
          if (refuse) req.reply({ statusCode: 400, body: { message: 'refused', code: 'XX000' } })
          else req.continue()
        })
        cy.visit(`/reports/${report}`)
        cy.get('[data-cy=report-failed]').should('be.visible').then(() => {
          refuse = false
        })
        cy.get('[data-cy=report-failed]').contains('button', /Try again|Reintentar/).click()
        cy.get('[data-cy=report-failed]').should('not.exist')
      }
    })
  })
})
