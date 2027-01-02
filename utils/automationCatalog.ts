// Everything the Automations screens name: triggers, steps, the events a wait
// or an exit can listen for, the questions a condition can ask and the filters
// a trigger can narrow on. One place, in both languages, so the list, the
// canvas, the inspector and the server's validation all describe a rule with
// the same words -- and so the server can reject exactly what the client
// would not offer.
//
// Pure data and small pure helpers only: imported by pages, components and
// server routes alike.

export type Pair = readonly [en: string, es: string]
export type Translate = (en: string, es: string) => string
export const say = (t: Translate, pair: Pair) => t(pair[0], pair[1])

// ------------------------------------------------------------------ triggers

export interface TriggerDef {
  value: string
  label: Pair
  /** "When…" sentence in the trigger panel's picker. */
  sentence: Pair
  description: Pair
  group: 'appointment' | 'money' | 'patient' | 'care' | 'membership' | 'waitlist' | 'segment' | 'lead'
  /** An appointment is in scope, so appointment-type / practitioner filters can apply. */
  appointmentContext: boolean
  /** Lead triggers are part of Growth. */
  growth?: boolean
}

export const TRIGGERS: TriggerDef[] = [
  {
    value: 'appointment.booked',
    label: ['Appointment booked', 'Cita reservada'],
    sentence: ['An appointment is booked', 'Se reserva una cita'],
    description: ['As soon as an appointment is booked in the app.', 'En cuanto se reserva una cita desde la app.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.checked_in',
    label: ['Patient checked in', 'Check-in del paciente'],
    sentence: ['The front desk checks a patient in', 'Recepción hace el check-in de un paciente'],
    description: ['The moment the front desk checks the patient in for their visit.', 'En el momento en que recepción registra la llegada del paciente.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.completed',
    label: ['Appointment completed', 'Cita completada'],
    sentence: ['An appointment is marked completed', 'Una cita se marca como completada'],
    description: ['Right after a visit is marked completed.', 'Justo después de marcar una visita como completada.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.cancelled',
    label: ['Appointment cancelled', 'Cita cancelada'],
    sentence: ['An appointment is cancelled', 'Se cancela una cita'],
    description: ['When an appointment is cancelled.', 'Cuando se cancela una cita.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.rescheduled',
    label: ['Appointment rescheduled', 'Cita reprogramada'],
    sentence: ['An appointment moves to another time', 'Una cita cambia de fecha u hora'],
    description: ["When an appointment's date or time changes.", 'Cuando cambia la fecha o la hora de una cita.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.no_show',
    label: ['Did not attend', 'No asistió'],
    sentence: ['An appointment is marked as missed', 'Una cita se marca como no asistida'],
    description: ['When an appointment is marked as a missed visit.', 'Cuando una cita se marca como no asistida.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.hours_before',
    label: ['Hours before the appointment', 'Horas antes de la cita'],
    sentence: ['A set number of hours before an appointment', 'Un número de horas antes de una cita'],
    description: ['Checked every 15 minutes; fires once per appointment and rule.', 'Se comprueba cada 15 minutos; salta una vez por cita y automatización.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.same_day',
    label: ['Day of the appointment, 9:00', 'El mismo día de la cita, a las 9:00'],
    sentence: ['The morning of an appointment', 'La mañana de la cita'],
    description: ['Once a day around 9:00, for every appointment booked that day.', 'Una vez al día hacia las 9:00, para cada cita reservada ese día.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.review_request',
    label: ['Days after the visit (review)', 'Días después de la cita (reseña)'],
    sentence: ['A set number of days after a completed visit', 'Un número de días después de una visita completada'],
    description: ['Use the Google review link variable to link straight to your review page.', 'Usa la variable del enlace de reseña de Google para enlazar directamente a tu página de reseñas.'],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'appointment.satisfaction',
    label: ['After the visit (satisfaction)', 'Después de la visita (satisfacción)'],
    sentence: ['Hours after the first visit and every few visits', 'Unas horas después de la primera visita y cada pocas visitas'],
    description: [
      'Asks "how did we do?" from 1 to 5 with the satisfaction link variable. Never more than once a month per patient; low scores reach the owners on Reputation.',
      'Pregunta «¿qué tal te hemos atendido?» del 1 al 5 con la variable del enlace para valorar. Nunca más de una vez al mes por paciente; las notas bajas llegan a los propietarios en Reputación.',
    ],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'satisfaction.answered',
    label: ['Satisfaction answered', 'Valoración recibida'],
    sentence: ['A patient rates their visit', 'Un paciente valora su visita'],
    description: [
      'When a patient answers the satisfaction question, by score: 4-5 can get the Google review link, 1-3 a call from the team.',
      'Cuando un paciente contesta la pregunta de satisfacción, según la nota: a un 4-5 se le puede pedir la reseña en Google, a un 1-3 que le llame el equipo.',
    ],
    group: 'appointment',
    appointmentContext: true,
  },
  {
    value: 'invoice.overdue',
    label: ['Invoice unpaid', 'Factura sin pagar'],
    sentence: ['A set number of days after an invoice, still unpaid', 'Un número de días después de una factura, sin pagar'],
    description: [
      'Checked once a day. Use the payment link variable so they can pay by card; a second reminder is another automation with more days. Patients with reminders paused are skipped.',
      'Se comprueba una vez al día. Usa la variable del enlace de pago para que paguen con tarjeta; un segundo recordatorio es otra automatización con más días. Se omite a los pacientes con los recordatorios pausados.',
    ],
    group: 'money',
    appointmentContext: false,
  },
  {
    value: 'invoice.paid',
    label: ['Invoice paid', 'Factura pagada'],
    sentence: ['An invoice is paid in full', 'Se paga una factura por completo'],
    description: ['Once an invoice is marked paid in full.', 'Cuando una factura se marca como pagada por completo.'],
    group: 'money',
    appointmentContext: true,
  },
  {
    value: 'patient.referred',
    label: ['Patient referred someone', 'Paciente referido'],
    sentence: ['A patient refers someone new', 'Un paciente refiere a alguien nuevo'],
    description: ['For the referring patient, as soon as they are linked as the referrer of a new patient.', 'Para quien refirió, en cuanto se le vincula como referente de un paciente nuevo.'],
    group: 'patient',
    appointmentContext: false,
  },
  {
    // The message goes to whoever referred them; the filters look at the
    // referred patient and their visit (server/utils/automationTriggers.ts:
    // fireReferredVisitTrigger). Every visit: "Completed visits" picks one.
    value: 'referral.visit_completed',
    label: ['Referred patient completes a visit', 'Paciente referido completa una cita'],
    sentence: ['A patient someone referred completes a visit', 'Un paciente referido completa una cita'],
    description: [
      'Sent to the patient who referred them, after each visit of theirs. To thank them only after the first, add "Completed visits" = 1; the filters look at the referred patient and their visit.',
      'Se envía a quien le refirió, tras cada cita suya. Para dar las gracias solo tras la primera, añade «Nº de visitas» = 1; los filtros miran al paciente referido y su cita.',
    ],
    group: 'patient',
    appointmentContext: true,
  },
  {
    value: 'membership.new_member',
    label: ['Membership started', 'Alta de membresía'],
    sentence: ['A patient starts a membership', 'Un paciente inicia una membresía'],
    description: ['When a patient starts a new membership.', 'Cuando un paciente inicia una membresía.'],
    group: 'membership',
    appointmentContext: false,
  },
  {
    value: 'membership.removed',
    label: ['Membership cancelled', 'Baja de membresía'],
    sentence: ["A patient's membership is cancelled", 'Se cancela la membresía de un paciente'],
    description: ["When a patient's membership is cancelled.", 'Cuando se cancela la membresía de un paciente.'],
    group: 'membership',
    appointmentContext: false,
  },
  {
    value: 'membership.payment_processed',
    label: ['Membership payment', 'Pago de membresía'],
    sentence: ['A membership charge succeeds', 'Se cobra una cuota de membresía'],
    description: ['Each time a recurring membership charge succeeds through Stripe.', 'Cada vez que un cobro recurrente de membresía se realiza a través de Stripe.'],
    group: 'membership',
    appointmentContext: false,
  },
  {
    value: 'waitlist.slot_offered',
    label: ['Waitlist slot offered', 'Hueco ofrecido de la lista de espera'],
    sentence: ['A freed slot is offered from the waitlist', 'Se ofrece un hueco libre a la lista de espera'],
    description: ['When a cancelled appointment is offered to the next patient on the waitlist.', 'Cuando una cita cancelada se ofrece al siguiente paciente de la lista de espera.'],
    group: 'waitlist',
    appointmentContext: false,
  },
  {
    value: 'patient.birthday',
    label: ["Patient's birthday", 'Cumpleaños del paciente'],
    sentence: ["It is a patient's birthday", 'Es el cumpleaños de un paciente'],
    description: ['Once a day, for every patient whose birthday is today.', 'Una vez al día, para cada paciente que cumple años hoy.'],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'patient.date',
    label: ['A date on the record', 'Una fecha de la ficha'],
    sentence: ['Some days before or after a date on the record', 'Unos días antes o después de una fecha de la ficha'],
    description: [
      'The last visit, a membership or care plan starting, or a date field of your own (a due date, an operation). Checked each day from 9:00.',
      'La última visita, el inicio de una membresía o de un plan de cuidado, o un campo de fecha propio (una fecha de parto, una operación). Se comprueba cada día desde las 9:00.',
    ],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'patient.tag_added',
    label: ['Tag added', 'Etiqueta añadida'],
    sentence: ['A tag is added to a patient', 'Se añade una etiqueta a un paciente'],
    description: ["When someone on the team, or an automation, adds the tag to the patient's record.", 'Cuando alguien del equipo, o una automatización, añade la etiqueta a la ficha del paciente.'],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'patient.tag_removed',
    label: ['Tag removed', 'Etiqueta quitada'],
    sentence: ['A tag is removed from a patient', 'Se quita una etiqueta a un paciente'],
    description: ["When someone on the team, or an automation, removes the tag from the patient's record.", 'Cuando alguien del equipo, o una automatización, quita la etiqueta de la ficha del paciente.'],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'patient.type_added',
    label: ['Patient type given', 'Se pone un tipo de paciente'],
    sentence: ['A patient is given a patient type', 'Se le pone un tipo a un paciente'],
    description: [
      "When someone on the team, or an automation, gives the patient a type (Settings > Patient types). Use it to send that type's forms or welcome.",
      'Cuando alguien del equipo, o una automatización, le pone un tipo al paciente (Ajustes › Tipos de paciente). Sirve para enviar los formularios o la bienvenida de ese tipo.',
    ],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'patient.type_removed',
    label: ['Patient type taken away', 'Se quita un tipo de paciente'],
    sentence: ['A patient type is taken away', 'Se le quita un tipo a un paciente'],
    description: ["When someone on the team, or an automation, takes the type off the patient's record.", 'Cuando alguien del equipo, o una automatización, quita el tipo de la ficha del paciente.'],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'doc.completed',
    label: ['Form completed', 'Formulario completado'],
    sentence: ['A patient completes a form', 'Un paciente completa un formulario'],
    description: [
      'When a form or consent is marked completed, by the patient or the team. Checked every 15 minutes.',
      'Cuando un formulario o consentimiento queda completado, por el paciente o el equipo. Se comprueba cada 15 minutos.',
    ],
    group: 'patient',
    appointmentContext: false,
  },
  {
    value: 'care_plan.milestone',
    label: ['Care plan milestone', 'Hito del plan de cuidado'],
    sentence: ['A visit of the care plan is completed', 'Se completa una visita del plan de cuidado'],
    description: [
      'After a completed visit: when the next one is a re-exam on the plan, when it was the last of the plan, or on visit number N. Checked every 15 minutes.',
      'Tras una visita completada: cuando la siguiente es una revisión del plan, cuando era la última del plan, o en la visita número N. Se comprueba cada 15 minutos.',
    ],
    group: 'care',
    appointmentContext: true,
  },
  {
    value: 'bono.running_low',
    label: ['Bono running low', 'Bono a punto de acabarse'],
    sentence: ['A bono is nearly used up', 'A un bono le quedan pocas sesiones'],
    description: [
      'When a session used leaves the bono with that many sessions or fewer, once per bono. Checked every 15 minutes.',
      'Cuando una sesión usada deja el bono con esas sesiones o menos, una vez por bono. Se comprueba cada 15 minutos.',
    ],
    group: 'care',
    appointmentContext: false,
  },
  {
    value: 'segment',
    label: ['A group of patients', 'Un segmento de pacientes'],
    sentence: ['A group of patients, once or on a schedule', 'Un grupo de pacientes, una vez o con un horario'],
    description: ['Everyone who matches the filters enters, once or every day or week.', 'Entran todos los que cumplen los filtros, una vez o cada día o semana.'],
    group: 'segment',
    appointmentContext: false,
  },
  {
    value: 'audience.entered',
    label: ['Enters a list or segment', 'Entra en una lista o segmento'],
    sentence: ['A patient enters a list or segment', 'Un paciente entra en una lista o un segmento'],
    description: [
      'When someone is added to the list, or starts matching the segment (checked every 15 minutes). The people already in it only if you say so.',
      'Cuando alguien se añade a la lista, o empieza a cumplir el segmento (se comprueba cada 15 minutos). Los que ya están, solo si lo indicas.',
    ],
    group: 'segment',
    appointmentContext: false,
  },
  {
    value: 'lead.created',
    label: ['New lead', 'Lead nuevo'],
    sentence: ['A new lead arrives', 'Llega un lead nuevo'],
    description: ['From Meta Ads, the web form or the public API.', 'De Meta Ads, del formulario web o de la API pública.'],
    group: 'lead',
    appointmentContext: false,
    growth: true,
  },
  {
    value: 'lead.stage_changed',
    label: ['Lead moved to a stage', 'Lead movido de etapa'],
    sentence: ['Someone moves a lead to a stage', 'Alguien mueve un lead a una etapa'],
    description: [
      'When the team (on the board or in the lead) or an automation moves the lead. Not when booking moves it on its own.',
      'Cuando el equipo (en el tablero o en el lead) o una automatización lo mueve. No cuando lo mueve sola una reserva.',
    ],
    group: 'lead',
    appointmentContext: false,
    growth: true,
  },
]

/** The dates "A date on the record" can count from, named for its title; a custom field is named by its own label in the panel. */
export const DATE_SOURCE_LABELS: Record<string, readonly [string, string]> = {
  last_visit: ['the last visit', 'la última visita'],
  membership_start: ['a membership starting', 'el inicio de la membresía'],
  care_plan_start: ['the care plan starting', 'el inicio del plan de cuidado'],
}

export const triggerDef = (value: string) => TRIGGERS.find((tr) => tr.value === value) ?? null
export const isLeadTrigger = (value: string) => value === 'lead.created' || value === 'lead.stage_changed'

/** The trigger as the list and the canvas name it, with its number filled in. */
export function triggerTitle(t: Translate, event: string, filters?: Record<string, unknown> | null): string {
  if (event === 'appointment.hours_before') {
    const h = Number(filters?.hours_before) || 24
    return t(`${h} hours before the appointment`, `${h} horas antes de la cita`)
  }
  if (event === 'appointment.review_request') {
    const d = Number(filters?.days_after) || 2
    return t(`${d} day${d === 1 ? '' : 's'} after the visit`, `${d} día${d === 1 ? '' : 's'} después de la cita`)
  }
  if (event === 'appointment.satisfaction') {
    const h = Number(filters?.hours_after) || 2
    const n = filters?.every_visits === undefined ? 10 : Number(filters.every_visits) || 0
    const first = filters?.first_visit !== false
    const when = [first ? t('the first visit', 'la primera visita') : '', n > 0 ? t(`every ${n} visits`, `cada ${n} visitas`) : ''].filter(Boolean).join(t(' and ', ' y '))
    return t(`${h} h after ${when || 'the visit'}`, `${h} h después de ${when || 'la visita'}`)
  }
  if (event === 'invoice.overdue') {
    const d = Number(filters?.days_overdue) || 7
    return t(`Invoice unpaid after ${d} day${d === 1 ? '' : 's'}`, `Factura sin pagar a los ${d} día${d === 1 ? '' : 's'}`)
  }
  if ((event === 'patient.tag_added' || event === 'patient.tag_removed') && String(filters?.trigger_tag ?? '').trim()) {
    const tag = String(filters!.trigger_tag).trim()
    return event === 'patient.tag_added' ? t(`Tagged "${tag}"`, `Etiquetado «${tag}»`) : t(`"${tag}" removed`, `Quitada «${tag}»`)
  }
  if ((event === 'patient.type_added' || event === 'patient.type_removed') && typeof filters?.trigger_type_name === 'string' && filters.trigger_type_name) {
    const name = filters.trigger_type_name
    return event === 'patient.type_added' ? t(`Given the type "${name}"`, `Se pone el tipo «${name}»`) : t(`Type "${name}" taken away`, `Se quita el tipo «${name}»`)
  }
  if (event === 'satisfaction.answered' && (filters?.trigger_score === 'high' || filters?.trigger_score === 'low')) {
    return filters.trigger_score === 'high' ? t('Rated the visit 4-5', 'Valoró la visita con 4-5') : t('Rated the visit 1-3', 'Valoró la visita con 1-3')
  }
  if (event === 'patient.date' && typeof filters?.trigger_date === 'string') {
    const n = Number(filters.trigger_days) || 0
    const what = DATE_SOURCE_LABELS[filters.trigger_date] ?? (['a date field', 'un campo de fecha'] as const)
    if (n === 0) return t(`On ${what[0]}`, `El día de ${what[1]}`)
    const before = filters.trigger_when === 'before' && String(filters.trigger_date).startsWith('field:')
    return before
      ? t(`${n} day${n === 1 ? '' : 's'} before ${what[0]}`, `${n} día${n === 1 ? '' : 's'} antes de ${what[1]}`)
      : t(`${n} day${n === 1 ? '' : 's'} after ${what[0]}`, `${n} día${n === 1 ? '' : 's'} después de ${what[1]}`)
  }
  if (event === 'care_plan.milestone') {
    if (filters?.trigger_milestone === 'finished') return t('Care plan finished', 'Plan de cuidado terminado')
    if (filters?.trigger_milestone === 'visit') {
      const n = Number(filters.trigger_visit_number) || 1
      return t(`Visit ${n} of the care plan`, `Visita ${n} del plan de cuidado`)
    }
    return t('Re-exam is the next visit', 'La siguiente visita es la revisión')
  }
  if (event === 'bono.running_low') {
    const n = Number.isInteger(Number(filters?.trigger_sessions_left)) && filters?.trigger_sessions_left !== undefined ? Number(filters.trigger_sessions_left) : 1
    return n === 0 ? t('Bono used up', 'Bono agotado') : t(`Bono with ${n} session${n === 1 ? '' : 's'} left`, `Bono con ${n} sesi${n === 1 ? 'ón' : 'ones'} restante${n === 1 ? '' : 's'}`)
  }
  if (event === 'lead.stage_changed' && typeof filters?.trigger_lead_stage === 'string') {
    const stage = LEAD_STAGE_OPTIONS.find((o) => o.value === filters.trigger_lead_stage)
    if (stage) return t(`Lead moved to ${stage.label[0]}`, `Lead movido a ${stage.label[1]}`)
  }
  const def = triggerDef(event)
  return def ? say(t, def.label) : event
}

// ------------------------------------------------------------------ steps

export type StepType =
  | 'whatsapp_template'
  | 'email'
  | 'webhook'
  | 'delay'
  | 'wait_until'
  | 'branch'
  | 'tag'
  | 'notify'
  | 'lead_stage'
  | 'lead_assign'
  | 'patient_type'
  | 'assign_exercises'

export type StepKind = 'message' | 'wait' | 'condition' | 'action'

export interface StepDef {
  type: StepType
  label: Pair
  hint: Pair
  group: 'messages' | 'time' | 'logic' | 'actions' | 'leads'
  kind: StepKind
  /** Only in lead rules, and only with Growth. */
  leadOnly?: boolean
  /** Two outlets below it rather than one chain after it. */
  outlets?: readonly [string, string]
}

export const STEP_TYPES: StepDef[] = [
  { type: 'whatsapp_template', label: ['WhatsApp', 'WhatsApp'], hint: ['A template approved by Meta', 'Una plantilla aprobada por Meta'], group: 'messages', kind: 'message' },
  { type: 'email', label: ['Email', 'Email'], hint: ["Subject and body with the patient's details", 'Asunto y cuerpo con los datos del paciente'], group: 'messages', kind: 'message' },
  { type: 'delay', label: ['Wait', 'Esperar'], hint: ['A while before the next step', 'Un tiempo antes del siguiente paso'], group: 'time', kind: 'wait' },
  { type: 'wait_until', label: ['Wait until…', 'Esperar hasta que…'], hint: ['They book, reply, pay or open the email · with a limit', 'Reserve, responda, pague o abra el email · con límite'], group: 'time', kind: 'wait', outlets: ['met', 'timeout'] },
  { type: 'branch', label: ['If / else', 'Si / si no'], hint: ['Two paths depending on their details', 'Dos caminos según sus datos'], group: 'logic', kind: 'condition', outlets: ['yes', 'no'] },
  { type: 'tag', label: ['Add or remove a tag', 'Añadir o quitar etiqueta'], hint: ["On the patient's record", 'En la ficha del paciente'], group: 'actions', kind: 'action' },
  { type: 'patient_type', label: ['Give or take a patient type', 'Poner o quitar tipo de paciente'], hint: ['Brings the exercises the type has', 'Trae los ejercicios que tenga el tipo'], group: 'actions', kind: 'action' },
  { type: 'assign_exercises', label: ['Assign exercises', 'Asignar ejercicios'], hint: ['A programme or a schedule by visit', 'Un programa o una pauta por visita'], group: 'actions', kind: 'action' },
  { type: 'notify', label: ['Notify someone on the team', 'Avisar a alguien del equipo'], hint: ['A notification on their phone and in the app', 'Un aviso en su móvil y en la app'], group: 'actions', kind: 'action' },
  { type: 'webhook', label: ['Notify another program', 'Avisar a otro programa'], hint: ['Zapier, Make or your own, by webhook', 'Zapier, Make o el tuyo, por webhook'], group: 'actions', kind: 'action' },
  { type: 'lead_stage', label: ['Change lead stage', 'Cambiar etapa del lead'], hint: ['New, contacted, booked, lost…', 'Nuevo, contactado, cita, perdido…'], group: 'leads', kind: 'action', leadOnly: true },
  { type: 'lead_assign', label: ['Assign the lead', 'Asignar el lead'], hint: ['To someone on the team', 'A alguien del equipo'], group: 'leads', kind: 'action', leadOnly: true },
]

export const STEP_GROUPS: { key: StepDef['group']; label: Pair }[] = [
  { key: 'messages', label: ['Messages', 'Mensajes'] },
  { key: 'time', label: ['Time', 'Tiempo'] },
  { key: 'logic', label: ['Logic', 'Lógica'] },
  { key: 'actions', label: ['Actions', 'Acciones'] },
  { key: 'leads', label: ['Leads', 'Leads'] },
]

export const KIND_LABEL: Record<StepKind | 'trigger' | 'end', Pair> = {
  trigger: ['Trigger', 'Disparador'],
  message: ['Message', 'Mensaje'],
  wait: ['Wait', 'Espera'],
  condition: ['Condition', 'Condición'],
  action: ['Action', 'Acción'],
  end: ['End', 'Fin'],
}

export const stepDef = (type: string) => STEP_TYPES.find((s) => s.type === type) ?? null
export const MESSAGE_STEPS: readonly string[] = ['whatsapp_template', 'email', 'webhook']
export const OUTLETS: Record<string, readonly [string, string]> = { branch: ['yes', 'no'], wait_until: ['met', 'timeout'] }

// ------------------------------------------------------------------ time

export const DELAY_UNITS = [
  { value: 'minutes', label: ['minutes', 'minutos'] as Pair, minutes: 1 },
  { value: 'hours', label: ['hours', 'horas'] as Pair, minutes: 60 },
  { value: 'days', label: ['days', 'días'] as Pair, minutes: 1440 },
  // Only ways of typing it: what is stored is minutes, and it reads back in days.
  { value: 'weeks', label: ['weeks', 'semanas'] as Pair, minutes: 10_080 },
  { value: 'months', label: ['months (30 days)', 'meses (30 días)'] as Pair, minutes: 43_200 },
] as const

export function splitMinutes(minutes: number): { value: number; unit: 'minutes' | 'hours' | 'days' } {
  const m = Math.max(0, Math.round(Number(minutes) || 0))
  if (m > 0 && m % 1440 === 0) return { value: m / 1440, unit: 'days' }
  if (m > 0 && m % 60 === 0) return { value: m / 60, unit: 'hours' }
  return { value: m, unit: 'minutes' }
}

export function durationText(t: Translate, minutes: number): string {
  const { value, unit } = splitMinutes(minutes)
  if (unit === 'days') return t(`${value} day${value === 1 ? '' : 's'}`, `${value} día${value === 1 ? '' : 's'}`)
  if (unit === 'hours') return t(`${value} hour${value === 1 ? '' : 's'}`, `${value} hora${value === 1 ? '' : 's'}`)
  return t(`${value} min`, `${value} min`)
}

// ------------------------------------------------------------------ waits and exits

export interface WaitEventDef {
  value: string
  /** "Wait until they …" */
  until: Pair
  /** The same under the step's kind («Esperar hasta»): «Hasta que reserve». */
  headline: Pair
  /** Picker label, "Reserve una cita". */
  label: Pair
  met: Pair
  /** Followed by a duration: "No reservó en 7 días". */
  timeoutPrefix: Pair
}

export const WAIT_EVENTS: WaitEventDef[] = [
  { value: 'appointment.booked', until: ['Wait until they book', 'Esperar hasta que reserve'], headline: ['Until they book', 'Hasta que reserve'], label: ['They book an appointment', 'Reserve una cita'], met: ['Booked', 'Reservó'], timeoutPrefix: ['Did not book in', 'No reservó en'] },
  { value: 'whatsapp.replied', until: ['Wait until they reply', 'Esperar hasta que responda'], headline: ['Until they reply', 'Hasta que responda'], label: ['They reply on WhatsApp', 'Responda por WhatsApp'], met: ['Replied', 'Respondió'], timeoutPrefix: ['No reply in', 'No respondió en'] },
  { value: 'invoice.paid', until: ['Wait until they pay', 'Esperar hasta que pague'], headline: ['Until they pay', 'Hasta que pague'], label: ['They pay what they owe', 'Pague lo pendiente'], met: ['Paid', 'Pagó'], timeoutPrefix: ['Did not pay in', 'No pagó en'] },
  { value: 'email.opened', until: ['Wait until they open the email', 'Esperar hasta que abra el email'], headline: ['Until they open the email', 'Hasta que abra el email'], label: ['They open the email', 'Abra el email'], met: ['Opened', 'Lo abrió'], timeoutPrefix: ['Not opened in', 'No lo abrió en'] },
  { value: 'email.clicked', until: ['Wait until they click the email', 'Esperar hasta que haga clic'], headline: ['Until they click the email', 'Hasta que haga clic'], label: ['They click a link in the email', 'Haga clic en el email'], met: ['Clicked', 'Hizo clic'], timeoutPrefix: ['No click in', 'No hizo clic en'] },
  { value: 'appointment.checked_in', until: ['Wait until they check in', 'Esperar hasta que haga check-in'], headline: ['Until they check in', 'Hasta que haga check-in'], label: ['They check in', 'Haga check-in'], met: ['Checked in', 'Hizo check-in'], timeoutPrefix: ['No check-in in', 'Sin check-in en'] },
  { value: 'doc.completed', until: ['Wait until they complete the form', 'Esperar hasta que complete el formulario'], headline: ['Until they complete the form', 'Hasta que complete el formulario'], label: ['They complete a form', 'Complete un formulario'], met: ['Completed', 'Lo completó'], timeoutPrefix: ['Not completed in', 'No lo completó en'] },
]
export const waitEventDef = (value: string) => WAIT_EVENTS.find((w) => w.value === value) ?? null

export const EXIT_EVENTS: { value: string; label: Pair; hint: Pair; leadOnly?: boolean }[] = [
  { value: 'appointment.booked', label: ['Books an appointment', 'Reserva una cita'], hint: ['Once they have come back, there is no point in insisting.', 'Para quien ya ha vuelto, no tiene sentido seguir insistiendo.'] },
  { value: 'whatsapp.replied', label: ['Replies on WhatsApp', 'Responde por WhatsApp'], hint: ['A person on the team takes it from there.', 'Pasa a una persona del equipo.'] },
  { value: 'lead.converted', label: ['Becomes a patient (leads)', 'Se convierte en paciente (leads)'], hint: ['Lead automations only.', 'Solo automatizaciones de leads.'], leadOnly: true },
]

export const ENTRY_MODES: { value: 'every_time' | 'one_at_a_time' | 'once_ever'; label: Pair }[] = [
  { value: 'every_time', label: ['Enters again (once per trigger)', 'Entra otra vez (una por cada vez que ocurre)'] },
  { value: 'one_at_a_time', label: ['Not until they have finished', 'No entra hasta terminar'] },
  { value: 'once_ever', label: ['Only once, ever', 'Solo una vez en la vida'] },
]

export const DEFAULT_QUIET_HOURS = { from: '10:00', to: '20:00', days: [1, 2, 3, 4, 5, 6] }

/**
 * Why a message may also reach patients who did not accept marketing: it is
 * a service message. An offer or a promotion is not one -- sending it to them
 * breaks the LSSI (art. 21) and the GDPR -- so the person switching it on says
 * which of these it is, and the audit trail keeps their answer.
 */
export const SERVICE_REASONS: { value: string; label: Pair }[] = [
  { value: 'appointment', label: ['It is about their appointment or treatment', 'Es sobre su cita o su tratamiento'] },
  { value: 'clinic', label: ['The clinic closes or changes its hours', 'Cierre o cambio de horario de la clínica'] },
  { value: 'billing', label: ['It is about an invoice or a payment of theirs', 'Es sobre una factura o un pago suyo'] },
  { value: 'other', label: ['Another service notice', 'Otro aviso de servicio'] },
]

const WEEKDAYS: Pair[] = [
  ['Monday', 'lunes'],
  ['Tuesday', 'martes'],
  ['Wednesday', 'miércoles'],
  ['Thursday', 'jueves'],
  ['Friday', 'viernes'],
  ['Saturday', 'sábado'],
  ['Sunday', 'domingo'],
]
export const weekdayName = (t: Translate, iso: number) => say(t, WEEKDAYS[((iso || 7) - 1) % 7]!)

export function quietHoursText(t: Translate, q: { from: string; to: string; days?: number[] } | null | undefined): string {
  if (!q) return ''
  const days = (q.days ?? []).map((d) => (d === 0 ? 7 : d)).sort()
  let range = ''
  if (days.length === 0 || days.length === 7) range = t('every day', 'todos los días')
  else if (days.join(',') === '1,2,3,4,5,6') range = t('Monday to Saturday', 'de lunes a sábado')
  else if (days.join(',') === '1,2,3,4,5') range = t('Monday to Friday', 'de lunes a viernes')
  else range = days.map((d) => weekdayName(t, d)).join(', ')
  return t(`Between ${q.from} and ${q.to}, ${range}`, `Entre ${q.from} y ${q.to}, ${range}`)
}

// ------------------------------------------------------------------ conditions

export type ValueKind = 'none' | 'text' | 'number' | 'multi' | 'balance' | 'channel' | 'doc_answer' | 'doc_completed' | 'lead_answer' | 'patient_rules'
export type OptionSource = 'appointment_types' | 'practitioners' | 'lead_stages' | 'lead_channels' | 'clinics' | 'memberships' | 'patient_types'

export interface ConditionFieldDef {
  field: string
  label: Pair
  ops: { op: string; label: Pair }[]
  value: ValueKind
  options?: OptionSource
  /** Patients only / leads only; neither means both. */
  subject?: 'patient' | 'lead'
  /** Needs the appointment the run is about. */
  appointment?: boolean
}

const BOOL_OPS: ConditionFieldDef['ops'] = [
  { op: 'is_true', label: ['yes', 'sí'] },
  { op: 'is_false', label: ['no', 'no'] },
]
const EXISTS_OPS: ConditionFieldDef['ops'] = [
  { op: 'is_true', label: ['exists', 'existe'] },
  { op: 'is_false', label: ['does not exist', 'no existe'] },
]
const IN_OPS: ConditionFieldDef['ops'] = [
  { op: 'in', label: ['is', 'es'] },
  { op: 'not_in', label: ['is not', 'no es'] },
]

export const BRANCH_FIELDS: ConditionFieldDef[] = [
  { field: 'has_future_appointment', label: ['Future appointment', 'Cita futura'], ops: EXISTS_OPS, value: 'none', subject: 'patient' },
  {
    field: 'total_visits',
    label: ['Completed visits', 'Nº de visitas'],
    ops: [
      { op: 'gte', label: ['at least', 'al menos'] },
      { op: 'lte', label: ['at most', 'como mucho'] },
      { op: 'is', label: ['exactly', 'exactamente'] },
    ],
    value: 'number',
    subject: 'patient',
  },
  {
    field: 'tags',
    label: ['Tag', 'Etiqueta'],
    ops: [
      { op: 'contains', label: ['contains', 'contiene'] },
      { op: 'not_contains', label: ['does not contain', 'no contiene'] },
    ],
    value: 'text',
    subject: 'patient',
  },
  { field: 'patient_type_ids', label: ['Patient type', 'Tipo de paciente'], ops: [{ op: 'in', label: ['is one of', 'es alguno de'] }, { op: 'not_in', label: ['is none of', 'no es ninguno de'] }], value: 'multi', options: 'patient_types', subject: 'patient' },
  { field: 'balance_cents', label: ['Balance', 'Saldo'], ops: [{ op: 'balance', label: ['is', 'es'] }], value: 'balance', subject: 'patient' },
  { field: 'membership_active', label: ['Active membership', 'Membresía activa'], ops: BOOL_OPS, value: 'none', subject: 'patient' },
  { field: 'appointment_type_id', label: ['Appointment type', 'Tipo de cita'], ops: IN_OPS, value: 'multi', options: 'appointment_types', subject: 'patient', appointment: true },
  { field: 'practitioner_id', label: ['Practitioner', 'Profesional'], ops: IN_OPS, value: 'multi', options: 'practitioners', subject: 'patient', appointment: true },
  {
    field: 'marketing_channels',
    label: ['Marketing consent', 'Consentimiento de marketing'],
    ops: [
      { op: 'is', label: ['accepted', 'aceptó'] },
      { op: 'is_not', label: ['did not accept', 'no aceptó'] },
    ],
    value: 'channel',
    subject: 'patient',
  },
  {
    field: 'doc_answer',
    label: ['Form answer', 'Respuesta de un formulario'],
    ops: [
      { op: 'gte', label: ['at least', 'al menos'] },
      { op: 'lte', label: ['at most', 'como mucho'] },
      { op: 'is', label: ['is', 'es'] },
      { op: 'contains', label: ['contains', 'contiene'] },
    ],
    value: 'doc_answer',
    subject: 'patient',
  },
  {
    // A form completed by the patient, on the reception tablet or by the
    // team. Any copy counts, whenever it was filled in, unless the condition
    // asks only about copies made since the automation started (since_start).
    field: 'doc_completed',
    label: ['Completed the form', 'Ha rellenado el formulario'],
    ops: BOOL_OPS,
    value: 'doc_completed',
    subject: 'patient',
  },
  { field: 'replied_since_start', label: ['Replied on WhatsApp', 'Respondió por WhatsApp'], ops: BOOL_OPS, value: 'none' },
  // Every WhatsApp this automation sent them failed (a number with no
  // WhatsApp, most often). Goes after a short wait: the failure is reported
  // a moment after the send.
  { field: 'whatsapp_undeliverable', label: ['WhatsApp did not reach them', 'El WhatsApp no le llegó'], ops: BOOL_OPS, value: 'none' },
  {
    // Every WhatsApp message they sent since the run started. A tap on a
    // template's quick-reply button arrives as the button's own words, so
    // "contains · Prefiero que me llaméis" follows the button.
    field: 'reply_text',
    label: ['Their WhatsApp reply', 'Su respuesta por WhatsApp'],
    ops: [
      { op: 'contains', label: ['contains', 'contiene'] },
      { op: 'is', label: ['is exactly', 'es exactamente'] },
      { op: 'not_contains', label: ['does not contain', 'no contiene'] },
    ],
    value: 'text',
  },
  {
    // The clinic's clock when the run gets here, as a whole hour (09:45 is
    // 9). Two of them, "from 8" and "before 12", make a morning.
    field: 'clinic_hour',
    label: ['Time at the clinic (hour, 0-23)', 'Hora en la clínica (0-23)'],
    ops: [
      { op: 'gte', label: ['is from', 'es desde las'] },
      { op: 'lt', label: ['is before', 'es antes de las'] },
    ],
    value: 'number',
  },
  { field: 'email_opened_since_start', label: ['Opened the email', 'Abrió el email'], ops: BOOL_OPS, value: 'none' },
  { field: 'email_clicked_since_start', label: ['Clicked the email', 'Hizo clic en el email'], ops: BOOL_OPS, value: 'none' },
  { field: 'has_email', label: ['Has an email address', 'Tiene email'], ops: BOOL_OPS, value: 'none' },
  { field: 'has_phone', label: ['Has a phone number', 'Tiene teléfono'], ops: BOOL_OPS, value: 'none' },
  { field: 'lead_stage', label: ['Lead stage', 'Etapa del lead'], ops: IN_OPS, value: 'multi', options: 'lead_stages', subject: 'lead' },
  { field: 'lead_channel', label: ['Lead channel', 'Canal del lead'], ops: IN_OPS, value: 'multi', options: 'lead_channels', subject: 'lead' },
  {
    // A question on the lead form (a Meta lead ad's), as {{answer_…}} names
    // it. Free text, so "at least 7" reads a leading number and anything
    // that is not one goes down "No".
    field: 'lead_answer',
    label: ['Lead form answer', 'Respuesta del formulario del lead'],
    ops: [
      { op: 'gte', label: ['at least', 'al menos'] },
      { op: 'lte', label: ['at most', 'como mucho'] },
      { op: 'is', label: ['is', 'es'] },
      { op: 'contains', label: ['contains', 'contiene'] },
    ],
    value: 'lead_answer',
    subject: 'lead',
  },
  {
    field: 'lead_source',
    label: ['Lead source', 'Origen del lead'],
    ops: [
      { op: 'contains', label: ['contains', 'contiene'] },
      { op: 'is', label: ['is', 'es'] },
    ],
    value: 'text',
    subject: 'lead',
  },
  // The conditions of a group send (utils/audienceRules.ts) as one question:
  // every field they have, answered for this patient by the same evaluator.
  {
    field: 'patient_rules',
    label: ['Meets these conditions', 'Cumple estas condiciones'],
    ops: [
      { op: 'is_true', label: ['yes', 'sí'] },
      { op: 'is_false', label: ['no', 'no'] },
    ],
    value: 'patient_rules',
    subject: 'patient',
  },
]
export const conditionFieldDef = (field: string) => BRANCH_FIELDS.find((f) => f.field === field) ?? null

/** Ops that compare against nothing. */
export const VALUELESS_OPS = ['is_true', 'is_false']

export const BALANCE_OPTIONS: { value: string; op: string; cents: number; label: Pair }[] = [
  { value: 'owes', op: 'lt', cents: 0, label: ['owes money', 'debe dinero'] },
  { value: 'credit', op: 'gt', cents: 0, label: ['is in credit', 'tiene saldo a favor'] },
  { value: 'zero', op: 'is', cents: 0, label: ['is settled', 'está al día'] },
]

export const CONSENT_CHANNEL_OPTIONS: { value: string; label: Pair }[] = [
  { value: 'whatsapp', label: ['WhatsApp', 'WhatsApp'] },
  { value: 'email', label: ['Email', 'Email'] },
  { value: 'sms', label: ['SMS', 'SMS'] },
]

// ------------------------------------------------------------------ trigger filters

export type FilterKey =
  | 'appointment_types'
  | 'visit_types'
  | 'practitioners'
  | 'total_visits'
  | 'no_prior_appointments'
  | 'has_future_appointment'
  | 'tag_contains'
  | 'balance'
  | 'membership'
  | 'last_visit'
  | 'last_visit_within'
  | 'min_visits'
  | 'max_visits'
  | 'no_whatsapp_sent'
  | 'care_plan_overdue'
  | 'clinics'
  | 'audience'
  | 'appointment_status'
  | 'appointment_source'
  | 'appointment_location'
  | 'reminder_unanswered'
  | 'appointment_confirmed'
  | 'visit_number'
  | 'not_rated'
  | 'invoice_unpaid'
  | 'patient_types'
  | 'age'
  | 'contact'
  | 'marketing_consent'
  | 'care_plan_state'
  | 'bono_active'

export interface FilterDef {
  key: FilterKey
  label: Pair
  /** Only with an appointment in scope. */
  appointment?: boolean
  /** Not offered on a segment (its patients have no appointment). */
  segment?: boolean
  /** Only for these moments, as "subject.moment". */
  moments?: string[]
  /** Not offered where an appointment is in scope: "Appointment type" says it there. */
  noAppointment?: boolean
}

// Exactly the filter set evaluateAutomationFilters understands (plus the two
// it gained for segments, last_visit and clinics). "Solo si" in the trigger
// panel writes these keys into automation_rules.filters, the way the old
// editor did, so a rule saved here and a rule saved there read the same.
export const FILTERS: FilterDef[] = [
  { key: 'appointment_types', label: ['Appointment type', 'Tipo de cita'], appointment: true },
  // The same types, asked of the patient's history rather than of an
  // appointment in scope: a group send (a one-off above all) has none, so
  // "Appointment type" cannot be offered there. Completed visits of any of
  // these; with it, the visit-count and last-visit filters count only them.
  { key: 'visit_types', label: ['Visit type', 'Tipo de visita'], segment: true, noAppointment: true },
  { key: 'practitioners', label: ['Practitioner', 'Profesional'], appointment: true },
  { key: 'total_visits', label: ['Completed visits', 'Nº de visitas'], segment: true },
  { key: 'no_prior_appointments', label: ['First-time patient', 'Paciente nuevo'], appointment: true },
  { key: 'has_future_appointment', label: ['Future appointment', 'Cita futura'], segment: true },
  { key: 'last_visit', label: ['Last visit', 'Última visita'], segment: true },
  // The other edge of a band, and a visit-count range: what a recall needs to
  // tell "one visit, three weeks to four months ago" from "two or more, six
  // months to a year" (utils/automationAudience.ts).
  { key: 'last_visit_within', label: ['Last visit no earlier than', 'Última visita como mucho hace'], segment: true },
  { key: 'min_visits', label: ['At least N visits', 'Mínimo de visitas'], segment: true },
  { key: 'max_visits', label: ['At most N visits', 'Máximo de visitas'], segment: true },
  { key: 'no_whatsapp_sent', label: ['No WhatsApp sent recently', 'Sin WhatsApp reciente'], segment: true },
  { key: 'care_plan_overdue', label: ['Behind on their care plan', 'Retrasado en su plan'], segment: true },
  { key: 'tag_contains', label: ['Tag', 'Etiqueta'], segment: true },
  { key: 'balance', label: ['Balance', 'Saldo'], segment: true },
  { key: 'membership', label: ['Membership', 'Membresía'], segment: true },
  { key: 'clinics', label: ['Location', 'Sede'], segment: true },
  // In (or not in) one of the clinic's lists or segments. Not offered on a
  // group send, which is aimed at a list or segment directly instead.
  { key: 'audience', label: ['In a list or segment', 'En una lista o segmento'] },
  // Added with the trigger atoms (utils/automationTrigger.ts): what the old
  // timed triggers decided by themselves, and more of what a clinic asks.
  { key: 'appointment_status', label: ['Appointment status', 'Estado de la cita'], appointment: true },
  { key: 'appointment_source', label: ['Booked by', 'Reservada por'], appointment: true },
  { key: 'appointment_location', label: ["Appointment's location", 'Sede de la cita'], appointment: true },
  { key: 'reminder_unanswered', label: ['Has not answered a reminder', 'No ha contestado a un recordatorio'], appointment: true },
  // The other side of it: they said they are coming. What a "see you in an
  // hour" message is for, so it does not reach someone who never answered.
  { key: 'appointment_confirmed', label: ['Patient confirmed the appointment', 'El paciente ha confirmado la cita'], appointment: true },
  { key: 'visit_number', label: ['Visit number', 'Número de visita'], appointment: true },
  { key: 'not_rated', label: ['Not asked to rate recently', 'Sin valoración pedida hace poco'] },
  { key: 'invoice_unpaid', label: ['Still unpaid', 'Sin pagar'], moments: ['invoice.issued'] },
  { key: 'patient_types', label: ['Patient type', 'Tipo de paciente'] },
  { key: 'age', label: ['Age', 'Edad'] },
  { key: 'contact', label: ['Contact details', 'Datos de contacto'] },
  { key: 'marketing_consent', label: ['Marketing consent', 'Consentimiento de marketing'] },
  { key: 'care_plan_state', label: ['Care plan', 'Plan de cuidado'] },
  { key: 'bono_active', label: ['Bono with sessions left', 'Bono con sesiones'] },
]

/** Which filters a rule's stored filters object currently uses, in display order. */
export function filtersInUse(filters: Record<string, unknown> | null | undefined): FilterKey[] {
  const f = filters ?? {}
  const used: FilterKey[] = []
  const has = (k: string) => f[k] !== undefined && f[k] !== null
  // A list filter counts as soon as its list exists, even empty: adding one
  // writes `[]` (defaultFilterValue), and requiring an entry hid the row the
  // moment it was added -- so "Tipo de cita" could never be picked at all.
  // An empty list means "any" to evaluateAutomationFilters and segmentAudience.
  if (Array.isArray(f.appointment_type_ids) || typeof f.appointment_type_id === 'string') used.push('appointment_types')
  if (Array.isArray(f.visit_type_ids)) used.push('visit_types')
  if (Array.isArray(f.practitioner_ids)) used.push('practitioners')
  if (has('total_visits')) used.push('total_visits')
  if (f.no_prior_appointments === true) used.push('no_prior_appointments')
  if (has('has_future_appointment')) used.push('has_future_appointment')
  if (has('last_visit_before_days')) used.push('last_visit')
  if (has('last_visit_within_days')) used.push('last_visit_within')
  if (has('min_visits')) used.push('min_visits')
  if (has('max_visits')) used.push('max_visits')
  if (has('no_whatsapp_sent_days')) used.push('no_whatsapp_sent')
  if (has('care_plan_overdue_days')) used.push('care_plan_overdue')
  // Present, even while still empty: a row just added has to stay on screen.
  if (typeof f.tag_contains === 'string') used.push('tag_contains')
  if (f.balance === 'debit' || f.balance === 'credit') used.push('balance')
  if (f.membership_active === true || (Array.isArray(f.membership_ids) && f.membership_ids.length)) used.push('membership')
  if (Array.isArray(f.clinic_ids)) used.push('clinics')
  if (Array.isArray(f.in_audiences) || Array.isArray(f.not_in_audiences)) used.push('audience')
  if (Array.isArray(f.appointment_statuses)) used.push('appointment_status')
  if (Array.isArray(f.appointment_sources)) used.push('appointment_source')
  if (Array.isArray(f.appointment_clinic_ids)) used.push('appointment_location')
  if (f.reminder_unanswered === true) used.push('reminder_unanswered')
  if (f.appointment_confirmed === true) used.push('appointment_confirmed')
  if (f.visit_number && typeof f.visit_number === 'object') used.push('visit_number')
  if (has('not_rated_days')) used.push('not_rated')
  if (f.invoice_unpaid === true) used.push('invoice_unpaid')
  if (Array.isArray(f.patient_type_ids)) used.push('patient_types')
  if (has('age_min') || has('age_max')) used.push('age')
  if (has('has_email') || has('has_phone')) used.push('contact')
  if (Array.isArray(f.marketing_channels_any)) used.push('marketing_consent')
  if (has('care_plan_state')) used.push('care_plan_state')
  if (has('bono_active')) used.push('bono_active')
  return used
}

/** The stored keys a filter owns, so removing it removes exactly those. */
export const FILTER_KEYS: Record<FilterKey, string[]> = {
  appointment_types: ['appointment_type_ids', 'appointment_type_id'],
  visit_types: ['visit_type_ids'],
  practitioners: ['practitioner_ids'],
  total_visits: ['total_visits'],
  no_prior_appointments: ['no_prior_appointments'],
  has_future_appointment: ['has_future_appointment'],
  last_visit: ['last_visit_before_days'],
  last_visit_within: ['last_visit_within_days'],
  min_visits: ['min_visits'],
  max_visits: ['max_visits'],
  no_whatsapp_sent: ['no_whatsapp_sent_days'],
  care_plan_overdue: ['care_plan_overdue_days'],
  tag_contains: ['tag_contains'],
  balance: ['balance'],
  membership: ['membership_active', 'membership_ids'],
  clinics: ['clinic_ids'],
  audience: ['in_audiences', 'not_in_audiences'],
  appointment_status: ['appointment_statuses'],
  appointment_source: ['appointment_sources'],
  appointment_location: ['appointment_clinic_ids'],
  reminder_unanswered: ['reminder_unanswered'],
  appointment_confirmed: ['appointment_confirmed'],
  visit_number: ['visit_number'],
  not_rated: ['not_rated_days'],
  invoice_unpaid: ['invoice_unpaid'],
  patient_types: ['patient_type_ids'],
  age: ['age_min', 'age_max'],
  contact: ['has_email', 'has_phone'],
  marketing_consent: ['marketing_channels_any'],
  care_plan_state: ['care_plan_state'],
  bono_active: ['bono_active'],
}

/** A filter's starting value when added. */
export function defaultFilterValue(key: FilterKey): Record<string, unknown> {
  switch (key) {
    case 'appointment_types':
      return { appointment_type_ids: [] }
    case 'visit_types':
      return { visit_type_ids: [] }
    case 'practitioners':
      return { practitioner_ids: [] }
    case 'total_visits':
      return { total_visits: 1 }
    case 'no_prior_appointments':
      return { no_prior_appointments: true }
    case 'has_future_appointment':
      return { has_future_appointment: false }
    case 'last_visit':
      return { last_visit_before_days: 180 }
    case 'last_visit_within':
      return { last_visit_within_days: 365 }
    case 'min_visits':
      return { min_visits: 2 }
    case 'max_visits':
      return { max_visits: 1 }
    case 'no_whatsapp_sent':
      return { no_whatsapp_sent_days: 30 }
    case 'care_plan_overdue':
      return { care_plan_overdue_days: 7 }
    case 'tag_contains':
      return { tag_contains: '' }
    case 'balance':
      return { balance: 'debit' }
    case 'membership':
      return { membership_active: true }
    case 'clinics':
      return { clinic_ids: [] }
    case 'audience':
      return { in_audiences: [] }
    case 'appointment_status':
      return { appointment_statuses: ['completed'] }
    case 'appointment_source':
      return { appointment_sources: ['online'] }
    case 'appointment_location':
      return { appointment_clinic_ids: [] }
    case 'reminder_unanswered':
      return { reminder_unanswered: true }
    case 'appointment_confirmed':
      return { appointment_confirmed: true }
    case 'visit_number':
      return { visit_number: { first: true, every: 0 } }
    case 'not_rated':
      return { not_rated_days: 30 }
    case 'invoice_unpaid':
      return { invoice_unpaid: true }
    case 'patient_types':
      return { patient_type_ids: [] }
    case 'age':
      return { age_min: 18 }
    case 'contact':
      return { has_email: true }
    case 'marketing_consent':
      return { marketing_channels_any: ['whatsapp'] }
    case 'care_plan_state':
      return { care_plan_state: 'active' }
    case 'bono_active':
      return { bono_active: true }
  }
}

/** The appointment statuses the status filter offers. */
export const APPOINTMENT_STATUS_OPTIONS: { value: string; label: Pair }[] = [
  { value: 'booked', label: ['Booked', 'Reservada'] },
  { value: 'completed', label: ['Attended', 'Completada'] },
  { value: 'no_show', label: ['Did not attend', 'No asistió'] },
  { value: 'cancelled', label: ['Cancelled', 'Cancelada'] },
]

/** Who booked the appointment (appointments.source). */
export const APPOINTMENT_SOURCE_OPTIONS: { value: string; label: Pair }[] = [
  { value: 'staff', label: ['The team', 'Recepción'] },
  { value: 'online', label: ['Online or in the app', 'Online o en la app'] },
  { value: 'receptionist', label: ['The AI receptionist', 'La recepcionista IA'] },
  { value: 'waitlist', label: ['The waitlist', 'La lista de espera'] },
  { value: 'api', label: ['The public API', 'La API pública'] },
]

// ------------------------------------------------------------------ WhatsApp variables

export type VariableGroup = 'patient' | 'appointment' | 'links' | 'billing' | 'clinic' | 'lead'

export const VARIABLE_SOURCES: { value: string; label: Pair; group?: VariableGroup }[] = [
  { value: 'first_name', label: ['First name', 'Nombre del paciente'], group: 'patient' },
  { value: 'last_name', label: ['Last name', 'Apellidos'], group: 'patient' },
  { value: 'email', label: ['Email', 'Email'], group: 'patient' },
  { value: 'next_appointment', label: ['Appointment date & time', 'Fecha y hora de la cita'], group: 'appointment' },
  { value: 'appointment_date', label: ['Appointment date', 'Fecha de la cita'], group: 'appointment' },
  { value: 'appointment_time', label: ['Appointment time', 'Hora de la cita'], group: 'appointment' },
  { value: 'google_review_link', label: ['Google review link', 'Enlace de reseña de Google'], group: 'links' },
  { value: 'satisfaction_link', label: ['Satisfaction question link', 'Enlace para valorar la visita'], group: 'links' },
  { value: 'video_link', label: ['Video call link', 'Enlace de la videoconsulta'], group: 'links' },
  { value: 'waitlist_claim_link', label: ['Waitlist claim link', 'Enlace para reservar el hueco'], group: 'links' },
  { value: 'waitlist_slot_datetime', label: ['Offered slot date & time', 'Fecha y hora del hueco ofrecido'], group: 'appointment' },
  { value: 'invoice_number', label: ['Invoice number', 'Número de factura'], group: 'billing' },
  { value: 'invoice_amount_owed', label: ['Amount owed', 'Importe pendiente'], group: 'billing' },
  { value: 'invoice_pay_link', label: ['Payment link (card)', 'Enlace de pago (tarjeta)'], group: 'links' },
  { value: 'booking_link', label: ['Online booking link', 'Enlace de reserva online'], group: 'links' },
  { value: 'clinic_name', label: ['Clinic name', 'Nombre de la clínica'], group: 'clinic' },
  { value: 'clinic_phone', label: ['Clinic phone', 'Teléfono de la clínica'], group: 'clinic' },
  { value: 'clinic_address', label: ['Clinic address', 'Dirección de la clínica'], group: 'clinic' },
  // A recall reads better from "Léa" than from "the clinic". The clinic's
  // name when the patient has no practitioner, so Meta never gets an empty
  // parameter (it refuses the whole message over one).
  { value: 'practitioner_first_name', label: ["Their practitioner's first name", 'Nombre de su profesional'], group: 'patient' },
  // The practitioner of the appointment that fired the rule -- "Soy Marta"
  // on a first visit booked online, where the patient has no practitioner of
  // their own yet and {{practitioner_first_name}} would name whoever is
  // first on the team. The clinic's name outside an appointment trigger.
  { value: 'appointment_practitioner_first_name', label: ["Appointment's practitioner (first name)", 'Profesional de la cita (nombre)'], group: 'appointment' },
  { value: 'last_visit_month', label: ['Month of their last visit', 'Mes de su última visita'], group: 'patient' },
  // "4 meses": how long since their last completed visit.
  { value: 'time_since_last_visit', label: ['Time since their last visit', 'Tiempo desde su última cita'], group: 'patient' },
  // Full names. {{practitioner_first_name}} stands in a colleague while their
  // own is away; these two always name the person on the record.
  { value: 'usual_practitioner_name', label: ['Their usual practitioner', 'Profesional habitual'], group: 'patient' },
  { value: 'last_practitioner_name', label: ['Who saw them last', 'Último profesional que le atendió'], group: 'patient' },
  { value: 'app_links', label: ['Links to the app', 'Enlaces a la app'], group: 'links' },
  // Only on "Referred patient completes a visit": who they referred.
  { value: 'referred_first_name', label: ['First name of who they referred', 'Nombre del paciente referido'], group: 'patient' },
  { value: 'text', label: ['Fixed text', 'Texto fijo'] },
]

/** What a dynamic URL button's parameter can be (runAutomationActions: buttonParamValue). */
export const BUTTON_PARAM_SOURCES: { value: string; label: Pair }[] = [
  { value: '', label: ["Default (name and id)", 'Por defecto (nombre e id)'] },
  { value: 'doc', label: ['A document to sign or fill', 'Un documento para firmar o rellenar'] },
  { value: 'phone', label: ['Their phone number', 'Su teléfono'] },
  { value: 'first_name', label: ['First name', 'Nombre'] },
  // For a button whose URL ends in /v/{{1}}: the videoconsulta of the visit.
  { value: 'video_code', label: ['Video call (the code of its link)', 'Videoconsulta (el código de su enlace)'] },
  { value: 'text', label: ['Fixed text', 'Texto fijo'] },
]

/**
 * Merge fields an email can use, inserted as {{key}}. {{form_link}} is the
 * email's own: the form chosen on the step (config.doc_template_id), minted
 * per patient when it goes out. A WhatsApp step picks its forms per button
 * instead (doc_template_ids), so it is not among the template variables.
 */
export const EMAIL_MERGE_FIELDS: { value: string; label: Pair; group?: VariableGroup }[] = [
  ...VARIABLE_SOURCES.filter((v) => v.value !== 'text'),
  { value: 'form_link', label: ['Link to the form chosen for this email', 'Enlace al formulario elegido para este email'], group: 'links' },
]

/** The headings the variable picker sorts merge fields under, in this order. */
export const VARIABLE_GROUPS: { key: VariableGroup; label: Pair }[] = [
  { key: 'patient', label: ['Patient', 'Paciente'] },
  { key: 'appointment', label: ['Appointment', 'Cita'] },
  { key: 'links', label: ['Links', 'Enlaces'] },
  { key: 'billing', label: ['Billing', 'Facturación'] },
  { key: 'clinic', label: ['Clinic', 'Clínica'] },
  { key: 'lead', label: ['Their answers', 'Sus respuestas'] },
]

// ------------------------------------------------------------------ runs

/** Why a run ended early (automation_sequence_runs.stopped_reason), in words. */
export const STOP_REASONS: Record<string, Pair> = {
  converted: ['Became a patient', 'Se hizo paciente'],
  already_a_patient: ['Already a patient', 'Ya era paciente'],
  lead_deleted: ['The lead was deleted', 'Se borró el lead'],
  lost: ['The lead was marked lost', 'El lead se marcó como perdido'],
  no_contact: ['No phone or email', 'Sin teléfono ni email'],
  rule_shortened: ['The automation was shortened past where they were', 'La automatización se acortó por detrás de donde estaba'],
  not_entitled: ['Growth is no longer on the subscription', 'Growth ya no está en la suscripción'],
  patient_deleted: ['The patient record was deleted', 'Se borró su ficha'],
  exited: ['Left when an exit event happened', 'Salió al ocurrir un evento de salida'],
  taken_out: ['Taken out by someone on the team', 'Lo sacó alguien del equipo'],
  step_removed: ['The step they were on was removed', 'Se quitó el paso en el que estaba'],
  appointment_deleted: ['The appointment was deleted', 'Se eliminó la cita'],
  appointment_cancelled: ['The appointment was cancelled', 'Se canceló la cita'],
  appointment_answered: ['They already confirmed or asked to change the appointment', 'Ya confirmó o pidió cambiar la cita'],
  declined: ['Asked not to be contacted (WhatsApp reply)', 'Pidió que no le contactemos (respuesta por WhatsApp)'],
  snoozed: ['Asked to be written to later (WhatsApp reply)', 'Pidió que le escribamos más adelante (respuesta por WhatsApp)'],
  left_the_clinic: ['Said they moved away or will not be back', 'Dijo que se ha mudado o que no volverá'],
  no_longer_matches: ['No longer matched the conditions when the wait after the trigger ended', 'Ya no cumplía las condiciones al acabar la espera tras el disparador'],
}

/** A run history row's outcome, in words. */
export const OUTCOMES: Record<string, Pair> = {
  started: ['Entered', 'Entró'],
  sent: ['Sent', 'Enviado'],
  dry_run: ['Test mode · not sent', 'Prueba · no enviado'],
  skipped: ['Skipped', 'Omitido'],
  failed: ['Failed', 'Falló'],
  waiting: ['Waiting', 'Esperando'],
  deferred: ['Deferred', 'Aplazado'],
  stopped: ['Left', 'Salió'],
  finished: ['Finished', 'Terminó'],
  retried: ['Retried', 'Reintentado'],
  branched: ['Condition', 'Condición'],
  met: ['It happened', 'Ocurrió'],
  timed_out: ['Time ran out', 'Se acabó el tiempo'],
  applied: ['Done', 'Hecho'],
  // Message rows (History tab)
  would_send: ['Test mode · not sent', 'Prueba · no enviado'],
  delivered: ['Delivered', 'Entregado'],
  read: ['Read', 'Leído'],
  opened: ['Opened', 'Abierto'],
  clicked: ['Clicked', 'Clic'],
  bounced: ['Bounced', 'Rebotado'],
}

// ------------------------------------------------------------------ leads

/** Stages a lead's automations stop at (the engine cancels its runs), so nothing can start on reaching them. */
export const LEAD_STOP_STAGES: readonly string[] = ['converted', 'lost']

export const LEAD_STAGE_OPTIONS: { value: string; label: Pair }[] = [
  { value: 'new', label: ['New', 'Nuevo'] },
  { value: 'contacted', label: ['Contacted', 'Contactado'] },
  { value: 'qualified', label: ['Qualified', 'Cualificado'] },
  { value: 'booked', label: ['Booked', 'Con cita'] },
  { value: 'showed', label: ['Showed', 'Vino'] },
  { value: 'converted', label: ['Patient', 'Paciente'] },
  { value: 'lost', label: ['Lost', 'Perdido'] },
]

export const LEAD_CHANNEL_OPTIONS: { value: string; label: Pair }[] = [
  { value: 'whatsapp', label: ['WhatsApp', 'WhatsApp'] },
  { value: 'sms', label: ['SMS', 'SMS'] },
  { value: 'phone', label: ['Phone', 'Teléfono'] },
  { value: 'web', label: ['Web', 'Web'] },
  { value: 'instagram', label: ['Instagram', 'Instagram'] },
  { value: 'facebook', label: ['Facebook', 'Facebook'] },
  { value: 'walk_in', label: ['Walk-in', 'En persona'] },
  { value: 'messenger', label: ['Messenger', 'Messenger'] },
  { value: 'webchat', label: ['Website chat', 'Chat de la web'] },
]
