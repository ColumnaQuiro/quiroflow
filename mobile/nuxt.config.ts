import { fileURLToPath } from 'node:url'

// Not a Nuxt layer extending the main app -- that would pull in all of its
// 57 staff-desktop pages into this bundle. Instead this is its own small
// Nuxt project with its own pages/, wired to reuse the main app's
// components/composables/utils/stores by pointing at them directly, and its
// own Tailwind config that imports the shared design tokens.
const root = fileURLToPath(new URL('..', import.meta.url))

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  ssr: false, // runs inside a Capacitor WebView, not a Node server
  devtools: { enabled: false }, // its floating panel gets in the way of a phone-width layout
  app: {
    head: {
      // viewport-fit=cover lets content go edge-to-edge under the notch/home
      // indicator -- paired with safe-area padding in app.vue so it doesn't
      // collide with the status bar instead.
      //
      // maximum-scale=1, user-scalable=no: without this, WKWebView can
      // auto-zoom the page in response to certain focus/layout changes
      // (confirmed live via Safari Web Inspector -- visualViewport.scale
      // was stuck at ~1.14 after a sign-in transition, which is what made
      // right-aligned content clip past the visible edge) and doesn't
      // reliably reset the scale back to 1 afterwards. Locking the max
      // scale makes that whole bug class impossible rather than working
      // around one trigger for it.
      viewport: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
    },
  },
  runtimeConfig: {
    public: {
      // The app's own server routes (/api/**) don't exist inside the mobile
      // bundle -- it's a static Capacitor build with no Nitro server on
      // device, only the pages/assets themselves. useAuthedFetch.ts uses
      // this to turn every relative '/api/...' call into an absolute one
      // against the real deployment, since a relative fetch from a
      // capacitor://localhost origin was silently resolving nowhere.
      apiBase: 'https://app.quiroflow.com',
      // Crash and error reporting (plugins/00.sentry.client.ts), to the
      // Sentry project quiroflow-app. Read when the bundle is generated, so
      // NUXT_PUBLIC_SENTRY_DSN must be in the environment of `npm run
      // build`; blank sends nothing. The DSN only allows sending events, so
      // it is public by design, like the Supabase publishable key.
      sentryDsn: '',
      sentryEnvironment: 'production',
      // Tap to Pay on iPhone (composables/useTapToPay.ts). Off until Apple
      // grants the distribution entitlement: only the Debug build carries
      // the development one (ios/App/App/App.debug.entitlements), so a
      // Release build offering it would fail at the first card. For a test
      // build on an iPhone set NUXT_PUBLIC_TAP_TO_PAY_IPHONE=true and run
      // the Debug scheme.
      tapToPayIphone: false,
    },
  },
  // Source maps only for Sentry: hidden (no sourceMappingURL in the bundle),
  // uploaded and then deleted by scripts/sentry-sourcemaps.mjs. Without the
  // token there is nowhere to send them, so none are made.
  sourcemap: { client: process.env.SENTRY_AUTH_TOKEN ? 'hidden' : false },
  modules: ['@nuxtjs/tailwindcss', '@nuxtjs/supabase'],
  // Off, as it was under Nuxt 3, to match the web app (see nuxt.config.ts).
  typescript: { tsConfig: { compilerOptions: { noUncheckedIndexedAccess: false } } },
  // theme.css declares its fonts at /fonts/… (the repo's public/fonts/), and
  // inside the WebView that path is capacitor://localhost/fonts/…, served
  // from this build's own output. Listing the directory here has
  // `nuxt generate` copy the files into .output/public, so the app renders
  // the same face as the web instead of the system font the missing files
  // used to fall back to.
  nitro: { publicAssets: [{ baseURL: '/fonts', dir: `${root}/public/fonts` }] },
  // theme.css is what actually sets the --color-brand/--color-ink/etc custom
  // properties tailwind.config.ts's colors resolve through (rgb(var(--color-x))) --
  // without it every bg-brand/text-brand-text/border-line-control class
  // computes to an invalid rgb(var(--undefined)) value the browser silently
  // drops, rendering as plain black/white with no brand color at all.
  css: [`${root}/assets/css/theme.css`, `${root}/assets/css/motion.css`, '~/assets/css/main.css'],
  // The reports' charts: vue-chartjs draws with this app's chart.js, while
  // the shared utils/chartSetup.ts registers the scales from the file's own
  // place in the repo, which locally finds the ROOT node_modules' copy. Two
  // copies are two registries, and every chart threw '"linear" is not a
  // registered scale'. Deduping resolves both to this app's copy (the only
  // one a cloud build has anyway).
  vite: { resolve: { dedupe: ['chart.js', 'vue-chartjs'] } },
  components: [`${root}/components`, '~/components'],
  imports: {
    dirs: [`${root}/composables`, `${root}/utils`],
  },
  supabase: {
    types: `${root}/types/database.types.ts`,
    // Session goes in localStorage, not a cookie -- see requirePermission.ts
    // for the matching server-side bearer-token path this pairs with.
    useSsrCookies: false,
    // supabase-js names the saved session after the first label of the
    // server's host: `sb-oyaprkfurtuujdfafptw-auth-token` while the app spoke
    // to oyaprkfurtuujdfafptw.supabase.co. Builds now point at
    // api.quiroflow.com (a domain we own, so the backend can move without
    // waiting for every phone to update), which would make the key
    // `sb-api-auth-token` and sign every person out on the update. Pinning
    // the old name keeps them signed in, now and when api.quiroflow.com is
    // pointed somewhere else.
    clientOptions: {
      auth: { storageKey: 'sb-oyaprkfurtuujdfafptw-auth-token' },
    },
    redirectOptions: {
      login: '/login',
      callback: '/confirm',
      // /forgot-password is reached signed out, like the other three.
      exclude: ['/login', '/signup', '/join', '/forgot-password'],
    },
  },
})
