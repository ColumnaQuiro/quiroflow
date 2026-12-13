// Changing between accounts kept on this browser (composables/useSavedLogins.ts):
// one person with two logins goes from one to the other from the account
// menu, with no password in between, and signing out of one leaves the other
// a click away on the sign-in page.
describe('Changing account', () => {
  function dashboardOf(ownerName: string) {
    cy.location('pathname', { timeout: 20000 }).should('eq', '/dashboard')
    cy.get('[data-testid=account-menu-trigger]', { timeout: 20000 }).should('contain', ownerName)
    // Enabled once the person's saved layout has loaded, which waits for the account.
    cy.get('[data-cy=dashboard-choose]', { timeout: 20000 }).should('not.be.disabled')
  }

  function openMenu(selector: string) {
    cy.clickUntil('[data-testid="account-menu-trigger"]', selector)
  }

  it('adds a second account, changes between the two, and keeps the other after signing out', () => {
    cy.seedStaffAccount({ ownerName: 'Ana Primera', accountName: 'Clinica Primera' }).then((first) => {
      cy.seedStaffAccount({ ownerName: 'Berta Segunda', accountName: 'Clinica Segunda' }).then((second) => {
        cy.visit('/login')
        cy.get('#email').type(first.email)
        cy.get('#password').type(first.password)
        cy.contains('button', 'Sign in').click()
        dashboardOf('Ana Primera')

        // Nothing is kept until somebody asks for it.
        openMenu('[data-cy=account-menu-add-login]')
        cy.get('[data-cy=account-menu-switch]').should('not.exist')
        cy.get('[data-cy=account-menu-add-login]').click()

        // Signed in, and on the sign-in form all the same.
        cy.location('pathname', { timeout: 15000 }).should('eq', '/login')
        cy.contains('h1', 'Add another account').should('be.visible')
        cy.get('#email').type(second.email)
        cy.get('#password').type(second.password)
        cy.contains('button', 'Sign in').click()
        dashboardOf('Berta Segunda')

        // Back to the first with one click and no password.
        openMenu('[data-cy=account-menu-switch]')
        cy.get('[data-cy=account-menu-switch]').should('have.length', 1).and('contain', 'Clinica Primera').click()
        dashboardOf('Ana Primera')

        // And to the second again: the tokens put away on the way out work.
        openMenu('[data-cy=account-menu-switch]')
        cy.get('[data-cy=account-menu-switch]').should('contain', 'Clinica Segunda').click()
        dashboardOf('Berta Segunda')

        // Signing out takes this login off the browser and leaves the other.
        cy.logout()
        cy.location('pathname', { timeout: 15000 }).should('eq', '/login')
        cy.get('[data-cy=saved-login]', { timeout: 15000 }).should('have.length', 1).and('contain', 'Clinica Primera').click()
        dashboardOf('Ana Primera')
        openMenu('[data-cy=account-menu-add-login]')
        cy.get('[data-cy=account-menu-switch]').should('not.exist')
      })
    })
  })

  it('asks for the password again when a kept login is no longer accepted', () => {
    cy.seedStaffAccount({ ownerName: 'Ana Primera' }).then((account) => {
      cy.login(account.email, account.password)
      // A login this browser kept whose session has since been ended.
      cy.visit('/dashboard', {
        onBeforeLoad(win) {
          win.localStorage.setItem(
            'quiroflow-saved-logins',
            JSON.stringify([
              {
                userId: '00000000-0000-4000-8000-000000000001',
                email: 'otra@example.test',
                name: 'Otra Persona',
                clinic: 'Clinica Cerrada',
                tokens: { access_token: 'not.a.token', refresh_token: 'not-a-token' },
                usedAt: new Date().toISOString(),
              },
            ]),
          )
        },
      })
      dashboardOf('Ana Primera')
      openMenu('[data-cy=account-menu-switch]')
      cy.contains('[data-cy=account-menu-switch]', 'Clinica Cerrada').click()

      // The form, with the address filled in, and the row saying why.
      cy.location('pathname', { timeout: 15000 }).should('eq', '/login')
      cy.get('#email', { timeout: 15000 }).should('have.value', 'otra@example.test')
      cy.contains('[data-cy=saved-login]', 'Sign in again').should('be.visible')

      // The account in use is still signed in.
      cy.visit('/dashboard')
      dashboardOf('Ana Primera')
    })
  })
})
