// The parts of connecting an AI assistant (the clinic MCP server,
// server/api/mcp.ts) that its client does, not the person: registering
// itself, starting an authorization with PKCE, and exchanging the code it is
// sent back with. The person's part -- signing in and choosing Allow on
// /oauth/consent -- is the spec's, in the browser.
import { createHash, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

// The same local defaults as tasks/db.ts: the Supabase CLI's well-known demo
// key, not a secret.
const SUPABASE_URL = process.env.NUXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321'
const ANON_KEY =
  process.env.NUXT_PUBLIC_SUPABASE_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'

const base64url = (bytes: Buffer) => bytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export interface StartedAuthorization {
  clientId: string
  verifier: string
  redirectUri: string
  authorizationId: string
}

/**
 * Registers a client the way Claude or ChatGPT does (dynamic registration, no
 * secret) and starts an authorization. Supabase answers by sending the
 * browser to our consent page with an authorization_id; that id is returned
 * rather than followed, because the redirect names the configured site URL,
 * which need not be the host the specs run against.
 */
async function startAuthorization(opts: { redirectUri: string; resource: string; clientName: string }): Promise<StartedAuthorization> {
  const registered = await fetch(`${SUPABASE_URL}/auth/v1/oauth/clients/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: opts.clientName,
      redirect_uris: [opts.redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  const client = (await registered.json()) as { client_id?: string }
  if (!client.client_id) throw new Error(`Registering an OAuth client failed: ${registered.status} ${JSON.stringify(client)}`)

  const verifier = base64url(randomBytes(48))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: opts.redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'cypress',
    resource: opts.resource,
  })
  const authorize = await fetch(`${SUPABASE_URL}/auth/v1/oauth/authorize?${query}`, { redirect: 'manual' })
  const location = authorize.headers.get('location') ?? ''
  const authorizationId = location ? new URL(location, SUPABASE_URL).searchParams.get('authorization_id') : null
  if (!authorizationId) throw new Error(`Starting an authorization did not lead to the consent page: ${authorize.status} ${location}`)
  return { clientId: client.client_id, verifier, redirectUri: opts.redirectUri, authorizationId }
}

/** Swaps the code from the redirect for tokens, as the client would. */
async function exchangeCode(opts: { code: string; clientId: string; verifier: string; redirectUri: string }) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: opts.code,
      redirect_uri: opts.redirectUri,
      client_id: opts.clientId,
      code_verifier: opts.verifier,
    }),
  })
  const token = (await response.json()) as { access_token?: string; refresh_token?: string }
  if (!token.access_token) throw new Error(`Exchanging the code failed: ${response.status} ${JSON.stringify(token)}`)
  return { accessToken: token.access_token, refreshToken: token.refresh_token ?? null }
}

/**
 * Approves an authorization straight against Supabase as the signed-in
 * person, skipping our consent page and its record of the approval -- what
 * anyone holding a password could do with supabase-js. Returns the redirect
 * with the code in it.
 */
async function approveDirectly(opts: { email: string; password: string; authorizationId: string }) {
  const person = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInError } = await person.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInError) throw signInError
  // Reading the details is what binds a pending authorization to the person;
  // approving one nobody has read yet is "authorization not found".
  const { error: detailsError } = await person.auth.oauth.getAuthorizationDetails(opts.authorizationId)
  if (detailsError) throw detailsError
  const { data, error } = await person.auth.oauth.approveAuthorization(opts.authorizationId, { skipBrowserRedirect: true })
  if (error) throw error
  return data.redirect_url
}

/** PATCHes one row through PostgREST with an assistant's token; returns the status. */
async function patchWithToken(opts: { token: string; table: string; id: string; values: Record<string, unknown> }) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${opts.table}?id=eq.${opts.id}`, {
    method: 'PATCH',
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(opts.values),
  })
  return response.status
}

export const oauthTasks = {
  'oauth:startAuthorization': startAuthorization,
  'oauth:exchangeCode': exchangeCode,
  'oauth:approveDirectly': approveDirectly,
  'oauth:patchWithToken': patchWithToken,
}
