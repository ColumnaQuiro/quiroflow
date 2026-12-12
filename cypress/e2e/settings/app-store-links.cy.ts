import { appStoreUrl, playStoreUrl } from '../../../utils/appLinks'

// Settings › App de pacientes › General: reception's copy of the clinic code
// and the two store links, and the guard that stops a half-configured one
// reaching a patient.
//
// Both assertions read utils/appLinks rather than a literal URL, so the day
// the App Store's numeric ID is filled in these tests change meaning with it
// instead of turning red on a correct change.
const short = (u: string) => u.replace(/^https?:\/\//, '')

describe('Sharing the patient app', () => {
  it('gives staff a copyable Google Play link', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/app')

      cy.get('[data-cy=app-general]').should('be.visible')
      cy.get('[data-cy=app-store-android]').should('contain', short(playStoreUrl()))
      cy.get('[data-cy=app-store-android-copy]').should('be.visible')
    })
  })

  it('shows the App Store link only once its numeric ID is set', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/app')
      const ios = appStoreUrl()
      if (ios) {
        cy.get('[data-cy=app-store-ios]').should('contain', short(ios))
      } else {
        // No half-formed `…/id` URL for someone to paste at a patient.
        cy.get('[data-cy=app-store-ios]').should('contain', 'Link not set up yet.')
        cy.get('[data-cy=app-store-ios-copy]').should('not.exist')
      }
    })
  })

  it('shows the clinic code as a QR to scan in «Join your clinic»', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/app')
      cy.get('[data-cy=app-join-code]').should('have.text', account.accountSlug)
      // General renders on the server; a click before hydration does nothing.
      cy.get('[data-cy=app-settings]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=app-qr]').click()
      cy.get('[data-cy=app-qr-image]').should('have.attr', 'src').and('match', /^data:image\/png/)
      cy.get('[data-cy=app-qr-download]').should('be.visible')
    })
  })

  it('prints a desk sign with the clinic code', () => {
    // The sign prints itself on arrival; the stub stands in for the dialog
    // and proves it was asked for.
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/settings/app')
      cy.get('[data-cy="app-join-code"]')
        .invoke('text')
        .then((code) => {
          expect(code.trim()).not.to.equal('')
          cy.get('[data-cy="app-desk-sign"]').should('have.attr', 'href', '/print/desk-sign').and('have.attr', 'target', '_blank')
          cy.visit('/print/desk-sign', { onBeforeLoad: (win) => cy.stub(win, 'print').as('print') })
          cy.get('[data-cy="desk-sign"]').should('contain', code.trim())
          cy.get('@print').should('have.been.called')
        })
    })
  })

  it('still answers the old /settings/patient-app and /settings/branding URLs', () => {
    // Both are in bookmarks, so the merge left redirects rather than 404s.
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      // Branding first: landing on /settings/app#marca from /settings/app is
      // a change of hash alone, which never fires the load event cy.visit
      // waits for.
      cy.visit('/settings/branding')
      cy.location('pathname').should('eq', '/settings/app')
      cy.location('hash').should('eq', '#marca')
      cy.get('[data-cy=app-brand]').should('be.visible')

      cy.visit('/settings')
      cy.visit('/settings/patient-app')
      cy.location('pathname').should('eq', '/settings/app')
      cy.get('[data-cy=app-general]').should('be.visible')
    })
  })
})
