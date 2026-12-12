// Settings › App de pacientes: the tabs that decide what a patient's app
// shows. What the app reads is get_patient_app_extras, called as the patient,
// so each test checks the setting where the phone would see it.

interface Extras {
  features: Record<string, boolean>
  review: { enabled: boolean; after_visit: number; min_stars: number; url: string | null }
  banners: { id: string; title: string; shape: string }[]
}

function seedPatientLogin(account: { accountId: string; clinicId: string }) {
  const email = `app-extras-${Date.now()}@example.test`
  const password = 'valencia2026'
  return cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Lidia', lastName: 'Ferrer' }).then((p) => {
    cy.task('db:givePatientAppLogin', { accountId: account.accountId, patientId: p.id, email, password })
    return cy.wrap({ email, password })
  })
}

function extrasFor(login: { email: string; password: string }) {
  return cy.task<{ data: Extras | null; error: string | null }>('db:callRpcAsPatient', { ...login, fn: 'get_patient_app_extras' })
}

describe('Settings › Patient app', () => {
  it('turns a part of the app off for patients, and everything else stays on', () => {
    cy.seedStaffAccount().then((account) => {
      seedPatientLogin(account).then((login) => {
        cy.intercept('PATCH', '**/rest/v1/accounts*').as('saveAccount')
        cy.login(account.email, account.password)
        cy.visit('/settings/app')
        // A tab clicked before the page hydrates has no handler yet.
        cy.get('[data-cy=app-settings]').should('have.attr', 'data-ready', 'true')
        cy.get('[data-cy=app-tab-visibilidad]').click()
        cy.location('hash').should('eq', '#visibilidad')

        cy.get('[data-cy=app-feature-messages]').should('have.attr', 'aria-checked', 'true').click()
        cy.wait('@saveAccount').its('request.body.patient_app_features').should('deep.equal', { messages: false })
        cy.get('[data-cy=app-feature-messages]').should('have.attr', 'aria-checked', 'false')

        // Self-care off takes its parts with it.
        cy.get('[data-cy=app-feature-exercises]').should('not.be.disabled')
        cy.get('[data-cy=app-feature-care]').click()
        cy.wait('@saveAccount')
        cy.get('[data-cy=app-feature-exercises]').should('be.disabled')

        extrasFor(login).then((r) => {
          expect(r.error).to.be.null
          expect(r.data!.features).to.deep.equal({ messages: false, care: false })
        })

        cy.reload()
        cy.get('[data-cy=app-feature-messages]').should('have.attr', 'aria-checked', 'false')
      })
    })
  })

  it('publishes a banner to the app and takes it down again', () => {
    cy.seedStaffAccount().then((account) => {
      seedPatientLogin(account).then((login) => {
        cy.intercept('POST', '/api/patient-push/send').as('send')
        cy.login(account.email, account.password)
        cy.visit('/settings/app#avisos')
        cy.get('[data-cy=app-notices-empty]').should('be.visible')

        cy.get('[data-cy=app-notice-new]').click()
        cy.get('[data-cy=app-notice-kind-banner]').click()
        cy.get('[data-cy=app-banner-shape-modal]').click()
        cy.get('[data-cy=app-banner-title]').type('Cerramos el 24')
        cy.get('[data-cy=app-banner-preview]').should('contain', 'Cerramos el 24')
        cy.get('[data-cy=app-banner-push]').then(($c) => {
          if ($c.is(':checked')) cy.wrap($c).uncheck()
        })
        cy.get('[data-cy=app-notice-send]').click()
        cy.get('[data-cy=app-notice-dialog]').should('not.exist')
        cy.get('@send.all').should('have.length', 0)

        cy.get('[data-cy=app-notice-banner]').should('contain', 'Cerramos el 24')
        extrasFor(login).then((r) => {
          expect(r.data!.banners).to.have.length(1)
          expect(r.data!.banners[0]).to.deep.include({ title: 'Cerramos el 24', shape: 'modal' })
        })

        cy.get('[data-cy=app-notice-remove]').click()
        cy.get('[data-cy=app-notice-remove]').should('not.exist')
        extrasFor(login).its('data.banners').should('have.length', 0)
      })
    })
  })

  it('asks for a review only with a review page to send people to', () => {
    cy.seedStaffAccount().then((account) => {
      seedPatientLogin(account).then((login) => {
        cy.task('db:updateRows', { table: 'accounts', values: { google_review_url: null }, match: { id: account.accountId } })
        cy.login(account.email, account.password)
        cy.visit('/settings/app#resenas')
        cy.get('[data-cy=app-review-url-missing]').should('be.visible')
        cy.get('[data-cy=app-review-enabled]').should('be.disabled')

        cy.task('db:updateRows', { table: 'accounts', values: { google_review_url: 'https://g.page/r/example/review' }, match: { id: account.accountId } })
        cy.reload()
        cy.get('[data-cy=app-review-enabled]').should('not.be.disabled').click()
        cy.get('[data-cy=settings-saved]').should('have.attr', 'data-state', 'saved')
        cy.get('[data-cy=app-review-stars]').select('4')

        extrasFor(login).its('data.review').should('deep.include', { enabled: true, after_visit: 3, min_stars: 4, url: 'https://g.page/r/example/review' })
      })
    })
  })

  it('records a request for the clinic’s own app once, without charging anything', () => {
    cy.seedStaffAccount().then((account) => {
      cy.intercept('POST', '/api/account/white-label-request').as('request')
      cy.intercept('POST', '/api/billing/**').as('billing')
      cy.login(account.email, account.password)
      cy.visit('/settings/app#white-label')

      cy.get('[data-cy=app-plan-own-app-request]').click()
      cy.get('[data-cy=app-white-label-send]').should('be.disabled')
      cy.get('[data-cy=app-white-label-accept]').check()
      cy.get('[data-cy=app-white-label-send]').click()
      cy.wait('@request').its('response.statusCode').should('eq', 200)

      cy.get('[data-cy=app-plan-own-app-requested]').should('be.visible')
      cy.get('[data-cy=app-plan-own-app-request]').should('not.exist')
      cy.get('@billing.all').should('have.length', 0)
      cy.task<{ patient_app_white_label_requested_at: string | null }[]>('db:selectRows', {
        table: 'accounts', columns: 'patient_app_white_label_requested_at', match: { id: account.accountId },
      }).then(([row]) => expect(row.patient_app_white_label_requested_at).to.be.a('string'))
    })
  })
})
