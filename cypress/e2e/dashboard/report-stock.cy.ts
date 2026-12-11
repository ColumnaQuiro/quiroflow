// Informes › Stock: every movement of the products' stock in a period, for
// one product or all of them. It replaces the movements table that sat under
// the product list in Settings › Productos until Ajustes 5 (11 Dec 2026).
describe('Stock report', () => {
  it('lists deliveries and adjustments for the period, and narrows to one product', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }[]>('db:insertRows', {
        table: 'services_products',
        rows: [
          { account_id: account.accountId, kind: 'product', name: 'Almohada cervical', price_cents: 3630, tax_rate: 21, stock_units: 0 },
          { account_id: account.accountId, kind: 'product', name: 'Magnesio', price_cents: 1100, tax_rate: 10, stock_units: 0 },
        ],
      })
      cy.task<{ id: string; name: string }[]>('db:selectRows', { table: 'services_products', columns: 'id, name', match: { account_id: account.accountId } }).then((rows) => {
        const pillow = rows.find((r) => r.name === 'Almohada cervical')!.id
        const magnesium = rows.find((r) => r.name === 'Magnesio')!.id
        cy.login(account.email, account.password)
        cy.visit('/reports/stock')
        cy.get('[data-cy=stock-report][data-ready=true]', { timeout: 20000 })
        cy.get('[data-cy=stock-empty]').should('exist')

        // Stock moves only through a movement: the same function the panel calls.
        const move = (args: Record<string, unknown>) =>
          cy.task<{ error: string | null }>('db:rpcAsStaff', { email: account.email, password: account.password, fn: 'adjust_product_stock', args }).its('error').should('be.null')
        move({ p_product_id: pillow, p_delta: 10, p_kind: 'receive', p_supplier: 'Ortopedia Demo' })
        move({ p_product_id: pillow, p_delta: -1, p_kind: 'adjust', p_reason: 'Llegó rota' })
        move({ p_product_id: magnesium, p_delta: 6, p_kind: 'receive' })

        cy.reload()
        cy.get('[data-cy=stock-report][data-ready=true]', { timeout: 20000 })
        cy.get('[data-cy=stock-count]').should('have.text', '3')
        cy.get('[data-cy=stock-in]').should('have.text', '16')
        cy.get('[data-cy=stock-adjusted]').should('have.text', '−1')
        cy.get('[data-cy=stock-row][data-kind=receive]').should('have.length', 2).first().should('contain', 'Magnesio')
        cy.get('[data-cy=stock-row][data-kind=adjust]').should('contain', 'Almohada cervical').and('contain', 'Llegó rota')

        // One product: from the filter, and kept in the address.
        cy.get('[data-cy=stock-product]').select('Almohada cervical')
        cy.location('search').should('contain', `product=${pillow}`)
        cy.get('[data-cy=stock-row]').should('have.length', 2)
        cy.get('[data-cy=stock-row][data-kind=receive]').should('contain', 'Ortopedia Demo').and('contain', '+10')
        cy.get('[data-cy=stock-in]').should('have.text', '10')
      })
    })
  })
})
