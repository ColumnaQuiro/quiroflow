// Settings > VeriFactu > Who sends: a clinic can let QuiroFlow send its
// records with the platform's certificate, under an apoderamiento (IZ860)
// or a signed colaboración social document. Nothing goes with QuiroFlow's
// certificate until QuiroFlow confirms the authorisation; the platform
// account's owners are the ones who do.
describe('VeriFactu sent by QuiroFlow', () => {
  afterEach(() => {
    cy.task('db:setVerifactuPlatform', { accountId: null })
  })

  // The review list shows every clinic that ever asked, so each test's clinic
  // has a name of its own to be found by.
  function withPlatformAndClinic(fn: (platform: any, clinic: any, clinicName: string) => void) {
    const clinicName = `Clinica Delegada ${Date.now()} SL`
    cy.seedStaffAccount().then((platform) => {
      cy.task('db:setClinicFiscal', { clinicId: platform.clinicId, taxId: 'B16365504', legalName: 'Plataforma Prueba SL' })
      cy.task('db:setVerifactuPlatform', { accountId: platform.accountId })
      cy.seedStaffAccount().then((clinic) => {
        cy.task('db:setClinicFiscal', { clinicId: clinic.clinicId, taxId: 'B12345678', legalName: clinicName })
        cy.task('db:setVerifactuMode', { accountId: clinic.accountId, mode: 'test' })
        fn(platform, clinic, clinicName)
      })
    })
  }

  it('asks QuiroFlow via an IZ860 apoderamiento, and sends once QuiroFlow confirms it', () => {
    withPlatformAndClinic((platform, clinic, clinicName) => {
      cy.login(clinic.email, clinic.password)
      cy.visit('/settings/verifactu')

      cy.get('[data-cy="verifactu-sender-own"]').should('be.checked')
      // The page offers QuiroFlow by signed document, or the clinic's own
      // certificate. The IZ860 route still works and is shown to a clinic
      // already on it, so it is chosen here through the API.
      cy.get('[data-cy="verifactu-sender-apoderamiento"]').should('not.exist')
      cy.request({ method: 'PUT', url: '/api/verifactu/sender', body: { sender: 'apoderamiento' } }).its('status').should('eq', 200)
      cy.reload()
      cy.get('[data-cy="verifactu-sender-apoderamiento"]').should('be.checked')

      // The steps name who to authorise, as the AEAT knows them.
      cy.get('[data-cy="verifactu-apoderamiento-steps"]').should('contain', 'IZ860')
      cy.get('[data-cy="verifactu-platform-identity"]').should('contain', 'B16365504').and('contain', 'Plataforma Prueba SL')
      cy.get('[data-cy="verifactu-delegation-status"]').should('contain', 'Waiting')
      cy.get('[data-cy="verifactu-not-sending"]').should('contain', 'not confirmed')
      // No certificate of its own is asked for.
      cy.get('[data-cy="verifactu-certificate"]').should('not.exist')
      // Below the fold of the page's own scroller since canvas 2: scrolled to first.
      cy.get('[data-cy="verifactu-certificate-by-quiroflow"]').scrollIntoView().should('be.visible')

      // QuiroFlow's side.
      cy.intercept('GET', '/api/verifactu/delegations').as('delegations')
      cy.login(platform.email, platform.password)
      cy.visit('/settings/verifactu')
      cy.wait('@delegations')
      cy.get('[data-cy="verifactu-sender"]').should('not.exist')
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).find('[data-cy="verifactu-delegation-accept"]').click()
      // Asked first, outside the row, naming the clinic.
      cy.get('[data-cy="confirm-dialog"]').should('contain.text', clinicName)
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).find('[data-cy="verifactu-delegation-withdraw"]').should('be.visible')
      cy.task<{ accepted_at: string | null }>('db:verifactuDelegationOf', { accountId: clinic.accountId }).its('accepted_at').should('not.eq', null)

      cy.login(clinic.email, clinic.password)
      cy.visit('/settings/verifactu')
      cy.get('[data-cy="verifactu-delegation-status"]').should('contain', 'Authorised')
      cy.get('[data-cy="verifactu-not-sending"]').should('not.exist')
    })
  })

  it('takes the signed document with the signer’s DNI, reviews it, returns it with a reason and confirms the next one', () => {
    withPlatformAndClinic((platform, clinic, clinicName) => {
      cy.login(clinic.email, clinic.password)
      cy.visit('/settings/verifactu')
      cy.intercept('PUT', '/api/verifactu/sender').as('sender')
      cy.get('[data-cy="verifactu-sender-colaboracion"]').check()
      cy.get('[data-cy="verifactu-sender-save"]').click()
      cy.wait('@sender').its('response.statusCode').should('eq', 200)
      cy.get('[data-cy="verifactu-colaboracion-steps"]').should('contain', 'BOE-A-2024-27600')

      // The AEAT's Anexo I, filled in: who grants, who signs, and QuiroFlow.
      cy.request({ method: 'POST', url: '/api/verifactu/representation-document', body: { signerName: 'Ana Prueba Ruiz', signerNif: '12345678Z' }, encoding: 'binary' }).then((res) => {
        expect(res.status).to.eq(200)
        expect(res.headers['content-type']).to.contain('application/pdf')
        expect(res.body.slice(0, 5)).to.eq('%PDF-')
      })

      // Nothing to confirm yet: QuiroFlow cannot accept an unsigned request.
      cy.intercept('GET', '/api/verifactu/delegations').as('delegations')
      cy.login(platform.email, platform.password)
      cy.visit('/settings/verifactu')
      cy.wait('@delegations')
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).find('[data-cy="verifactu-delegation-accept"]').should('be.disabled')
      cy.request({ method: 'PUT', url: `/api/verifactu/delegations/${clinic.accountId}`, body: { accepted: true }, failOnStatusCode: false }).its('status').should('eq', 409)

      cy.login(clinic.email, clinic.password)
      cy.visit('/settings/verifactu')
      cy.get('[data-cy="verifactu-sign-open"]').click()
      cy.get('[data-cy="verifactu-sign-company"]').should('contain', 'B12345678')
      cy.get('[data-cy="verifactu-signer-name"]').type('Ana Prueba Ruiz')
      cy.get('[data-cy="verifactu-signer-nif"]').type('12345678Z')
      cy.get('[data-cy="verifactu-sign-download"]').should('not.be.disabled')

      // A photo renamed .pdf is not a document.
      cy.intercept('POST', '/api/verifactu/delegation-document').as('upload')
      cy.get('[data-cy="verifactu-signed-document-file"]').selectFile({ contents: Cypress.Buffer.from('not a pdf'), fileName: 'firma.pdf', mimeType: 'application/pdf' })
      cy.get('[data-cy="verifactu-signed-document-upload"]').should('be.disabled')
      cy.get('[data-cy="verifactu-signer-id-file"]').selectFile({ contents: Cypress.Buffer.from('%PDF-1.4\n%dni\n'), fileName: 'dni.pdf', mimeType: 'application/pdf' })
      cy.get('[data-cy="verifactu-signed-document-upload"]').click()
      cy.wait('@upload').its('response.statusCode').should('eq', 400)

      cy.get('[data-cy="verifactu-signed-document-file"]').selectFile({ contents: Cypress.Buffer.from('%PDF-1.4\n%firmado\n'), fileName: 'representacion.pdf', mimeType: 'application/pdf' })
      cy.get('[data-cy="verifactu-signed-document-upload"]').click()
      cy.wait('@upload').its('response.statusCode').should('eq', 200)
      cy.get('[data-cy="verifactu-sign-dialog"]').should('not.exist')
      cy.get('[data-cy="verifactu-signed-document"]').should('contain', 'representacion.pdf').and('contain', 'Ana Prueba Ruiz')
      cy.get('h3#h-status').should('contain', 'Document in review')
      cy.get('[data-cy="verifactu-not-sending"]').should('not.exist')

      // QuiroFlow sends it back, saying why.
      cy.login(platform.email, platform.password)
      cy.visit('/settings/verifactu')
      cy.wait('@delegations')
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).as('row')
      cy.get('@row').find('[data-cy="verifactu-delegation-state"]').should('contain', 'To review')
      cy.get('@row').find('[data-cy="verifactu-delegation-return"]').click()
      cy.get('[data-cy="confirm-dialog-confirm"]').should('be.disabled')
      cy.get('[data-cy="verifactu-return-reason-input"]').type('Falta la firma del representante')
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).find('[data-cy="verifactu-delegation-state"]').should('contain', 'Returned')
      cy.task<{ returned_at: string | null; return_reason: string | null }>('db:verifactuDelegationOf', { accountId: clinic.accountId }).then((d) => {
        expect(d.returned_at).not.to.eq(null)
        expect(d.return_reason).to.eq('Falta la firma del representante')
      })

      // The clinic sees why, and uploads again.
      cy.login(clinic.email, clinic.password)
      cy.visit('/settings/verifactu')
      cy.get('[data-cy="verifactu-return-reason"]').should('contain', 'Falta la firma del representante')
      cy.get('[data-cy="verifactu-sign-open"]').click()
      cy.get('[data-cy="verifactu-sign-returned"]').should('contain', 'Falta la firma del representante')
      cy.get('[data-cy="verifactu-signer-name"]').type('Ana Prueba Ruiz')
      cy.get('[data-cy="verifactu-signer-nif"]').type('12345678Z')
      cy.get('[data-cy="verifactu-signed-document-file"]').selectFile({ contents: Cypress.Buffer.from('%PDF-1.4\n%firmado2\n'), fileName: 'representacion-2.pdf', mimeType: 'application/pdf' })
      cy.get('[data-cy="verifactu-signer-id-file"]').selectFile({ contents: Cypress.Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), fileName: 'dni.jpg', mimeType: 'image/jpeg' })
      cy.get('[data-cy="verifactu-signed-document-upload"]').click()
      cy.wait('@upload').its('response.statusCode').should('eq', 200)

      // Confirmed: recorded with who and when.
      cy.login(platform.email, platform.password)
      cy.visit('/settings/verifactu')
      cy.wait('@delegations')
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).find('[data-cy="verifactu-delegation-accept"]').click()
      cy.get('[data-cy="confirm-dialog-confirm"]').click()
      cy.contains('[data-cy="verifactu-delegation-row"]', clinicName).find('[data-cy="verifactu-delegation-withdraw"]').should('be.visible')
      cy.task<{ accepted_at: string | null; accepted_by: string | null; returned_at: string | null }>('db:verifactuDelegationOf', { accountId: clinic.accountId }).then((d) => {
        expect(d.accepted_at).not.to.eq(null)
        expect(d.accepted_by).not.to.eq(null)
        expect(d.returned_at).to.eq(null)
      })
    })
  })

  it('is not offered where there is no platform, and the review list is QuiroFlow’s alone', () => {
    cy.seedStaffAccount().then((clinic) => {
      cy.login(clinic.email, clinic.password)
      cy.visit('/settings/verifactu')
      cy.get('[data-cy="verifactu-certificate"]').scrollIntoView().should('be.visible')
      cy.get('[data-cy="verifactu-sender"]').should('not.exist')
      cy.request({ url: '/api/verifactu/delegations', failOnStatusCode: false }).its('status').should('eq', 403)
      cy.request({ method: 'PUT', url: '/api/verifactu/sender', body: { sender: 'apoderamiento' }, failOnStatusCode: false }).its('status').should('eq', 409)
    })
  })
})
