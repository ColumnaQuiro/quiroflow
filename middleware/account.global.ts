import { isDevPortalHost, parseDevPortalPath } from '~/utils/devPortal'

export default defineNuxtRouteMiddleware(async (to) => {
  // The developer portal (developers.quiroflow.com, and the same pages under
  // /developers on the app host) is public documentation -- it has to render
  // for someone with no QuiroFlow account, so it's checked before anything
  // that assumes a session. Its bare-slug aliases are listed too because on
  // the docs subdomain those are the real URLs, and so are their Spanish
  // copies under /es; see utils/devPortal.ts.
  const isPortalPath = to.path.startsWith('/developers') || !!parseDevPortalPath(to.path)
  if (isPortalPath) return

  // The docs subdomain's root. It can't render the intro page in place --
  // "/" already belongs to the app's sign-in entry point -- so it redirects
  // to the first page instead, which is also the honest URL for it. /es and
  // anything unknown under it goes to the Spanish one.
  const requestUrl = useRequestURL()
  if (isDevPortalHost(requestUrl.hostname)) {
    return navigateTo(/^\/es(\/|$)/.test(to.path) ? '/es/introduction' : '/introduction', { replace: true })
  }

  // A clinic's booking subdomain (<slug>.<appDomain>) should only ever show
  // its booking page, regardless of what path was requested -- checked
  // first so it wins even for a staff user who happens to land here.
  // appDomain is the app's own host (app.quiroflow.com) -- quiroflow.com's
  // bare apex is a separate marketing site, not this app, so it's not
  // handled here at all.
  const appDomain = useRuntimeConfig().public.appDomain
  if (appDomain && !to.path.startsWith('/book/')) {
    const host = requestUrl.hostname.toLowerCase()
    if (host !== appDomain && host.endsWith(`.${appDomain}`)) {
      const slug = host.slice(0, host.length - appDomain.length - 1)
      if (slug && !slug.includes('.')) {
        // The query goes along: <slug>.app.quiroflow.com/?practitioner=… is a
        // practitioner's own booking link (utils/bookingLink.ts), and campaign
        // params on it are the attribution the page records.
        return navigateTo({ path: `/book/${slug}`, query: to.query }, { replace: true })
      }
    }
  }

  if (to.path.startsWith('/portal')) return
  if (to.path.startsWith('/join')) return
  if (to.path.startsWith('/book')) return
  if (to.path.startsWith('/doc/')) return
  // Unsubscribing from a clinic's marketing email: a patient's link, never
  // anything to do with a staff session that happens to be open.
  if (to.path.startsWith('/unsubscribe/')) return
  // A satisfaction survey link, answered with no login (pages/valorar).
  if (to.path.startsWith('/valorar/')) return
  // A patient's videoconsulta link (pages/v/[code].vue), opened with no login
  // -- and a signed-in phone must not be sent to its portal instead.
  if (/^\/v\/[^/]+$/.test(to.path)) return
  // An article sent to a patient without the app (pages/aprende), token-gated.
  if (to.path.startsWith('/aprende/')) return
  // A clinic's gift voucher page (pages/regalo), public like its booking page.
  if (to.path.startsWith('/regalo/')) return
  // A US clinic's text-message terms and privacy policy (pages/sms), public:
  // carriers' reviewers and patients read them with no login.
  if (to.path.startsWith('/sms/')) return
  // Stripe Checkout's return page for a patient paying from the app, and its
  // card page's return page for one saving a card.
  // GoCardless's direct-debit sign-up page returns to /direct-debit-done.
  if (to.path === '/payment-done' || to.path === '/card-saved' || to.path === '/direct-debit-done') return
  // A waitlist claim link and the photo-upload QR, both token-gated. A token
  // is required, so /waitlist and /waitlist/ (the staff page) still go
  // through the checks below. Without these, a phone that happens to be
  // signed in is sent wherever its session belongs -- a patient's portal
  // login to /portal, an account still owing its second factor to
  // /two-factor -- instead of the link it opened.
  if (/^\/(waitlist|photo-upload)\/[^/]+$/.test(to.path)) return
  // The front-desk check-in portal (pages/check-in), token-gated: the tablet
  // has no session, and must never be sent to a sign-in page.
  if (/^\/check-in\/[^/]+$/.test(to.path)) return

  const user = useSupabaseUser()
  if (!user.value) return

  // Every composable this middleware needs is resolved HERE, before the
  // first await, and never after one. On the server an await drops Vue's
  // injection context (Nuxt's transform restores only its own app context),
  // so a store resolved after it can't inject this request's Pinia and falls
  // back to Pinia's module-global "active" instance -- whichever request set
  // it last. Under concurrent SSR that was another clinic's store: this
  // request loaded its own account into it, the other request rendered it,
  // and this one rendered empty. When the other request had already finished,
  // the global was unset instead and the page 500ed with "getActivePinia()
  // was called but there was no active Pinia". tests/unit/ssr-context.test.ts
  // fails on a use*() call after an await in here.
  const store = useAccountStore()
  const supabase = useSupabaseClient()

  // useSupabaseUser() is not the session. @nuxtjs/supabase fills it from
  // getClaims() calls it never cancels, so one that resolves after signOut()
  // writes the old claims straight back. Trusted here, that sent "Sign out"
  // into a loop with no exit: no team member under an anonymous client, so
  // /onboarding; no session, so the module's own redirect back to /login; and
  // round again, forever, while the page sat on an emptied /dashboard. The
  // browser's own session is the answer (a storage read, no request). The
  // server's ref is built from this request's cookies, so it cannot lag.
  if (import.meta.client) {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) {
      user.value = null
      return
    }
  }

  // Two-factor goes before anything that reads the account. Until the code
  // is in, the database returns nothing for this person -- and "no
  // team_members row" below means "send them to onboarding to create a new
  // clinic", which is the one place a staff member must never be sent.
  //
  // The gate comes with the bootstrap (get_my_bootstrap returns
  // {two_factor} and nothing else while a factor is owed), so this is one
  // request where it used to be two in a row. While the factor is owed the
  // store leaves `loaded` false, so every navigation asks again until the
  // code is in; once the person is through, a loaded store answers every
  // later navigation with no request at all.
  if (!store.loaded) {
    await store.load()
    // Not "no clinic": nothing was read. The error page, with its «Try again»,
    // on the address they asked for -- never /onboarding.
    if (store.loadFailed) throw createError({ statusCode: 503, statusMessage: 'Account could not be loaded', fatal: true })
  }
  const twoFactor = store.twoFactorGate ?? 'ok'
  if (twoFactor !== 'ok') {
    if (to.path === '/two-factor') return
    // Where they were going comes along, so a password-reset link still
    // lands on /reset-password once the code is in.
    const next = ['/', '/login', '/signup'].includes(to.path) ? undefined : to.fullPath
    return navigateTo({ path: '/two-factor', query: next ? { next } : {} })
  }
  if (to.path === '/two-factor') return

  let hasAccount = !!store.teamMember

  // A team member invite was accepted mid-signup (email confirmation breaks
  // the query-string chain), so pick up the pending token here instead.
  //
  // If accepting it fails, the person goes to /join, which says why and keeps
  // the token for another try. This used to throw the token away and fall
  // through to the onboarding redirect below -- so a colleague whose invite
  // was refused (the practice had no free seat, say) was silently asked to
  // create a clinic of their own, and anyone who did ended up in a second,
  // separate account while the owner wondered why nobody had joined.
  if (!hasAccount && import.meta.client) {
    const token = localStorage.getItem('pending_invite_token')
    if (token) {
      const { error } = await supabase.rpc('accept_invite', { p_token: token })
      if (error) return navigateTo('/join')
      localStorage.removeItem('pending_invite_token')
      // The rest of the imported appointments the invite brings (accept_invite
      // links only the first batch). Not awaited: it can take a while for a
      // name with years of history, and they are in the clinic already. Each
      // batch commits on its own; whatever a closed tab leaves behind shows
      // under Settings -> Team -> imported names. See pages/join.vue.
      void linkInvitedAppointments(supabase).then((linkError) => {
        if (linkError) console.error('Linking invited appointments:', linkError)
      })
      store.reset()
      await store.load()
      hasAccount = !!store.teamMember
    }
  }

  // Somebody with no clinic account is sent to set one up -- unless they are
  // a patient, who belongs on the portal. A patient who signed up in the app
  // and opened the confirmation link here was offered "create your clinic".
  // /onboarding stays reachable on purpose for anyone who asks for it.
  if (!hasAccount && to.path !== '/onboarding') {
    const meta = user.value.user_metadata as { signup_intent?: string } | undefined
    let isPatient = meta?.signup_intent === 'portal'
    if (!isPatient) {
      const { data: own } = await supabase.from('patients').select('id').eq('user_id', user.value.sub).limit(1)
      isPatient = !!own?.length
    }
    return navigateTo(isPatient ? '/portal' : '/onboarding')
  }
  // An account that bought only Blind Spot has no dashboard: its home is the
  // list of tests, and anything outside that product sends it there rather
  // than to /dashboard?denied=1, which it could not open either.
  const addingLogin = to.path === '/login' && to.query.add !== undefined
  if (hasAccount && store.isBlindSpotOnly) {
    if (addingLogin) return
    if (['/onboarding', '/login', '/signup', '/', '/dashboard'].includes(to.path) || !isRouteAllowed(store, to.path)) {
      return to.path === '/blind-spot' ? undefined : navigateTo('/blind-spot')
    }
    return
  }
  if (hasAccount && ['/onboarding', '/login', '/signup', '/'].includes(to.path)) {
    // "Add another account" (composables/useSavedLogins.ts): the one place a
    // signed-in person is meant to see the sign-in form.
    if (addingLogin) return
    return navigateTo('/dashboard')
  }

  // A report this role cannot open says why, on the reports' own page, rather
  // than dropping the person on the dashboard (pages/reports/no-access.vue).
  if (hasAccount && to.path.startsWith('/reports/') && to.path !== '/reports/no-access' && !isRouteAllowed(store, to.path) && isRouteAllowed(store, '/reports/no-access')) {
    return navigateTo({ path: '/reports/no-access', query: { report: to.path } })
  }

  // Guard against a redirect loop if a role also can't see the Dashboard itself.
  if (hasAccount && to.path !== '/dashboard' && !isRouteAllowed(store, to.path)) {
    return navigateTo('/dashboard?denied=1')
  }
})
