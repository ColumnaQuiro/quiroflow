// A PostgREST call that came back with no answer from the database: the
// gateway in front of PostgREST returned a 5xx (production's Caddy gives a
// 502 for a few seconds now and then), or fetch itself failed, which
// supabase-js reports as status 0. A 4xx is an answer -- a constraint, a
// policy, a bad column -- and asking again gets the same one.
export function isTransientSupabaseStatus(status: number | null | undefined): boolean {
  return status === 0 || (typeof status === 'number' && status >= 500)
}

/**
 * Runs a supabase-js call again while it fails transiently, up to `attempts`
 * times in all, waiting `delayMs` (doubled each time) in between. Only for a
 * call that is safe to repeat: an idempotent upsert, a read. Returns the last
 * result, whatever it was.
 */
export async function withTransientRetry<T extends { error: unknown; status: number }>(
  run: () => PromiseLike<T>,
  { attempts = 3, delayMs = 500, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  let result = await run()
  for (let i = 1; i < attempts && result.error && isTransientSupabaseStatus(result.status); i++) {
    await sleep(delayMs * 2 ** (i - 1))
    result = await run()
  }
  return result
}
