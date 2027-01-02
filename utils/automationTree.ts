// A rule and its steps as the builder edits them and the save API receives
// them: steps are automation_actions rows, a tree through parent_id + branch
// (utils: automationEngine walks the same shape). Pure -- the builder uses it
// to show what is missing before anyone presses Save, and the server runs the
// same checks before it writes anything, so the two cannot disagree about
// what a valid automation is.

import { asEmailDesign, emailDesignHasContent, emailDesignTokens, emailStepSendsForm } from './emailDesign'
import { asAudienceRef, asAudienceRefs, asPatientIds, type AudienceRef } from './automationAudience'
import { MESSAGE_STEPS, OUTLETS, VALUELESS_OPS, conditionFieldDef, stepDef, waitEventDef, type Pair } from './automationCatalog'
import { audienceFieldDef, conditionIncomplete, rulesAreEmpty, sanitizeAudienceRules, segmentConditions, type AudienceRules } from './audienceRules'
import { asTriggerAtom, atomFromLegacy, atomProblem, isGroupAtom, isLeadAtom, momentDef, onlyIfFilters, ruleAtom, type TriggerAtom } from './automationTrigger'
import { isVisitWait } from './automationTiming'

export interface DraftStep {
  id: string
  action_type: string
  config: Record<string, any>
  parent_id: string | null
  branch: string | null
  position: number
}

export interface DraftRule {
  name: string
  /** What starts it (utils/automationTrigger.ts). */
  trigger: TriggerAtom
  /**
   * The old trigger name: what templates and the AI drafter still write, and
   * what the server keeps writing for code that only knows it. The builder
   * and the checks read `trigger`; withAtom() turns one into the other.
   */
  trigger_event?: string
  /** The "only if" filters (no old trigger settings in them). */
  filters: Record<string, any>
  is_marketing: boolean
  /**
   * Why a message that also reaches patients who did not accept marketing is
   * a service message (SERVICE_REASONS in utils/automationCatalog.ts). Asked
   * for when someone switches "Send it also to whoever does not accept
   * marketing" on; null on a marketing rule and on rules from before it was
   * asked (reminders, confirmations).
   */
  service_reason?: string | null
  dry_run: boolean
  entry_mode: 'every_time' | 'one_at_a_time' | 'once_ever'
  exit_on: string[]
  quiet_hours: { from: string; to: string; days?: number[] } | null
  segment: {
    /**
     * "Everyone" chosen on purpose, with nothing narrowing it. An audience left
     * empty reaches the same people, so without this it is a mistake to stop
     * (findProblems), not a choice. Consent and the other gates still apply.
     */
    everyone?: boolean
    filters?: Record<string, any>
    /** The conditions (utils/audienceRules.ts); once present they are who it reaches, and `filters` is left empty. */
    rules?: AudienceRules | null
    /** A saved list or segment in place of filters; membership is the match. */
    audience?: AudienceRef | null
    /** Lists or segments whose members are left out. */
    exclude?: AudienceRef[]
    /** Patients chosen one by one, in place of a list, a segment or filters (a one-off send). */
    patient_ids?: string[]
    schedule?: { kind: 'once' | 'daily' | 'weekly'; weekday?: number; time?: string; starts_at?: string }
    reentry_days?: number | null
    /** At most this many patients enter per clinic day; the rest wait for the next day. */
    daily_limit?: number | null
  } | null
}

/** A thing missing before a rule can run: shown in the "missing something" dialog, and tied to a step when it is about one. */
export interface Problem {
  stepId: string | null
  message: Pair
}

export interface TemplateInfo {
  name: string
  language: string
  status: string
  variableCount: number
  urlButtonCount: number
  mediaHeaderFormat: string | null
  /** The file it was made with in QuiroFlow, which a step without one of its own sends. */
  headerMedia?: unknown
  /** What QuiroFlow fills it with; a kept place goes out from a step that sets none. */
  sendValues?: { location?: unknown } | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

// ------------------------------------------------------------------ shape

/** The steps of one chain, in order. */
export function chainOf(steps: DraftStep[], parentId: string | null, branch: string | null): DraftStep[] {
  return steps.filter((s) => (s.parent_id ?? null) === parentId && (s.branch ?? null) === branch).sort((a, b) => a.position - b.position)
}

/** A step and everything hanging below it. */
export function subtreeIds(steps: DraftStep[], id: string): Set<string> {
  const out = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const s of steps) {
      if (s.parent_id && out.has(s.parent_id) && !out.has(s.id)) {
        out.add(s.id)
        grew = true
      }
    }
  }
  return out
}

/** Positions 0..n-1 in every chain, in their current order. */
export function normalizePositions(steps: DraftStep[]): DraftStep[] {
  const byChain = new Map<string, DraftStep[]>()
  for (const s of steps) {
    const key = `${s.parent_id ?? ''}|${s.branch ?? ''}`
    byChain.set(key, [...(byChain.get(key) ?? []), s])
  }
  const out: DraftStep[] = []
  for (const chain of byChain.values()) {
    chain.sort((a, b) => a.position - b.position).forEach((s, i) => out.push({ ...s, position: i }))
  }
  return out
}

/** The step after this one in its own chain, or null at the end. */
export function nextInChain(steps: DraftStep[], step: DraftStep): DraftStep | null {
  return chainOf(steps, step.parent_id, step.branch).find((s) => s.position > step.position) ?? null
}

/**
 * Faults that make the tree unsaveable, whatever state the rule is in:
 * references outside the rule, a chain hanging from a step that has no such
 * outlet, a cycle. The server refuses these outright (400); the builder can
 * never produce them, so they mean a bug or a hand-made request.
 */
export function structuralErrors(steps: DraftStep[], lead: boolean): string[] {
  const errors: string[] = []
  const ids = new Set<string>()
  for (const s of steps) {
    if (!isUuid(s.id)) errors.push(`Step id ${String(s.id)} is not a uuid.`)
    if (ids.has(s.id)) errors.push(`Step ${s.id} appears twice.`)
    ids.add(s.id)
    const def = stepDef(s.action_type)
    if (!def) errors.push(`Unknown step type "${s.action_type}".`)
    if (def?.leadOnly && !lead) errors.push(`"${s.action_type}" only belongs in a lead automation.`)
    if (!Number.isInteger(s.position) || s.position < 0) errors.push(`Step ${s.id} has an invalid position.`)
    if (!s.config || typeof s.config !== 'object' || Array.isArray(s.config)) errors.push(`Step ${s.id} has no config object.`)
  }
  const byId = new Map(steps.map((s) => [s.id, s]))
  for (const s of steps) {
    if ((s.parent_id === null) !== (s.branch === null)) {
      errors.push(`Step ${s.id} must have both a parent and a branch, or neither.`)
      continue
    }
    if (s.parent_id === null) continue
    const parent = byId.get(s.parent_id)
    if (!parent) {
      errors.push(`Step ${s.id} hangs from a step that is not in this automation.`)
      continue
    }
    const outlets = OUTLETS[parent.action_type]
    if (!outlets || !outlets.includes(s.branch!)) errors.push(`Step ${s.id} hangs from "${s.branch}", which a ${parent.action_type} step does not have.`)
  }
  // A branch or a wait hands every run to one of its outlets and the run ends
  // where that chain ends (automationEngine: advanceRun), so a step after one
  // in the same chain could never be reached. The builder only offers "+"
  // inside the outlets; this keeps anything else from saving a dead step.
  for (const s of steps) {
    if (!OUTLETS[s.action_type]) continue
    const later = steps.some((o) => o.id !== s.id && (o.parent_id ?? null) === (s.parent_id ?? null) && (o.branch ?? null) === (s.branch ?? null) && o.position > s.position)
    if (later) errors.push(`Nothing can follow a ${s.action_type} step in the same chain; put it inside one of its paths.`)
  }
  // A cycle: walking up from any step must reach the root.
  for (const s of steps) {
    let cursor: DraftStep | undefined = s
    let hops = 0
    while (cursor?.parent_id) {
      cursor = byId.get(cursor.parent_id)
      if (++hops > steps.length) {
        errors.push(`Step ${s.id} is inside a loop.`)
        break
      }
    }
  }
  return [...new Set(errors)]
}

// ------------------------------------------------------------------ completeness

function stepName(step: DraftStep): string {
  if (step.action_type === 'whatsapp_template') return step.config?.template_name ? `WhatsApp «${step.config.template_name}»` : 'WhatsApp'
  if (step.action_type === 'email') return step.config?.subject ? `Email «${step.config.subject}»` : 'Email'
  const def = stepDef(step.action_type)
  return def ? def.label[1] : step.action_type
}
function stepNameEn(step: DraftStep): string {
  if (step.action_type === 'whatsapp_template') return step.config?.template_name ? `WhatsApp "${step.config.template_name}"` : 'WhatsApp'
  if (step.action_type === 'email') return step.config?.subject ? `Email "${step.config.subject}"` : 'Email'
  const def = stepDef(step.action_type)
  return def ? def.label[0] : step.action_type
}

/**
 * What is missing before this automation can run. A rule with problems can
 * still be saved -- paused, as a draft -- but not switched on.
 *
 * `templates`: the account's WhatsApp templates (every status), when they
 * could be read. Null when WhatsApp is not connected or Meta could not be
 * reached: the checks that need it are skipped rather than failing every
 * rule with a WhatsApp step, and the sender still refuses at send time.
 */
export function findProblems(rule: DraftRule, steps: DraftStep[], templates: TemplateInfo[] | null): Problem[] {
  const problems: Problem[] = []
  const add = (stepId: string | null, en: string, es: string) => problems.push({ stepId, message: [en, es] })

  if (!rule.name.trim()) add(null, 'The automation has no name.', 'La automatización no tiene nombre.')
  // The stored atom, or -- for a rule written with an old trigger name -- the atom it is.
  const atom = ruleAtom(rule)
  const atomIssue = atomProblem(atom)
  if (atomIssue) add(null, atomIssue[0], atomIssue[1])
  if (steps.length === 0) add(null, 'Add at least one step.', 'Añade al menos un paso.')

  // A timing that names a moment but not how far from it.
  if (atom?.timing && !(Number(atom.timing.amount) >= 0 && Number.isInteger(Number(atom.timing.amount)))) {
    add(null, 'Say how long before or after, as a whole number.', 'Indica cuánto antes o después, en un número entero.')
  }
  if (atom?.subject === 'patient' && atom.moment === 'date_field' && typeof atom.options?.trigger_date !== 'string') {
    add(null, 'Choose the date field it counts from.', 'Elige el campo de fecha desde el que cuenta.')
  }
  const vn = rule.filters?.visit_number
  if (vn && typeof vn === 'object' && vn.first === false && !(Number(vn.every) > 0)) {
    add(null, 'Under "Visit number", choose the first visit, every few visits, or both.', 'En «Número de visita», elige la primera visita, cada pocas visitas, o ambas.')
  }
  if (Array.isArray(rule.filters?.appointment_statuses) && rule.filters.appointment_statuses.length === 0) {
    add(null, 'Choose at least one appointment status, or remove that filter.', 'Elige al menos un estado de cita, o quita ese filtro.')
  }
  // "In a list or segment" added and left empty would read as no filter at
  // all, which is the opposite of what adding it meant.
  if ((Array.isArray(rule.filters?.in_audiences) || Array.isArray(rule.filters?.not_in_audiences)) && !asAudienceRefs(rule.filters?.in_audiences).length && !asAudienceRefs(rule.filters?.not_in_audiences).length) {
    add(null, 'Choose the list or segment under "In a list or segment", or remove that filter.', 'Elige la lista o el segmento en «En una lista o segmento», o quita ese filtro.')
  }
  // The same for an event's "And the patient…" conditions.
  if (!isGroupAtom(atom) && rule.filters?.rules) {
    const conditions = sanitizeAudienceRules(rule.filters.rules)
    for (const c of conditions ? [...conditions.all, ...(conditions.any_of ?? []).flat(), ...(conditions.never ?? [])] : []) {
      if (!conditionIncomplete(c)) continue
      const label = audienceFieldDef(c.field)?.label ?? [c.field, c.field]
      add(null, `Choose at least one value in "${label[0]}".`, `Elige al menos un valor en «${label[1]}».`)
    }
  }
  if (atom?.subject === 'patient' && atom.moment === 'entered_audience' && !asAudienceRef(atom.options?.trigger_audience)) {
    add(null, 'Choose the list or segment people enter.', 'Elige la lista o el segmento al que entran.')
  }
  if (isGroupAtom(atom)) {
    const schedule = rule.segment?.schedule
    if (!schedule || !['once', 'daily', 'weekly'].includes(schedule.kind)) add(null, 'Choose when the group is checked.', 'Elige cuándo se revisa el grupo.')
    else if (schedule.kind !== 'once' && !/^\d{1,2}:\d{2}$/.test(schedule.time ?? '')) add(null, 'Choose the time the group is checked.', 'Elige a qué hora se revisa el grupo.')
    const f = rule.segment?.filters ?? {}
    const named = !!asAudienceRef(rule.segment?.audience) || asPatientIds(rule.segment?.patient_ids).length > 0
    const conditions = segmentConditions(rule.segment).rules
    if (!named && !rule.segment?.everyone && rulesAreEmpty(conditions)) {
      add(null, 'Choose who it goes to: «Everyone», or only some with a list, a segment or a condition.', 'Elige a quién va: «Todos», o solo algunos con una lista, un segmento o una condición.')
    }
    // A condition with its list left empty ("Tipo de cita: la última fue …"
    // with no type ticked) matches nobody, which looks like a quiet week.
    if (!named) {
      for (const c of [...conditions.all, ...(conditions.any_of ?? []).flat(), ...(conditions.never ?? [])]) {
        if (!conditionIncomplete(c)) continue
        const label = audienceFieldDef(c.field)?.label ?? [c.field, c.field]
        add(null, `Choose at least one value in "${label[0]}".`, `Elige al menos un valor en «${label[1]}».`)
      }
    }
    const limit = rule.segment?.daily_limit
    if (limit !== undefined && limit !== null && !(Number(limit) >= 1)) {
      add(null, 'The daily limit must be at least 1, or left empty.', 'El límite diario debe ser 1 o más, o quedarse vacío.')
    }
    // A band with its edges crossed, or a visit range turned inside out,
    // matches nobody -- and switching it on would look like it worked.
    if (Number(f.last_visit_within_days) > 0 && Number(f.last_visit_before_days) >= Number(f.last_visit_within_days)) {
      add(null, '"Last visit" is further back than "Last visit no earlier than": nobody matches.', '«Última visita» queda más atrás que «como mucho hace»: no coincide nadie.')
    }
    if (f.min_visits !== undefined && f.max_visits !== undefined && Number(f.min_visits) > Number(f.max_visits)) {
      add(null, 'The minimum number of visits is above the maximum.', 'El mínimo de visitas es mayor que el máximo.')
    }
  }
  if (typeof rule.filters?.tag_contains === 'string' && 'tag_contains' in rule.filters && !rule.filters.tag_contains.trim()) {
    add(null, 'The tag filter is empty.', 'El filtro de etiqueta está vacío.')
  }

  const templateOf = (step: DraftStep) =>
    templates?.find((tpl) => tpl.name === step.config?.template_name && tpl.language === (step.config?.template_language || 'es')) ?? null

  for (const step of steps) {
    const c = step.config ?? {}
    const es = stepName(step)
    const en = stepNameEn(step)
    switch (step.action_type) {
      case 'whatsapp_template': {
        // The email it sends when WhatsApp cannot: written, like any email step.
        if (c.fallback === 'email') {
          const email = c.fallback_email ?? {}
          if (!String(email.subject ?? '').trim()) add(step.id, 'The email a WhatsApp step sends instead has no subject.', 'El email que envía un WhatsApp si no puede no tiene asunto.')
          const design = asEmailDesign(email.design)
          if (!design || !emailDesignHasContent(design)) add(step.id, 'The email a WhatsApp step sends instead has no body.', 'El email que envía un WhatsApp si no puede no tiene texto.')
          if (design && emailDesignTokens(design).has('form_link') && !email.doc_template_id) add(step.id, 'The email a WhatsApp step sends instead links to a form, but no form is chosen.', 'El email que envía un WhatsApp si no puede enlaza a un formulario, pero no hay ninguno elegido.')
        }
        if (!c.template_name) {
          add(step.id, 'A WhatsApp step has no template chosen.', 'Un paso de WhatsApp no tiene plantilla.')
          break
        }
        const tpl = templateOf(step)
        if (templates && !tpl) {
          add(step.id, `The template "${c.template_name}" is not in your WhatsApp account.`, `La plantilla «${c.template_name}» no está en tu cuenta de WhatsApp.`)
          break
        }
        if (tpl && tpl.status !== 'APPROVED') {
          add(step.id, `The template "${c.template_name}" is ${tpl.status.toLowerCase()} at Meta, not approved.`, `La plantilla «${c.template_name}» está pendiente de aprobación en Meta (${tpl.status.toLowerCase()}).`)
        }
        const vars: { source?: string; text?: string }[] = Array.isArray(c.variables) ? c.variables : []
        const needed = tpl?.variableCount ?? vars.length
        for (let i = 0; i < needed; i++) {
          const v = vars[i]
          if (!v?.source || (v.source === 'text' && !String(v.text ?? '').trim())) {
            add(step.id, `${en} uses {{${i + 1}}} and nothing is assigned to it.`, `${es} usa {{${i + 1}}} y no está asignado.`)
          }
        }
        if (tpl?.mediaHeaderFormat) {
          const h = c.header ?? {}
          // The step's own, or the one the template was made with in QuiroFlow
          // (fillTemplateComponents sends that when the step has none).
          const ok =
            tpl.mediaHeaderFormat === 'LOCATION'
              ? (Number.isFinite(Number(h.latitude)) && Number.isFinite(Number(h.longitude)) && h.latitude !== undefined) || !!tpl.sendValues?.location
              : Boolean(h.storage_path) || !!tpl.headerMedia
          if (!ok) add(step.id, `${en} needs its ${tpl.mediaHeaderFormat.toLowerCase()} header.`, `${es} necesita su cabecera (${tpl.mediaHeaderFormat.toLowerCase()}).`)
        }
        break
      }
      case 'email':
        if (!String(c.subject ?? '').trim()) add(step.id, 'An email step has no subject.', 'Un email no tiene asunto.')
        if (c.design !== undefined && c.design !== null) {
          const design = asEmailDesign(c.design)
          if (!design || !emailDesignHasContent(design)) add(step.id, `${en} has no body.`, `${es} no tiene texto.`)
        } else if (!String(c.body ?? '').replace(/<[^>]*>/g, '').trim() && !/<img/i.test(String(c.body ?? ''))) add(step.id, `${en} has no body.`, `${es} no tiene texto.`)
        // Its form (runAutomationActions: emailFormLink): chosen, linked from
        // the email, and for someone a form can be made for.
        if (emailStepSendsForm(c)) {
          if (!c.doc_template_id) add(step.id, `${en} links to a form, but no form is chosen.`, `${es} enlaza a un formulario, pero no hay ninguno elegido.`)
          if (isLeadAtom(ruleAtom(rule))) add(step.id, `${en} carries a form, and leads have no patient record to attach it to, so it is not sent to them.`, `${es} lleva un formulario, y un lead no tiene ficha a la que adjuntarlo, así que no se le envía.`)
        } else if (c.doc_template_id) {
          add(step.id, `${en} has a form chosen but no link to it: add a button that opens it.`, `${es} tiene un formulario elegido pero ningún enlace a él: añade un botón que lo abra.`)
        }
        break
      case 'webhook':
        if (!/^https?:\/\/\S+$/i.test(String(c.url ?? '').trim())) add(step.id, 'A webhook step has no valid URL.', 'Un webhook no tiene una URL válida.')
        break
      case 'delay':
        if (isVisitWait(c)) {
          // Counted back from the visit the run is about: a trigger with no
          // visit in it (a lead, a birthday, a group send) has none to count from.
          const atom = ruleAtom(rule)
          if (!momentDef(atom.subject, atom.moment)?.appointmentContext || atom.send_to === 'referrer') {
            add(step.id, 'A wait counted back from the visit needs a trigger about an appointment.', 'Una espera hasta antes de la cita necesita un disparador de cita.')
          }
          if (!(Number(c.before_visit_minutes) >= 0)) add(step.id, 'A wait before the visit does not say how long before.', 'Una espera hasta antes de la cita no dice cuánto antes.')
        } else if (!(Number(c.delay_minutes) > 0)) add(step.id, 'A wait step has no duration.', 'Un paso de «Esperar» no tiene duración.')
        break
      case 'wait_until': {
        const ev = waitEventDef(String(c.event ?? ''))
        if (!ev) add(step.id, 'A "wait until" step has nothing to wait for.', 'Un paso de «Esperar hasta que…» no dice a qué espera.')
        if (!(Number(c.timeout_minutes) > 0)) {
          const name = ev ? ev.until : (['"Wait until…"', '«Esperar hasta que…»'] as const)
          add(step.id, `${name[0]} has no time limit.`, `«${name[1]}» no tiene límite de días.`)
        }
        break
      }
      case 'branch': {
        const conditions: { field?: string; op?: string; value?: unknown; doc_template_id?: string; doc_field_id?: string; answer_key?: string }[] = Array.isArray(c.conditions) ? c.conditions : []
        if (conditions.length === 0) add(step.id, 'An if/else step asks nothing, so everyone would take "Yes".', 'Un paso «Si / si no» no pregunta nada: todos irían por «Sí».')
        for (const cond of conditions) {
          const def = conditionFieldDef(String(cond.field ?? ''))
          if (!def) {
            add(step.id, 'An if/else step has a condition with no question.', 'Un paso «Si / si no» tiene una condición sin pregunta.')
            continue
          }
          if (def.subject === 'lead' && !isLeadAtom(ruleAtom(rule))) add(step.id, `"${def.label[0]}" only applies to leads.`, `«${def.label[1]}» solo aplica a leads.`)
          if (def.subject === 'patient' && def.value === 'doc_answer' && isLeadAtom(ruleAtom(rule))) add(step.id, 'Form answers only apply to patients.', 'Las respuestas de formularios solo aplican a pacientes.')
          if (def.value === 'doc_answer' && !(isUuid(cond.doc_template_id) && cond.doc_field_id)) {
            add(step.id, 'A form-answer condition does not say which form and question.', 'Una condición de respuesta no dice qué formulario y qué pregunta.')
          }
          if (def.value === 'doc_completed' && !isUuid(cond.doc_template_id)) {
            add(step.id, 'A "completed the form" condition does not say which form.', 'Una condición «Ha rellenado el formulario» no dice qué formulario.')
          }
          if (def.value === 'lead_answer' && !cond.answer_key) {
            add(step.id, 'A lead form condition does not say which question.', 'Una condición del formulario del lead no dice qué pregunta.')
          }
          if (def.value === 'patient_rules') {
            const rules = sanitizeAudienceRules(cond.value)
            for (const rc of rules ? [...rules.all, ...(rules.any_of ?? []).flat(), ...(rules.never ?? [])] : []) {
              if (!conditionIncomplete(rc)) continue
              const label = audienceFieldDef(rc.field)?.label ?? [rc.field, rc.field]
              add(step.id, `Choose at least one value in "${label[0]}".`, `Elige al menos un valor en «${label[1]}».`)
            }
          }
          if (!cond.op) add(step.id, `The condition "${def.label[0]}" has no comparison.`, `La condición «${def.label[1]}» no tiene comparación.`)
          const valueless = VALUELESS_OPS.includes(String(cond.op)) || def.value === 'doc_completed'
          const empty = cond.value === undefined || cond.value === null || cond.value === '' || (Array.isArray(cond.value) && cond.value.length === 0)
          if (!valueless && empty) add(step.id, `The condition "${def.label[0]}" has no value.`, `La condición «${def.label[1]}» no tiene valor.`)
        }
        break
      }
      case 'tag':
        if (!String(c.tag ?? '').trim()) add(step.id, 'A tag step has no tag.', 'Un paso de etiqueta no tiene etiqueta.')
        break
      case 'patient_type':
        if (!c.type_id) add(step.id, 'A patient type step has no type.', 'Un paso de tipo de paciente no tiene tipo.')
        if (isLeadAtom(ruleAtom(rule))) add(step.id, 'Patient types apply to patients, not leads.', 'Los tipos de paciente son de pacientes, no de leads.')
        break
      case 'assign_exercises':
        if (!c.program_id && !c.schedule_id) add(step.id, 'An assign-exercises step has no programme or schedule.', 'Un paso de asignar ejercicios no tiene programa ni pauta.')
        if (isLeadAtom(ruleAtom(rule))) add(step.id, 'Exercises are for patients, not leads.', 'Los ejercicios son de pacientes, no de leads.')
        break
      case 'notify': {
        const to = c.to ?? {}
        if (!to.team_member_id && !to.role_id && !to.practitioner_of_appointment && !to.patients_practitioner) add(step.id, 'A notify step does not say who to tell.', 'Un aviso no dice a quién avisar.')
        if (!String(c.title ?? '').trim()) add(step.id, 'A notify step has no message.', 'Un aviso no tiene texto.')
        break
      }
      case 'lead_stage':
        if (!c.stage) add(step.id, 'A lead stage step has no stage.', 'Un cambio de etapa no tiene etapa.')
        break
      case 'lead_assign':
        if (!c.team_member_id) add(step.id, 'An assign step has nobody to assign to.', 'Una asignación no dice a quién.')
        break
    }
  }
  return problems
}

/**
 * The steps every person has been through by the time they reach `id`: the
 * ones before it in its own chain, then the step it hangs from and the ones
 * before that, up to the root.
 */
export function stepsBefore(steps: DraftStep[], id: string): DraftStep[] {
  const out: DraftStep[] = []
  let step = steps.find((s) => s.id === id)
  while (step) {
    const at = step
    out.push(...chainOf(steps, at.parent_id, at.branch).filter((s) => s.position < at.position))
    step = at.parent_id ? steps.find((s) => s.id === at.parent_id) : undefined
    if (step) out.push(step)
  }
  return out
}

/** The forms the WhatsApp steps before `id` send, in no particular order. */
export function formsSentBefore(steps: DraftStep[], id: string): string[] {
  const ids = new Set<string>()
  for (const s of stepsBefore(steps, id)) {
    // An email carries a form too (its button opens it).
    if (s.action_type === 'email' && emailStepSendsForm(s.config ?? {}) && isUuid(s.config?.doc_template_id)) ids.add(s.config.doc_template_id)
    if (s.action_type !== 'whatsapp_template') continue
    for (const d of Array.isArray(s.config?.doc_template_ids) ? s.config.doc_template_ids : []) if (isUuid(d)) ids.add(d)
  }
  return [...ids]
}

/** The message steps of a flow, as "Send test to me" sends them: in tree order, flow steps left out. */
export function messageStepsInOrder(steps: DraftStep[]): DraftStep[] {
  const out: DraftStep[] = []
  const walk = (parentId: string | null, branch: string | null) => {
    for (const s of chainOf(steps, parentId, branch)) {
      if (MESSAGE_STEPS.includes(s.action_type)) out.push(s)
      const outlets = OUTLETS[s.action_type]
      if (outlets) for (const o of outlets) walk(s.id, o)
    }
  }
  walk(null, null)
  return out
}

/** A fresh id for a step the builder has just added, so its children can point at it before it is saved. */
export function newStepId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Fallback for very old browsers; still a valid v4 shape.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/**
 * Where someone on a removed step goes when they are "moved on": the step
 * that now follows the last surviving step before it, in the same chain --
 * so a step deleted outright hands over to what came after it, and one that
 * was replaced hands over to its replacement. Up the tree when the removed
 * step's whole chain went with it.
 */
export function successorInNewTree(removedId: string, oldSteps: DraftStep[], newSteps: DraftStep[]): DraftStep | null {
  const newIds = new Set(newSteps.map((s) => s.id))
  const byId = new Map(oldSteps.map((s) => [s.id, s]))
  let top = byId.get(removedId)
  while (top?.parent_id && !newIds.has(top.parent_id)) top = byId.get(top.parent_id)
  if (!top) return null
  const oldChain = chainOf(oldSteps, top.parent_id, top.branch)
  const before = oldChain.filter((s) => s.position < top!.position && newIds.has(s.id)).pop() ?? null
  const newChain = chainOf(newSteps, top.parent_id, top.branch)
  if (!before) return newChain[0] ?? null
  const anchor = newChain.findIndex((s) => s.id === before.id)
  return anchor >= 0 ? (newChain[anchor + 1] ?? null) : null
}

/**
 * A rule as the builder edits it, whatever it came from: one already carrying
 * its atom keeps it, with the old trigger settings taken out of its filters;
 * one written with an old trigger name (a template, the AI drafter, a rule
 * read before its atom existed) gets the atom that name is, and the filters
 * that make it behave as it did.
 */
export function withAtom<T extends { trigger?: unknown; trigger_event?: string | null; filters?: unknown }>(rule: T): Omit<T, 'trigger' | 'filters'> & { trigger: TriggerAtom; filters: Record<string, any> } {
  // Stored as JSON: anything that is not an object is no filters.
  const raw = rule.filters && typeof rule.filters === 'object' && !Array.isArray(rule.filters) ? (rule.filters as Record<string, any>) : {}
  const stored = asTriggerAtom(rule.trigger)
  if (stored) return { ...rule, trigger: stored, filters: onlyIfFilters(raw) }
  const { trigger, implied } = atomFromLegacy(String(rule.trigger_event ?? ''), raw)
  return { ...rule, trigger, filters: { ...onlyIfFilters(raw), ...implied } }
}
