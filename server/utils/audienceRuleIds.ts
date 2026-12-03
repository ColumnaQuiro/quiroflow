import type { AudienceRules } from '~/utils/audienceRules'

// The patients of an account matching a set of conditions, from the one SQL
// evaluator (audience_rule_ids, 20261129074502). Paged: PostgREST caps a
// response at 1,000 rows, and a clinic's audience can be larger.
//
// With the service role the function sees the whole account; with a member's
// client it answers only within their account and patients scope.

const PAGE = 1000

export async function audienceRuleIds(client: any, accountId: string, rules: AudienceRules, patientId?: string | null): Promise<Set<string>> {
  const ids = new Set<string>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .rpc('audience_rule_ids', { p_account: accountId, p_rules: rules, p_patient: patientId ?? null })
      .order('patient_id')
      .range(from, from + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as { patient_id: string }[]
    for (const r of rows) ids.add(r.patient_id)
    if (rows.length < PAGE) break
  }
  return ids
}
