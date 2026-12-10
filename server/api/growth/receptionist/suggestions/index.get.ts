import { serverSupabaseServiceRole } from '#supabase/server'
import { requireReceptionist } from '~/server/utils/requireGrowth'
import type { ReceptionistSuggestionsResponse } from '~/utils/receptionistSuggestions'
import { effectiveSheet, resolveCardId } from '~/utils/receptionistKnowledge'

// Growth > AI receptionist > What it knows > Mejoras sugeridas: what is
// waiting for the clinic, how many it decided this month, and when it last
// looked (20261202093000_receptionist_suggestions.sql).
export default defineEventHandler(async (event): Promise<ReceptionistSuggestionsResponse> => {
  const { teamMember } = await requireReceptionist(event)
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole(event) as any
  const monthStart = new Date()
  monthStart.setUTCDate(1)
  monthStart.setUTCHours(0, 0, 0, 0)

  const [pending, decided, run, config] = await Promise.all([
    service.from('receptionist_suggestions').select('*').eq('account_id', accountId).eq('status', 'pending').order('times', { ascending: false }).order('created_at', { ascending: false }).limit(20),
    service.from('receptionist_suggestions').select('status').eq('account_id', accountId).neq('status', 'pending').gte('decided_at', monthStart.toISOString()),
    service.from('receptionist_suggestion_runs').select('ran_at').eq('account_id', accountId).maybeSingle(),
    service.from('receptionist_config').select('knowledge, knowledge_sheet').eq('account_id', accountId).maybeSingle(),
  ])
  // A suggestion made before "Lo que sabe" was a sheet names an old card,
  // whose lines now sit in a section: shown, and applied, against that section.
  const sheet = effectiveSheet(config.data?.knowledge_sheet ?? null, config.data?.knowledge ?? [])
  if (pending.error) throw createError({ statusCode: 500, statusMessage: pending.error.message })

  const statuses = ((decided.data ?? []) as { status: string }[]).map((r) => r.status)
  return {
    pending: ((pending.data ?? []) as any[]).map((r) => ({
      id: r.id,
      kind: r.kind,
      cardId: resolveCardId(sheet, r.card_id),
      title: r.title,
      addLines: r.add_lines ?? [],
      removeLines: r.remove_lines ?? [],
      asked: r.asked ?? [],
      teamSaid: r.team_said,
      aiSaid: r.ai_said,
      times: r.times,
      conversationKeys: r.conversation_keys ?? [],
      createdAt: r.created_at,
    })),
    month: { applied: statuses.filter((s) => s === 'applied').length, dismissed: statuses.filter((s) => s === 'dismissed').length },
    ranAt: run.data?.ran_at ?? null,
    canRefresh: Boolean(useRuntimeConfig().anthropicApiKey),
  }
})
