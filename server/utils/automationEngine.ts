import { fireLeadStageTrigger, firePatientTrigger } from '~/server/utils/automationTriggers'
import { eventConditions, rulesRespectRecallQueue, segmentConditions } from '~/utils/audienceRules'
import { audienceRuleIds } from '~/server/utils/audienceRuleIds'
import { CHANGE_REQUESTED } from '~/utils/changeRequest'
import { triggerTagMatches } from '~/utils/automationTriggerMatch'
import { eventDelayMinutes, isUpcomingVisitAtom, ruleAtom } from '~/utils/automationTrigger'
import {
  MAX_STEP_ATTEMPTS,
  TEMPLATE_WAIT_ATTEMPTS,
  TEMPLATE_WAIT_MINUTES,
  templateNotAtMeta,
  RUN_COLUMNS,
  SEQUENCE_TICK_MINUTES,
  delayMinutes,
  logRunEvent,
  sequenceStopReason,
  stopRun,
  type SequenceRun,
} from '~/server/utils/leadSequences'
import {
  runLeadRuleActions,
  runPatientRuleActions,
  runRuleActions,
  type ActionOutcome,
  type ActionRow as SenderAction,
  type LeadForAction,
  type PatientForAction,
  type TriggerBody,
} from '~/server/utils/runAutomationActions'
import { hasGrowth } from '~/server/utils/requireGrowth'
import { ruleFiltersMatch, type AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { mapWithConcurrency } from '~/server/utils/concurrency'
import { RECALL_QUEUE_COLUMNS, withoutParkedRecalls } from '~/server/utils/segmentAudience'
import { sendPushToUsers } from '~/server/utils/pushNotifications'
import { STAGE_TITLES, isLeadStage, type LeadStage } from '~/server/utils/leads'
import { evaluateBranch, factKey, fieldsUsed, whatsappUndeliverable, type BranchConfig, type ConditionFacts } from '~/utils/automationConditions'
import { answerInOriginal } from '~/utils/docTranslations'
import type { DocField } from '~/utils/docFields'
import { respectsRecallQueue, type RecallQueueState } from '~/utils/automationAudience'
import { namedRecipients } from '~/server/utils/audienceMembers'
import {
  isValidQuietHours,
  isVisitWait,
  localParts,
  nextAllowedSendTime,
  segmentCarryOverDue,
  segmentDailyLimit,
  segmentIsDue,
  visitWaitPlan,
  type QuietHours,
  type SegmentSchedule,
  type VisitWaitPlan,
} from '~/utils/automationTiming'
import { automationFieldValue, findLeadAnswer, leadAnswersFromEvents, type MergeContext } from '~/utils/automationFields'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { fetchAllRows } from '~/composables/useFetchAllRows'
import { answeredAReminderAmong } from '~/server/utils/reminderAnswers'
import { exerciseCount, fireTypeTriggers, notifyExerciseGroups, type ExerciseGroup, type TypeChange } from '~/server/utils/exerciseBulk'
import { isBulkEmailRule, withEmailScope } from '~/server/utils/emailBudget'

// The automation engine: walks one run of a rule through its steps.
//
// A rule's steps are a tree (automation_actions.parent_id / branch). A rule
// that exists today is a single chain -- its root -- and one whose steps only
// send (WhatsApp, email, webhook) never reaches this file at all:
// dispatchPatientRule sends it through runRuleActions, exactly as before, and
// no run row appears for it. Everything else starts a run
// (automation_sequence_runs) and is walked here, one step at a time, until it
// parks -- at a delay, a wait for an event, a quiet-hours window or a failed
// step -- or its chain ends.
//
// Leads have been walked this way since the welcome drip; that walker lived in
// leadSequences.ts and is now this one. For a linear lead rule nothing is
// different: the same checks before every advance (converted, lost, already a
// patient, PracticeHub deferral, Growth entitlement), the same one-step-at-a-
// time sends through the same sender, the same retry-three-times-then-park,
// the same history rows. growth-lead-sequences.cy.ts is the proof.
//
// Where a run is: `next_position` is the root chain's cursor, exactly as the
// lead code always read it, and it stays the source of truth there -- which is
// what makes this safe to deploy after the migration has already run under
// the previous code. `current_action_id` is the cursor inside a branch's or a
// wait's chain, and the parked step for delays and waits; `waiting_for` says
// what it is parked on ('delay', or the event a wait_until waits for).

/** Steps that send something, through runAutomationActions. */
export const MESSAGE_ACTIONS = ['whatsapp_template', 'email', 'webhook'] as const

/** What a wait_until can wait for. */
export const WAIT_EVENTS = ['appointment.booked', 'whatsapp.replied', 'invoice.paid', 'email.opened', 'email.clicked', 'appointment.checked_in', 'doc.completed'] as const

/** What can end a run early (automation_rules.exit_on). */
export const EXIT_EVENTS = ['appointment.booked', 'whatsapp.replied', 'lead.converted'] as const

/** How long a wait_until with no timeout waits before taking its timeout path. */
const DEFAULT_WAIT_MINUTES = 7 * 24 * 60

const PATIENT_COLUMNS =
  'id, account_id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, date_of_birth, address, city, postal_code, country, national_id, occupation, gender, emergency_contact, tags, preferred_language'

export interface EngineAction {
  id: string
  action_type: string
  position: number
  config: Record<string, any>
  parent_id: string | null
  branch: string | null
}

interface EngineRule {
  id: string
  account_id: string
  name: string
  trigger_event: string
  trigger?: unknown
  enabled: boolean
  dry_run: boolean
  quiet_hours: QuietHours | null
  filters?: Record<string, unknown> | null
  is_marketing?: boolean | null
}

type Subject =
  | { kind: 'lead'; lead: LeadForAction & { stage: string; source?: string | null; channel?: string | null } }
  | { kind: 'patient'; patient: PatientForAction & { tags?: string[] | null } }

interface StepResult {
  status: ActionOutcome['status'] | 'applied'
  detail: string | null
  /** For 'deferred': when the email budget allows another try. */
  retryAt?: string
}

const isMessage = (action: { action_type: string }) => (MESSAGE_ACTIONS as readonly string[]).includes(action.action_type)

/**
 * Where a run parks while the day's email budget is spent. Not an event: no
 * wait_until waits for it and nothing wakes it but the clock.
 */
export const EMAIL_QUOTA_WAIT = 'email_quota'

/**
 * The hours a deferred campaign email may go out in when its rule sets none:
 * the budget resets at midnight UTC, and a newsletter should not land at one
 * in the morning because that is when there was room for it.
 */
const BUDGET_SEND_WINDOW: QuietHours = { from: '09:00', to: '20:00' }

// ------------------------------------------------------------------ rules

/**
 * Whether firing this rule has to start a run rather than send straight away.
 *
 * False for every rule whose steps only send and whose settings are the
 * defaults -- which, until this change, was every patient rule that did not
 * contain a delay -- so those keep going through runRuleActions untouched.
 */
export async function ruleNeedsRun(supabase: any, ruleId: string): Promise<boolean> {
  return (await rulePlan(supabase, ruleId)).needsRun
}

/**
 * How firing a rule goes: straight to its sends, or through a run -- and,
 * for an event its trigger holds back ("3 hours after check-in"), how long
 * the run waits before its first step.
 */
async function rulePlan(supabase: any, ruleId: string): Promise<{ needsRun: boolean; delayMinutes: number }> {
  const [{ data: rule }, { data: actions }] = await Promise.all([
    supabase.from('automation_rules').select('entry_mode, exit_on, quiet_hours, trigger, trigger_event, filters').eq('id', ruleId).maybeSingle(),
    supabase.from('automation_actions').select('action_type, parent_id').eq('rule_id', ruleId),
  ])
  if (!rule) return { needsRun: false, delayMinutes: 0 }
  const delayMinutes = eventDelayMinutes(ruleAtom(rule))
  return { needsRun: delayMinutes > 0 || ruleNeedsRunFor(rule, actions ?? []), delayMinutes }
}

function ruleNeedsRunFor(rule: { entry_mode?: string | null; exit_on?: unknown; quiet_hours?: unknown }, actions: { action_type: string; parent_id: string | null }[]): boolean {
  if ((actions ?? []).some((a: { action_type: string; parent_id: string | null }) => a.parent_id || !isMessage(a))) return true
  if (rule.entry_mode && rule.entry_mode !== 'every_time') return true
  if (Array.isArray(rule.exit_on) && rule.exit_on.length > 0) return true
  return isValidQuietHours(rule.quiet_hours)
}

/**
 * Runs a rule for a patient, the way every patient trigger now does.
 *
 * `supabase` is the caller's own client and is what the immediate path uses,
 * so a rule that only sends behaves exactly as it did (same client, same
 * rows). `service` is the service role, which runs need: their table is
 * read-only to staff, and a run outlives the request that started it.
 */
export async function dispatchPatientRule(
  supabase: any,
  service: any,
  accountId: string,
  ruleId: string,
  patient: PatientForAction,
  origin: string,
  appointmentId?: string,
  triggerBody?: TriggerBody,
  extraContext?: Partial<MergeContext>,
  opts: { force?: boolean } = {},
) {
  const plan = await rulePlan(service, ruleId)
  if (!plan.needsRun) {
    await runRuleActions(supabase, accountId, ruleId, patient, origin, appointmentId, triggerBody, extraContext)
    return
  }
  // "Send now" means now, whatever the trigger would have waited.
  const delay = opts.force ? 0 : plan.delayMinutes
  await startPatientRun(service, {
    accountId,
    ruleId,
    patientId: patient.id,
    origin,
    appointmentId,
    triggerBody,
    extraContext,
    force: opts.force,
    ...(delay > 0 ? { resumeAt: new Date(Date.now() + delay * 60_000).toISOString(), advance: false, recheckFilters: true } : {}),
  })
}

// ------------------------------------------------------------------ starting

/**
 * Starts a run of a rule for a patient, honouring the rule's entry mode, and
 * walks it up to its first park. Returns the run's id, or null when the entry
 * mode refused it.
 *
 * `force` skips the entry mode: a person pressing "Send now" means it.
 * `advance: false` only enrols -- the segment tick creates runs in bulk and
 * leaves them due, so one tick never tries to message a whole clinic.
 */
export async function startPatientRun(
  supabase: any,
  opts: {
    accountId: string
    ruleId: string
    patientId: string
    origin: string
    appointmentId?: string
    triggerBody?: TriggerBody
    extraContext?: Partial<MergeContext>
    force?: boolean
    advance?: boolean
    /** When the first step is due: later than now for an event its trigger holds back. */
    resumeAt?: string
    /** Ask the rule's "only if" filters again when the run first walks (after the hold). */
    recheckFilters?: boolean
    /** Enrolled by the switch-on pass over who already met the trigger (server/utils/automationBackfill.ts), at someone's request. */
    backfill?: { by: string | null }
  },
): Promise<string | null> {
  if (!opts.force) {
    const { data: rule } = await supabase.from('automation_rules').select('entry_mode').eq('id', opts.ruleId).maybeSingle()
    const mode = rule?.entry_mode ?? 'every_time'
    if (mode !== 'every_time') {
      let existing = supabase.from('automation_sequence_runs').select('id').eq('rule_id', opts.ruleId).eq('patient_id', opts.patientId)
      if (mode === 'one_at_a_time') existing = existing.in('status', ['running', 'failed'])
      const { data, error: readError } = await existing.limit(1)
      // Unreadable is not "never been in it": they are not enrolled twice on a guess.
      if (readError) console.error('[automationEngine] could not read earlier runs:', readError.message)
      if (readError || (data ?? []).length > 0) return null
    }
  }

  const { data: run, error } = await supabase
    .from('automation_sequence_runs')
    .insert({
      account_id: opts.accountId,
      rule_id: opts.ruleId,
      patient_id: opts.patientId,
      appointment_id: opts.appointmentId ?? null,
      // Set here rather than left to the column's now(): the claim that walks
      // it compares against this server's clock, and a database clock a few
      // milliseconds ahead would make a run started now look not yet due.
      resume_at: opts.resumeAt ?? new Date().toISOString(),
      context: {
        triggerBody: opts.triggerBody ?? null,
        extraContext: opts.extraContext ?? null,
        ...(opts.recheckFilters ? { recheckFilters: true } : {}),
        ...(opts.backfill ? { backfill: { by: opts.backfill.by, at: new Date().toISOString() } } : {}),
      },
    })
    .select(RUN_COLUMNS)
    .maybeSingle()
  if (error || !run) {
    if (error) console.error('[automationEngine] could not start a run:', error.message)
    return null
  }

  const startedOn = opts.triggerBody?.triggerEvent ?? null
  await logRunEvent(supabase, run, { outcome: 'started', detail: opts.backfill ? `backfill${startedOn ? `: ${startedOn}` : ''}` : startedOn })
  if (opts.advance !== false) await advanceRun(supabase, run as SequenceRun, opts.origin)
  return run.id as string
}

/**
 * A run the switch-on pass started for someone who already met the trigger:
 * however personal each message, hundreds go out at once, so its emails wait
 * for the campaign budget rather than taking the day's reminders' reserve.
 */
function isBackfillRun(run: { context?: unknown }): boolean {
  const ctx = run.context as { backfill?: unknown } | null | undefined
  return Boolean(ctx && typeof ctx === 'object' && ctx.backfill)
}

/**
 * Starts a sequence for a lead, if one is not already running.
 *
 * The unique index on (rule_id, lead_id) is what actually guarantees this:
 * two webhook deliveries landing together both insert, one loses, and nobody
 * receives the drip twice.
 */
export async function startLeadSequence(supabase: any, accountId: string, ruleId: string, leadId: string, origin: string) {
  // A trigger that holds the lead back ("2 hours after they arrive") starts
  // the run parked until then; the tick walks it when it is due.
  const { delayMinutes } = await rulePlan(supabase, ruleId)
  const { data: run } = await supabase
    .from('automation_sequence_runs')
    // resume_at from this clock for the same reason as startPatientRun.
    .insert({ account_id: accountId, rule_id: ruleId, lead_id: leadId, resume_at: new Date(Date.now() + delayMinutes * 60_000).toISOString() })
    .select(RUN_COLUMNS)
    .maybeSingle()

  // Null means the unique index refused it: this lead already has a run for
  // this rule, which is exactly the outcome we want.
  if (!run) return null

  await logRunEvent(supabase, run, { outcome: 'started' })
  if (delayMinutes === 0) await advanceRun(supabase, run as SequenceRun, origin)
  return run.id as string
}

/**
 * How long a drip still in flight on one lead counts against starting the same
 * drip for another lead who is the same person. Long enough to cover any
 * welcome sequence; short enough that a run left 'failed' and forgotten does
 * not block somebody enquiring again months later.
 */
export const SAME_PERSON_WINDOW_DAYS = 30

/**
 * A run of this rule already in flight for the same person under another lead
 * -- same phone number or same email -- or null.
 *
 * Somebody who fills in the same Meta form twice is two leads, deliberately:
 * each submission is an enquiry, with its own answers and attribution, and
 * the newest is the one a reply attaches to. But it is one person, and two
 * leads used to mean two welcome drips, every message of it twice over.
 *
 * "In flight" is running or failed (a failed run is waiting for a person's
 * Retry, not finished), started within SAME_PERSON_WINDOW_DAYS. A drip that
 * has finished does not count: somebody who went through it and comes back is
 * enquiring again, and gets it again. Two submissions landing in the same
 * instant can both pass this; a person cannot fill in a form twice that fast.
 */
export async function sequenceRunForSamePerson(
  supabase: any,
  accountId: string,
  ruleId: string,
  lead: { id: string; phone: string | null | undefined; email: string | null | undefined },
): Promise<{ leadId: string; reference: string | null } | null> {
  const since = new Date(Date.now() - SAME_PERSON_WINDOW_DAYS * 24 * 3600 * 1000).toISOString()
  const live = () =>
    supabase
      .from('automation_sequence_runs')
      .select('lead_id, leads!inner(reference)')
      .eq('account_id', accountId)
      .eq('rule_id', ruleId)
      .in('status', ['running', 'failed'])
      .gte('started_at', since)
      .neq('lead_id', lead.id)
      .is('leads.deleted_at', null)
      .limit(1)

  const found = (data: any[] | null) => {
    const row = (data ?? [])[0]
    if (!row) return null
    const other = Array.isArray(row.leads) ? row.leads[0] : row.leads
    return { leadId: row.lead_id as string, reference: (other?.reference as string | undefined) ?? null }
  }

  const digits = (lead.phone ?? '').replace(/\D/g, '')
  if (digits) {
    // Stored as bare international digits by every ingest path; the "+" form
    // as well, for a lead somebody typed in by hand.
    const { data } = await live().in('leads.phone', [digits, `+${digits}`])
    const match = found(data)
    if (match) return match
  }

  const email = (lead.email ?? '').trim()
  if (email) {
    // ilike for case only: the wildcards in it are escaped, so an address
    // with an underscore matches itself and nothing else.
    const { data } = await live().ilike('leads.email', email.replace(/[\\%_]/g, (c) => `\\${c}`))
    const match = found(data)
    if (match) return match
  }

  return null
}

/**
 * A person's Retry on a failed run.
 *
 * Resumes at the step that failed -- the cursor never moved past it -- with
 * a fresh set of attempts, and runs it now rather than at the next tick: the
 * person pressing the button is waiting to see whether their fix worked.
 * Everything the cron checks first still applies, so a lead who booked in the
 * meantime is stopped here rather than messaged.
 */
export async function retrySequenceRun(supabase: any, runId: string, accountId: string, actorTeamMemberId: string, origin: string) {
  const { data: run } = await supabase
    .from('automation_sequence_runs')
    .update({ status: 'running', attempts: 0, last_error: null, resume_at: new Date().toISOString() })
    .eq('id', runId)
    .eq('account_id', accountId)
    // Only a failed run. Retrying one that is mid-flight would race the cron
    // for the same step and could send it twice.
    .eq('status', 'failed')
    .select(RUN_COLUMNS)
    .maybeSingle()
  if (!run) return null

  await logRunEvent(supabase, run, { outcome: 'retried', position: run.next_position, actorTeamMemberId })
  await advanceRun(supabase, run as SequenceRun, origin)
  return run.id as string
}

// ------------------------------------------------------------------ walking

/** Kept for callers written against the lead-only runner. */
export const advanceSequenceRun = (supabase: any, run: SequenceRun, origin: string) => advanceRun(supabase, run, origin)

/**
 * Walks a run from where it is until it parks or ends.
 *
 * Actions are re-read every time rather than snapshotted at the start, so a
 * corrected typo reaches the people still mid-run -- and so a failed run that
 * a person has fixed and retried uses the fixed step. The cost is that a
 * shortened rule can leave a run pointing past the end, which is treated as
 * finished rather than as an error -- see 'rule_shortened'.
 *
 * `resume` is how an event wakes a run parked at a wait_until: 'met' takes the
 * met chain. Without it, a parked wait whose deadline has passed takes the
 * timeout chain, and one whose deadline has not is left where it is.
 *
 * A paused rule (enabled = false) pauses everybody in it, not only the door:
 * the walk sends nothing, applies nothing and leaves the run exactly where it
 * is -- still 'running', same cursor, same resume_at -- whichever path asked
 * (the tick, an event, Retry, Skip). See holdWhilePaused for the one thing it
 * does record, and for what happens when the rule is switched back on. The
 * tick does not even claim a paused rule's runs (lead-sequence-cron filters
 * them out); any other path claims, finds the rule paused, and lets go.
 */
export async function advanceRun(supabase: any, run: SequenceRun, origin: string, opts: { resume?: 'met' } = {}) {
  const claim = await claimRun(supabase, run.id, { due: opts.resume !== 'met' })
  if (!claim) return
  try {
    await walkRun(supabase, claim.run, origin, opts)
  } finally {
    await releaseRun(supabase, run.id, claim.until)
  }
}

/**
 * How long a claim on a run lasts. Far longer than any walk (a function is
 * killed long before), and short enough that a process that died holding one
 * costs a run one tick at most.
 */
const CLAIM_MINUTES = 10

/**
 * Takes a run for this process, or says somebody else has it.
 *
 * Every path that walks a run comes through here: the inline start of a drip
 * or a patient rule, the tick, an event waking a wait, a person's Retry or
 * Skip. Until this existed nothing made them take turns -- a lead's run is
 * inserted due and walked in the same request, and a tick that read it in
 * that window walked it too, from the same step, and sent the first message
 * twice (four times, with three ticks in the window).
 *
 * One conditional update: still running, nobody else's claim live, and -- for
 * everything except an event wake, whose run is deliberately parked in the
 * future -- actually due. It returns the row as it is NOW, and that is what is
 * walked rather than whatever the caller read: a tick's batch is read before
 * any of it is walked, and walking a stale copy of a run another process has
 * since moved on is the same double send by a slower route.
 */
async function claimRun(supabase: any, runId: string, opts: { due: boolean }): Promise<{ run: SequenceRun; until: string } | null> {
  const now = new Date()
  const until = new Date(now.getTime() + CLAIM_MINUTES * 60_000).toISOString()
  let claim = supabase
    .from('automation_sequence_runs')
    .update({ claimed_until: until })
    .eq('id', runId)
    .eq('status', 'running')
    .or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`)
  if (opts.due) claim = claim.lte('resume_at', now.toISOString())
  const { data, error } = await claim.select(RUN_COLUMNS).maybeSingle()
  if (error) {
    console.error('[automationEngine] could not claim run', runId, error.message)
    return null
  }
  return data ? { run: data as SequenceRun, until } : null
}

/** Lets the run go -- only if the claim is still ours, not one taken after ours ran out. */
async function releaseRun(supabase: any, runId: string, until: string) {
  await supabase.from('automation_sequence_runs').update({ claimed_until: null }).eq('id', runId).eq('claimed_until', until)
}

async function walkRun(supabase: any, run: SequenceRun, origin: string, opts: { resume?: 'met' }) {
  const [{ data: ruleRow }, { data: actionRows }] = await Promise.all([
    supabase.from('automation_rules').select('id, account_id, name, trigger_event, trigger, enabled, dry_run, quiet_hours, filters, is_marketing').eq('id', run.rule_id).maybeSingle(),
    supabase.from('automation_actions').select('id, action_type, position, config, parent_id, branch').eq('rule_id', run.rule_id).order('position'),
  ])
  const rule: EngineRule = ruleRow ?? { id: run.rule_id, account_id: run.account_id, name: '', trigger_event: '', enabled: true, dry_run: false, quiet_hours: null }
  const actions = ((actionRows ?? []) as EngineAction[]).map((a) => ({ ...a, parent_id: a.parent_id ?? null, branch: a.branch ?? null, config: a.config ?? {} }))

  const chainOf = (parentId: string | null, branch: string | null) => actions.filter((a) => a.parent_id === parentId && a.branch === branch)
  const root = chainOf(null, null)
  const nextInChain = (action: EngineAction) => chainOf(action.parent_id, action.branch).find((a) => a.position > action.position) ?? null
  const current = run.current_action_id ? (actions.find((a) => a.id === run.current_action_id) ?? null) : null
  // A delay and the email budget are parked on the clock, not on an event.
  const waitingEvent = run.waiting_for && run.waiting_for !== 'delay' && run.waiting_for !== EMAIL_QUOTA_WAIT ? run.waiting_for : null

  // Before the person is even re-checked: a paused rule does nothing to them,
  // including the lead checks that call out to PracticeHub.
  if (rule.enabled === false) return holdWhilePaused(supabase, run, root, current, waitingEvent, chainOf, opts)

  const subject = await loadSubject(supabase, run)
  if (!subject) return

  const appointment = run.appointment_id
    ? ((await supabase.from('appointments').select('id, status, deleted_at, starts_at, confirmation_status, confirmation_answered_at, reminder_sent_at').eq('id', run.appointment_id).maybeSingle()).data as AppointmentState | null)
    : null
  // A rule that counts down to the visit inside its steps ("wait until 1 day
  // before the appointment") is about that visit as much as a "1 day before"
  // trigger is: a cancelled visit ends it.
  const waitsForVisit = actions.some((a) => a.action_type === 'delay' && isVisitWait(a.config))
  if (await appointmentGone(supabase, run, rule, appointment, waitsForVisit)) return
  const late = lateForVisit(run, rule, appointment)
  // Set when a wait counted back from the visit is already behind us: the
  // messages after it are left out until the next wait (visitWaitPlan).
  let skipping: string | null = null

  // An event the trigger held back ("3 hours after check-in"): what the rule
  // asked of the person then is asked again now, before its first step --
  // somebody who has since booked, or been tagged, is not who it was for.
  if (subject.kind === 'patient' && !run.current_action_id && (run.context as { recheckFilters?: boolean } | null)?.recheckFilters) {
    if (!(await ruleFiltersMatch(supabase, subject.patient.id, rule.filters as AutomationFilters, run.appointment_id ?? undefined))) {
      await stopRun(supabase, run, 'no_longer_matches')
      return
    }
    await supabase.from('automation_sequence_runs').update({ context: { ...(run.context as object), recheckFilters: false } }).eq('id', run.id)
  }

  // ---- a wait counted back from the visit, woken: the visit may have moved
  // since the run parked, so where the wait ends is worked out again.
  if (current && run.waiting_for === 'delay' && current.action_type === 'delay' && isVisitWait(current.config)) {
    const plan = visitWaitPlan(current.config, appointment?.starts_at, new Date())
    if (plan.kind === 'wait') {
      await supabase.from('automation_sequence_runs').update({ resume_at: plan.parkUntil.toISOString() }).eq('id', run.id)
      return
    }
    // Reached on time ('passed': the moment came while it slept), what follows
    // goes out. The visit already started, or no visit left to count from:
    // what follows is left out (the latter only if the step says so).
    if (plan.reason === 'started' || (plan.reason === 'no_visit' && plan.skip)) skipping = visitWaitSkipDetail(plan)
  }

  // ---- where to start
  let start: EngineAction | null
  if (current && waitingEvent && current.action_type === 'wait_until') {
    const deadlinePassed = !run.wait_deadline || new Date(run.wait_deadline).getTime() <= Date.now()
    let outlet: 'met' | 'timeout' | null = opts.resume ?? null
    // A form is completed in the browser, by the patient, straight against
    // the database -- or on the reception tablet, or by staff -- so there is
    // no one place to raise an event from. The wait looks instead, every tick.
    if (!outlet && waitingEvent === 'doc.completed' && (await completedDocSince(supabase, run, current.config?.doc_template_id))) outlet = 'met'
    if (!outlet && deadlinePassed) outlet = 'timeout'
    if (!outlet) {
      // Woken early by the tick (a retry, or a clock edge): nothing to do yet.
      await supabase.from('automation_sequence_runs').update({ resume_at: waitResumeAt(waitingEvent, run.wait_deadline) }).eq('id', run.id)
      return
    }
    if (!(await takeWaitOutlet(supabase, run, current, waitingEvent, outlet))) return
    start = chainOf(current.id, outlet)[0] ?? null
    if (!start) return finish(supabase, run, root, current)
  } else if (current && current.parent_id) {
    start = run.waiting_for === 'delay' ? nextInChain(current) : current
    if (!start) return finish(supabase, run, root, current)
  } else {
    // The root chain, read the way the lead runner always read it.
    const remaining = root.filter((a) => a.position >= run.next_position)
    if (remaining.length === 0) {
      const finishedNormally = root.length > 0 && run.next_position > root[root.length - 1]!.position
      if (finishedNormally) return finish(supabase, run, root, null)
      return stopRun(supabase, run, 'rule_shortened')
    }
    start = remaining[0]!
  }

  const tz = await clinicTimezone(supabase, run)
  let attempts = run.attempts ?? 0
  let action: EngineAction | null = start
  let last: EngineAction | null = null

  while (action) {
    const isRoot = action.parent_id === null
    const next = nextInChain(action)
    const position = isRoot ? { next_position: action.position + 1 } : {}
    const eventPosition = isRoot ? action.position : null

    if (action.action_type === 'delay' && isVisitWait(action.config)) {
      const plan = visitWaitPlan(action.config, appointment?.starts_at, new Date())
      if (plan.kind === 'passed') {
        // Already behind us: no wait. Whether what follows is sent is the
        // step's own choice, until the visit itself has started.
        skipping = plan.skip ? visitWaitSkipDetail(plan) : null
        await supabase.from('automation_sequence_runs').update({ ...position, current_action_id: next?.id ?? null, waiting_for: null }).eq('id', run.id)
        await logRunEvent(supabase, run, { outcome: 'skipped', position: eventPosition, action, detail: visitWaitPassedDetail(plan) })
        last = action
        action = next
        continue
      }
      let until = plan.until
      if (next && isMessage(next) && rule.quiet_hours) until = nextAllowedSendTime(until, rule.quiet_hours, tz)
      const parkUntil = until.getTime() < plan.parkUntil.getTime() ? until : plan.parkUntil
      await supabase
        .from('automation_sequence_runs')
        .update({ ...position, resume_at: parkUntil.toISOString(), attempts: 0, last_error: null, current_action_id: action.id, waiting_for: 'delay', wait_deadline: null })
        .eq('id', run.id)
      await logRunEvent(supabase, run, { outcome: 'waiting', position: eventPosition, action, detail: `Until ${until.toISOString()} (before the visit at ${appointment?.starts_at})` })
      return
    }

    if (action.action_type === 'delay') {
      skipping = null
      let resumeAt = new Date(Date.now() + delayMinutes(action.config) * 60_000)
      // A wait that ends at 3 a.m. should not send at 3 a.m.
      if (next && isMessage(next) && rule.quiet_hours) resumeAt = nextAllowedSendTime(resumeAt, rule.quiet_hours, tz)
      const resume = resumeAt.toISOString()
      await supabase
        .from('automation_sequence_runs')
        .update({ ...position, resume_at: resume, attempts: 0, last_error: null, current_action_id: action.id, waiting_for: 'delay', wait_deadline: null })
        .eq('id', run.id)
      await logRunEvent(supabase, run, { outcome: 'waiting', position: eventPosition, action, detail: `Until ${resume}` })
      return
    }

    if (action.action_type === 'wait_until') {
      skipping = null
      const event = String(action.config?.event ?? '')
      if (!(WAIT_EVENTS as readonly string[]).includes(event)) {
        await logRunEvent(supabase, run, { outcome: 'skipped', position: eventPosition, action, detail: `Unknown event "${event}"; taking the timeout path.` })
        await supabase.from('automation_sequence_runs').update({ ...position, current_action_id: action.id, branch_taken: 'timeout' }).eq('id', run.id)
        last = action
        action = chainOf(action.id, 'timeout')[0] ?? null
        continue
      }
      // Already done by the time the run gets here: nothing to wait for.
      if (event === 'doc.completed' && (await completedDocSince(supabase, run, action.config?.doc_template_id))) {
        await supabase.from('automation_sequence_runs').update({ ...position, current_action_id: action.id, branch_taken: 'met', waiting_for: null, wait_deadline: null }).eq('id', run.id)
        await logRunEvent(supabase, run, { outcome: 'met', position: eventPosition, action, detail: `${event} happened` })
        last = action
        action = chainOf(action.id, 'met')[0] ?? null
        continue
      }
      const minutes = Number(action.config?.timeout_minutes)
      const timeout = Number.isFinite(minutes) && minutes > 0 ? Math.max(minutes, SEQUENCE_TICK_MINUTES) : DEFAULT_WAIT_MINUTES
      const deadline = new Date(Date.now() + timeout * 60_000).toISOString()
      await supabase
        .from('automation_sequence_runs')
        .update({ ...position, current_action_id: action.id, waiting_for: event, wait_deadline: deadline, resume_at: waitResumeAt(event, deadline), attempts: 0, last_error: null })
        .eq('id', run.id)
      await logRunEvent(supabase, run, { outcome: 'waiting', position: eventPosition, action, detail: `Until ${event}, or ${deadline}` })
      return
    }

    if (action.action_type === 'branch') {
      const yes = evaluateBranch(action.config as BranchConfig, await branchFacts(supabase, run, subject, action.config as BranchConfig))
      const outlet = yes ? 'yes' : 'no'
      const first: EngineAction | null = chainOf(action.id, outlet)[0] ?? null
      await supabase
        .from('automation_sequence_runs')
        .update({ ...position, branch_taken: outlet, current_action_id: first?.id ?? null, waiting_for: null, attempts: 0, last_error: null })
        .eq('id', run.id)
      await logRunEvent(supabase, run, { outcome: 'branched', position: eventPosition, action, detail: yes ? 'Yes' : 'No' })
      last = action
      action = first
      continue
    }

    if ((late || skipping) && (isMessage(action) || action.action_type === 'notify')) {
      await supabase
        .from('automation_sequence_runs')
        .update({ ...position, attempts: 0, last_error: null, current_action_id: next?.id ?? null, waiting_for: null })
        .eq('id', run.id)
      await logRunEvent(supabase, run, { outcome: 'skipped', position: eventPosition, action, detail: (late ?? skipping)! })
      last = action
      action = next
      continue
    }

    if (isMessage(action) && rule.quiet_hours) {
      const allowedAt = nextAllowedSendTime(new Date(), rule.quiet_hours, tz)
      if (allowedAt.getTime() > Date.now()) {
        const detail = `Quiet hours: sending at ${allowedAt.toISOString()}.`
        await supabase
          .from('automation_sequence_runs')
          .update({ current_action_id: action.id, waiting_for: null, resume_at: allowedAt.toISOString(), last_error: null })
          .eq('id', run.id)
        await logRunEvent(supabase, run, { outcome: 'deferred', position: eventPosition, action, detail })
        return
      }
    }

    const step = action
    const result = isMessage(step)
      ? await withEmailScope({ kind: isBulkEmailRule(rule) || isBackfillRun(run) ? 'bulk' : 'transactional', accountId: run.account_id }, () => sendStep(supabase, run, subject, step, origin))
      : await applyStep(supabase, run, rule, subject, action, origin)

    // No room in today's email budget. Not a failure, so no attempt is spent:
    // the run waits at this same step and sends it when there is room, inside
    // the rule's sending hours (or, with none set, daytime hours) -- and
    // everything the walk checks before a send is checked again then, consent
    // and the stop conditions included.
    if (result.status === 'deferred') {
      const earliest = result.retryAt ? new Date(result.retryAt) : new Date(Date.now() + SEQUENCE_TICK_MINUTES * 60_000)
      const resumeAt = nextAllowedSendTime(earliest, rule.quiet_hours ?? BUDGET_SEND_WINDOW, tz)
      await supabase
        .from('automation_sequence_runs')
        .update({ current_action_id: action.id, waiting_for: EMAIL_QUOTA_WAIT, wait_deadline: null, resume_at: resumeAt.toISOString(), last_error: null })
        .eq('id', run.id)
      await logRunEvent(supabase, run, { outcome: 'deferred', position: eventPosition, action, detail: result.detail })
      return
    }

    if (result.status === 'failed') {
      attempts += 1
      // A template Meta does not hold right now is usually one being edited or
      // made again, back within hours: tried every few hours, inside
      // sending hours, not given up on in the first one.
      const templateGone = templateNotAtMeta(result.detail)
      const maxAttempts = templateGone ? TEMPLATE_WAIT_ATTEMPTS : MAX_STEP_ATTEMPTS
      const retryMinutes = templateGone ? TEMPLATE_WAIT_MINUTES : SEQUENCE_TICK_MINUTES
      const soonest = new Date(Date.now() + retryMinutes * 60_000)
      const retryAt = templateGone ? nextAllowedSendTime(soonest, rule.quiet_hours ?? BUDGET_SEND_WINDOW, tz) : soonest
      const exhausted = attempts >= maxAttempts
      // The cursor does NOT move: the next attempt -- automatic, or a
      // person's Retry -- starts at this step, and only this step. Everything
      // before it was saved as it went, so nothing is sent twice.
      await supabase
        .from('automation_sequence_runs')
        .update(
          exhausted
            ? { status: 'failed', attempts, last_error: result.detail, current_action_id: action.id, waiting_for: null }
            : {
                attempts,
                last_error: result.detail,
                resume_at: retryAt.toISOString(),
                current_action_id: action.id,
                waiting_for: null,
              },
        )
        .eq('id', run.id)
      await logRunEvent(supabase, run, {
        outcome: 'failed',
        position: eventPosition,
        action,
        detail: exhausted
          ? `${result.detail} -- attempt ${attempts} of ${maxAttempts}; stopped until someone retries it.`
          : `${result.detail} -- attempt ${attempts} of ${maxAttempts}; trying again ${templateGone ? `at ${retryAt.toISOString()}` : `in ${retryMinutes} minutes`}.`,
      })
      return
    }

    attempts = 0
    // Saved after every step, not only at delays. Two sends back to back
    // where the second fails used to mean a retry from the last delay --
    // sending the first one again.
    await supabase
      .from('automation_sequence_runs')
      .update({ ...position, attempts: 0, last_error: null, current_action_id: next?.id ?? null, waiting_for: null })
      .eq('id', run.id)
    await logRunEvent(supabase, run, { outcome: result.status, position: eventPosition, action, detail: result.detail })
    last = action
    action = next
  }

  return finish(supabase, run, root, last)
}

/** The end of a chain is the end of the run. */
async function finish(supabase: any, run: SequenceRun, root: EngineAction[], last: EngineAction | null) {
  // For the root chain the cursor ends one past its last step, exactly as the
  // lead runner left it -- the Executions tab reads "finished" from that.
  const endedInRoot = !last || last.parent_id === null
  await supabase
    .from('automation_sequence_runs')
    .update({
      status: 'done',
      ...(endedInRoot ? { next_position: (root[root.length - 1]?.position ?? 0) + 1 } : {}),
      attempts: 0,
      last_error: null,
      current_action_id: null,
      waiting_for: null,
      wait_deadline: null,
    })
    .eq('id', run.id)
  await logRunEvent(supabase, run, { outcome: 'finished' })
}

/**
 * Takes one outlet of a wait_until: 'met' when the event happened, 'timeout'
 * when the deadline passed. Returns false when somebody else already took one.
 *
 * The update is the claim: only one of the event and the cron takes this
 * outlet. The other finds waiting_for already cleared and leaves the run alone.
 */
async function takeWaitOutlet(supabase: any, run: SequenceRun, wait: EngineAction, waitingEvent: string, outlet: 'met' | 'timeout', note = ''): Promise<boolean> {
  const { data: claimed } = await supabase
    .from('automation_sequence_runs')
    .update({ waiting_for: null, wait_deadline: null, branch_taken: outlet })
    .eq('id', run.id)
    .eq('status', 'running')
    .eq('waiting_for', waitingEvent)
    .select('id')
    .maybeSingle()
  if (!claimed) return false
  await logRunEvent(supabase, run, {
    outcome: outlet === 'met' ? 'met' : 'timed_out',
    position: wait.parent_id ? null : wait.position,
    action: wait,
    detail: (outlet === 'met' ? `${waitingEvent} happened` : `No ${waitingEvent} before the deadline`) + note,
  })
  return true
}

/**
 * A paused rule's run, reached by any path that walks runs. It stays where it
 * is -- status 'running', the same step, the same resume_at -- and nothing is
 * sent, applied or even re-checked.
 *
 * The one thing recorded is an event a wait_until was waiting for, if it
 * happens while paused and before the wait's deadline: the run moves onto the
 * first step of the "met" path and waits THERE, without doing it. Otherwise a
 * patient who booked during the pause would be sent the "we miss you" of the
 * timeout path the moment it was switched back on. Exits (exit_on) still
 * apply while paused, in automationEvent: leaving sends nothing.
 *
 * Switching back on needs nothing of its own. The tick finds the runs whose
 * resume_at has passed -- however long ago -- and carries each on from the
 * step it was on, exactly as it would any due run:
 *   - under the tick's usual cap (MAX_PER_TICK, oldest first), so a big
 *     automation drains over a few ticks rather than in one burst;
 *   - inside the rule's quiet hours, which are checked at the moment of
 *     sending, so a run resumed at night sends in the morning;
 *   - a delay that ran out during the pause is over: the step after it goes
 *     at the first tick, not a whole delay later;
 *   - a wait_until whose deadline passed during the pause takes its timeout
 *     path, unless the event was recorded as above;
 *   - a reminder's step that came due before its visit and is only reached
 *     after the visit started is skipped, not sent late (lateForVisit);
 *   - the per-person checks (lead converted or lost, Growth, appointment
 *     deleted or cancelled, patient deleted) run first, as before every step.
 */
async function holdWhilePaused(
  supabase: any,
  run: SequenceRun,
  root: EngineAction[],
  current: EngineAction | null,
  waitingEvent: string | null,
  chainOf: (parentId: string | null, branch: string | null) => EngineAction[],
  opts: { resume?: 'met' },
) {
  if (opts.resume !== 'met' || !current || current.action_type !== 'wait_until' || !waitingEvent) return
  // Past its deadline the wait has already timed out, whether or not anybody
  // has walked it yet: the event came too late to count.
  if (!run.wait_deadline || new Date(run.wait_deadline).getTime() <= Date.now()) return
  if (!(await takeWaitOutlet(supabase, run, current, waitingEvent, 'met', ' (while paused; continues from here when switched back on)'))) return
  const first = chainOf(current.id, 'met')[0] ?? null
  // An empty "met" path is the end of the run; finishing sends nothing.
  if (!first) return finish(supabase, run, root, current)
  // Parked on the met path's first step, due now: walkRun starts a branch
  // chain at current_action_id when nothing is being waited for.
  await supabase
    .from('automation_sequence_runs')
    .update({ current_action_id: first.id, waiting_for: null, resume_at: new Date().toISOString(), attempts: 0, last_error: null })
    .eq('id', run.id)
}

/**
 * Who the run is for, re-read and re-checked before every advance. Null means
 * the run was stopped and there is nothing to do.
 */
async function loadSubject(supabase: any, run: SequenceRun): Promise<Subject | null> {
  if (run.lead_id) {
    const { data: lead } = await supabase
      .from('leads')
      .select('id, full_name, email, phone, stage, patient_id, deleted_at, marketing_consent_at, source, channel')
      .eq('id', run.lead_id)
      .maybeSingle()

    if (!lead) {
      await stopRun(supabase, run, 'lead_deleted')
      return null
    }

    // A drip that keeps messaging strangers after the clinic stopped paying
    // for the thing sending them is indefensible, so an in-flight sequence
    // stops with the reason on it. past_due is deliberately not one of the
    // statuses that stop: a card that failed this morning should not silently
    // abandon somebody mid-conversation.
    const { data: subscription } = await supabase
      .from('subscriptions')
      .select('plan_id, growth_addon, status, comped')
      .eq('account_id', run.account_id)
      .maybeSingle()
    if (!hasGrowth(subscription)) {
      await stopRun(supabase, run, 'not_entitled')
      return null
    }

    const verdict = await sequenceStopReason(supabase, run.account_id, lead)
    if (verdict) {
      await stopRun(supabase, run, verdict)
      return null
    }
    return { kind: 'lead', lead }
  }

  const { data: patient } = run.patient_id
    ? await supabase.from('patients').select(PATIENT_COLUMNS).eq('id', run.patient_id).maybeSingle()
    : { data: null }
  if (!patient) {
    await stopRun(supabase, run, 'patient_deleted')
    return null
  }
  return { kind: 'patient', patient }
}

/**
 * Rules whose whole subject is a visit that is still going to happen: a
 * reminder before its start (utils/automationTrigger.ts: isUpcomingVisitAtom).
 * Once that visit is cancelled, every step left in the run is about an
 * appointment the patient no longer has.
 */
const countsDownToVisit = (rule: EngineRule) => isUpcomingVisitAtom(ruleAtom(rule))

/**
 * Ends a run whose appointment is no longer there, and says so. Returns true
 * when it did.
 *
 * "Eliminar cita" sets deleted_at and leaves status 'booked', so the crons
 * that START a rule learnt to skip it -- but a run that had already started
 * carried its appointment_id past the delete, and at the next tick walked on
 * and sent the rest of its steps about a visit that no longer existed. A
 * deleted appointment ends any run tied to it. A cancelled one ends only a
 * reminder's run: an "appointment.cancelled" rule exists precisely to follow
 * a cancellation up, and a rebooking drip after a completed visit is not
 * about whether some later one was cancelled.
 *
 * Checked before every advance, which is also the only time a run can act, so
 * nothing has to find these runs at the moment of the delete.
 */
async function appointmentGone(supabase: any, run: SequenceRun, rule: EngineRule, appt: AppointmentState | null, waitsForVisit = false): Promise<boolean> {
  if (!appt) return false
  if (appt.deleted_at) {
    await stopRun(supabase, run, 'appointment_deleted')
    return true
  }
  if (appt.status === 'cancelled' && (countsDownToVisit(rule) || waitsForVisit)) {
    await stopRun(supabase, run, 'appointment_cancelled')
    return true
  }
  // "Quiere cambiar", from the patient or marked at the desk: what is left
  // counts down to a time they are not coming at.
  if (appt.confirmation_status === CHANGE_REQUESTED && (countsDownToVisit(rule) || waitsForVisit)) {
    await stopRun(supabase, run, 'appointment_answered')
    return true
  }
  // "Remind; wait two days; remind again" in one automation: the patient
  // answered the first -- Confirmar, or asked to change it -- so the second
  // has nothing left to ask. The same rule hours-before-cron applies before a
  // run starts, with the same switch (the "has not answered a reminder" filter,
  // filters.reminder_unanswered), and only for an answer given after a
  // reminder: a Confirmar on the booking message is not one (server/utils/
  // reminderAnswers.ts). Moving the visit clears the answer, so a run for a
  // moved visit carries on.
  if (
    countsDownToVisit(rule) &&
    (rule.filters as { reminder_unanswered?: boolean } | null | undefined)?.reminder_unanswered === true &&
    appt.id &&
    (await answeredAReminderAmong(supabase, [{ id: appt.id, confirmation_status: appt.confirmation_status ?? null, confirmation_answered_at: appt.confirmation_answered_at ?? null, reminder_sent_at: appt.reminder_sent_at ?? null }])).has(appt.id)
  ) {
    await stopRun(supabase, run, 'appointment_answered')
    return true
  }
  return false
}

interface AppointmentState {
  id?: string
  status: string
  deleted_at: string | null
  starts_at: string
  confirmation_status?: string | null
  confirmation_answered_at?: string | null
  reminder_sent_at?: string | null
}

/** Why a wait counted back from the visit did not wait, for the Executions tab. */
function visitWaitPassedDetail(plan: Extract<VisitWaitPlan, { kind: 'passed' }>): string {
  const what =
    plan.reason === 'no_visit'
      ? 'There is no visit to count back from'
      : plan.reason === 'started'
        ? 'The visit has already started'
        : 'That moment before the visit had already passed'
  return plan.skip ? `${what}; the messages up to the next wait are left out.` : `${what}; carrying on.`
}

function visitWaitSkipDetail(plan: Extract<VisitWaitPlan, { kind: 'passed' }>): string {
  return plan.reason === 'started'
    ? 'Due before the visit, which has already started; not sent late.'
    : 'Left out: the wait before it counted back from the visit, and that moment had already passed.'
}

/**
 * Why the steps this walk reaches are too late to do, or null.
 *
 * A reminder's run (UPCOMING_VISIT_TRIGGERS) counts down to a visit. A step
 * that came due BEFORE the visit started but is only reached AFTER it -- the
 * rule was paused across the visit, or nothing walked it in time -- is about
 * a visit that has already begun: "see you in two hours" sent once the
 * patient has been and gone. Those steps are skipped, with the reason in the
 * history, rather than sent late; the run carries on past them. A step due
 * after the visit started was meant for then and is not late.
 *
 * Only steps that reach a person (messages, notifications) are skipped: a
 * tag or a lead move is no less true for being late. Every step of one walk
 * shares the walk's due time, since a walk only ever stops at a park.
 */
function lateForVisit(run: SequenceRun, rule: EngineRule, appt: AppointmentState | null): string | null {
  if (!appt || !countsDownToVisit(rule)) return null
  const visit = new Date(appt.starts_at).getTime()
  const now = Date.now()
  // An event wake leaves resume_at in the future (the wait's deadline): its
  // steps are due now.
  const due = Math.min(run.resume_at ? new Date(run.resume_at).getTime() : now, now)
  if (!(due < visit && visit <= now)) return null
  return `Due before the visit at ${appt.starts_at}, which has already started; not sent late.`
}

/** The clinic whose clock quiet hours are read on: the appointment's, else the account's first. */
async function clinicTimezone(supabase: any, run: SequenceRun): Promise<string> {
  if (run.appointment_id) {
    const { data } = await supabase.from('appointments').select('clinics(timezone)').eq('id', run.appointment_id).maybeSingle()
    const tz = (data?.clinics as { timezone?: string | null } | null)?.timezone
    if (tz) return tz
  }
  const { data: clinic } = await supabase
    .from('clinics')
    .select('timezone')
    .eq('account_id', run.account_id)
    .is('archived_at', null)
    .order('created_at')
    .limit(1)
    .maybeSingle()
  return clinic?.timezone || DEFAULT_CLINIC_TIMEZONE
}

// ------------------------------------------------------------------ steps

/** One message step through the existing sender, for whichever kind of person the run is for. */
async function sendStep(supabase: any, run: SequenceRun, subject: Subject, action: EngineAction, origin: string): Promise<StepResult> {
  const step = [{ id: action.id, action_type: action.action_type, config: action.config }] as SenderAction[]
  if (subject.kind === 'lead') {
    // One action at a time through the existing sender, so a lead gets the
    // same consent gate, the same template resolution and the same message
    // log a patient would.
    const [outcome] = await runLeadRuleActions(supabase, run.account_id, run.rule_id, subject.lead, origin, undefined, step)
    return { status: outcome?.status ?? 'sent', detail: outcome?.detail ?? null, retryAt: outcome?.retryAt }
  }
  const context = (run.context ?? {}) as { triggerBody?: TriggerBody | null; extraContext?: Partial<MergeContext> | null }
  const [outcome] = await runPatientRuleActions(
    supabase,
    run.account_id,
    run.rule_id,
    subject.patient,
    origin,
    run.appointment_id ?? undefined,
    context.triggerBody ?? undefined,
    context.extraContext ?? undefined,
    step,
  )
  return { status: outcome?.status ?? 'sent', detail: outcome?.detail ?? null, retryAt: outcome?.retryAt }
}

/** The steps that do something inside QuiroFlow rather than send. */
async function applyStep(supabase: any, run: SequenceRun, rule: EngineRule, subject: Subject, action: EngineAction, origin: string): Promise<StepResult> {
  const config = action.config ?? {}
  // Test mode changes nothing, on every kind of step -- the same promise the
  // message steps keep by recording instead of sending.
  const testMode = (what: string): StepResult => ({ status: 'dry_run', detail: `Test mode: ${what}` })

  try {
    switch (action.action_type) {
      case 'tag': {
        if (subject.kind !== 'patient') return { status: 'skipped', detail: 'Tags apply to patients, not leads.' }
        const tag = String(config.tag ?? '').trim()
        if (!tag) return { status: 'failed', detail: 'The tag step has no tag.' }
        const remove = config.mode === 'remove'
        if (rule.dry_run) return testMode(`the tag "${tag}" was not ${remove ? 'removed' : 'added'}.`)
        const { data: row } = await supabase.from('patients').select('tags').eq('id', subject.patient.id).maybeSingle()
        const tags: string[] = row?.tags ?? []
        const has = tags.some((t) => t.toLowerCase() === tag.toLowerCase())
        if (remove ? !has : has) return { status: 'applied', detail: remove ? `Did not have the tag "${tag}".` : `Already tagged "${tag}".` }
        const nextTags = remove ? tags.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : [...tags, tag]
        const { error } = await supabase.from('patients').update({ tags: nextTags }).eq('id', subject.patient.id)
        if (error) return { status: 'failed', detail: `Could not change tags: ${error.message}` }
        // Other automations that start on this tag; never this one again.
        await firePatientTrigger(supabase, run.account_id, subject.patient.id, remove ? 'patient.tag_removed' : 'patient.tag_added', origin, { matches: (f) => triggerTagMatches(f, tag), skipRuleId: rule.id })
        return { status: 'applied', detail: remove ? `Removed the tag "${tag}".` : `Added the tag "${tag}".` }
      }

      case 'patient_type': {
        // The same function the record and the Patients list use: a type
        // given brings its exercises and schedule, one taken away ends them.
        if (subject.kind !== 'patient') return { status: 'skipped', detail: 'Patient types apply to patients, not leads.' }
        const typeId = String(config.type_id ?? '')
        if (!typeId) return { status: 'failed', detail: 'The patient type step has no type.' }
        const remove = config.mode === 'remove'
        if (rule.dry_run) return testMode(`the patient type was not ${remove ? 'taken away' : 'given'}.`)
        const { data, error } = await supabase.rpc('set_patient_types', {
          p_account_id: run.account_id,
          p_patient_ids: [subject.patient.id],
          p_filters: null,
          p_clinic_id: null,
          p_add: remove ? [] : [typeId],
          p_remove: remove ? [typeId] : [],
          p_end_type_exercises: true,
        })
        if (error) return { status: 'failed', detail: `Could not change the patient type: ${error.message}` }
        const r = data as { added: TypeChange[]; removed: TypeChange[]; exercises: ExerciseGroup[] }
        await notifyExerciseGroups(supabase, r.exercises)
        // Other automations that start on this type; never this one again.
        await fireTypeTriggers(supabase, run.account_id, { added: r.added, removed: r.removed }, origin, { skipRuleId: rule.id })
        const changed = (remove ? r.removed : r.added).length > 0
        const given = exerciseCount(r.exercises)
        return {
          status: 'applied',
          detail: remove
            ? changed ? 'Took the patient type away.' : 'Did not have the patient type.'
            : changed ? `Gave the patient type${given ? ` and ${given} exercise(s)` : ''}.` : 'Already had the patient type.',
        }
      }

      case 'assign_exercises': {
        if (subject.kind !== 'patient') return { status: 'skipped', detail: 'Exercises are for patients, not leads.' }
        const programId = config.program_id ? String(config.program_id) : null
        const scheduleId = config.schedule_id ? String(config.schedule_id) : null
        if (!programId && !scheduleId) return { status: 'failed', detail: 'The step has no programme or schedule.' }
        if (rule.dry_run) return testMode('no exercises were assigned.')
        let items: unknown = []
        if (!scheduleId && programId) {
          const { data: list, error: listError } = await supabase.rpc('exercise_program_item_list', { p_program_id: programId })
          if (listError) return { status: 'failed', detail: `Could not read the programme: ${listError.message}` }
          items = list ?? []
          if (!Array.isArray(items) || items.length === 0) return { status: 'skipped', detail: 'The programme is empty or no longer exists.' }
        }
        const { data, error } = await supabase.rpc('assign_exercises_to_patients', {
          p_account_id: run.account_id,
          p_patient_ids: [subject.patient.id],
          p_filters: null,
          p_clinic_id: null,
          p_items: items,
          p_schedule_id: scheduleId,
        })
        if (error) return { status: 'failed', detail: `Could not assign the exercises: ${error.message}` }
        const r = data as { added: ExerciseGroup[]; started: number; skipped: number }
        await notifyExerciseGroups(supabase, r.added)
        if (scheduleId) return { status: 'applied', detail: r.started ? 'Started the schedule.' : 'Already following a schedule; left as it is.' }
        const n = exerciseCount(r.added)
        return { status: 'applied', detail: n ? `Assigned ${n} exercise(s).` : 'Already had every exercise in the programme.' }
      }

      case 'notify': {
        // A push to the chosen team members' devices (web and app), and --
        // unless the step says `create_task: false` -- a task in their Mi día,
        // so a notification nobody saw is still waiting there.
        const { ids: memberIds, instead } = await notifyRecipients(supabase, run, config)
        if (memberIds.length === 0) return { status: 'skipped', detail: 'Nobody to notify: no team member matches this step.' }
        const withTask = notifyCreatesTask(config)
        if (rule.dry_run) return testMode(`${memberIds.length} team member(s) were not notified${withTask ? ' and no task was created' : ''}.`)
        const { data: members } = await supabase.from('team_members').select('user_id').in('id', memberIds).not('user_id', 'is', null)
        const userIds = (members ?? []).map((m: { user_id: string }) => m.user_id)
        const who = subject.kind === 'patient' ? `${subject.patient.first_name} ${subject.patient.last_name ?? ''}`.trim() : subject.lead.full_name
        const title = notifyTitle(config, rule, subject)
        // The task first: a failed insert fails the step before anyone is
        // pushed, so the retry does not push twice.
        let taskDetail = ''
        if (withTask) {
          const created = await createNotifyTasks(supabase, run, subject, config, title, instead ? memberIds : null)
          if (created.error) return { status: 'failed', detail: `Could not create the Mi día task: ${created.error}` }
          taskDetail = ` Created ${created.count} Mi día task(s).`
        }
        const pushed = await sendPushToUsers(supabase, userIds, {
          title,
          body: who,
          data: {
            type: 'automation',
            ruleId: run.rule_id,
            ...(subject.kind === 'patient' ? { patientId: subject.patient.id } : { leadId: subject.lead.id }),
          },
        })
        const why = instead ? 'Nobody on the team has that role any more, or that person has left, so the owner was told instead. ' : ''
        return { status: 'applied', detail: `${why}Notified ${memberIds.length} team member(s) on ${pushed.attempted} device(s).${taskDetail}` }
      }

      case 'lead_stage':
      case 'lead_assign': {
        if (subject.kind !== 'lead') return { status: 'skipped', detail: 'This step only applies to leads.' }
        // Belt and braces: a lead run without Growth was already stopped
        // before reaching here (not_entitled).
        const { data: subscription } = await supabase.from('subscriptions').select('plan_id, growth_addon, status, comped').eq('account_id', run.account_id).maybeSingle()
        if (!hasGrowth(subscription)) return { status: 'skipped', detail: 'Growth is not on the subscription.' }

        // Either step can say who takes care of the lead; the stage one may
        // leave that as it is.
        const memberId = String(config.team_member_id ?? '')
        const { data: member } = memberId
          ? await supabase.from('team_members').select('id, full_name').eq('id', memberId).eq('account_id', run.account_id).is('deleted_at', null).maybeSingle()
          : { data: null }
        const assign = async () => {
          if (!member) return null
          const { error } = await supabase.from('leads').update({ owner_team_member_id: member.id }).eq('id', subject.lead.id)
          return error ? `Could not assign the lead: ${error.message}` : null
        }

        if (action.action_type === 'lead_stage') {
          const stage = config.stage
          if (!isLeadStage(stage)) return { status: 'failed', detail: `Unknown lead stage "${String(stage)}".` }
          if (rule.dry_run) return testMode(`the lead was not moved to ${STAGE_TITLES[stage as LeadStage]}.`)
          // Before the move: the automations that start on the new stage read
          // the lead, and its owner with it.
          const problem = await assign()
          if (problem) return { status: 'failed', detail: problem }
          const assigned = member ? ` Assigned to ${member.full_name}.` : ''
          const before = subject.lead.stage
          if (before === stage) return { status: 'applied', detail: `Already in ${STAGE_TITLES[stage as LeadStage]}.${assigned}` }
          const { error } = await supabase.from('leads').update({ stage }).eq('id', subject.lead.id)
          if (error) return { status: 'failed', detail: `Could not move the lead: ${error.message}` }
          // The same timeline entry a drag on the board writes.
          await supabase.from('lead_events').insert({
            account_id: run.account_id,
            lead_id: subject.lead.id,
            kind: 'stage_change',
            title: `Moved to ${STAGE_TITLES[stage as LeadStage]}`,
            detail: `From ${STAGE_TITLES[before as LeadStage] ?? before} (automation: ${rule.name})`,
          })
          await fireLeadStageTrigger(supabase, run.account_id, subject.lead.id, stage, origin, { skipRuleId: rule.id })
          return { status: 'applied', detail: `Moved to ${STAGE_TITLES[stage as LeadStage]}.${assigned}` }
        }

        if (!member) return { status: 'failed', detail: 'The team member to assign is not in this clinic.' }
        if (rule.dry_run) return testMode(`the lead was not assigned to ${member.full_name}.`)
        const problem = await assign()
        if (problem) return { status: 'failed', detail: problem }
        return { status: 'applied', detail: `Assigned to ${member.full_name}.` }
      }

      default:
        return { status: 'skipped', detail: `Unknown step "${action.action_type}".` }
    }
  } catch (err) {
    return { status: 'failed', detail: (err as Error)?.message ?? String(err) }
  }
}

/**
 * Whether a notify step also leaves a task in Mi día. On unless the step says
 * `create_task: false` -- the builder's "También crear una tarea en su Mi día"
 * checkbox, ticked by default -- so a step saved before the option existed
 * creates one too.
 */
export function notifyCreatesTask(config: Record<string, any>): boolean {
  return config?.create_task !== false
}

/** The step's title with {{first_name}} / {{last_name}} filled in, else the rule's name. */
function notifyTitle(config: Record<string, any>, rule: EngineRule, subject: Subject): string {
  const raw = String(config.title || rule.name || 'Automatización')
  const recipient =
    subject.kind === 'patient'
      ? { firstName: subject.patient.first_name ?? '', lastName: subject.patient.last_name ?? null, email: subject.patient.email ?? null }
      : {
          firstName: (subject.lead.full_name ?? '').trim().split(/\s+/)[0] ?? '',
          lastName: (subject.lead.full_name ?? '').trim().split(/\s+/).slice(1).join(' ') || null,
          email: subject.lead.email ?? null,
        }
  return raw.replace(/\{\{(first_name|last_name)\}\}/g, (_, key: string) => automationFieldValue(recipient, key)).trim() || rule.name || 'Automatización'
}

/**
 * The Mi día task(s) for a notify step: one per named person (the chosen team
 * member, the appointment's practitioner) and one for the whole role, which
 * everyone in it sees and any of them can tick off.
 */
async function createNotifyTasks(
  supabase: any,
  run: SequenceRun,
  subject: Subject,
  config: Record<string, any>,
  title: string,
  /** The people told in place of the ones the step names, a task each. */
  insteadIds: string[] | null = null,
): Promise<{ count: number; error: string | null }> {
  const to = (insteadIds ? {} : (config.to ?? {})) as { team_member_id?: string; role_id?: string; practitioner_of_appointment?: boolean; patients_practitioner?: boolean }
  const people = new Set<string>(insteadIds ?? [])
  if (to.team_member_id) people.add(to.team_member_id)
  if (to.practitioner_of_appointment && run.appointment_id) {
    const { data } = await supabase.from('appointments').select('practitioner_id').eq('id', run.appointment_id).maybeSingle()
    if (data?.practitioner_id) people.add(data.practitioner_id)
  }
  // The patient's own practitioner (patients.default_practitioner_id): for a
  // run with no appointment in it -- a weekly group, a lapsed plan.
  if (to.patients_practitioner && run.patient_id) {
    const { data } = await supabase.from('patients').select('default_practitioner_id').eq('id', run.patient_id).maybeSingle()
    if (data?.default_practitioner_id) people.add(data.default_practitioner_id)
  }
  // Only this clinic's people and roles, whatever the config says.
  const { data: members } = people.size
    ? await supabase.from('team_members').select('id').eq('account_id', run.account_id).is('deleted_at', null).in('id', [...people])
    : { data: [] }
  const { data: role } = to.role_id
    ? await supabase.from('account_roles').select('id').eq('id', to.role_id).eq('account_id', run.account_id).maybeSingle()
    : { data: null }

  const minutes = Number(config.due_in_minutes)
  const dueAt = Number.isFinite(minutes) && minutes > 0 ? new Date(Date.now() + minutes * 60_000).toISOString() : null
  const base = {
    account_id: run.account_id,
    patient_id: subject.kind === 'patient' ? subject.patient.id : null,
    lead_id: subject.kind === 'lead' ? subject.lead.id : null,
    title,
    due_at: dueAt,
    rule_id: run.rule_id,
    run_id: run.id,
  }
  const rows = [
    ...(members ?? []).map((m: { id: string }) => ({ ...base, team_member_id: m.id, role_id: null })),
    ...(role ? [{ ...base, team_member_id: null, role_id: role.id }] : []),
  ]
  if (rows.length === 0) return { count: 0, error: null }
  const { error } = await supabase.from('staff_tasks').insert(rows)
  return { count: error ? 0 : rows.length, error: error?.message ?? null }
}

/**
 * Which team members a notify step reaches. A role nobody holds, or a person
 * who has left, reaches nobody: "call this lead" was dropped 116 times in two
 * weeks that way, with nothing on screen saying so. The clinic's owners are
 * told instead (`instead`). A patient with no practitioner of their own is
 * different -- nobody was ever named -- and still reaches nobody.
 */
async function notifyRecipients(supabase: any, run: SequenceRun, config: Record<string, any>): Promise<{ ids: string[]; instead: boolean }> {
  const to = (config.to ?? {}) as { team_member_id?: string; role_id?: string; practitioner_of_appointment?: boolean; patients_practitioner?: boolean }
  const ids = new Set<string>()
  if (to.team_member_id) ids.add(to.team_member_id)
  if (to.role_id) {
    const { data } = await supabase.from('team_members').select('id').eq('account_id', run.account_id).eq('role_id', to.role_id).is('deleted_at', null)
    for (const m of data ?? []) ids.add(m.id)
  }
  if (to.practitioner_of_appointment && run.appointment_id) {
    const { data } = await supabase.from('appointments').select('practitioner_id').eq('id', run.appointment_id).maybeSingle()
    if (data?.practitioner_id) ids.add(data.practitioner_id)
  }
  if (to.patients_practitioner && run.patient_id) {
    const { data } = await supabase.from('patients').select('default_practitioner_id').eq('id', run.patient_id).maybeSingle()
    if (data?.default_practitioner_id) ids.add(data.default_practitioner_id)
  }
  // Only this clinic's people, whatever the config says.
  if (ids.size) {
    const { data: members } = await supabase.from('team_members').select('id').eq('account_id', run.account_id).is('deleted_at', null).in('id', [...ids])
    if (members?.length) return { ids: members.map((m: { id: string }) => m.id), instead: false }
  }
  if (!to.role_id && !to.team_member_id) return { ids: [], instead: false }
  // An id from another clinic names nobody here, and nobody is told instead.
  for (const [table, id] of [['account_roles', to.role_id], ['team_members', to.team_member_id]] as const) {
    if (!id) continue
    const { data: named } = await supabase.from(table).select('account_id').eq('id', id).maybeSingle()
    if (named && named.account_id !== run.account_id) return { ids: [], instead: false }
  }
  const { data: owners } = await supabase.from('team_members').select('id').eq('account_id', run.account_id).eq('is_owner', true).is('deleted_at', null)
  return { ids: (owners ?? []).map((m: { id: string }) => m.id), instead: true }
}

/**
 * When a parked wait_until should next be looked at. Events are delivered, so
 * those sleep until their deadline; a form completion is looked for, so that
 * wait is woken every tick until the deadline.
 */
function waitResumeAt(event: string, deadline: string | null | undefined): string | null {
  if (event !== 'doc.completed' || !deadline) return deadline ?? null
  const poll = Date.now() + SEQUENCE_TICK_MINUTES * 60_000
  return new Date(Math.min(poll, new Date(deadline).getTime())).toISOString()
}

/**
 * The newest of the patient's forms completed since this run started -- of
 * one template, or of any. "Since this run started" is what ties it to this
 * visit: the same form answered last year says nothing about it. Counted from
 * when it was filled in, not from when the copy was made -- a run sends the
 * open copy the patient already has (patientFormCopy).
 *
 * `ever` counts every copy instead. A first-visit form is filled in once, and
 * a second booking starts a new run: held to that run's start, a patient who
 * had already filled it in was reminded to do it all over again.
 */
async function completedDocSince(supabase: any, run: SequenceRun, templateId?: string | null, opts: { ever?: boolean } = {}): Promise<{ fields: unknown } | null> {
  if (!run.patient_id) return null
  let query = supabase
    .from('patient_docs')
    .select('fields')
    .eq('patient_id', run.patient_id)
    .not('completed_at', 'is', null)
  if (!opts.ever) {
    const { data: started } = await supabase.from('automation_sequence_runs').select('started_at').eq('id', run.id).maybeSingle()
    query = query.gte('completed_at', started?.started_at ?? new Date(0).toISOString())
  }
  // Any version of the form: the patient may have been sent the one in
  // their own language.
  if (templateId) query = query.in('template_id', await formAndTranslations(supabase, templateId))
  const { data } = await query.order('completed_at', { ascending: false }).limit(1).maybeSingle()
  return data ?? null
}

/**
 * A form and every translation of it made the old way, as a template of its
 * own (superseded by doc_templates.translations, 20261116144215). A copy
 * sent from one before that migration names it.
 */
async function formAndTranslations(supabase: any, templateId: string): Promise<string[]> {
  const { data } = await supabase.from('doc_templates').select('id').eq('translation_of', templateId)
  return [templateId, ...((data ?? []) as { id: string }[]).map((d) => d.id)]
}

/** The facts a branch asks about, looked up only for the fields it uses. */
async function branchFacts(supabase: any, run: SequenceRun, subject: Subject, config: BranchConfig): Promise<ConditionFacts> {
  const used = fieldsUsed(config)
  const facts: ConditionFacts = {}
  const { data: started } = await supabase.from('automation_sequence_runs').select('started_at').eq('id', run.id).maybeSingle()
  const since = started?.started_at ?? new Date(0).toISOString()

  if (subject.kind === 'patient') {
    const p = subject.patient
    const { data: fresh } = await supabase.from('patients').select('tags, marketing_channels, email').eq('id', p.id).maybeSingle()
    if (used.has('tags')) facts.tags = fresh?.tags ?? []
    if (used.has('patient_type_ids')) {
      const { data: types } = await supabase.from('patient_type_members').select('type_id').eq('patient_id', p.id)
      facts.patient_type_ids = ((types ?? []) as { type_id: string }[]).map((x) => x.type_id)
    }
    if (used.has('marketing_channels')) facts.marketing_channels = fresh?.marketing_channels ?? []
    if (used.has('has_email')) facts.has_email = Boolean(fresh?.email)
    if (used.has('has_phone')) {
      const { count } = await supabase.from('patient_contact_numbers').select('id', { count: 'exact', head: true }).eq('patient_id', p.id)
      facts.has_phone = (count ?? 0) > 0
    }
    if (used.has('has_future_appointment')) {
      const { count } = await supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('patient_id', p.id)
        .eq('status', 'booked')
        // A deleted appointment keeps status 'booked'; it is not a future visit.
        .is('deleted_at', null)
        .gt('starts_at', new Date().toISOString())
      facts.has_future_appointment = (count ?? 0) > 0
    }
    if (used.has('total_visits')) {
      const { count } = await supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('patient_id', p.id).eq('status', 'completed').is('deleted_at', null)
      facts.total_visits = count ?? 0
    }
    if (used.has('balance_cents')) {
      const { data } = await supabase.from('patient_live_balances').select('balance_cents').eq('patient_id', p.id).maybeSingle()
      facts.balance_cents = data?.balance_cents ?? 0
    }
    if (used.has('membership_active')) {
      const { count } = await supabase.from('patient_memberships').select('id', { count: 'exact', head: true }).eq('patient_id', p.id).eq('status', 'active')
      facts.membership_active = (count ?? 0) > 0
    }
    if (used.has('doc_answer')) {
      for (const c of config.conditions ?? []) {
        if (c.field !== 'doc_answer' || !c.doc_template_id || !c.doc_field_id) continue
        const doc = await completedDocSince(supabase, run, c.doc_template_id)
        const blocks = Array.isArray(doc?.fields) ? (doc!.fields as Partial<DocField>[]) : []
        const block = blocks.find((f) => f.id === c.doc_field_id)
        // Absent when the form is not back yet: undefined fails every
        // comparison, so an unanswered form goes down "No". An option picked
        // on a copy sent in another language reads as the original's, which
        // is what the condition was written against ("Yes" is "Sí").
        facts[factKey(c)] = answerInOriginal(block, block?.value) ?? undefined
      }
    }
    if (used.has('doc_completed')) {
      for (const c of config.conditions ?? []) {
        if (c.field !== 'doc_completed' || !c.doc_template_id) continue
        facts[factKey(c)] = !!(await completedDocSince(supabase, run, c.doc_template_id, { ever: !c.since_start }))
      }
    }
    // "Cumple estas condiciones": the group-send conditions, asked of this
    // patient by audience_rule_ids. None at all is everyone. A failed read
    // leaves the fact out, so the condition fails whichever way it is put
    // ("yes" or "no") rather than guessing.
    if (used.has('patient_rules')) {
      for (const c of config.conditions ?? []) {
        if (c.field !== 'patient_rules') continue
        const rules = eventConditions(c.value)
        if (!rules) {
          facts[factKey(c)] = true
          continue
        }
        const { data: hit, error } = await supabase.rpc('audience_rule_ids', { p_account: run.account_id, p_rules: rules, p_patient: p.id })
        if (error) console.error('[automations] branch conditions could not be read', error.message)
        else facts[factKey(c)] = (hit ?? []).length > 0
      }
    }
    if ((used.has('appointment_type_id') || used.has('practitioner_id')) && run.appointment_id) {
      const { data } = await supabase.from('appointments').select('appointment_type_id, practitioner_id').eq('id', run.appointment_id).maybeSingle()
      facts.appointment_type_id = data?.appointment_type_id ?? null
      facts.practitioner_id = data?.practitioner_id ?? null
    }
  } else {
    const lead = subject.lead
    if (used.has('lead_stage')) facts.lead_stage = lead.stage
    if (used.has('lead_source')) facts.lead_source = lead.source ?? null
    if (used.has('lead_channel')) facts.lead_channel = lead.channel ?? null
    if (used.has('has_email')) facts.has_email = Boolean(lead.email)
    if (used.has('has_phone')) facts.has_phone = Boolean(lead.phone)
    if (used.has('lead_answer')) {
      // The same answers a step's {{answer_…}} variable reads
      // (runAutomationActions), matched by the same key, so a branch and the
      // message after it cannot disagree about what the lead said. Absent
      // when they skipped the question: undefined goes down "No".
      const { data: events } = await supabase.from('lead_events').select('body').eq('lead_id', lead.id).eq('kind', 'qualification').order('occurred_at')
      const answers = leadAnswersFromEvents(events ?? [])
      for (const c of config.conditions ?? []) {
        if (c.field !== 'lead_answer' || !c.answer_key) continue
        facts[factKey(c)] = findLeadAnswer(answers, c.answer_key)
      }
    }
  }

  const who = subject.kind === 'patient' ? { column: 'patient_id', id: subject.patient.id } : { column: 'lead_id', id: subject.lead.id }
  if (used.has('replied_since_start')) {
    const { count } = await supabase
      .from('whatsapp_messages')
      .select('id', { count: 'exact', head: true })
      .eq(who.column, who.id)
      .eq('direction', 'inbound')
      .gte('created_at', since)
    facts.replied_since_start = (count ?? 0) > 0
  }
  if (used.has('whatsapp_undeliverable')) {
    // This rule's own WhatsApp messages since the run started: another
    // automation's, or one sent by hand, says nothing about this one.
    const { data } = await supabase
      .from('whatsapp_messages')
      .select('status')
      .eq(who.column, who.id)
      .eq('direction', 'outbound')
      .eq('rule_id', run.rule_id)
      .gte('created_at', since)
    facts.whatsapp_undeliverable = whatsappUndeliverable(((data ?? []) as { status: string | null }[]).map((m) => m.status))
  }
  if (used.has('reply_text')) {
    // Every message they sent since the start, as a list: "contains" holds
    // when any one of them does, so a button tapped after a typed "hola"
    // still counts. A voice note reads as its caption, if any -- nothing.
    const { data } = await supabase
      .from('whatsapp_messages')
      .select('body_preview')
      .eq(who.column, who.id)
      .eq('direction', 'inbound')
      .gte('created_at', since)
    facts.reply_text = ((data ?? []) as { body_preview: string | null }[]).map((m) => m.body_preview).filter((t): t is string => !!t)
  }
  if (used.has('clinic_hour')) {
    facts.clinic_hour = Math.floor(localParts(new Date(), await clinicTimezone(supabase, run)).minutes / 60)
  }
  if (used.has('email_opened_since_start') || used.has('email_clicked_since_start')) {
    const { data } = await supabase
      .from('email_messages')
      .select('first_opened_at, first_clicked_at')
      .eq(who.column, who.id)
      .eq('rule_id', run.rule_id)
      .gte('sent_at', since)
    facts.email_opened_since_start = (data ?? []).some((e: { first_opened_at: string | null }) => e.first_opened_at)
    facts.email_clicked_since_start = (data ?? []).some((e: { first_clicked_at: string | null }) => e.first_clicked_at)
  }
  return facts
}

// ------------------------------------------------------------------ events

/**
 * Something happened to a person that a run may be waiting for, or that ends
 * it. Called wherever the event is observed -- /api/automations/fire for the
 * app's own triggers, the WhatsApp and Resend webhooks, lead conversion.
 *
 * Exits are applied first: a rule that both waits for a booking and exits on
 * one ends, rather than taking its "met" path. Best-effort from the caller's
 * point of view -- it never throws.
 */
export async function automationEvent(
  supabase: any,
  accountId: string,
  subject: { patientId?: string | null; leadId?: string | null },
  event: string,
  origin: string,
) {
  try {
    const column = subject.patientId ? 'patient_id' : subject.leadId ? 'lead_id' : null
    const id = subject.patientId ?? subject.leadId
    if (!column || !id) return

    if ((EXIT_EVENTS as readonly string[]).includes(event)) {
      const { data: live } = await supabase
        .from('automation_sequence_runs')
        .select('id, account_id, rule_id, automation_rules(exit_on)')
        .eq('account_id', accountId)
        .eq(column, id)
        .in('status', ['running', 'failed'])
      for (const run of live ?? []) {
        const exitOn = ((run.automation_rules as { exit_on?: string[] } | null)?.exit_on ?? []) as string[]
        if (!exitOn.includes(event)) continue
        await stopRun(supabase, run, 'exited', `Left the automation: ${event}.`)
      }
    }

    if ((WAIT_EVENTS as readonly string[]).includes(event)) {
      const { data: waiting } = await supabase
        .from('automation_sequence_runs')
        .select(RUN_COLUMNS)
        .eq('account_id', accountId)
        .eq(column, id)
        .eq('status', 'running')
        .eq('waiting_for', event)
      for (const run of waiting ?? []) {
        await advanceRun(supabase, run as SequenceRun, origin, { resume: 'met' })
      }
    }
  } catch (err) {
    console.error(`[automationEngine] ${event} could not be applied to runs:`, (err as Error)?.message ?? err)
  }
}

/**
 * Ends every live run of a patient -- or, with `recallOnly`, only the runs of
 * rules that send a recall (a WhatsApp step flagged purpose 'recall'). The
 * WhatsApp webhook calls this when a patient declines ("No, gracias", BAJA,
 * STOP: everything ends, they are "do not contact" now) or asks for later
 * ("Más adelante": the recall that asked ends, a reminder for a booked visit
 * does not). Returns how many ended.
 */
export async function stopPatientRuns(
  supabase: any,
  accountId: string,
  patientId: string,
  reason: 'declined' | 'snoozed' | 'left_the_clinic',
  detail: string,
  opts: { recallOnly?: boolean } = {},
): Promise<number> {
  const { data: live } = await supabase
    .from('automation_sequence_runs')
    .select('id, account_id, rule_id')
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .in('status', ['running', 'failed'])
  let runs: { id: string; account_id: string; rule_id: string }[] = live ?? []
  if (opts.recallOnly && runs.length) {
    const { data: steps } = await supabase
      .from('automation_actions')
      .select('rule_id')
      .in('rule_id', Array.from(new Set(runs.map((r) => r.rule_id))))
      .eq('action_type', 'whatsapp_template')
      .eq('config->>purpose', 'recall')
    const recallRules = new Set((steps ?? []).map((s: { rule_id: string }) => s.rule_id))
    runs = runs.filter((r) => recallRules.has(r.rule_id))
  }
  for (const run of runs) await stopRun(supabase, run, reason, detail)
  return runs.length
}

// ------------------------------------------------------------------ segments

interface SegmentConfig {
  filters?: AutomationFilters
  /** The conditions (utils/audienceRules.ts), in place of `filters` once the editor has written them. */
  rules?: unknown
  /** A saved list or segment instead of filters: membership is the match. */
  audience?: unknown
  /** Lists or segments whose members are left out. */
  exclude?: unknown
  /** Patients chosen one by one instead of filters or a list. */
  patient_ids?: unknown
  schedule?: SegmentSchedule
  reentry_days?: number
  // At most this many patients enrolled per clinic day, the most recently
  // lapsed first; the rest wait for the next day. A recall to a two-year-old
  // list all in one morning is how a WhatsApp number's quality rating drops
  // (about one old number in nine no longer answers) and how the Inbox gets
  // more replies than the desk can answer.
  daily_limit?: number
}

/**
 * Enrols the patients a scheduled segment rule matches, for every segment rule
 * that is due. Run from the lead-sequence tick (already scheduled in
 * production). Enrolment only creates the runs, due now; the same tick -- or
 * the next -- walks them, under the usual per-tick cap.
 *
 * Consent is honoured at enrolment (nobody who cannot be contacted is
 * enrolled, and a marketing rule enrols nobody with no marketing channel at
 * all) and again, per channel, at every send.
 */
export async function enrolDueSegments(supabase: any, origin: string, now = new Date()): Promise<number> {
  const { data: rules } = await supabase
    .from('automation_rules')
    .select('id, account_id, segment, segment_last_run_at, created_at, is_marketing')
    .eq('trigger->>subject', 'group')
    .eq('trigger->>moment', 'scheduled')
    .eq('enabled', true)
  let enrolled = 0

  for (const rule of rules ?? []) {
    try {
      const segment = (rule.segment ?? {}) as SegmentConfig
      const { data: clinic } = await supabase
        .from('clinics')
        .select('timezone')
        .eq('account_id', rule.account_id)
        .is('archived_at', null)
        .order('created_at')
        .limit(1)
        .maybeSingle()
      const tz = clinic?.timezone || DEFAULT_CLINIC_TIMEZONE
      const lastRun = rule.segment_last_run_at ? new Date(rule.segment_last_run_at) : null
      const cap = segmentDailyLimit(segment)
      let due = segmentIsDue(segment.schedule, lastRun, new Date(rule.created_at), now, tz)
      // A capped segment keeps going on the days after its occurrence, as
      // long as the previous day filled its cap: every run it created has
      // started_at after the claim below stamped segment_last_run_at, so
      // counting those says whether it stopped short. Fewer than the cap
      // means the matching set was exhausted, and there is nothing more to
      // do until the next occurrence. A minute of slack, because started_at
      // is the database's clock and the stamp is this server's; the previous
      // day's runs are a day older, so it can take in nothing else.
      if (!due && cap && lastRun && segmentCarryOverDue(segment.schedule, lastRun, now, tz)) {
        const { count } = await supabase
          .from('automation_sequence_runs')
          .select('id', { count: 'exact', head: true })
          .eq('rule_id', rule.id)
          .gte('started_at', new Date(lastRun.getTime() - 60_000).toISOString())
        due = (count ?? 0) >= cap
      }
      if (!due) continue

      // The claim: two overlapping ticks cannot both enrol the same occurrence
      // -- or the same carry-over day, which goes through the same column.
      let claim = supabase.from('automation_rules').update({ segment_last_run_at: now.toISOString() }).eq('id', rule.id)
      claim = rule.segment_last_run_at ? claim.eq('segment_last_run_at', rule.segment_last_run_at) : claim.is('segment_last_run_at', null)
      const { data: claimed } = await claim.select('id').maybeSingle()
      if (!claimed) continue

      // Every page, not the first 1000: an unpaged select stops there without
      // an error, and a clinic past it had a segment enrol whoever came back
      // first and skip the rest, every time. Ordered by id so pages neither
      // overlap nor skip. A failed read throws, and the rule waits for the
      // next occurrence rather than enrolling half its audience.
      type Candidate = RecallQueueState & { id: string; is_minor: boolean; do_not_contact: boolean; marketing_channels: string[] | null }
      const patients = await fetchAllRows<Candidate>((from, to) =>
        supabase
          .from('patients')
          .select(`id, is_minor, do_not_contact, marketing_channels, ${RECALL_QUEUE_COLUMNS}`)
          .eq('account_id', rule.account_id)
          // Not archived patients -- as segmentAudience counts them.
          .neq('status', 'inactive')
          .order('id')
          .range(from, to),
      )
      let candidates = patients.filter(
        (p: Candidate) => !p.is_minor && !p.do_not_contact && (!rule.is_marketing || (p.marketing_channels ?? []).length > 0),
      )
      // Aimed at a saved list or segment, or at patients chosen one by one:
      // those people (less any excluded audience), within the same gates.
      // Being named is the match, so the filters below are not asked; a
      // deleted list has no members and the occurrence enrols nobody (the
      // builder says so before it is on).
      const named = await namedRecipients(supabase, segment)
      if (named) candidates = candidates.filter((p: Candidate) => named.has(p.id))
      // The filters as conditions, answered by the one SQL evaluator
      // (audience_rule_ids) for the whole account at once -- the same answer
      // the live count gives. A filter with no condition yet keeps the old
      // per-patient check rather than being dropped.
      const converted = named ? null : segmentConditions(segment)
      const matchedIds = converted && converted.unconverted.length === 0 && candidates.length ? await audienceRuleIds(supabase, rule.account_id, converted.rules) : null
      const matches = (p: { id: string }) => (named ? Promise.resolve(true) : matchedIds ? Promise.resolve(matchedIds.has(p.id)) : ruleFiltersMatch(supabase, p.id, segment.filters))
      // A recall rule leaves out whoever the Recalls queue has parked --
      // Posponer, Descartar, a "Más adelante" reply -- as the live count does.
      const recallQueue = converted && converted.unconverted.length === 0 ? rulesRespectRecallQueue(converted.rules, Boolean(rule.is_marketing)) : respectsRecallQueue(segment.filters, Boolean(rule.is_marketing))
      if (candidates.length && recallQueue) {
        candidates = await withoutParkedRecalls(supabase, rule.account_id, candidates, localParts(now, tz).date)
      }

      const reentryDays = Number(segment.reentry_days)
      if (Number.isFinite(reentryDays) && reentryDays > 0) {
        const since = new Date(now.getTime() - reentryDays * 24 * 3600 * 1000).toISOString()
        // Paged for the same reason: reading only the first 1000 runs let
        // everybody enrolled after them straight back in, inside the window.
        const recent = await fetchAllRows<{ patient_id: string }>((from, to) =>
          supabase.from('automation_sequence_runs').select('patient_id').eq('rule_id', rule.id).gte('started_at', since).order('id').range(from, to),
        )
        const recentIds = new Set(recent.map((r) => r.patient_id))
        candidates = candidates.filter((p: { id: string }) => !recentIds.has(p.id))
      }

      const enrol = async (p: { id: string }) => {
        const runId = await startPatientRun(supabase, {
          accountId: rule.account_id,
          ruleId: rule.id,
          patientId: p.id,
          origin,
          triggerBody: { triggerEvent: 'segment', patientId: p.id },
          advance: false,
        })
        return Boolean(runId)
      }

      if (!cap) {
        const flags = await mapWithConcurrency(candidates, 5, async (p: { id: string }) => (await matches(p)) ? enrol(p) : false)
        enrolled += flags.filter(Boolean).length
        continue
      }

      // Capped: the most recently lapsed first -- the warmest numbers and
      // the best odds -- so the people a slow drip reaches last are the ones
      // least likely to answer anyway. Filters are checked a handful at a
      // time and the runs started one by one, so the day never goes over.
      const completed = await fetchAllRows<{ patient_id: string; starts_at: string }>((from, to) =>
        supabase.from('appointments').select('patient_id, starts_at').eq('account_id', rule.account_id).eq('status', 'completed').is('deleted_at', null).order('id').range(from, to),
      )
      const lastVisit = new Map<string, number>()
      for (const a of completed) {
        const at = new Date(a.starts_at).getTime()
        if (at > (lastVisit.get(a.patient_id) ?? 0)) lastVisit.set(a.patient_id, at)
      }
      candidates.sort((a: { id: string }, b: { id: string }) => (lastVisit.get(b.id) ?? 0) - (lastVisit.get(a.id) ?? 0))
      let today = 0
      for (let i = 0; i < candidates.length && today < cap; i += 5) {
        const chunk = candidates.slice(i, i + 5)
        const matched = await mapWithConcurrency(chunk, 5, matches)
        for (let j = 0; j < chunk.length && today < cap; j++) {
          if (matched[j] && (await enrol(chunk[j]!))) today++
        }
      }
      enrolled += today
    } catch (err) {
      console.error('[automationEngine] segment enrolment failed for rule', rule.id, (err as Error)?.message ?? err)
    }
  }
  return enrolled
}
