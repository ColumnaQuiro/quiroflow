import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { segmentAudience } from '~/server/utils/segmentAudience'
import { asAudienceRef, asAudienceRefs, asPatientIds } from '~/utils/automationAudience'
import { FILTER_KEYS, filtersInUse, type FilterKey } from '~/utils/automationCatalog'
import { sanitizeAudienceRules, type AudienceRules } from '~/utils/audienceRules'

// "N patients match today" for a segment trigger, while it is being edited
// (the filters come from the builder, saved or not), and the marketing split
// the activation dialog shows.
//
// Counted with the service role, like the enrolment it predicts -- a
// receptionist whose own patient list is scoped still configures outreach to
// the whole clinic. The names in `sample` go back through the caller's own
// client, so "See the list" never shows a patient they could not open.
/** At most this many "quedan N" counts per request: each one is a count of its own. */
const CUMULATIVE_ROWS = 12

export default defineEventHandler(async (event) => {
  const body = await readBody<{ filters?: Record<string, unknown>; isMarketing?: boolean; ruleId?: string; entryMode?: string; audience?: unknown; exclude?: unknown; patientIds?: unknown; cumulative?: boolean; rules?: unknown }>(event)
  const { supabase, teamMember } = await requirePermission(event, 'communication_config')
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)

  // A saved list or segment, or patients chosen one by one, when the send is
  // aimed at those; else its conditions -- or, for a rule not edited since
  // they came in, its filters.
  const rules = sanitizeAudienceRules(body?.rules)
  const audience = await segmentAudience(service, accountId, (body?.filters ?? {}) as never, body?.isMarketing === true, {
    audience: asAudienceRef(body?.audience),
    exclude: asAudienceRefs(body?.exclude),
    patient_ids: asPatientIds(body?.patientIds),
    rules,
  })

  // Who will not enter again under "only those who have not been through
  // here yet" (once_ever): everyone with a run of this rule already.
  let alreadyIn = 0
  if (body?.ruleId && body.entryMode !== 'every_time' && audience.ids.length) {
    const { data: rule } = await supabase.from('automation_rules').select('id').eq('id', body.ruleId).eq('account_id', accountId).maybeSingle()
    if (rule) {
      const statuses = body.entryMode === 'one_at_a_time' ? ['running', 'failed'] : ['running', 'failed', 'done', 'cancelled']
      const { data: runs } = await service.from('automation_sequence_runs').select('patient_id').eq('rule_id', rule.id).in('status', statuses).not('patient_id', 'is', null)
      const inside = new Set((runs ?? []).map((r) => r.patient_id))
      alreadyIn = audience.ids.filter((id) => inside.has(id)).length
    }
  }

  // `cumulative`: how many are left after each filter row, in the order the
  // editor shows them (filtersInUse), for a "quedan N" beside each. Each is
  // segmentAudience itself on the rows up to that one, so the last always
  // equals `count` and none can disagree with what the send would do. A
  // send aimed at a list or at chosen patients asks no filters: none.
  let cumulative: { key: FilterKey; count: number }[] | undefined
  // With conditions: how many are left after each row of "all of these", the
  // same way -- segmentAudience on the rows up to that one. Only that block:
  // an "or also" group adds people and "never" takes them away, so a running
  // count through them would not read as "quedan". Capped, as each is a count.
  let cumulativeRules: number[] | undefined
  const named = !!asAudienceRef(body?.audience) || asPatientIds(body?.patientIds).length > 0
  if (body?.cumulative === true && rules && !named) {
    const rows = rules.all.slice(0, CUMULATIVE_ROWS)
    const onlyAll = !(rules.any_of ?? []).length && !(rules.never ?? []).length
    cumulativeRules = await Promise.all(
      rows.map((_, i) => {
        if (onlyAll && i === rules.all.length - 1) return Promise.resolve(audience.ids.length)
        const prefix: AudienceRules = { all: rules.all.slice(0, i + 1), any_of: [], never: [] }
        return segmentAudience(service, accountId, {} as never, body?.isMarketing === true, { rules: prefix }).then((a) => a.ids.length)
      }),
    )
  } else if (body?.cumulative === true && !rules) {
    const filters = (body?.filters ?? {}) as Record<string, unknown>
    const rows = named ? [] : filtersInUse(filters)
    const prefix = (n: number) => {
      const out: Record<string, unknown> = {}
      for (const key of rows.slice(0, n)) for (const k of FILTER_KEYS[key]) if (k in filters) out[k] = filters[k]
      return out
    }
    const counts = await Promise.all(
      rows.map((_, i) => (i === rows.length - 1 ? Promise.resolve(audience.ids.length) : segmentAudience(service, accountId, prefix(i + 1) as never, body?.isMarketing === true).then((a) => a.ids.length))),
    )
    cumulative = rows.map((key, i) => ({ key, count: counts[i]! }))
  }

  const { data: sample } = audience.ids.length
    ? await supabase.from('patients').select('id, first_name, last_name').in('id', audience.ids.slice(0, 50)).order('first_name')
    : { data: [] }

  return {
    count: audience.ids.length,
    // Chosen one by one: how many were chosen, so the count can say how many
    // of them the send's gates leave out (consent, archived, minors).
    chosen: asAudienceRef(body?.audience) ? null : asPatientIds(body?.patientIds).length || null,
    alreadyIn,
    whatsapp: audience.whatsapp,
    email: audience.email,
    reach: audience.reach,
    sample: (sample ?? []).map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name ?? ''}`.trim() })),
    ...(cumulative ? { cumulative } : {}),
    ...(cumulativeRules ? { cumulativeRules } : {}),
  }
})
