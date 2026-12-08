import { ruleAtom } from '~/utils/automationTrigger'
// The patient rules whose behaviour the automation engine changed.
//
// Until the engine, a `delay` step in a PATIENT rule was ignored: the sender
// ran every step of the rule straight through, so "send A, wait 3 days, send
// B" sent A and B together. Lead rules always waited. Now patient rules wait
// too -- the one intended behaviour change of the engine -- and a clinic that
// built such a rule and got used to it firing everything at once should be
// told. The editor flags these; this is the list it flags.
//
// The same question as SQL, for a one-off look across every account:
//
//   select r.account_id, r.id, r.name, r.trigger_event, r.enabled
//     from automation_rules r
//    where r.trigger_event <> 'lead.created'
//      and exists (select 1 from automation_actions a
//                   where a.rule_id = r.id and a.action_type = 'delay')
//    order by r.account_id, r.name;

/**
 * Rules saved from the Automations builder on were built knowing a wait
 * waits, so only the ones created before it -- in the Campaigns editor, where
 * a patient rule's delay was ignored -- are flagged as "this now behaves
 * differently". The builder did not exist anywhere before this instant.
 */
export const DELAYS_HONOURED_SINCE = '2026-09-26T08:00:00Z'

export interface DelayChangedRule {
  id: string
  name: string
  triggerEvent: string
  enabled: boolean
  delays: number
}

interface RuleForDelays {
  id: string
  name: string
  trigger_event: string
  trigger: unknown
  enabled: boolean
}

/**
 * Of an account's rules and their steps -- both already read by the
 * Automations list -- the ones with a delay step whose delay now waits.
 */
export function rulesWhoseDelayNowWaits(rules: RuleForDelays[], steps: { rule_id: string; action_type: string }[]): DelayChangedRule[] {
  const ruleById = new Map(rules.map((r) => [r.id, r]))
  const byRule = new Map<string, DelayChangedRule>()
  for (const step of steps) {
    if (step.action_type !== 'delay') continue
    const rule = ruleById.get(step.rule_id)
    if (!rule) continue
    // A new lead's drip always waited (the lead runner honoured its delays).
    const atom = ruleAtom(rule)
    if (atom.subject === 'lead' && atom.moment === 'created') continue
    const current = byRule.get(rule.id) ?? { id: rule.id, name: rule.name, triggerEvent: rule.trigger_event, enabled: rule.enabled, delays: 0 }
    current.delays += 1
    byRule.set(rule.id, current)
  }
  return [...byRule.values()].sort((a, b) => a.name.localeCompare(b.name))
}
