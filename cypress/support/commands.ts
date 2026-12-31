/// <reference types="cypress" />

export interface StaffAccount {
  email: string
  password: string
  userId: string
  accountId: string
  accountSlug: string
  accountName: string
  clinicId: string
  teamMemberId: string
  roles: { id: string; name: string }[]
}

/**
 * Signs in through the app's own Supabase client rather than the login form.
 *
 * The form route cost two full SSR loads of /dashboard per call -- the
 * redirect after submit, then the same page again to validate the session --
 * before the test had visited the page it was actually about. At 200+ calls
 * across the suite, most for a freshly created user so cy.session's cache
 * never hits, that was minutes of every CI run spent rendering a dashboard
 * no spec looked at. auth/login.cy.ts is what tests the form itself.
 *
 * The client is the one /login uses (pages/login.vue calls exactly this), so
 * the cookies come out named and encoded exactly as a real sign-in writes
 * them. Minting them in Node instead would mean guessing the cookie name,
 * which @nuxtjs/supabase derives from the Supabase URL at BUILD time -- and CI
 * builds with no URL at all.
 *
 * Note: cy.session() always leaves the browser on a blank page afterward --
 * always cy.visit() next.
 */
Cypress.Commands.add('login', (email: string, password: string) => {
  cy.session(
    [email, password],
    () => {
      cy.visit('/login')
      // Hydrated, i.e. the Nuxt app and its plugins exist on the page.
      cy.get('#__nuxt')
        .should(($root) => {
          expect(($root[0] as any).__vue_app__?.$nuxt?.$supabase?.client, 'Nuxt Supabase client').to.exist
        })
        .then(async ($root) => {
          const { client } = ($root[0] as any).__vue_app__.$nuxt.$supabase
          const { error } = await client.auth.signInWithPassword({ email, password })
          if (error) throw new Error(`cy.login(${email}) failed: ${error.message}`)
        })
    },
    {
      validate() {
        cy.getCookies().should((cookies) => {
          expect(cookies.some((c) => c.name.includes('auth-token')), 'Supabase auth cookie').to.equal(true)
        })
      },
    },
  )
})

Cypress.Commands.add('portalLogin', (email: string, password: string, clinicCode: string) => {
  cy.session(
    ['portal', email, password, clinicCode],
    () => {
      cy.visit('/portal/login')
      // The clinic code is what scopes claim_patient_profile() to one
      // practice -- see composables/useClinicCode.ts.
      cy.get('#clinic-code').type(clinicCode)
      cy.get('#email').type(email)
      cy.get('#password').type(password)
      cy.contains('button', 'Sign in').click()
      cy.location('pathname', { timeout: 15000 }).should('eq', '/portal')
    },
  )
})

/**
 * Nuxt SSR pages render their full HTML (including button text) before Vue
 * hydrates and attaches click handlers. A click that lands in that window is
 * a silent no-op -- the element exists but nothing is listening yet. Rather
 * than a blind wait, this retries the click until `untilSelector` appears,
 * which self-heals regardless of how long hydration actually takes.
 *
 * A click that DID land is given up to a second to show its result before it
 * counts as a no-op. Checking the instant after the click, as this used to,
 * misread anything that mounts a beat later -- a Lazy* panel whose chunk is
 * still downloading -- as a dead click, and clicked again. By then the panel
 * was open over the button, and the second click failed as "covered by
 * another element". That made "+ New Appointment" in
 * deleted-visits-are-not-booked flaky on CI: retried on #826, #828-#830, and
 * failed all three attempts once.
 */
function appearsWithin(selector: string, polls: number): Cypress.Chainable<boolean> {
  return cy.get('body', { log: false }).then(($body) => {
    if ($body.find(selector).length > 0) return cy.wrap(true, { log: false })
    if (polls <= 0) return cy.wrap(false, { log: false })
    return cy.wait(100, { log: false }).then(() => appearsWithin(selector, polls - 1))
  }) as unknown as Cypress.Chainable<boolean>
}

Cypress.Commands.add('clickUntil', (clickSelector: string, untilSelector: string, attempt = 0) => {
  cy.get(clickSelector).click()
  appearsWithin(untilSelector, 10).then((appeared) => {
    if (appeared) return
    if (attempt >= 10) throw new Error(`clickUntil: "${untilSelector}" never appeared after clicking "${clickSelector}"`)
    cy.clickUntil(clickSelector, untilSelector, attempt + 1)
  })
})

// The Inbox opens on "Needs reply": threads where they wrote last, or unread.
// A spec about a thread the clinic answered last picks "All" first, the way a
// person would, with the same hydration retry as clickUntil.
Cypress.Commands.add('showAllConversations', () => {
  cy.clickUntil('[data-cy=inbox-filter-all]', '[data-cy=inbox-filter-needs-reply][aria-pressed=false]')
})

// Everything in the Inbox that narrows the list, besides the two pills, sits
// under the funnel beside the search; picking one closes it again.
Cypress.Commands.add('openInboxFilters', () => {
  cy.clickUntil('[data-cy=inbox-filters]', '[data-cy=inbox-filters-menu]')
})

// The public booking page speaks the visitor's browser language -- Spanish,
// English or French, Spanish when it is none of them -- and CI's Chrome is
// English. Every booking spec was written against the Spanish page the
// clinics' patients see, so a visit to /book/ is made by a Spanish browser
// unless the spec says otherwise with an Accept-Language header of its own
// (cypress/e2e/public-booking/booking-languages.cy.ts). A browser states its
// language twice, in the header the server renders by and in
// navigator.languages, which the page reads once it is running; both are set.
Cypress.Commands.overwrite('visit', (originalFn: any, url: any, options?: any) => {
  const path = typeof url === 'string' ? url : String(url?.url ?? '')
  const headers = { ...(options?.headers ?? {}) }
  const ownLanguage = Object.keys(headers).some((h) => h.toLowerCase() === 'accept-language')
  if (!/^(https?:\/\/[^/]+)?\/book\//.test(path) || ownLanguage) return originalFn(url, options)
  const tags = ['es-ES', 'es']
  return originalFn(url, {
    ...options,
    headers: { ...headers, 'Accept-Language': tags.join(',') },
    onBeforeLoad(win: Window) {
      // Configurable, so a spec's own onBeforeLoad can still say otherwise.
      Object.defineProperty(win.navigator, 'languages', { value: tags, configurable: true })
      options?.onBeforeLoad?.(win)
    },
  })
})

Cypress.Commands.add('logout', () => {
  cy.clickUntil('[data-testid="account-menu-trigger"]', 'button:contains("Sign out")')
  cy.contains('button', /sign out/i).click()
})

Cypress.Commands.add('seedStaffAccount', (overrides: Partial<{
  email: string
  password: string
  accountName: string
  clinicName: string
  ownerName: string
  comped: boolean
}> = {}) => {
  const stamp = Date.now() + '-' + Math.floor(Math.random() * 100000)
  const payload = {
    email: overrides.email ?? `owner-${stamp}@example.test`,
    password: overrides.password ?? 'Test1234!',
    accountName: overrides.accountName ?? `Test Clinic ${stamp}`,
    clinicName: overrides.clinicName ?? 'Main Location',
    ownerName: overrides.ownerName ?? 'Test Owner',
  }
  // Seeded accounts get the Growth add-on. Every /api/growth/* route now
  // checks the entitlement server-side, so without this every Growth spec
  // would 402 -- and a suite that has to opt in to the product it is testing
  // is one bad default away from testing nothing. Specs that care about NOT
  // having it turn it off explicitly with db:setGrowthAddon.
  //
  // A seeded account is a free trial, and a free trial cannot take its data
  // out: no exports, no public API, no AI assistant (dataExportBlocked in
  // utils/billing.ts). A spec that exercises one of those asks for
  // `{ comped: true }`, which is what lifts it in production too; a spec that
  // then needs the account NOT to have something sets comped back to false
  // alongside the status it wants.
  return cy.task<StaffAccount>('db:createStaffAccount', payload).then((account) => {
    return cy
      .task('db:setGrowthAddon', { accountId: account.accountId, enabled: true })
      .then(() => (overrides.comped ? cy.task('db:setComped', { accountId: account.accountId, comped: true }) : null))
      .then(() => account)
  })
})

Cypress.Commands.add('setComped', (accountId: string, comped: boolean) => {
  return cy.task('db:setComped', { accountId, comped })
})

Cypress.Commands.add('setSubscriptionStatus', (accountId: string, status: 'trialing' | 'active' | 'past_due' | 'locked' | 'canceled') => {
  return cy.task('db:setSubscriptionStatus', { accountId, status })
})

Cypress.Commands.add('setExtraProfessionals', (accountId: string, extraProfessionals: number) => {
  return cy.task('db:setExtraProfessionals', { accountId, extraProfessionals })
})

// A phone or an iPad, as far as CSS can tell: `(pointer: coarse)`, which is
// what the site's `touch:` variant sizes 44px targets by. A narrow viewport
// alone is still a mouse, so a spec asserting a touch target has to ask for
// this. Chrome's touch emulation is what flips the media query; the command
// checks it did rather than trusting it. Pass false to switch it back off.
// Dinero › Bonos: choose the bono to sell. It was a native select until the
// clinic's order and search (components/patients/BonoPicker.vue); `name` is
// the bono's name, matched as text within its option. The card renders
// skeletons until its own fetch lands, hence the timeout a spec can raise.
Cypress.Commands.add('pickBonoToSell', (name: string, options: Partial<Cypress.Timeoutable> = {}) => {
  cy.get('[data-cy="bonos-sell"]', options).click()
  cy.contains('[data-cy="sell-package-option"]', name).click()
  cy.get('[data-cy="sell-package-chosen"]').should('contain', name)
})

// Cobrar (Dinero), open: another amount than what the receipt owes.
Cypress.Commands.add('chargeAmount', (amount: string) => {
  cy.get('[data-cy="charge-amount-open"]').click()
  cy.get('[data-cy="charge-amount"]').clear().type(amount)
})
// The saved card, the direct debit and the payment reminders (Dinero ›
// Cobrar › the last line of «Something else»).
Cypress.Commands.add('openHowTheyPay', () => {
  cy.get('[data-cy="charge-open"]', { timeout: 20000 }).click()
  // With nothing owed it is already there, and the click lands on a sentence.
  cy.get('[data-cy="charge-other"], [data-cy="charge-nothing-owed"]').first().click()
  cy.get('[data-cy="charge-card"]').click()
})
// What a line of the ledger can undo sits in the ⋯ of its open detail.
Cypress.Commands.add('ledgerRowAction', (label: string | RegExp) => {
  cy.get('[data-cy="ledger-row-detail"] [data-cy="ledger-row-actions"]').click()
  cy.contains('[role=menuitem]', label).click()
})

// A bono's actions sit behind its ⋯ (Dinero › Bonos). `name` picks the card
// when the patient has more than one.
Cypress.Commands.add('openBonoMenu', (name?: string) => {
  const card = name ? cy.contains('[data-cy="bono-card"]', name, { timeout: 20000 }) : cy.get('[data-cy="bono-card"]', { timeout: 20000 })
  card.find('[data-cy="bono-menu"]').should('have.length', 1).click()
})
Cypress.Commands.add('openLogSession', (name?: string) => {
  cy.openBonoMenu(name)
  cy.get('[data-cy="log-session-open"]').click()
})

Cypress.Commands.add('useTouchScreen', (enabled = true) => {
  cy.wrap(
    Cypress.automation('remote:debugger:protocol', {
      command: 'Emulation.setTouchEmulationEnabled',
      params: { enabled, maxTouchPoints: enabled ? 5 : 1 },
    }),
    { log: false },
  )
  cy.window({ log: false }).should((win) => {
    expect(win.matchMedia('(pointer: coarse)').matches, 'pointer: coarse').to.eq(enabled)
  })
})

// A click made by the browser, as a person's is, for what `.click()` cannot
// show. Cypress dispatches its clicks from a script, so Vue only renders once
// every listener has run; on a real one it renders between the button's own
// listener and the document's, and a "did they click outside?" check there can
// find the button already gone. Use it for a menu whose items swap its
// contents; `.click()` stays the default everywhere else.
// The coordinates are the runner's, where the page is a scaled-down iframe.
Cypress.Commands.add('trustedClick', { prevSubject: 'element' }, (subject) => {
  const el = subject[0] as HTMLElement
  const centre = () => {
    const box = el.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }
  // Nothing over it: the browser clicks whatever is really at that point.
  cy.wrap(subject, { log: false }).should(() => {
    const { x, y } = centre()
    expect(el.contains(el.ownerDocument.elementFromPoint(x, y)), 'nothing covers it').to.eq(true)
  })
  cy.window({ log: false }).then((win) => {
    let trusted: boolean | null = null
    win.addEventListener('click', (e) => { trusted = e.isTrusted && el.contains(e.target as Node) }, { capture: true, once: true })
    // Not win.frameElement: Cypress hides it from the page.
    const frame = [...window.parent.document.querySelectorAll('iframe')].find((f) => f.contentWindow === (win as Window))!
    const frameBox = frame.getBoundingClientRect()
    const scale = frameBox.width / frame.offsetWidth
    const { x, y } = centre()
    const mouse = (type: string, buttons: number) =>
      Cypress.automation('remote:debugger:protocol', {
        command: 'Input.dispatchMouseEvent',
        params: { type, x: frameBox.left + x * scale, y: frameBox.top + y * scale, button: 'left', buttons, clickCount: 1 },
      })
    cy.wrap(mouse('mousePressed', 1).then(() => mouse('mouseReleased', 0)), { log: false })
    cy.wrap(null, { log: false }).should(() => expect(trusted, 'a real click landed on it').to.eq(true))
  })
})

// The calendar's view (Día, Semana laboral, Semana) through the toolbar's
// view menu. It was a <select> until the toolbar went to two rows (6 Dec
// 2026), and seventy-odd specs picked the day view with it.
Cypress.Commands.add('calendarView', (view: 'day' | 'workweek' | 'week', options: Partial<Cypress.Timeoutable> = {}) => {
  cy.get('[data-cy=calendar-view]', options).click()
  cy.get(`[data-cy=calendar-view-${view}]`).click()
  cy.get(`[data-cy=calendar-view][data-view=${view}]`).should('exist')
})

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      /** A click made by the browser itself, for what `.click()` cannot show (see the command). */
      trustedClick(): Chainable<void>
      calendarView(view: 'day' | 'workweek' | 'week', options?: Partial<Cypress.Timeoutable>): Chainable<void>
      login(email: string, password: string): Chainable<void>
      portalLogin(email: string, password: string, clinicCode: string): Chainable<void>
      logout(): Chainable<void>
      clickUntil(clickSelector: string, untilSelector: string, attempt?: number): Chainable<void>
      showAllConversations(): Chainable<void>
      openInboxFilters(): Chainable<void>
      seedStaffAccount(
        overrides?: Partial<{
          email: string
          password: string
          accountName: string
          clinicName: string
          ownerName: string
          comped: boolean
        }>,
      ): Chainable<StaffAccount>
      setSubscriptionStatus(accountId: string, status: 'trialing' | 'active' | 'past_due' | 'locked' | 'canceled'): Chainable<void>
      setComped(accountId: string, comped: boolean): Chainable<void>
      setExtraProfessionals(accountId: string, extraProfessionals: number): Chainable<void>
      useTouchScreen(enabled?: boolean): Chainable<void>
      chargeAmount(amount: string): Chainable<void>
      openHowTheyPay(): Chainable<void>
      ledgerRowAction(label: string | RegExp): Chainable<void>
      pickBonoToSell(name: string, options?: Partial<Cypress.Timeoutable>): Chainable<void>
      openBonoMenu(name?: string): Chainable<void>
      openLogSession(name?: string): Chainable<void>
    }
  }
}
