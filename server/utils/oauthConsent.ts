import type { SupabaseClient } from '@supabase/supabase-js'
import type { H3Event } from 'h3'
import { serverSupabaseServiceRole } from '#supabase/server'
import { requireTeamMember } from '~/server/utils/requirePermission'
import { dataExportBlocked } from '~/utils/billing'

// The server half of pages/oauth/consent.vue, where somebody on the team
// approves an AI assistant (an MCP client) that asked Supabase Auth's OAuth
// server for access to QuiroFlow.
//
// The page never calls Supabase's consent API itself, because of two-factor:
// Supabase issues the assistant's session at aal1 however the approval was
// made, so the approval has to be recorded, with whether the approving
// session had passed its second factor, BEFORE Supabase approves -- and
// before the code is exchanged, which is when the database ties the new
// session to this record (20261212063634_ai_assistants_mcp.sql). Only a
// route can be trusted to say what the session's aal was.

export async function consentCaller(event: H3Event) {
  const { supabase, teamMember } = await requireTeamMember(event)
  const user = supabase as unknown as SupabaseClient
  const [{ data: claims }, { data: gate }, { data: allowed }, { data: subscription }] = await Promise.all([
    user.auth.getClaims(),
    user.rpc('get_my_two_factor_gate'),
    user.rpc('has_permission', { target_account_id: teamMember.account_id, perm_key: 'ai_assistants' }),
    user.from('subscriptions').select('status, comped, stripe_subscription_id').eq('account_id', teamMember.account_id).maybeSingle(),
  ])
  if (gate !== 'ok') throw createError({ statusCode: 403, statusMessage: 'Enter your two-factor code first.' })
  // A person approves, in the app; an assistant's own session never does.
  if (claims?.claims.client_id) throw createError({ statusCode: 403, statusMessage: 'Approve assistants from QuiroFlow itself.' })
  const sub = subscription as { status: string; comped: boolean | null; stripe_subscription_id: string | null } | null
  const trialAccount = !!sub && dataExportBlocked({ status: sub.status, comped: sub.comped, has_stripe_subscription: !!sub.stripe_subscription_id })
  return {
    user,
    teamMember,
    userId: claims?.claims.sub as string,
    secondFactor: claims?.claims.aal === 'aal2',
    // A free trial cannot take its data out (dataExportBlocked), and an
    // assistant reading the clinic is a way out: not connected until it
    // subscribes. server/api/mcp.ts refuses on every call as well, for an
    // assistant connected before the rule.
    trialAccount,
    canConnect: allowed === true && !trialAccount,
  }
}

/**
 * Records an approval of the caller's own authorization, still pending or
 * approved a moment ago by Supabase itself. Throws when the authorization is
 * not theirs: nothing is recorded for anybody else's.
 */
export async function recordApproval(event: H3Event, caller: Awaited<ReturnType<typeof consentCaller>>, authorizationId: string) {
  const service = serverSupabaseServiceRole(event) as unknown as SupabaseClient
  const { data } = await service.rpc('oauth_authorization_for_consent', { p_authorization_id: authorizationId })
  const authorization = (data as { client_id: string; client_name: string | null; user_id: string | null; status: string }[] | null)?.[0]
  if (!authorization || authorization.user_id !== caller.userId || !['pending', 'approved'].includes(authorization.status)) {
    throw createError({ statusCode: 404, statusMessage: 'This request has expired. Start connecting the assistant again.' })
  }

  const { error } = await service.from('ai_assistant_connections').upsert(
    {
      authorization_id: authorizationId,
      account_id: caller.teamMember.account_id,
      team_member_id: caller.teamMember.id,
      user_id: caller.userId,
      client_id: authorization.client_id,
      client_name: authorization.client_name,
      second_factor: caller.secondFactor,
    },
    { onConflict: 'authorization_id', ignoreDuplicates: true },
  )
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return authorization
}
