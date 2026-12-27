import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { H3Event } from 'h3'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { DEFAULT_CLINIC_TIMEZONE, clinicStamp } from '~/utils/clinicClock'
import { choiceLanguage, type ChoiceLanguage } from '~/utils/cancellationReason'
import { otherDayLanguage } from '~/utils/receptionistConversion'
import { calendarChosenLine, calendarDoneMessage, calendarMessage, calendarVisitLine, calendarWhenWords } from '~/utils/whatsappCalendarWords'
import { accountRegionOf } from '~/server/utils/accountMoney'
import { claimAutomaticConfirmation, claimStaffAlert, notifyStaffOfOnlineBooking, sendAppointmentConfirmation } from '~/server/utils/appointmentNotifications'
import { automationEvent } from '~/server/utils/automationEngine'
import { fireBookedWithoutStaff } from '~/server/utils/automationTriggers'
import { sendInboxMessage } from '~/server/utils/inboxSend'
import { loadOpenOffer, settleOpenOffers } from '~/server/utils/receptionistOffers'
import { noteInConversation } from '~/server/utils/receptionistSend'
import { pushAppointmentEvent } from '~/server/utils/staffPush'
import { storedMessageText } from '~/server/utils/storedMessageText'
import { readCalendarReply } from '~/server/utils/whatsappCalendarFlow'
import { calendarCanStart, loadCalendarSettings, loadCalendarTypes, type CalendarBooking, type CalendarLink, type CalendarSettings } from '~/server/utils/whatsappCalendarScreens'

// Sending the calendar into a conversation, and what happens once somebody
// has picked a time in it. Nothing here may stop what called it: a calendar
// that cannot be sent leaves the conversation exactly as it was without one.

type Supa = SupabaseClient<Database>

const DAY_MS = 86_400_000
/** How long a calendar can be opened for. */
const LINK_DAYS = 7
/** Their phone sends a message when the calendar closes; past this it is told without it. */
const TELL_AFTER_MS = 20_000

type Subject = Pick<CalendarLink, 'patient_id' | 'sent_to_patient_id' | 'source' | 'kind'> & Partial<Pick<CalendarLink, 'appointment_id' | 'appointment_type_id' | 'practitioner_id' | 'clinic_id'>>

async function languageOf(service: Supa, patientId: string): Promise<ChoiceLanguage> {
  const { data } = await service.from('patients').select('preferred_language').eq('id', patientId).maybeSingle()
  return choiceLanguage(data?.preferred_language)
}

const asClinic = (service: Supa, accountId: string) => ({ supabase: service, teamMember: { account_id: accountId } }) as unknown as Parameters<typeof sendInboxMessage>[1]

/** Sends one, unless it would open on a refusal (the limit, a visit too close). Whether it went. */
async function sendCalendar(event: H3Event, service: Supa, settings: CalendarSettings, subject: Subject, language: ChoiceLanguage): Promise<boolean> {
  const link: CalendarLink = {
    id: randomUUID(),
    account_id: settings.accountId,
    appointment_id: null,
    appointment_type_id: null,
    practitioner_id: null,
    clinic_id: null,
    ...subject,
    language,
    status: 'open',
    told_at: null,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + LINK_DAYS * DAY_MS).toISOString(),
  }
  if (!(await calendarCanStart(service, settings, link))) return false
  const { error } = await service.from('whatsapp_calendar_links').insert(link)
  if (error) throw new Error(error.message)
  const { body, button } = calendarMessage(language, subject.source as 'offer' | 'reminder' | 'recall')
  try {
    await sendInboxMessage(event, asClinic(service, settings.accountId), {
      patientId: subject.sent_to_patient_id,
      text: body,
      flow: { flowId: settings.flowId, token: link.id, button },
      sentByAi: true,
    })
  } catch (err) {
    await service.from('whatsapp_calendar_links').delete().eq('id', link.id)
    throw err
  }
  return true
}

async function quietly(what: string, accountId: string, run: () => Promise<boolean>): Promise<boolean> {
  try {
    return await run()
  } catch (err) {
    console.error(`[whatsapp-calendar] could not send it ${what} for account ${accountId}:`, (err as { statusMessage?: string }).statusMessage ?? (err as Error)?.message ?? err)
    return false
  }
}

/**
 * «Elegir otro día», answering the «Otro día» under the receptionist's times.
 * WhatsApp does not let that button open the calendar itself: buttons that
 * answer and one that opens a calendar cannot go in the same message.
 *
 * Only for an offer the code itself could book (`auto`): for the person
 * writing, of a type or a visit it could resolve. Not sent, the tap is the
 * receptionist's to answer, as any other message.
 */
export async function calendarForOtherDay(event: H3Event, service: Supa, accountId: string, patientId: string, tapped: string): Promise<boolean> {
  return quietly('for another day', accountId, async () => {
    const settings = await loadCalendarSettings(service, accountId)
    if (!settings?.inOffers) return false
    const offer = await loadOpenOffer(service, accountId, patientId)
    if (!offer?.auto || !offer.slots.length) return false
    const who = { patient_id: patientId, sent_to_patient_id: patientId, source: 'offer' }
    const words = otherDayLanguage(tapped) ?? (await languageOf(service, patientId))
    if (offer.moveVisitOn) {
      const on = offer.moveVisitOn.replace('T', ' ')
      const { data: visits } = await service
        .from('appointments')
        .select('id, starts_at, clinics(timezone)')
        .eq('account_id', accountId)
        .eq('patient_id', patientId)
        .eq('status', 'booked')
        .is('deleted_at', null)
        .gte('starts_at', new Date().toISOString())
        .limit(50)
      const visit = (visits ?? []).find((v) => clinicStamp(v.starts_at, v.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE) === on)
      return visit ? sendCalendar(event, service, settings, { ...who, kind: 'move', appointment_id: visit.id }, words) : false
    }
    const type = (await loadCalendarTypes(service, settings)).find((t) => t.name === offer.typeName)
    const [first, ...rest] = offer.slots
    // At two clinics, the calendar would have to ask which: the times it was
    // offered already do.
    if (!type || !first?.clinicId || rest.some((slot) => slot.clinicId !== first.clinicId)) return false
    const together = !offer.anyChiropractor && rest.every((slot) => slot.practitionerId === first.practitionerId)
    return sendCalendar(event, service, settings, { ...who, kind: 'book', appointment_type_id: type.id, clinic_id: first.clinicId, practitioner_id: together ? first.practitionerId : null }, words)
  })
}

/** «Cambiar la cita», answering the reminder's button. */
export async function calendarForReminder(event: H3Event, service: Supa, accountId: string, sentTo: string, visit: { id: string; patient_id: string }): Promise<boolean> {
  return quietly('after a reminder', accountId, async () => {
    const settings = await loadCalendarSettings(service, accountId)
    if (!settings?.inReminder) return false
    return sendCalendar(event, service, settings, { patient_id: visit.patient_id, sent_to_patient_id: sentTo, source: 'reminder', kind: 'move', appointment_id: visit.id }, await languageOf(service, sentTo))
  })
}

/** «Reservar cita», answering the button of a message to somebody who has not been for a while. */
export async function calendarForRecall(event: H3Event, service: Supa, accountId: string, patientId: string): Promise<boolean> {
  return quietly('after a recall', accountId, async () => {
    const settings = await loadCalendarSettings(service, accountId)
    if (!settings?.inRecall) return false
    const [{ data: patient }, { data: clinics }, { count }, types] = await Promise.all([
      service.from('patients').select('clinic_id').eq('id', patientId).eq('account_id', accountId).maybeSingle(),
      service.from('clinics').select('id').eq('account_id', accountId).is('archived_at', null),
      service.from('appointments').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('patient_id', patientId).eq('status', 'booked').is('deleted_at', null).gte('starts_at', new Date().toISOString()),
      loadCalendarTypes(service, settings),
    ])
    const open = (clinics ?? []).map((c) => c.id)
    const clinicId = open.find((id) => id === patient?.clinic_id) ?? (open.length === 1 ? open[0] : null)
    if (!clinicId || count || !types.length) return false
    return sendCalendar(event, service, settings, { patient_id: patientId, sent_to_patient_id: patientId, source: 'recall', kind: 'book', clinic_id: clinicId }, await languageOf(service, patientId))
  })
}

// --- Once it is saved ---------------------------------------------------------------

interface SavedVisit {
  when: string
  line: string
  address: string | null
  firstName: string | null
}

async function readSavedVisit(service: Supa, link: CalendarLink, language: ChoiceLanguage): Promise<SavedVisit | null> {
  if (!link.appointment_id) return null
  const [{ data: visit }, region] = await Promise.all([
    service.from('appointments').select('starts_at, practitioner_name, appointment_types(name), clinics(name, address, timezone), patients(first_name)').eq('id', link.appointment_id).eq('account_id', link.account_id).maybeSingle(),
    accountRegionOf(service, link.account_id),
  ])
  if (!visit) return null
  const [date, time] = clinicStamp(visit.starts_at, visit.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE).split(' ')
  return {
    when: calendarWhenWords(language, date!, time!, region),
    line: calendarVisitLine(language, { type: visit.appointment_types?.name ?? '-', practitioner: visit.practitioner_name }),
    address: visit.clinics?.address?.replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim() || visit.clinics?.name || null,
    firstName: visit.patients?.first_name ?? null,
  }
}

/** Says in the chat what was booked, once: `told_at` belongs to whoever sets it first. */
async function tellCalendarBooked(event: H3Event, service: Supa, link: CalendarLink): Promise<void> {
  const { data: mine } = await service.from('whatsapp_calendar_links').update({ told_at: new Date().toISOString() }).eq('id', link.id).is('told_at', null).select('id')
  if (!mine?.length) return
  try {
    const language = choiceLanguage(link.language)
    const saved = await readSavedVisit(service, link, language)
    if (!saved) return
    await sendInboxMessage(event, asClinic(service, link.account_id), {
      patientId: link.sent_to_patient_id,
      text: calendarDoneMessage(language, { kind: link.kind as 'move' | 'book', firstName: saved.firstName, when: saved.when, visit: saved.line, address: saved.address }),
      sentByAi: true,
    })
  } catch (err) {
    console.error(`[whatsapp-calendar] could not confirm in the chat for account ${link.account_id}:`, (err as { statusMessage?: string }).statusMessage ?? (err as Error)?.message ?? err)
    // A new visit still gets the confirmation any online booking gets.
    if (link.kind === 'book' && link.appointment_id) await sendAppointmentConfirmation(service, link.account_id, link.appointment_id)
  }
}

/**
 * Everything a visit picked in the calendar sets off, after the phone has had
 * its answer: Meta waits ten seconds at most for a screen.
 */
export async function afterCalendarBooked(event: H3Event, service: Supa, { link, appointmentId, wasAt }: CalendarBooking): Promise<void> {
  const accountId = link.account_id
  setTimeout(() => void tellCalendarBooked(event, service, link), TELL_AFTER_MS).unref?.()
  try {
    // The times she offered are no longer waiting for an answer.
    await settleOpenOffers(service, accountId, link.sent_to_patient_id)
    const saved = await readSavedVisit(service, link, 'es')
    const { data: before } = wasAt ? await service.from('appointments').select('clinics(timezone)').eq('id', appointmentId).maybeSingle() : { data: null }
    const from = wasAt ? ` (antes ${clinicStamp(wasAt, before?.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE)})` : ''
    if (saved) await noteInConversation(service, accountId, { kind: 'patient', patientId: link.sent_to_patient_id, channel: 'whatsapp' }, `${wasAt ? 'Ha cambiado su cita' : 'Ha reservado una cita'} en el calendario de WhatsApp: ${saved.when}, ${saved.line}${from}.`)
    if (link.kind === 'move') {
      await pushAppointmentEvent(service as never, appointmentId, 'rescheduled')
      return
    }
    if (await claimStaffAlert(service, appointmentId)) await notifyStaffOfOnlineBooking(service, accountId, appointmentId)
    // Claimed and not sent: the chat says it (tellCalendarBooked).
    if (await claimAutomaticConfirmation(service, appointmentId)) await fireBookedWithoutStaff(service, accountId, appointmentId, getRequestURL(event).origin)
  } catch (err) {
    console.error(`[whatsapp-calendar] after booking for account ${accountId}:`, (err as Error)?.message ?? err)
  }
}

/**
 * The message a phone sends when the calendar closes. Whether it was one:
 * nothing else then reads it. Closed on a refusal it says nothing and is not
 * kept; finished, it is kept as what they chose, and answered with the visit.
 */
export async function receiveCalendarReply(
  event: H3Event,
  accountId: string,
  msg: Parameters<typeof readCalendarReply>[0] & { id: string },
  from: string,
  sentAt: string | null,
): Promise<boolean> {
  const reply = readCalendarReply(msg)
  if (!reply) return false
  if (reply.closed) return true
  const service = serverSupabaseServiceRole<Database>(event) as Supa
  // A flow the clinic made for itself at Meta answers here too.
  const { data: link } = await service.from('whatsapp_calendar_links').select('*').eq('id', reply.token!).eq('account_id', accountId).maybeSingle()
  if (!link) return false
  // Told already, or never finished: a message kept now would read as one
  // waiting for an answer.
  if (link.status !== 'done' || link.told_at) return true
  const language = choiceLanguage(link.language)
  const saved = await readSavedVisit(service, link, language)
  const { error } = await service.from('whatsapp_messages').insert({
    account_id: accountId,
    patient_id: link.sent_to_patient_id,
    phone_number: from,
    wamid: msg.id,
    direction: 'inbound',
    status: 'received',
    body_preview: storedMessageText(calendarChosenLine(language, saved?.when ?? '-')),
    sent_at: sentAt,
  })
  if (error) {
    if (error.code !== '23505') console.error(`[whatsapp-calendar] could not store ${msg.id} for account ${accountId}: ${error.message}`)
    return true
  }
  await tellCalendarBooked(event, service, link)
  await automationEvent(service, accountId, { patientId: link.sent_to_patient_id }, 'whatsapp.replied', getRequestURL(event).origin)
  return true
}
