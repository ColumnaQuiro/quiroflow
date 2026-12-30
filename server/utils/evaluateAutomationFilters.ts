import { eventConditions } from '~/utils/audienceRules'
import { carePlanOverdueDays } from '~/utils/carePlanOverdue'
import { ageMatches, visitNumberMatches, type VisitNumberFilter } from '~/utils/automationTrigger'
import { answeredAReminderAmong } from '~/server/utils/reminderAnswers'
import { asAudienceRefs, audienceFilterMatches, needsAudienceMembership, needsVisitHistory, newestAt, noWhatsAppSentMatches, visitHistoryMatches, visitTypeIdsOf } from '~/utils/automationAudience'
// automation_rules.filters narrows a trigger down to a specific audience --
// e.g. "only when the appointment type is Primera visita, and only the
// first time it's ever completed for this patient" -- mirroring the
// audience rules PracticeHub's Connect campaigns used, which the fire
// endpoint and the birthday cron task both need to evaluate the same way
// before running a rule's actions.
export interface AutomationFilters {
  /** Conditions on the patient (utils/audienceRules.ts), answered by audience_rule_ids for this one patient. */
  rules?: unknown
  // appointment_type_id (singular) is the legacy shape, still read from rules
  // saved before multi-select existed -- appointment_type_ids (plural) is
  // what the UI writes now. A rule matches if the appointment's type is *any*
  // of these (OR) -- an appointment only ever has one type, so requiring it
  // to match several at once (AND) could never fire.
  appointment_type_id?: string
  appointment_type_ids?: string[]
  // "Tipo de visita", for a group of patients, which has no appointment in
  // scope for appointment_type_ids to be asked of: at least one completed
  // visit of any of these types. With it, the visit-history filters below
  // (counts and last visit) look at visits of these types only.
  visit_type_ids?: string[]
  total_visits?: number
  no_prior_appointments?: boolean
  has_future_appointment?: boolean
  // Same OR-across-one-dimension reasoning as appointment_type_ids -- an
  // appointment only has one practitioner.
  practitioner_ids?: string[]
  // Substring match (case-insensitive) against any one of patients.tags --
  // mirrors the same "contains" semantics recalls.vue's own tag filter
  // already uses, since patients.tags holds messy migrated compound values
  // (e.g. "1x10|No contactar") rather than a clean tag taxonomy an exact
  // multi-select could work against.
  tag_contains?: string
  // "Any balance / Owing / In credit" -- 'debit' means the patient has an
  // unpaid invoice (outstanding_cents > 0, see utils/owing.ts), 'credit' that
  // they're in credit (balance_cents > 0).
  //
  // Read from patient_live_balances, the same view recalls.vue filters on, not
  // from patients.balance_cents. That column is written once at PracticeHub
  // import time and never kept in sync, so it drifts the moment a patient has
  // any invoice, payment or credit activity of their own -- which is what 0094
  // created the view to fix. It corrected every UI surface and missed this one,
  // so the filter claiming to mirror recalls.vue was reading different numbers
  // from it and quietly disagreeing.
  //
  // It matters more here than on a screen: a stale figure on the patients list
  // is a wrong number someone can see, but a stale figure here decides who an
  // automation contacts. One patient is settled at 0 and the import wanted to
  // write -16 EUR against them, which is "owes money" by this convention and
  // enough to put them in a chasing automation for a debt they do not have.
  balance?: 'debit' | 'credit'
  // true alone means "has any active membership"; paired with membership_ids
  // it means "has an active membership in one of these specific plans".
  membership_active?: boolean
  membership_ids?: string[]
  // Added with the Automations screen, for scheduled segments ("patients who
  // have not been in for six months"). Both are read only when present, so a
  // rule saved before they existed matches exactly as it did.
  //
  // At least one completed visit, and the most recent one longer ago than
  // this many days. Somebody who has never completed a visit is not "lapsed".
  last_visit_before_days?: number
  // The other edge of a band: at least one completed visit, the most recent
  // at most this many days ago. With last_visit_before_days this says "90 to
  // 180 days", which a recall needs to tell the 3-month band from the 2-year
  // one. Both edges are read by utils/automationAudience.ts, which
  // segmentAudience shares, so the live count and the enrolment agree.
  last_visit_within_days?: number
  // Completed visits, as a range rather than total_visits's exact count:
  // "one visit only" (second-visit recall) against "two or more" (maintenance).
  min_visits?: number
  max_visits?: number
  // No outbound WhatsApp to this patient in this many days, from anyone -- a
  // person in the Inbox or Recalls, or another automation. Keeps two recall
  // rules, or a rule and the front desk, from writing to the same person in
  // the same fortnight.
  no_whatsapp_sent_days?: number
  // Behind on their care plan by at least this many days: an unfinished
  // latest plan, nothing booked, the next visit overdue by its cadence -- the
  // Care Plan Alerts page's rule (utils/carePlanOverdue.ts restates it,
  // because that page's view answers only for a signed-in member).
  care_plan_overdue_days?: number
  // The patient's own location (patients.clinic_id), any of these.
  clinic_ids?: string[]
  // In one of these lists or segments (any of), and in none of the others,
  // when the trigger fires: "after a first visit, only for the Corporate
  // list". AudienceRefs ({ kind, id }), read by utils/automationAudience.ts.
  // A segment is its snapshot (refreshed every 15 minutes and on save), the
  // same membership a group send and "enters a list or segment" read.
  in_audiences?: { kind: 'list' | 'segment'; id: string }[]
  not_in_audiences?: { kind: 'list' | 'segment'; id: string }[]

  // ---- Added with the trigger atoms (utils/automationTrigger.ts): what the
  // old timed triggers decided by themselves, and more the clinic can ask.
  //
  // The appointment's status, any of these. A timed appointment moment's
  // check reads it in its query too (server/utils/automationAtomRules.ts).
  appointment_statuses?: string[]
  // How it was booked (appointments.source), any of these.
  appointment_sources?: string[]
  // The appointment's own location (appointments.clinic_id), any of these.
  appointment_clinic_ids?: string[]
  // The patient has not answered a reminder for this appointment --
  // confirmed, or asked to change it -- so a second reminder does not ask
  // again (the old skip_if_answered). Only an answer to a REMINDER counts.
  reminder_unanswered?: boolean
  // The patient confirmed this appointment (appointments.confirmation_status
  // = 'confirmed'): Yes to any message, in the app, or a paid deposit. Unlike
  // reminder_unanswered, a confirmation given at booking counts too. Moving
  // the visit clears it, so a moved visit does not match until confirmed again.
  appointment_confirmed?: boolean
  // Which completed visit of theirs this appointment is: the first, and/or
  // every Nth (the old satisfaction trigger's rule).
  visit_number?: VisitNumberFilter
  // Not asked "how did we do?" in this many days, by any automation.
  not_rated_days?: number
  // Read by the invoice check (server/utils/invoiceReminders.ts): only
  // invoices still owed. Not a patient filter.
  invoice_unpaid?: boolean
  // Has any of these patient types.
  patient_type_ids?: string[]
  // Age in whole years, from the date of birth; either edge may be absent.
  age_min?: number
  age_max?: number
  // Has an email address / a phone number on the record.
  has_email?: boolean
  has_phone?: boolean
  // Accepted marketing by any of these channels (patients.marketing_channels).
  marketing_channels_any?: string[]
  // Their latest care plan: running, finished (every visit of it had), or none at all.
  care_plan_state?: 'active' | 'finished' | 'none'
  // Has (or has not) a bono with sessions left.
  bono_active?: boolean
  // Only read by hours-before-cron.post.ts to pick its scan window -- not a
  // patient-targeting filter, so ruleFiltersMatch below never looks at it.
  hours_before?: number
  // Also only read by hours-before-cron.post.ts: whether to pass over a visit
  // the patient has already answered -- confirmed, or asked to change -- so a
  // second reminder (3 days, then 24 hours) does not ask again what the first
  // one already got an answer to. On unless set to false: off is for an
  // automation on this trigger that is not a reminder (a form to fill in
  // before the visit, say), which everyone should still get.
  skip_if_answered?: boolean
  // Only read by review-request-cron.post.ts to pick its scan window, same
  // reasoning as hours_before -- how many days after a completed appointment
  // the review-request campaign fires.
  days_after?: number
  // Only read by the invoice.overdue reminders (server/utils/
  // invoiceReminders.ts): how many days after the invoice was raised.
  days_overdue?: number
}

/**
 * A visit the desk is about to book, asked about before it exists: which
 * "Reserva una cita" automations it would start (booked-preview.post.ts, the
 * line under "Enviar confirmación"). Stands in for the appointment row every
 * appointment filter below would otherwise read by id, so the preview and the
 * real send are decided by the same code.
 */
export interface DraftAppointment {
  appointment_type_id: string | null
  practitioner_id: string | null
  clinic_id: string | null
  starts_at: string
  status: string
  source: string
}

export async function ruleFiltersMatch(
  supabase: any,
  patientId: string,
  filters: AutomationFilters | null | undefined,
  appointmentId?: string,
  draft?: DraftAppointment,
): Promise<boolean> {
  if (!filters || Object.keys(filters).length === 0) return true

  const typeIds = filters.appointment_type_ids?.length ? filters.appointment_type_ids : filters.appointment_type_id ? [filters.appointment_type_id] : null
  const practitionerIds = filters.practitioner_ids?.length ? filters.practitioner_ids : null
  if (typeIds || practitionerIds) {
    if (!appointmentId && !draft) return false
    const appt = draft ?? (await supabase.from('appointments').select('appointment_type_id, practitioner_id').eq('id', appointmentId).maybeSingle()).data
    if (!appt) return false
    if (typeIds && !typeIds.includes(appt.appointment_type_id)) return false
    if (practitionerIds && !practitionerIds.includes(appt.practitioner_id)) return false
  }

  // The visit-history filters, from one read of the patient's completed
  // visits: the count (of the chosen types, when a trigger names any -- a
  // segment never does) and the most recent of them all. "Tipo de visita"
  // (visit_type_ids) narrows that history itself, count and last visit alike;
  // segmentAudience reads it the same way, so the count and the cron agree.
  if (needsVisitHistory(filters)) {
    const visitTypeIds = visitTypeIdsOf(filters)
    let query = supabase.from('appointments').select('starts_at, appointment_type_id').eq('patient_id', patientId).eq('status', 'completed').is('deleted_at', null)
    if (visitTypeIds) query = query.in('appointment_type_id', visitTypeIds)
    const { data: completed } = await query
    const visits: { starts_at: string; appointment_type_id: string | null }[] = completed ?? []
    const count = typeIds ? visits.filter((v) => v.appointment_type_id && typeIds.includes(v.appointment_type_id)).length : visits.length
    const lastVisitAt = newestAt(visits.map((v) => ({ at: v.starts_at })))
    if (!visitHistoryMatches(filters, count, lastVisitAt, Date.now())) return false
  }

  if (typeof filters.no_whatsapp_sent_days === 'number' && filters.no_whatsapp_sent_days > 0) {
    const { data: sent } = await supabase
      .from('whatsapp_messages')
      .select('created_at')
      .eq('patient_id', patientId)
      .eq('direction', 'outbound')
      .neq('status', 'would_send')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!noWhatsAppSentMatches(filters.no_whatsapp_sent_days, newestAt([{ at: sent?.created_at }]), Date.now())) return false
  }

  if (filters.no_prior_appointments) {
    let query = supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('patient_id', patientId).is('deleted_at', null)
    if (appointmentId) query = query.neq('id', appointmentId)
    const { count } = await query
    if ((count ?? 0) > 0) return false
  }

  if (filters.has_future_appointment !== undefined) {
    const { count } = await supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('patient_id', patientId)
      .eq('status', 'booked')
      // A deleted appointment keeps status 'booked'; it is not a future visit.
      .is('deleted_at', null)
      .gt('starts_at', new Date().toISOString())
    // The draft is a booked visit too, once it is saved -- which is when the
    // real send asks.
    const hasFuture = (count ?? 0) > 0 || (!!draft && new Date(draft.starts_at).getTime() > Date.now())
    if (hasFuture !== filters.has_future_appointment) return false
  }

  if (filters.tag_contains) {
    const { data: patient } = await supabase.from('patients').select('tags').eq('id', patientId).maybeSingle()
    const needle = filters.tag_contains.toLowerCase()
    const tags: string[] = patient?.tags ?? []
    if (!tags.some((tag) => tag.toLowerCase().includes(needle))) return false
  }

  if (filters.balance) {
    // 'debit' asks the invoices, not the balance (utils/owing.ts): a family
    // bono's beneficiary has a negative balance and owes nothing, because the
    // money that paid their visits sits on the relative's row. Chasing them
    // for it is the one thing this filter must not do.
    const { data: live } = await supabase.from('patient_live_balances').select('balance_cents, outstanding_cents').eq('patient_id', patientId).maybeSingle()
    const balanceCents = live?.balance_cents ?? 0
    if (filters.balance === 'debit' && !((live?.outstanding_cents ?? 0) > 0)) return false
    if (filters.balance === 'credit' && !(balanceCents > 0)) return false
  }

  if (typeof filters.care_plan_overdue_days === 'number') {
    const [{ data: plans }, { data: visits }] = await Promise.all([
      supabase.from('care_plans').select('created_at, started_at, total_visits, frequency_value, frequency_unit, visits_per_period, ended_at').eq('patient_id', patientId),
      supabase.from('appointments').select('starts_at, status').eq('patient_id', patientId).is('deleted_at', null),
    ])
    const overdue = carePlanOverdueDays(plans ?? [], visits ?? [], new Date())
    if (overdue === null || overdue < Math.max(1, filters.care_plan_overdue_days)) return false
  }

  if (filters.clinic_ids?.length) {
    const { data: row } = await supabase.from('patients').select('clinic_id').eq('id', patientId).maybeSingle()
    if (!row?.clinic_id || !filters.clinic_ids.includes(row.clinic_id)) return false
  }

  if (needsAudienceMembership(filters)) {
    const refs = [...asAudienceRefs(filters.in_audiences), ...asAudienceRefs(filters.not_in_audiences)]
    const listIds = refs.filter((r) => r.kind === 'list').map((r) => r.id)
    const segmentIds = refs.filter((r) => r.kind === 'segment').map((r) => r.id)
    // A failed read is not "in none of them": the rule does not fire for
    // this patient, rather than sending to someone it was meant to leave out
    // (and not thrown, which would take the other rules on this event with it).
    const [lists, segments] = await Promise.all([
      listIds.length ? supabase.from('patient_list_members').select('list_id').eq('patient_id', patientId).in('list_id', listIds) : { data: [], error: null },
      segmentIds.length
        ? supabase.from('patient_segment_members').select('segment_id').eq('patient_id', patientId).in('segment_id', segmentIds).is('left_at', null)
        : { data: [], error: null },
    ])
    if (lists.error || segments.error) {
      console.error('[automations] audience filter could not be read:', (lists.error ?? segments.error)?.message)
      return false
    }
    const memberOf = new Set<string>([
      ...((lists.data ?? []) as { list_id: string }[]).map((r) => `list:${r.list_id}`),
      ...((segments.data ?? []) as { segment_id: string }[]).map((r) => `segment:${r.segment_id}`),
    ])
    if (!audienceFilterMatches(filters, memberOf)) return false
  }

  if (!(await atomFiltersMatch(supabase, patientId, filters, appointmentId, draft))) return false

  if (filters.membership_active || filters.membership_ids?.length) {
    let query = supabase.from('patient_memberships').select('id', { count: 'exact', head: true }).eq('patient_id', patientId).eq('status', 'active')
    if (filters.membership_ids?.length) query = query.in('membership_id', filters.membership_ids)
    const { count } = await query
    if ((count ?? 0) === 0) return false
  }


  // The conditions on the patient (the same editor and evaluator as a group
  // send), asked last: one query whatever they say. A failed read matches
  // nobody -- a message held back is recoverable, one sent is not.
  const rules = eventConditions(filters.rules)
  if (rules) {
    const { data: who } = await supabase.from('patients').select('account_id').eq('id', patientId).maybeSingle()
    if (!who) return false
    const { data: hit, error } = await supabase.rpc('audience_rule_ids', { p_account: who.account_id, p_rules: rules, p_patient: patientId })
    if (error) {
      console.error('[automations] "only if" conditions could not be read', error.message)
      return false
    }
    if (!(hit ?? []).length) return false
  }
  return true
}

/** The filters the trigger atoms added. */
async function atomFiltersMatch(supabase: any, patientId: string, filters: AutomationFilters, appointmentId?: string, draft?: DraftAppointment): Promise<boolean> {
  const statuses = filters.appointment_statuses?.length ? filters.appointment_statuses : null
  const sources = filters.appointment_sources?.length ? filters.appointment_sources : null
  const apptClinics = filters.appointment_clinic_ids?.length ? filters.appointment_clinic_ids : null
  const vn = filters.visit_number && typeof filters.visit_number === 'object' ? filters.visit_number : null
  if (statuses || sources || apptClinics || filters.reminder_unanswered === true || filters.appointment_confirmed === true || vn) {
    // Each of these is about the appointment the moment brought: without one, nothing matches.
    if (!appointmentId && !draft) return false
    const appt = draft
      ? { id: null, ...draft }
      : (
          await supabase
            .from('appointments')
            .select('id, status, source, clinic_id, starts_at, confirmation_status, confirmation_answered_at, reminder_sent_at')
            .eq('id', appointmentId)
            .maybeSingle()
        ).data
    if (!appt) return false
    if (statuses && !statuses.includes(appt.status)) return false
    if (sources && !sources.includes(appt.source ?? 'staff')) return false
    if (apptClinics && (!appt.clinic_id || !apptClinics.includes(appt.clinic_id))) return false
    // A visit not booked yet has had no reminder to answer.
    if (filters.reminder_unanswered === true && appt.id && (await answeredAReminderAmong(supabase, [appt])).has(appt.id)) return false
    // A visit not booked yet has not been confirmed either.
    if (filters.appointment_confirmed === true && appt.confirmation_status !== 'confirmed') return false
    if (vn) {
      // Their completed visits up to and including this one.
      const { count } = await supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('patient_id', patientId)
        .eq('status', 'completed')
        .is('deleted_at', null)
        .lte('starts_at', appt.starts_at)
      if (!visitNumberMatches(vn, count ?? 0)) return false
    }
  }

  if (typeof filters.not_rated_days === 'number' && filters.not_rated_days > 0) {
    const since = new Date(Date.now() - filters.not_rated_days * 86_400_000).toISOString()
    const { data: asked, error } = await supabase.from('satisfaction_surveys').select('id, appointments!inner(patient_id)').eq('appointments.patient_id', patientId).gte('sent_at', since).limit(1)
    // Unreadable is not "never asked": a person is not asked twice on a guess.
    if (error || (asked ?? []).length > 0) return false
  }

  if (filters.patient_type_ids?.length) {
    const { data: types } = await supabase.from('patient_type_members').select('type_id').eq('patient_id', patientId)
    if (!((types ?? []) as { type_id: string }[]).some((x) => filters.patient_type_ids!.includes(x.type_id))) return false
  }

  const needsPatient =
    filters.age_min !== undefined || filters.age_max !== undefined || filters.has_email !== undefined || filters.has_phone !== undefined || !!filters.marketing_channels_any?.length
  if (needsPatient) {
    const { data: p } = await supabase.from('patients').select('date_of_birth, email, has_phone, marketing_channels').eq('id', patientId).maybeSingle()
    if (!p) return false
    if ((filters.age_min !== undefined || filters.age_max !== undefined) && !ageMatches(p.date_of_birth, filters.age_min, filters.age_max, new Date())) return false
    if (filters.has_email !== undefined && !!String(p.email ?? '').trim() !== filters.has_email) return false
    // The phone lives in patient_contact_numbers; has_phone is kept from it by a
    // trigger (0061). This used to read patients.phone, which 0007 dropped:
    // the select failed and age, contact and consent filters never matched.
    if (filters.has_phone !== undefined && !!p.has_phone !== filters.has_phone) return false
    if (filters.marketing_channels_any?.length && !((p.marketing_channels ?? []) as string[]).some((c) => filters.marketing_channels_any!.includes(c))) return false
  }

  if (filters.care_plan_state) {
    const { data: plan } = await supabase.from('care_plans').select('started_at, total_visits, ended_at').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(1).maybeSingle()
    let state: 'active' | 'finished' | 'none' = 'none'
    if (plan) {
      state = 'active'
      // Closed (they left it) is finished, whatever was done.
      if (plan.ended_at) state = 'finished'
      else if (plan.total_visits) {
        // Finished: as many completed visits since it started as the plan has.
        const { count } = await supabase
          .from('appointments')
          .select('id', { count: 'exact', head: true })
          .eq('patient_id', patientId)
          .is('deleted_at', null)
          .eq('status', 'completed')
          .gte('starts_at', `${plan.started_at}T00:00:00Z`)
        if ((count ?? 0) >= plan.total_visits) state = 'finished'
      }
    }
    if (state !== filters.care_plan_state) return false
  }

  if (typeof filters.bono_active === 'boolean') {
    const { data: bonos } = await supabase.from('package_purchases').select('sessions_total, sessions_used, is_closed').eq('patient_id', patientId)
    const has = ((bonos ?? []) as { sessions_total: number; sessions_used: number; is_closed: boolean | null }[]).some((x) => !x.is_closed && x.sessions_used < x.sessions_total)
    if (has !== filters.bono_active) return false
  }
  return true
}
