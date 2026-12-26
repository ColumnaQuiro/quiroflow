import * as Sentry from '@sentry/nuxt'
import { isScreenRequest, MIN_WATCH_MS, readyAfter, SAMPLE_RATE, WATCH_MS, type FetchSpan } from '~/utils/pageSpeed'

// Sends how long each screen took to be ready, by screen and by clinic, to
// Sentry as the metric `page.ready` (utils/pageSpeed.ts says what counts as
// ready and what may be sent). It reads timings the browser keeps anyway and
// makes no request of its own; the SDK batches what it sends.
export default defineNuxtPlugin((nuxtApp) => {
  const config = useRuntimeConfig().public
  if (!config.sentryDsn || typeof PerformanceObserver === 'undefined') return
  const store = useAccountStore()
  const router = useRouter()
  const apiOrigin = new URL(config.supabase.url).origin

  interface Visit { page: string; kind: 'load' | 'open'; from: number; mounted: number; timer: ReturnType<typeof setTimeout> }
  let visit: Visit | null = null
  let spans: FetchSpan[] = []

  const observer = new PerformanceObserver((list) => {
    if (!visit) return
    for (const entry of list.getEntries()) {
      if (isScreenRequest(entry.name, apiOrigin, location.origin)) spans.push({ start: entry.startTime, end: entry.startTime + entry.duration })
    }
  })

  function finish() {
    const done = visit
    if (!done) return
    visit = null
    clearTimeout(done.timer)
    // Not mounted yet, or left at once: there is nothing to say about it.
    if (!done.mounted || performance.now() - done.from < MIN_WATCH_MS) return
    Sentry.metrics.distribution('page.ready', readyAfter(done.from, done.mounted, spans), {
      unit: 'millisecond',
      attributes: { page: done.page, kind: done.kind, ...(store.accountId ? { account_id: store.accountId } : {}) },
    })
  }

  function begin(page: string | undefined, kind: Visit['kind'], from: number) {
    finish()
    spans = []
    if (!page || document.visibilityState === 'hidden' || Math.random() >= SAMPLE_RATE) return
    visit = { page, kind, from, mounted: 0, timer: setTimeout(finish, WATCH_MS) }
  }

  // A tab in the background is slowed down by the browser: not a slow screen.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' || !visit) return
    clearTimeout(visit.timer)
    visit = null
  })

  begin(router.resolve(location.pathname).matched.at(-1)?.path, 'load', 0)
  observer.observe({ type: 'resource', buffered: true })
  router.beforeEach((to, from) => {
    // The first navigation is the full load begun above.
    if (!from.matched.length || to.path === from.path) return
    begin(to.matched.at(-1)?.path, 'open', performance.now())
  })
  nuxtApp.hook('page:finish', () => {
    if (visit && !visit.mounted) visit.mounted = performance.now()
  })
})
