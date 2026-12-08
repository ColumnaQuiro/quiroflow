import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { hasGrowth } from '~/server/utils/requireGrowth'
import { canReadWhatsApp, statsByRule } from '~/server/utils/automationStats'
import { rulesWhoseDelayNowWaits, DELAYS_HONOURED_SINCE  } from '~/server/utils/automationDelayChange'
import { MESSAGE_STEPS } from '~/utils/automationCatalog'
import { isValidQuietHours, segmentDailyLimit } from '~/utils/automationTiming'
import { findProblems, withAtom, type DraftRule, type DraftStep, type Problem } from '~/utils/automationTree'
import { isGroupAtom, ruleAtom } from '~/utils/automationTrigger'
import { STEP_COLUMNS } from '~/server/utils/automationRules'

// The Automations list: every rule on the account, what its steps are, and
// what it has done in the last 30 days.


// One-off sends say where they stand (utils/oneOffSendStatus.ts), from
// segment_last_run_at and the runs still inside. A capped one has a third
// input: whether its last day filled the cap, so it carries on tomorrow --
// the engine's own test (enrolDueSegments): runs started since its last
// claim, with a minute of slack for the two clocks. Only those few rules
// are counted.
const isOneOff = (r: { trigger: unknown; trigger_event: string; segment: unknown }) =>
  isGroupAtom(ruleAtom(r)) && (r.segment as { schedule?: { kind?: string } } | null)?.schedule?.kind === 'once'

async function carryingOverRules(
  service: any,
  rules: { id: string; trigger: unknown; trigger_event: string; segment: unknown; segment_last_run_at: string | null }[],
): Promise<Set<string>> {
  const carryingOver = new Set<string>()
  await Promise.all(
    rules
      .filter((r) => isOneOff(r) && r.segment_last_run_at && segmentDailyLimit(r.segment as { daily_limit?: unknown } | null))
      .map(async (r) => {
        const cap = segmentDailyLimit(r.segment as { daily_limit?: unknown })!
        const { count } = await service
          .from('automation_sequence_runs')
          .select('id', { count: 'exact', head: true })
          .eq('rule_id', r.id)
          .gte('started_at', new Date(new Date(r.segment_last_run_at!).getTime() - 60_000).toISOString())
        if ((count ?? 0) >= cap) carryingOver.add(r.id)
      }),
  )
  return carryingOver
}

export default defineEventHandler(async (event) => {
  // The guard already read the subscription, for the read-only check.
  const { supabase, teamMember, subscription } = await requirePermission(event, 'communication_config')
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)

  // Everything below is one round of queries. The only follow-up -- the
  // capped one-off sends' counts, which need the rules -- starts as soon as
  // the rules arrive, beside the stats rather than after them.
  //
  // WhatsApp rows are counted with the caller's own client, and RLS already
  // gives someone without Inbox access none (0164) -- so the stats need not
  // wait for the permission check; it only says whether a zero means hidden.
  const rulesRead = Promise.resolve(
    supabase
      .from('automation_rules')
      .select('id, name, trigger, trigger_event, enabled, filters, is_marketing, dry_run, segment, segment_last_run_at, entry_mode, exit_on, quiet_hours, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false }),
  )
  const [readWhatsApp, { data: rules, error }, carryingOver, { data: steps }, { data: pausedSteps }, stats] = await Promise.all([
    canReadWhatsApp(supabase, teamMember),
    rulesRead,
    rulesRead.then(({ data }) => carryingOverRules(service, data ?? [])),
    supabase.from('automation_actions').select('rule_id, action_type, parent_id').eq('account_id', accountId),
    // Why a paused automation cannot be switched on, so its switch says so
    // rather than refusing after the click: the same checks saving runs
    // (findProblems), minus the two that need another trip -- the WhatsApp
    // templates (Meta) and whether a named list still exists. Those still
    // refuse on the switch itself (enabled.post.ts). Only the paused ones'
    // full steps are read: an email step carries its HTML.
    supabase
      .from('automation_actions')
      .select(`${STEP_COLUMNS}, automation_rules!inner(enabled)`)
      .eq('account_id', accountId)
      .eq('automation_rules.enabled', false),
    statsByRule(supabase, service, accountId),
  ])
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  const byRule = new Map<string, { action_type: string; parent_id: string | null }[]>()
  for (const s of steps ?? []) {
    const list = byRule.get(s.rule_id)
    if (list) list.push(s)
    else byRule.set(s.rule_id, [s])
  }
  const createdAt = new Map((rules ?? []).map((r) => [r.id, r.created_at]))
  const delayChanged = rulesWhoseDelayNowWaits(rules ?? [], steps ?? [])

  const blockers = new Map<string, Problem['message'][]>()
  const fullByRule = new Map<string, DraftStep[]>()
  for (const { automation_rules: _rule, ...s } of (pausedSteps ?? []) as unknown as (DraftStep & { rule_id: string; automation_rules: unknown })[]) {
    const step = { ...s, config: s.config ?? {}, parent_id: s.parent_id ?? null, branch: s.branch ?? null }
    const list = fullByRule.get(s.rule_id)
    if (list) list.push(step)
    else fullByRule.set(s.rule_id, [step])
  }
  for (const r of rules ?? []) {
    if (r.enabled) continue
    const found = findProblems(withAtom(r) as unknown as DraftRule, fullByRule.get(r.id) ?? [], null)
    if (found.length) blockers.set(r.id, found.map((p) => p.message))
  }

  return {
    rules: (rules ?? []).map((r) => {
      const ruleSteps = byRule.get(r.id) ?? []
      const { entry_mode, exit_on, quiet_hours, ...rest } = r
      return {
        // The atom, and the "only if" filters without the old trigger settings.
        ...withAtom(rest),
        stepCount: ruleSteps.length,
        blockers: blockers.get(r.id) ?? [],
        stepTypes: [...new Set(ruleSteps.map((s) => s.action_type))],
        hasConditions: ruleSteps.some((s) => s.action_type === 'branch' || s.action_type === 'wait_until'),
        // The same test as the engine's ruleNeedsRun: whether people stay
        // "inside" this automation, or it sends the moment it fires.
        usesRuns:
          ruleSteps.some((s) => s.parent_id || !MESSAGE_STEPS.includes(s.action_type)) ||
          (entry_mode ?? 'every_time') !== 'every_time' ||
          ((exit_on as string[] | null) ?? []).length > 0 ||
          isValidQuietHours(quiet_hours),
        // A capped one-off send with people left for tomorrow (oneOffSendStatus).
        carryingOver: carryingOver.has(r.id),
      }
    }),
    stats,
    canReadWhatsApp: readWhatsApp,
    hasGrowth: hasGrowth(subscription),
    delayChanged: delayChanged.filter((r) => (createdAt.get(r.id) ?? '') < DELAYS_HONOURED_SINCE).map((r) => ({ id: r.id, name: r.name })),
  }
})
