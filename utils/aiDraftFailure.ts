// How an "… with AI" dialog reads a failed request (Settings > Docs,
// Automations, the email writer).
//
// Netlify's proxy answers 504 after ~30 s whatever the function is still
// doing, with an HTML page for a body and no statusMessage. The dialogs read
// only `data.statusMessage`, so for five tries on 16 Dec 2026 a clinic pasting
// a 105-question form was told "Could not draft the form. Try again." --
// advice that could never work. A request that ran out of time is now named
// as that, in words each dialog chooses: what to try instead depends on what
// was being drafted. The routes answer 504 themselves when the model takes
// too long (AI_DRAFT_TIMEOUT_MS), so both kinds read the same.
//
// Pure: imported by the dialogs and the unit tests.

function statusOf(err: unknown): number | null {
  const e = err as { statusCode?: unknown; status?: unknown; response?: { status?: unknown } } | null
  for (const value of [e?.statusCode, e?.status, e?.response?.status]) {
    if (typeof value === 'number') return value
  }
  return null
}

/** The sentence a route put in its error, if it put one there. */
export function aiDraftServerMessage(err: unknown): string | null {
  const data = (err as { data?: unknown } | null)?.data
  if (!data || typeof data !== 'object') return null
  const message = (data as { statusMessage?: unknown }).statusMessage
  return typeof message === 'string' && message.trim() ? message : null
}

/**
 * Whether the request ran out of time: a 504 (the proxy's, or the route's own
 * when the model was too slow), or a 502 with no word from the route, which
 * is how Netlify reports a function it stopped.
 */
export function aiDraftTimedOut(err: unknown): boolean {
  const status = statusOf(err)
  if (status === 504) return true
  return status === 502 && aiDraftServerMessage(err) === null
}

/** Worth sending again as it was: the time ran out, or the network or the platform failed. */
export function aiDraftRetryable(err: unknown): boolean {
  const status = statusOf(err)
  return status === null || aiDraftTimedOut(err) || status === 503
}
