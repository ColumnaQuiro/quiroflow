// What the bell shows (canvas «Avisos y tareas en la barra», option B, 28 Dec
// 2026), worked out from the rows and with no Vue in it: which kind of task a
// row is, how rows are grouped, which are too old to count, and what each
// notice says. The panel on the web (components/bell) and the app's screen
// (mobile/pages/bell.vue) draw the same answer.

import { staffDocumentCategoryLabel, staffDocumentPeriodLabel } from './staffDocuments'
import { workdayClock, workEntryLabel } from './workday'

export type BellT = (en: string, es: string) => string

export interface BellPerson { first_name: string; last_name: string | null }
export interface BellTask {
  id: string
  title: string
  due_at: string | null
  done_at: string | null
  created_at: string
  snoozed_until: string | null
  created_by: string | null
  kind: string | null
  conversation_key: string | null
  patient_id: string | null
  lead_id: string | null
  role_id: string | null
  rule_id: string | null
  appointment_id: string | null
  receptionist_handover: boolean
  /** A colleague says a patient is their own: an owner answers it with two buttons (decide_own_patient). */
  own_patient_claim: boolean
  patients: BellPerson | null
  leads: { full_name: string } | null
  automation_rules: { name: string } | null
}
export interface BellAbsence {
  id: string
  team_member_id: string
  kind: string
  starts_on: string
  ends_on: string
  half_day: boolean
  requested_at: string
  team_members: { full_name: string } | null
}
/** A clocking correction to decide: somebody's request, to an owner, or an owner's proposal, to the person. */
export interface BellCorrection {
  id: string
  work_date: string
  kind: string
  at: string
  reason: string
  requested_at: string
  proposed_by: string | null
  person: { full_name: string } | null
  proposer: { full_name: string } | null
  replaced: { at: string } | null
}
export interface BellNotice {
  id: string
  kind: string
  data: Record<string, unknown>
  patient_id: string | null
  appointment_id: string | null
  read_at: string | null
  created_at: string
  patients: BellPerson | null
}

export type BellKind = 'visit' | 'chat' | 'team' | 'automation' | 'review' | 'payment' | 'absence' | 'clocking' | 'recalls' | 'own'

/** 24x24 stroked paths, one per kind of row; the word beside it says the kind. */
export const BELL_ICONS = {
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2.2 2.2 0 0 0 4 0',
  visit: 'M6 5h12a2.5 2.5 0 0 1 2.5 2.5v10.5a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-10.5a2.5 2.5 0 0 1 2.5 -2.5zM3.5 10h17M8 3v4M16 3v4',
  chat: 'M4 5h16v11.5H10l-4 3.5v-3.5H4z',
  team: 'M8.2 8a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0zM4.5 20.5c.8-3.9 3.9-6 7.5-6s6.7 2.1 7.5 6',
  automation: 'M13 2.5L5 13.5h6l-1 8 8-11h-6z',
  review: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z',
  payment: 'M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21zM9.5 8h5M9.5 11.5h5',
  absence: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4',
  clocking: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 7.5V12l3 2',
  recalls: 'M9 4.5L4.5 9 9 13.5M4.5 9H14a5.5 5.5 0 0 1 0 11h-3',
  own: 'M8.2 8a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0zM4.5 20.5c.8-3.9 3.9-6 7.5-6 1 0 2 .15 2.9.45M14.5 18.5l2.2 2.2 4-4.4',
  done: 'M6 12.5l4 4 8-9',
  document: 'M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4M9.5 12h5M9.5 15.5h5',
  trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.2 11v5M13.8 11v5',
} as const
export type BellIcon = keyof typeof BELL_ICONS

export function kindLabel(kind: BellKind, t: BellT): string {
  return {
    visit: t('Visit', 'Cita'),
    chat: t('Chat', 'Chat'),
    team: t('Team', 'Equipo'),
    automation: t('Automation', 'Automatización'),
    review: t('Rating', 'Valoración'),
    payment: t('Payment', 'Cobro'),
    absence: t('Absence', 'Ausencia'),
    clocking: t('Working time', 'Registro de jornada'),
    recalls: t('Recalls', 'Recuperar'),
    own: t('Own patient', 'Paciente propio'),
  }[kind]
}

export function kindOfTask(task: Pick<BellTask, 'kind' | 'title' | 'appointment_id' | 'receptionist_handover' | 'rule_id'>): BellKind {
  if (task.kind === 'review' || task.kind === 'payment' || task.kind === 'chat') return task.kind
  if (task.receptionist_handover) return 'chat'
  if (task.appointment_id) return 'visit'
  // Written before `kind` existed (satisfactionSurvey.ts).
  if (/^Valoración \d\/5 /.test(task.title)) return 'review'
  return task.rule_id ? 'automation' : 'team'
}

/** "Paciente propio de Nora Ríos: Clara Montes". The task is stored with the colleague's name only (set_own_patient). */
export function claimTitle(task: BellTask, t: BellT): string {
  const colleague = task.title.replace(/^Paciente propio de /, '')
  const who = personOf(task)
  return who ? t(`${colleague}’s own patient: ${who}`, `Paciente propio de ${colleague}: ${who}`) : t(`${colleague}’s own patient`, `Paciente propio de ${colleague}`)
}

export function personOf(task: Pick<BellTask, 'patients' | 'leads'>): string {
  if (task.patients) return [task.patients.first_name, task.patients.last_name].filter(Boolean).join(' ')
  return task.leads?.full_name ?? ''
}
const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] ?? ''

/**
 * What a task's row says. The row carries no description, so the person has
 * to be in the title: when it does not name them, it is added after it.
 */
export function taskTitle(task: BellTask, t: BellT, memberName: (id: string) => string, me: string): string {
  const who = personOf(task)
  const kind = kindOfTask(task)
  if (kind === 'visit' && who) return t(`${who} asks to change their visit`, `${who} pide cambiar su cita`)
  if (task.kind === 'chat') {
    const by = task.created_by && task.created_by !== me ? firstName(memberName(task.created_by)) : ''
    const chat = who || task.conversation_key || ''
    return by ? t(`${by} passed you ${chat}’s chat`, `${by} te ha pasado el chat de ${chat}`) : t(`Answer ${chat}`, `Contestar a ${chat}`)
  }
  if (task.receptionist_handover) {
    // "Responder a Ana (cita mañana a las 10:00): pide hablar con alguien"
    // (handoverTaskTitle). The reason is in the chat; the visit so close is not.
    const soon = task.title.match(/\((?:cita|visit) (hoy|mañana|today|tomorrow) (?:a las|at) (\d{1,2}:\d{2}(?: [AP]M)?)\):/)
    const visit = soon ? ` (${soon[1] === 'hoy' || soon[1] === 'today' ? t(`visit today at ${soon[2]}`, `cita hoy a las ${soon[2]}`) : t(`visit tomorrow at ${soon[2]}`, `cita mañana a las ${soon[2]}`)})` : ''
    if (who) return `${t(`Answer ${who}`, `Contestar a ${who}`)}${visit}`
    return task.title.split(': ')[0]!
  }
  if (who && !task.title.includes(who) && !new RegExp(`(^|\\s)${escapeRe(firstName(who))}(\\s|[,.:;)]|$)`, 'i').test(task.title)) return `${task.title} · ${who}`
  return task.title
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ------------------------------------------------------------------- old ones
/** Nobody has touched it for a month: listed under its own heading, not counted. As my_bell() counts. */
export const OLD_AFTER_MS = 30 * 24 * 3600_000
export function lastTouched(task: Pick<BellTask, 'created_at' | 'due_at' | 'snoozed_until'>): number {
  return Math.max(...[task.created_at, task.due_at, task.snoozed_until].filter((x): x is string => !!x).map((x) => Date.parse(x)))
}
export const isOldTask = (task: Pick<BellTask, 'created_at' | 'due_at' | 'snoozed_until'>, now: number) => lastTouched(task) <= now - OLD_AFTER_MS

// --------------------------------------------------------------------- groups
export interface BellRow {
  key: string
  kind: BellKind
  /** The heading: a task's own sentence, or what the grouped ones have in common. */
  title: string
  tasks: BellTask[]
}
/** The title with the person taken out, so "Llamar a Ana" and "Llamar a Luis" are one kind of task. */
function commonTitle(task: BellTask): string {
  const who = personOf(task)
  let title = task.title
  for (const part of [who, firstName(who)]) if (part) title = title.replaceAll(part, '…')
  return title.replace(/\s+/g, ' ').trim()
}

/**
 * Rows for the list, in the order the tasks come. What an automation asked
 * for several people is one row that unfolds; everything else is its own.
 */
export function groupTasks(tasks: BellTask[], titleOf: (task: BellTask) => string): BellRow[] {
  const rows: BellRow[] = []
  const groups = new Map<string, BellRow>()
  for (const task of tasks) {
    const kind = kindOfTask(task)
    const key = kind === 'automation' ? `rule:${task.rule_id}:${commonTitle(task)}` : task.id
    const group = groups.get(key)
    if (group) {
      group.tasks.push(task)
      continue
    }
    const row: BellRow = { key, kind, title: titleOf(task), tasks: [task] }
    groups.set(key, row)
    rows.push(row)
  }
  for (const row of rows) {
    if (row.tasks.length < 2) continue
    const plain = commonTitle(row.tasks[0]!)
    row.title = plain.includes('…') ? row.tasks[0]!.automation_rules?.name || plain : plain
  }
  return rows
}

/** The month-old ones, by what they are, to close in one go. */
export function groupOldTasks(tasks: BellTask[], t: BellT): BellRow[] {
  const groups = new Map<string, BellRow>()
  for (const task of tasks) {
    const kind = kindOfTask(task)
    const key = kind === 'automation' ? `rule:${task.rule_id}` : kind
    const title =
      kind === 'automation' ? task.automation_rules?.name || commonTitle(task)
      : kind === 'visit' ? t('Visit changes requested', 'Cambios de cita pedidos')
      : kind === 'chat' ? t('Chats to answer', 'Chats por contestar')
      : kind === 'review' ? t('Low ratings', 'Valoraciones bajas')
      : kind === 'payment' ? t('Payments to look at', 'Cobros por revisar')
      : t('Tasks from the team', 'Tareas del equipo')
    const row = groups.get(key) ?? { key: `old:${key}`, kind, title, tasks: [] }
    row.tasks.push(task)
    groups.set(key, row)
  }
  return [...groups.values()].sort((a, b) => b.tasks.length - a.tasks.length)
}

// ---------------------------------------------------------------------- dates
export interface BellClock { locale: string; hour: Intl.DateTimeFormatOptions; now: number }
const DAY = 24 * 3600_000
const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/** "9:12" today, "Ayer", then "22 dic". */
export function whenLabel(iso: string, clock: BellClock, t: BellT): string {
  const at = new Date(iso)
  const days = Math.round((dayStart(clock.now) - dayStart(at.getTime())) / DAY)
  if (days === 0) return at.toLocaleTimeString(clock.locale, { ...clock.hour, minute: '2-digit' })
  if (days === 1) return t('Yesterday', 'Ayer')
  if (days === -1) return t('Tomorrow', 'Mañana')
  return at.toLocaleDateString(clock.locale, { day: 'numeric', month: 'short' }).replace('.', '')
}
/** A task's time: when it is for while that is ahead, else when it arrived. */
export function taskWhen(task: BellTask, clock: BellClock, t: BellT): string {
  if (!task.due_at || Date.parse(task.due_at) <= clock.now) return whenLabel(task.created_at, clock, t)
  const when = whenLabel(task.due_at, clock, t)
  return dayStart(Date.parse(task.due_at)) === dayStart(clock.now) ? t(`By ${when}`, `Para las ${when}`) : when
}

const plainDay = (day: string, locale: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, { ...options, timeZone: 'UTC' })
/** "del 4 al 8 de enero", "el viernes 15 de enero". */
export function leaveDates(a: { starts_on: string; ends_on: string; half_day?: boolean }, locale: string, t: BellT): string {
  if (a.starts_on === a.ends_on) {
    const day = plainDay(a.starts_on, locale, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
    return a.half_day ? t(`half of ${day}`, `medio día el ${day}`) : t(`on ${day}`, `el ${day}`)
  }
  const sameMonth = a.starts_on.slice(0, 7) === a.ends_on.slice(0, 7)
  const to = plainDay(a.ends_on, locale, { day: 'numeric', month: 'long' })
  const from = plainDay(a.starts_on, locale, { day: 'numeric', month: 'long' })
  return sameMonth ? t(`from ${from} to ${to}`, `del ${Number(a.starts_on.slice(8))} al ${to}`) : t(`from ${from} to ${to}`, `del ${from} al ${to}`)
}
export function absenceTitle(a: BellAbsence, locale: string, t: BellT): string {
  const who = a.team_members?.full_name ?? t('A colleague', 'Un compañero')
  const dates = leaveDates(a, locale, t)
  if (a.kind === 'vacation') return t(`${who} asks for holidays, ${dates}`, `${who} pide vacaciones, ${dates}`)
  if (a.kind === 'sick') return t(`${who} reports sick leave, ${dates}`, `${who} comunica una baja, ${dates}`)
  if (a.kind === 'training') return t(`${who} asks for training days, ${dates}`, `${who} pide días de formación, ${dates}`)
  return t(`${who} asks for time off, ${dates}`, `${who} pide libre, ${dates}`)
}

/** "salida el jueves 17 de diciembre a las 17:05". */
function entryWhen(c: { kind: string; work_date: string; at: string }, timeZone: string, locale: string, t: BellT): string {
  const day = plainDay(c.work_date, locale, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
  const what = workEntryLabel(c.kind, t).toLowerCase()
  const time = workdayClock(c.at, timeZone)
  return t(`${what} on ${day} at ${time}`, `${what} el ${day} a las ${time}`)
}
export function correctionTitle(c: BellCorrection, t: BellT): string {
  const who = (c.proposed_by ? c.proposer : c.person)?.full_name ?? t('A colleague', 'Un compañero')
  return c.proposed_by ? t(`${who} proposes a correction to your clocking`, `${who} propone corregir tu fichaje`) : t(`${who} asks to correct their clocking`, `${who} pide corregir su fichaje`)
}
/** "Salida el jueves 17 de diciembre a las 17:05 (sin fichar) · «Olvidé fichar la salida»". */
export function correctionDetail(c: BellCorrection, timeZone: string, locale: string, t: BellT): string {
  const when = entryWhen(c, timeZone, locale, t)
  const was = c.replaced ? t(`was ${workdayClock(c.replaced.at, timeZone)}`, `antes ${workdayClock(c.replaced.at, timeZone)}`) : t('missing', 'sin fichar')
  return `${when.charAt(0).toUpperCase()}${when.slice(1)} (${was}) · «${c.reason}»`
}

/** What "put off" offers now. This afternoon goes once it is nearly here. */
export function snoozeChoices(now: number, t: BellT, locale: string, hour: Intl.DateTimeFormatOptions): { key: string; label: string; note: string; at: Date }[] {
  const at = (days: number, h: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    d.setHours(h, 0, 0, 0)
    return d
  }
  const dayNote = (d: Date) => d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '').replace(',', '')
  const afternoon = at(0, 16)
  const tomorrow = at(1, 8)
  const toMonday = ((8 - new Date(now).getDay()) % 7) || 7
  const nextWeek = at(toMonday, 8)
  return [
    ...(afternoon.getTime() - now > 30 * 60_000 ? [{ key: 'afternoon', label: t('This afternoon', 'Esta tarde'), note: afternoon.toLocaleTimeString(locale, { ...hour, minute: '2-digit' }), at: afternoon }] : []),
    { key: 'tomorrow', label: t('Tomorrow', 'Mañana'), note: dayNote(tomorrow), at: tomorrow },
    { key: 'week', label: t('Next week', 'La semana que viene'), note: dayNote(nextWeek), at: nextWeek },
  ]
}

// -------------------------------------------------------------------- notices
export interface NoticeText { icon: BellIcon; title: string; detail: string }
const text = (v: unknown) => (typeof v === 'string' ? v : '')

export function noticeText(n: BellNotice, clock: BellClock, t: BellT, money: (cents: number, currency: string) => string): NoticeText {
  const d = n.data
  const who = n.patients ? [n.patients.first_name, n.patients.last_name].filter(Boolean).join(' ') : t('A patient', 'Un paciente')
  const by = text(d.by) || t('A colleague', 'Un compañero')
  if (n.kind === 'absence_decided') {
    const dates = leaveDates({ starts_on: text(d.starts_on), ends_on: text(d.ends_on), half_day: d.half_day === true }, clock.locale, t)
    const vacation = d.absence === 'vacation'
    const title = d.approved === true
      ? vacation ? t('Your holidays are approved', 'Tus vacaciones están aprobadas') : t('Your time off is approved', 'Tu ausencia está aprobada')
      : vacation ? t('Your holidays were not approved', 'No te han aprobado las vacaciones') : t('Your time off was not approved', 'No te han aprobado la ausencia')
    const line = t(`${dates}, by ${by}`, `${dates}, por ${by}`)
    return { icon: 'absence', title, detail: line.charAt(0).toUpperCase() + line.slice(1) }
  }
  if (n.kind === 'correction_decided') {
    const mine = d.proposed !== true
    const title = d.approved === true
      ? mine ? t('Your clocking correction is approved', 'Tu corrección de fichaje está aprobada') : t(`${by} accepted your correction`, `${by} ha aceptado tu corrección`)
      : mine ? t('Your clocking correction was not approved', 'No te han aprobado la corrección de fichaje') : t(`${by} did not accept your correction`, `${by} no ha aceptado tu corrección`)
    const line = entryWhen({ kind: text(d.entry), work_date: text(d.work_date), at: text(d.at) }, text(d.time_zone), clock.locale, t)
    return { icon: 'clocking', title, detail: line.charAt(0).toUpperCase() + line.slice(1) }
  }
  if (n.kind === 'mention') {
    const title = n.patients ? t(`${firstName(by)} mentioned you in ${who}’s chat`, `${firstName(by)} te ha mencionado en el chat de ${who}`) : t(`${firstName(by)} mentioned you in a chat`, `${firstName(by)} te ha mencionado en un chat`)
    return { icon: 'chat', title, detail: text(d.body) ? `«${text(d.body)}»` : '' }
  }
  if (n.kind === 'task_done') return { icon: 'done', title: t(`${firstName(by)} did your task`, `${firstName(by)} ha hecho tu tarea`), detail: text(d.title) }
  if (n.kind === 'task_deleted') return { icon: 'trash', title: t(`${firstName(by)} deleted your task`, `${firstName(by)} ha borrado tu tarea`), detail: text(d.title) }
  if (n.kind === 'document') {
    const count = Number(d.count) || 1
    return { icon: 'document', title: count > 1 ? t(`You have ${count} new documents`, `Tienes ${count} documentos nuevos`) : t('You have a new document', 'Tienes un documento nuevo'), detail: count === 1 && text(d.category) ? (d.category === 'payslip' && text(d.period) ? t(`Payslip for ${staffDocumentPeriodLabel(text(d.period), clock.locale)}`, `Nómina de ${staffDocumentPeriodLabel(text(d.period), clock.locale)}`) : staffDocumentCategoryLabel(text(d.category), t)) : '' }
  }
  if (n.kind === 'visit') {
    const title = {
      booked_online: t(`${who} booked online`, `${who} ha reservado online`),
      booked_by_receptionist: t(`The AI receptionist booked ${who}`, `La recepcionista IA ha dado cita a ${who}`),
      cancelled: t(`${who}’s visit was cancelled`, `Se ha cancelado la cita de ${who}`),
      rescheduled: t(`${who}’s visit was moved`, `Se ha movido la cita de ${who}`),
    }[text(d.event)] ?? who
    const zone = text(d.time_zone) || undefined
    const at = text(d.starts_at) ? new Date(text(d.starts_at)) : null
    if (!at) return { icon: 'visit', title, detail: '' }
    const day = at.toLocaleDateString(clock.locale, { weekday: 'long', day: 'numeric', month: 'short', timeZone: zone }).replace(',', '').replace('.', '')
    const time = at.toLocaleTimeString(clock.locale, { ...clock.hour, minute: '2-digit', timeZone: zone })
    const line = t(`${day} at ${time}`, `${day} a las ${time}`)
    return { icon: 'visit', title, detail: line.charAt(0).toUpperCase() + line.slice(1) }
  }
  const amount = typeof d.amount_cents === 'number' ? money(d.amount_cents, text(d.currency) || 'EUR') : ''
  const what = text(d.what)
  if (what === 'waitlist') return { icon: 'visit', title: t(`${who} joined the waitlist`, `${who} se ha apuntado a la lista de espera`), detail: '' }
  if (what === 'refund_pending') return { icon: 'payment', title: t(`${who} is owed a refund`, `Falta devolver el pago a ${who}`), detail: t('They cancelled a visit paid in the app and the refund failed. Do it from their record.', 'Ha cancelado una visita pagada en la app y la devolución ha fallado. Hazla desde su ficha.') }
  if (what === 'paid_cancelled') return { icon: 'payment', title: t(`${who} cancelled a paid visit`, `${who} ha cancelado una visita pagada`), detail: amount ? t(`${amount} paid at the desk`, `${amount} pagados en recepción`) : '' }
  return { icon: 'payment', title: what === 'paid_ahead' ? t(`${who} paid for their visit in advance`, `${who} ha pagado su visita por adelantado`) : t(`${who} paid online`, `${who} ha pagado online`), detail: amount }
}

// ------------------------------------------------------------- where they lead
export type BellTarget =
  | { type: 'patient'; id: string }
  | { type: 'lead'; id: string }
  | { type: 'chat'; key: string }
  | { type: 'ratings'; patientId: string | null }
  | { type: 'calendar'; date: string; practitionerId: string }
  | { type: 'recalls' | 'waitlist' | 'jornada' }

export function taskTarget(task: BellTask): BellTarget | null {
  const kind = kindOfTask(task)
  if (kind === 'review') return { type: 'ratings', patientId: task.patient_id }
  if (kind === 'chat') {
    const key = task.conversation_key ?? (task.lead_id ? `lead:${task.lead_id}` : task.patient_id)
    if (key) return { type: 'chat', key }
  }
  if (task.patient_id) return { type: 'patient', id: task.patient_id }
  return task.lead_id ? { type: 'lead', id: task.lead_id } : null
}
export function noticeTarget(n: Pick<BellNotice, 'kind' | 'data' | 'patient_id'>): BellTarget | null {
  if (n.kind === 'absence_decided' || n.kind === 'correction_decided' || n.kind === 'document') return { type: 'jornada' }
  if (n.kind === 'mention' && text(n.data.key)) return { type: 'chat', key: text(n.data.key) }
  if (n.data.what === 'waitlist') return { type: 'waitlist' }
  return n.patient_id ? { type: 'patient', id: n.patient_id } : null
}
