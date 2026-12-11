import type { DraftStep } from '~/utils/automationTree'

// "Duplicate" on an automation (server/api/automations/[id]/duplicate.post.ts):
// a paused copy with the same trigger, settings and steps, and nobody in it.
//
// The steps get new ids. Step ids are unique across every automation
// (saveRuleTree refuses one that belongs to another), and a step hangs from
// its parent by id, so each copy is pointed at the copy of its parent.

/** The steps of an automation with new ids, each still hanging from the copy of its parent. */
export function copyAutomationSteps(steps: readonly DraftStep[], newId: () => string = () => crypto.randomUUID()): DraftStep[] {
  const ids = new Map(steps.map((s) => [s.id, newId()]))
  return steps.map((s) => ({
    ...s,
    id: ids.get(s.id)!,
    config: structuredClone(s.config ?? {}),
    parent_id: s.parent_id ? (ids.get(s.parent_id) ?? s.parent_id) : null,
    branch: s.branch ?? null,
  }))
}

const MAX_NAME = 160
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * "Reminder (copy)", or "(copy 2)", "(copy 3)"... the first one no automation
 * on the account has. A copy of a copy counts on from the original's name
 * rather than growing "(copy) (copy)". `suffix` is the word in the language of
 * whoever pressed it.
 */
export function copyAutomationName(name: string, suffix: string, taken: Iterable<string>): string {
  const word = suffix.trim() || 'copy'
  const base = name.trim().replace(new RegExp(`\\s*\\(${escapeRegExp(word)}(?: \\d+)?\\)$`, 'i'), '') || name.trim()
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()))
  for (let n = 1; ; n++) {
    const tag = n === 1 ? ` (${word})` : ` (${word} ${n})`
    const candidate = base.slice(0, MAX_NAME - tag.length).trimEnd() + tag
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}
