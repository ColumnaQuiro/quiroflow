import type { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { wholeWeek, withDayHours, type BusinessHours, type DayHoursRow } from '~/utils/businessHours'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, localDay, startOfLocalDate, nextDate } from '~/utils/clinicClock'
import { outsideHoursInZone } from '~/utils/staffQuietHours'
import { clinicModuleOn } from '~/utils/clinicTypes'
import { accountRegion, currencyForRegion, formatMoney, type AccountRegion } from '~/utils/money'
import { regionalLocale } from '~/utils/uiLanguage'
import { clockHourOptions } from '~/utils/regionalClock'
import { sendPushToUsers } from './pushNotifications'
import { patientActionRecipients } from './patientActionRecipients'
import { noteForStaff } from './staffNotices'

// Push notifications for the clinic's team, each kind switchable per person
// in the app's Profile > Avisos (staff_push_preferences):
//
//   online_bookings  a patient booked online (notifyStaffOfOnlineBooking)
//   changes          a visit cancelled or moved -- by the patient (WhatsApp
//                    reply, the public API) or by a colleague (fire.post.ts)
//   inbox            a new Inbox message (notifyInboxTeamMembers)
//   check_in         reception checked their patient in
//   morning_summary  8:00, the day ahead (same-day-cron.post.ts)
//   patient_actions  a patient paid an invoice online or joined the
//                    waitlist from the app or the portal (pushPatientAction)
//   recall_assignments  a colleague assigned them patients to follow up on
//                    Recalls (pushRecallAssignment)
//
// "Only your patients and your diary": a visit's push goes to its
// practitioner -- to the owners when it has none -- and never to whoever did
// the thing. With quiet_hours on, nothing but the morning summary arrives
// outside that person's working hours, read in the clinic's time zone.
type Service = ReturnType<typeof serverSupabaseServiceRole<Database>>

export type StaffPushKind = 'online_bookings' | 'changes' | 'inbox' | 'check_in' | 'morning_summary' | 'patient_actions' | 'recall_assignments'

interface Preferences {
  online_bookings: boolean
  changes: boolean
  inbox: boolean
  check_in: boolean
  morning_summary: boolean
  patient_actions: boolean
  recall_assignments: boolean
  quiet_hours: boolean
}
// The table's own defaults, for someone who has never opened Avisos.
const DEFAULTS: Preferences = { online_bookings: true, changes: true, inbox: true, check_in: false, morning_summary: true, patient_actions: true, recall_assignments: true, quiet_hours: false }

export interface StaffRecipient {
  id: string
  user_id: string | null
  business_hours?: BusinessHours | null
}

/**
 * The user ids, of the given team members, that want a push of this kind
 * now. Reads preferences with the service role; a missing row is DEFAULTS.
 */
export async function wantingPush(
  service: Service,
  members: StaffRecipient[],
  kind: StaffPushKind,
  clinic: { timezone: string | null; business_hours: BusinessHours | null } | null,
  at = new Date(),
): Promise<string[]> {
  const withUser = members.filter((m) => m.user_id)
  if (withUser.length === 0) return []
  const { data } = await service
    .from('staff_push_preferences')
    .select('team_member_id, online_bookings, changes, inbox, check_in, morning_summary, patient_actions, recall_assignments, quiet_hours')
    .in('team_member_id', withUser.map((m) => m.id))
  const byId = new Map(((data as unknown as (Preferences & { team_member_id: string })[] | null) ?? []).map((p) => [p.team_member_id, p]))
  const tz = clinic?.timezone || DEFAULT_CLINIC_TIMEZONE
  // Off duty is judged on their whole week (wholeWeek): somebody at a second
  // location on Tuesday evenings is at work then, whatever their usual hours
  // say. Read only when somebody asked for quiet hours at all.
  const quiet = withUser.filter((m) => (byId.get(m.id) ?? DEFAULTS).quiet_hours).map((m) => m.id)
  const locationHours = new Map<string, { business_hours: BusinessHours | null }[]>()
  // And today's one-off day (shift_days): an extra Friday is a day at work, a
  // day off is not.
  const todayHours = new Map<string, DayHoursRow[]>()
  if (kind !== 'morning_summary' && quiet.length) {
    const [{ data: links }, { data: days }] = await Promise.all([
      service.from('team_member_clinics').select('team_member_id, business_hours').in('team_member_id', quiet).not('business_hours', 'is', null),
      service.from('shift_days').select('team_member_id, day, ranges').in('team_member_id', quiet).eq('day', clinicDateOf(at, tz)),
    ])
    for (const link of (links as unknown as { team_member_id: string; business_hours: BusinessHours | null }[] | null) ?? []) {
      locationHours.set(link.team_member_id, [...(locationHours.get(link.team_member_id) ?? []), { business_hours: link.business_hours }])
    }
    for (const d of (days as unknown as (DayHoursRow & { team_member_id: string })[] | null) ?? []) todayHours.set(d.team_member_id, [d])
  }
  return withUser
    .filter((m) => {
      const p = byId.get(m.id) ?? DEFAULTS
      if (!p[kind]) return false
      if (kind !== 'morning_summary' && p.quiet_hours && outsideHoursInZone(at, tz, clinic?.business_hours, withDayHours(wholeWeek(clinic?.business_hours, m.business_hours, locationHours.get(m.id)), todayHours.get(m.id)))) return false
      return true
    })
    .map((m) => m.user_id!)
}

// As the account's region writes it: "jue 17 dic, 14:30", or on a 12-hour
// clock for a clinic in the United States.
function dayAndTime(iso: string, tz: string, region: AccountRegion = 'eu') {
  const d = new Date(iso)
  const locale = regionalLocale('es-ES', region)
  const day = d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }).replace(/\./g, '').replace(',', '')
  const time = d.toLocaleTimeString(locale, { ...clockHourOptions(region), minute: '2-digit', timeZone: tz })
  return { day, time }
}

export type AppointmentPushEvent = 'booked_online' | 'booked_by_receptionist' | 'cancelled' | 'rescheduled' | 'checked_in'
const KIND_OF: Record<AppointmentPushEvent, StaffPushKind> = {
  booked_online: 'online_bookings',
  // Booked by the AI receptionist (receptionistBooking.ts): like an online
  // booking, a visit no one at the clinic put in the diary.
  booked_by_receptionist: 'online_bookings',
  cancelled: 'changes',
  rescheduled: 'changes',
  checked_in: 'check_in',
}

/**
 * Tells a visit's practitioner (the owners, when it has none) what just
 * happened to it, unless they did it themselves. Best-effort: never throws.
 */
export async function pushAppointmentEvent(service: Service, appointmentId: string, event: AppointmentPushEvent, actorTeamMemberId: string | null = null) {
  try {
    const { data: appt } = await service
      .from('appointments')
      .select('id, account_id, patient_id, practitioner_id, starts_at, patients(first_name, last_name), appointment_types(name), clinics(timezone, business_hours), accounts(region)')
      .eq('id', appointmentId)
      .maybeSingle()
    if (!appt) return
    const a = appt as unknown as {
      account_id: string
      patient_id: string
      practitioner_id: string | null
      starts_at: string
      patients: { first_name: string; last_name: string | null } | null
      appointment_types: { name: string } | null
      clinics: { timezone: string | null; business_hours: BusinessHours | null } | null
      accounts: { region: string | null } | null
    }
    let query = service.from('team_members').select('id, user_id, business_hours').eq('account_id', a.account_id).is('deleted_at', null)
    query = a.practitioner_id ? query.eq('id', a.practitioner_id) : query.eq('is_owner', true)
    const { data: members } = await query
    const recipients = ((members as StaffRecipient[] | null) ?? []).filter((m) => m.id !== actorTeamMemberId)
    const tz = a.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE
    // In the bell whatever their push settings say. Not an arrival: the
    // agenda shows it, and an hour later it is nothing to read.
    if (event !== 'checked_in') {
      await noteForStaff(service, recipients.map((m) => m.id), {
        accountId: a.account_id,
        kind: 'visit',
        data: { event, starts_at: a.starts_at, time_zone: tz },
        patientId: a.patient_id,
        appointmentId,
      })
    }
    const userIds = await wantingPush(service, recipients, KIND_OF[event], a.clinics)
    if (userIds.length === 0) return

    const name = `${a.patients?.first_name ?? ''} ${a.patients?.last_name ?? ''}`.trim()
    const { day, time } = dayAndTime(a.starts_at, tz, accountRegion(a.accounts?.region))
    const type = a.appointment_types?.name
    const message = {
      booked_online: { title: 'Nueva cita online', body: [name, type, `${day}, ${time}`].filter(Boolean).join(' · ') },
      booked_by_receptionist: { title: 'Cita reservada por la recepcionista IA', body: [name, type, `${day}, ${time}`].filter(Boolean).join(' · ') },
      cancelled: { title: 'Cita cancelada', body: `${name} · ${day}, ${time}` },
      rescheduled: { title: 'Cita movida', body: `${name} → ${day}, ${time}` },
      checked_in: { title: `Ha llegado ${name}`, body: [`Cita de las ${time}`, type].filter(Boolean).join(' · ') },
    }[event]
    await sendPushToUsers(service, userIds, { ...message, data: { type: 'appointment', appointmentId } })
  } catch (err) {
    console.error('[staff-push] appointment event failed', event, appointmentId, err)
  }
}

/**
 * Tells the clinic something a patient did on their own -- paid online,
 * joined the waitlist -- so self-service never goes unnoticed. To the
 * patient's practitioner (the one given, else their default) and to the
 * owners, who see the clinic's money; never twice to the same person.
 * Best-effort: never throws.
 */
export async function pushPatientAction(
  service: Service,
  opts: {
    patientId: string
    practitionerId?: string | null
    title: string
    body: string
    data?: Record<string, string>
    /** The same thing for the bell, which writes it in the reader's language (utils/bellTasks.ts, noticeText). */
    notice: { what: 'paid' | 'paid_ahead' | 'waitlist' | 'refund_pending' | 'paid_cancelled'; amount_cents?: number; currency?: string }
  },
) {
  try {
    const { data: patient } = await service
      .from('patients')
      .select('account_id, default_practitioner_id, clinics(timezone, business_hours)')
      .eq('id', opts.patientId)
      .maybeSingle()
    if (!patient) return
    const p = patient as unknown as {
      account_id: string
      default_practitioner_id: string | null
      clinics: { timezone: string | null; business_hours: BusinessHours | null } | null
    }
    const practitionerId = opts.practitionerId ?? p.default_practitioner_id
    const { data: members } = await service
      .from('team_members')
      .select('id, user_id, business_hours, is_owner')
      .eq('account_id', p.account_id)
      .is('deleted_at', null)
    const recipients = patientActionRecipients((members as (StaffRecipient & { is_owner: boolean })[] | null) ?? [], practitionerId)
    await noteForStaff(service, recipients.map((m) => m.id), { accountId: p.account_id, kind: 'patient_action', data: { ...opts.notice }, patientId: opts.patientId })
    const userIds = [...new Set(await wantingPush(service, recipients, 'patient_actions', p.clinics))]
    if (userIds.length === 0) return
    await sendPushToUsers(service, userIds, { title: opts.title, body: opts.body, data: { type: 'patient', patientId: opts.patientId, ...(opts.data ?? {}) } })
  } catch (err) {
    // Not the title: it is written for the desk and usually names the patient.
    console.error('[staff-push] patient action failed', opts.patientId, err)
  }
}

/**
 * Tells a colleague that someone assigned them patients to follow up on
 * Recalls (server/api/recalls/assign.post.ts). One push per assignment,
 * however many patients it covers: one names the patient and opens them,
 * more open the app's Recalls. Best-effort: never throws.
 */
export async function pushRecallAssignment(service: Service, opts: { teamMemberId: string; actorTeamMemberId: string; patientIds: string[] }) {
  try {
    const [{ data: members }, { data: patient }] = await Promise.all([
      service.from('team_members').select('id, user_id, business_hours, full_name').in('id', [opts.teamMemberId, opts.actorTeamMemberId]).is('deleted_at', null),
      service.from('patients').select('first_name, last_name, clinics(timezone, business_hours)').eq('id', opts.patientIds[0]!).maybeSingle(),
    ])
    const rows = (members as (StaffRecipient & { full_name: string | null })[] | null) ?? []
    const assignee = rows.find((m) => m.id === opts.teamMemberId)
    if (!assignee) return
    const p = patient as unknown as { first_name: string; last_name: string | null; clinics: { timezone: string | null; business_hours: BusinessHours | null } | null } | null
    const userIds = await wantingPush(service, [assignee], 'recall_assignments', p?.clinics ?? null)
    if (userIds.length === 0) return
    const actor = rows.find((m) => m.id === opts.actorTeamMemberId)?.full_name?.split(/\s+/)[0] ?? 'Un compañero'
    const one = opts.patientIds.length === 1 && p
    await sendPushToUsers(service, userIds, {
      title: 'Recordatorios',
      body: one ? `${actor} te ha asignado a ${`${p.first_name} ${p.last_name ?? ''}`.trim()} para hacer el seguimiento.` : `${actor} te ha asignado ${opts.patientIds.length} pacientes para hacer el seguimiento.`,
      data: one ? { type: 'patient', patientId: opts.patientIds[0]! } : { type: 'recalls' },
    })
  } catch (err) {
    console.error('[staff-push] recall assignment failed', opts.teamMemberId, err)
  }
}

// The summary goes out in the first cron tick at or after 8:00 where each
// clinic is; the cron runs every 15 minutes, so the window is wide enough to
// always contain one tick and summary_sent_on stops a second.
const SUMMARY_HOUR = 8
const SUMMARY_WINDOW_MINUTES = 20

/** The 8:00 "your day" push, for every practitioner who wants it. Best-effort. */
export async function sendStaffMorningSummaries(service: Service, now = new Date()) {
  let sent = 0
  try {
    // Every clinic, a page at a time: PostgREST answers at most 1000 rows, and
    // a clinic past the first page would never get its summary.
    type ClinicRow = { id: string; account_id: string; timezone: string | null; business_hours: BusinessHours | null }
    const clinics: ClinicRow[] = []
    for (let from = 0; ; from += 1000) {
      const { data: page } = await service.from('clinics').select('id, account_id, timezone, business_hours').is('archived_at', null).order('id').range(from, from + 999)
      clinics.push(...((page as ClinicRow[] | null) ?? []))
      if (!page || page.length < 1000) break
    }
    const due = clinics.filter((c) => {
      const m = localDay(now, c.timezone || DEFAULT_CLINIC_TIMEZONE).minutesSinceMidnight
      return m >= SUMMARY_HOUR * 60 && m < SUMMARY_HOUR * 60 + SUMMARY_WINDOW_MINUTES
    })
    // Whose clinics switched home exercises off (Settings › Clinic type): no
    // line about them in the summary.
    const noExercises = new Set<string>()
    const regionOf = new Map<string, AccountRegion>()
    const dueAccounts = [...new Set(due.map((c) => c.account_id))]
    if (dueAccounts.length) {
      const { data: accts } = await service.from('accounts').select('id, hidden_modules, region').in('id', dueAccounts)
      for (const a of (accts as { id: string; hidden_modules: string[] | null; region: string | null }[] | null) ?? []) {
        if (!clinicModuleOn(a.hidden_modules, 'exercises')) noExercises.add(a.id)
        regionOf.set(a.id, accountRegion(a.region))
      }
    }
    for (const clinic of due) {
      const tz = clinic.timezone || DEFAULT_CLINIC_TIMEZONE
      const today = clinicDateOf(now, tz)
      const { data: members } = await service
        .from('team_members')
        .select('id, user_id, business_hours')
        .eq('account_id', clinic.account_id)
        .eq('is_practitioner', true)
        .is('deleted_at', null)
        .not('user_id', 'is', null)
      const wanting = new Set(await wantingPush(service, (members as StaffRecipient[] | null) ?? [], 'morning_summary', clinic, now))
      for (const m of ((members as StaffRecipient[] | null) ?? []).filter((x) => x.user_id && wanting.has(x.user_id))) {
        const { data: visits } = await service
          .from('appointments')
          .select('starts_at')
          .eq('clinic_id', clinic.id)
          .eq('practitioner_id', m.id)
          .eq('status', 'booked')
          .is('deleted_at', null)
          .gte('starts_at', startOfLocalDate(today, tz).toISOString())
          .lt('starts_at', startOfLocalDate(nextDate(today), tz).toISOString())
          .order('starts_at')
        if (!visits?.length) continue
        // Claimed before sending: a second tick in the window finds it taken.
        await service.from('staff_push_preferences').upsert({ team_member_id: m.id, account_id: clinic.account_id } as never, { onConflict: 'team_member_id', ignoreDuplicates: true })
        const { data: claimed } = await service
          .from('staff_push_preferences')
          .update({ summary_sent_on: today } as never)
          .eq('team_member_id', m.id)
          .or(`summary_sent_on.is.null,summary_sent_on.neq.${today}`)
          .select('team_member_id')
        if (!(claimed as unknown[] | null)?.length) continue
        const first = dayAndTime(visits[0].starts_at, tz, regionOf.get(clinic.account_id)).time
        const n = visits.length
        // Their own patients who have stopped doing their home exercises
        // (exercise_adherence_alerts), as one more line: a nudge to ask at
        // today's visit, not a push of its own.
        const { count: lapsed } = noExercises.has(clinic.account_id) ? { count: 0 } : await service
          .from('exercise_adherence_alerts')
          .select('patient_id', { count: 'exact', head: true })
          .eq('account_id', clinic.account_id)
          .eq('default_practitioner_id', m.id)
        const exercisesLine = lapsed ? ` ${lapsed === 1 ? '1 paciente lleva' : `${lapsed} pacientes llevan`} 5 días o más sin hacer sus ejercicios.` : ''
        await sendPushToUsers(service, [m.user_id!], {
          title: 'Tu día',
          body: `Hoy tienes ${n} ${n === 1 ? 'cita' : 'citas'}, la primera a las ${first}.${exercisesLine}`,
          data: { type: 'my_day' },
        })
        sent++
      }
    }
  } catch (err) {
    console.error('[staff-push] morning summary failed', err)
  }
  return sent
}

/**
 * A Tap to Pay charge the phone started was not approved, told to whoever
 * took it (`taken_by` on the PaymentIntent). Apple requires a notification
 * when a payment is not approved after the app was closed (Tap to Pay on
 * iPhone App Requirements 5.12); the checkout shows the same at once when the
 * app is still open, so this one is for the phone that is not. Not one of the
 * kinds in Profile > Avisos: a card that did not pass is the person's own
 * charge, and always theirs to know. Best-effort: never throws.
 */
export async function pushTapToPayNotApproved(service: Service, opts: { accountId: string; teamMemberId: string; amountCents: number; invoiceId: string; reason: string | null }) {
  try {
    const [{ data: member }, { data: account }, { data: invoice }] = await Promise.all([
      service.from('team_members').select('user_id').eq('id', opts.teamMemberId).eq('account_id', opts.accountId).is('deleted_at', null).maybeSingle(),
      service.from('accounts').select('region').eq('id', opts.accountId).maybeSingle(),
      service.from('invoices').select('invoice_number').eq('id', opts.invoiceId).eq('account_id', opts.accountId).maybeSingle(),
    ])
    if (!member?.user_id) return
    const en = accountRegion(account?.region) === 'us'
    const money = formatMoney(opts.amountCents, { currency: currencyForRegion(account?.region) })
    const receipt = invoice?.invoice_number ? ` · ${invoice.invoice_number}` : ''
    await sendPushToUsers(service, [member.user_id], {
      title: en ? 'Tap to Pay: payment not approved' : 'Tap to Pay: pago no aprobado',
      body: `${money}${receipt}${opts.reason ? ` · ${opts.reason}` : ''}. ${en ? 'Charge it again from the visit.' : 'Vuelve a cobrarlo desde la cita.'}`,
      data: { type: 'tap_to_pay_declined', invoiceId: opts.invoiceId },
    })
  } catch (err) {
    console.error('[staff-push] tap to pay not approved failed', opts.invoiceId, err)
  }
}
