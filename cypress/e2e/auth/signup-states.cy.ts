// The two states of the signup form that are easy to break and impossible to
// see in a happy-path run: a taken email, and the wait while the account is
// being created.
//
// Both are driven by stubbing GoTrue rather than by creating real accounts --
// the duplicate-email case would otherwise need a permanent fixture account,
// and the loading case needs a request that never finishes.
describe('Signup form states', () => {
  const SIGNUP = '**/auth/v1/signup*'

  // The form is server-rendered, so it is on screen before Vue has hydrated
  // it. A click in that window does nothing and keystrokes can be lost (CI
  // once typed "omeone@yopmail.com"), so each test waits for hydration to finish.
  const visitSignup = () => {
    cy.visit('/signup')
    cy.get('#__nuxt').should(($root) => {
      expect(($root[0] as any).__vue_app__?.$nuxt?.isHydrating, 'Nuxt hydrating').to.equal(false)
    })
  }

  it('keeps the typed email and offers a way out when the address is taken', () => {
    cy.intercept('POST', SIGNUP, {
      statusCode: 400,
      body: { code: 400, error_code: 'user_already_exists', msg: 'User already registered' },
    }).as('signup')

    visitSignup()
    cy.get('#email').type('owner@example.test')
    cy.get('#password').type('valencia2026')
    cy.contains('button', 'Create account').click()
    cy.wait('@signup')

    // The message names the problem and links out of it, rather than echoing
    // GoTrue's own wording.
    cy.get('#email-error').should('be.visible').and('contain', 'already has a QuiroFlow account')
    cy.get('#email-error').find('a').should('have.attr', 'href', '/login')

    // Retyping an address you already typed is the thing that makes this
    // error infuriating, so the value stays and focus returns to it.
    cy.get('#email').should('have.value', 'owner@example.test')
    cy.get('#email').should('have.focus').and('have.attr', 'aria-invalid', 'true')
    cy.get('#email').should('have.attr', 'aria-describedby', 'email-error')
  })

  it('owns the wait in the button and refuses a second submit', () => {
    cy.intercept('POST', SIGNUP, (req) => {
      // Long enough that the assertions below run while it is still in flight.
      req.reply({ delay: 4000, statusCode: 400, body: { code: 400, msg: 'never mind' } })
    }).as('slowSignup')

    visitSignup()
    cy.get('#email').type(`states-${Date.now()}@example.test`)
    cy.get('#password').type('valencia2026')
    cy.contains('button', 'Create account').click()

    cy.contains('button', 'Creating account…')
      .should('be.disabled')
      .and('have.attr', 'aria-busy', 'true')

    // Readonly rather than disabled: the values stay readable and the fields
    // stay in the tab order while the request is out.
    cy.get('#email').should('have.attr', 'readonly')
    cy.get('#password').should('have.attr', 'readonly')

    // A second click cannot start a second signup.
    cy.contains('button', 'Creating account…').click({ force: true })
    cy.get('@slowSignup.all').should('have.length', 1)
  })

  it('shows and hides the password without losing what was typed', () => {
    visitSignup()
    cy.get('#password').type('valencia2026')
    cy.get('#password').should('have.attr', 'type', 'password')

    cy.contains('button', 'Show').click()
    cy.get('#password').should('have.attr', 'type', 'text').and('have.value', 'valencia2026')
    cy.contains('button', 'Hide').should('have.attr', 'aria-pressed', 'true')

    cy.contains('button', 'Hide').click()
    cy.get('#password').should('have.attr', 'type', 'password').and('have.value', 'valencia2026')
  })

  // The form is novalidate. Left to GoTrue, an empty address came back as
  // "Anonymous sign-ins are disabled" -- true, and meaningless to a clinic.
  it('says what is missing before anything is sent', () => {
    cy.intercept('POST', SIGNUP, cy.spy().as('signupSent'))
    visitSignup()

    cy.contains('button', 'Create account').click()
    cy.get('#email-error').should('contain', 'Enter your email address')
    cy.get('#email').should('have.focus').and('have.attr', 'aria-invalid', 'true')
    cy.get('#password-error').should('contain', 'Choose a password')

    cy.get('#email').type('owner@example')
    cy.get('#password').type('valencia2026')
    cy.contains('button', 'Create account').click()
    cy.get('#email-error').should('contain', 'doesn’t look like an email address')
    cy.get('#password-error').should('not.exist')
    cy.get('@signupSent').should('not.have.been.called')
  })

  // Throwaway inboxes are refused before an auth user exists. Not stubbed:
  // yopmail.com is on the always-refused list, so the real route answers it
  // even when the live lists cannot be reached.
  it('refuses a temporary email address before creating the account', () => {
    cy.intercept('POST', SIGNUP, cy.spy().as('signupSent'))
    cy.intercept('POST', '**/api/signup/check-email').as('check')
    visitSignup()

    cy.get('#email').type('someone@yopmail.com')
    cy.get('#password').type('valencia2026')
    cy.contains('button', 'Create account').click()
    cy.wait('@check').its('response.body').should('deep.equal', { disposable: true })

    cy.get('#email-error').should('contain', 'Temporary email addresses can’t be used')
    cy.get('#email').should('have.focus').and('have.value', 'someone@yopmail.com')
    cy.get('@signupSent').should('not.have.been.called')
  })
})
