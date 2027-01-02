import type { AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { carePlanOverdueDays, type OverduePlan, type OverdueVisit } from '~/utils/carePlanOverdue'
import { needsVisitHistory, noWhatsAppSentMatches, recallParked, respectsRecallQueue, visitHistoryMatches, visitTypeIdsOf, type AudienceRef, type RecallQueueState } from '~/utils/automationAudience'
import { localParts } from '~/utils/automationTiming'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { namedRecipients } from '~/server/utils/audienceMembers'
import { audienceRuleIds } from '~/server/utils/audienceRuleIds'
import { reachChannel, type AudienceChannel } from '~/utils/automationAudienceList'
import { rulesRespectRecallQueue, segmentConditions, type AudienceRules } from '~/utils/audienceRules'

// Who a segment matches today -- the live "143 patients match today" under the
// segment trigger, and the count in the activation dialog.
//
// It has to agree with the enrolment the cron does (enrolDueSegments in
// automationEngine.ts). Both now ask the one SQL evaluator, audience_rule_ids,
// for every filter that has a condition (utils/audienceRules.ts); the tests
// below are the fallback for a rule with a filter that has none yet. Before,
// the enrolment checked ruleFiltersMatch per patient. That path asks one query per patient per filter, which is fine
// once a week in the background and far too slow to answer while someone
// edits a filter, so this answers the same question in bulk: a handful of
// account-wide reads, then the same tests in memory. growth-automation-
// segments.cy.ts checks the two agree.

const DAY = 24 * 3600 * 1000

async function allRows<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

interface PatientRow extends RecallQueueState {
  id: string
  clinic_id: string | null
  tags: string[] | null
  is_minor: boolean
  do_not_contact: boolean
  marketing_channels: string[] | null
  has_phone: boolean | null
  email: string | null
}

/** The patient columns withoutParkedRecalls reads. */
export const RECALL_QUEUE_COLUMNS = 'recall_status, recall_snoozed_until, recall_dismissed_at'

/**
 * `candidates` without whoever the Recalls queue has parked (recallParked):
 * snoozed with Posponer or a "Más adelante" reply, or dismissed with
 * Descartar and not seen since. A weekly recall rule that ignored them wrote
 * to the patient staff had just set aside -- the one who moved away, the one
 * who asked for after the summer. enrolDueSegments and segmentAudience both
 * call this, so the count and the enrolment leave out the same people.
 *
 * `today` is the clinic's date. Visits are read only for the dismissed, who
 * are few, and only those up to now: the view the queue reads takes its last
 * visit across the future too, but anyone booked ahead is not in its queue
 * at all, so "came back" means a visit that has happened.
 */
export async function withoutParkedRecalls<T extends RecallQueueState & { id: string }>(service: any, accountId: string, candidates: T[], today: string): Promise<T[]> {
  const dismissed = candidates.filter((p) => p.recall_status === 'dismissed' && p.recall_dismissed_at).map((p) => p.id)
  const lastAttended = new Map<string, number>()
  const nowIso = new Date().toISOString()
  for (let i = 0; i < dismissed.length; i += 200) {
    const chunk = dismissed.slice(i, i + 200)
    const visits = await allRows<{ patient_id: string; starts_at: string }>((from, to) =>
      service
        .from('appointments')
        .select('patient_id, starts_at')
        .eq('account_id', accountId)
        .in('patient_id', chunk)
        .not('status', 'in', '(cancelled,no_show)')
        .is('deleted_at', null)
        .lte('starts_at', nowIso)
        .order('id')
        .range(from, to),
    )
    for (const v of visits) {
      const at = new Date(v.starts_at).getTime()
      if (at > (lastAttended.get(v.patient_id) ?? 0)) lastAttended.set(v.patient_id, at)
    }
  }
  return candidates.filter((p) => !recallParked(p, lastAttended.get(p.id) ?? null, today))
}

export interface SegmentAudience {
  ids: string[]
  /** Of those, how many accepted each marketing channel. */
  whatsapp: number
  email: number
  /**
   * Of those, how many a message really gets to on each channel: they have the
   * details for it and, for marketing, accepted it. `any` is either of the two.
   */
  reach: { whatsapp: number; email: number; any: number }
  /**
   * Asked for with `withLeftOut`: whoever the filters (or the list) match
   * but the send's own gates keep out, and which gate. The audience tools
   * show them as "left out" beside the list.
   */
  leftOut?: { id: string; reason: AudienceGateReason }[]
}

/** Why the send's gates keep someone out who the filters match. */
export type AudienceGateReason = 'do_not_contact' | 'minor' | 'not_consented'

/**
 * The enrolment's own gate: nobody who cannot be contacted, and for a
 * marketing rule nobody with no marketing channel at all. Null when they pass.
 * Do-not-contact is named first: it is what a person asked for, and it holds
 * whatever else is true of them.
 */
export function audienceGateReason(p: { is_minor: boolean; do_not_contact: boolean; marketing_channels: string[] | null }, isMarketing: boolean): AudienceGateReason | null {
  if (p.do_not_contact) return 'do_not_contact'
  if (p.is_minor) return 'minor'
  if (isMarketing && !(p.marketing_channels ?? []).length) return 'not_consented'
  return null
}

export async function segmentAudience(
  service: any,
  accountId: string,
  filters: AutomationFilters | null | undefined,
  isMarketing: boolean,
  saved?: { audience?: AudienceRef | null; exclude?: AudienceRef[]; patient_ids?: string[]; rules?: AudienceRules | null } | null,
  opts?: { withLeftOut?: boolean },
): Promise<SegmentAudience> {
  const f = filters ?? {}
  const patients = await allRows<PatientRow>((from, to) =>
    // Archived patients are not an audience: archiving says it stops
    // reminders. enrolDueSegments leaves them out the same way.
    service
      .from('patients')
      .select(`id, clinic_id, tags, is_minor, do_not_contact, marketing_channels, has_phone, email, ${RECALL_QUEUE_COLUMNS}`)
      .eq('account_id', accountId)
      .neq('status', 'inactive')
      .order('id')
      .range(from, to),
  )
  // The enrolment's own gate (audienceGateReason). Asked who it leaves out,
  // the gate is applied last instead of first: every test below is a
  // per-patient predicate, so the order changes nothing about who passes,
  // and the ones it stops have been through the same filters.
  const withLeftOut = opts?.withLeftOut === true
  let candidates = withLeftOut ? patients : patients.filter((p) => !audienceGateReason(p, isMarketing))
  const finish = (matched: PatientRow[]): SegmentAudience => {
    if (!withLeftOut) return audienceTotals(matched, isMarketing)
    const pass: PatientRow[] = []
    const leftOut: { id: string; reason: AudienceGateReason }[] = []
    for (const p of matched) {
      const reason = audienceGateReason(p, isMarketing)
      if (reason) leftOut.push({ id: p.id, reason })
      else pass.push(p)
    }
    return { ...audienceTotals(pass, isMarketing), leftOut }
  }

  // A saved list or segment, as enrolDueSegments takes it: its members within
  // the same gates, and no filters asked.
  const members = await namedRecipients(service, saved)
  if (members) {
    candidates = candidates.filter((p) => members.has(p.id))
    return finish(candidates)
  }

  const typeIds = f.appointment_type_ids?.length ? f.appointment_type_ids : f.appointment_type_id ? [f.appointment_type_id] : null
  // A segment has no appointment in scope, so ruleFiltersMatch answers "no"
  // to an appointment-type or practitioner filter for everyone.
  if (typeIds || f.practitioner_ids?.length) candidates = []

  // The conditions: the segment's own once the editor wrote them, else its
  // filters converted (segmentConditions). A filter with no condition yet
  // falls through to the tests below rather than being dropped.
  const converted = segmentConditions({ filters: f, rules: saved?.rules })

  if (candidates.length && (converted.unconverted.length ? respectsRecallQueue(f, isMarketing) : rulesRespectRecallQueue(converted.rules, isMarketing))) {
    const { data: clinic } = await service.from('clinics').select('timezone').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle()
    candidates = await withoutParkedRecalls(service, accountId, candidates, localParts(new Date(), clinic?.timezone || DEFAULT_CLINIC_TIMEZONE).date)
  }

  // Answered by the one SQL evaluator (audience_rule_ids) the enrolment uses too.
  if (converted.unconverted.length === 0) {
    // Through finish(), as every other way out: asked for who is left out, the
    // gate applies last and they are listed with the reason.
    if (!candidates.length) return finish(candidates)
    const ids = await audienceRuleIds(service, accountId, converted.rules)
    return finish(candidates.filter((p) => ids.has(p.id)))
  }

  if (candidates.length && needsVisitHistory(f)) {
    // "Tipo de visita" narrows the history to those types, as ruleFiltersMatch does.
    const visitTypeIds = visitTypeIdsOf(f)
    const completed = await allRows<{ patient_id: string; starts_at: string }>((from, to) => {
      let query = service.from('appointments').select('patient_id, starts_at').eq('account_id', accountId).eq('status', 'completed').is('deleted_at', null)
      if (visitTypeIds) query = query.in('appointment_type_id', visitTypeIds)
      return query.order('id').range(from, to)
    })
    const count = new Map<string, number>()
    const last = new Map<string, number>()
    for (const a of completed) {
      count.set(a.patient_id, (count.get(a.patient_id) ?? 0) + 1)
      const at = new Date(a.starts_at).getTime()
      if (at > (last.get(a.patient_id) ?? 0)) last.set(a.patient_id, at)
    }
    const now = Date.now()
    candidates = candidates.filter((p) => visitHistoryMatches(f, count.get(p.id) ?? 0, last.get(p.id) ?? null, now))
  }

  if (candidates.length && typeof f.no_whatsapp_sent_days === 'number' && f.no_whatsapp_sent_days > 0) {
    // Only rows inside the window matter: anyone with none is clear.
    const since = new Date(Date.now() - f.no_whatsapp_sent_days * DAY).toISOString()
    const sent = await allRows<{ patient_id: string | null; created_at: string }>((from, to) =>
      service.from('whatsapp_messages').select('patient_id, created_at').eq('account_id', accountId).eq('direction', 'outbound').neq('status', 'would_send').gte('created_at', since).order('id').range(from, to),
    )
    const lastSent = new Map<string, number>()
    for (const m of sent) {
      if (!m.patient_id) continue
      const at = new Date(m.created_at).getTime()
      if (at > (lastSent.get(m.patient_id) ?? 0)) lastSent.set(m.patient_id, at)
    }
    const now = Date.now()
    candidates = candidates.filter((p) => noWhatsAppSentMatches(f.no_whatsapp_sent_days, lastSent.get(p.id) ?? null, now))
  }

  if (candidates.length && f.no_prior_appointments) {
    const any = await allRows<{ patient_id: string }>((from, to) =>
      service.from('appointments').select('patient_id').eq('account_id', accountId).is('deleted_at', null).order('id').range(from, to),
    )
    const seen = new Set(any.map((a) => a.patient_id))
    candidates = candidates.filter((p) => !seen.has(p.id))
  }

  if (candidates.length && f.has_future_appointment !== undefined) {
    const future = await allRows<{ patient_id: string }>((from, to) =>
      service.from('appointments').select('patient_id').eq('account_id', accountId).eq('status', 'booked').is('deleted_at', null).gt('starts_at', new Date().toISOString()).order('id').range(from, to),
    )
    const has = new Set(future.map((a) => a.patient_id))
    candidates = candidates.filter((p) => has.has(p.id) === f.has_future_appointment)
  }

  if (candidates.length && typeof f.care_plan_overdue_days === 'number') {
    const min = Math.max(1, f.care_plan_overdue_days)
    const plans = await allRows<OverduePlan & { patient_id: string }>((from, to) =>
      service.from('care_plans').select('patient_id, created_at, started_at, total_visits, frequency_value, frequency_unit, visits_per_period, ended_at').eq('account_id', accountId).order('id').range(from, to),
    )
    const plansBy = new Map<string, OverduePlan[]>()
    for (const p of plans) plansBy.set(p.patient_id, [...(plansBy.get(p.patient_id) ?? []), p])
    candidates = candidates.filter((p) => plansBy.has(p.id))
    if (candidates.length) {
      // Only those with a plan, in chunks short enough for one URL each.
      const ids = candidates.map((p) => p.id)
      const visits: (OverdueVisit & { patient_id: string })[] = []
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200)
        visits.push(...(await allRows<OverdueVisit & { patient_id: string }>((from, to) =>
          service.from('appointments').select('patient_id, starts_at, status').eq('account_id', accountId).is('deleted_at', null).in('patient_id', chunk).order('id').range(from, to),
        )))
      }
      const visitsBy = new Map<string, OverdueVisit[]>()
      for (const v of visits) visitsBy.set(v.patient_id, [...(visitsBy.get(v.patient_id) ?? []), v])
      const now = new Date()
      candidates = candidates.filter((p) => {
        const days = carePlanOverdueDays(plansBy.get(p.id)!, visitsBy.get(p.id) ?? [], now)
        return days !== null && days >= min
      })
    }
  }

  if (candidates.length && f.tag_contains) {
    const needle = f.tag_contains.toLowerCase()
    candidates = candidates.filter((p) => (p.tags ?? []).some((tag) => tag.toLowerCase().includes(needle)))
  }

  if (candidates.length && f.balance) {
    const balances = await allRows<{ patient_id: string; balance_cents: number | null; outstanding_cents: number | null }>((from, to) =>
      service.from('patient_live_balances').select('patient_id, balance_cents, outstanding_cents').eq('account_id', accountId).order('patient_id').range(from, to),
    )
    const byId = new Map(balances.map((b) => [b.patient_id, b]))
    // Owing from the invoices, credit from the balance (utils/owing.ts), as
    // the patient list's own filter does: a family bono's beneficiary reads
    // negative and owes nothing.
    candidates = candidates.filter((p) => {
      const b = byId.get(p.id)
      return f.balance === 'debit' ? (b?.outstanding_cents ?? 0) > 0 : (b?.balance_cents ?? 0) > 0
    })
  }

  if (candidates.length && f.clinic_ids?.length) {
    candidates = candidates.filter((p) => p.clinic_id && f.clinic_ids!.includes(p.clinic_id))
  }

  if (candidates.length && (f.membership_active || f.membership_ids?.length)) {
    const memberships = await allRows<{ patient_id: string; membership_id: string | null }>((from, to) =>
      service.from('patient_memberships').select('patient_id, membership_id').eq('account_id', accountId).eq('status', 'active').order('id').range(from, to),
    )
    const ok = new Set(memberships.filter((m) => !f.membership_ids?.length || (m.membership_id && f.membership_ids.includes(m.membership_id))).map((m) => m.patient_id))
    candidates = candidates.filter((p) => ok.has(p.id))
  }

  return finish(candidates)
}

function audienceTotals(candidates: Pick<PatientRow, 'id' | 'marketing_channels' | 'has_phone' | 'email'>[], isMarketing: boolean): SegmentAudience {
  const reached = (channels: AudienceChannel[]) =>
    candidates.filter((p) => reachChannel({ hasPhone: !!p.has_phone, hasEmail: !!p.email?.trim(), marketing: p.marketing_channels }, { isMarketing, channels }) !== 'none').length
  return {
    reach: { whatsapp: reached(['whatsapp']), email: reached(['email']), any: reached(['whatsapp', 'email']) },
    ids: candidates.map((p) => p.id),
    whatsapp: candidates.filter((p) => (p.marketing_channels ?? []).includes('whatsapp')).length,
    email: candidates.filter((p) => (p.marketing_channels ?? []).includes('email')).length,
  }
}
