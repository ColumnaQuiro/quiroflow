// A `branch` step's question, answered against what is true of the person at
// the moment the run reaches it.
//
// Pure: the server gathers the facts (server/utils/automationEngine.ts), this
// decides. Kept apart so the rules of comparison -- which are easy to get
// subtly wrong, and decide who is messaged -- are testable without a
// database.

export type ConditionOp =
  | 'is'
  | 'is_not'
  | 'contains'
  | 'not_contains'
  | 'in'
  | 'not_in'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'is_true'
  | 'is_false'

export interface Condition {
  field: string
  op: ConditionOp
  value?: unknown
  /** 'doc_answer': which form, and which question on it. 'doc_completed': which form. */
  doc_template_id?: string
  doc_field_id?: string
  /**
   * 'doc_completed' only: count just the copies filled in since the
   * automation started, for a form that is asked again and again (a progress review).
   * Without it, filled in once is filled in.
   */
  since_start?: boolean
  /** 'lead_answer' only: the question, as its {{answer_…}} key (answerKey). */
  answer_key?: string
}

export interface BranchConfig {
  match?: 'all' | 'any'
  conditions?: Condition[]
}

/**
 * Every field a condition can name. The engine only computes the ones a
 * branch actually uses; an unknown field reads as undefined and fails its
 * test, so a typo sends people down "no" rather than "yes".
 */
export const CONDITION_FIELDS = [
  // Patient
  'tags',
  'patient_type_ids',
  'marketing_channels',
  'has_future_appointment',
  'total_visits',
  'balance_cents',
  'membership_active',
  'appointment_type_id',
  'practitioner_id',
  // Either
  'replied_since_start',
  // Every WhatsApp this automation sent them since it started failed: most
  // often a number with no WhatsApp at all (Meta's 131026), where the lead
  // would otherwise get nothing. Put a short wait before the branch: Meta
  // reports a failed delivery a moment after the send.
  'whatsapp_undeliverable',
  'email_opened_since_start',
  'email_clicked_since_start',
  // What they wrote back on WhatsApp since the run started, every message --
  // a quick-reply button's tap arrives as its title ("Prefiero que me
  // llaméis"), so this is how a branch follows the button they pressed.
  'reply_text',
  // The hour on the clinic's clock as the run reaches the branch, 0-23: a
  // "good morning" template before 12:00, "good afternoon" after.
  'clinic_hour',
  'has_email',
  'has_phone',
  // Lead
  'lead_stage',
  'lead_source',
  'lead_channel',
  // An answer on the lead form they came in through (a Meta lead ad's
  // questions): "how soon do you want to be seen, 1 to 10?" decides which
  // first message they get.
  'lead_answer',
  // An answer on a form the automation sent: a review request for whoever
  // scored the visit 8 or more, a call for whoever scored it low.
  'doc_answer',
  // Whether they have filled in a form: "send the form; one week before the
  // visit, remind whoever has not filled it in". Ever, unless the condition
  // says only since the automation started (since_start).
  'doc_completed',
  // Conditions on the patient, as a group send has them (value: AudienceRules),
  // answered by audience_rule_ids for this one patient.
  'patient_rules',
] as const

export type ConditionField = (typeof CONDITION_FIELDS)[number]

/**
 * Whether the WhatsApp messages a run sent never reached the person: at least
 * one was sent and every one of them failed. A message still 'sent' (accepted,
 * not yet reported) counts as reaching them, so the branch errs towards "no".
 */
export function whatsappUndeliverable(statuses: (string | null | undefined)[]): boolean {
  return statuses.length > 0 && statuses.every((s) => s === 'failed')
}
/**
 * Keyed by factKey(), not by field: a branch may ask about two answers, and
 * both are 'doc_answer'.
 */
export type ConditionFacts = Partial<Record<ConditionField, unknown>> & { [key: string]: unknown }

/** Where a condition's fact is kept in ConditionFacts. */
export function factKey(c: Pick<Condition, 'field' | 'doc_template_id' | 'doc_field_id' | 'answer_key' | 'since_start'> & { value?: unknown }): string {
  if (c.field === 'doc_answer') return `doc_answer:${c.doc_template_id ?? ''}:${c.doc_field_id ?? ''}`
  if (c.field === 'doc_completed') return `doc_completed:${c.doc_template_id ?? ''}${c.since_start ? ':since_start' : ''}`
  if (c.field === 'lead_answer') return `lead_answer:${c.answer_key ?? ''}`
  // Two of them in one branch ask different things: keyed by what they ask.
  if (c.field === 'patient_rules') return `patient_rules:${JSON.stringify(c.value ?? null)}`
  return c.field
}

/**
 * A fact as a number, for at least / at most. A lead form's answers are free
 * text, so "8", " 8 " and "8/10" all read as 8, and a multiple-choice option
 * like "10: lo antes posible" or "10 (Lo antes posible)" as 10. "Dentro de 2
 * semanas" is not a number and fails every comparison, as does a range
 * option ("4-6: sin prisa" -- which end would it be?) and a blank answer
 * (Number('') is 0, which would have put somebody who wrote nothing at the
 * bottom of the scale rather than nowhere on it).
 */
function asNumber(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return Number(v)
  const m = v.trim().match(/^-?\d+(?:[.,]\d+)?(?=$|[\s/:(])/)
  return m ? Number(m[0].replace(',', '.')) : Number.NaN
}

const lower = (v: unknown) => String(v ?? '').toLowerCase()

export function conditionHolds(actual: unknown, op: ConditionOp, expected: unknown): boolean {
  switch (op) {
    case 'is_true':
      return actual === true
    case 'is_false':
      return actual === false
    case 'is':
      if (Array.isArray(actual)) return actual.some((a) => lower(a) === lower(expected))
      if (typeof actual === 'boolean' || typeof actual === 'number') return actual === expected
      return actual !== undefined && actual !== null && lower(actual) === lower(expected)
    case 'is_not':
      if (actual === undefined) return false
      return !conditionHolds(actual, 'is', expected)
    case 'contains':
      // Same "contains, case-insensitive" meaning as the tag_contains filter:
      // patients.tags holds messy imported values like "1x10|No contactar".
      if (Array.isArray(actual)) return actual.some((a) => lower(a).includes(lower(expected)))
      return typeof actual === 'string' && lower(actual).includes(lower(expected))
    case 'not_contains':
      if (actual === undefined || actual === null) return false
      return !conditionHolds(actual, 'contains', expected)
    case 'in':
      // A list of facts (a patient's types) is in when any one of them is.
      if (Array.isArray(actual)) return Array.isArray(expected) && actual.some((a) => expected.some((e) => lower(e) === lower(a)))
      return Array.isArray(expected) && actual !== undefined && actual !== null && expected.some((e) => lower(e) === lower(actual))
    case 'not_in':
      if (Array.isArray(actual)) return Array.isArray(expected) && !actual.some((a) => expected.some((e) => lower(e) === lower(a)))
      return Array.isArray(expected) && actual !== undefined && actual !== null && !expected.some((e) => lower(e) === lower(actual))
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = asNumber(actual)
      const b = Number(expected)
      if (actual === undefined || actual === null || !Number.isFinite(a) || !Number.isFinite(b)) return false
      return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b
    }
    default:
      return false
  }
}

/**
 * "yes" or "no". A branch with no conditions is "yes" -- it asks nothing, so
 * nothing is false -- which keeps a half-built branch from silently routing
 * everyone down the other side.
 */
export function evaluateBranch(config: BranchConfig | null | undefined, facts: ConditionFacts): boolean {
  const conditions = config?.conditions ?? []
  if (conditions.length === 0) return true
  const results = conditions.map((c) => conditionHolds(facts[factKey(c)], c.op, c.value))
  return config?.match === 'any' ? results.some(Boolean) : results.every(Boolean)
}

/** The fields a branch reads, so only those are looked up. */
export function fieldsUsed(config: BranchConfig | null | undefined): Set<string> {
  return new Set((config?.conditions ?? []).map((c) => c.field))
}
