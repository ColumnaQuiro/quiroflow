// Reports › Leads (pages/reports/leads.vue, utils/leadsReport.ts). Last
// month, four leads: three from a Meta ad set (one became a patient) and one
// walk-in who did too, against 90 € of Meta spend. Cost per lead divides by
// the three paid leads, not all four; cost per new patient by the one paid
// patient. Narrowed to the walk-in's channel, there is no spend to divide.
describe('Leads report', () => {
  it('counts cost per lead and per patient over the paid channels, by channel and by campaign', () => {
    cy.seedStaffAccount().then((account) => {
      const now = new Date()
      const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12)
      const month = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}-01`
      const createdAt = lastMonth.toISOString()
      const meta = (fullName: string, stage = 'new') =>
        cy.task('db:createLead', { accountId: account.accountId, fullName, stage, channel: 'facebook', source: 'Meta Ads · Lumbar', createdAt, attribution: { campaign: 'Primera visita', audience: 'Lumbar' } })
      meta('Lead Uno')
      meta('Lead Dos')
      meta('Lead Tres', 'converted')
      cy.task('db:createLead', { accountId: account.accountId, fullName: 'Lead Cuatro', stage: 'converted', channel: 'walk_in', createdAt })
      cy.task('db:setChannelSpend', { accountId: account.accountId, channel: 'Meta Ads', amountCents: 9_000, month })

      cy.login(account.email, account.password)
      // Opens on last month.
      cy.visit('/reports/leads?growth=1')
      cy.get('[data-cy=leads-report][data-ready=true]', { timeout: 20000 })

      cy.get('[data-cy=leads-report-leads]').should('have.text', '4')
      cy.get('[data-cy=leads-report-spend]').should('contain', '90,00')
      cy.get('[data-cy=leads-report-cpl]').should('contain', '30,00')
      cy.get('[data-cy=leads-report-patients]').should('have.text', '2')
      cy.get('[data-cy=leads-report-cpp]').should('contain', '90,00')

      cy.get('[data-cy=leads-report-channel-row]').should('have.length', 2)
      cy.contains('[data-cy=leads-report-channel-row]', 'Meta Ads').should('contain', '90,00').and('contain', '30,00')
      cy.contains('[data-cy=leads-report-campaign-row]', 'Primera visita').should('contain', 'Lumbar').and('contain', '3')

      cy.get('[data-cy=leads-report-row]').should('have.length', 4)
      cy.get('[data-cy=leads-report-filter-patient]').click()
      cy.get('[data-cy=leads-report-row]').should('have.length', 2)

      // The walk-in's channel had no spend: its cost is blank, not 0 €.
      cy.get('[data-cy=leads-report-channel]').select('Direct')
      cy.get('[data-cy=leads-report-leads]').should('have.text', '1')
      cy.get('[data-cy=leads-report-cpl]').should('have.text', '—')

      // By stage: the two patients. The spend is the whole account's and is
      // not divided among them.
      cy.get('[data-cy=leads-report-channel]').select('')
      // Stage is under the funnel («Más filtros»).
      cy.get('[data-cy=report-more-filters]').click()
      cy.get('[data-cy=leads-report-stage]').select('converted')
      cy.get('[data-cy=leads-report-leads]').should('have.text', '2')
      cy.get('[data-cy=leads-report-spend]').should('have.text', '—')
    })
  })
})
