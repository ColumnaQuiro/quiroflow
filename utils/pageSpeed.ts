// How long a screen takes to be ready for the person waiting for it, as their
// own browser saw it. plugins/page-speed.client.ts measures; this is the pure
// part, so tests/unit/page-speed.test.ts can hold it to its word.
//
// "Ready" is when the requests the screen set off have come back: from the
// click (or the start of a full load) until the first half second in which
// nothing was being fetched. The page being mounted is not enough -- most
// screens mount at once and then wait for their data.

export interface FetchSpan {
  start: number
  end: number
}

/** A pause this long between requests means the screen had what it needed. */
export const QUIET_MS = 500
/** How long after the start a screen is looked at. */
export const WATCH_MS = 10_000
/** Leaving sooner than this says nothing: requests may still be on their way. */
export const MIN_WATCH_MS = 3_000
/** Share of screens measured. Enough for a median per clinic and per screen. */
export const SAMPLE_RATE = 0.25

/**
 * When the screen opened at `from` was ready, in ms after it. `mounted` is
 * when the page itself was on screen: it is never ready before that.
 */
export function readyAfter(from: number, mounted: number, spans: FetchSpan[]): number {
  let busyUntil = Math.max(from, mounted)
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.end <= from || span.start < from) continue
    // Later requests are something else: a poll, a click, a badge refreshing.
    if (span.start > busyUntil + QUIET_MS) break
    busyUntil = Math.max(busyUntil, span.end)
  }
  return Math.round(busyUntil - from)
}

/** Requests a screen waits for: our data, our API and our code. Not analytics, images or the live connection. */
export function isScreenRequest(url: string, apiOrigin: string, appOrigin: string): boolean {
  if (url.startsWith(`${apiOrigin}/rest/`) || url.startsWith(`${apiOrigin}/auth/`)) return true
  return url.startsWith(`${appOrigin}/api/`) || url.startsWith(`${appOrigin}/_nuxt/`)
}

const SENT_ATTRIBUTES = /^(page|kind|account_id|sentry\.(release|environment|sdk\.(name|version)))$/

/**
 * The only things a measurement may carry to Sentry: the route's pattern
 * (/patients/:id(), never the id), load or open, the clinic's account, and
 * the release. The SDK adds the user to every metric; it is taken off.
 */
export function onlyPageSpeedAttributes(attributes: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(attributes).filter(([key]) => SENT_ATTRIBUTES.test(key)))
}
