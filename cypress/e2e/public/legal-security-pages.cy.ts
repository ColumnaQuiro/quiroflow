// What a clinic reads before trusting QuiroFlow with its patients: the
// security page and the privacy policy, in the visitor's language, with no
// session. Both list the same subprocessors from utils/legalSubprocessors.ts.
//
// The privacy policy used to be an English draft full of "[confirm region]"
// placeholders; a bracket left in it is a promise nobody has checked, so the
// spec fails on one.

const browserIn = (tags: string[]) => ({
  headers: { 'Accept-Language': tags.join(',') },
  onBeforeLoad: (win: Window) => Object.defineProperty(win.navigator, 'languages', { value: tags }),
})
const inSpanish = browserIn(['es-ES', 'es'])
const inEnglish = browserIn(['en-GB', 'en'])

describe('Security and privacy pages', () => {
  it('describe security in Spanish for a Spanish browser, signed out', () => {
    cy.visit('/legal/security', inSpanish)
    cy.contains('h1', 'Seguridad y protección de datos').should('be.visible')
    cy.contains('h2', 'Dónde están tus datos').should('be.visible')
    cy.contains('Irlanda').should('be.visible')
    cy.get('[data-cy=subprocessors] li').should('have.length.at.least', 8)
    cy.get('[data-cy=subprocessors]').should('contain', 'Supabase').and('contain', 'Anthropic').and('contain', 'Cláusulas contractuales tipo')
    // Used by the code and missing from the list until 27 Nov 2026.
    cy.get('[data-cy=subprocessors]').should('contain', 'Brevo').and('contain', 'GoCardless').and('contain', 'Suecia')
    cy.contains('Where your data is').should('not.exist')
  })

  it('switch to English with the language toggle', () => {
    cy.visit('/legal/security', inSpanish)
    cy.contains('h1', 'Seguridad y protección de datos').should('be.visible')
    // The toggle marks the current language only once mounted, so this waits
    // out hydration: a click on the server-rendered button does nothing.
    cy.get('button[aria-label="Español"]').should('have.attr', 'aria-pressed', 'true')
    cy.get('button[aria-label="English"]').click()
    cy.contains('h1', 'Security & data protection').should('be.visible')
    cy.get('[data-cy=subprocessors]').should('contain', 'Standard Contractual Clauses')
  })

  it('give a privacy policy with every placeholder filled in, in both languages', () => {
    cy.visit('/legal/privacy', inEnglish)
    cy.contains('h1', 'Privacy policy').should('be.visible')
    cy.contains('Columnaquiro S.L., NIF B16365504').should('be.visible')
    cy.get('section').invoke('text').should('not.match', /\[[^\]]*\]/)
    cy.get('[data-cy=subprocessors] li').should('have.length.at.least', 8)
    // Play rejects an app that reads location when the policy does not say so.
    cy.get('[data-cy=privacy-location]').should('contain', 'background').and('contain', 'only on the phone')
    // Tap to Pay sends the staff phone's location to Stripe, unlike the habits.
    cy.get('[data-cy=privacy-location-payments]').should('contain', 'Tap to Pay').and('contain', 'sends it to Stripe')
    // Claude's connector directory rejects a listing whose privacy policy does
    // not say what the connector collects and keeps; the listing links here.
    cy.get('#ai-assistants[data-cy=privacy-ai-assistants]')
      .should('contain', 'not a QuiroFlow subprocessor')
      .and('contain', 'never what was asked or answered')

    cy.visit('/legal/privacy', inSpanish)
    cy.contains('h1', 'Política de privacidad').should('be.visible')
    cy.get('section').invoke('text').should('not.match', /\[[^\]]*\]/)
    cy.contains('a', 'Seguridad y protección de datos').click()
    cy.location('pathname').should('eq', '/legal/security')
  })

  // The Terms were a draft full of brackets, and pointed at a data processing
  // agreement that did not exist, until 29 Dec 2026.
  it('give the terms and the data processing agreement in full, in both languages', () => {
    const pages: [string, string, string, number][] = [
      ['/legal/terms', 'Terms of service', 'Condiciones del servicio', 15],
      ['/legal/dpa', 'Data processing agreement', 'Contrato de encargado del tratamiento', 15],
    ]
    for (const [path, en, es, sections] of pages) {
      for (const [browser, title] of [[inEnglish, en], [inSpanish, es]] as const) {
        cy.visit(path, browser)
        cy.contains('h1', title).should('be.visible')
        cy.contains('B16365504').should('be.visible')
        cy.get('[data-cy=legal-section]').should('have.length', sections)
        cy.get('section').invoke('text').should('not.match', /\[[^\]]*\]/)
      }
    }
    cy.get('[data-cy=subprocessors] li').should('have.length.at.least', 8)
    cy.get('[data-cy=subprocessors]').should('contain', 'Amazon Web Services').and('contain', 'Daily').and('contain', 'Twilio')
  })
})
