// The Growth tier has two faces and the difference is the whole feature:
// an account without it sees the upgrade card over a blurred dashboard, one
// with it sees the dashboard itself. Both are driven here through the
// ?growth= preview flag that useGrowthTier() reads, which is also the only
// switch that exists until the tier gets a column of its own.
//
// scrollIntoView() before a visibility assertion is not optional padding:
// the page is taller than the scroller inside main, and main is
// overflow-hidden, so Cypress reports anything below the fold as hidden
// even though the scroller can reach it.

describe('Growth dashboard', () => {
  let account: { email: string; password: string; accountId: string }

  beforeEach(() => {
    cy.seedStaffAccount().then((seeded) => {
      account = seeded as typeof account
      cy.login(account.email, account.password)
    })
  })

  it('shows the upgrade state to an account without the tier', () => {
    cy.visit('/growth?growth=0')

    cy.contains('The AI receptionist books patients while you are adjusting').should('be.visible')
    cy.contains('a', 'Add Growth').should('have.attr', 'href', '/subscription')
    cy.contains('a', 'Talk to us').should('be.visible')

    // Prices come from the catalogue billing charges against, not from copy
    // on this card. It quoted 49/month and 39 annual ("save 20%") for a
    // week after the reprice made them 39 and 35, because it kept its own.
    cy.contains('Annual · save 10%').should('be.visible')
    cy.contains('420,00 € billed yearly').should('be.visible')
    cy.contains('No card required').should('not.exist')

    // The plan delta has to be honest about what the clinic already pays for.
    // The bundled column is Practice, the cheapest plan Growth is part of.
    cy.contains('What changes, and what does not').scrollIntoView().should('be.visible')
    cy.contains('th', 'Practice').should('contain', '99,00')
    cy.contains('th', 'Your plan + Growth').should('contain', '+39,00')
    cy.contains('You are on Clinic today').should('not.exist')
    cy.contains('td', 'Campaigns').scrollIntoView().should('be.visible')
    cy.contains('Already included in every plan').scrollIntoView().should('be.visible')

    // The dashboard behind the card is decoration, not content: it must not
    // be reachable by keyboard or read out as part of the page.
    cy.get('[data-test="growth-locked"] [inert]')
      .should('exist')
      .and('have.attr', 'aria-hidden', 'true')
  })

  it('shows the dashboard itself once the tier is on', () => {
    // Seeded, because the dashboard reads the clinic's own leads now. The
    // detail of what it computes lives in growth-dashboard-data.cy.ts; this
    // is the tier gate, so it only needs the screen to be the real one.
    cy.task('db:createLead', {
      accountId: account.accountId,
      fullName: 'Dashboard Lead',
      stage: 'converted',
      source: 'Meta Ads · Sciatica',
      estimatedValueCents: 100_500,
    })

    cy.visit('/growth?growth=1')

    cy.get('[data-test="growth-locked"]').should('not.exist')

    cy.contains('From lead to patient').should('be.visible')
    cy.get('[data-test="funnel-stage-converted"]').should('contain', '1')
    cy.contains('Revenue attributed').should('be.visible')

    cy.contains('By channel').scrollIntoView().should('be.visible')
    cy.contains('td', 'Meta Ads').scrollIntoView().should('be.visible')

    cy.contains('Worth a look').scrollIntoView().should('be.visible')
  })

  it('remembers the tier across navigation, so the flag is not needed on every link', () => {
    cy.visit('/growth?growth=1')
    cy.contains('From lead to patient').should('be.visible')

    cy.visit('/dashboard')
    cy.visit('/growth')
    cy.contains('From lead to patient').should('be.visible')
    cy.get('[data-test="growth-locked"]').should('not.exist')
  })

  it('is reachable from the sidebar, under its Growth group', () => {
    cy.visit('/dashboard')

    // A plain grey heading since the 7 Dec 2026 redesign: no tier badge.
    cy.get('[data-cy=nav-group-toggle-growth]').should('be.visible').and('contain.text', 'Growth')
    cy.get('nav').find('a[href="/growth"]').click()
    cy.location('pathname').should('eq', '/growth')
  })
})
