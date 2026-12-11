// How QuiroFlow paces its requests to PracticeHub 2.0's API
// (server/utils/practicehubV3.ts), kept apart so the numbers can be tested.
//
// PracticeHub allows 120 requests a minute per ACCOUNT, not per key: every
// key the clinic has made (its booking widget, a CRM, an accounting export)
// draws from the same bucket, and a retry sent with an Idempotency-Key still
// costs a request. A bulk read that fires its 120 in the first seconds of a
// minute leaves the clinic's other integrations refused until it rolls over.
// So the importer walks steadily at about 80 a minute, which leaves a third of
// the account's budget to everything else, and slows further as the bucket
// runs low: X-RateLimit-Remaining is on every answer.
// https://build.practicehub.io/concepts/rate-limits

/** About 80 requests a minute: two thirds of the account's 120. */
export const PH_V3_STEADY_GAP_MS = 750
/** The longest gap our own pacing puts between two requests; Retry-After can ask for more. */
export const PH_V3_MAX_GAP_MS = 15_000
/** Tries per request, the first included. */
export const PH_V3_ATTEMPTS = 5
/** Below this many requests left in the minute, spread what is left over the minute. */
const LOW_REMAINING = 20

/**
 * The gap before the next request, given what PracticeHub said is left of
 * the minute's budget (null when it did not say). With plenty left it is the
 * steady pace; with little left it spreads the rest over a minute, so the
 * bucket refills before it empties.
 */
export function practiceHubV3Gap(remaining: number | null): number {
  if (remaining === null || !Number.isFinite(remaining) || remaining >= LOW_REMAINING) return PH_V3_STEADY_GAP_MS
  return Math.min(PH_V3_MAX_GAP_MS, Math.max(PH_V3_STEADY_GAP_MS, Math.ceil(60_000 / Math.max(1, remaining))))
}

/** Retry-After in milliseconds: seconds, or an HTTP date. Null when absent or unreadable. */
export function practiceHubRetryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const at = Date.parse(header)
  return Number.isFinite(at) ? Math.max(0, at - now) : null
}

/**
 * How long to wait before trying a request again, or null when it must not
 * be: PracticeHub's own advice is to retry a 429 and a 5xx, never another
 * 4xx (the request itself is wrong, and asking again is a loop). A request
 * with no answer at all (a timeout, a dropped connection) is retried like a
 * 5xx. A 429 waits for Retry-After when it is given; otherwise, and for the
 * rest, 1, 2, 4, 8 seconds with up to a quarter more at random, so two
 * clients that failed together do not come back together.
 */
export function practiceHubV3RetryWait(status: number | undefined, attempt: number, retryAfter: string | null, random: () => number = Math.random): number | null {
  if (attempt >= PH_V3_ATTEMPTS) return null
  const retryable = status === undefined || status === 429 || status >= 500
  if (!retryable) return null
  const base = 1000 * 2 ** (attempt - 1)
  const jitter = Math.round(base * 0.25 * random())
  if (status === 429) {
    const asked = practiceHubRetryAfterMs(retryAfter)
    if (asked !== null) return asked + jitter
  }
  return base + jitter
}
