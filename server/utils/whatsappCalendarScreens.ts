import type { SupabaseClient } from '@supabase/supabase-js'
import type { H3Event } from 'h3'
import type { Database } from '~/types/database.types'
import { DEFAULT_CLINIC_TIMEZONE, addDaysToDate, clinicDateOf, clinicStamp, startOfLocalDate, wallClockToUtc } from '~/utils/clinicClock'
import { choiceLanguage, type ChoiceLanguage } from '~/utils/cancellationReason'
import { typeAsksForDeposit } from '~/utils/depositRelease'
import { openBono } from '~/utils/patientReplyPrompt'
import { offeredAppointmentTypes } from '~/utils/receptionistTypes'
import type { AccountRegion } from '~/utils/money'
import {
  calendarBonoLine,
  calendarChangesMade,
  calendarFreeTimesLabel,
  calendarDayWords,
  calendarMinutes,
  calendarNoTimesOnDay,
  calendarTaken,
  calendarTimeWords,
  calendarVisitLine,
  calendarWhenWords,
  calendarWords,
} from '~/utils/whatsappCalendarWords'
import { accountRegionOf } from '~/server/utils/accountMoney'
import { resolveWindow, saveAppointmentIfFree } from '~/server/utils/publicApiAppointments'
import { loadPatientPractitioners, loadReceptionistCalendar, loadRepeatChanges, readAccountTypes, toConfig, toOfferedType } from '~/server/utils/receptionist'
import { patientServiceClient } from '~/server/utils/receptionistAudit'
import { MAX_DROPDOWN_OPTIONS, MAX_RADIO_OPTIONS, type CalendarScreen } from '~/server/utils/whatsappCalendarFlow'

// What each screen of the calendar inside WhatsApp says and offers, and the
// booking at the end of it. The patient's phone sends back what was chosen on
// the screens before; nothing of it is believed: whose calendar this is comes
// from the link's row (whatsapp_calendar_links), a visit being moved keeps its
// type, its practitioner and its clinic whatever arrives, and the time is
// looked for in the diary again before it is written.

type Supa = SupabaseClient<Database>
export type CalendarLink = Database['public']['Tables']['whatsapp_calendar_links']['Row']
type AppointmentType = NonNullable<Awaited<ReturnType<typeof readAccountTypes>>['data']>[number]

/** With nobody in particular: whoever has the time. */
const ANYONE = 'any'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export interface CalendarSettings {
  accountId: string
  accountName: string
  region: AccountRegion
  flowId: string
  inOffers: boolean
  inReminder: boolean
  inRecall: boolean
  typeIds: string[] | null
  windowDays: number
  noticeMinutes: number
}

/** The clinic's calendar settings, or null when it is not on and published for the number it has now. */
export async function loadCalendarSettings(service: Supa, accountId: string): Promise<CalendarSettings | null> {
  const [{ data }, region] = await Promise.all([
    service
      .from('accounts')
      .select(
        'name, whatsapp_phone_number_id, whatsapp_calendar_enabled, whatsapp_calendar_in_offers, whatsapp_calendar_in_reminder, whatsapp_calendar_in_recall, whatsapp_calendar_type_ids, whatsapp_calendar_window_days, whatsapp_calendar_notice_minutes, whatsapp_calendar_flow_id, whatsapp_calendar_phone_number_id',
      )
      .eq('id', accountId)
      .maybeSingle(),
    accountRegionOf(service, accountId),
  ])
  if (!data?.whatsapp_calendar_enabled || !data.whatsapp_calendar_flow_id) return null
  if (!data.whatsapp_phone_number_id || data.whatsapp_calendar_phone_number_id !== data.whatsapp_phone_number_id) return null
  return {
    accountId,
    accountName: data.name,
    region,
    flowId: data.whatsapp_calendar_flow_id,
    inOffers: data.whatsapp_calendar_in_offers,
    inReminder: data.whatsapp_calendar_in_reminder,
    inRecall: data.whatsapp_calendar_in_recall,
    typeIds: data.whatsapp_calendar_type_ids,
    windowDays: data.whatsapp_calendar_window_days,
    noticeMinutes: data.whatsapp_calendar_notice_minutes,
  }
}

/**
 * The visits a patient may book here: the ones booked online by somebody who
 * has been before. Never a first visit, a class, one that asks for a deposit
 * (it is paid on a page this has no way to open) or one for children or
 * referrals, which need more than a day and a time.
 */
export function calendarTypes<T extends Pick<AppointmentType, 'id' | 'name' | 'archived_at' | 'sort_order' | 'stage' | 'online_bookable_by' | 'for_minors' | 'for_referrals' | 'class_capacity'>>(
  all: T[],
  chosen: string[] | null,
  bookedOnline: (type: T) => boolean,
): T[] {
  return offeredAppointmentTypes(all, chosen ?? []).filter(
    (type) =>
      bookedOnline(type) &&
      !type.stage?.startsWith('first_visit') &&
      type.online_bookable_by !== 'new_patients' &&
      !type.for_minors &&
      !type.for_referrals &&
      type.class_capacity == null &&
      !typeAsksForDeposit(type, 'online'),
  )
}

export async function loadCalendarTypes(service: Supa, settings: Pick<CalendarSettings, 'accountId' | 'typeIds'>): Promise<AppointmentType[]> {
  const [{ data, error }, { data: online }] = await Promise.all([
    readAccountTypes(service, settings.accountId),
    service.from('appointment_types').select('id').eq('account_id', settings.accountId).eq('online_booking_enabled', true),
  ])
  if (error) throw new Error(`could not read the visit types: ${error.message}`)
  const ids = new Set((online ?? []).map((type) => type.id))
  return calendarTypes(data ?? [], settings.typeIds, (type) => ids.has(type.id))
}

// --- One request ---------------------------------------------------------------

interface Session {
  service: Supa
  settings: CalendarSettings
  link: CalendarLink
  language: ChoiceLanguage
  clinic: { id: string; name: string; address: string | null; timeZone: string }
  /** The visit being moved, as it is now; null for a new one, and for one that can no longer be moved. */
  visit: { id: string; startsAt: string; typeId: string; practitionerId: string | null; practitionerName: string | null } | null
}

interface Choice {
  type: AppointmentType
  practitioner: { id: string; name: string } | null
}

export interface ScreenAnswer {
  screen: CalendarScreen | 'SUCCESS'
  data: Record<string, unknown>
}

const oneLine = (value: string | null | undefined) => (value ?? '').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim()
/** Meta refuses the whole screen over an empty text or one too long. */
const fit = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value) || '-'

async function openSession(service: Supa, settings: CalendarSettings, link: CalendarLink): Promise<Session | null> {
  const { data: appt } = link.appointment_id
    ? await service
        .from('appointments')
        .select('id, starts_at, status, deleted_at, class_session_id, clinic_id, appointment_type_id, practitioner_id, team_members(full_name)')
        .eq('id', link.appointment_id)
        .eq('account_id', settings.accountId)
        .maybeSingle()
    : { data: null }
  const clinicId = appt?.clinic_id ?? link.clinic_id
  if (!clinicId) return null
  const { data: clinic } = await service.from('clinics').select('id, name, address, timezone').eq('id', clinicId).eq('account_id', settings.accountId).is('archived_at', null).maybeSingle()
  if (!clinic) return null
  // One that starts within the clinic's notice is the clinic's to move.
  const movable =
    link.kind === 'move' && appt && appt.status === 'booked' && !appt.deleted_at && !appt.class_session_id && appt.appointment_type_id && new Date(appt.starts_at).getTime() > Date.now() + settings.noticeMinutes * 60_000
  return {
    service,
    settings,
    link,
    language: choiceLanguage(link.language),
    clinic: { id: clinic.id, name: clinic.name, address: oneLine(clinic.address) || null, timeZone: clinic.timezone || DEFAULT_CLINIC_TIMEZONE },
    visit: movable ? { id: appt.id, startsAt: appt.starts_at, typeId: appt.appointment_type_id!, practitionerId: appt.practitioner_id, practitionerName: oneLine(appt.team_members?.full_name) || null } : null,
  }
}

/** When something is, in the patient's words: "jueves, 7 de enero, 10:45". */
function whenOf(session: Session, iso: string): string {
  const [date, time] = clinicStamp(iso, session.clinic.timeZone).split(' ')
  return calendarWhenWords(session.language, date!, time!, session.settings.region)
}

/** Who may be asked for: their own first, then the rest who are booked online at that clinic. */
async function practitionersToChoose(session: Session, types: AppointmentType[]): Promise<{ id: string; name: string }[]> {
  const { service, settings, link, clinic } = session
  const [{ data }, own] = await Promise.all([
    service
      .from('team_members')
      .select('id, full_name, team_member_clinics(clinic_id)')
      .eq('account_id', settings.accountId)
      .eq('is_practitioner', true)
      .eq('online_booking_enabled', true)
      .is('deleted_at', null)
      .order('full_name'),
    loadPatientPractitioners(service, settings.accountId, link.patient_id, []),
  ])
  const does = (id: string) => types.some((type) => !type.practitioner_ids?.length || type.practitioner_ids.includes(id))
  // Nobody linked to any clinic works at all of them.
  const works = (clinics: { clinic_id: string }[] | null) => !clinics?.length || clinics.some((c) => c.clinic_id === clinic.id)
  const list = (data ?? []).filter((p) => does(p.id) && works(p.team_member_clinics)).map((p) => ({ id: p.id, name: oneLine(p.full_name) || '-' }))
  const theirs = new Set(own ?? [])
  return [...list.filter((p) => theirs.has(p.id)), ...list.filter((p) => !theirs.has(p.id))]
}

/**
 * The type and practitioner this calendar is for, from its row or from what
 * was chosen on the first screen; null when what arrived is not one of the
 * choices given.
 */
async function readChoice(session: Session, data: Record<string, unknown>): Promise<Choice | null> {
  const { service, settings, link, visit } = session
  if (link.kind === 'move') {
    if (!visit) return null
    const { data: types } = await readAccountTypes(service, settings.accountId)
    const type = (types ?? []).find((t) => t.id === visit.typeId)
    return type ? { type, practitioner: visit.practitionerId ? { id: visit.practitionerId, name: visit.practitionerName ?? '-' } : null } : null
  }
  const types = await loadCalendarTypes(service, settings)
  const type = types.find((t) => t.id === (link.appointment_type_id ?? data.type))
  if (!type) return null
  const wanted = link.practitioner_id ?? (link.appointment_type_id ? ANYONE : data.practitioner)
  if (wanted === ANYONE) return { type, practitioner: null }
  const practitioner = (await practitionersToChoose(session, types)).find((p) => p.id === wanted)
  return practitioner ? { type, practitioner } : null
}

const carried = (choice: Choice) => ({ type: choice.type.id, practitioner: choice.practitioner?.id ?? ANYONE })

/** Free times by day at the clinic, for that visit with that person (or with anyone). */
async function freeTimes(session: Session, choice: Choice, only?: string): Promise<Map<string, string[]>> {
  const { service, settings, clinic, link } = session
  const who = choice.practitioner?.id ?? null
  // Somebody who does not do this visit: the diary would widen to those who
  // do, and the time would be another person's (loadReceptionistCalendar).
  if (who && choice.type.practitioner_ids?.length && !choice.type.practitioner_ids.includes(who)) return new Map()
  // «Sala abierta» where nobody in particular can be asked for.
  const onDutyWith = choice.type.on_duty && choice.type.on_duty_choice === false ? null : who
  const now = new Date()
  const config = { ...toConfig(null), clinicIds: [clinic.id], minimumNoticeMinutes: settings.noticeMinutes, bookingWindowDays: settings.windowDays }
  const [calendar, { data: others }] = await Promise.all([
    loadReceptionistCalendar(
      service,
      settings.accountId,
      config,
      [toOfferedType(choice.type)],
      now,
      { from: only ? startOfLocalDate(only, clinic.timeZone) : now, days: only ? 1 : settings.windowDays, maxTimesPerList: 20_000 },
      who ? [who] : null,
      undefined,
      onDutyWith,
    ),
    service.from('appointments').select('id, starts_at').eq('account_id', settings.accountId).eq('patient_id', link.patient_id).eq('status', 'booked').is('deleted_at', null).gte('starts_at', now.toISOString()).limit(200),
  ])
  if (!calendar.availability) throw new Error('could not read the diary')
  // Never two of their visits on one day.
  const taken = new Set((others ?? []).filter((a) => a.id !== session.visit?.id).map((a) => clinicDateOf(new Date(a.starts_at), clinic.timeZone)))
  const last = addDaysToDate(clinicDateOf(now, clinic.timeZone), settings.windowDays)
  const days = new Map<string, Set<string>>()
  for (const group of calendar.availability.groups) {
    if (group.clinicId !== clinic.id) continue
    for (const day of group.days) {
      if (taken.has(day.date) || day.date > last || (only && day.date !== only) || !day.times.length) continue
      const times = days.get(day.date) ?? new Set<string>()
      for (const time of day.times) times.add(time)
      days.set(day.date, times)
    }
  }
  return new Map([...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, times]) => [date, [...times].sort()]))
}

/** Who that time is with: the one asked for, or whoever has it, their own practitioner first. Undefined when it has gone. */
async function whoHasTime(session: Session, choice: Choice, day: string, time: string): Promise<{ id: string; name: string } | null | undefined> {
  const has = async (practitioner: Choice['practitioner']) => (await freeTimes(session, { ...choice, practitioner }, day)).get(day)?.includes(time) ?? false
  if (choice.practitioner) return (await has(choice.practitioner)) ? choice.practitioner : undefined
  if (choice.type.on_duty && (await has(null))) return null
  for (const practitioner of await practitionersToChoose(session, [choice.type])) if (await has(practitioner)) return practitioner
  return undefined
}

// --- The screens -----------------------------------------------------------------

function notice(language: ChoiceLanguage, heading: string, text: string, visit?: { when: string; line: string }): ScreenAnswer {
  const w = calendarWords(language)
  return {
    screen: 'NOTICE',
    data: { heading: fit(heading, 80), text, has_visit: Boolean(visit), visit_label: w.sameVisit, when: visit?.when ?? '-', visit: visit?.line ?? '-', button: w.backToChat },
  }
}

/** The changes they have made, when this one is the clinic's to arrange; null when they may go on. */
async function changesUsedUp(session: Session): Promise<number | null> {
  const { count, limits } = await loadRepeatChanges(session.service, session.settings.accountId, session.link.patient_id, session.clinic.timeZone)
  return count >= limits[session.link.kind === 'move' ? 'move' : 'book'] ? count : null
}

/** Whether this patient could go through with one: the same questions the last screen asks. */
export async function calendarCanStart(service: Supa, settings: CalendarSettings, link: CalendarLink): Promise<boolean> {
  const session = await openSession(service, settings, link)
  if (!session || (link.kind === 'move' && !session.visit)) return false
  return (await changesUsedUp(session)) === null
}

async function firstScreen(session: Session): Promise<ScreenAnswer> {
  const { language, link, visit } = session
  const w = calendarWords(language)
  if (link.kind === 'move' && !visit) return notice(language, w.goneTitle, w.goneText)
  const used = await changesUsedUp(session)
  if (used !== null) {
    if (!visit) return notice(language, calendarChangesMade(language, used), w.limitBookText)
    const { data: types } = await session.service.from('appointment_types').select('name').eq('id', visit.typeId).maybeSingle()
    return notice(language, calendarChangesMade(language, used), w.limitText, { when: whenOf(session, visit.startsAt), line: calendarVisitLine(language, { type: types?.name ?? w.visit, practitioner: visit.practitionerName }) })
  }

  let choice: Choice | null
  if (link.kind === 'book' && !link.appointment_type_id) {
    const types = (await loadCalendarTypes(session.service, session.settings)).slice(0, MAX_RADIO_OPTIONS)
    if (!types.length) return notice(language, w.noTimesTitle, w.noTimesText)
    const practitioners = await practitionersToChoose(session, types)
    if (types.length > 1 || practitioners.length > 1) {
      return {
        screen: 'TYPE',
        data: {
          heading: w.whatDoYouNeed,
          types_label: w.visitType,
          types: types.map((type) => ({ id: type.id, title: fit(type.name, 30) })),
          practitioners_label: w.withWhom,
          practitioners: [...practitioners.slice(0, MAX_RADIO_OPTIONS - 1).map((p) => ({ id: p.id, title: fit(p.name, 30) })), ...(practitioners.length === 1 ? [] : [{ id: ANYONE, title: fit(w.anyone, 30) }])],
          button: w.continue,
        },
      }
    }
    choice = { type: types[0]!, practitioner: practitioners[0] ?? null }
  } else {
    choice = await readChoice(session, {})
  }
  if (!choice) return notice(language, w.goneTitle, w.goneText)
  return (await dayScreen(session, choice, 'DAY')) ?? notice(language, w.noTimesTitle, w.noTimesText)
}

/** Null when no day has a free time. */
async function dayScreen(session: Session, choice: Choice, screen: 'DAY' | 'DAY_AFTER_TYPE'): Promise<ScreenAnswer | null> {
  const { language } = session
  const w = calendarWords(language)
  const dates = [...(await freeTimes(session, choice)).keys()]
  if (!dates.length) return null
  const free = new Set(dates)
  const unavailable: string[] = []
  for (let date = dates[0]!; date < dates.at(-1)!; date = addDaysToDate(date, 1)) if (!free.has(date)) unavailable.push(date)
  return {
    screen,
    data: {
      ...carried(choice),
      heading: w.chooseDay,
      visit: calendarVisitLine(language, { type: choice.type.name, practitioner: choice.practitioner?.name ?? null }),
      label: w.chooseDay,
      helper: fit(calendarNoTimesOnDay(language, choice.practitioner?.name ?? null), 80),
      min_date: dates[0],
      max_date: dates.at(-1),
      unavailable,
      write_us: w.noDayWrite,
      button: w.seeTimes,
    },
  }
}

async function hourScreen(session: Session, choice: Choice, day: string, error?: string): Promise<ScreenAnswer> {
  const { language, settings } = session
  const w = calendarWords(language)
  const times = (await freeTimes(session, choice, day)).get(day) ?? []
  const options = times.slice(0, MAX_DROPDOWN_OPTIONS).map((time) => ({ id: time, title: calendarTimeWords(language, time, settings.region) }))
  // Meta wants an option in each list, the hidden one included.
  const none = [{ id: 'none', title: '-' }]
  const few = options.length > 0 && options.length <= MAX_RADIO_OPTIONS
  const many = options.length > MAX_RADIO_OPTIONS
  return {
    screen: 'HOUR',
    data: {
      ...carried(choice),
      day,
      heading: fit(calendarDayWords(language, day, settings.region), 80),
      label: fit(calendarFreeTimesLabel(language, choice.practitioner?.name ?? null), 30),
      few,
      many,
      few_times: few ? options : none,
      many_times: many ? options : none,
      write_us: w.noTimeWrite,
      button: w.continue,
      ...(error ? { error_message: error } : {}),
    },
  }
}

async function reviewScreen(session: Session, choice: Choice, day: string, time: string, error?: string): Promise<ScreenAnswer> {
  const { service, settings, language, clinic, visit, link } = session
  const w = calendarWords(language)
  const startsAt = new Date(wallClockToUtc(day, time, clinic.timeZone)).toISOString()
  const [window, { data: bonos }] = await Promise.all([
    resolveWindow(service, settings.accountId, { startsAt, appointmentTypeId: choice.type.id, practitionerId: choice.practitioner?.id }),
    visit ? Promise.resolve({ data: null }) : service.from('package_purchases').select('package_name, sessions_total, sessions_used').eq('account_id', settings.accountId).eq('patient_id', link.patient_id).eq('is_closed', false),
  ])
  const minutes = Math.round((new Date(window.endsAt).getTime() - new Date(window.startsAt).getTime()) / 60_000)
  const bono = openBono(bonos)
  return {
    screen: 'REVIEW',
    data: {
      ...carried(choice),
      day,
      time,
      heading: w.review,
      moves: Boolean(visit),
      before_label: w.before,
      before: visit ? whenOf(session, visit.startsAt) : '-',
      when_label: visit ? w.now : w.when,
      when: calendarWhenWords(language, day, time, settings.region),
      visit_label: w.visit,
      visit: calendarMinutes(choice.type.name, minutes),
      has_practitioner: Boolean(choice.practitioner),
      practitioner_label: w.practitioner,
      practitioner_name: choice.practitioner?.name ?? '-',
      where_label: w.where,
      where: [clinic.name, clinic.address].filter(Boolean).join(', '),
      has_payment: Boolean(bono),
      payment_label: w.payment,
      payment: bono ? calendarBonoLine(language, bono.sessionsLeft) : '-',
      button: visit ? w.confirmMove : w.confirmBooking,
      ...(error ? { error_message: error } : {}),
    },
  }
}

const finished = (link: CalendarLink): ScreenAnswer => ({ screen: 'SUCCESS', data: { extension_message_response: { params: { flow_token: link.id } } } })

export interface CalendarBooking {
  link: CalendarLink
  appointmentId: string
  /** When it was, for a move. */
  wasAt: string | null
}

/** Writes the visit. The link is taken first, so a second tap on the button never books twice. */
async function saveScreen(event: H3Event, session: Session, choice: Choice, day: string, time: string, onBooked: (booking: CalendarBooking) => void): Promise<ScreenAnswer> {
  const { service, settings, link, language, clinic, visit } = session
  const w = calendarWords(language)
  const { data: mine } = await service.from('whatsapp_calendar_links').update({ status: 'saving' }).eq('id', link.id).eq('status', 'open').select('id')
  if (!mine?.length) return reviewScreen(session, choice, day, time, w.saving)
  const release = () => service.from('whatsapp_calendar_links').update({ status: 'open' }).eq('id', link.id)
  try {
    const used = await changesUsedUp(session)
    if (used !== null) {
      await release()
      return await reviewScreen(session, choice, day, time, `${calendarChangesMade(language, used)}. ${visit ? w.limitText : w.limitBookText}`)
    }
    const who = await whoHasTime(session, choice, day, time)
    if (who === undefined) {
      await release()
      return await hourScreen(session, choice, day, calendarTaken(language, calendarTimeWords(language, time, settings.region)))
    }
    const window = await resolveWindow(service, settings.accountId, { startsAt: new Date(wallClockToUtc(day, time, clinic.timeZone)).toISOString(), appointmentTypeId: choice.type.id, practitionerId: who?.id })
    const at = { starts_at: window.startsAt, ends_at: window.endsAt, practitioner_id: who?.id ?? null, practitioner_name: who?.name ?? null }
    let appointmentId: string
    try {
      // As the patient: it is their change, and counts as one (patient_change_state).
      appointmentId = await saveAppointmentIfFree(
        patientServiceClient(event),
        settings.accountId,
        visit?.id ?? null,
        visit ? { ...at, rescheduled: true } : { ...at, patient_id: link.patient_id, clinic_id: clinic.id, appointment_type_id: choice.type.id, status: 'booked', source: 'online' },
        { checkOverlap: true, checkBlocks: true },
      )
    } catch (err) {
      await release()
      if ((err as { type?: string; code?: string }).type === 'conflict' || (err as { code?: string }).code === 'conflict') {
        return await hourScreen(session, choice, day, calendarTaken(language, calendarTimeWords(language, time, settings.region)))
      }
      throw err
    }
    const { data: done } = await service.from('whatsapp_calendar_links').update({ status: 'done', appointment_id: appointmentId }).eq('id', link.id).select('*').single()
    onBooked({ link: done ?? { ...link, status: 'done', appointment_id: appointmentId }, appointmentId, wasAt: visit?.startsAt ?? null })
    return finished(link)
  } catch (err) {
    // Only an unfinished one goes back: a visit already written stays written.
    await service.from('whatsapp_calendar_links').update({ status: 'open' }).eq('id', link.id).eq('status', 'saving')
    console.error(`[whatsapp-calendar] could not save for account ${settings.accountId}:`, (err as Error)?.message ?? err)
    return reviewScreen(session, choice, day, time, w.failed)
  }
}

export interface FlowRequest {
  action?: string
  screen?: string
  data?: Record<string, unknown> | null
  flow_token?: string
}

/** What the phone sends for a chosen day: a date, or from older ones the milliseconds of its midnight. */
export function readChosenDay(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value)
  if (DAY.test(text)) return text
  if (!/^\d{12,13}$/.test(text)) return null
  return new Date(Number(text)).toISOString().slice(0, 10)
}

/** The screen that answers a request from the phone. */
export async function answerCalendar(event: H3Event, service: Supa, accountId: string, request: FlowRequest, onBooked: (booking: CalendarBooking) => void): Promise<ScreenAnswer> {
  const token = request.flow_token ?? ''
  const [settings, { data: link }] = await Promise.all([
    loadCalendarSettings(service, accountId),
    UUID.test(token) ? service.from('whatsapp_calendar_links').select('*').eq('id', token).eq('account_id', accountId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const language = choiceLanguage(link?.language)
  const w = calendarWords(language)
  const data = request.data ?? {}
  if (link?.status === 'done') return data.step === 'save' ? finished(link) : notice(language, w.doneTitle, w.doneText)
  const session = settings && link && new Date(link.expires_at) > new Date() ? await openSession(service, settings, link) : null
  if (!session) return notice(language, w.expiredTitle, w.expiredText)

  if (request.action === 'INIT' || request.action === 'BACK' || !data.step) return firstScreen(session)

  const choice = await readChoice(session, data)
  if (!choice) return notice(language, w.goneTitle, w.goneText)

  if (data.step === 'type') {
    const day = await dayScreen(session, choice, 'DAY_AFTER_TYPE')
    if (day) return day
    // Nothing with that person: the same screen, saying so.
    const again = await firstScreen(session)
    return { ...again, data: { ...again.data, error_message: `${w.noTimesTitle}. ${w.noTimesText}` } }
  }

  const day = readChosenDay(data.day)
  const from = request.screen === 'DAY_AFTER_TYPE' ? 'DAY_AFTER_TYPE' as const : 'DAY' as const
  if (!day) {
    const again = await dayScreen(session, choice, from)
    return again ? { ...again, data: { ...again.data, error_message: w.pickDay } } : notice(language, w.noTimesTitle, w.noTimesText)
  }
  if (data.step === 'day') return hourScreen(session, choice, day)

  const time = [data.time, data.few_time, data.many_time].find((value): value is string => typeof value === 'string' && TIME.test(value))
  if (!time) return hourScreen(session, choice, day, w.pickTime)
  if (data.step === 'hour') return reviewScreen(session, choice, day, time)
  return saveScreen(event, session, choice, day, time, onBooked)
}
