import { patientsWithPhone } from '~/utils/patientsWithPhone'

// A multi-step automation for a lead: send, wait, send again, and stop the
// moment it stops being appropriate.
//
// This file is the lead half of it: when a lead should stop being messaged
// (sequenceStopReason), and the shared vocabulary of
// a run's history (logRunEvent, stepLabel, the stop reasons). Advancing a run
// -- lead or patient -- is server/utils/automationEngine.ts, which calls the
// checks below before every step exactly as this file used to.

/** The cron ticks every 15 minutes, so that is the real floor for any delay. */
export const SEQUENCE_TICK_MINUTES = 15

export interface SequenceRun {
  id: string
  account_id: string
  rule_id: string
  /** Exactly one of lead_id / patient_id is set. */
  lead_id: string | null
  patient_id?: string | null
  appointment_id?: string | null
  context?: Record<string, any> | null
  current_action_id?: string | null
  next_position: number
  waiting_for?: string | null
  wait_deadline?: string | null
  attempts?: number
  last_error?: string | null
  /** When the step it is parked before came (or comes) due. */
  resume_at?: string | null
}

/** What every caller has to select for the engine to advance a run. */
export const RUN_COLUMNS =
  'id, account_id, rule_id, lead_id, patient_id, appointment_id, context, current_action_id, next_position, waiting_for, wait_deadline, attempts, last_error, resume_at'

export type StopReason =
  | 'converted'
  | 'already_a_patient'
  | 'lead_deleted'
  | 'lost'
  | 'no_contact'
  | 'rule_shortened'
  | 'not_entitled'
  | 'patient_deleted'
  | 'exited'
  // A person pressed "Take out" on the Automations screen.
  | 'taken_out'
  // The step they were on was removed from the automation, and whoever saved
  // it chose to take the people on it out rather than move them on.
  | 'step_removed'
  // The appointment the run was started for was deleted from the calendar.
  | 'appointment_deleted'
  // The visit a reminder run was counting down to was cancelled.
  | 'appointment_cancelled'
  // The patient already answered the reminder -- confirmed, or asked to
  // change the visit -- so the rest of it has nothing left to ask.
  | 'appointment_answered'
  // The patient told the receptionist they moved away or will not be back.
  | 'left_the_clinic'
  // The patient replied "No, gracias", BAJA or STOP on WhatsApp: they are
  // now "do not contact", and every run they were in ends here.
  | 'declined'
  // The patient replied "Más adelante": parked in Recalls for two months,
  // and the recall that asked ends rather than chasing.
  | 'snoozed'
  // The trigger held them back ("3 hours after check-in") and, by then, they
  // no longer passed the automation's "only if" filters.
  | 'no_longer_matches'

/**
 * A stop reason, or null to carry on.
 *
 * There used to be a third answer, 'defer', for when PracticeHub could not be
 * reached: until 9 Dec 2026 this also asked PracticeHub's API whether the lead
 * was a patient there. It never could answer -- the API ignores ?email= and
 * returns the clinic's first 25 patients, so a match was luck -- while it cost
 * a slow call per lead per tick and, on a 429, held the drip back 15 minutes.
 * PracticeHub's patients reach QuiroFlow through the importer, and the email
 * and phone checks below find them there.
 */
export type SequenceVerdict = StopReason | null

/**
 * Whether this lead should still be receiving the sequence.
 *
 * Re-checked before every step, not once at the start -- the entire value of
 * the drip is that it stops when it should, and between one message and the
 * next the person may have booked, replied, or been marked lost. n8n does the
 * same thing for the same reason.
 *
 * `already_a_patient` is the case that matters most and the one a stage check
 * alone misses: somebody can be booked in at the desk without anybody
 * touching the lead card, so the lead still says 'new' while the person is
 * sitting in the waiting room. Matching on phone and email is the same check
 * /api/public/v1/patients/lookup does, and it tolerates a number typed
 * differently.
 */
export async function sequenceStopReason(
  supabase: any,
  accountId: string,
  lead: { id: string; stage: string; patient_id: string | null; deleted_at: string | null; phone: string | null; email: string | null },
): Promise<SequenceVerdict> {
  if (lead.deleted_at) return 'lead_deleted'
  if (lead.stage === 'converted' || lead.patient_id) return 'converted'
  if (lead.stage === 'lost') return 'lost'
  if (!lead.phone && !lead.email) return 'no_contact'

  if (lead.email) {
    const { data } = await supabase.from('patients').select('id').eq('account_id', accountId).ilike('email', lead.email).limit(1)
    if ((data ?? []).length > 0) return 'already_a_patient'
  }

  if (lead.phone) {
    // Every page of the account's numbers, not the first 1000. A read that
    // fails throws, and every caller leaves the run due for the next tick --
    // it does not go on to send as if nobody had matched.
    const matched = await patientsWithPhone(supabase, accountId, lead.phone.replace(/\D/g, ''))
    if (matched.size > 0) return 'already_a_patient'
  }

  return null
}

export function delayMinutes(config: Record<string, any>) {
  const raw = Number(config?.delay_minutes)
  if (!Number.isFinite(raw) || raw <= 0) return SEQUENCE_TICK_MINUTES
  return Math.max(raw, SEQUENCE_TICK_MINUTES)
}

/**
 * How many times a failing step is tried before the run is parked as
 * 'failed'. The first attempt plus two retries, one tick apart: enough to
 * ride out a Meta or webhook blip, few enough that a real problem is on the
 * Executions tab within the hour rather than retried all week.
 */
export const MAX_STEP_ATTEMPTS = 3

/**
 * Meta's #132001: it holds no template of that name and language at the
 * moment. The builder does not switch an automation on without its template,
 * so this is one the clinic has edited or made again since, which Meta takes
 * hours to have ready: 35 messages were lost to it in December 2026, all of
 * them to templates that worked again the next morning. Tried a few times a
 * day for about two days: each try leaves a line in the Inbox, so no oftener.
 */
export const TEMPLATE_WAIT_ATTEMPTS = 7
export const TEMPLATE_WAIT_MINUTES = 240
export const templateNotAtMeta = (detail: string | null | undefined) => /\(#132001\)/.test(detail ?? '')

/** The plain-language reason a run stopped, as the Executions tab shows it. */
export const STOP_REASON_TEXT: Record<StopReason, string> = {
  converted: 'Became a patient',
  already_a_patient: 'Already a patient (matched by phone or email)',
  lead_deleted: 'Lead was deleted',
  lost: 'Lead was marked lost',
  no_contact: 'Lead has no phone or email',
  rule_shortened: 'The automation was shortened past where this lead was',
  not_entitled: 'Growth is no longer on the subscription',
  patient_deleted: 'Patient was deleted',
  exited: 'Left the automation when an exit event happened',
  taken_out: 'Taken out by someone on the team',
  step_removed: 'The step they were on was removed from the automation',
  appointment_deleted: 'The appointment it was about was deleted',
  appointment_cancelled: 'The appointment it was reminding them of was cancelled',
  appointment_answered: 'The patient already confirmed the appointment or asked to change it',
  declined: 'The patient asked not to be contacted (WhatsApp reply)',
  snoozed: 'The patient asked to be written to later (WhatsApp reply)',
  left_the_clinic: 'The patient said they moved away or will not be back (AI receptionist)',
  no_longer_matches: 'No longer matched the automation\'s conditions when the wait after the trigger ended',
}

/** What a step is called in the history, copied at the time it ran. */
export function stepLabel(action: { action_type: string; config: Record<string, any> }) {
  if (action.action_type === 'delay') {
    const minutes = delayMinutes(action.config)
    if (minutes % 1440 === 0) return `Wait ${minutes / 1440} day${minutes === 1440 ? '' : 's'}`
    if (minutes % 60 === 0) return `Wait ${minutes / 60} hour${minutes === 60 ? '' : 's'}`
    return `Wait ${minutes} min`
  }
  if (action.action_type === 'email') return `Email · ${action.config?.subject || 'no subject'}`
  if (action.action_type === 'webhook') return `Webhook · ${action.config?.url || 'no URL'}`
  if (action.action_type === 'branch') return 'Branch'
  if (action.action_type === 'wait_until') return `Wait for ${action.config?.event || 'an event'}`
  if (action.action_type === 'tag') return `${action.config?.mode === 'remove' ? 'Remove tag' : 'Add tag'} · ${action.config?.tag || 'no tag'}`
  if (action.action_type === 'notify') return `Notify · ${action.config?.title || 'team'}`
  if (action.action_type === 'lead_stage') return `Move lead · ${action.config?.stage || 'no stage'}`
  if (action.action_type === 'lead_assign') return 'Assign lead'
  return `WhatsApp · ${action.config?.template_name || 'no template'}`
}

export type RunEvent = {
  outcome:
    | 'started'
    | 'sent'
    | 'dry_run'
    | 'skipped'
    | 'failed'
    | 'waiting'
    | 'deferred'
    | 'stopped'
    | 'finished'
    | 'retried'
    | 'branched'
    | 'met'
    | 'timed_out'
    | 'applied'
  position?: number | null
  action?: { id?: string; action_type: string; config: Record<string, any> } | null
  detail?: string | null
  actorTeamMemberId?: string | null
}

/**
 * Appends to the run's history. Best-effort by design: the history describes
 * the drip, it must never be the reason a message is not sent or a run is not
 * advanced -- so a failed insert is logged and swallowed.
 */
export async function logRunEvent(supabase: any, run: { id: string; account_id: string }, event: RunEvent) {
  const { error } = await supabase.from('automation_run_events').insert({
    account_id: run.account_id,
    run_id: run.id,
    position: event.position ?? null,
    action_type: event.action?.action_type ?? null,
    step_label: event.action ? stepLabel(event.action) : null,
    // The step itself, so the builder can count what each step did.
    action_id: event.action?.id ?? null,
    outcome: event.outcome,
    detail: event.detail ?? null,
    actor_team_member_id: event.actorTeamMemberId ?? null,
  })
  if (error) console.error('[leadSequences] could not record run event:', error.message)
}

/** Ends a run early, with the reason in words on its history. */
export async function stopRun(supabase: any, run: { id: string; account_id: string }, reason: StopReason, detail?: string) {
  await supabase.from('automation_sequence_runs').update({ status: 'cancelled', stopped_reason: reason }).eq('id', run.id)
  await logRunEvent(supabase, run, { outcome: 'stopped', detail: detail ?? STOP_REASON_TEXT[reason] })
}
