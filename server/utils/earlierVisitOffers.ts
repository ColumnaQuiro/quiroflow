import type { H3Event } from 'h3'
import { loadReceptionistCalendar, readAccountTypes, toConfig, toOfferedType } from '~/server/utils/receptionist'
import { receptionistServiceClient } from '~/server/utils/receptionistAudit'
import { noteInConversation, sendAsReceptionist } from '~/server/utils/receptionistSend'
import { pushAppointmentEvent } from '~/server/utils/staffPush'
import { runActionsList, type ActionRow, type PatientForAction } from '~/server/utils/runAutomationActions'
import { clinicOpenAt } from '~/utils/receptionistAutoReply'
import { clinicDateOf, DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { accountRegion } from '~/utils/money'
import type { BusinessHours } from '~/utils/businessHours'
import {
  EARLIER_VISIT_MAX_OFFERS,
  EARLIER_VISIT_MIN_NOTICE_HOURS,
  EARLIER_VISIT_TEMPLATE,
  earlierOfferExpiresAt,
  earlierOfferReply,
  earlierSearchWindow,
  earlierVisitLanguage,
  earlierVisitReplyText,
  earlierCandidates,
  earlierVisitWhen,
  earliestWithTeam,
  lateAcceptTime,
  mayOfferToday,
  patientOfferTurn,
  visitSettled,
} from '~/utils/earlierVisitOffer'

// Offering an earlier time to someone whose first visit is days away, and
// acting on their answer. Who is enrolled is the database's call (triggers in
// 20261110194512_earlier_first_visit_offers.sql); this decides when to write
// to them, with which time, and what a tap on the template's buttons does.
//
// Run from the waitlist sweep (api/waitlist/expire-cron, every 15 minutes)
// rather than from each cancellation: Columnaquiro does not offer cancelled
// slots to the waitlist automatically, a slot freed at 22:00 must wait for the
// morning, and a time can free up in ways that are not a cancellation at all
// (a visit moved, a block removed). Looking at the diary as it is catches all
// of them; a cancellation is at most a quarter of an hour from an offer.

const PATIENT_COLUMNS =
  'id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, date_of_birth, address, city, postal_code, country, national_id, occupation, gender, emergency_contact, preferred_language'

interface OfferRow {
  id: string
  account_id: string
  status: string
  offers_made: number
  last_offered_at: string | null
  visit_changed_at: string | null
  appointments: {
    id: string
    clinic_id: string
    patient_id: string
    practitioner_id: string | null
    appointment_type_id: string | null
    starts_at: string
    status: string
    clinics: { timezone: string | null; business_hours: BusinessHours | null } | null
  } | null
}

const CLEARED = { offered_starts_at: null, offered_ends_at: null, offer_expires_at: null, offered_practitioner_id: null }

/**
 * One pass: lapse unanswered offers, then offer a time to everyone enrolled
 * who may have one today. Never throws; returns what it did.
 */
export async function sweepEarlierVisitOffers(event: H3Event, service: any, origin: string, now = new Date()): Promise<{ lapsed: number; offered: number }> {
  let lapsed = 0
  let offered = 0
  try {
    // Unanswered: back to waiting, so the time can go to somebody else. With
    // EARLIER_VISIT_MAX_OFFERS at 1 that was their offer: nothing more is sent.
    const { data: gone } = await service
      .from('earlier_visit_offers')
      .update({ status: 'waiting', ...CLEARED, updated_at: now.toISOString() })
      .eq('status', 'offered')
      .lt('offer_expires_at', now.toISOString())
      .select('id')
    lapsed = gone?.length ?? 0

    const { data: accounts } = await service.from('accounts').select('id').eq('earlier_first_visit_offers', true)
    const accountIds = ((accounts ?? []) as { id: string }[]).map((a) => a.id)
    if (accountIds.length === 0) return { lapsed, offered }

    const { data: rows } = await service
      .from('earlier_visit_offers')
      .select('id, account_id, status, offers_made, last_offered_at, visit_changed_at, appointments!inner(id, clinic_id, patient_id, practitioner_id, appointment_type_id, starts_at, status, clinics(timezone, business_hours))')
      .in('account_id', accountIds)
      .eq('status', 'waiting')
      .order('created_at', { ascending: true })
    for (const row of (rows ?? []) as OfferRow[]) {
      try {
        if (await offerEarlierTime(service, origin, row, now)) offered++
      } catch (err) {
        console.error(`[earlier-visit] could not offer for ${row.id}:`, (err as Error)?.message ?? err)
      }
    }
  } catch (err) {
    console.error('[earlier-visit] sweep failed:', (err as Error)?.message ?? err)
  }
  return { lapsed, offered }
}

/** Finds a time for one enrolled visit and, if there is one, sends it. True when an offer went out. */
async function offerEarlierTime(service: any, origin: string, row: OfferRow, now: Date): Promise<boolean> {
  const appt = row.appointments
  if (!appt || appt.status !== 'booked' || !appt.practitioner_id || !appt.appointment_type_id) return false
  const timeZone = appt.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE

  // Never at night: a clinic with hours set is written to only while open.
  // Hours not set read as open, as the receptionist reads them.
  if (clinicOpenAt(now, timeZone, appt.clinics?.business_hours) === false) return false
  const today = clinicDateOf(now, timeZone)
  if (!mayOfferToday({ offers_made: row.offers_made, lastOfferedDay: row.last_offered_at ? clinicDateOf(new Date(row.last_offered_at), timeZone) : null }, today)) return false
  // Just booked or moved: they have only now said which day suits them.
  if (!visitSettled(row.visit_changed_at, now)) return false

  // Their other first visits, if they have booked more than one: the offers
  // count against the person, and a "no" to one is a no to all of them.
  const { data: siblings } = await service
    .from('earlier_visit_offers')
    .select('status, offers_made, last_offered_at, appointments!inner(patient_id)')
    .eq('account_id', row.account_id)
    .eq('appointments.patient_id', appt.patient_id)
    .neq('id', row.id)
  const turn = patientOfferTurn(
    ((siblings ?? []) as { status: string; offers_made: number; last_offered_at: string | null }[]).map((s) => ({
      status: s.status,
      offersMade: s.offers_made,
      lastOfferedDay: s.last_offered_at ? clinicDateOf(new Date(s.last_offered_at), timeZone) : null,
    })),
    today,
  )
  if (turn === 'declined') {
    await service.from('earlier_visit_offers').update({ status: 'declined', ...CLEARED, closed_reason: 'patient_said_no', updated_at: now.toISOString() }).eq('id', row.id).eq('status', 'waiting')
    return false
  }
  if (turn === 'wait') return false

  const window = earlierSearchWindow(now, new Date(appt.starts_at))
  if (!window) return false

  const { data: patient } = await service.from('patients').select(PATIENT_COLUMNS).eq('id', appt.patient_id).maybeSingle()
  if (!patient) return false
  if (patient.do_not_contact) {
    await service.from('earlier_visit_offers').update({ status: 'closed', closed_reason: 'do_not_contact', updated_at: now.toISOString() }).eq('id', row.id).eq('status', 'waiting')
    return false
  }

  const slot = await earliestFreeTime(service, row.account_id, appt as Required<NonNullable<OfferRow['appointments']>> & { practitioner_id: string; appointment_type_id: string }, window, now, timeZone)
  if (!slot) return false
  const expiresAt = earlierOfferExpiresAt(now, slot.startsAt)
  if (!expiresAt) return false

  // Guarded on 'waiting': a second sweep running over this one, or the visit
  // changing in between, leaves the row alone.
  const { data: claimed } = await service
    .from('earlier_visit_offers')
    .update({
      status: 'offered',
      offered_starts_at: slot.startsAt.toISOString(),
      offered_ends_at: slot.endsAt.toISOString(),
      // Who the time is with: not always the visit's own practitioner.
      offered_practitioner_id: slot.practitionerId,
      offer_expires_at: expiresAt.toISOString(),
      offers_made: row.offers_made + 1,
      last_offered_at: now.toISOString(),
      // Kept once the offer closes, for the receptionist report: what was
      // offered, against when their visit was.
      last_offered_starts_at: slot.startsAt.toISOString(),
      last_offered_visit_at: appt.starts_at,
      updated_at: now.toISOString(),
    })
    .eq('id', row.id)
    .eq('status', 'waiting')
    .select('id')
    .maybeSingle()
  if (!claimed) return false

  // The automation runner's own WhatsApp send: the minor's tutor, the consent
  // check, the variant in the reader's language (es, fr, en), the Inbox row
  // with the text as sent. A step built in memory, as "Send test to me" does.
  const action: ActionRow = {
    id: 'earlier-visit-offer',
    action_type: 'whatsapp_template',
    config: {
      template_name: EARLIER_VISIT_TEMPLATE,
      template_language: 'es',
      match_patient_language: true,
      variables: [{ source: 'first_name' }, { source: 'earlier_slot_datetime' }, { source: 'earlier_visit_datetime' }],
    },
  }
  const problems = await runActionsList(service, row.account_id, [action], patient as PatientForAction, origin, false, appt.id, undefined, undefined, {
    earlierSlotAt: slot.startsAt.toISOString(),
    earlierVisitAt: appt.starts_at,
  })
  if (problems.length > 0) {
    // Not sent: the time is not held for somebody who never heard of it. The
    // attempt still counts towards the day, so a template Meta has not
    // approved yet is tried once a day, not every quarter of an hour -- but
    // not towards the cap: with one offer each, a send that failed would
    // otherwise spend the only one on a message they never got.
    console.error(`[earlier-visit] offer for ${row.id} not sent: ${problems.join(' | ')}`)
    await service.from('earlier_visit_offers').update({ status: 'waiting', ...CLEARED, offers_made: row.offers_made }).eq('id', row.id).eq('status', 'offered')
    return false
  }
  return true
}

/**
 * The earliest time in `window` anyone on the team who does the visit's type
 * has free, by the same diary the receptionist offers from (working hours,
 * visits at every clinic, blocks, the type's length for each practitioner),
 * and not already on offer to anybody else with that practitioner.
 *
 * A first visit has no practitioner of its own until they have been seen
 * (earliestWithTeam), so the time may be with someone other than the one it
 * was booked with; that one still comes first at an equal time. Each
 * practitioner's diary is read on its own, narrowed to them, because the
 * receptionist's lists merge everyone's times and say nothing of whose a
 * time is.
 */
async function earliestFreeTime(
  service: any,
  accountId: string,
  appt: { id: string; clinic_id: string; practitioner_id: string; appointment_type_id: string },
  window: { from: Date; to: Date },
  now: Date,
  timeZone: string,
): Promise<{ startsAt: Date; endsAt: Date; practitionerId: string } | null> {
  const [{ data: types }, { data: configRow }, { data: overrides }, { data: staff }] = await Promise.all([
    readAccountTypes(service, accountId),
    service.from('receptionist_config').select('*').eq('account_id', accountId).maybeSingle(),
    service.from('appointment_type_overrides').select('team_member_id, duration_minutes').eq('account_id', accountId).eq('appointment_type_id', appt.appointment_type_id),
    // Who can be booked online at all: loadReceptionistCalendar reads only
    // these, so anyone else would come back with nothing anyway.
    service.from('team_members').select('id').eq('account_id', accountId).eq('is_practitioner', true).eq('online_booking_enabled', true).is('deleted_at', null),
  ])
  const typeRow = ((types ?? []) as Parameters<typeof toOfferedType>[0][]).find((t) => t.id === appt.appointment_type_id)
  if (!typeRow) return null
  // The visit is already at its clinic, and moves only within it: neither
  // where the type is offered nor where the receptionist works narrows that.
  const type = { ...toOfferedType(typeRow), clinicIds: [] }

  // Those who do the type (appointment_types.practitioner_ids; empty is
  // everyone), the visit's own first. Narrowed to people who do it, so
  // loadReceptionistCalendar never widens to somebody else.
  const ids = ((staff ?? []) as { id: string }[]).map((m) => m.id).filter((id) => !type.practitionerIds?.length || type.practitionerIds.includes(id))
  const team = [...ids.filter((id) => id === appt.practitioner_id), ...ids.filter((id) => id !== appt.practitioner_id)]
  if (team.length === 0) return null
  const durationFor = (id: string) => ((overrides ?? []) as { team_member_id: string; duration_minutes: number | null }[]).find((o) => o.team_member_id === id)?.duration_minutes || type.durationMinutes

  const base = toConfig(configRow)
  const config = { ...base, clinicIds: [appt.clinic_id], minimumNoticeMinutes: Math.max(base.minimumNoticeMinutes, EARLIER_VISIT_MIN_NOTICE_HOURS * 60) }
  const days = Math.max(1, Math.ceil((window.to.getTime() - window.from.getTime()) / 86400000))
  const diaries = await Promise.all(
    team.map(async (practitionerId) => {
      const calendar = await loadReceptionistCalendar(service, accountId, config, [type], now, { from: window.from, days, maxTimesPerList: 1000 }, [practitionerId])
      return { practitionerId, candidates: earlierCandidates(calendar.availability, appt.clinic_id, timeZone, durationFor(practitionerId)) }
    }),
  )
  if (diaries.every((d) => d.candidates.length === 0)) return null

  // Times already promised to somebody else and not yet answered: another
  // first visit's offer, or a waitlist offer -- each with whoever it is with.
  // An offer made before offered_practitioner_id existed is with its visit's
  // practitioner.
  const [{ data: ours }, { data: waitlist }] = await Promise.all([
    service
      .from('earlier_visit_offers')
      .select('offered_starts_at, offered_ends_at, offered_practitioner_id, appointments!inner(practitioner_id)')
      .eq('account_id', accountId)
      .eq('status', 'offered'),
    service
      .from('waitlist_entries')
      .select('offered_starts_at, offered_ends_at, offered_practitioner_id')
      .eq('account_id', accountId)
      .eq('status', 'offered'),
  ])
  type Offered = { offered_starts_at: string | null; offered_ends_at: string | null; offered_practitioner_id: string | null; appointments?: { practitioner_id: string | null } | null }
  const onOffer = [...((ours ?? []) as Offered[]), ...((waitlist ?? []) as Offered[])]
    .filter((o) => o.offered_starts_at && o.offered_ends_at)
    .map((o) => ({
      practitionerId: o.offered_practitioner_id ?? o.appointments?.practitioner_id ?? null,
      startsAt: new Date(o.offered_starts_at!),
      endsAt: new Date(o.offered_ends_at!),
    }))
  return earliestWithTeam(diaries, window, onOffer)
}

/**
 * A tap on the template's "Sí, adelantar" / "No, me quedo con la mía" (or
 * their French and English), from `writerId`'s phone. True when it was one
 * of those taps, answered here -- the webhook then reads nothing else into
 * it (a "Sí" is not the reminder's Confirmar). Free text is left to the
 * receptionist, which has the offer in front of it.
 */
export async function answerEarlierVisitTap(event: H3Event, service: any, accountId: string, writerId: string, text: string, quotedWamid: string | null): Promise<boolean> {
  const answer = earlierOfferReply(text)
  if (!answer) return false

  // Which visit: the template the tap quotes (a button tap always quotes it),
  // else the last one sent to this patient.
  let appointmentId: string | null = null
  if (quotedWamid) {
    const { data: quoted } = await service.from('whatsapp_messages').select('appointment_id, template_name').eq('account_id', accountId).eq('wamid', quotedWamid).maybeSingle()
    if (!quoted || quoted.template_name !== EARLIER_VISIT_TEMPLATE) return false
    appointmentId = quoted.appointment_id
  } else {
    const { data: last } = await service
      .from('whatsapp_messages')
      .select('appointment_id')
      .eq('account_id', accountId)
      .eq('patient_id', writerId)
      .eq('template_name', EARLIER_VISIT_TEMPLATE)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    appointmentId = last?.appointment_id ?? null
  }
  if (!appointmentId) return false

  const [{ data: row }, { data: appt }, { data: writer }] = await Promise.all([
    service.from('earlier_visit_offers').select('id, status, offered_starts_at, offered_ends_at, offered_practitioner_id, offer_expires_at, last_offered_starts_at, last_offered_visit_at').eq('account_id', accountId).eq('appointment_id', appointmentId).maybeSingle(),
    service.from('appointments').select('id, patient_id, practitioner_id, starts_at, ends_at, status, clinics(timezone), accounts(region)').eq('id', appointmentId).maybeSingle(),
    service.from('patients').select('preferred_language').eq('id', writerId).maybeSingle(),
  ])
  if (!row || !appt) return false
  const timeZone = (appt.clinics as { timezone: string | null } | null)?.timezone || DEFAULT_CLINIC_TIMEZONE
  const language = earlierVisitLanguage(writer?.preferred_language)
  // A US clinic's patients read "Wednesday November 12 at 5:00 PM".
  const region = accountRegion((appt.accounts as { region: string | null } | null)?.region)
  const kept = earlierVisitWhen(appt.starts_at, timeZone, language, region)
  const target = { kind: 'patient' as const, patientId: writerId, channel: 'whatsapp' as const }
  const reply = async (text: string) => {
    try {
      await sendAsReceptionist(event, service, accountId, target, text)
    } catch (err) {
      console.error(`[earlier-visit] could not answer ${writerId}:`, (err as Error)?.message ?? err)
    }
  }

  if (answer === 'decline') {
    if (row.status === 'waiting' || row.status === 'offered') {
      await service.from('earlier_visit_offers').update({ status: 'declined', ...CLEARED, closed_reason: 'patient_said_no', updated_at: new Date().toISOString() }).eq('id', row.id)
      // And any other first visit they have booked: "no te escribiremos más"
      // is about the person, not one row (two were booked by mistake, 12 Nov 2026).
      if (appt.patient_id) await stopEarlierVisitOffers(service, accountId, [appt.patient_id], 'patient_said_no')
      await reply(earlierVisitReplyText('declined', language, { kept }))
    }
    return true
  }

  const open = row.status === 'offered' && row.offered_starts_at && row.offered_ends_at && (!row.offer_expires_at || new Date(row.offer_expires_at).getTime() > Date.now())
  // Lapsed, but nothing has happened since: the time it offered is tried
  // again rather than called gone (lateAcceptTime).
  const late = !open ? lateAcceptTime(row, appt, new Date()) : null
  if ((!open && !late) || appt.status !== 'booked') {
    // Already moved by this offer: the tap was a second one. Say nothing new.
    if (row.status !== 'accepted') await reply(earlierVisitReplyText('gone', language, { kept }))
    return true
  }
  const slot = open
    ? { startsAt: row.offered_starts_at as string, endsAt: row.offered_ends_at as string, practitionerId: (row.offered_practitioner_id as string | null) ?? null }
    : { startsAt: late!.startsAt, endsAt: late!.endsAt, practitionerId: null }

  // Taken before it is written, so a double tap moves the visit once.
  const { data: claimed } = await service.from('earlier_visit_offers').update({ status: 'accepted', offer_expires_at: null, updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', open ? 'offered' : 'waiting').select('id').maybeSingle()
  if (!claimed) return true

  // The time may be with someone other than the visit's practitioner: a first
  // visit goes to whoever of the team was free first (earliestWithTeam).
  // practitioner_name is the denormalised copy every booking path writes.
  // A late yes keeps the visit's own: who the lapsed time was with is not kept.
  const offeredTo = slot.practitionerId && slot.practitionerId !== appt.practitioner_id ? slot.practitionerId : null
  let newPractitionerName: string | null = null
  if (offeredTo) {
    const { data: member } = await service.from('team_members').select('full_name').eq('id', offeredTo).maybeSingle()
    newPractitionerName = (member as { full_name: string | null } | null)?.full_name ?? null
  }

  // Under the booking lock every path takes, checking the practitioner, the
  // room and blocked time together with the write: the diary may have changed
  // since the offer went out. Written as the receptionist, so the audit trail
  // and the "changed by someone else" check name it.
  const { error } = await (receptionistServiceClient(event) as any).rpc('save_appointment_if_free', {
    p_account_id: accountId,
    p_appointment_id: appt.id,
    p_values: {
      starts_at: slot.startsAt,
      ends_at: slot.endsAt,
      rescheduled: true,
      ...(offeredTo ? { practitioner_id: offeredTo, practitioner_name: newPractitionerName } : {}),
    },
    p_check_overlap: true,
    p_check_room: true,
    p_check_blocks: true,
  })
  if (error) {
    console.info(`[earlier-visit] ${appt.id}: offered time no longer free (${error.message})`)
    await service.from('earlier_visit_offers').update({ status: 'waiting', ...CLEARED, updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'accepted')
    await reply(earlierVisitReplyText('taken', language, { kept }))
    return true
  }

  const moved = earlierVisitWhen(slot.startsAt, timeZone, language, region)
  try {
    await pushAppointmentEvent(service, appt.id, 'rescheduled')
    await noteInConversation(service, accountId, target, `He adelantado su primera visita del ${earlierVisitWhen(appt.starts_at, timeZone, 'es', region)} al ${earlierVisitWhen(slot.startsAt, timeZone, 'es', region)}${newPractitionerName ? `, con ${newPractitionerName}` : ''}: ha aceptado el hueco que le ofrecimos por WhatsApp.`)
  } catch (err) {
    console.error('[earlier-visit] after moving:', (err as Error)?.message ?? err)
  }
  await reply(earlierVisitReplyText('moved', language, { moved, kept, with: newPractitionerName }))
  return true
}

/**
 * What the receptionist is told about a patient's first visit and earlier
 * times: an offer open right now, or that they are on the list for one.
 * Null when neither.
 */
export async function loadEarlierVisitFacts(
  service: any,
  accountId: string,
  patientId: string,
): Promise<{ status: 'waiting' | 'offered'; visitAt: string; offeredAt: string | null; expiresAt: string | null; lastOfferedAt: string | null; offersLeft: boolean } | null> {
  const { data } = await service
    .from('earlier_visit_offers')
    .select('status, offers_made, offered_starts_at, offer_expires_at, last_offered_at, appointments!inner(patient_id, starts_at)')
    .eq('account_id', accountId)
    .eq('appointments.patient_id', patientId)
    .in('status', ['waiting', 'offered'])
    // With two first visits booked, the one they were written to about.
    .order('last_offered_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  if (!data) return null
  const appt = data.appointments as { starts_at: string } | null
  if (!appt) return null
  const offered = data.status === 'offered' && data.offer_expires_at && new Date(data.offer_expires_at).getTime() > Date.now()
  return { status: offered ? 'offered' : 'waiting', visitAt: appt.starts_at, offeredAt: offered ? data.offered_starts_at : null, expiresAt: offered ? data.offer_expires_at : null, lastOfferedAt: data.last_offered_at ?? null, offersLeft: (data.offers_made ?? 0) < EARLIER_VISIT_MAX_OFFERS }
}

/** They told the receptionist they do not want earlier times offered. True when there was something to stop. */
export async function stopEarlierVisitOffers(service: any, accountId: string, patientIds: string[], reason = 'told_the_receptionist'): Promise<boolean> {
  if (patientIds.length === 0) return false
  const { data: rows } = await service
    .from('earlier_visit_offers')
    .select('id, appointments!inner(patient_id)')
    .eq('account_id', accountId)
    .in('appointments.patient_id', patientIds)
    .in('status', ['waiting', 'offered'])
  const ids = ((rows ?? []) as { id: string }[]).map((r) => r.id)
  if (ids.length === 0) return false
  const { error } = await service.from('earlier_visit_offers').update({ status: 'declined', ...CLEARED, closed_reason: reason, updated_at: new Date().toISOString() }).in('id', ids)
  if (error) {
    console.error('[earlier-visit] could not stop offers:', error.message)
    return false
  }
  return true
}

/** Whether a visit just booked was enrolled, so the receptionist tells them an earlier time may be offered. */
export async function earlierVisitEnrolled(service: any, appointmentId: string): Promise<boolean> {
  const { data } = await service.from('earlier_visit_offers').select('id').eq('appointment_id', appointmentId).eq('status', 'waiting').maybeSingle()
  return Boolean(data)
}
