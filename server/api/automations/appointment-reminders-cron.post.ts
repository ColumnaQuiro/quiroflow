import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import {
  appointmentReminderDecision,
  clampReminderDays,
  effectiveReminderLead,
  followsOnFromAnother,
  lateReminderMinLeadHours,
  reminderCandidateRange,
  type ReminderCandidate,
} from '~/utils/appointmentReminderDue'
import { NOT_CHANGE_REQUESTED } from '~/utils/changeRequest'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'

// Same reasoning and auth pattern as birthday-cron.post.ts: reminders have no
// client action to fire from (nothing happens the day before an appointment
// except time passing), so a pg_cron job hits this on a schedule instead --
// the actual cron.schedule(...) registration needs this deployment's real
// URL/secret and, like birthday-cron's, is applied directly against the
// hosted project rather than tracked in a migration. Run every 15 minutes
// (appointment-reminders-15min).
//
// Which appointments are due, and why the rule is "from its send time on,
// once per appointment time" rather than a window, is in
// utils/appointmentReminderDue.ts. The clinic's setting is N days before at
// 10:00 its own time (accounts.appointment_reminder_days_before, read in the
// visit's clinic's time zone), so a clinic's reminders for a day all go out
// on the 10:00 tick; a patient's own appointment_reminder_hours_before, when
// set, is hours before their visit instead.
//
// Bookings made without staff whose confirmation nobody sent. The patient
// app books through create_patient_booking and calls nothing afterwards, so
// its bookings were never confirmed; the public page's own call may fail.
// Picked up here within a quarter of an hour. Not the last two minutes,
// which belong to the page's own call.
const CATCH_UP_MIN_AGE_MINUTES = 2
const CATCH_UP_MAX_AGE_MINUTES = 60
// The longest lead either setting allows (pages/settings/messages.vue, and
// the check on patients.appointment_reminder_hours_before).
const MAX_REMINDER_HOURS = 168
// Bounded rather than one-at-a-time so a tick with many due appointments
// across many accounts still finishes within the 15-minute schedule as the
// account base grows -- see server/utils/concurrency.ts for why this stays
// conservative instead of maxing out the shared send-provider rate limit.
const SEND_CONCURRENCY = 5

type CandidateRow = ReminderCandidate & {
  id: string
  account_id: string
  patient_id: string
  patients: { appointment_reminder_hours_before: number | null } | null
  accounts: { appointment_reminder_days_before: number | null } | null
  clinics: { timezone: string | null } | null
}

const CANDIDATE_COLUMNS =
  'id, account_id, patient_id, starts_at, created_at, confirmation_sent_at, reminder_claimed_at, rescheduled, patients!inner(appointment_reminder_hours_before), accounts!inner(appointment_reminder_enabled, appointment_reminder_days_before), clinics(timezone)'

export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const supabase = serverSupabaseServiceRole<Database>(event)

  const now = Date.now()
  const nowDate = new Date(now)

  // Confirmations first: a booking the patient app made a few minutes ago,
  // inside its reminder time, is confirmed here, and the reminder below then
  // sees that confirmation and does not repeat it.
  const { data: unconfirmed } = await supabase
    .from('appointments')
    .select('id, account_id, source')
    .in('source', ['online', 'api'])
    .eq('status', 'booked')
    // Deleted within the catch-up window: nothing to confirm any more.
    .is('deleted_at', null)
    .is('auto_confirmation_claimed_at', null)
    .is('confirmation_sent_at', null)
    .gte('created_at', new Date(now - CATCH_UP_MAX_AGE_MINUTES * 60 * 1000).toISOString())
    .lt('created_at', new Date(now - CATCH_UP_MIN_AGE_MINUTES * 60 * 1000).toISOString())
  const caughtUp = (unconfirmed ?? []) as { id: string; account_id: string; source: string }[]
  await mapWithConcurrency(caughtUp, SEND_CONCURRENCY, async (appt) => {
    if (!(await claimAutomaticConfirmation(supabase, appt.id))) return
    // The clinic's alert, for an online booking nothing has alerted about yet:
    // the patient app's, which go through no endpoint of ours, and any the
    // booking page's own request missed. Claimed separately, because
    // book.post.ts alerts without touching the confirmation claim.
    if (appt.source === 'online' && (await claimStaffAlert(supabase, appt.id))) {
      await notifyStaffOfOnlineBooking(supabase, appt.account_id, appt.id)
    }
    await sendAppointmentConfirmation(supabase, appt.account_id, appt.id)
    // And the clinic's automations on "Reserva una cita", which the page's
    // own call would have fired under the claim just taken here.
    await fireBookedWithoutStaff(supabase, appt.account_id, appt.id, getRequestURL(event).origin)
  })

  // Asked per reminder setting, not per account. It was one select of the
  // accounts -- which stops at PostgREST's 1,000-row cap without saying so,
  // so past a thousand clinics the rest were never reminded -- and then two
  // queries per account. Clinics share a handful of settings (1 day, 2...),
  // so this is a few queries whatever the number of clinics.
  const settings = new Set<number>()
  for (let from = 0; ; from += 1000) {
    const { data: page } = await supabase
      .from('accounts')
      .select('appointment_reminder_days_before')
      .eq('appointment_reminder_enabled', true)
      .order('id')
      .range(from, from + 999)
    for (const a of page ?? []) settings.add(clampReminderDays(a.appointment_reminder_days_before))
    if (!page || page.length < 1000) break
  }

  // Every page of unclaimed, upcoming appointments matching `filter`, at
  // clinics with reminders on.
  async function candidates(range: { from: Date; to: Date }, filter: (q: any) => any) {
    const rows: CandidateRow[] = []
    for (let from = 0; ; from += 1000) {
      const { data: page } = await filter(
        supabase
          .from('appointments')
          .select(CANDIDATE_COLUMNS)
          .eq('accounts.appointment_reminder_enabled', true)
          .eq('status', 'booked')
          // "Eliminar cita" sets deleted_at and leaves status 'booked', so
          // without this a deleted appointment still got its reminder.
          .is('deleted_at', null)
          .is('reminder_claimed_at', null)
          // "Quiere cambiar": they are not coming at this time. Left out
          // rather than claimed, so taking the mark off lets it go out.
          .or(NOT_CHANGE_REQUESTED)
          .gte('starts_at', range.from.toISOString())
          .lte('starts_at', range.to.toISOString()),
      )
        .order('id')
        .range(from, from + 999)
      rows.push(...((page ?? []) as unknown as CandidateRow[]))
      if (!page || page.length < 1000) break
    }
    return rows
  }

  const found = new Map<string, CandidateRow>()
  // Patients on the clinic's setting, a query per setting.
  // The range does not depend on the time zone (reminderCandidateRange).
  for (const daysBefore of settings) {
    const rows = await candidates(reminderCandidateRange({ days: daysBefore, timeZone: DEFAULT_CLINIC_TIMEZONE }, nowDate), (q) =>
      q.eq('accounts.appointment_reminder_days_before', daysBefore).is('patients.appointment_reminder_hours_before', null),
    )
    for (const row of rows) found.set(row.id, row)
  }
  // Patients with their own setting: few, so one query over the widest range
  // either could need, and the verdict below sorts out whose time has come.
  const overridden = await candidates(
    { from: new Date(now + lateReminderMinLeadHours(1) * 60 * 60 * 1000), to: reminderCandidateRange(MAX_REMINDER_HOURS, nowDate).to },
    (q) => q.not('patients.appointment_reminder_hours_before', 'is', null),
  )
  for (const row of overridden) found.set(row.id, row)

  let sent = 0
  let skipped = 0
  await mapWithConcurrency([...found.values()], SEND_CONCURRENCY, async (appt) => {
    const lead = effectiveReminderLead(appt.patients?.appointment_reminder_hours_before, appt.accounts?.appointment_reminder_days_before, appt.clinics?.timezone)
    let decision = appointmentReminderDecision(appt, lead, nowDate)
    if (decision !== 'send' && decision !== 'skip') return
    // The second half of a double session: the earlier half's reminder is
    // the pair's, so this one is claimed as a skip.
    if (decision === 'send' && (await isSecondHalf(supabase, appt))) decision = 'skip'
    // A skip is claimed too: it is final for this appointment time, and
    // claimed it stops being fetched on every tick until the visit.
    if (!(await claimAppointmentReminder(supabase, appt.id, appt.starts_at))) return
    if (decision === 'skip') {
      skipped++
      return
    }
    sent++
    await sendAppointmentReminder(supabase, appt.account_id, appt.id)
  })

  return { sent, skipped, confirmationsCaughtUp: caughtUp.length }
})

/** Whether the patient has another live visit running up to this one's start (followsOnFromAnother). */
async function isSecondHalf(supabase: any, appt: CandidateRow): Promise<boolean> {
  if (!appt.patient_id) return false
  const { data, error } = await supabase
    .from('appointments')
    .select('id, starts_at, ends_at')
    .eq('account_id', appt.account_id)
    .eq('patient_id', appt.patient_id)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .neq('id', appt.id)
    .lt('starts_at', appt.starts_at)
    .gte('ends_at', appt.starts_at)
    .limit(5)
  // Unreadable: a reminder too many beats none.
  if (error) return false
  return followsOnFromAnother(appt, (data ?? []) as { id: string; starts_at: string; ends_at: string | null }[])
}
