import { describe, expect, it } from 'vitest'
import { AUDIENCE_FIELDS, FIELD_GROUPS, conditionIncomplete, legacyFiltersToRules, newCondition, rulesAreEmpty, rulesRespectRecallQueue, rulesToLegacyFilters, sanitizeAudienceRules, sanitizeCondition, eventConditions, segmentConditions } from '../../utils/audienceRules'
import { audienceConditionsText, emptyLookup } from '../../utils/automationDescribe'
import { FILTERS, FILTER_KEYS, defaultFilterValue } from '../../utils/automationCatalog'

// The conditions one SQL evaluator answers (audience_rule_ids), and the old
// automation filters turned into them, so an old rule is counted and enrolled
// by the same code as a new one.

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('legacyFiltersToRules', () => {
  it('turns a recall segment into last visit, next appointment and nothing sent lately', () => {
    const { rules, unconverted } = legacyFiltersToRules({ last_visit_before_days: 90, has_future_appointment: false, no_whatsapp_sent_days: 14 })
    expect(unconverted).toEqual([])
    expect(rules.all).toEqual([
      { field: 'last_visit', op: 'more_than_days', value: 90 },
      { field: 'next_appointment', op: 'has_not' },
      { field: 'whatsapp_last_sent', op: 'none_in_days', value: 14 },
    ])
  })

  it('counts only the chosen visit types in every visit-history condition, and asks for at least one of them', () => {
    const { rules } = legacyFiltersToRules({ visit_type_ids: [A], min_visits: 2, last_visit_within_days: 120 })
    expect(rules.all).toEqual([
      { field: 'visits_count', op: 'gte', value: 1, types: [A] },
      { field: 'visits_count', op: 'gte', value: 2, types: [A] },
      { field: 'last_visit', op: 'less_than_days', value: 120, types: [A] },
    ])
  })

  it('maps the record filters', () => {
    const { rules, unconverted } = legacyFiltersToRules({
      tag_contains: 'vip',
      balance: 'debit',
      membership_active: true,
      membership_ids: [A],
      clinic_ids: [B],
      care_plan_overdue_days: 7,
      patient_type_ids: [A],
      age_min: 18,
      age_max: 65,
      has_email: true,
      has_phone: false,
      marketing_channels_any: ['whatsapp'],
      bono_active: true,
      care_plan_state: 'active',
    })
    expect(unconverted).toEqual([])
    expect(rules.all).toContainEqual({ field: 'tags', op: 'contains', value: 'vip' })
    expect(rules.all).toContainEqual({ field: 'balance', op: 'is', value: 'owes' })
    expect(rules.all).toContainEqual({ field: 'membership', op: 'yes', value: [A] })
    expect(rules.all).toContainEqual({ field: 'location', op: 'in', value: [B] })
    expect(rules.all).toContainEqual({ field: 'care_plan', op: 'overdue_days', value: 7 })
    expect(rules.all).toContainEqual({ field: 'age', op: 'gte', value: 18 })
    expect(rules.all).toContainEqual({ field: 'age', op: 'lte', value: 65 })
    expect(rules.all).toContainEqual({ field: 'has_phone', op: 'no' })
    expect(rules.all).toContainEqual({ field: 'marketing', op: 'is', value: 'whatsapp' })
    expect(rules.all).toContainEqual({ field: 'bono', op: 'yes' })
  })

  it('leaves "not in a list or segment" out of everyone, whatever else matches', () => {
    const ref = { kind: 'list', id: A }
    const { rules } = legacyFiltersToRules({ in_audiences: [ref], not_in_audiences: [{ kind: 'segment', id: B }] })
    expect(rules.all).toEqual([{ field: 'audience', op: 'in_any', value: [ref] }])
    expect(rules.never).toEqual([{ field: 'audience', op: 'in_any', value: [{ kind: 'segment', id: B }] }])
  })

  it('names what it cannot convert, so the caller keeps the old check instead of widening the rule', () => {
    expect(legacyFiltersToRules({ appointment_type_ids: [A], last_visit_before_days: 30 }).unconverted).toEqual(['appointment_type_ids'])
    expect(legacyFiltersToRules({ something_new: 1 }).unconverted).toEqual(['something_new'])
    // Empty values are not filters.
    expect(legacyFiltersToRules({ clinic_ids: [], tag_contains: undefined }).unconverted).toEqual([])
  })

  it('converts every filter a group send can be given', () => {
    for (const def of FILTERS.filter((f) => f.segment)) {
      const filters = defaultFilterValue(def.key)
      const { unconverted } = legacyFiltersToRules(filters)
      expect({ filter: def.key, keys: FILTER_KEYS[def.key], unconverted }).toEqual({ filter: def.key, keys: FILTER_KEYS[def.key], unconverted: [] })
    }
  })
})

describe('sanitizeAudienceRules', () => {
  it('keeps known conditions and drops unknown ones rather than widening the rule', () => {
    const r = sanitizeAudienceRules({
      all: [{ field: 'last_visit', op: 'more_than_days', value: '90' }, { field: 'nope', op: 'x' }, { field: 'last_visit', op: 'drop' }],
      any_of: [[{ field: 'tags', op: 'any_of', value: ['VIP', ' ', 3] }], []],
      never: [{ field: 'balance', op: 'is', value: 'owes' }],
    })
    expect(r).toEqual({
      all: [{ field: 'last_visit', op: 'more_than_days', value: 90 }],
      any_of: [[{ field: 'tags', op: 'any_of', value: ['VIP'] }]],
      never: [{ field: 'balance', op: 'is', value: 'owes' }],
    })
  })

  it('checks each value against its operator', () => {
    expect(sanitizeCondition({ field: 'created', op: 'before', value: '2026-13-x' })).toBeNull()
    expect(sanitizeCondition({ field: 'created', op: 'before', value: '2026-03-01' })).toEqual({ field: 'created', op: 'before', value: '2026-03-01' })
    expect(sanitizeCondition({ field: 'appointment_type', op: 'last_is', value: [A, 'not-a-uuid'] })).toEqual({ field: 'appointment_type', op: 'last_is', value: [A] })
    expect(sanitizeCondition({ field: 'missed_appointments', op: 'at_least_in_days', value: { count: '2', days: 60 } })).toEqual({ field: 'missed_appointments', op: 'at_least_in_days', value: { count: 2, days: 60 } })
    expect(sanitizeCondition({ field: 'balance', op: 'is', value: 'rich' })).toBeNull()
    expect(sanitizeCondition({ field: 'status', op: 'in', value: ['inactive', 'gone'] })).toEqual({ field: 'status', op: 'in', value: ['inactive'] })
    // Types only where a visit history is counted.
    expect(sanitizeCondition({ field: 'last_visit', op: 'never', types: [A] })).toEqual({ field: 'last_visit', op: 'never', types: [A] })
    expect(sanitizeCondition({ field: 'age', op: 'gte', value: 5, types: [A] })).toEqual({ field: 'age', op: 'gte', value: 5 })
  })

  it('never stores "everyone, or also a group": the group takes the empty main block', () => {
    const group = [{ field: 'bono', op: 'yes' }]
    expect(sanitizeAudienceRules({ all: [], any_of: [group, [{ field: 'has_app', op: 'yes' }], [{ field: 'app', op: 'yes' }]] })).toEqual({ all: group, any_of: [[{ field: 'app', op: 'yes' }]], never: [] })
  })

  it('an empty set of rules is everyone', () => {
    expect(rulesAreEmpty({ all: [], any_of: [[]], never: [] })).toBe(true)
    expect(rulesAreEmpty({ all: [], never: [{ field: 'bono', op: 'yes' }] })).toBe(false)
  })
})

describe('the catalog', () => {
  it('puts every field in a group, with a label, a hint, an example and at least one operator', () => {
    const groups = new Set(FIELD_GROUPS.map((g) => g.key))
    for (const f of AUDIENCE_FIELDS) {
      expect(groups.has(f.group), f.field).toBe(true)
      expect(f.label[1] && f.hint[1] && f.example[1], f.field).toBeTruthy()
      expect(f.ops.length, f.field).toBeGreaterThan(0)
    }
    expect(new Set(AUDIENCE_FIELDS.map((f) => f.field)).size).toBe(AUDIENCE_FIELDS.length)
  })
})

describe('segmentConditions', () => {
  it('reads the conditions once the editor wrote them, and the old filters before', () => {
    const rules = { all: [{ field: 'bono', op: 'yes' }], any_of: [], never: [] }
    expect(segmentConditions({ filters: { tag_contains: 'vip' }, rules }).rules).toEqual(rules)
    expect(segmentConditions({ filters: { tag_contains: 'vip' } }).rules.all).toEqual([{ field: 'tags', op: 'contains', value: 'vip' }])
    // Emptied in the editor is everyone, not "fall back to the filters".
    expect(rulesAreEmpty(segmentConditions({ filters: { tag_contains: 'vip' }, rules: { all: [] } }).rules)).toBe(true)
  })
})

describe('rulesToLegacyFilters', () => {
  it('gives back every filter a group send can be given, unchanged', () => {
    for (const def of FILTERS.filter((f) => f.segment)) {
      // An empty list or text is no filter at all ("Tipo de visita" with none ticked).
      const filters = Object.fromEntries(Object.entries(defaultFilterValue(def.key)).filter(([, v]) => v !== '' && !(Array.isArray(v) && v.length === 0)))
      const { filters: back, unconverted } = rulesToLegacyFilters(legacyFiltersToRules(filters).rules)
      expect({ filter: def.key, back, unconverted }).toEqual({ filter: def.key, back: filters, unconverted: [] })
    }
  })

  it('keeps a recall and a visit-type send as they were', () => {
    const recall = { last_visit_before_days: 90, has_future_appointment: false, no_whatsapp_sent_days: 14 }
    expect(rulesToLegacyFilters(legacyFiltersToRules(recall).rules).filters).toEqual(recall)
    const typed = { visit_type_ids: [A], min_visits: 2, last_visit_within_days: 120 }
    expect(rulesToLegacyFilters(legacyFiltersToRules(typed).rules).filters).toEqual(typed)
  })

  it('names what an old filter cannot say, so a segment is not saved wider', () => {
    const missed = { field: 'missed_appointments', op: 'any_in_days', value: 60 }
    const orAlso = { field: 'bono', op: 'yes' }
    const neverBalance = { field: 'balance', op: 'is', value: 'owes' }
    const r = rulesToLegacyFilters({ all: [{ field: 'tags', op: 'contains', value: 'vip' }, missed], any_of: [[orAlso]], never: [neverBalance] })
    expect(r.filters).toEqual({ tag_contains: 'vip' })
    expect(r.unconverted).toEqual([orAlso, missed, neverBalance])
    // Two visit conditions counting different types: the old filters have one list for both.
    const split = rulesToLegacyFilters({ all: [{ field: 'last_visit', op: 'never', types: [A] }, { field: 'visits_count', op: 'gte', value: 2, types: [B] }] })
    expect(split.unconverted).toHaveLength(2)
  })
})

describe('the editor helpers', () => {
  it('asks the Recalls queue for a service recall only', () => {
    const recall = { all: [{ field: 'last_visit', op: 'more_than_days', value: 90 }] }
    expect(rulesRespectRecallQueue(recall, false)).toBe(true)
    expect(rulesRespectRecallQueue(recall, true)).toBe(false)
    expect(rulesRespectRecallQueue({ all: [{ field: 'last_visit', op: 'less_than_days', value: 90 }] }, false)).toBe(false)
  })

  it('starts every field with a value its own sanitizer keeps', () => {
    for (const f of AUDIENCE_FIELDS) {
      const c = newCondition(f.field)!
      expect(sanitizeCondition(c), f.field).not.toBeNull()
    }
  })

  it('flags a row whose list was left empty', () => {
    expect(conditionIncomplete({ field: 'appointment_type', op: 'last_is', value: [] })).toBe(true)
    expect(conditionIncomplete({ field: 'appointment_type', op: 'last_is', value: [A] })).toBe(false)
    // No membership chosen is "any membership".
    expect(conditionIncomplete({ field: 'membership', op: 'yes', value: [] })).toBe(false)
    expect(conditionIncomplete({ field: 'tags', op: 'contains', value: ' ' })).toBe(true)
  })

  it('says the conditions in a line', () => {
    const t = (_en: string, es: string) => es
    const lookup = { ...emptyLookup(), appointmentTypes: [{ id: A, name: 'Ajuste' }] }
    expect(
      audienceConditionsText(t, { all: [{ field: 'last_visit', op: 'more_than_days', value: 90 }, { field: 'appointment_type', op: 'last_is', value: [A] }], any_of: [[{ field: 'bono', op: 'yes' }]], never: [{ field: 'balance', op: 'is', value: 'owes' }] }, lookup),
    ).toBe('Última visita hace más de 90 días · Tipo de cita la última fue Ajuste; o también: Bono con sesiones sí; nunca: Saldo es debe dinero')
  })

  // An event's "And the patient…" (filters.rules): nothing to ask when empty,
  // and never "active patients only" behind the person's back.
  it('event conditions ask nothing when empty and do not narrow to active patients', () => {
    expect(eventConditions(null)).toBeNull()
    expect(eventConditions({ all: [] })).toBeNull()
    const tag = { field: 'tags', op: 'contains', value: 'vip' }
    expect(eventConditions({ all: [tag] })?.all).toEqual([tag, { field: 'status', op: 'not_in', value: [] }])
    const archived = { field: 'status', op: 'in', value: ['inactive'] }
    expect(eventConditions({ all: [tag, archived] })?.all).toEqual([tag, archived])
    // Only a "never": the added status row is what "all of these" holds -- everyone, less them.
    expect(eventConditions({ all: [], never: [tag] })).toMatchObject({ all: [{ field: 'status' }], never: [tag] })
  })
})
