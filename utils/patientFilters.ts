import { rulesAreEmpty, sanitizeAudienceRules, type AudienceRules } from './audienceRules'

// The patient list's filters, in the three shapes they take:
//
//  - PatientFilterForm: what the toolbar binds to. Every key present, '' or
//    false meaning "not filtering", because a <select> v-model wants a string.
//  - PatientFilters: only the keys that filter, with status left out when it
//    is the default 'active'. This is what goes to patients_matching
//    (20261022173310_patient_segments.sql), what a segment saves, and what
//    two filter sets are compared as.
//  - the URL query: the same keys as strings, so a link to the list -- a
//    segment's included -- opens on the same patients.
//
// A key added here is a key patients_matching has to understand; unknown
// keys are ignored there, so the two can be deployed in either order.
// Custom patient attributes would join as one more key.
//
// list/notList, family, familyBono and marketing came with lists
// (20261105143740_patient_lists_and_audiences.sql). Opening a list is this
// same list filtered by `list`, so a list's members are paged, counted,
// exported and narrowed exactly like any other filter.

export interface PatientFilters {
  /** Left out for the default, active. Active or inactive is set by hand (utils/patientActivity.ts). */
  status?: 'inactive' | 'any'
  q?: string
  tags?: string[]
  /** Patient types (patient_type_members), any of these ids. */
  types?: string[]
  practitioner?: string
  clinic?: string
  lastVisitFrom?: string
  lastVisitTo?: string
  futureAppointment?: 'yes' | 'no'
  bono?: 'active' | 'none'
  bonoSessionsMax?: number
  balance?: 'owing' | 'credit'
  createdFrom?: string
  createdTo?: string
  app?: 'yes' | 'no'
  birthdayThisMonth?: true
  carePlan?: 'on'
  missingContact?: 'email' | 'phone'
  doNotContact?: true
  minors?: true
  list?: string
  notList?: string
  family?: PatientFamilyFilter
  familyBono?: true
  marketing?: 'email' | 'whatsapp' | 'any' | 'none'
  /**
   * Conditions saved from an automation ("Guardar como segmento"), answered
   * by the same evaluator every send uses (audience_rule_ids, through
   * patients_matching). The toolbar does not edit them; it shows them as one
   * chip that can be taken off.
   */
  rules?: AudienceRules
}

/** What the family filter asks: anyone linked, nobody, or a relation the OTHER person has to them. */
export type PatientFamilyFilter = 'linked' | 'none' | 'parent' | 'child' | 'partner' | 'sibling'
export const FAMILY_FILTERS: readonly PatientFamilyFilter[] = ['linked', 'none', 'parent', 'child', 'partner', 'sibling']

export interface PatientFilterForm {
  status: 'active' | 'inactive' | 'any'
  q: string
  tags: string[]
  types: string[]
  practitioner: string
  clinic: string
  lastVisitFrom: string
  lastVisitTo: string
  futureAppointment: '' | 'yes' | 'no'
  bono: '' | 'active' | 'none'
  bonoSessionsMax: string
  balance: '' | 'owing' | 'credit'
  createdFrom: string
  createdTo: string
  app: '' | 'yes' | 'no'
  birthdayThisMonth: boolean
  carePlan: '' | 'on'
  missingContact: '' | 'email' | 'phone'
  doNotContact: boolean
  minors: boolean
  list: string
  notList: string
  family: '' | PatientFamilyFilter
  familyBono: boolean
  marketing: '' | 'email' | 'whatsapp' | 'any' | 'none'
  rules: AudienceRules | null
}

export function emptyFilterForm(): PatientFilterForm {
  return {
    status: 'active',
    q: '',
    tags: [],
    types: [],
    practitioner: '',
    clinic: '',
    lastVisitFrom: '',
    lastVisitTo: '',
    futureAppointment: '',
    bono: '',
    bonoSessionsMax: '',
    balance: '',
    createdFrom: '',
    createdTo: '',
    app: '',
    birthdayThisMonth: false,
    carePlan: '',
    missingContact: '',
    doNotContact: false,
    minors: false,
    list: '',
    notList: '',
    family: '',
    familyBono: false,
    marketing: '',
    rules: null,
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined
}
function date(value: unknown): string | undefined {
  return typeof value === 'string' && DATE.test(value) ? value : undefined
}
function uuid(value: unknown): string | undefined {
  return typeof value === 'string' && UUID.test(value) ? value : undefined
}
function truthy(value: unknown): true | undefined {
  return value === true || value === 'true' || value === '1' ? true : undefined
}

/**
 * Only what filters, in a fixed key order, with anything malformed dropped --
 * a hand-edited URL or a segment saved by another version cannot send the
 * database a date it cannot cast.
 */
export function normalizeFilters(input: Record<string, unknown>): PatientFilters {
  const out: PatientFilters = {}
  const status = oneOf(input.status, ['inactive', 'any'] as const)
  if (status) out.status = status
  // `activity` (the 60-day rule, 7-20 Dec 2026) is no longer read: a link or
  // a segment saved with it opens on its status alone.
  const q = typeof input.q === 'string' ? input.q.trim() : ''
  if (q) out.q = q
  const rawTags = Array.isArray(input.tags) ? input.tags : typeof input.tags === 'string' ? input.tags.split(',') : []
  const tags = [...new Set(rawTags.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean))].sort()
  if (tags.length) out.tags = tags
  const rawTypes = Array.isArray(input.types) ? input.types : typeof input.types === 'string' ? input.types.split(',') : []
  const types = [...new Set(rawTypes.map((x) => uuid(typeof x === 'string' ? x.trim() : x)).filter((x): x is string => !!x))].sort()
  if (types.length) out.types = types
  const practitioner = uuid(input.practitioner)
  if (practitioner) out.practitioner = practitioner
  const clinic = input.clinic === 'all' ? 'all' : uuid(input.clinic)
  if (clinic) out.clinic = clinic
  const lastVisitFrom = date(input.lastVisitFrom)
  if (lastVisitFrom) out.lastVisitFrom = lastVisitFrom
  const lastVisitTo = date(input.lastVisitTo)
  if (lastVisitTo) out.lastVisitTo = lastVisitTo
  const futureAppointment = oneOf(input.futureAppointment, ['yes', 'no'] as const)
  if (futureAppointment) out.futureAppointment = futureAppointment
  const bono = oneOf(input.bono, ['active', 'none'] as const)
  if (bono) out.bono = bono
  // Only meaningful with a live bono: "none left" is bono=none.
  const max = typeof input.bonoSessionsMax === 'number' ? input.bonoSessionsMax : Number.parseInt(String(input.bonoSessionsMax ?? ''), 10)
  if (bono === 'active' && Number.isInteger(max) && max >= 0) out.bonoSessionsMax = max
  const balance = oneOf(input.balance, ['owing', 'credit'] as const)
  if (balance) out.balance = balance
  const createdFrom = date(input.createdFrom)
  if (createdFrom) out.createdFrom = createdFrom
  const createdTo = date(input.createdTo)
  if (createdTo) out.createdTo = createdTo
  const app = oneOf(input.app, ['yes', 'no'] as const)
  if (app) out.app = app
  if (truthy(input.birthdayThisMonth)) out.birthdayThisMonth = true
  if (oneOf(input.carePlan, ['on'] as const)) out.carePlan = 'on'
  const missingContact = oneOf(input.missingContact, ['email', 'phone'] as const)
  if (missingContact) out.missingContact = missingContact
  if (truthy(input.doNotContact)) out.doNotContact = true
  if (truthy(input.minors)) out.minors = true
  const list = uuid(input.list)
  if (list) out.list = list
  const notList = uuid(input.notList)
  if (notList && notList !== list) out.notList = notList
  const family = oneOf(input.family, FAMILY_FILTERS)
  if (family) out.family = family
  if (truthy(input.familyBono)) out.familyBono = true
  const marketing = oneOf(input.marketing, ['email', 'whatsapp', 'any', 'none'] as const)
  if (marketing) out.marketing = marketing
  // In the URL they travel as JSON; nothing that does not read as conditions survives.
  let rawRules: unknown = input.rules
  if (typeof rawRules === 'string') {
    try {
      rawRules = JSON.parse(rawRules)
    } catch {
      rawRules = null
    }
  }
  const rules = rawRules && typeof rawRules === 'object' ? sanitizeAudienceRules(rawRules) : null
  if (rules && !rulesAreEmpty(rules)) out.rules = rules
  return out
}

export function formToFilters(form: PatientFilterForm): PatientFilters {
  return normalizeFilters({ ...form })
}

export function filtersToForm(filters: PatientFilters): PatientFilterForm {
  const f = normalizeFilters({ ...filters })
  return {
    ...emptyFilterForm(),
    ...f,
    status: f.status ?? 'active',
    tags: f.tags ?? [],
    types: f.types ?? [],
    bonoSessionsMax: f.bonoSessionsMax === undefined ? '' : String(f.bonoSessionsMax),
    birthdayThisMonth: !!f.birthdayThisMonth,
    doNotContact: !!f.doNotContact,
    minors: !!f.minors,
    familyBono: !!f.familyBono,
    rules: f.rules ?? null,
  }
}

/** The query string for a set of filters: tags comma-joined, flags as 1. */
export function filtersToQuery(filters: PatientFilters): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(normalizeFilters({ ...filters }))) {
    if (Array.isArray(value)) out[key] = value.join(',')
    else if (value && typeof value === 'object') out[key] = JSON.stringify(value)
    else if (value === true) out[key] = '1'
    else out[key] = String(value)
  }
  return out
}

export function filtersFromQuery(query: Record<string, unknown>): PatientFilters {
  const flat: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(query)) flat[key] = Array.isArray(value) ? value[0] : value
  return normalizeFilters(flat)
}

/** Whether the query names any filter at all (a bare ?segment= does not). */
export function queryHasFilters(query: Record<string, unknown>): boolean {
  return Object.keys(filtersFromQuery(query)).length > 0
}

export function sameFilters(a: PatientFilters, b: PatientFilters): boolean {
  return JSON.stringify(normalizeFilters({ ...a })) === JSON.stringify(normalizeFilters({ ...b }))
}

/**
 * How many filters are on, for a button that says so. The search and the
 * status are not counted (both show on the list itself), a from–to range is
 * one, each tag and each type is one, and every clinic is no filter.
 */
export function countPatientFilters(filters: PatientFilters): number {
  const { q: _q, status: _status, tags, types, clinic, lastVisitFrom, lastVisitTo, createdFrom, createdTo, bonoSessionsMax: _max, ...single } = normalizeFilters({ ...filters })
  return (
    Object.keys(single).length +
    (tags?.length ?? 0) +
    (types?.length ?? 0) +
    (clinic && clinic !== 'all' ? 1 : 0) +
    (lastVisitFrom || lastVisitTo ? 1 : 0) +
    (createdFrom || createdTo ? 1 : 0)
  )
}

/** The keys edited in the "More filters" panel rather than on the toolbar. */
export const MORE_FILTER_KEYS: (keyof PatientFilters)[] = [
  'tags',
  'types',
  'clinic',
  'lastVisitFrom',
  'lastVisitTo',
  'futureAppointment',
  'bono',
  'bonoSessionsMax',
  'createdFrom',
  'createdTo',
  'app',
  'birthdayThisMonth',
  'notList',
  'family',
  'familyBono',
  'marketing',
]
