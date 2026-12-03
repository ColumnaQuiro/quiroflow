// The page the sign-up confirmation email's link opens. It used to wait for a
// session and nothing else, so a link that could not sign the person in left
// a spinner on screen for ever. That is the ordinary case for an account made
// in the app: the link opens in the phone's browser, which does not hold the
// PKCE verifier the app kept, so the code in the URL can never be exchanged
// -- although Supabase has already confirmed the email by then. A patient
// read the spinner as a failed confirmation, and the clinic as "account not
// created".
describe('Email confirmation link', () => {
  it('says the email is confirmed when the link cannot sign this browser in', () => {
    // A code this browser has no verifier for, as when the app made the account.
    cy.visit('/confirm?code=00000000-0000-0000-0000-000000000000')
    cy.contains('Confirming your email').should('be.visible')
    cy.get('[data-cy="confirm-email-done"]', { timeout: 15000 })
      .should('contain', 'Your email is confirmed')
      .and('contain', 'sign in with your email and password')
    cy.get('[data-cy="confirm-email-done"]').find('a').should('have.attr', 'href', '/login')
  })

  it('says at once when Supabase refused the link', () => {
    cy.visit('/confirm?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')
    cy.get('[data-cy="confirm-email-failed"]').should('contain', 'This link has expired')
  })

  it('reads an error Supabase put in the hash too', () => {
    cy.visit('/confirm#error=access_denied&error_code=bad_code_verifier')
    cy.get('[data-cy="confirm-email-failed"]').should('contain', 'This link is no longer valid')
  })
})
