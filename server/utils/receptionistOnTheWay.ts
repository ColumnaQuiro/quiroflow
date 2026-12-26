import { announceHandover } from '~/server/utils/receptionistSend'
import { needsNoAnswer, sentBySystem } from '~/utils/receptionistAutoReply'
import { DEFAULT_CLINIC_TIMEZONE, wallClock } from '~/utils/clinicClock'

// Somebody writing on their way to a visit, with nobody answering.
//
// A new patient wrote "Necesito que respondáis" at 10:26 because the map was
// taking her sixteen kilometres away. A person had the conversation, so the
// receptionist kept out, and nobody answered; she found the clinic by herself
// five minutes later, having said she was going home (23 Dec 2026). Every
// other check waits an hour, which is after the visit.
//
// Run from receptionist-draft-cron, every minute while messages arrive.

/** How long such a message waits for an answer. */
export const ON_THE_WAY_MINUTES = 5
/** Not looked at once this old: the other checks have it. */
const MAX_AGE_MINUTES = 60
/** The visit is this soon... */
const BEFORE_MINUTES = 120
/** ...or began this recently, and they are late. */
const AFTER_MINUTES = 30

type Message = { patient_id: string; direction: string; body: string; at: string; answers: boolean; app: boolean }

/** Tells a person about each, once. The patients told about. */
export async function alertUnansweredOnTheWay(supabase: any, accountIds: string[], now = new Date()): Promise<string[]> {
  if (!accountIds.length) return []
  const { data: visits, error } = await supabase
    .from('appointments')
    .select('account_id, patient_id, starts_at, clinics(timezone)')
    .in('account_id', accountIds)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .not('patient_id', 'is', null)
    .gt('starts_at', new Date(now.getTime() - AFTER_MINUTES * 60_000).toISOString())
    .lt('starts_at', new Date(now.getTime() + BEFORE_MINUTES * 60_000).toISOString())
    .order('starts_at')
    .limit(500)
  if (error) throw new Error(error.message)
  const next = new Map<string, { accountId: string; startsAt: string; timeZone: string }>()
  for (const v of (visits ?? []) as { account_id: string; patient_id: string; starts_at: string; clinics: { timezone: string | null } | null }[]) {
    if (!next.has(v.patient_id)) next.set(v.patient_id, { accountId: v.account_id, startsAt: v.starts_at, timeZone: v.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE })
  }
  if (!next.size) return []

  const since = new Date(now.getTime() - MAX_AGE_MINUTES * 60_000).toISOString()
  const patientIds = [...next.keys()]
  const [{ data: wa }, { data: app }] = await Promise.all([
    supabase.from('whatsapp_messages').select('patient_id, direction, body_preview, transcript, created_at, template_name, rule_id, automation_action_id, origin').in('patient_id', patientIds).gt('created_at', since).order('created_at').limit(1000),
    supabase.from('patient_app_messages').select('patient_id, direction, body, created_at').in('patient_id', patientIds).gt('created_at', since).order('created_at').limit(500),
  ])
  const messages: Message[] = [
    ...((wa ?? []) as { patient_id: string; direction: string; body_preview: string | null; transcript: string | null; created_at: string; template_name: string | null; rule_id: string | null; automation_action_id: string | null; origin: string | null }[])
      // A reminder going out meanwhile answers nobody.
      .map((m) => ({ patient_id: m.patient_id, direction: m.direction, body: m.transcript?.trim() || m.body_preview || '', at: m.created_at, answers: m.direction === 'outbound' && !sentBySystem(m), app: false })),
    ...((app ?? []) as { patient_id: string; direction: string; body: string | null; created_at: string }[])
      .map((m) => ({ patient_id: m.patient_id, direction: m.direction, body: m.body ?? '', at: m.created_at, answers: m.direction === 'outbound', app: true })),
  ].sort((a, b) => a.at.localeCompare(b.at))

  const told: string[] = []
  for (const [patientId, visit] of next) {
    const theirs = messages.filter((m) => m.patient_id === patientId)
    const answeredAt = theirs.filter((m) => m.answers).at(-1)?.at ?? ''
    const waiting = theirs.filter((m) => m.direction === 'inbound' && m.at > answeredAt)
    if (!waiting.length || needsNoAnswer(waiting.map((m) => m.body))) continue
    if (now.getTime() - Date.parse(waiting[0]!.at) < ON_THE_WAY_MINUTES * 60_000) continue
    // Somebody has been told about these messages already, by this or any other check.
    const { data: tasks } = await supabase.from('staff_tasks').select('id').eq('account_id', visit.accountId).eq('patient_id', patientId).eq('receptionist_handover', true).gte('created_at', waiting[0]!.at).limit(1)
    if ((tasks ?? []).length) continue
    const { data: patient } = await supabase.from('patients').select('first_name').eq('id', patientId).eq('account_id', visit.accountId).maybeSingle()
    if (!patient) continue
    const { hour, minute } = wallClock(new Date(visit.startsAt), visit.timeZone)
    const said = waiting.map((m) => m.body.trim()).filter(Boolean).join(' / ').slice(0, 140)
    await announceHandover(supabase, visit.accountId, { kind: 'patient', patientId, channel: waiting.at(-1)!.app ? 'app' : 'whatsapp' }, patient.first_name ?? 'Paciente', `Tiene la cita a las ${hour}:${String(minute).padStart(2, '0')}, escribe hace ${ON_THE_WAY_MINUTES} minutos o más y nadie le ha contestado${said ? `: «${said}»` : ''}. Puede estar de camino.`)
    told.push(patientId)
  }
  return told
}
