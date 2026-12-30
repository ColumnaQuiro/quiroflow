import { computePresetRange } from '../../../composables/useDateRangePresets'

// Reports › Facturas emitidas (pages/reports/facturas.vue): every factura
// issued in the period, with the totals and the IVA above, filters by type,
// search and payment method, and the libro registro as a CSV
// (utils/gestoriaExport.ts).
describe('Issued facturas report', () => {
  it('lists the period’s facturas with their totals, filters them and exports the CSV', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      const factura = (first: string, number: string, cents: number, kind = 'simplified', method = 'card') =>
        cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: first, lastName: 'Factura' }).then((patient) =>
          cy.task<{ id: string }>('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: cents, method }).then((payment) =>
            cy.task('db:createFactura', { accountId: account.accountId, patientId: patient.id, paymentId: payment.id, number, kind, description: 'Consulta', amountCents: cents }),
          ),
        )
      factura('Ana', 'FT-2026-0001', 4400)
      factura('Bruno', 'FT-2026-0002', 6000, 'simplified', 'bizum')
      factura('Carla', 'FC-2026-0001', 3000, 'full')

      cy.login(account.email, account.password)
      cy.visit('/reports/facturas')
      cy.get('[data-cy=facturas-report][data-ready=true]', { timeout: 20000 })
      cy.get('[data-cy=facturas-count]').should('have.text', '3')
      cy.get('[data-cy=facturas-total]').should('contain', '134,00')
      cy.get('[data-cy=facturas-row]').should('have.length', 3).first().should('contain', 'Carla Factura')

      cy.get('[data-cy=facturas-kind-full]').click()
      cy.get('[data-cy=facturas-row]').should('have.length', 1).and('contain', 'FC-2026-0001')
      cy.get('[data-cy=facturas-count]').should('have.text', '1')

      cy.contains('button', /^All/).click()
      cy.get('[data-cy=facturas-search]').type('bruno')
      cy.get('[data-cy=facturas-row]').should('have.length', 1).and('contain', 'FT-2026-0002')
      cy.get('[data-cy=facturas-total]').should('contain', '60,00')

      cy.get('[data-cy=facturas-search]').clear()
      cy.get('[data-cy=facturas-csv]').click()
      const range = computePresetRange({ months: 1 })
      cy.readFile(`cypress/downloads/facturas-emitidas-${range.from}-${range.to}.csv`, { timeout: 15000 }).should((csv: string) => {
        expect(csv).to.contain('Número;')
        expect(csv).to.contain('FT-2026-0001').and.contain('FT-2026-0002').and.contain('FC-2026-0001')
        expect(csv).to.contain('44,00')
      })

      // Only the Bizum ones: the list, the totals and the CSV all narrow.
      cy.get('[data-cy=facturas-method-filter]').select('bizum')
      cy.get('[data-cy=facturas-row]').should('have.length', 1).and('contain', 'FT-2026-0002')
      cy.get('[data-cy=facturas-row-method]').should('have.text', 'Bizum')
      cy.get('[data-cy=facturas-count]').should('have.text', '1')
      cy.get('[data-cy=facturas-total]').should('contain', '60,00')
      cy.get('[data-cy=facturas-csv]').click()
      cy.readFile(`cypress/downloads/facturas-emitidas-bizum-${range.from}-${range.to}.csv`, { timeout: 15000 }).should((csv: string) => {
        expect(csv).to.contain('FT-2026-0002').and.contain('Bizum')
        expect(csv).not.to.contain('FT-2026-0001')
        expect(csv).not.to.contain('FC-2026-0001')
      })
    })
  })

  // A clinic that changed program mid-quarter: what it invoiced before is in
  // `invoices`, brought by the importer, and shows apart (utils/importedInvoices.ts).
  it('shows what was invoiced in the previous program apart, with its originals', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana', lastName: 'Anterior' }).then((patient) => {
        const at = new Date().toISOString()
        const imported = (external_reference: string, invoice_number: string, total_cents: number) => ({ account_id: account.accountId, patient_id: patient.id, external_reference, invoice_number, total_cents, status: 'paid', created_at: at })
        cy.task('db:insertRows', { table: 'invoices', rows: [imported('phinv-1', 'PHI-1', 4500), imported('phinv-2', 'PHI-2', 3000), imported('CPM-cargo-7', 'CPM-7', 9900), imported('CPM-devol-8', 'CPM-8-D', 900)] })
        // Printed 116, stored as 1: the clinic's numbering runs 115 ahead.
        cy.task<{ id: string }>('db:storePatientFile', { accountId: account.accountId, patientId: patient.id, fileName: 'original.pdf' }).then((file) => {
          cy.task('db:updateRows', { table: 'patient_files', values: { external_reference: 'PH-invoice-pdf-1', file_name: 'Factura INV-116 2026-03-05 (original PracticeHub).pdf', created_at: at }, match: { id: file.id } })

          cy.login(account.email, account.password)
          cy.visit('/reports/facturas')
          cy.get('[data-cy=facturas-report][data-ready=true]', { timeout: 20000 })
          cy.get('[data-cy=imported-block][data-key="PracticeHub:factura"]', { timeout: 20000 }).within(() => {
            cy.get('[data-cy=imported-total]').should('contain', '75,00')
            cy.get('[data-cy=imported-count]').should('contain', '2 facturas').and('contain', '1 without the original PDF')
            cy.get('[data-cy=imported-row]').should('have.length', 2)
            cy.contains('[data-cy=imported-row]', 'INV-116').find('[data-cy=imported-original]').should('exist')
            cy.contains('[data-cy=imported-row]', 'INV-117').find('[data-cy=imported-original]').should('not.exist')
          })
          // Not facturas: named as charges, the money given back subtracted, and closed until asked for.
          cy.get('[data-cy=imported-block][data-key="CPM:cargo"]').within(() => {
            cy.contains('Charges imported from CPM')
            cy.get('[data-cy=imported-total]').should('contain', '90,00')
            cy.get('[data-cy=imported-row]').should('not.exist')
            cy.get('[data-cy=imported-show]').click()
            cy.get('[data-cy=imported-row]').should('have.length', 2)
          })
          // And none of it in QuiroFlow's own figures.
          cy.get('[data-cy=facturas-count]').should('have.text', '0')

          cy.request(`/api/reports/imported-original?file=${file.id}`).then((res) => {
            cy.request({ url: res.body.url, encoding: 'binary' }).its('body').should('contain', '%PDF')
          })

          // To tomorrow: near midnight the clinic's day is already the next one.
          const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
          const post = (extra = {}) => cy.request({ method: 'POST', url: '/api/reports/gestoria-export', body: { from: at.slice(0, 8) + '01', to: day, ...extra } })
          post({ preview: true }).then((res) => {
            expect(res.body.count).to.eq(0)
            expect(res.body.originalParts).to.eq(1)
            expect(res.body.imported.map((b: { key: string; totalCents: number }) => [b.key, b.totalCents])).to.deep.eq([['PracticeHub:factura', 7500], ['CPM:cargo', 9000]])
          })
          post().then((res) => {
            cy.request({ url: res.body.url, encoding: 'binary' }).its('body').should('contain', 'facturas-programa-anterior.csv').and('contain', 'cargos-importados.csv').and('contain', 'INV-116')
          })
          post({ originalsPart: 0 }).then((res) => {
            expect(res.body.missing).to.deep.eq([])
            cy.request({ url: res.body.url, encoding: 'binary' }).its('body').should('contain', 'facturas-originales/PracticeHub/INV-116.pdf')
          })

          cy.visit('/reports/gestoria')
          cy.get('[data-cy=gestoria][data-ready=true]', { timeout: 20000 })
          cy.get('[data-cy=gestoria-imported]').should('have.length', 2).first().should('contain', 'Facturas issued in PracticeHub').and('contain', '75,00')
          cy.get('[data-cy=gestoria-originals-1]').should('be.visible')
          cy.get('[data-cy=gestoria-download]').should('not.be.disabled')
        })
      })
    })
  })

  it('says nothing about a previous program to a clinic that imported nothing', () => {
    cy.seedStaffAccount({ comped: true }).then((account) => {
      cy.login(account.email, account.password)
      cy.intercept('GET', '/api/reports/imported-invoices*').as('imported')
      cy.visit('/reports/facturas')
      cy.wait('@imported').its('response.body.blocks').should('have.length', 0)
      cy.get('[data-cy=imported-block]').should('not.exist')
    })
  })
})
