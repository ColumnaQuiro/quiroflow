// Below lg the staff app is navigated from a bar at the bottom
// (components/AppBottomNav.vue) rather than a sidebar behind a hamburger:
// four pages under the thumb, the rest one tap into "More", and the clinic
// switcher and appearance moved to where a phone can reach them.

describe('Navigation on a phone', () => {
  beforeEach(() => {
    cy.viewport(390, 844)
  })

  it('puts four pages in the bar, the rest in More, and nothing behind a hamburger', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/practitioner')

      cy.get('[data-cy=sidebar]').should('not.be.visible')
      cy.get('[data-cy=open-sidebar]').should('not.exist')
      cy.get('[data-cy=topbar-clinic]').should('be.visible')

      cy.get('[data-cy=bottom-nav]').should('be.visible')
      cy.get('[data-cy=bottom-nav-tab]').should('have.length', 4)
      cy.get('[data-cy=bottom-nav-tab]').then(($tabs) => {
        expect([...$tabs].map((el) => el.getAttribute('data-to'))).to.deep.equal(['/practitioner', '/calendar', '/patients', '/inbox'])
      })
      cy.get('[data-cy=bottom-nav-tab][data-to="/practitioner"]').should('have.attr', 'aria-current', 'page')

      // A tab is a page.
      cy.get('[data-cy=bottom-nav-tab][data-to="/calendar"]').click()
      cy.location('pathname').should('eq', '/calendar')
      cy.get('[data-cy=bottom-nav-tab][data-to="/calendar"]').should('have.attr', 'aria-current', 'page')

      // Everything else is in More, grouped as the sidebar groups it, and
      // More is the current tab while one of its pages is open.
      cy.get('[data-cy=bottom-nav-more]').click()
      cy.get('[data-cy=more-sheet]').should('be.visible')
      cy.get('[data-cy=more-item][data-to="/practitioner"]').should('not.exist')
      cy.get('[data-cy=more-item][data-to="/billing"]').should('be.visible').click()
      cy.location('pathname').should('eq', '/billing')
      cy.get('[data-cy=more-sheet]').should('not.exist')
      cy.get('[data-cy=bottom-nav-more]').should('have.attr', 'aria-current', 'page')

      // Settings lives in More too, and the sheet closes on Escape.
      cy.get('[data-cy=bottom-nav-more]').click()
      cy.get('[data-cy=more-settings]').should('be.visible')
      cy.get('body').type('{esc}')
      cy.get('[data-cy=more-sheet]').should('not.exist')

      // Nothing on the page is wider than the phone.
      cy.document().its('documentElement.scrollWidth').should('be.at.most', 390)
    })
  })

  it('moves the theme into the account menu, and puts the sidebar back on a laptop', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      // Hydrated: a click on the server-rendered trigger before then is lost.
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-ready', 'true')

      cy.get('[data-cy=theme-toggle]').should('not.be.visible')
      cy.get('[data-testid=account-menu-trigger]').click()
      cy.get('[data-cy=account-menu-theme]').should('be.visible')
      cy.get('[data-cy=account-theme-dark]').click()
      cy.get('html').should('have.attr', 'data-theme', 'dark')
      cy.get('[data-cy=account-theme-light]').click()
      cy.get('html').should('have.attr', 'data-theme', 'light')

      cy.viewport(1280, 800)
      cy.get('[data-cy=bottom-nav]').should('not.be.visible')
      cy.get('[data-cy=sidebar]').should('be.visible')
      cy.get('[data-cy=theme-toggle]').should('be.visible')
      cy.get('[data-cy=topbar-clinic]').should('not.be.visible')
    })
  })
})
