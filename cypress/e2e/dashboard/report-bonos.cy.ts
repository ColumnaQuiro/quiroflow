// Informes › Bonos: per bono template, what was sold in the period, for how
// much, and how many of those still have sessions to use. These figures left
// Settings › Bonos in Ajustes 5 (11 Dec 2026); Settings shows no sales.
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString()

describe('Bonos report', () => {
  it('counts what each bono sold this month, its amount and the sessions still to use', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPackageTemplate', { accountId: account.accountId, name: 'Bono 10 sesiones', sessionCount: 10, priceCents: 30000 }).then((tpl) => {
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lucía', lastName: 'Ejemplo' }).then((patient) => {
          const sale = (extra: Record<string, unknown>) => ({
            account_id: account.accountId,
            patient_id: patient.id,
            package_id: tpl.id,
            package_name: 'Bono 10 sesiones',
            sessions_total: 10,
            sessions_used: 0,
            is_closed: false,
            price_cents: 30000,
            purchased_at: new Date(Date.now() - 5 * 1000).toISOString(),
            ...extra,
          })
          cy.task('db:insertRows', {
            table: 'package_purchases',
            rows: [
              // This month: one half used, one used up, one closed with sessions left.
              sale({ sessions_used: 4 }),
              sale({ sessions_used: 10 }),
              sale({ sessions_used: 2, is_closed: true, price_cents: 27000 }),
              // Sold long before the period: not counted.
              sale({ sessions_used: 0, purchased_at: daysAgo(120) }),
              // A bono whose template is gone is listed under its own name.
              sale({ package_id: null, package_name: 'Bono antiguo', sessions_total: 5, sessions_used: 1, price_cents: 12000 }),
            ],
          })

          cy.login(account.email, account.password)
          cy.visit('/reports/bonos')
          cy.get('[data-cy=bonos-report][data-ready=true]', { timeout: 20000 })
          cy.get('[data-cy=bonos-sold]').should('have.text', '4')
          cy.get('[data-cy=bonos-amount]').should('contain', '990,00')
          cy.get('[data-cy=bonos-open]').should('have.text', '2')
          cy.get('[data-cy=bonos-pending]').should('have.text', '10')

          cy.get('[data-cy=bonos-row][data-name="Bono 10 sesiones"]').within(() => {
            cy.get('[data-cy=bonos-row-sold]').should('have.text', '3')
            cy.get('[data-cy=bonos-row-open]').should('have.text', '1')
            cy.get('[data-cy=bonos-row-pending]').should('have.text', '6')
            cy.get('[data-cy=bonos-row-amount]').should('contain', '870,00')
          })
          cy.get('[data-cy=bonos-row][data-name="Bono antiguo"]').find('[data-cy=bonos-row-pending]').should('have.text', '4')
        })
      })
    })
  })

  it('is listed among the money reports', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/reports')
      cy.get('[data-cy=reports-link-bonos]', { timeout: 20000 }).should('contain', 'Bonos')
      cy.get('[data-cy=reports-link-stock]').should('contain', 'Stock')
    })
  })
})
