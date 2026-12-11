import { API_VERSION, RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS, defineApiHandler } from '~/server/utils/publicApi'
import { loose } from '~/server/utils/publicApiHandlers'

// "Which clinic is this token for, and what can it do?" -- the first call an
// integration makes, and the one a connection check in someone else's product
// makes. Any valid token may call it: a token is never refused information
// about itself, and a 403 here would read as "the token is broken" when it is
// only missing a scope it does not need.
export default defineApiHandler({ scope: null }, async ({ supabase, accountId, tokenId, scopes }) => {
  const [{ data: account }, { data: token }] = await Promise.all([
    loose(supabase).from('accounts').select('id, name').eq('id', accountId).single(),
    loose(supabase)
      .from('api_tokens')
      .select('id, name, token_prefix, app_name, app_contact, created_at, expires_at, last_used_at')
      .eq('id', tokenId)
      .single(),
  ])

  return {
    data: {
      account: { id: account?.id ?? accountId, name: account?.name ?? null },
      token: {
        id: tokenId,
        name: token?.name ?? null,
        prefix: token?.token_prefix ?? null,
        scopes: [...scopes].sort(),
        app_name: token?.app_name ?? null,
        app_contact: token?.app_contact ?? null,
        created_at: token?.created_at ?? null,
        expires_at: token?.expires_at ?? null,
        last_used_at: token?.last_used_at ?? null,
      },
      api_version: API_VERSION,
      rate_limit: { requests: RATE_LIMIT_REQUESTS, window_seconds: RATE_LIMIT_WINDOW_SECONDS },
    },
  }
})
