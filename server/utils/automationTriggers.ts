import { ruleFiltersMatch, type AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { automationEvent, dispatchPatientRule, startLeadSequence, startPatientRun } from '~/server/utils/automationEngine'
import { audienceEntriesSince, audienceMembersNow } from '~/server/utils/audienceMembers'
import { asAudienceRef } from '~/utils/automationAudience'
import { dateTriggerSourceDate, shiftDate, triggerBonoMatches, triggerCarePlanMatches, triggerDocMatches, triggerStageMatches } from '~/utils/automationTriggerMatch'
import { DEFAULT_CLINIC_TIMEZONE, startOfLocalDate } from '~/utils/clinicClock'
import { localParts } from '~/utils/automationTiming'
import type { CarePlanVisitMarker } from '~/utils/carePlanVisitMarkers'
import { LEAD_STOP_STAGES } from '~/utils/automationCatalog'
import { PATIENT_FOR_RULE_COLUMNS, STARTS_PER_TICK, rulesForRaisedEvent, rulesOnMoment, type AtomRule } from '~/server/utils/automationAtomRules'
import { fetchAllRows, fetchByIds } from '~/composables/useFetchAllRows'
import { isDateAtom, type TriggerAtom } from '~/utils/automationTrigger'

// Triggers raised on the server, for events that already happen there: a
// satisfaction answer, a tag an automation adds, a lead moved, a form found
// completed. The calendar's triggers come in through /api/automations/fire
// instead; both end in dispatchPatientRule, so a rule behaves the same
// whichever door it came through.
//
// Best-effort, like fire.post.ts: the action that raised the event already
// happened, and an automation that fails must not undo or block it.

/**
 * Every enabled rule of the account on this event's atom, whose own trigger
 * setting (its atom's options) takes it (`matches`) and whose "only if"
 * filters the patient passes.
 * `skipRuleId` keeps an automation from starting itself: a rule that adds a
 * tag and also starts on that tag would otherwise loop.
 */
export async function firePatientTrigger(
  service: any,
  accountId: string,
  patientId: string,
  event: string,
  origin: string,
  opts: { appointmentId?: string; matches?: (filters: Record<string, unknown>) => boolean; skipRuleId?: string } = {},
): Promise<number> {
  try {
    const rules = await rulesForRaisedEvent(service, accountId, event)
    const chosen = rules.filter((r) => r.id !== opts.skipRuleId && (!opts.matches || opts.matches(r.atom.options)))
    if (!chosen.length) return 0
    const { data: patient } = await service.from('patients').select(PATIENT_FOR_RULE_COLUMNS).eq('id', patientId).eq('account_id', accountId).maybeSingle()
    if (!patient) return 0
    let fired = 0
    for (const rule of chosen) {
      if (!(await ruleFiltersMatch(service, patient.id, rule.filters as AutomationFilters, opts.appointmentId))) continue
      await dispatchPatientRule(service, service, accountId, rule.id, patient, origin, opts.appointmentId, { triggerEvent: event, patientId, ...(opts.appointmentId ? { appointmentId: opts.appointmentId } : {}) })
      fired += 1
    }
    return fired
  } catch (err) {
    console.error(`[automations] ${event} failed to fire:`, (err as Error)?.message ?? err)
    return 0
  }
}

/**
 * A lead moved to `stage`, by someone on the team or by an automation step.
 * A lead enters each such automation once (the unique rule-lead index), as
 * with "New lead". A stage moved by the database on its own -- a booking
 * making it "Con cita" (lead_auto_stage) -- does not pass through here.
 */
export async function fireLeadStageTrigger(service: any, accountId: string, leadId: string, stage: string, origin: string, opts: { skipRuleId?: string } = {}): Promise<number> {
  // A lead converted or lost has its automations stopped by the engine; a
  // run started now would be cancelled before its first step.
  if (LEAD_STOP_STAGES.includes(stage)) return 0
  try {
    const rules = await rulesForRaisedEvent(service, accountId, 'lead.stage_changed')
    let fired = 0
    for (const rule of rules) {
      if (rule.id === opts.skipRuleId || !triggerStageMatches(rule.atom.options, stage)) continue
      await startLeadSequence(service, accountId, rule.id, leadId, origin)
      fired += 1
    }
    return fired
  } catch (err) {
    console.error('[automations] lead.stage_changed failed to fire:', (err as Error)?.message ?? err)
    return 0
  }
}

/** How far back the first scan after a rule is switched on looks: forms completed before that are not news. */
const DOC_LOOKBACK_MS = 2 * 24 * 3600 * 1000

/**
 * "Form completed": the forms marked completed since the rule last looked,
 * found by the 15-minute tick rather than raised where they are completed --
 * that happens in a dozen places (the public link, the patient's record, the
 * reception tablet, the app, imports), and a scan cannot miss one of them.
 *
 * automation_doc_sends is the claim: one row per (rule, form), inserted before
 * the rule runs, so a form starts each automation once however many ticks see
 * it. Never further back than the rule's creation or two days, so switching a
 * rule on does not message everyone who ever signed a consent.
 */
export async function enrolCompletedDocs(service: any, origin: string): Promise<number> {
  const rules = (await rulesOnMoment(service, 'form', 'completed')).filter((r) => !isDateAtom(r.atom))
  let fired = 0
  for (const rule of rules) {
    try {
      // A minute's grace before the rule's creation: completed_at can be
      // written by another machine's clock (a tablet, an import), and a form
      // completed while the rule was being saved should still count.
      const since = scanSince(rule)
      const docs = await fetchAllRows<{ id: string; patient_id: string; template_id: string | null }>((from, to) =>
        service.from('patient_docs').select('id, patient_id, template_id, completed_at').eq('account_id', rule.account_id).gte('completed_at', since).order('completed_at').order('id').range(from, to),
      )
      const candidates = docs.filter((d) => triggerDocMatches(rule.atom.options, d.template_id))
      if (!candidates.length) continue
      const done = await fetchByIds<{ doc_id: string }>(candidates.map((d) => d.id), (ids) => service.from('automation_doc_sends').select('doc_id').eq('rule_id', rule.id).in('doc_id', ids))
      const seen = new Set(done.map((d) => d.doc_id))
      let started = 0
      for (const doc of candidates) {
        if (seen.has(doc.id)) continue
        if (started >= STARTS_PER_TICK) break
        // The claim first: a second tick running at the same time loses here.
        const { error: claimError } = await service.from('automation_doc_sends').insert({ rule_id: rule.id, doc_id: doc.id, account_id: rule.account_id })
        if (claimError) continue
        const { data: patient } = await service.from('patients').select(PATIENT_FOR_RULE_COLUMNS).eq('id', doc.patient_id).maybeSingle()
        if (!patient || !(await ruleFiltersMatch(service, patient.id, rule.filters as AutomationFilters))) continue
        await dispatchPatientRule(service, service, rule.account_id, rule.id, patient, origin, undefined, { triggerEvent: 'doc.completed', patientId: patient.id })
        started += 1
        fired += 1
      }
    } catch (err) {
      console.error(`[automations] doc.completed scan failed for rule ${rule.id}:`, (err as Error)?.message ?? err)
    }
  }
  return fired
}

type ScanRule = Pick<AtomRule, 'id' | 'account_id' | 'filters' | 'created_at'>

/** Where a scan starts for a rule: two days back at most, and not before the rule existed (less a minute for clocks). */
function scanSince(rule: ScanRule): string {
  return new Date(Math.max(Date.now() - DOC_LOOKBACK_MS, new Date(rule.created_at).getTime() - 60_000)).toISOString()
}

/**
 * "Care plan milestone": visits completed since the rule last looked, each
 * numbered within the patient's latest care plan the way the plan's own
 * screen numbers them (care_plan_marked_visits: the Nth appointment since the
 * plan started, not cancelled, missed or deleted). That function answers
 * only to a signed-in member, so the numbering is repeated here for the tick.
 *
 * automation_rule_sends is the claim, one per (rule, visit), as the review
 * and satisfaction triggers use it.
 */
export async function enrolCarePlanMilestones(service: any, origin: string): Promise<number> {
  const rules = await rulesOnMoment(service, 'care_plan', 'milestone')
  let fired = 0
  for (const rule of rules) {
    try {
      const since = scanSince(rule)
      const until = new Date().toISOString()
      const list = await fetchAllRows<{ id: string; patient_id: string; starts_at: string }>((from, to) =>
        service
          .from('appointments')
          .select('id, patient_id, starts_at')
          .eq('account_id', rule.account_id)
          .eq('status', 'completed')
          .is('deleted_at', null)
          .gte('starts_at', since)
          .lte('starts_at', until)
          .order('starts_at')
          .order('id')
          .range(from, to),
      )
      if (!list.length) continue
      const done = await fetchByIds<{ appointment_id: string }>(list.map((v) => v.id), (ids) => service.from('automation_rule_sends').select('appointment_id').eq('rule_id', rule.id).in('appointment_id', ids))
      const seen = new Set(done.map((d) => d.appointment_id))
      for (const visit of list) {
        if (seen.has(visit.id)) continue
        const { data: plan } = await service
          .from('care_plans')
          .select('id, started_at, total_visits, visit_markers')
          .eq('account_id', rule.account_id)
          .eq('patient_id', visit.patient_id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (!plan || `${plan.started_at}T00:00:00Z` > visit.starts_at) continue
        const { data: counted } = await service
          .from('appointments')
          .select('id, starts_at')
          .eq('patient_id', visit.patient_id)
          .is('deleted_at', null)
          .not('status', 'in', '(cancelled,no_show)')
          .gte('starts_at', `${plan.started_at}T00:00:00Z`)
          .lte('starts_at', visit.starts_at)
          .order('starts_at')
          .order('id')
        const k = ((counted ?? []) as { id: string }[]).findIndex((a) => a.id === visit.id) + 1
        if (k < 1) continue
        if (!triggerCarePlanMatches(rule.atom.options, k, { total_visits: plan.total_visits, markers: (plan.visit_markers ?? []) as CarePlanVisitMarker[] })) continue
        const { error: claimError } = await service.from('automation_rule_sends').insert({ rule_id: rule.id, appointment_id: visit.id })
        if (claimError) continue
        const { data: patient } = await service.from('patients').select(PATIENT_FOR_RULE_COLUMNS).eq('id', visit.patient_id).maybeSingle()
        if (!patient || !(await ruleFiltersMatch(service, patient.id, rule.filters as AutomationFilters, visit.id))) continue
        await dispatchPatientRule(service, service, rule.account_id, rule.id, patient, origin, visit.id, { triggerEvent: 'care_plan.milestone', patientId: patient.id, appointmentId: visit.id })
        fired += 1
      }
    } catch (err) {
      console.error(`[automations] care_plan.milestone scan failed for rule ${rule.id}:`, (err as Error)?.message ?? err)
    }
  }
  return fired
}

/**
 * "Bono running low": bonos a session was used from since the rule last
 * looked, now with no more than the rule's number of sessions left. Used
 * sessions are read off package_sessions, leaving out imported ones (an
 * external_reference): a PracticeHub re-run is history, not a visit today.
 * automation_bono_sends claims each (rule, bono) once.
 */
export async function enrolBonosRunningLow(service: any, origin: string): Promise<number> {
  const rules = await rulesOnMoment(service, 'bono', 'running_low')
  let fired = 0
  for (const rule of rules) {
    try {
      const since = scanSince(rule)
      const used = await fetchAllRows<{ package_purchase_id: string }>((from, to) =>
        service
          .from('package_sessions')
          .select('package_purchase_id')
          .eq('account_id', rule.account_id)
          .is('external_reference', null)
          .not('package_purchase_id', 'is', null)
          .gte('created_at', since)
          .order('id')
          .range(from, to),
      )
      const ids = [...new Set(used.map((u) => u.package_purchase_id))]
      if (!ids.length) continue
      const bonos = await fetchByIds<{ id: string; patient_id: string; sessions_total: number; sessions_used: number; is_closed: boolean | null }>(ids, (some) =>
        service.from('package_purchases').select('id, patient_id, sessions_total, sessions_used, is_closed').in('id', some),
      )
      const done = await fetchByIds<{ purchase_id: string }>(ids, (some) => service.from('automation_bono_sends').select('purchase_id').eq('rule_id', rule.id).in('purchase_id', some))
      const seen = new Set(done.map((d) => d.purchase_id))
      for (const bono of bonos) {
        if (seen.has(bono.id) || bono.is_closed) continue
        const left = Math.max(0, bono.sessions_total - bono.sessions_used)
        if (!triggerBonoMatches(rule.atom.options, left)) continue
        const { error: claimError } = await service.from('automation_bono_sends').insert({ rule_id: rule.id, purchase_id: bono.id, account_id: rule.account_id })
        if (claimError) continue
        const { data: patient } = await service.from('patients').select(PATIENT_FOR_RULE_COLUMNS).eq('id', bono.patient_id).maybeSingle()
        if (!patient || !(await ruleFiltersMatch(service, patient.id, rule.filters as AutomationFilters))) continue
        await dispatchPatientRule(service, service, rule.account_id, rule.id, patient, origin, undefined, { triggerEvent: 'bono.running_low', patientId: patient.id })
        fired += 1
      }
    } catch (err) {
      console.error(`[automations] bono.running_low scan failed for rule ${rule.id}:`, (err as Error)?.message ?? err)
    }
  }
  return fired
}

/**
 * The later of a cursor and an entry, keeping the database's own string: it
 * carries microseconds, and a cursor rounded to milliseconds would sit just
 * before the entry it came from and read it again next tick.
 */
function latest(max: string, e: { entered_at: string }): string {
  return Date.parse(e.entered_at) >= Date.parse(max) ? e.entered_at : max
}

/**
 * "Enters a list or segment": whoever came into the rule's audience since its
 * cursor (automation_rules.segment_last_run_at, which this trigger borrows
 * from the group send), read with audience_entries_since. A list entry is
 * the moment someone was added; a segment's is the snapshot that first saw
 * them match, so a segment entry can be up to 15 minutes late.
 *
 * The first tick after a rule is switched on only sets the cursor -- the
 * people already in it are not news -- unless the rule says to include them
 * (filters.include_current), when they are enrolled once, then. The cursor is
 * claimed before anyone is enrolled, so two ticks cannot both enrol an entry.
 * Runs are created due and walked by the same tick, as the group send does.
 */
export async function enrolAudienceEntries(service: any, origin: string): Promise<number> {
  const rules = await rulesOnMoment(service, 'patient', 'entered_audience')
  let enrolled = 0
  for (const rule of rules) {
    try {
      const audience = asAudienceRef(rule.atom.options.trigger_audience)
      if (!audience) continue
      const first = !rule.segment_last_run_at
      let entries: { patient_id: string; entered_at: string }[]
      let cursor: string
      if (first) {
        // Where counting starts is the newest current member's own stamp --
        // the database's clock, which entries are compared with -- or, for an
        // empty audience, a minute back, so nobody added while the rule was
        // being switched on falls between two clocks.
        const current = await audienceMembersNow(service, audience)
        entries = rule.atom.options.include_current === true ? current : []
        cursor = current.reduce(latest, new Date(Date.now() - 60_000).toISOString())
      } else {
        entries = await audienceEntriesSince(service, audience, rule.segment_last_run_at!)
        if (!entries.length) continue
        cursor = entries.reduce(latest, rule.segment_last_run_at!)
      }

      let claim = service.from('automation_rules').update({ segment_last_run_at: cursor }).eq('id', rule.id)
      claim = first ? claim.is('segment_last_run_at', null) : claim.eq('segment_last_run_at', rule.segment_last_run_at)
      const { data: claimed } = await claim.select('id').maybeSingle()
      if (!claimed || !entries.length) continue

      // The account's own patients only, through the gates every audience
      // has: not archived, not a minor, not do-not-contact, and a marketing
      // channel for a marketing rule. Consent per channel is checked again
      // at every send.
      const ids = [...new Set(entries.map((e) => e.patient_id))]
      for (let i = 0; i < ids.length; i += 200) {
        const { data: patients } = await service
          .from('patients')
          .select('id, is_minor, do_not_contact, marketing_channels')
          .eq('account_id', rule.account_id)
          .neq('status', 'inactive')
          .in('id', ids.slice(i, i + 200))
        for (const p of (patients ?? []) as { id: string; is_minor: boolean; do_not_contact: boolean; marketing_channels: string[] | null }[]) {
          if (p.is_minor || p.do_not_contact || (rule.is_marketing && !(p.marketing_channels ?? []).length)) continue
          if (!(await ruleFiltersMatch(service, p.id, rule.filters as AutomationFilters))) continue
          const runId = await startPatientRun(service, { accountId: rule.account_id, ruleId: rule.id, patientId: p.id, origin, triggerBody: { triggerEvent: 'audience.entered', patientId: p.id }, advance: false })
          if (runId) enrolled += 1
        }
      }
    } catch (err) {
      console.error(`[automations] audience.entered failed for rule ${rule.id}:`, (err as Error)?.message ?? err)
    }
  }
  return enrolled
}

/** "A date on the record" starts no earlier than this, clinic time: nobody gets a message at midnight. */
const DATE_TRIGGER_FROM_HOUR = 9

/**
 * "A date on the record": each clinic day, from 09:00, the patients whose
 * date -- their last visit, a membership's start, a care plan's start, or a
 * custom date field -- is the rule's N days before or after today.
 *
 * automation_date_sends claims each (rule, source row, date) once: the source
 * is the visit, membership, care plan or field answer the date came from, so
 * the table holds no patient and merging or anonymising one needs nothing
 * from it. A date edited to another day can start the rule again for it.
 */
export async function enrolDateTriggers(service: any, origin: string, now = new Date()): Promise<number> {
  const rules = (await Promise.all(DATE_MOMENTS.map(([subject, moment]) => rulesOnMoment(service, subject, moment)))).flat().filter((r) => isDateAtom(r.atom))
  let fired = 0
  for (const rule of rules) {
    const settings = dateSettingsOf(rule.atom)
    if (!settings) continue
    try {
      const { data: clinic } = await service.from('clinics').select('timezone').eq('account_id', rule.account_id).is('archived_at', null).order('created_at').limit(1).maybeSingle()
      const tz = clinic?.timezone || DEFAULT_CLINIC_TIMEZONE
      const local = localParts(now, tz)
      if (local.minutes < DATE_TRIGGER_FROM_HOUR * 60) continue
      const today = local.date
      const day = dateTriggerSourceDate(settings, today)
      if (!day) continue
      const source = String(settings.trigger_date)
      const hits = await dateSourceRows(service, rule.account_id, source, day, tz)
      if (!hits.length) continue
      const done = await fetchByIds<{ source_id: string }>(hits.map((h) => h.sourceId), (ids) => service.from('automation_date_sends').select('source_id').eq('rule_id', rule.id).eq('on_date', today).in('source_id', ids))
      const seen = new Set(done.map((d) => d.source_id))
      let started = 0
      for (const hit of hits) {
        if (seen.has(hit.sourceId)) continue
        if (started >= STARTS_PER_TICK) break
        const { error: claimError } = await service.from('automation_date_sends').insert({ rule_id: rule.id, source_id: hit.sourceId, on_date: today, account_id: rule.account_id })
        if (claimError) continue
        const { data: patient } = await service.from('patients').select(`${PATIENT_FOR_RULE_COLUMNS}, status`).eq('id', hit.patientId).eq('account_id', rule.account_id).maybeSingle()
        if (!patient || patient.status === 'inactive') continue
        if (!(await ruleFiltersMatch(service, patient.id, rule.filters as AutomationFilters))) continue
        await dispatchPatientRule(service, service, rule.account_id, rule.id, patient, origin, hit.appointmentId, { triggerEvent: 'patient.date', patientId: patient.id, ...(hit.appointmentId ? { appointmentId: hit.appointmentId } : {}) })
        started += 1
        fired += 1
      }
    } catch (err) {
      console.error(`[automations] patient.date failed for rule ${rule.id}:`, (err as Error)?.message ?? err)
    }
  }
  return fired
}

/** The atoms read from a date on the record, each day from 09:00. */
const DATE_MOMENTS: [string, string][] = [
  ['patient', 'last_visit'],
  ['patient', 'date_field'],
  ['membership', 'started'],
  ['care_plan', 'started'],
]

/**
 * A date atom in the words dateTriggerSourceDate and dateSourceRows read --
 * which date, how many days, before or after -- or null for one with no date
 * to read (a date field not chosen yet).
 */
export function dateSettingsOf(atom: TriggerAtom): { trigger_date: string; trigger_days: number; trigger_when?: 'before' } | null {
  const t = atom.timing
  if (!t || t.unit !== 'days') return null
  const source =
    atom.subject === 'patient' && atom.moment === 'last_visit'
      ? 'last_visit'
      : atom.subject === 'membership' && atom.moment === 'started'
        ? 'membership_start'
        : atom.subject === 'care_plan' && atom.moment === 'started'
          ? 'care_plan_start'
          : atom.subject === 'patient' && atom.moment === 'date_field' && typeof atom.options.trigger_date === 'string'
            ? (atom.options.trigger_date as string)
            : null
  if (!source) return null
  return { trigger_date: source, trigger_days: t.amount, ...(t.direction === 'before' ? { trigger_when: 'before' as const } : {}) }
}

/** The rows whose date is `day` (YYYY-MM-DD, clinic time), each with the patient it belongs to. */
async function dateSourceRows(service: any, accountId: string, source: string, day: string, tz: string): Promise<{ sourceId: string; patientId: string; appointmentId?: string }[]> {
  const from = startOfLocalDate(day, tz).toISOString()
  const to = startOfLocalDate(shiftDate(day, 1), tz).toISOString()
  if (source === 'last_visit') {
    // Visits completed that day that are still the patient's last: nobody
    // who has been back since.
    const list = await fetchAllRows<{ id: string; patient_id: string }>((first, last) =>
      service.from('appointments').select('id, patient_id, starts_at').eq('account_id', accountId).eq('status', 'completed').is('deleted_at', null).gte('starts_at', from).lt('starts_at', to).order('starts_at').order('id').range(first, last),
    )
    if (!list.length) return []
    // Every later visit, page by page: a patient whose return fell past the
    // first 1,000 rows would be told "we have not seen you" after coming back.
    const chunks: string[][] = []
    const ids = [...new Set(list.map((v) => v.patient_id))]
    for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150))
    const back = new Set<string>()
    for (const chunk of chunks) {
      const later = await fetchAllRows<{ patient_id: string }>((first, last) =>
        service.from('appointments').select('patient_id').eq('account_id', accountId).eq('status', 'completed').is('deleted_at', null).gte('starts_at', to).in('patient_id', chunk).order('id').range(first, last),
      )
      for (const a of later) back.add(a.patient_id)
    }
    const lastOfDay = new Map<string, string>()
    for (const v of list) if (!back.has(v.patient_id)) lastOfDay.set(v.patient_id, v.id)
    return [...lastOfDay].map(([patientId, id]) => ({ sourceId: id, patientId, appointmentId: id }))
  }
  if (source === 'membership_start') {
    const rows = await fetchAllRows<{ id: string; patient_id: string }>((first, last) =>
      service.from('patient_memberships').select('id, patient_id').eq('account_id', accountId).eq('status', 'active').gte('started_at', from).lt('started_at', to).order('id').range(first, last),
    )
    return rows.map((m) => ({ sourceId: m.id, patientId: m.patient_id }))
  }
  if (source === 'care_plan_start') {
    // Imported plans start on PracticeHub's dates, and the clinic already started them there.
    const rows = await fetchAllRows<{ id: string; patient_id: string }>((first, last) =>
      service.from('care_plans').select('id, patient_id').eq('account_id', accountId).eq('started_at', day).is('external_reference', null).order('id').range(first, last),
    )
    return rows.map((c) => ({ sourceId: c.id, patientId: c.patient_id }))
  }
  if (source.startsWith('field:')) {
    // A date field's answer is stored as written, YYYY-MM-DD.
    const rows = await fetchAllRows<{ id: string; patient_id: string }>((first, last) =>
      service.from('patient_attribute_values').select('id, patient_id').eq('account_id', accountId).eq('attribute_id', source.slice(6)).eq('value', day).order('id').range(first, last),
    )
    return rows.map((v) => ({ sourceId: v.id, patientId: v.patient_id }))
  }
  return []
}

/**
 * "Referred patient completes a visit": raised beside appointment.completed,
 * wherever that is raised on the server (fire.post.ts for the calendar, the
 * visit's charge screen and the app; appPayments.ts for a visit paid in the
 * app). The visit is the referred patient's; the message goes to the patient
 * who referred them (patients.referred_by_patient_id).
 *
 * The rule's filters are checked against the REFERRED patient and their
 * visit -- "Completed visits = 1" means their first, an appointment type
 * means the type of this visit -- because that is what the trigger is about.
 * Who receives it is fixed. The run itself belongs to the referrer, so its
 * steps (a branch on tags, a wait for a booking) are about them, and it
 * carries no appointment: the visit is not theirs.
 *
 * automation_rule_sends is the claim, one per (rule, visit), so a visit
 * reopened and completed again thanks nobody twice.
 */
export async function fireReferredVisitTrigger(service: any, accountId: string, appointmentId: string, origin: string): Promise<number> {
  const event = 'referral.visit_completed'
  try {
    const rules = await rulesForRaisedEvent(service, accountId, event)
    if (!rules.length) return 0
    // Read here rather than taken from the caller: only a visit of this
    // account that really is completed, and its patient as the record says.
    const { data: visit } = await service.from('appointments').select('id, patient_id').eq('id', appointmentId).eq('account_id', accountId).eq('status', 'completed').is('deleted_at', null).maybeSingle()
    if (!visit?.patient_id) return 0
    const { data: referred } = await service.from('patients').select('id, first_name, referred_by_patient_id').eq('id', visit.patient_id).eq('account_id', accountId).maybeSingle()
    const referrerId = referred?.referred_by_patient_id as string | null | undefined
    if (!referred || !referrerId || referrerId === referred.id) return 0
    const { data: referrer } = await service.from('patients').select(PATIENT_FOR_RULE_COLUMNS).eq('id', referrerId).eq('account_id', accountId).maybeSingle()
    if (!referrer) return 0
    let fired = 0
    for (const rule of rules) {
      if (!(await ruleFiltersMatch(service, referred.id, rule.filters as AutomationFilters, visit.id))) continue
      const { error: claimError } = await service.from('automation_rule_sends').insert({ rule_id: rule.id, appointment_id: visit.id })
      if (claimError) continue
      await dispatchPatientRule(service, service, accountId, rule.id, referrer, origin, undefined, { triggerEvent: event, patientId: referrer.id }, { referredFirstName: String(referred.first_name ?? '').trim() || undefined })
      fired += 1
    }
    return fired
  } catch (err) {
    console.error(`[automations] ${event} failed to fire:`, (err as Error)?.message ?? err)
    return 0
  }
}

/**
 * "Reserva una cita" (appointment.booked) for a booking nobody at the clinic
 * made: the public booking page, the patient app, the public API, the AI
 * receptionist.
 *
 * The calendar raises the event from the browser (/api/automations/fire) right
 * after the desk saves a visit, and until this existed nothing else did -- so
 * an automation on "Reserva una cita" only ever reached patients the desk had
 * booked. A clinic's "Bienvenida a primera visita" (the health form, the
 * address, what to bring) went to every first visit made by phone and to none
 * made online, and nothing said so.
 *
 * Called right after the caller took the booking's automatic-confirmation
 * claim (claimAutomaticConfirmation), which every one of those doors takes
 * exactly once per booking -- that claim is what keeps a page's retry and the
 * reminders cron's catch-up from firing it twice.
 *
 * Best-effort, like fire.post.ts: the booking already stands.
 */
export async function fireBookedWithoutStaff(service: any, accountId: string, appointmentId: string, origin: string): Promise<number> {
  try {
    const { data: appt } = await service
      .from('appointments')
      .select('patient_id, status')
      .eq('id', appointmentId)
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .maybeSingle()
    if (!appt?.patient_id || appt.status !== 'booked') return 0
    // Runs already in flight hear it too, as from the calendar: a drip
    // waiting until they book, or one that stops when they do.
    await automationEvent(service, accountId, { patientId: appt.patient_id }, 'appointment.booked', origin)
    return await firePatientTrigger(service, accountId, appt.patient_id, 'appointment.booked', origin, { appointmentId })
  } catch (err) {
    console.error('[automations] appointment.booked (no staff) failed to fire:', appointmentId, (err as Error)?.message ?? err)
    return 0
  }
}
