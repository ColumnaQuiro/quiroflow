import type { SupabaseClient } from '@supabase/supabase-js'
import type { H3Event } from 'h3'
import { serverSupabaseServiceRole } from '#supabase/server'
import { clinicMcpHandle } from '~/server/utils/clinicMcp'
import { mcpCaller, mcpUnauthorized } from '~/server/utils/clinicMcpAuth'
import type { JsonRpcRequest } from '~/server/utils/devPortalAi'
import { dataExportBlocked } from '~/utils/billing'

// The clinic MCP server: Claude, ChatGPT, Cursor or any MCP client, connected
// by somebody on the team, reading QuiroFlow as them. The tools are in
// server/utils/clinicMcp.ts; how a client gets a token is in
// server/utils/clinicMcpAuth.ts and pages/oauth/consent.vue.
//
// Streamable HTTP, the stateless subset, as the docs MCP server at /mcp:
// every POST is answered with one JSON body, no sessions, no server stream.
//
// Every request is checked afresh -- the person is still on the team, their
// role still allows assistants, and the session still satisfies two-factor --
// so changing any of those in QuiroFlow takes effect on the next call, with
// nothing to revoke by hand.

export default defineEventHandler(async (event) => {
  // Bearer tokens, never cookies, so any origin may call it: a browser-based
  // MCP client (the MCP Inspector, say) needs the preflight to pass.
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  setHeader(event, 'Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
  setHeader(event, 'Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID')
  setHeader(event, 'Access-Control-Expose-Headers', 'WWW-Authenticate')
  if (event.method === 'OPTIONS') {
    setResponseStatus(event, 204)
    return ''
  }
  setHeader(event, 'Content-Type', 'application/json; charset=utf-8')

  const caller = await mcpCaller(event)
  if (!caller) return mcpUnauthorized(event, 'Connect this assistant to QuiroFlow: sign in and approve it.')

  if (event.method !== 'POST') {
    setHeader(event, 'Allow', 'POST, OPTIONS')
    setResponseStatus(event, 405)
    return { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This is the QuiroFlow MCP server. Send JSON-RPC with POST (Streamable HTTP).' } }
  }

  const { user, userId, clientId } = caller
  // Two-factor first: until it is satisfied every other read comes back
  // empty, and an empty team_members read would say "not on the team".
  const { data: gate } = await user.rpc('get_my_two_factor_gate')
  if (gate !== 'ok') {
    // A session approved before the person (or their clinic) turned on
    // two-factor. A 401 makes the client sign in again, and approving it
    // now, with the code, gives a session that passes.
    return mcpUnauthorized(event, 'Two-factor login now applies to this account. Connect the assistant again to approve it with your code.')
  }

  // The session must be one an approval on our consent page made
  // (ai_assistant_connections.session_id, tied when the code was exchanged).
  // That refuses a session approved around the page, straight against
  // Supabase, and one the person has since disconnected: revoking deletes
  // the session, the row loses it, and this read finds nothing -- at once,
  // rather than when the access token runs out an hour later.
  const { data: connection } = await user.from('ai_assistant_connections').select('client_name').eq('session_id', caller.sessionId).maybeSingle()
  if (!connection) return mcpUnauthorized(event, 'This connection has ended. Connect the assistant to QuiroFlow again.')
  const clientName = connection.client_name ?? 'AI assistant'

  const { data: member } = await user
    .from('team_members')
    .select('id, account_id, full_name, is_owner, account_roles(permissions)')
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!member) return forbidden(event, 'This account is not on the team of a QuiroFlow clinic.')
  // A free trial cannot take its data out (dataExportBlocked). Checked on
  // every call, as the role is, so an assistant connected before the rule, or
  // before a paid account lapsed back, stops at once.
  const { data: subscription } = await user.from('subscriptions').select('status, comped, stripe_subscription_id').eq('account_id', member.account_id).maybeSingle()
  const sub = subscription as { status: string; comped: boolean | null; stripe_subscription_id: string | null } | null
  if (sub && dataExportBlocked({ status: sub.status, comped: sub.comped, has_stripe_subscription: !!sub.stripe_subscription_id })) {
    return forbidden(event, 'AI assistants work once the clinic subscribes to QuiroFlow, not during the free trial (Settings > Subscription).')
  }
  const permissions = (member.account_roles as { permissions?: Record<string, unknown> } | null)?.permissions ?? {}
  if (!member.is_owner && permissions.ai_assistants !== true) {
    return forbidden(event, "Your role in QuiroFlow does not allow connecting AI assistants. An owner can turn on 'Connect AI assistants' for it under Settings > Roles.")
  }

  let body: unknown
  try {
    body = await readBody(event)
  } catch {
    setResponseStatus(event, 400)
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }
  }

  const service = serverSupabaseServiceRole(event) as unknown as SupabaseClient
  const calls: Record<string, unknown>[] = []
  const context = { user, service, accountId: member.account_id as string, personName: member.full_name as string, clientName }
  const onToolCall = (tool: string, ok: boolean, error: string | null, durationMs: number) => {
    calls.push({
      account_id: member.account_id,
      team_member_id: member.id,
      user_id: userId,
      client_id: clientId,
      client_name: clientName,
      tool,
      ok,
      error_message: error?.slice(0, 500) ?? null,
      duration_ms: durationMs,
    })
  }

  // A batch (older protocol versions) is answered as a batch. Notifications
  // and the client's own responses get 202 and no body.
  const messages = (Array.isArray(body) ? body : [body]) as JsonRpcRequest[]
  const replies = (await Promise.all(messages.map((message) => clinicMcpHandle(message ?? {}, context, onToolCall)))).filter((reply) => reply !== null)

  if (calls.length) {
    const { error } = await service.from('ai_assistant_requests').insert(calls)
    if (error) console.error('[clinic-mcp] activity log', error.message)
  }

  if (!replies.length) {
    setResponseStatus(event, 202)
    return ''
  }
  return Array.isArray(body) ? replies : replies[0]
})

function forbidden(event: H3Event, reason: string) {
  setResponseStatus(event, 403)
  return { jsonrpc: '2.0', id: null, error: { code: -32003, message: reason } }
}
