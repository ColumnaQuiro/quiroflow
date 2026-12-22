// What automations do, read from their steps (automation_actions) for screens
// outside the builder: which channels some rules send on (Reports ›
// Birthdays: "Se felicitan solos por WhatsApp y email") and which rules send
// each WhatsApp template (Settings › Messages: "Used by 2 automations").
// The builder itself reads and writes the steps in useAutomationBuilder.
import { isBulkAtom, ruleAtom } from './automationTrigger'

/** The kinds of step (action_type) these rules have: 'email', 'whatsapp_template'... */
export async function readRuleActionTypes(supabase: any, ruleIds: string[]): Promise<Set<string>> {
  if (!ruleIds.length) return new Set()
  const { data } = await supabase.from('automation_actions').select('action_type').in('rule_id', ruleIds)
  return new Set(((data ?? []) as { action_type: string }[]).map((a) => a.action_type))
}

export interface TemplateUse {
  name: string
  ruleId: string
  /** The rule is a campaign (a segment or a list), not an automation of one person's event. */
  campaign: boolean
}

/** Every WhatsApp template a step sends, with its rule. A rule that sends one twice is listed twice. */
export async function readWhatsappTemplateUses(supabase: any): Promise<TemplateUse[]> {
  const { data } = await supabase.from('automation_actions').select('rule_id, config, automation_rules(trigger, trigger_event, filters)').eq('action_type', 'whatsapp_template')
  return ((data ?? []) as { rule_id: string; config: unknown; automation_rules: unknown }[]).flatMap((step) => {
    const name = (step.config as { template_name?: string } | null)?.template_name
    if (!name) return []
    const rule = step.automation_rules as { trigger?: unknown; trigger_event?: string | null; filters?: unknown } | null
    return [{ name, ruleId: step.rule_id, campaign: rule ? isBulkAtom(ruleAtom(rule as Parameters<typeof ruleAtom>[0])) : false }]
  })
}
