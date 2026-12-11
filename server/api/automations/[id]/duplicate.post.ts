import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { loadRuleTree, sanitizeRule, saveRuleTree } from '~/server/utils/automationRules'
import { copyAutomationName, copyAutomationSteps } from '~/utils/automationDuplicate'

// "Duplicate": a new automation with the same trigger, conditions, settings
// and steps as this one, as it is stored -- created PAUSED, so nothing goes
// out until someone switches the copy on, and with nobody inside it: runs,
// sends and history belong to the original and stay there.
//
// It goes through saveRuleTree like any save from the builder, so the copy is
// checked and stored exactly as a new automation would be.
export default defineEventHandler(async (event) => {
  const ruleId = getRouterParam(event, 'id')
  if (!ruleId) throw createError({ statusCode: 400, statusMessage: 'Missing automation id' })
  const body = await readBody<{ suffix?: unknown } | null>(event).catch(() => null)
  const { supabase, teamMember } = await requirePermission(event, 'communication_config')
  const accountId = teamMember.account_id

  const [source, { data: names, error: namesError }] = await Promise.all([
    loadRuleTree(supabase, accountId, ruleId),
    supabase.from('automation_rules').select('name').eq('account_id', accountId),
  ])
  if (!source) throw createError({ statusCode: 404, statusMessage: 'Automation not found' })
  if (namesError) throw createError({ statusCode: 500, statusMessage: namesError.message })

  const suffix = typeof body?.suffix === 'string' ? body.suffix.trim().slice(0, 20) : ''
  const name = copyAutomationName(source.rule.name, suffix || 'copy', (names ?? []).map((r: { name: string | null }) => r.name ?? ''))

  const result = await saveRuleTree({
    supabase,
    service: serverSupabaseServiceRole<Database>(event),
    accountId,
    teamMemberId: teamMember.id,
    ruleId: null,
    rule: sanitizeRule({ ...source.rule, name }),
    steps: copyAutomationSteps(source.steps),
    enabled: false,
  })
  if (!result.ok) throw createError({ statusCode: 500, statusMessage: 'Unexpected state' })
  return { id: result.ruleId, name }
})
