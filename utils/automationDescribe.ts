// How a step, a trigger and a filter read on the canvas and in the list: the
// short title on a node, the line under it. Pure, from the step's config and
// the names the page has loaded (appointment types, team, roles…).

import { asEmailDesign, emailDesignExcerpt } from './emailDesign'
import { isVisitWait } from './automationTiming'
import { regionalLocale } from './uiLanguage'
import { clockHourOptions } from './regionalClock'
import {
  BALANCE_OPTIONS,
  KIND_LABEL,
  LEAD_STAGE_OPTIONS,
  CONSENT_CHANNEL_OPTIONS,
  EMAIL_MERGE_FIELDS,
  VALUELESS_OPS,
  conditionFieldDef,
  durationText,
  filtersInUse,
  quietHoursText,
  say,
  stepDef,
  waitEventDef,
  weekdayName,
  type Translate,
} from './automationCatalog'
import type { DraftRule, DraftStep } from './automationTree'
import { DEFAULT_CLINIC_TIMEZONE } from './clinicClock'
import { asAudienceRefs } from './automationAudience'
import { audienceFieldDef, type AudienceCondition, type AudienceRules, type FieldDef } from './audienceRules'

export interface NameLookup {
  appointmentTypes: { id: string; name: string }[]
  practitioners: { id: string; full_name: string }[]
  members: { id: string; full_name: string; role_id?: string | null }[]
  roles: { id: string; name: string }[]
  clinics: { id: string; name: string }[]
  memberships: { id: string; name: string }[]
  templates: { name: string; language: string; bodyText: string }[]
  /** Forms, with their questions, for conditions on an answer. */
  docTemplates?: { id: string; title: string; fields: { id: string; label: string }[] }[]
  /** Patient types, exercise programmes and schedules, for the steps and conditions on them. */
  patientTypes?: { id: string; name: string; color?: string | null; exercise_program_id?: string | null; exercise_schedule_id?: string | null }[]
  exercisePrograms?: { id: string; name: string }[]
  exerciseSchedules?: { id: string; name: string }[]
  /** Patient lists and segments, for the "in a list or segment" filter. */
  audiences?: { kind: 'list' | 'segment'; id: string; name: string }[]
}

export const emptyLookup = (): NameLookup => ({ appointmentTypes: [], practitioners: [], members: [], roles: [], clinics: [], memberships: [], templates: [], docTemplates: [] })

const names = (ids: unknown, list: { id: string; name?: string; full_name?: string }[]) =>
  (Array.isArray(ids) ? ids : [])
    .map((id) => list.find((x) => x.id === id))
    .filter(Boolean)
    .map((x) => x!.name ?? x!.full_name ?? '')
    .join(', ')

export const htmlToLine = (html: string) => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()

export function stepKindLabel(t: Translate, type: string): string {
  const def = stepDef(type)
  return say(t, KIND_LABEL[def?.kind ?? 'action'])
}

/** Where a webhook goes, as its step is called: "hooks.zapier.com". */
function webhookHost(url: unknown): string {
  try {
    return new URL(String(url ?? '')).hostname
  } catch {
    return ''
  }
}

/** The eyebrow over a node: "WhatsApp", "Espera", "Si / si no". */
export function stepEyebrow(t: Translate, type: string): string {
  const def = stepDef(type)
  if (!def) return type
  // Short, as the canvas shows it beside the step's icon: «WhatsApp»,
  // «Espera», «Esperar hasta», «Si / si no». The kind is in the icon.
  if (type === 'wait_until') return t('Wait until', 'Esperar hasta')
  if (type === 'delay') return stepKindLabel(t, type)
  return say(t, SHORT_LABEL[type] ?? def.label)
}

const SHORT_LABEL: Record<string, readonly [string, string]> = {
  branch: ['If / else', 'Si / no'],
  tag: ['Tag', 'Etiqueta'],
  patient_type: ['Patient type', 'Tipo de paciente'],
  notify: ['Notify the team', 'Avisar al equipo'],
  lead_stage: ['Lead stage', 'Etapa del lead'],
}

export function stepTitle(t: Translate, step: DraftStep, lookup: NameLookup): string {
  const c = step.config ?? {}
  switch (step.action_type) {
    case 'whatsapp_template':
      return c.template_name ? t(`WhatsApp "${c.template_name}"`, `WhatsApp «${c.template_name}»`) : t('WhatsApp · choose a template', 'WhatsApp · elige una plantilla')
    case 'email':
      return c.subject ? t(`Email "${c.subject}"`, `Email «${c.subject}»`) : t('Email · no subject yet', 'Email · sin asunto')
    case 'webhook':
      return webhookHost(c.url) || t('Notify another program', 'Avisar a otro programa')
    case 'delay':
      if (isVisitWait(c)) {
        const before = Number(c.before_visit_minutes) || 0
        return before > 0
          ? t(`Wait until ${durationText(t, before)} before the visit`, `Esperar hasta ${durationText(t, before)} antes de la cita`)
          : t('Wait until the visit', 'Esperar hasta la hora de la cita')
      }
      return t(`Wait ${durationText(t, Number(c.delay_minutes) || 0)}`, `Esperar ${durationText(t, Number(c.delay_minutes) || 0)}`)
    case 'wait_until': {
      const ev = waitEventDef(String(c.event ?? ''))
      return ev ? say(t, ev.until) : t('Wait until…', 'Esperar hasta que…')
    }
    case 'branch':
      return String(c.title ?? '').trim() || t('If / else', 'Si / si no')
    case 'tag':
      return c.mode === 'remove'
        ? t(`Remove tag "${c.tag ?? ''}"`, `Quitar etiqueta «${c.tag ?? ''}»`)
        : t(`Add tag "${c.tag ?? ''}"`, `Añadir etiqueta «${c.tag ?? ''}»`)
    case 'patient_type': {
      const name = lookup.patientTypes?.find((x) => x.id === c.type_id)?.name ?? '…'
      return c.mode === 'remove' ? t(`Take away the type "${name}"`, `Quitar el tipo «${name}»`) : t(`Give the type "${name}"`, `Poner el tipo «${name}»`)
    }
    case 'assign_exercises': {
      const name = c.schedule_id
        ? lookup.exerciseSchedules?.find((x) => x.id === c.schedule_id)?.name
        : lookup.exercisePrograms?.find((x) => x.id === c.program_id)?.name
      return name ? t(`Assign "${name}"`, `Asignar «${name}»`) : t('Assign exercises', 'Asignar ejercicios')
    }
    case 'notify': {
      const to = c.to ?? {}
      const who = to.role_id
        ? (lookup.roles.find((r) => r.id === to.role_id)?.name ?? t('a role', 'un rol'))
        : to.team_member_id
          ? (lookup.members.find((m) => m.id === to.team_member_id)?.full_name ?? t('a person', 'una persona'))
          : to.practitioner_of_appointment
            ? '@practitioner'
            : to.patients_practitioner
              ? t('their practitioner', 'su profesional')
              : t('someone', 'alguien')
      // «Al», not «a el».
      if (who === '@practitioner') return t('Notify the practitioner', 'Avisar al profesional')
      return t(`Notify ${who}`, `Avisar a ${who}`)
    }
    case 'lead_stage': {
      const stage = LEAD_STAGE_OPTIONS.find((s) => s.value === c.stage)
      return stage ? t(`Move lead to "${stage.label[0]}"`, `Cambiar etapa a «${stage.label[1]}»`) : t('Change lead stage', 'Cambiar etapa del lead')
    }
    case 'lead_assign': {
      const who = lookup.members.find((m) => m.id === c.team_member_id)?.full_name
      return who ? t(`Assign to ${who}`, `Asignar a ${who}`) : t('Assign the lead', 'Asignar el lead')
    }
    default:
      return step.action_type
  }
}

/**
 * The step's name where its kind already stands over it (a node on the
 * canvas, the head of its panel): «recuperar_revision» under «WhatsApp»,
 * «Hasta que reserve» under «Esperar hasta». Everywhere else, stepTitle.
 */
export function stepHeadline(t: Translate, step: DraftStep, lookup: NameLookup): string {
  const c = step.config ?? {}
  switch (step.action_type) {
    case 'whatsapp_template':
      return String(c.template_name ?? '') || t('Choose a template', 'Elige una plantilla')
    case 'email':
      return String(c.subject ?? '').trim() ? fieldsInWords(t, String(c.subject)) : t('No subject yet', 'Sin asunto')
    case 'wait_until': {
      const ev = waitEventDef(String(c.event ?? ''))
      return ev ? say(t, ev.headline) : stepTitle(t, step, lookup)
    }
    case 'tag': {
      const tag = String(c.tag ?? '').trim()
      if (!tag) return t('Choose a tag', 'Elige una etiqueta')
      return c.mode === 'remove' ? t(`Remove "${tag}"`, `Quitar «${tag}»`) : t(`Add "${tag}"`, `Añadir «${tag}»`)
    }
    case 'patient_type': {
      const name = lookup.patientTypes?.find((x) => x.id === c.type_id)?.name
      if (!name) return t('Choose a type', 'Elige un tipo')
      return c.mode === 'remove' ? t(`Take away "${name}"`, `Quitar «${name}»`) : t(`Give "${name}"`, `Poner «${name}»`)
    }
    case 'assign_exercises': {
      const name = c.schedule_id
        ? lookup.exerciseSchedules?.find((x) => x.id === c.schedule_id)?.name
        : lookup.exercisePrograms?.find((x) => x.id === c.program_id)?.name
      return name ?? t('Choose a programme', 'Elige un programa')
    }
    case 'lead_stage': {
      const stage = LEAD_STAGE_OPTIONS.find((s) => s.value === c.stage)
      return stage ? t(`Move to "${stage.label[0]}"`, `Pasar a «${stage.label[1]}»`) : stepTitle(t, step, lookup)
    }
    default:
      return stepTitle(t, step, lookup)
  }
}

/** "¡Hola, {{first_name}}!" as the person reads it: "¡Hola, Nombre del paciente!". */
function fieldsInWords(t: Translate, text: string): string {
  return text.replace(/\{\{(\w+)\}\}/g, (raw, key: string) => {
    const field = EMAIL_MERGE_FIELDS.find((f) => f.value === key)
    return field ? say(t, field.label) : raw
  })
}

export function conditionText(t: Translate, cond: { field?: string; op?: string; value?: unknown; doc_template_id?: string; doc_field_id?: string; answer_key?: string; since_start?: boolean }, lookup: NameLookup): string {
  const def = conditionFieldDef(String(cond.field ?? ''))
  if (!def) return t('(no question)', '(sin pregunta)')
  const op = def.ops.find((o) => o.op === cond.op)
  if (def.field === 'clinic_hour') {
    // "From 8:00" reads on the canvas; "Time at the clinic (hour, 0-23) is from 8" does not.
    const at = `${Number(cond.value ?? 0)}:00`
    return cond.op === 'lt' ? t(`Before ${at}`, `Antes de las ${at}`) : t(`From ${at}`, `Desde las ${at}`)
  }
  if (def.value === 'doc_answer') {
    // The question itself reads better on the canvas than "Form answer".
    const question = lookup.docTemplates?.find((d) => d.id === cond.doc_template_id)?.fields.find((f) => f.id === cond.doc_field_id)?.label
    const subject = question ? `«${question.length > 60 ? `${question.slice(0, 57)}…` : question}»` : say(t, def.label)
    return [subject, op ? say(t, op.label) : '', String(cond.value ?? '')].filter(Boolean).join(' ')
  }
  if (def.value === 'doc_completed') {
    const title = lookup.docTemplates?.find((d) => d.id === cond.doc_template_id)?.title
    const form = title ? `«${title}»` : t('the form', 'el formulario')
    const text = cond.op === 'is_false' ? t(`Has not completed ${form}`, `No ha rellenado ${form}`) : t(`Completed ${form}`, `Ha rellenado ${form}`)
    return cond.since_start ? `${text} · ${t('since this automation started', 'desde que empezó esta automatización')}` : text
  }
  if (def.value === 'patient_rules') {
    const text = audienceConditionsText(t, cond.value as AudienceRules, lookup) || t('anyone', 'cualquiera')
    return cond.op === 'is_false' ? t(`Does not meet: ${text}`, `No cumple: ${text}`) : t(`Meets: ${text}`, `Cumple: ${text}`)
  }
  if (def.value === 'lead_answer') {
    // The key is the question folded to a token ("en_una_escala_del_1_al_10…"),
    // which reads back well enough with its underscores turned into spaces.
    const question = String(cond.answer_key ?? '').replace(/^answer_/, '').replace(/_/g, ' ').trim()
    const subject = question ? `«${question.length > 60 ? `${question.slice(0, 57)}…` : question}»` : say(t, def.label)
    return [subject, op ? say(t, op.label) : '', String(cond.value ?? '')].filter(Boolean).join(' ')
  }
  let value = ''
  if (def.value === 'balance') {
    value = say(t, BALANCE_OPTIONS.find((b) => b.op === cond.op && Number(cond.value) === b.cents)?.label ?? ['?', '?'])
    return `${say(t, def.label)} ${value}`
  }
  if (!VALUELESS_OPS.includes(String(cond.op))) {
    if (def.value === 'multi') {
      const list = def.options === 'appointment_types' ? lookup.appointmentTypes : def.options === 'practitioners' ? lookup.practitioners : def.options === 'patient_types' ? (lookup.patientTypes ?? []) : []
      value = list.length
        ? names(cond.value, list)
        : (Array.isArray(cond.value) ? cond.value : [])
            .map((v) => say(t, LEAD_STAGE_OPTIONS.find((s) => s.value === v)?.label ?? [String(v), String(v)]))
            .join(', ')
    } else if (def.value === 'channel') {
      value = say(t, CONSENT_CHANNEL_OPTIONS.find((m) => m.value === cond.value)?.label ?? [String(cond.value ?? ''), String(cond.value ?? '')])
    } else {
      value = `«${String(cond.value ?? '')}»`
    }
  }
  return [say(t, def.label), op ? say(t, op.label) : '', value].filter(Boolean).join(' ')
}

export function stepDetail(t: Translate, step: DraftStep, lookup: NameLookup, rule: Pick<DraftRule, 'quiet_hours'>): string {
  const c = step.config ?? {}
  switch (step.action_type) {
    case 'whatsapp_template': {
      const tpl = lookup.templates.find((x) => x.name === c.template_name && x.language === (c.template_language || 'es'))
      const text = tpl?.bodyText ? tpl.bodyText.replace(/\s+/g, ' ').slice(0, 110) : c.template_name ? `${c.template_language || 'es'}` : ''
      if (c.fallback !== 'email') return text
      // "Sin WhatsApp → email «Te echamos de menos»", first, so it is never cut off.
      const subject = String(c.fallback_email?.subject ?? '').trim()
      const fallback = subject ? t(`No WhatsApp → email «${subject}»`, `Sin WhatsApp → email «${subject}»`) : t('No WhatsApp → email', 'Sin WhatsApp → email')
      return text ? `${fallback} · ${text}` : fallback
    }
    case 'email': {
      const design = asEmailDesign(c.design)
      return fieldsInWords(t, design ? emailDesignExcerpt(design) : htmlToLine(c.body ?? '')).slice(0, 110)
    }
    case 'webhook': {
      try {
        return new URL(String(c.url)).host
      } catch {
        return t('No URL yet', 'Sin URL')
      }
    }
    case 'delay':
      if (isVisitWait(c)) return c.if_passed === 'continue' ? t('If already past, carries on', 'Si ya ha pasado, sigue igualmente') : t('If already past, skips to the next wait', 'Si ya ha pasado, salta a la siguiente espera')
      return rule.quiet_hours ? t(`Sends ${quietHoursText(t, rule.quiet_hours).toLowerCase()}`, `Envía ${quietHoursText(t, rule.quiet_hours).toLowerCase()}`) : ''
    case 'wait_until':
      return Number(c.timeout_minutes) > 0 ? t(`At most ${durationText(t, Number(c.timeout_minutes))}`, `Como mucho ${durationText(t, Number(c.timeout_minutes))}`) : t('No time limit yet', 'Sin límite')
    case 'branch': {
      const conds: any[] = Array.isArray(c.conditions) ? c.conditions : []
      if (conds.length === 0) return t('Asks nothing yet', 'Aún no pregunta nada')
      return conds.map((x) => conditionText(t, x, lookup)).join(c.match === 'any' ? t(' or ', ' o ') : ' · ')
    }
    case 'tag':
      return t("On the patient's record", 'En la ficha del paciente')
    case 'patient_type':
      return c.mode === 'remove' ? t('Ends what the type brought', 'Finaliza lo que trajo el tipo') : t('Brings its exercises', 'Trae sus ejercicios')
    case 'assign_exercises':
      return c.schedule_id ? t('Schedule by visit', 'Pauta por visita') : t('Programme', 'Programa')
    case 'notify':
      return String(c.title ?? '')
    case 'lead_stage':
    case 'lead_assign':
      return t('Lead', 'Lead')
    default:
      return ''
  }
}

/** The label on a fork's outlet: "Sí", "No", "Reservó", "No reservó en 7 días". */
export function outletLabel(t: Translate, parent: DraftStep | undefined, branch: string): string {
  if (branch === 'yes') return t('Yes', 'Sí')
  if (branch === 'no') return t('No', 'No')
  const ev = waitEventDef(String(parent?.config?.event ?? ''))
  if (branch === 'met') return ev ? say(t, ev.met) : t('It happened', 'Ocurrió')
  const minutes = Number(parent?.config?.timeout_minutes) || 0
  const prefix = ev ? say(t, ev.timeoutPrefix) : t('Not in', 'No en')
  return minutes > 0 ? `${prefix} ${durationText(t, minutes)}` : prefix
}

/**
 * When a one-off group send is scheduled for ("24 nov, 10:00"), on the
 * clinic's clock -- the time the builder took it in (TriggerPanel).
 */
export function scheduledSendLabel(startsAt: string, t: Translate, timeZone = DEFAULT_CLINIC_TIMEZONE): string {
  const at = new Date(startsAt)
  const locale = regionalLocale(t('en-GB', 'es-ES'))
  const date = at.toLocaleDateString(locale, { timeZone, day: 'numeric', month: 'short' })
  const time = at.toLocaleTimeString(locale, { timeZone, ...clockHourOptions(), minute: '2-digit' })
  return `${date}, ${time}`
}

/** The trigger node's second line: its filters, or its schedule for a segment. */
export function triggerDetail(t: Translate, rule: DraftRule, lookup: NameLookup): string {
  if (rule.trigger?.subject === 'group') {
    const s = rule.segment?.schedule
    if (!s) return ''
    if (s.kind === 'once') return s.starts_at && new Date(s.starts_at).getTime() > Date.now() ? t(`Once, ${scheduledSendLabel(s.starts_at, t)}`, `Una vez, ${scheduledSendLabel(s.starts_at, t)}`) : t('Once', 'Una vez')
    if (s.kind === 'daily') return t(`Every day at ${s.time ?? '09:00'}`, `Cada día a las ${s.time ?? '09:00'}`)
    return t(`Every ${weekdayName(t, s.weekday ?? 1)} at ${s.time ?? '09:00'}`, `Cada ${weekdayName(t, s.weekday ?? 1)} a las ${s.time ?? '09:00'}`)
  }
  return filtersText(t, rule.filters, lookup)
}

export function filtersText(t: Translate, filters: Record<string, any> | null | undefined, lookup: NameLookup): string {
  const f = filters ?? {}
  const parts: string[] = []
  for (const key of filtersInUse(f)) {
    switch (key) {
      case 'appointment_types': {
        const ids = Array.isArray(f.appointment_type_ids) ? f.appointment_type_ids : f.appointment_type_id ? [f.appointment_type_id] : []
        const n = names(ids, lookup.appointmentTypes)
        if (n) parts.push(t(`Type: ${n}`, `Tipo: ${n}`))
        break
      }
      case 'visit_types': {
        const n = names(f.visit_type_ids, lookup.appointmentTypes)
        if (n) parts.push(t(`Visits of type: ${n}`, `Visitas de tipo: ${n}`))
        break
      }
      case 'practitioners': {
        const n = names(f.practitioner_ids, lookup.practitioners)
        if (n) parts.push(n)
        break
      }
      case 'total_visits':
        parts.push(t(`${f.total_visits} completed visits`, `${f.total_visits} visitas completadas`))
        break
      case 'no_prior_appointments':
        parts.push(t('First-time patients', 'Pacientes nuevos'))
        break
      case 'has_future_appointment':
        parts.push(f.has_future_appointment ? t('With a future appointment', 'Con cita futura') : t('No future appointment', 'Sin cita futura'))
        break
      case 'last_visit':
        parts.push(t(`Last visit over ${durationText(t, Number(f.last_visit_before_days) * 1440)} ago`, `Última visita hace más de ${durationText(t, Number(f.last_visit_before_days) * 1440)}`))
        break
      case 'last_visit_within':
        parts.push(t(`Last visit within ${durationText(t, Number(f.last_visit_within_days) * 1440)}`, `Última visita hace menos de ${durationText(t, Number(f.last_visit_within_days) * 1440)}`))
        break
      case 'min_visits':
        parts.push(t(`${f.min_visits}+ visits`, `${f.min_visits}+ visitas`))
        break
      case 'max_visits':
        parts.push(t(`Up to ${f.max_visits} visit${Number(f.max_visits) === 1 ? '' : 's'}`, `Hasta ${f.max_visits} visita${Number(f.max_visits) === 1 ? '' : 's'}`))
        break
      case 'no_whatsapp_sent':
        parts.push(t(`No WhatsApp in ${f.no_whatsapp_sent_days} days`, `Sin WhatsApp en ${f.no_whatsapp_sent_days} días`))
        break
      case 'care_plan_overdue':
        parts.push(t(`Behind on their care plan by ${f.care_plan_overdue_days}+ days`, `Retrasado en su plan ${f.care_plan_overdue_days}+ días`))
        break
      case 'tag_contains':
        parts.push(t(`Tag contains "${f.tag_contains}"`, `Etiqueta contiene «${f.tag_contains}»`))
        break
      case 'balance':
        parts.push(f.balance === 'debit' ? t('Owes money', 'Debe dinero') : t('In credit', 'Con saldo a favor'))
        break
      case 'membership':
        parts.push(names(f.membership_ids, lookup.memberships) || t('Active membership', 'Con membresía activa'))
        break
      case 'clinics':
        parts.push(names(f.clinic_ids, lookup.clinics))
        break
      case 'audience': {
        const named = (v: unknown) =>
          asAudienceRefs(v)
            .map((a) => lookup.audiences?.find((x) => x.kind === a.kind && x.id === a.id)?.name ?? t('a list or segment', 'una lista o segmento'))
            .join(', ')
        const inside = named(f.in_audiences)
        const outside = named(f.not_in_audiences)
        if (inside) parts.push(t(`In ${inside}`, `En ${inside}`))
        if (outside) parts.push(t(`Not in ${outside}`, `No en ${outside}`))
        break
      }
    }
  }
  // "And the patient…": the conditions an event's rule keeps beside its filters.
  if (f.rules) parts.push(audienceConditionsText(t, f.rules as AudienceRules, lookup))
  return parts.filter(Boolean).join(' · ')
}

/**
 * One condition as a line: "Última visita hace más de 90 días", "Tipo de
 * cita: la última fue Ajuste". The operator labels carry "…" where the value
 * goes (utils/audienceRules.ts); the value fills them in order.
 */
export function audienceConditionText(t: Translate, c: AudienceCondition, lookup: NameLookup): string {
  const def = audienceFieldDef(c.field)
  const op = def?.ops.find((o) => o.op === c.op)
  if (!def || !op) return ''
  const v = c.value as any
  const listFor = (source: FieldDef['options']) =>
    source === 'appointment_types' ? lookup.appointmentTypes
    : source === 'practitioners' ? lookup.practitioners
    : source === 'clinics' ? lookup.clinics
    : source === 'patient_types' ? (lookup.patientTypes ?? [])
    : source === 'memberships' ? lookup.memberships
    : []
  const choice = (x: unknown) => {
    const ch = def.choices?.find((o) => o.value === x)
    return ch ? say(t, ch.label) : String(x ?? '')
  }
  let parts: string[]
  switch (op.value) {
    case 'none': parts = []; break
    case 'days':
    case 'number':
    case 'date': parts = [String(v ?? '')]; break
    case 'number_range':
    case 'date_range': parts = [Array.isArray(v) ? `${v[0]} ${t('and', 'y')} ${v[1]}` : '']; break
    case 'count_days': parts = [String(v?.count ?? 1), String(v?.days ?? 30)]; break
    case 'ids': parts = [names(v, listFor(def.options)) || (def.field === 'membership' ? '' : '—')]; break
    case 'tags': parts = [(Array.isArray(v) ? v : []).join(', ')]; break
    case 'text': parts = [`«${String(v ?? '')}»`]; break
    case 'enum': parts = [Array.isArray(v) ? v.map(choice).join(', ') : choice(v)]; break
    case 'audiences': {
      const refs = asAudienceRefs(v)
      const known = refs.map((r) => lookup.audiences?.find((a) => a.kind === r.kind && a.id === r.id)?.name).filter(Boolean)
      parts = [known.length === refs.length && known.length ? known.join(', ') : t(`${refs.length} lists or segments`, `${refs.length} listas o segmentos`)]
      break
    }
    default: parts = []
  }
  let how = say(t, op.label)
  const rest: string[] = []
  for (const p of parts) {
    if (how.includes('…')) how = how.replace('…', p)
    else if (p) rest.push(p)
  }
  const text = [say(t, def.label), how, ...rest].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
  const types = names(c.types, lookup.appointmentTypes)
  return types ? t(`${text} (only ${types})`, `${text} (solo ${types})`) : text
}

/** Who a group's conditions reach, in a line: each block's conditions, the "or also" groups and the exclusions. */
export function audienceConditionsText(t: Translate, rules: AudienceRules | null | undefined, lookup: NameLookup): string {
  if (!rules) return ''
  const line = (list: AudienceCondition[]) => list.map((c) => audienceConditionText(t, c, lookup)).filter(Boolean).join(' · ')
  const out: string[] = []
  const all = line(rules.all ?? [])
  if (all) out.push(all)
  for (const g of rules.any_of ?? []) {
    const text = line(g)
    if (text) out.push(t(`or also: ${text}`, `o también: ${text}`))
  }
  const never = line(rules.never ?? [])
  if (never) out.push(t(`never: ${never}`, `nunca: ${never}`))
  return out.join('; ')
}
