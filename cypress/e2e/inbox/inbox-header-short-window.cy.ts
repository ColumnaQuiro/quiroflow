// At 200% zoom (720x450) the rows above the Inbox list -- trial banner, top
// bar, title, notifications banner, search, tabs, chips -- took ~330 of 450px
// and left one and a half conversations. The trial is now a line inside the
// top bar rather than a row of its own, the notifications banner can be put
// away and stays away (it is a single line at the foot of the list), and over
// the list there is one row of two pills: every other filter is under the
// funnel beside the search, which says what is on.

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

describe('Inbox header on a short window', () => {
  it('keeps two pills over the list and the rest under a funnel that names what is on', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName: 'Ana', lastName: 'Corta' }).then((p) =>
        cy.task('db:createWhatsappMessage', { accountId: account.accountId, patientId: p.id, phoneNumber: '+34600000011', direction: 'inbound', bodyPreview: 'Hola', createdAt: minutesAgo(5) }),
      )
      cy.viewport(720, 450)
      cy.login(account.email, account.password)
      cy.visit('/inbox')
      cy.get('[data-cy=inbox-row]').should('have.length', 1)

      cy.get('[data-cy=inbox-filter-needs-reply]').should('be.visible').and('have.attr', 'aria-pressed', 'true')
      cy.get('[data-cy=inbox-filter-all]').should('be.visible')
      // The default is not counted as a filter: it is the pill that is on.
      cy.get('[data-cy=inbox-filters]').should('be.visible').and('have.attr', 'aria-label', 'Filters, archived and snoozed')
      cy.get('[data-cy=inbox-filters-count]').should('not.exist')

      cy.openInboxFilters()
      cy.get('[data-cy=inbox-filter-unread]').click()
      cy.get('[data-cy=inbox-filters-menu]').should('not.exist')
      cy.openInboxFilters()
      cy.get('[data-cy=inbox-filter-unassigned]').click()
      cy.get('[data-cy=inbox-filters-count]').should('have.text', '2')
      cy.get('[data-cy=inbox-filters]').should('have.attr', 'aria-label', 'Filters, archived and snoozed: Unassigned, Unread')

      cy.openInboxFilters()
      cy.get('[data-cy=inbox-filters-clear]').click()
      cy.get('[data-cy=inbox-filters-count]').should('not.exist')
      cy.get('[data-cy=inbox-row]').should('have.length', 1)
    })
  })

  it('remembers "Not now" on the notifications banner', () => {
    cy.seedStaffAccount().then((account) => {
      cy.login(account.email, account.password)
      // Electron answers for itself otherwise; the banner is for a browser
      // that has not been asked yet.
      const notAskedYet = { onBeforeLoad: (win: Window & typeof globalThis) => Object.defineProperty(win.Notification, 'permission', { get: () => 'default' }) }
      cy.visit('/inbox', notAskedYet)
      cy.get('[data-cy=inbox-list]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=push-banner]').should('be.visible')
      // Drawn only once the page is running, so a plain click is a hydrated one.
      cy.get('[data-cy=push-not-now]').click()
      cy.get('[data-cy=push-banner]').should('not.exist')

      cy.visit('/inbox', notAskedYet)
      cy.get('[data-cy=inbox-list]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=push-banner]').should('not.exist')
    })
  })

  it('keeps the trial to a line in the top bar, with its end date and nothing to put away', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'subscriptions', match: { account_id: account.accountId }, values: { status: 'trialing', trial_ends_at: daysFromNow(10) } })
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=top-bar-search]').parent().find('[data-cy=trial-banner]').contains(/Free trial until .+ · 10 days left/).should('be.visible')
      cy.get('[data-cy=trial-banner]').contains('a', 'Add a card').should('have.attr', 'href', '/subscription')
      cy.get('[data-cy=trial-banner-hide]').should('not.exist')

      // Near the end it says so in ink, with the same link.
      cy.task('db:updateRows', { table: 'subscriptions', match: { account_id: account.accountId }, values: { trial_ends_at: daysFromNow(2) } })
      cy.reload()
      cy.get('[data-cy=trial-banner]').contains('2 days left in your trial').should('be.visible')
      cy.get('[data-cy=trial-banner]').contains('a', 'Add a card').should('be.visible')

      // On a phone, the count and the link.
      cy.viewport(375, 700)
      cy.get('[data-cy=trial-banner]').contains(/^2 days$/).should('be.visible')
      cy.get('[data-cy=trial-banner]').contains('a', 'Add a card').should('be.visible')
    })
  })
})
