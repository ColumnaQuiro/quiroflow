import type { H3Event } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'

// Who may read a month of the collaborator accounts. An owner sees the whole
// clinic; anybody else only themselves, and only if the clinic lets
// collaborators see their summary. Everything after this reads with the
// service role, so this is the only thing standing in between.
export async function requireCollabAccess(event: H3Event, opts: { ownerOnly?: boolean } = {}) {
  const { teamMember, subscription } = await requireActiveAccount(event)
  if (opts.ownerOnly && !teamMember.is_owner) throw createError({ statusCode: 403, statusMessage: 'Owners only' })
  const admin = serverSupabaseServiceRole(event) as unknown as SupabaseClient<Database>
  const { data: account, error } = await admin.from('accounts').select('collaborators_enabled, collaborators_see_summary').eq('id', teamMember.account_id).single()
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  if (!account.collaborators_enabled) throw createError({ statusCode: 404, statusMessage: 'Accounts with collaborators are switched off' })
  if (!teamMember.is_owner && !account.collaborators_see_summary) throw createError({ statusCode: 403, statusMessage: 'Owners only' })
  return { admin, teamMember, subscription, accountId: teamMember.account_id }
}

export function monthParam(value: unknown): string {
  const month = String(value ?? '')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw createError({ statusCode: 400, statusMessage: 'month must be YYYY-MM' })
  return month
}
