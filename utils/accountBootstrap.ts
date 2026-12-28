// Reading the account a page starts from (get_my_bootstrap), telling "this
// person has no clinic" apart from "the database did not answer".
//
// The error used to be dropped, and an unanswered read looked like somebody
// with no team member: middleware/account.global.ts then sent the clinic's own
// owner to /onboarding, to create a clinic they already have, and from there
// to the dashboard instead of the page they had asked for.
export interface BootstrapAnswer {
  data: unknown
  error: { message: string } | null
  status?: number
}

/**
 * Asks twice before giving up: most failures here are a connection dropped or
 * a pool briefly full. A session the database refuses (401, 403) is an answer,
 * not a failure -- the sign-in checks deal with it.
 */
export async function readBootstrap(ask: () => PromiseLike<BootstrapAnswer>, waitMs = 400): Promise<{ boot: unknown; failed: boolean }> {
  for (let attempt = 1; ; attempt++) {
    const { data, error, status } = await ask()
    if (!error || status === 401 || status === 403) return { boot: data, failed: false }
    console.error('get_my_bootstrap failed', error.message)
    if (attempt === 2) return { boot: null, failed: true }
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }
}
