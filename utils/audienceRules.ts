import type { Pair } from '~/utils/automationCatalog'

// Who a group automation, a one-off send or a saved segment reaches: rows of
// {field, op, value} in three groups, evaluated in one place, the SQL
// function audience_rule_ids (20261129074502_audience_rule_ids.sql):
//
//   all     every one of these, for the same patient (none: everyone)
//   any_of  "or also": extra groups, each enough on its own
//   never   any one of these leaves the patient out
//
// Every condition reads as a sentence -- field, how, value: "Última visita
// hace más de 90 días". The catalog below is the fields grouped as the
// picker shows them, each with the operators that make sense for it and an
// example; the SQL is the one place that knows how each is computed.
//
// legacyFiltersToRules turns the filters automations stored before this
// (AutomationFilters: one key per filter, the comparison inside its name)
// into the same conditions, so an old rule and a new one are counted by the
// same code. Keys that need the appointment that started an event
// automation stay with the per-patient evaluator: there is no such
// appointment for a group.

export interface AudienceCondition {
  field: string
  op: string
  value?: unknown
  /** Visit-history conditions: count only visits of these appointment types. */
  types?: string[]
}

export interface AudienceRules {
  all: AudienceCondition[]
  any_of?: AudienceCondition[][]
  never?: AudienceCondition[]
}

/** What the value of an operator is: a number of days, a date, ids from a list… */
export type ConditionValueKind = 'none' | 'days' | 'date' | 'date_range' | 'number' | 'number_range' | 'ids' | 'tags' | 'text' | 'enum' | 'count_days' | 'audiences'

export interface OperatorDef {
  op: string
  label: Pair
  value: ConditionValueKind
}

export type FieldGroup = 'visits' | 'patient' | 'money' | 'care' | 'communication' | 'segments'

export interface FieldDef {
  field: string
  group: FieldGroup
  label: Pair
  hint: Pair
  example: Pair
  ops: OperatorDef[]
  /** Where the ids of an `ids` value come from. */
  options?: 'appointment_types' | 'practitioners' | 'clinics' | 'patient_types' | 'memberships'
  /** For an `enum` value. */
  choices?: { value: string; label: Pair }[]
  /** Can count only visits of some appointment types. */
  byType?: boolean
  /** New with the unified conditions (what PracticeHub had and QuiroFlow did not). */
  isNew?: boolean
}

export const FIELD_GROUPS: { key: FieldGroup; label: Pair }[] = [
  { key: 'visits', label: ['Visits and appointments', 'Visitas y citas'] },
  { key: 'patient', label: ['Patient', 'Paciente'] },
  { key: 'money', label: ['Money', 'Dinero'] },
  { key: 'care', label: ['Care plans, bonos and memberships', 'Planes, bonos y membresías'] },
  { key: 'communication', label: ['Communication', 'Comunicación'] },
  { key: 'segments', label: ['Segments and lists', 'Segmentos y listas'] },
]

const PAST_DATE_OPS: OperatorDef[] = [
  { op: 'more_than_days', label: ['more than … days ago', 'hace más de … días'], value: 'days' },
  { op: 'less_than_days', label: ['less than … days ago', 'hace menos de … días'], value: 'days' },
  { op: 'before', label: ['before', 'antes del'], value: 'date' },
  { op: 'after', label: ['after', 'después del'], value: 'date' },
  { op: 'between', label: ['between', 'entre'], value: 'date_range' },
  { op: 'never', label: ['never', 'nunca'], value: 'none' },
]
const NUMBER_OPS: OperatorDef[] = [
  { op: 'eq', label: ['is', 'es'], value: 'number' },
  { op: 'neq', label: ['is not', 'no es'], value: 'number' },
  { op: 'gt', label: ['more than', 'más de'], value: 'number' },
  { op: 'lt', label: ['less than', 'menos de'], value: 'number' },
  { op: 'gte', label: ['at least', 'al menos'], value: 'number' },
  { op: 'lte', label: ['at most', 'como mucho'], value: 'number' },
  { op: 'between', label: ['between', 'entre'], value: 'number_range' },
]
const IN_OPS: OperatorDef[] = [
  { op: 'in', label: ['is one of', 'es alguno de'], value: 'ids' },
  { op: 'not_in', label: ['is none of', 'no es ninguno de'], value: 'ids' },
]
const APPOINTMENT_OPS: OperatorDef[] = [
  { op: 'last_is', label: ['the last one was', 'la última fue'], value: 'ids' },
  { op: 'next_is', label: ['the next one is', 'la próxima es'], value: 'ids' },
  { op: 'first_is', label: ['the first one was', 'la primera fue'], value: 'ids' },
  { op: 'any_is', label: ['any one was', 'alguna fue'], value: 'ids' },
  { op: 'none_is', label: ['none was', 'ninguna fue'], value: 'ids' },
]
const EVENT_OPS: OperatorDef[] = [
  { op: 'any_in_days', label: ['any in the last … days', 'alguna en los últimos … días'], value: 'days' },
  { op: 'none_in_days', label: ['none in the last … days', 'ninguna en los últimos … días'], value: 'days' },
  { op: 'at_least_in_days', label: ['at least … in … days', 'al menos … en … días'], value: 'count_days' },
]
const YES_NO: OperatorDef[] = [
  { op: 'yes', label: ['yes', 'sí'], value: 'none' },
  { op: 'no', label: ['no', 'no'], value: 'none' },
]

export const AUDIENCE_FIELDS: FieldDef[] = [
  // ---- visits and appointments
  { field: 'last_visit', group: 'visits', label: ['Last visit', 'Última visita'], hint: ['When their last completed visit was.', 'Fecha de su última cita completada.'], example: ['more than 90 days ago', 'hace más de 90 días'], ops: PAST_DATE_OPS, byType: true },
  {
    field: 'next_appointment',
    group: 'visits',
    label: ['Next appointment', 'Próxima cita'],
    hint: ['Whether they have one booked, and when.', 'Si tiene una cita reservada y para cuándo.'],
    example: ['has none', 'no tiene'],
    ops: [
      { op: 'has', label: ['has one', 'tiene'], value: 'none' },
      { op: 'has_not', label: ['has none', 'no tiene'], value: 'none' },
      { op: 'within_days', label: ['in less than … days', 'dentro de menos de … días'], value: 'days' },
      { op: 'more_than_days', label: ['in more than … days', 'dentro de más de … días'], value: 'days' },
    ],
  },
  { field: 'first_visit', group: 'visits', label: ['First visit', 'Primera visita'], hint: ['When they first came in.', 'Cuándo vino por primera vez.'], example: ['less than 30 days ago', 'hace menos de 30 días'], ops: PAST_DATE_OPS, byType: true, isNew: true },
  { field: 'visits_count', group: 'visits', label: ['Number of visits', 'Nº de visitas'], hint: ['Completed visits in total, or only of the types you choose.', 'Citas completadas en total, o solo de los tipos que elijas.'], example: ['at least 5', 'al menos 5'], ops: NUMBER_OPS, byType: true },
  { field: 'appointment_type', group: 'visits', label: ['Appointment type', 'Tipo de cita'], hint: ['The type of their last, next, first or any appointment.', 'El tipo de su última, próxima, primera o cualquier cita.'], example: ['the last one was Adjustment', 'la última fue Ajuste'], ops: APPOINTMENT_OPS, options: 'appointment_types' },
  { field: 'appointment_practitioner', group: 'visits', label: ['Appointment practitioner', 'Profesional de la cita'], hint: ['Who saw them or will see them.', 'Quién le atendió o le va a atender.'], example: ['the next one is with Ana', 'la próxima es con Ana'], ops: APPOINTMENT_OPS, options: 'practitioners' },
  { field: 'appointment_location', group: 'visits', label: ['Appointment location', 'Sede de la cita'], hint: ['Where the appointment was or will be.', 'Dónde fue o será la cita.'], example: ['the last one was at Centre', 'la última fue en Centro'], ops: APPOINTMENT_OPS, options: 'clinics' },
  { field: 'missed_appointments', group: 'visits', label: ['Missed appointments', 'Citas faltadas'], hint: ['Appointments they did not turn up to.', 'Citas a las que no vino sin avisar.'], example: ['any in the last 60 days', 'alguna en los últimos 60 días'], ops: EVENT_OPS, isNew: true },
  { field: 'cancelled_appointments', group: 'visits', label: ['Cancelled appointments', 'Citas canceladas'], hint: ['Appointments cancelled by them or the clinic, by the date they were for.', 'Citas canceladas por el paciente o la clínica, según la fecha que tenían.'], example: ['any in the last 30 days', 'alguna en los últimos 30 días'], ops: EVENT_OPS, isNew: true },

  // ---- patient
  {
    field: 'status',
    group: 'patient',
    label: ['Status', 'Estado'],
    hint: ['Active or archived. Without this condition, only active patients.', 'Activo o archivado. Sin esta condición, solo los activos.'],
    example: ['is one of Archived', 'es alguno de Archivado'],
    ops: [
      { op: 'in', label: ['is one of', 'es alguno de'], value: 'enum' },
      { op: 'not_in', label: ['is none of', 'no es ninguno de'], value: 'enum' },
    ],
    choices: [
      { value: 'active', label: ['Active', 'Activo'] },
      { value: 'inactive', label: ['Archived', 'Archivado'] },
    ],
    isNew: true,
  },
  { field: 'patient_type', group: 'patient', label: ['Patient type', 'Tipo de paciente'], hint: ['The types on their record.', 'Los tipos de su ficha.'], example: ['is one of Family', 'es alguno de Familiar'], ops: IN_OPS, options: 'patient_types' },
  {
    field: 'tags',
    group: 'patient',
    label: ['Tags', 'Etiquetas'],
    hint: ['The tags on their record, whole and regardless of capitals.', 'Las etiquetas de su ficha, enteras y sin importar mayúsculas.'],
    example: ['has any of VIP', 'tiene alguna de VIP'],
    ops: [
      { op: 'any_of', label: ['has any of', 'tiene alguna de'], value: 'tags' },
      { op: 'all_of', label: ['has all of', 'tiene todas'], value: 'tags' },
      { op: 'none_of', label: ['has none of', 'no tiene ninguna de'], value: 'tags' },
      { op: 'contains', label: ['has one containing', 'tiene una que contiene'], value: 'text' },
    ],
  },
  { field: 'age', group: 'patient', label: ['Age', 'Edad'], hint: ['In whole years, from their date of birth.', 'En años cumplidos, según su fecha de nacimiento.'], example: ['at least 65', 'al menos 65'], ops: NUMBER_OPS },
  {
    field: 'birthday',
    group: 'patient',
    label: ['Birthday', 'Cumpleaños'],
    hint: ['On the clinic’s calendar.', 'Según el calendario de la clínica.'],
    example: ['is this month', 'es este mes'],
    ops: [
      { op: 'today', label: ['is today', 'es hoy'], value: 'none' },
      { op: 'this_month', label: ['is this month', 'es este mes'], value: 'none' },
    ],
  },
  { field: 'created', group: 'patient', label: ['Registered', 'Fecha de alta'], hint: ['When their record was created (or, if imported, their original one).', 'Cuándo se creó su ficha (o la original, si es importada).'], example: ['less than 30 days ago', 'hace menos de 30 días'], ops: PAST_DATE_OPS.filter((o) => o.op !== 'never'), isNew: true },
  { field: 'usual_practitioner', group: 'patient', label: ['Usual practitioner', 'Profesional habitual'], hint: ['The practitioner on their record.', 'El profesional de su ficha.'], example: ['is one of Ana', 'es alguno de Ana'], ops: IN_OPS, options: 'practitioners', isNew: true },
  { field: 'location', group: 'patient', label: ['Usual location', 'Sede habitual'], hint: ['The location on their record.', 'La sede de su ficha.'], example: ['is one of Centre', 'es alguno de Centro'], ops: IN_OPS, options: 'clinics' },
  { field: 'has_phone', group: 'patient', label: ['Has a mobile', 'Tiene móvil'], hint: ['A phone number on their record.', 'Un teléfono en su ficha.'], example: ['yes', 'sí'], ops: YES_NO },
  { field: 'has_email', group: 'patient', label: ['Has an email', 'Tiene email'], hint: ['An email address on their record.', 'Un email en su ficha.'], example: ['no', 'no'], ops: YES_NO },

  // ---- money
  {
    field: 'balance',
    group: 'money',
    label: ['Balance', 'Saldo'],
    hint: ['What their account says now.', 'Lo que dice su cuenta ahora.'],
    example: ['owes money', 'debe dinero'],
    ops: [{ op: 'is', label: ['is', 'es'], value: 'enum' }],
    choices: [
      { value: 'owes', label: ['owes money', 'debe dinero'] },
      { value: 'credit', label: ['in credit', 'a favor'] },
      { value: 'zero', label: ['settled', 'a cero'] },
    ],
  },

  // ---- care plans, bonos and memberships
  {
    field: 'care_plan',
    group: 'care',
    label: ['Care plan', 'Plan de cuidado'],
    hint: ['Their latest plan: its state, or how many days behind they are.', 'Su último plan: en qué estado está, o cuántos días va retrasado.'],
    example: ['behind by at least 7 days', 'retrasado al menos 7 días'],
    ops: [
      { op: 'state_is', label: ['is', 'está'], value: 'enum' },
      { op: 'overdue_days', label: ['behind by at least … days', 'retrasado al menos … días'], value: 'days' },
    ],
    choices: [
      { value: 'active', label: ['under way', 'en curso'] },
      { value: 'finished', label: ['finished', 'terminado'] },
      { value: 'none', label: ['none', 'sin plan'] },
    ],
  },
  { field: 'bono', group: 'care', label: ['Bono with sessions left', 'Bono con sesiones'], hint: ['Their own or a shared one, not closed.', 'Propio o compartido, sin cerrar.'], example: ['yes', 'sí'], ops: YES_NO },
  {
    field: 'membership',
    group: 'care',
    label: ['Active membership', 'Membresía activa'],
    hint: ['Any membership, or only the ones you choose.', 'Cualquier membresía, o solo las que elijas.'],
    example: ['yes', 'sí'],
    ops: [
      { op: 'yes', label: ['yes', 'sí'], value: 'ids' },
      { op: 'no', label: ['no', 'no'], value: 'ids' },
    ],
    options: 'memberships',
  },

  // ---- communication
  {
    field: 'marketing',
    group: 'communication',
    label: ['Accepts commercial messages', 'Acepta mensajes comerciales'],
    hint: ['The marketing channels on their record.', 'Los canales de marketing de su ficha.'],
    example: ['by WhatsApp', 'por WhatsApp'],
    ops: [{ op: 'is', label: ['', ''], value: 'enum' }],
    choices: [
      { value: 'any', label: ['by any channel', 'por algún canal'] },
      { value: 'whatsapp', label: ['by WhatsApp', 'por WhatsApp'] },
      { value: 'email', label: ['by email', 'por email'] },
      { value: 'none', label: ['by none', 'por ninguno'] },
    ],
  },
  { field: 'whatsapp_last_sent', group: 'communication', label: ['No recent WhatsApp', 'Sin WhatsApp reciente'], hint: ['Nothing sent to them by WhatsApp, by anyone or any automation.', 'Sin ningún WhatsApp enviado, ni por nadie ni por otra automatización.'], example: ['none in the last 14 days', 'ninguno en los últimos 14 días'], ops: [{ op: 'none_in_days', label: ['none in the last … days', 'ninguno en los últimos … días'], value: 'days' }] },
  { field: 'app', group: 'communication', label: ['Has the app', 'Tiene la app'], hint: ['They have opened the patient app.', 'Ha abierto la app de pacientes.'], example: ['yes', 'sí'], ops: YES_NO, isNew: true },
  { field: 'app_last_seen', group: 'communication', label: ['Last used the app', 'Último uso de la app'], hint: ['When they last opened the patient app.', 'Cuándo abrió la app de pacientes por última vez.'], example: ['more than 30 days ago', 'hace más de 30 días'], ops: PAST_DATE_OPS, isNew: true },

  // ---- segments and lists
  {
    field: 'audience',
    group: 'segments',
    label: ['Segment or list', 'Segmento o lista'],
    hint: ['Whether they are in a saved segment or list.', 'Si está en un segmento o una lista guardados.'],
    example: ['is in Do not contact', 'está en No contactar'],
    ops: [
      { op: 'in_any', label: ['is in any of', 'está en alguno de'], value: 'audiences' },
      { op: 'in_none', label: ['is in none of', 'no está en ninguno de'], value: 'audiences' },
    ],
  },
]

const BY_FIELD = new Map(AUDIENCE_FIELDS.map((f) => [f.field, f]))

export function audienceFieldDef(field: string): FieldDef | undefined {
  return BY_FIELD.get(field)
}

export function emptyAudienceRules(): AudienceRules {
  return { all: [], any_of: [], never: [] }
}

/** No condition anywhere: everyone. */
export function rulesAreEmpty(rules: AudienceRules | null | undefined): boolean {
  if (!rules) return true
  return !rules.all?.length && !(rules.any_of ?? []).some((g) => g.length) && !rules.never?.length
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A condition as it may be stored: a known field and operator, a value of the right shape. Null when it is not one. */
export function sanitizeCondition(raw: unknown): AudienceCondition | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const def = typeof c.field === 'string' ? BY_FIELD.get(c.field) : undefined
  const op = def?.ops.find((o) => o.op === c.op)
  if (!def || !op) return null
  const out: AudienceCondition = { field: def.field, op: op.op }
  const v = c.value
  switch (op.value) {
    case 'none':
      break
    case 'days':
      out.value = Math.max(0, Math.round(Number(v) || 0))
      break
    case 'number':
      if (!Number.isFinite(Number(v))) return null
      out.value = Number(v)
      break
    case 'number_range':
    case 'date_range':
      if (!Array.isArray(v) || v.length !== 2) return null
      out.value = op.value === 'number_range' ? v.map((x) => Number(x)) : v.map((x) => String(x).slice(0, 10))
      break
    case 'date':
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
      out.value = v
      break
    case 'ids':
      out.value = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 200) : []
      break
    case 'tags':
      out.value = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 50) : []
      break
    case 'text':
      out.value = String(v ?? '').slice(0, 80)
      break
    case 'enum':
      if (def.field === 'status') {
        out.value = Array.isArray(v) ? v.filter((x) => def.choices?.some((ch) => ch.value === x)) : []
      } else {
        if (!def.choices?.some((ch) => ch.value === v)) return null
        out.value = v
      }
      break
    case 'count_days': {
      const o = (v ?? {}) as { count?: unknown; days?: unknown }
      out.value = { count: Math.max(1, Math.round(Number(o.count) || 1)), days: Math.max(1, Math.round(Number(o.days) || 30)) }
      break
    }
    case 'audiences':
      out.value = Array.isArray(v)
        ? v.filter((x): x is { kind: string; id: string } => !!x && typeof x === 'object' && ((x as any).kind === 'list' || (x as any).kind === 'segment') && UUID.test(String((x as any).id))).map((x) => ({ kind: x.kind, id: x.id }))
        : []
      break
  }
  if (def.byType && Array.isArray(c.types)) {
    const types = c.types.filter((x): x is string => typeof x === 'string' && UUID.test(x))
    if (types.length) out.types = types.slice(0, 50)
  }
  return out
}

/** With "all of these" empty but "or also" groups left, the first group becomes the main one. */
export function normalizeGroups(rules: AudienceRules): AudienceRules {
  const anyOf = (rules.any_of ?? []).filter((g) => g.length)
  if (rules.all.length || !anyOf.length) return { ...rules, any_of: anyOf }
  return { ...rules, all: anyOf[0]!, any_of: anyOf.slice(1) }
}

/** Rules as they may be stored: each group cleaned, unknown conditions dropped (never widened into "everyone"). */
export function sanitizeAudienceRules(raw: unknown): AudienceRules | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const list = (x: unknown) => (Array.isArray(x) ? x.map(sanitizeCondition).filter((c): c is AudienceCondition => !!c).slice(0, 40) : [])
  const all = list(r.all)
  const anyOf = Array.isArray(r.any_of) ? r.any_of.map(list).filter((g) => g.length).slice(0, 10) : []
  // An empty main block is everyone, and everyone "or also" a group is still
  // everyone: with the main block emptied, the first group takes its place
  // (normalizeGroups) rather than the send quietly reaching the whole clinic.
  return normalizeGroups({ all, any_of: anyOf, never: list(r.never) })
}

/** The appointment-scoped filters: only an event automation has that appointment. */
const APPOINTMENT_KEYS = ['appointment_type_id', 'appointment_type_ids', 'practitioner_ids', 'no_prior_appointments', 'appointment_statuses', 'appointment_sources', 'appointment_clinic_ids', 'reminder_unanswered', 'appointment_confirmed', 'visit_number', 'not_rated_days', 'invoice_unpaid', 'doc_answers', 'hours_before', 'days_after']

/**
 * The filters automations stored before (AutomationFilters) as conditions.
 * `unconverted` names the keys that have no condition: with any of them, the
 * caller keeps evaluating the old way rather than dropping a filter, which
 * would widen who matches.
 */
export function legacyFiltersToRules(filters: Record<string, any> | null | undefined): { rules: AudienceRules; unconverted: string[] } {
  const f = (filters ?? {}) as Record<string, any>
  const all: AudienceCondition[] = []
  const never: AudienceCondition[] = []
  const unconverted: string[] = []
  const types: string[] | undefined = Array.isArray(f.visit_type_ids) && f.visit_type_ids.length ? f.visit_type_ids : undefined
  const typed = (c: AudienceCondition): AudienceCondition => (types ? { ...c, types } : c)
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  const pos = (x: unknown) => num(x) && (x as number) > 0

  // "Has had at least one completed visit of these types."
  if (types) all.push(typed({ field: 'visits_count', op: 'gte', value: 1 }))
  if (num(f.total_visits)) all.push(typed({ field: 'visits_count', op: 'eq', value: f.total_visits }))
  if (num(f.min_visits)) all.push(typed({ field: 'visits_count', op: 'gte', value: f.min_visits }))
  if (num(f.max_visits)) all.push(typed({ field: 'visits_count', op: 'lte', value: f.max_visits }))
  if (pos(f.last_visit_before_days)) all.push(typed({ field: 'last_visit', op: 'more_than_days', value: f.last_visit_before_days }))
  if (pos(f.last_visit_within_days)) all.push(typed({ field: 'last_visit', op: 'less_than_days', value: f.last_visit_within_days }))
  if (typeof f.has_future_appointment === 'boolean') all.push({ field: 'next_appointment', op: f.has_future_appointment ? 'has' : 'has_not' })
  if (pos(f.no_whatsapp_sent_days)) all.push({ field: 'whatsapp_last_sent', op: 'none_in_days', value: f.no_whatsapp_sent_days })
  if (pos(f.care_plan_overdue_days)) all.push({ field: 'care_plan', op: 'overdue_days', value: f.care_plan_overdue_days })
  if (typeof f.care_plan_state === 'string' && f.care_plan_state) all.push({ field: 'care_plan', op: 'state_is', value: f.care_plan_state })
  if (typeof f.tag_contains === 'string' && f.tag_contains.trim()) all.push({ field: 'tags', op: 'contains', value: f.tag_contains.trim() })
  if (f.balance === 'debit') all.push({ field: 'balance', op: 'is', value: 'owes' })
  else if (f.balance === 'credit') all.push({ field: 'balance', op: 'is', value: 'credit' })
  if (f.membership_active || (Array.isArray(f.membership_ids) && f.membership_ids.length)) all.push({ field: 'membership', op: 'yes', value: Array.isArray(f.membership_ids) ? f.membership_ids : [] })
  if (Array.isArray(f.clinic_ids) && f.clinic_ids.length) all.push({ field: 'location', op: 'in', value: f.clinic_ids })
  if (Array.isArray(f.patient_type_ids) && f.patient_type_ids.length) all.push({ field: 'patient_type', op: 'in', value: f.patient_type_ids })
  if (num(f.age_min)) all.push({ field: 'age', op: 'gte', value: f.age_min })
  if (num(f.age_max)) all.push({ field: 'age', op: 'lte', value: f.age_max })
  if (typeof f.has_email === 'boolean') all.push({ field: 'has_email', op: f.has_email ? 'yes' : 'no' })
  if (typeof f.has_phone === 'boolean') all.push({ field: 'has_phone', op: f.has_phone ? 'yes' : 'no' })
  if (Array.isArray(f.marketing_channels_any) && f.marketing_channels_any.length) {
    const ch = f.marketing_channels_any as string[]
    all.push({ field: 'marketing', op: 'is', value: ch.length === 1 && (ch[0] === 'email' || ch[0] === 'whatsapp') ? ch[0] : 'any' })
  }
  if (typeof f.bono_active === 'boolean') all.push({ field: 'bono', op: f.bono_active ? 'yes' : 'no' })
  if (Array.isArray(f.in_audiences) && f.in_audiences.length) all.push({ field: 'audience', op: 'in_any', value: f.in_audiences })
  if (Array.isArray(f.not_in_audiences) && f.not_in_audiences.length) never.push({ field: 'audience', op: 'in_any', value: f.not_in_audiences })

  const known = new Set([
    'visit_type_ids', 'total_visits', 'min_visits', 'max_visits', 'last_visit_before_days', 'last_visit_within_days', 'has_future_appointment',
    'no_whatsapp_sent_days', 'care_plan_overdue_days', 'care_plan_state', 'tag_contains', 'balance', 'membership_active', 'membership_ids',
    'clinic_ids', 'patient_type_ids', 'age_min', 'age_max', 'has_email', 'has_phone', 'marketing_channels_any', 'bono_active',
    'in_audiences', 'not_in_audiences',
  ])
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) continue
    if (APPOINTMENT_KEYS.includes(k) || !known.has(k)) unconverted.push(k)
  }
  return { rules: { all, any_of: [], never }, unconverted }
}

/**
 * Who a group's `segment` reaches, as conditions: its own `rules` once it has
 * them (what the condition editor writes), else its old `filters` converted.
 * Every reader -- the count, the list, the export, the enrolment, the checks
 * -- goes through here, so none can read one while another reads the other.
 */
export function segmentConditions(segment: { filters?: Record<string, any> | null; rules?: unknown } | null | undefined): { rules: AudienceRules; unconverted: string[] } {
  if (segment && segment.rules && typeof segment.rules === 'object') return { rules: sanitizeAudienceRules(segment.rules) ?? emptyAudienceRules(), unconverted: [] }
  return legacyFiltersToRules(segment?.filters)
}

/**
 * Whether a send asks the Recalls queue first: a service recall ("last visit
 * more than N days ago") leaves out whoever the desk has parked there. The
 * conditions' form of respectsRecallQueue in automationAudience.ts, which the
 * old `last_visit_before_days` filter converts into exactly.
 */
export function rulesRespectRecallQueue(rules: AudienceRules, isMarketing: boolean): boolean {
  return !isMarketing && rules.all.some((c) => c.field === 'last_visit' && c.op === 'more_than_days' && !c.types?.length && Number(c.value) > 0)
}

/**
 * Conditions back into the old filters, where one says exactly the same --
 * what "Guardar como segmento" can then hand to a saved segment's filters.
 * `unconverted` are the conditions with no such filter: a caller saves
 * nothing rather than a segment that quietly reaches more people.
 */
export function rulesToLegacyFilters(rules: AudienceRules): { filters: Record<string, any>; unconverted: AudienceCondition[] } {
  const filters: Record<string, any> = {}
  const unconverted: AudienceCondition[] = [...(rules.any_of ?? []).flat()]
  const set = (k: string, v: unknown, c: AudienceCondition) => {
    if (k in filters) unconverted.push(c)
    else filters[k] = v
  }
  // Visit types apply to every visit condition at once in the old filters,
  // so they convert only when every typed condition names the same ones.
  const typed = rules.all.filter((c) => c.types?.length)
  const typeKey = (c: AudienceCondition) => [...(c.types ?? [])].sort().join(',')
  const sharedTypes = typed.length && typed.every((c) => typeKey(c) === typeKey(typed[0]!)) ? typed[0]!.types : undefined
  if (sharedTypes) filters.visit_type_ids = sharedTypes
  for (const c of rules.all) {
    if (c.types?.length && !sharedTypes) {
      unconverted.push(c)
      continue
    }
    const v = c.value as any
    const key = `${c.field}.${c.op}`
    switch (key) {
      case 'visits_count.eq': set('total_visits', v, c); break
      case 'visits_count.gte':
        // "At least one of these types" is what visit_type_ids says on its own.
        if (sharedTypes && v === 1) break
        set('min_visits', v, c)
        break
      case 'visits_count.lte': set('max_visits', v, c); break
      case 'last_visit.more_than_days': set('last_visit_before_days', v, c); break
      case 'last_visit.less_than_days': set('last_visit_within_days', v, c); break
      case 'next_appointment.has': set('has_future_appointment', true, c); break
      case 'next_appointment.has_not': set('has_future_appointment', false, c); break
      case 'whatsapp_last_sent.none_in_days': set('no_whatsapp_sent_days', v, c); break
      case 'care_plan.overdue_days': set('care_plan_overdue_days', v, c); break
      case 'care_plan.state_is': set('care_plan_state', v, c); break
      case 'tags.contains': set('tag_contains', v, c); break
      case 'balance.is':
        if (v === 'owes') set('balance', 'debit', c)
        else if (v === 'credit') set('balance', 'credit', c)
        else unconverted.push(c)
        break
      case 'membership.yes':
        if (Array.isArray(v) && v.length) set('membership_ids', v, c)
        else set('membership_active', true, c)
        break
      case 'location.in': set('clinic_ids', v, c); break
      case 'patient_type.in': set('patient_type_ids', v, c); break
      case 'age.gte': set('age_min', v, c); break
      case 'age.lte': set('age_max', v, c); break
      case 'has_email.yes': set('has_email', true, c); break
      case 'has_email.no': set('has_email', false, c); break
      case 'has_phone.yes': set('has_phone', true, c); break
      case 'has_phone.no': set('has_phone', false, c); break
      case 'marketing.is':
        if (v === 'any') set('marketing_channels_any', 'whatsapp,email'.split(','), c)
        else if (v === 'whatsapp' || v === 'email') set('marketing_channels_any', [v], c)
        else unconverted.push(c)
        break
      case 'bono.yes': set('bono_active', true, c); break
      case 'bono.no': set('bono_active', false, c); break
      case 'audience.in_any': set('in_audiences', v, c); break
      default: unconverted.push(c)
    }
  }
  for (const c of rules.never ?? []) {
    if (c.field === 'audience' && c.op === 'in_any') set('not_in_audiences', c.value, c)
    else unconverted.push(c)
  }
  return { filters, unconverted }
}

/** A new row's starting value, by what its operator asks for. */
export function defaultConditionValue(kind: ConditionValueKind, def?: FieldDef): unknown {
  switch (kind) {
    case 'none': return undefined
    case 'days': return 30
    case 'number': return 1
    case 'number_range': return [1, 5]
    case 'date': return new Date().toISOString().slice(0, 10)
    case 'date_range': {
      const today = new Date().toISOString().slice(0, 10)
      return [today, today]
    }
    case 'enum': return def?.field === 'status' ? [] : def?.choices?.[0]?.value
    case 'count_days': return { count: 1, days: 30 }
    case 'text': return ''
    default: return []
  }
}

/** A row as the editor adds it: the field's first operator, with a value of its shape. */
export function newCondition(field: string): AudienceCondition | null {
  const def = audienceFieldDef(field)
  const op = def?.ops[0]
  if (!def || !op) return null
  const value = defaultConditionValue(op.value, def)
  return value === undefined ? { field, op: op.op } : { field, op: op.op, value }
}

/** A row that cannot match anybody as it stands: a list to choose from with nothing chosen. */
export function conditionIncomplete(c: AudienceCondition): boolean {
  const op = audienceFieldDef(c.field)?.ops.find((o) => o.op === c.op)
  if (!op) return true
  if (op.value === 'ids') return c.field !== 'membership' && !(Array.isArray(c.value) && c.value.length)
  if (op.value === 'tags' || op.value === 'audiences') return !(Array.isArray(c.value) && c.value.length)
  if (op.value === 'text') return !String(c.value ?? '').trim()
  if (op.value === 'enum' && c.field === 'status') return !(Array.isArray(c.value) && c.value.length)
  return false
}

/**
 * An event automation's "Solo si…" conditions as the evaluator should read
 * them for the one patient the event happened to. audience_rule_ids keeps to
 * active patients unless a condition names the status, which suits a group
 * send; an event never asked that (an archived patient's visit still fires
 * its automations), so a status condition every status meets is added, and
 * the conditions only ever narrow what the event's own filters let through.
 * Null when there is nothing to ask. Safe to add to `all` because sanitize
 * leaves `all` empty only when there are no "or also" groups either.
 */
export function eventConditions(raw: unknown): AudienceRules | null {
  const rules = raw && typeof raw === 'object' ? sanitizeAudienceRules(raw) : null
  if (!rules || rulesAreEmpty(rules)) return null
  const statusNamed = [...rules.all, ...(rules.any_of ?? []).flat(), ...(rules.never ?? [])].some((c) => c.field === 'status')
  return statusNamed ? rules : { ...rules, all: [...rules.all, { field: 'status', op: 'not_in', value: [] }] }
}
