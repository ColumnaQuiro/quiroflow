import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { H3Event } from 'h3'

// Who is calling the clinic MCP server (server/api/mcp.ts), and the OAuth
// discovery documents that let an MCP client find out how to ask.
//
// The tokens are Supabase Auth's own: an MCP client registers itself with
// the project's OAuth 2.1 server, the person approves it on
// pages/oauth/consent.vue, and what the client holds is a session of that
// person's. So this is the same check every other route makes on a bearer
// token (getClaims, against the project's signing key), plus a client_id
// claim, which only OAuth sessions carry: a session from the app itself is
// not an assistant and is refused here.

export function mcpResourceUrl(event: H3Event) {
  return `${getRequestURL(event).origin}/api/mcp`
}

/** RFC 9728: what /api/mcp is, and which authorization server issues its tokens. */
export function protectedResourceMetadata(event: H3Event) {
  const supabaseUrl = useRuntimeConfig().public.supabase.url as string
  return {
    resource: mcpResourceUrl(event),
    authorization_servers: [`${supabaseUrl}/auth/v1`],
    bearer_methods_supported: ['header'],
    resource_name: 'QuiroFlow',
    resource_documentation: 'https://developers.quiroflow.com/ai-assistants',
  }
}

/**
 * The 401 an MCP client starts from: no token, or one that is not valid any
 * more. WWW-Authenticate points it at the metadata above (MCP authorization,
 * 2025-06-18), and from there to Supabase's.
 */
export function mcpUnauthorized(event: H3Event, reason: string) {
  setResponseStatus(event, 401)
  setHeader(
    event,
    'WWW-Authenticate',
    `Bearer resource_metadata="${getRequestURL(event).origin}/.well-known/oauth-protected-resource/api/mcp", error="invalid_token", error_description="${reason.replace(/"/g, "'")}"`,
  )
  return { jsonrpc: '2.0', id: null, error: { code: -32001, message: reason } }
}

export interface McpCaller {
  user: SupabaseClient
  userId: string
  clientId: string
  sessionId: string
}

/** The caller's verified OAuth session, or null when there is none. */
export async function mcpCaller(event: H3Event): Promise<McpCaller | null> {
  const header = getHeader(event, 'authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return null

  const config = useRuntimeConfig()
  const user = createClient(config.public.supabase.url as string, config.public.supabase.key as string, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  // getClaims() throws, rather than returning an error, on a token that is not
  // a JWT at all (decodeJWT: "Invalid UTF-8 sequence"), so a client sending
  // garbage got a 500 instead of the 401 that tells it to sign in again
  // (Sentry JAVASCRIPT-NUXT-3R).
  const data = await user.auth.getClaims(token).then(r => r.data, () => null)
  const claims = data?.claims as (Record<string, unknown> & { sub?: string }) | undefined
  const clientId = typeof claims?.client_id === 'string' ? claims.client_id : ''
  const sessionId = typeof claims?.session_id === 'string' ? claims.session_id : ''
  if (!claims?.sub || !clientId || !sessionId) return null
  return { user, userId: claims.sub, clientId, sessionId }
}
