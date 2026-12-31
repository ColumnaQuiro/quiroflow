// The tax on a factura follows the clinic: IVA, or IGIC in the Canaries. The
// database sets it (20261230190500_factura_igic.sql), so every way of issuing
// one gets it, and it is fixed from then on.
const LANZAROTE = 'Calle Inventada 1, 35500 Arrecife'
const MADRID = 'Calle Inventada 1, 28013 Madrid'

function issue(account: any, patientId: string, over: Record<string, unknown> = {}) {
  const amount = 4500
  return cy
    .task('db:insertRows', {
      table: 'facturas',
      rows: [{ account_id: account.accountId, patient_id: patientId, number: `F-2026-${Math.floor(Math.random() * 1e6)}`, kind: 'simplified', description: 'Consulta', amount_cents: amount, ...over }],
    })
    .then((rows: any) => rows[0])
}

describe('The tax on a factura follows the clinic', () => {
  it('is IGIC for a postcode in the Canaries, and IVA anywhere else', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Demo', lastName: 'Impuesto' }).then((patient: any) => {
        cy.task('db:updateClinic', { clinicId: account.clinicId, address: MADRID })
        issue(account, patient.id).then((f: any) => expect(f.tax_type).to.eq('iva'))

        cy.task('db:updateClinic', { clinicId: account.clinicId, address: LANZAROTE })
        issue(account, patient.id).then((igic: any) => {
          expect(igic.tax_type).to.eq('igic')
          expect(igic.tax_exemption_code).to.eq('E1')

          // Chosen in Settings: wins over the address. What was issued stays,
          // and what corrects it carries the tax it was issued under.
          cy.task('db:updateRows', { table: 'accounts', values: { factura_tax_type: 'iva' }, match: { id: account.accountId } })
          issue(account, patient.id).then((f: any) => expect(f.tax_type).to.eq('iva'))
          issue(account, patient.id, { kind: 'rectificativa', amount_cents: -4500, rectifies_factura_id: igic.id }).then((r: any) => expect(r.tax_type).to.eq('igic'))
          cy.task('db:selectRows', { table: 'facturas', columns: 'tax_type', match: { id: igic.id } }).then((rows: any) => expect(rows[0].tax_type).to.eq('igic'))
        })
        cy.task('db:verifyFacturaChain', { accountId: account.accountId }).should('deep.eq', [])
      })
    })
  })
})
