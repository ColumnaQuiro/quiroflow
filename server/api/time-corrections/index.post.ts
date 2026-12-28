import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { pushCorrection } from '~/server/utils/timeCorrections'

// A correction to a clock entry (components/timeclock/CorrectionForm.vue and
// the question on My Day). For oneself it is a request an owner decides; for
// somebody else it is an owner's proposal, which that person accepts. The
// database decides who may do which (request_time_correction,
// propose_time_correction).
//
// An owner's own is approved in the same go: they are who decides it, and the
// record keeps both steps, with their name on each.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireActiveAccount(event)
  const body = await readBody<{ teamMemberId?: string; workDate?: string; kind?: string; at?: string; replacesEntryId?: string | null; reason?: string }>(event)
  if (!body?.workDate || !body.kind || !body.at || !body.reason) throw createError({ statusCode: 400, statusMessage: 'workDate, kind, at and reason are required' })

  const entry = { p_work_date: body.workDate, p_kind: body.kind, p_at: body.at, p_replaces_entry_id: body.replacesEntryId ?? null, p_reason: body.reason }
  const forOther = !!body.teamMemberId && body.teamMemberId !== teamMember.id
  const { data: sent, error } = forOther
    ? await supabase.rpc('propose_time_correction', { p_team_member_id: body.teamMemberId!, ...entry })
    : await supabase.rpc('request_time_correction', { p_account_id: teamMember.account_id, ...entry })
  if (error || !sent) throw createError({ statusCode: error?.code === '42501' ? 403 : 400, statusMessage: error?.message ?? 'Could not send it' })

  if (!forOther && teamMember.is_owner) {
    const { data: approved } = await supabase.rpc('decide_time_correction', { p_correction_id: sent.id, p_approve: true })
    // Not approved after all: it waits like anybody's.
    if (approved) return { correction: approved }
  }
  await pushCorrection(serverSupabaseServiceRole<Database>(event), sent, forOther ? 'proposed' : 'asked', teamMember.id)
  return { correction: sent }
})
