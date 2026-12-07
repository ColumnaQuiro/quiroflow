// At 200% zoom (720x450) the rows above the Inbox list -- trial banner, top
// bar, title, notifications banner, search, tabs, chips -- took ~330 of 450px
// and left one and a half conversations. The banners can be put away and
// stay away (the notifications one is now a single line at the foot of the
// list), and over the list there is one row of two pills: every other filter
// is under the funnel beside the search, which says what is on.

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

  it('hides the trial banner for a day, but not in the last three days', () => {
    cy.seedStaffAccount().then((account) => {
      cy.task('db:updateRows', { table: 'subscriptions', match: { account_id: account.accountId }, values: { status: 'trialing', trial_ends_at: daysFromNow(10) } })
      cy.login(account.email, account.password)
      cy.visit('/dashboard')
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=trial-banner]').should('contain.text', '10 days left in your trial')
      cy.get('[data-cy=trial-banner-hide]').click()
      cy.get('[data-cy=trial-banner]').should('not.exist')
      cy.reload()
      cy.get('[data-cy=sidebar]').should('have.attr', 'data-ready', 'true')
      cy.get('[data-cy=trial-banner]').should('not.exist')

      // Near the end it comes back, with nothing to put it away.
      cy.task('db:updateRows', { table: 'subscriptions', match: { account_id: account.accountId }, values: { trial_ends_at: daysFromNow(2) } })
      cy.reload()
      cy.get('[data-cy=trial-banner]').should('contain.text', '2 days left in your trial')
      cy.get('[data-cy=trial-banner-hide]').should('not.exist')
    })
  })
})
