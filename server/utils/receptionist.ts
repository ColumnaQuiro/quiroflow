import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { isRoomBlock, readClinicRoomsClosed } from '~/server/utils/clinicClosures'
import { readOpenRoomNeeds, readOpenRoomSlots } from '~/server/utils/openRoomSlots'
import { escalationSection } from '~/utils/receptionistBaseRules'
import { separateWork, type PromptClinic, type SeparateWork } from '~/utils/receptionistClinic'
import { QUESTIONS_ASKED_LINE, questionsFirstSection, type QuestionsFirst } from '~/utils/receptionistQuestionsFirst'
import { CONFIRM_BEFORE_BOOKING, changeLimits, type ChangeLimits, matchChiropractor, type PhoneSharer, audienceSection, minorsSection, newPatientDetailsSection, offeredAppointmentTypes, laterPricesSection, offeredTypesSection, referralSection, rescheduleSection, repeatChangeSection, changeDaysWithoutComing, REPEAT_CHANGE_WINDOW_DAYS, type DiaryChange, someoneTheyBringSection, type PromptPackage, type BookedVisit, type PromptChild, type PromptType, type ReceptionistAudience } from '~/utils/receptionistTypes'
import { WAITLIST_SECTION } from '~/utils/receptionistHistory'
import { usualPartOfDay, usualPartOfDaySection, USUAL_PART_VISITS } from '~/utils/receptionistHabits'
import type { PartOfDay } from '~/utils/receptionistFullClaims'
import { leadFormSection, leadOriginSection, type LeadFormAnswer, type LeadOrigin } from '~/utils/receptionistLeadOrigin'
import { readInstallmentOptions } from '~/utils/bonoInstallments'
import { CONFIDENTIALITY_SECTION, promptSafeName } from '~/utils/receptionistGuard'
import { clinicPromptPart, ROLE_HEADING, type ReceptionistPrompt } from '~/utils/receptionistPrompt'
import {
  hasFreeTimes,
  receptionistBookingSection,
  receptionistClockSection,
  receptionistSlotGroups,
  type ReceptionistAvailability,
  type SlotBlock,
  type SlotType,
} from '~/utils/receptionistSlots'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, clinicStamp, startOfLocalDate } from '~/utils/clinicClock'
import { practitionerHoursAt, type BusinessHours, type DayHoursRow } from '~/utils/businessHours'
import { offeredAtClinic } from '~/utils/typeClinics'
import { closedTeamDates, hoursTheTeamAnswers, teamAnswersOn, TEAM_BACK_MAX_DAYS, type TeamBackOn } from '~/utils/receptionistHandover'
import { teamProposedHolds } from '~/server/utils/receptionistTeamHolds'
import type { OnlineBookingWindows } from '~/utils/bookingSlots'
import { patientAge } from '~/utils/patientAge'
import { typeAsksForDeposit } from '~/utils/depositRelease'
import type { MoneyCurrency } from '~/utils/money'
import { accountCurrency } from '~/server/utils/accountMoney'
import { hasReceptionist } from '~/server/utils/requireGrowth'
import { TRIAL_ALLOWANCE_COLUMNS, trialAllowanceUsedUp } from '~/server/utils/receptionistUsage'
import { effectiveSheet, sheetCards, type KnowledgeSheet } from '~/utils/receptionistKnowledge'

export type { LeadOrigin }

// Shared shape and defaults for the AI receptionist's configuration, plus the
// system prompt built from it.

export interface KnowledgeCard {
  id: string
  title: string
  lines: string[]
  footnote?: string
}

export interface EscalationRule {
  rule: string
  action: string
}

export interface ReceptionistConfig {
  enabled: boolean
  personaName: string
  languages: string[]
  tone: string
  neverSays: string
  /**
   * What it knows, as the cards the prompt reads: rendered from
   * `knowledgeSheet` (utils/receptionistKnowledge.ts sheetCards), one per
   * section with anything in it. Not edited directly any more.
   */
  knowledge: KnowledgeCard[]
  /** "Lo que sabe": the sheet the clinic fills in, or its old cards read into one until it saves. */
  knowledgeSheet: KnowledgeSheet
  /** Whether the clinic has saved the sheet; until then the page offers the interview to set it up. */
  knowledgeSheetSaved: boolean
  qualificationQuestions: string[]
  escalationRules: EscalationRule[]
  bookingWindowDays: number
  minimumNoticeMinutes: number
  slotsPerReply: number
  bookableAppointmentTypeIds: string[]
  /** receptionist_config.clinic_ids: the clinics whose visits it arranges; empty for every clinic. */
  clinicIds: string[]
  /** Greets someone new and asks qualificationQuestions before any price or time (utils/receptionistQuestionsFirst.ts). */
  questionsFirst: boolean
  afterHours: boolean
  missedCallTextBack: boolean
  answerDuringHours: boolean
  /** False: it answers leads only, and patients' messages are the team's (20261216085929). */
  answersPatients: boolean
  /** True: on its own it answers only leads that came from an ad (cameFromAd). */
  adLeadsOnly: boolean
  /** Whole messages it leaves alone -- "Confirmar", "Gracias" (isNoReplyMessage). */
  noReplyPhrases: string[]
  /** Replies a month after which it writes no more; null for no ceiling. */
  monthlyReplyLimit: number | null
  /** The type offered to someone back after a long break with no bono (returningPatientSection); null for none. */
  reactivationAppointmentTypeId: string | null
  /** When the row last changed: the settings screen sends it back, so a save from a stale screen is refused (config.put). */
  updatedAt: string | null
}

/** The clinic's chosen tone, as an instruction. Shared with review replies
 * so the two voices are the same voice. */
export function toneWording(tone: string) {
  return TONE_WORDING[tone] ?? TONE_WORDING.warm_brief!
}

const TONE_WORDING: Record<string, string> = {
  warm_brief: 'Courteous and brief. Two or three sentences at most.',
  clinical: 'Precise and clinical. No small talk.',
  chatty: 'Friendly and conversational.',
  formal: 'Formal Spanish, addressing the patient as "usted".',
}

/**
 * Reads the account's config, creating the default row on first use.
 *
 * The default row has enabled=false. A receptionist that started answering
 * patients because somebody opened the settings screen would be the worst
 * failure this feature could have.
 */
export async function loadReceptionistConfig(supabase: SupabaseClient<Database>, accountId: string): Promise<ReceptionistConfig> {
  const { data } = await supabase.from('receptionist_config').select('*').eq('account_id', accountId).maybeSingle()

  if (!data) {
    await supabase.from('receptionist_config').insert({ account_id: accountId }).select('account_id').maybeSingle()
    const { data: created } = await supabase.from('receptionist_config').select('*').eq('account_id', accountId).maybeSingle()
    if (created) return toConfig(created)
    // The insert can be refused by RLS for a member without the Growth
    // permission. Reading defaults is still correct for them.
    return toConfig(null)
  }

  return toConfig(data)
}

type Row = Database['public']['Tables']['receptionist_config']['Row']

export function toConfig(row: Row | null): ReceptionistConfig {
  // The saved sheet, or the old free cards read into one (sheetFromCards):
  // either way the prompt gets cards rendered from a sheet, so a clinic that
  // has not opened the new tab is told the same as one that has.
  const sheet = effectiveSheet(row?.knowledge_sheet ?? null, row?.knowledge ?? [])
  return {
    enabled: row?.enabled ?? false,
    personaName: row?.persona_name ?? 'Alba',
    languages: row?.languages ?? ['es', 'en'],
    tone: row?.tone ?? 'warm_brief',
    neverSays: row?.never_says ?? '',
    knowledge: sheetCards(sheet),
    knowledgeSheet: sheet,
    knowledgeSheetSaved: row?.knowledge_sheet != null,
    qualificationQuestions: (row?.qualification_questions as string[] | null) ?? [],
    escalationRules: (row?.escalation_rules as EscalationRule[] | null) ?? [],
    bookingWindowDays: row?.booking_window_days ?? 14,
    minimumNoticeMinutes: row?.minimum_notice_minutes ?? 120,
    slotsPerReply: row?.slots_per_reply ?? 2,
    bookableAppointmentTypeIds: row?.bookable_appointment_type_ids ?? [],
    clinicIds: row?.clinic_ids ?? [],
    questionsFirst: row?.questions_first ?? false,
    afterHours: row?.after_hours ?? false,
    missedCallTextBack: row?.missed_call_text_back ?? true,
    answerDuringHours: row?.answer_during_hours ?? false,
    answersPatients: row?.answers_patients ?? true,
    adLeadsOnly: row?.ad_leads_only ?? false,
    noReplyPhrases: row?.no_reply_phrases ?? [],
    monthlyReplyLimit: row?.monthly_reply_limit ?? null,
    reactivationAppointmentTypeId: row?.reactivation_appointment_type_id ?? null,
    updatedAt: row?.updated_at ?? null,
  }
}

/** A type as the prompt and the settings screen name it. */
export interface OfferedType extends PromptType {
  id: string
  /** appointment_types.practitioner_ids: only these do it; empty for everyone. */
  practitionerIds?: string[]
  /** appointment_types.clinic_ids, only when it has them: offered at these clinics only. */
  clinicIds?: string[]
  /** appointment_types.online_booking_windows: the only times it is offered online; null for any free time. */
  onlineWindows?: OnlineBookingWindows | null
  /** Seen by whoever is on duty at a clinic with «Sala abierta» (appointment_types.on_duty); only when it is. */
  onDuty?: boolean
  /** With onDuty: whether the patient may ask for somebody all the same (on_duty_choice). */
  onDutyChoice?: boolean
  /** appointment_types.places_per_slot, only when above one: how many it takes at one start. */
  placesPerSlot?: number
  /** appointment_types.capacity_units, only when above one: how much of a practitioner's capacity it takes. */
  capacityUnits?: number
  /**
   * The deposit the receptionist asks for before booking it
   * (deposit_on_every_booking, utils/depositRelease.ts), only where there is
   * one: the type's deposit, or its price; and the hours they have to pay.
   */
  deposit?: { amountCents: number; hoursToPay: number | null; currency?: MoneyCurrency }
}

/**
 * The appointment types this account's receptionist may offer, read at the
 * moment of use. See utils/receptionistTypes.ts for what an empty list means
 * and why archived types are filtered here rather than when archived.
 *
 * Fails closed: if the types cannot be read, the answer is "none", and the
 * prompt then tells the model to hand booking to a colleague. Offering a type
 * the clinic has since archived or withheld is the failure this exists to
 * prevent, so an unreadable list must not turn into an unrestricted one.
 */
export async function loadOfferedTypes(supabase: SupabaseClient<Database>, accountId: string, config: ReceptionistConfig): Promise<OfferedType[]> {
  const [{ data, error }, currency] = await Promise.all([readAccountTypes(supabase, accountId), accountCurrency(supabase, accountId)])
  if (error) {
    console.error('[receptionist] could not read appointment types:', error.message)
    return []
  }
  // Its prices are said in the account's currency (accounts.region).
  const offered = offeredAppointmentTypes(data ?? [], config.bookableAppointmentTypeIds).map((type) => toOfferedType(type, currency))
  // A practitioner's own price for a type (Settings > Appointment types >
  // per practitioner): the prompt says the price may differ rather than
  // quote one that is wrong for them.
  const { data: overrides } = await supabase.from('appointment_type_overrides').select('appointment_type_id, price_cents').eq('account_id', accountId).not('price_cents', 'is', null)
  const varies = new Set(((overrides ?? []) as { appointment_type_id: string; price_cents: number }[]).filter((o) => offered.some((t) => t.id === o.appointment_type_id && t.priceCents !== o.price_cents)).map((o) => o.appointment_type_id))
  return offered.map((type) => (varies.has(type.id) ? { ...type, priceVaries: true } : type))
}

/**
 * Each open clinic's address, contact and hours (clinicDetailsSection): its
 * settings, and the hours of the practitioners who take bookings there --
 * the same people loadReceptionistCalendar offers times with.
 */
export async function loadClinicDetails(supabase: SupabaseClient<Database>, accountId: string, config?: Pick<ReceptionistConfig, 'clinicIds'>): Promise<PromptClinic[]> {
  const [{ data: clinics, error }, { data: practitioners }] = await Promise.all([
    supabase.from('clinics').select('id, name, address, phone, email, business_hours').eq('account_id', accountId).is('archived_at', null).order('created_at'),
    supabase
      .from('team_members')
      .select('id, full_name, business_hours, team_member_clinics(clinic_id, business_hours)')
      .eq('account_id', accountId)
      .eq('is_practitioner', true)
      .eq('online_booking_enabled', true)
      .is('deleted_at', null),
  ])
  if (error) {
    console.error('[receptionist] could not read clinics:', error.message)
    return []
  }
  const staff = (practitioners ?? []) as unknown as { id: string; full_name: string | null; business_hours: BusinessHours | null; team_member_clinics: { clinic_id: string; business_hours: BusinessHours | null }[] | null }[]
  const oneOff = await loadOneOffDays(supabase, accountId, staff.map((p) => p.id))
  return ((clinics ?? []) as { id: string; name: string; address: string | null; phone: string | null; email: string | null; business_hours: BusinessHours | null }[]).map((c) => ({
    name: c.name,
    address: c.address,
    phone: c.phone,
    email: c.email,
    clinicHours: c.business_hours,
    // Only where the clinic chose: at every one of them, nothing is said.
    ...(config?.clinicIds?.length ? { arrangesVisits: offeredAtClinic(config.clinicIds, c.id) } : {}),
    // Each one's hours AT this clinic, where they have a week per location.
    practitionerHours: staff.filter((p) => (p.team_member_clinics ?? []).some((tmc) => tmc.clinic_id === c.id)).map((p) => practitionerHoursAt(c.id, c.business_hours, p.business_hours, p.team_member_clinics)),
    practitioners: staff.filter((p) => (p.team_member_clinics ?? []).some((tmc) => tmc.clinic_id === c.id)).map((p) => ({ fullName: p.full_name ?? '', hours: practitionerHoursAt(c.id, c.business_hours, p.business_hours, p.team_member_clinics), oneOffDays: oneOff.get(p.id) ?? [] })),
  }))
}

/** How far ahead one-off days are told: the longest booking window a clinic can set, and then some. */
const ONE_OFF_DAYS_AHEAD = 45

/**
 * Each practitioner's one-off days (shift_days) from today on: a day opened
 * outside their week, or a day off inside it (oneOffDaysNote). Empty when
 * they cannot be read -- the week alone is then what the prompt says, as
 * before.
 */
export async function loadOneOffDays(supabase: SupabaseClient<Database>, accountId: string, ids: string[], now = new Date()): Promise<Map<string, DayHoursRow[]>> {
  const out = new Map<string, DayHoursRow[]>()
  if (!ids.length) return out
  const from = now.toISOString().slice(0, 10)
  const to = new Date(now.getTime() + ONE_OFF_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10)
  const { data, error } = await (supabase as any).from('shift_days').select('team_member_id, day, ranges, like_weekday').eq('account_id', accountId).in('team_member_id', ids).gte('day', from).lte('day', to)
  if (error) {
    console.error('[receptionist] could not read one-off days:', error.message)
    return out
  }
  for (const row of (data ?? []) as { team_member_id: string; day: string; ranges: [string, string][] | null; like_weekday?: string | null }[]) {
    out.set(row.team_member_id, [...(out.get(row.team_member_id) ?? []), { day: row.day, ranges: row.ranges ?? [], like_weekday: row.like_weekday ?? null }])
  }
  return out
}

/**
 * The full names of the practitioners who see patients through bookings
 * (teamSection) -- the same people loadReceptionistCalendar offers times
 * with. Empty when they cannot be read: the prompt then names nobody.
 */
export async function loadTeamNames(supabase: SupabaseClient<Database>, accountId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('team_members')
    .select('full_name')
    .eq('account_id', accountId)
    .eq('is_practitioner', true)
    .eq('online_booking_enabled', true)
    .is('deleted_at', null)
    .order('created_at')
  if (error) {
    console.error('[receptionist] could not read the team:', error.message)
    return []
  }
  return ((data ?? []) as { full_name: string | null }[]).map((m) => m.full_name ?? '').filter(Boolean)
}

/** Who of them only does visits nobody else does (separateWork): empty when it cannot be read. */
export async function loadSeparateWork(supabase: SupabaseClient<Database>, accountId: string): Promise<SeparateWork[]> {
  const [{ data: members, error }, { data: types, error: typesError }] = await Promise.all([
    supabase.from('team_members').select('id, full_name').eq('account_id', accountId).eq('is_practitioner', true).eq('online_booking_enabled', true).is('deleted_at', null),
    supabase.from('appointment_types').select('name, practitioner_ids').eq('account_id', accountId).is('archived_at', null).order('sort_order'),
  ])
  if (error || typesError) {
    console.error('[receptionist] could not read who does which visits:', (error ?? typesError)?.message)
    return []
  }
  return separateWork(
    (members ?? []).filter((m) => m.full_name).map((m) => ({ id: m.id, fullName: m.full_name })),
    (types ?? []).map((type) => ({ name: type.name, practitionerIds: type.practitioner_ids })),
  )
}

/**
 * The chiropractor someone asked for by name, among those loadTeamNames
 * lists (matchChiropractor): their id, or what to tell the model when the
 * name is nobody's or more than one person's.
 */
export async function findChiropractor(supabase: SupabaseClient<Database>, accountId: string, name: string): Promise<{ id: string; fullName: string } | { error: string }> {
  const { data, error } = await supabase
    .from('team_members')
    .select('id, full_name')
    .eq('account_id', accountId)
    .eq('is_practitioner', true)
    .eq('online_booking_enabled', true)
    .is('deleted_at', null)
    .order('created_at')
  if (error) return { error: 'The team could not be read. Do not say who a time is with: offer times without a name, and if they want one chiropractor in particular say your colleague will confirm it.' }
  const team = ((data ?? []) as { id: string; full_name: string | null }[]).filter((m) => m.full_name).map((m) => ({ id: m.id, fullName: m.full_name! }))
  const found = matchChiropractor(team, name)
  if (found === 'ambiguous') return { error: `"${name}" fits more than one chiropractor (${team.map((m) => m.fullName).join(', ')}). Ask which one they mean.` }
  if (!found) return { error: `No chiropractor of the clinic is called "${name}". The team: ${team.map((m) => m.fullName).join(', ') || 'unknown'}.` }
  return found
}

/** The clinic's bonos and their prices (Settings > Bonos), for laterPricesSection. */
export async function loadPackagePrices(supabase: SupabaseClient<Database>, accountId: string): Promise<PromptPackage[]> {
  const [{ data, error }, currency] = await Promise.all([
    supabase.from('packages').select('name, session_count, price_cents, installment_options').eq('account_id', accountId).order('session_count'),
    accountCurrency(supabase, accountId),
  ])
  if (error) {
    console.error('[receptionist] could not read bonos:', error.message)
    return []
  }
  return ((data ?? []) as { name: string; session_count: number | null; price_cents: number | null; installment_options: unknown }[]).map((p) => ({
    name: p.name,
    sessions: p.session_count ?? 0,
    priceCents: p.price_cents ?? 0,
    installments: readInstallmentOptions(p.installment_options),
    currency,
  }))
}

/** Every type the account has, archived included, for callers that filter. */
export function readAccountTypes(supabase: SupabaseClient<Database>, accountId: string) {
  return supabase
    .from('appointment_types')
    .select('id, name, duration_minutes, archived_at, sort_order, stage, online_bookable_by, for_minors, for_referrals, default_price_cents, practitioner_ids, clinic_ids, online_booking_windows, places_per_slot, capacity_units, online_payment_required, online_deposit_cents, deposit_on_every_booking, deposit_hours_to_pay, on_duty, on_duty_choice, class_capacity')
    .eq('account_id', accountId)
}

/**
 * What the settings screen needs to edit the list: the clinic's active types
 * in its own order, and the ones the receptionist offers right now -- the
 * latter computed by the same function the prompt uses, so the screen cannot
 * describe a list the drafts are not given.
 *
 * Unlike loadOfferedTypes this throws: a settings screen that cannot read the
 * types should say so, not show an editor with nothing in it.
 */
export async function loadTypeChoices(supabase: SupabaseClient<Database>, accountId: string, config: ReceptionistConfig) {
  const { data, error } = await readAccountTypes(supabase, accountId)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  const rows = data ?? []
  return {
    appointmentTypes: offeredAppointmentTypes(rows, []).map((type) => toOfferedType(type)),
    offeredTypes: offeredAppointmentTypes(rows, config.bookableAppointmentTypeIds).map((type) => toOfferedType(type)),
  }
}

/**
 * The visits a patient has booked from now on, and their types -- what the
 * receptionist offers new times for when they want to move one. The types
 * are returned whatever the receptionist's own list says: moving a visit
 * keeps its type, and a clinic that offers only first visits to new people
 * still has patients moving their adjustment.
 */
/**
 * Midnight today on the clinic's clock. Visits are read from here rather than
 * from now: a patient writing "salgo de un examen, ¿podemos mover la cita?"
 * at 13:30 about their 13:30 visit was offered to move next week's instead,
 * because today's had already started and so was not among their visits.
 */
export async function clinicTodayStart(supabase: SupabaseClient<Database>, accountId: string): Promise<string> {
  const { data } = await supabase.from('clinics').select('timezone').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1)
  const timeZone = ((data ?? []) as { timezone: string | null }[])[0]?.timezone || DEFAULT_CLINIC_TIMEZONE
  return startOfLocalDate(clinicDateOf(new Date(), timeZone), timeZone).toISOString()
}

/**
 * Visits of this patient whose time is over but that nobody marked: still
 * 'booked' an hour after they started. What says whether someone is new is
 * their completed visits, and a clinic that never marks visits completed has
 * none -- so every patient there, ten years of visits or not, was told they
 * had not been yet and offered a first visit at its price. Counted only when
 * there is no completed visit at all, so a clinic that marks them is read
 * exactly as before.
 */
export async function unmarkedPastVisits(supabase: SupabaseClient<Database>, accountId: string, patientId: string | null): Promise<number> {
  if (!patientId) return 0
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .lt('starts_at', new Date(Date.now() - 3600_000).toISOString())
  return count ?? 0
}

/** A child of the person writing, as the receptionist books for them. */
export interface TutorChild {
  id: string
  firstName: string
  lastName: string | null
  hasBeenBefore: boolean
  /**
   * On file as theirs: a minor with them as tutor. False for a child the
   * clinic's records only suggest is theirs (below) -- confirmed, and linked,
   * when the person writing names them and a visit is booked.
   */
  linked: boolean
  /** By the date of birth on file; null without one. */
  age: number | null
  /** Whose diary their times come from (loadPatientPractitioners); null for anyone. */
  practitionerIds: string[] | null
}

/**
 * The children of `tutorPatientId` the receptionist may book for, and whether
 * each has had a visit -- which decides a child's first visit from the rest
 * (typesForMinor). None for a lead not yet a patient: nobody can be their
 * child before they are somebody's tutor.
 *
 * The minors on file with them as tutor, and also the ones the records only
 * suggest are theirs: in their family on the clinic's records -- sharing a
 * bono with them (patient_family_members) or linked as their child
 * (patient_relations) -- under 18 by date of birth or with none recorded, and
 * nobody else's ward. A father asking for "los nenes" with their practitioner was handed
 * to a person because his children, patients for months on the family bono,
 * had never been marked as minors with him as tutor; the receptionist knew no
 * child of his, and booking one by name would have made a second record.
 * Those come back unlinked: the prompt asks their names rather than offering
 * them, and booking one confirms them as his (linkChild).
 */
export async function loadTutorChildren(supabase: SupabaseClient<Database>, accountId: string, tutorPatientId: string | null): Promise<TutorChild[]> {
  if (!tutorPatientId) return []
  const [{ data: wards }, { data: graph }, { data: related }] = await Promise.all([
    supabase.from('patients').select('id').eq('account_id', accountId).eq('tutor_patient_id', tutorPatientId).eq('is_minor', true).is('anonymized_at', null),
    supabase.rpc('patient_family_members', { p_patient_id: tutorPatientId }),
    supabase.from('patient_relations').select('related_patient_id').eq('account_id', accountId).eq('patient_id', tutorPatientId).eq('relation', 'child'),
  ])
  const linkedIds = new Set(((wards ?? []) as { id: string }[]).map((r) => r.id))
  const ids = [
    ...new Set([
      ...linkedIds,
      ...(((graph ?? []) as unknown as string[]) ?? []),
      ...((related ?? []) as { related_patient_id: string }[]).map((r) => r.related_patient_id),
    ]),
  ].filter((id) => id && id !== tutorPatientId)
  if (!ids.length) return []
  const { data } = await supabase
    .from('patients')
    .select('id, first_name, last_name, date_of_birth, is_minor, tutor_patient_id, anonymized_at')
    .eq('account_id', accountId)
    .in('id', ids.slice(0, 50))
  type Row = { id: string; first_name: string; last_name: string | null; date_of_birth: string | null; is_minor: boolean | null; tutor_patient_id: string | null; anonymized_at: string | null }
  const rows = ((data ?? []) as Row[]).filter((r) => {
    if (r.anonymized_at) return false
    if (linkedIds.has(r.id)) return true
    if (r.tutor_patient_id && r.tutor_patient_id !== tutorPatientId) return false
    const age = patientAge(r.date_of_birth)
    return age === null ? true : age < 18
  })
  if (!rows.length) return []
  const { data: done } = await supabase.from('appointments').select('patient_id').in('patient_id', rows.map((r) => r.id)).eq('status', 'completed').is('deleted_at', null)
  const seen = new Set(((done ?? []) as { patient_id: string }[]).map((a) => a.patient_id))
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      hasBeenBefore: seen.has(r.id),
      linked: linkedIds.has(r.id),
      age: patientAge(r.date_of_birth),
      // A child who has been is seen by their own practitioner, as anyone is.
      practitionerIds: seen.has(r.id) ? await loadPatientPractitioners(supabase, accountId, r.id, []) : null,
    })),
  )
}

/** An adult linked to this patient as family (patient_relations), as the receptionist books for them. */
export interface FamilyAdult {
  id: string
  firstName: string
  lastName: string | null
  /** What they are to the person writing: 'partner', 'parent', 'child', 'sibling', 'other'. */
  relation: string
  hasBeenBefore: boolean
  /** Whose diary their times come from (loadPatientPractitioners); null for anyone. */
  practitionerIds: string[] | null
}

/**
 * The adults linked to `patientId` as family on their record (ficha > Datos >
 * Familia, 20261021171628_patient_family.sql) -- the only people the
 * receptionist books for besides the person writing and their children.
 *
 * A link the desk made, not a name: a patient asking for "una cita para mi
 * marido" was told he had to write himself, and booking by whatever name
 * someone types would let anyone who knows a name find out whether that
 * person is a patient. Minors are left out (loadTutorChildren has them), and
 * so is anyone anonymised.
 */
export async function loadFamilyAdults(supabase: SupabaseClient<Database>, accountId: string, patientId: string | null): Promise<FamilyAdult[]> {
  if (!patientId) return []
  const { data, error } = await supabase
    .from('patient_relations')
    .select('relation, patients!patient_relations_related_patient_id_fkey(id, first_name, last_name, is_minor, anonymized_at)')
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .limit(10)
  if (error) {
    console.error('[receptionist] could not read family:', error.message)
    return []
  }
  const rows = ((data ?? []) as unknown as { relation: string; patients: { id: string; first_name: string; last_name: string | null; is_minor: boolean | null; anonymized_at: string | null } | null }[])
    .filter((r) => r.patients && !r.patients.is_minor && !r.patients.anonymized_at)
  if (!rows.length) return []
  const ids = rows.map((r) => r.patients!.id)
  const { data: done } = await supabase.from('appointments').select('patient_id').in('patient_id', ids).eq('status', 'completed').is('deleted_at', null)
  const seen = new Set(((done ?? []) as { patient_id: string }[]).map((a) => a.patient_id))
  return Promise.all(rows.map(async (r) => {
    const p = r.patients!
    const hasBeenBefore = seen.has(p.id)
    return {
      id: p.id,
      firstName: p.first_name,
      lastName: p.last_name,
      relation: r.relation,
      hasBeenBefore,
      // Somebody new is seen by whoever is free, as for anyone new.
      practitionerIds: hasBeenBefore ? await loadPatientPractitioners(supabase, accountId, p.id, []) : null,
    }
  }))
}

/**
 * The other patients on file with one of this patient's numbers
 * (patient_contact_numbers), and their next booked visits: a couple or a
 * family on one mobile, whose reminders all reach the phone writing now.
 *
 * Asked "¿y él a las 18 no?" about her partner's visit -- booked, on her
 * number -- the receptionist answered that 18:00 was not free, because the
 * visit taking it was his (2 Nov 2026). It could not see it.
 */
export async function loadPhoneSharers(supabase: SupabaseClient<Database>, accountId: string, patientId: string | null): Promise<PhoneSharer[]> {
  if (!patientId) return []
  const { data: own } = await supabase.from('patient_contact_numbers').select('number').eq('account_id', accountId).eq('patient_id', patientId)
  const numbers = [...new Set(((own ?? []) as { number: string | null }[]).map((n) => n.number).filter((n): n is string => Boolean(n)))]
  if (!numbers.length) return []
  const { data: same } = await supabase.from('patient_contact_numbers').select('patient_id').eq('account_id', accountId).in('number', numbers).neq('patient_id', patientId).limit(10)
  const ids = [...new Set(((same ?? []) as { patient_id: string }[]).map((n) => n.patient_id))].slice(0, 5)
  if (!ids.length) return []
  const todayStart = await clinicTodayStart(supabase, accountId)
  const [{ data: people }, { data: visits }] = await Promise.all([
    supabase.from('patients').select('id, first_name, last_name, anonymized_at').eq('account_id', accountId).in('id', ids),
    supabase
      .from('appointments')
      .select('patient_id, starts_at, appointment_types(name), team_members(full_name)')
      .eq('account_id', accountId)
      .in('patient_id', ids)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gte('starts_at', todayStart)
      .order('starts_at')
      .limit(15),
  ])
  const rows = (visits ?? []) as unknown as { patient_id: string; starts_at: string; appointment_types: { name: string } | null; team_members: { full_name: string | null } | null }[]
  return ((people ?? []) as { id: string; first_name: string; last_name: string | null; anonymized_at: string | null }[])
    .filter((p) => !p.anonymized_at)
    .map((p) => ({
      firstName: p.first_name,
      lastName: p.last_name,
      upcoming: rows.filter((v) => v.patient_id === p.id).slice(0, 3).map((v) => ({ startsAt: v.starts_at, typeName: v.appointment_types?.name ?? null, practitionerName: v.team_members?.full_name ?? null })),
    }))
}

/**
 * The account's open clinics by id, or none when it has only one: where a
 * visit is then goes without saying. A visit at a clinic since archived is
 * left without one, and moves to whichever is open.
 */
async function severalClinicNames(supabase: SupabaseClient<Database>, accountId: string): Promise<Map<string, string>> {
  const { data } = await supabase.from('clinics').select('id, name').eq('account_id', accountId).is('archived_at', null).order('created_at')
  const clinics = (data ?? []) as { id: string; name: string }[]
  return new Map(clinics.length > 1 ? clinics.map((c) => [c.id, c.name]) : [])
}

export async function loadBookedVisits(
  supabase: SupabaseClient<Database>,
  accountId: string,
  patientId: string | null,
): Promise<{ visits: BookedVisit[]; types: OfferedType[]; practitionerIds: string[]; appointments: BookedAppointment[] }> {
  if (!patientId) return { visits: [], types: [], practitionerIds: [], appointments: [] }
  const [todayStart, currency, clinicNames] = await Promise.all([clinicTodayStart(supabase, accountId), accountCurrency(supabase, accountId), severalClinicNames(supabase, accountId)])
  const { data, error } = await supabase
    .from('appointments')
    .select('id, starts_at, clinic_id, practitioner_id, appointment_types(id, name, duration_minutes, stage, online_bookable_by, for_minors, for_referrals, default_price_cents, practitioner_ids, clinic_ids, online_booking_windows, places_per_slot, capacity_units, on_duty, on_duty_choice, class_capacity)')
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .gte('starts_at', todayStart)
    .order('starts_at')
    .limit(3)
  if (error) {
    console.error('[receptionist] could not read booked visits:', error.message)
    return { visits: [], types: [], practitionerIds: [], appointments: [] }
  }
  const rows = (data ?? []) as unknown as {
    id: string
    starts_at: string
    clinic_id: string | null
    practitioner_id: string | null
    appointment_types: { id: string; name: string; duration_minutes: number; stage: string | null; online_bookable_by: string | null; default_price_cents?: number | null } | null
  }[]
  const atClinic = (id: string | null) => (id && clinicNames.has(id) ? { clinicName: clinicNames.get(id)! } : {})
  const types = new Map<string, OfferedType>()
  for (const row of rows) if (row.appointment_types) types.set(row.appointment_types.id, toOfferedType(row.appointment_types, currency))
  return {
    visits: rows.map((row) => ({ startsAt: row.starts_at, typeName: row.appointment_types?.name ?? null, priceCents: row.appointment_types?.default_price_cents ?? null, currency, ...atClinic(row.clinic_id) })),
    types: [...types.values()],
    practitionerIds: [...new Set(rows.map((row) => row.practitioner_id).filter((id): id is string => Boolean(id)))],
    appointments: rows.map((row) => ({ id: row.id, startsAt: row.starts_at, typeId: row.appointment_types?.id ?? null, practitionerId: row.practitioner_id, ...(clinicNames.has(row.clinic_id ?? '') ? { clinicId: row.clinic_id, ...atClinic(row.clinic_id) } : {}) })),
  }
}

/**
 * How many times this person's visits were changed without them coming
 * (changesWithoutComing): what the receptionist or someone at the clinic moved
 * or cancelled, read from the audit trail, since their last visit. Staff
 * changes count too -- most are a patient who phoned or wrote to a person --
 * though a few are the clinic's own doing, which the trail cannot tell apart.
 * Imports, crons and the patient's own app do not.
 *
 * "Came" is a completed visit, or one whose time has passed and nobody
 * marked: a clinic slow to mark its visits must not have a patient who came
 * yesterday told they never did. A no-show is not coming.
 *
 * Any failure reads as none: the rule is a courtesy to the clinic, and
 * refusing to move a visit because a query failed would be the worse error.
 *
 * With the count, whether one of those changes was today: a change made later
 * today, in this reply, is then not a new one (countWithChangeToday).
 *
 * A clinic that set its own number (Settings > App de pacientes) is counted
 * by the database instead, with what the app counts: the patient's changes
 * only, never the team's (patient_change_state).
 */
export async function loadRepeatChanges(supabase: SupabaseClient<Database>, accountId: string, patientId: string | null, timeZone: string): Promise<{ count: number; changedToday: boolean; limits: ChangeLimits }> {
  const limits = changeLimits(null)
  if (!patientId) return { count: 0, changedToday: false, limits }
  const now = Date.now()
  const since = new Date(now - REPEAT_CHANGE_WINDOW_DAYS * 86_400_000).toISOString()
  const [own, came, changed] = await Promise.all([
    supabase.rpc('patient_change_state', { p_patient_id: patientId }).maybeSingle(),
    supabase
      .from('appointments')
      .select('starts_at')
      .eq('account_id', accountId)
      .eq('patient_id', patientId)
      .in('status', ['completed', 'booked'])
      .is('deleted_at', null)
      .gte('starts_at', since)
      .lt('starts_at', new Date(now - 3600_000).toISOString())
      .order('starts_at', { ascending: false })
      .limit(1),
    supabase
      .from('audit_logs')
      .select('created_at, changes')
      .eq('account_id', accountId)
      .eq('patient_id', patientId)
      .eq('entity_type', 'appointment')
      .eq('action', 'updated')
      .in('actor', ['receptionist', 'staff'])
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(100),
  ])
  const failed = own.error ?? came.error ?? changed.error
  if (failed) {
    console.error('[receptionist] could not read their changes:', failed.message)
    return { count: 0, changedToday: false, limits }
  }
  // Typed as always there; null is a clinic that has not chosen a number.
  const max = (own.data?.max_changes ?? null) as number | null
  if (own.data && max !== null) return { count: own.data.used, changedToday: own.data.changed_today, limits: changeLimits(max) }
  const rows = (changed.data ?? []).map((row) => ({ at: row.created_at, changes: row.changes as DiaryChange['changes'] }))
  const days = changeDaysWithoutComing(rows, came.data?.[0]?.starts_at ?? null, timeZone)
  return { count: days.size, changedToday: days.has(clinicDateOf(new Date(now), timeZone)), limits }
}

/**
 * The part of the day this person nearly always comes (usualPartOfDay), from
 * their latest visits -- those they came to and those still booked, a
 * no-show or a cancellation not being a time they chose to keep. Null for
 * someone with too few, or when it cannot be read: it only orders the times
 * offered, and must never stop one being offered.
 */
export async function loadUsualPartOfDay(supabase: SupabaseClient<Database>, accountId: string, patientId: string | null, timeZone: string): Promise<PartOfDay | null> {
  if (!patientId) return null
  const { data, error } = await supabase
    .from('appointments')
    .select('starts_at')
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .in('status', ['completed', 'booked'])
    .is('deleted_at', null)
    .order('starts_at', { ascending: false })
    .limit(USUAL_PART_VISITS)
  if (error) {
    console.error('[receptionist] could not read when they usually come:', error.message)
    return null
  }
  return usualPartOfDay((data ?? []).map((row) => clinicStamp(row.starts_at, timeZone)))
}

/** A booked visit as the booking tool needs it: what to move, and its type and practitioner. */
export interface BookedAppointment {
  id: string
  startsAt: string
  typeId: string | null
  practitionerId: string | null
  /** Where it is, and its name: only for an account with several clinics. A move stays there. */
  clinicId?: string | null
  clinicName?: string | null
}

/**
 * Whose diary a patient's times come from: the practitioner of each visit
 * they have booked (moving one keeps it with them), and their own --
 * patients.default_practitioner_id, or failing that whoever saw them last.
 * Null for someone with none of those, whose times are anyone's.
 *
 * Without this the times were merged across every practitioner, so a
 * patient of one was offered an hour only the other had free.
 */
export async function loadPatientPractitioners(
  supabase: SupabaseClient<Database>,
  accountId: string,
  patientId: string | null,
  bookedPractitionerIds: string[],
): Promise<string[] | null> {
  if (!patientId) return bookedPractitionerIds.length ? bookedPractitionerIds : null
  const { data: patient } = await supabase.from('patients').select('default_practitioner_id').eq('id', patientId).eq('account_id', accountId).maybeSingle()
  let own = patient?.default_practitioner_id ?? null
  if (!own) {
    const { data: last } = await supabase
      .from('appointments')
      .select('practitioner_id')
      .eq('account_id', accountId)
      .eq('patient_id', patientId)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .not('practitioner_id', 'is', null)
      .order('starts_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    own = last?.practitioner_id ?? null
  }
  const ids = [...new Set([...bookedPractitionerIds, ...(own ? [own] : [])])]
  return ids.length ? ids : null
}

/** Each type once, the first seen kept: the calendar and the tool list a type once. */
export function uniqueTypes(...lists: OfferedType[][]): OfferedType[] {
  const seen = new Map<string, OfferedType>()
  for (const type of lists.flat()) if (!seen.has(type.id)) seen.set(type.id, type)
  return [...seen.values()]
}

export function toOfferedType(type: { id: string; name: string; duration_minutes: number; stage?: string | null; online_bookable_by?: string | null; for_minors?: boolean | null; for_referrals?: boolean | null; default_price_cents?: number | null; practitioner_ids?: string[] | null; clinic_ids?: string[] | null; online_booking_windows?: unknown; places_per_slot?: number | null; capacity_units?: number | null; online_payment_required?: boolean | null; online_deposit_cents?: number | null; deposit_on_every_booking?: boolean | null; deposit_hours_to_pay?: number | null; on_duty?: boolean | null; on_duty_choice?: boolean | null; class_capacity?: number | null }, currency?: MoneyCurrency): OfferedType {
  return {
    id: type.id,
    name: type.name,
    durationMinutes: type.duration_minutes,
    stage: type.stage ?? null,
    bookableBy: type.online_bookable_by ?? null,
    forMinors: !!type.for_minors,
    forReferrals: !!type.for_referrals,
    priceCents: type.default_price_cents ?? null,
    // The account's currency, where the caller knows it; euros otherwise.
    ...(currency ? { currency } : {}),
    practitionerIds: type.practitioner_ids ?? [],
    // Only where it has them: a type with none must compare equal to what it was.
    ...(type.clinic_ids?.length ? { clinicIds: type.clinic_ids } : {}),
    ...(type.online_booking_windows ? { onlineWindows: type.online_booking_windows as OnlineBookingWindows } : {}),
    ...(type.on_duty && type.class_capacity == null ? { onDuty: true, onDutyChoice: type.on_duty_choice !== false } : {}),
    ...((type.places_per_slot ?? 1) > 1 ? { placesPerSlot: type.places_per_slot! } : {}),
    ...((type.capacity_units ?? 1) > 1 ? { capacityUnits: type.capacity_units! } : {}),
    ...(typeAsksForDeposit(type, 'receptionist') ? { deposit: { amountCents: (type.online_deposit_cents ?? type.default_price_cents)!, hoursToPay: type.deposit_hours_to_pay ?? null, ...(currency ? { currency } : {}) } } : {}),
  }
}

/** What the prompt knows about the clinic's calendar at the moment of drafting. */
export interface ReceptionistCalendar {
  now: Date
  /** The clinic's zone, for "now". The first clinic's when there are several. */
  timeZone: string
  /** Null when the free times could not be computed: the prompt then offers none. */
  availability: ReceptionistAvailability | null
  /**
   * Who the times are with, when they were narrowed to this patient's own
   * practitioner(s); null when they are anyone's, as for someone new.
   */
  withWhom: string[] | null
  /**
   * Set when this patient's own practitioner(s) had no free time at all in
   * the window -- away, deactivated, or no longer bookable -- and the times
   * are the rest of the team's instead (loadPatientCalendar): who they would
   * normally see, so the patient is told the time is with somebody else.
   */
  insteadOf?: string[] | null
  /**
   * The (first) clinic's opening hours: when the team is there to answer a
   * conversation handed to them (teamAnswersOn). Null or absent when unknown.
   */
  businessHours?: BusinessHours | null
  /**
   * The day the team is back when nobody can answer today (teamAnswersOn),
   * the days blocked in the diary skipped. Null while it is open; absent for
   * a later stretch of days (find_free_times), which nobody asks it of.
   */
  teamBackOn?: TeamBackOn | null
}

/**
 * Reads the calendar and computes the times the receptionist may offer.
 *
 * `supabase` must be the SERVICE-ROLE client. Appointments are row-scoped by
 * calendar_scope, so a member who sees only their own diary would read every
 * colleague's visits as free time -- and offer it. Only start and end times
 * leave this function, and only for `accountId`, which the caller has already
 * established is the caller's.
 *
 * Practitioners are those the clinic publishes to online booking
 * (online_booking_enabled, on by default): switching somebody off there is
 * how a clinic says patients do not pick them, and a prospective patient
 * offered their time would be offered something a colleague then takes back.
 *
 * Fails closed. Any read that fails, a list too long to read, or nothing to
 * compute from (see receptionistSlotGroups) gives availability null, and the
 * prompt falls back to asking when suits and handing the time to a colleague.
 * A partial calendar would be worse than none: a missing appointment reads as
 * a free slot.
 */
export async function loadReceptionistCalendar(
  supabase: SupabaseClient<Database>,
  accountId: string,
  config: ReceptionistConfig,
  offeredTypes: OfferedType[],
  now = new Date(),
  // A later stretch than the configured window, for the find_free_times
  // tool: `days` from `from`, the minimum notice still counted from now.
  window?: { from: Date; days: number; maxTimesPerList?: number },
  // Only these practitioners' diaries (loadPatientPractitioners); null for
  // anyone's. Narrowing to people who cannot be booked online leaves nothing,
  // and the prompt then hands the time to a colleague rather than offering
  // someone else's.
  practitionerIds: string[] | null = null,
  // Whose conversation these times are for, when they are to be OFFERED: the
  // times the receptionist has just offered in other conversations are left
  // out for a few minutes (receptionist_slot_holds). Undefined -- booking a
  // time, the earlier-visit offers, Try Alba -- reads the diary as it is.
  offeredTo?: string | null,
  // Somebody in particular they want, or whose visit is being moved: narrows
  // the times of a type seen by whoever is on duty too, which practitionerIds
  // (their usual one) does not.
  onDutyWith: string | null = null,
): Promise<ReceptionistCalendar> {
  let teamBackOn: TeamBackOn | null = null
  const fallback = (timeZone = DEFAULT_CLINIC_TIMEZONE, businessHours: BusinessHours | null = null): ReceptionistCalendar => ({ now, timeZone, availability: null, withWhom: null, businessHours, teamBackOn })

  const { data: clinics, error: clinicError } = await supabase
    .from('clinics')
    .select('id, name, timezone, business_hours, created_at, open_room')
    .eq('account_id', accountId)
    .is('archived_at', null)
    .order('created_at')
  if (clinicError) {
    console.error('[receptionist] could not read clinics:', clinicError.message)
    return fallback()
  }
  const timeZone = clinics?.[0]?.timezone || DEFAULT_CLINIC_TIMEZONE
  // When the team is there to answer a handover: the clinic's hours, on the
  // days somebody sees patients (hoursTheTeamAnswers). A read that fails
  // leaves the clinic's hours as they are.
  const { data: seeing } = await supabase
    .from('team_members')
    .select('id, business_hours')
    .eq('account_id', accountId)
    .eq('is_practitioner', true)
    .eq('online_booking_enabled', true)
    .is('deleted_at', null)
  const businessHours = hoursTheTeamAnswers((clinics?.[0]?.business_hours ?? null) as BusinessHours | null, ((seeing ?? []) as { business_hours: unknown }[]).map((m) => m.business_hours as BusinessHours | null))
  if (!window) teamBackOn = await loadTeamBackOn(supabase, accountId, { now, timeZone, businessHours, clinicId: clinics?.[0]?.id ?? null, members: ((seeing ?? []) as { id: string; business_hours: unknown }[]).map((m) => ({ id: m.id, hours: m.business_hours as BusinessHours | null })) })
  // The clinics it works for (receptionist_config.clinic_ids). All of them
  // closed since leaves none, never the rest.
  const itsClinics = (clinics ?? []).filter((c) => offeredAtClinic(config.clinicIds, c.id))
  if (!clinics?.length || !itsClinics.length || offeredTypes.length === 0) return fallback(timeZone, businessHours)

  try {
    const start = window && window.from > now ? window.from : now
    const windowDays = window?.days ?? config.bookingWindowDays
    const from = start.toISOString()
    // A day past the window: the last day's slots end after its last start.
    const to = new Date(start.getTime() + (windowDays + 1) * 86400000).toISOString()
    // A type only some practitioners do (appointment_types.practitioner_ids)
    // that none of these does -- a child's first visit asked for by a patient
    // of someone who does not see children -- is offered with the people who
    // do it, and only that type: every other stays with these.
    const widenedFor = practitionerIds
      ? offeredTypes.filter((type) => type.practitionerIds?.length && !type.practitionerIds.some((id) => practitionerIds.includes(id)))
      : []
    const staffIds = practitionerIds ? [...new Set([...practitionerIds, ...widenedFor.flatMap((type) => type.practitionerIds ?? [])])] : null
    // One-off days (shift_days) from the day before today: a clinic ahead of
    // UTC is already on tomorrow. Embedded with the practitioner it belongs to.
    const fromDay = new Date(now.getTime() - 86400000).toISOString().slice(0, 10)
    const [practitioners, overrides, appointments, blocks] = await Promise.all([
      (staffIds
        ? supabase
            .from('team_members')
            .select('id, full_name, business_hours, first_visit_overlap_minutes, appointments_at_once, team_member_clinics(clinic_id, business_hours), shift_days(day, ranges, like_weekday)')
            .eq('account_id', accountId)
            .eq('is_practitioner', true)
            .eq('online_booking_enabled', true)
            .is('deleted_at', null)
            .gte('shift_days.day', fromDay)
            .in('id', staffIds)
        : supabase
            .from('team_members')
            .select('id, full_name, business_hours, first_visit_overlap_minutes, appointments_at_once, team_member_clinics(clinic_id, business_hours), shift_days(day, ranges, like_weekday)')
            .eq('account_id', accountId)
            .eq('is_practitioner', true)
            .eq('online_booking_enabled', true)
            .is('deleted_at', null)
            .gte('shift_days.day', fromDay)
      ).then(must),
      supabase
        .from('appointment_type_overrides')
        .select('appointment_type_id, team_member_id, duration_minutes, places_per_slot')
        .eq('account_id', accountId)
        .in('appointment_type_id', offeredTypes.map((type) => type.id))
        .then(must),
      // Every clinic's: a practitioner who works at two is busy here while
      // seeing somebody at the other.
      readAll((range) =>
        supabase
          .from('appointments')
          .select('id, practitioner_id, appointment_type_id, class_session_id, starts_at, ends_at, appointment_types(capacity_units)')
          .eq('account_id', accountId)
          .is('deleted_at', null)
          .neq('status', 'cancelled')
          .lt('starts_at', to)
          .gt('ends_at', from)
          .order('id')
          .range(range.from, range.to),
      ),
      readAll((range) =>
        supabase
          .from('availability_blocks')
          .select('id, clinic_id, practitioner_id, room_id, starts_at, ends_at')
          .eq('account_id', accountId)
          .lt('starts_at', to)
          .gt('ends_at', from)
          .order('id')
          .range(range.from, range.to),
      ),
    ])

    // A room's own block closes the clinic only while every room is blocked.
    const roomsClosed = (await Promise.all(
      [...new Set(blocks.filter(isRoomBlock).map((b) => b.clinic_id))].map(async (clinicId) =>
        (await readClinicRoomsClosed(supabase, clinicId, from, to)).map((r) => ({ clinic_id: clinicId, practitioner_id: null, ...r })),
      ),
    )).flat()

    // Held for somebody else who is deciding: busy for everyone, since a hold
    // does not know whose diary the time would land in. A read that fails
    // holds nothing -- the booking itself still refuses a time that is gone.
    const held: { starts_at: string; ends_at: string }[] = []
    if (offeredTo !== undefined) {
      let query = (supabase as any).from('receptionist_slot_holds').select('starts_at, ends_at').eq('account_id', accountId).gt('expires_at', now.toISOString()).lt('starts_at', to).gt('ends_at', from).limit(200)
      if (offeredTo) query = query.neq('conversation_key', offeredTo)
      const { data: holds, error: holdError } = await query
      if (holdError) console.error('[receptionist] could not read held times:', holdError.message)
      else held.push(...((holds ?? []) as { starts_at: string; ends_at: string }[]))
      // And what somebody of the team has just proposed to somebody else on
      // WhatsApp, which no diary has yet (receptionistTeamTimes.ts).
      held.push(...await teamProposedHolds(supabase, accountId, offeredTo, timeZone, now))
    }

    // «Sala abierta»: what each clinic has left of the types on duty there,
    // counted by the database. Held times are not taken off: a hold keeps one
    // person's offer from being made to another, and there are several places.
    const dutyStarts = new Map<string, Record<string, string[] | null>>()
    await Promise.all(
      offeredTypes
        .filter((type) => type.onDuty)
        .flatMap((type) =>
          itsClinics
            .filter((c) => c.open_room && offeredAtClinic(type.clinicIds, c.id))
            .map(async (c) => {
              const askable = !onDutyWith || type.onDutyChoice
              const free = askable ? await readOpenRoomSlots(supabase, { clinicId: c.id, appointmentTypeId: type.id, from, to, teamMemberId: onDutyWith, online: true }) : null
              dutyStarts.set(type.id, { ...dutyStarts.get(type.id), [c.id]: free && free.map((slot) => slot.starts_at) })
            }),
        ),
    )

    // And when the people booked there need each of them, for a visit by name.
    const openRooms = new Set(clinics.filter((c) => c.open_room).map((c) => c.id))
    const needed = openRooms.size
      ? await readOpenRoomNeeds(supabase, practitioners.filter((p) => (p.team_member_clinics ?? []).some((tmc) => openRooms.has(tmc.clinic_id))).map((p) => p.id), from, to)
      : []

    const types: SlotType[] = offeredTypes.map((type) => ({
      ...type,
      ...(dutyStarts.has(type.id) ? { dutyStarts: dutyStarts.get(type.id) } : {}),
      // With someone widened in for another type, the rest keep to the
      // practitioners asked for.
      practitionerIds: type.practitionerIds?.length ? type.practitionerIds : widenedFor.length && practitionerIds ? practitionerIds : [],
      durationByPractitioner: Object.fromEntries(
        overrides.filter((o) => o.appointment_type_id === type.id && o.duration_minutes).map((o) => [o.team_member_id, o.duration_minutes!]),
      ),
      // Their own places at one start (appointment_type_overrides.places_per_slot).
      placesByPractitioner: Object.fromEntries(
        overrides.filter((o) => o.appointment_type_id === type.id && o.places_per_slot).map((o) => [o.team_member_id, o.places_per_slot!]),
      ),
    }))

    const availability = receptionistSlotGroups({
      now,
      nameClinics: clinics.length > 1,
      clinics: itsClinics.map((c) => ({ id: c.id, name: c.name, timeZone: c.timezone, businessHours: c.business_hours as BusinessHours | null })),
      practitioners: practitioners.map((p) => ({
        id: p.id,
        businessHours: p.business_hours as BusinessHours | null,
        clinicIds: (p.team_member_clinics ?? []).map((tmc) => tmc.clinic_id),
        locationHours: (p.team_member_clinics ?? []).map((tmc) => ({ clinic_id: tmc.clinic_id, business_hours: tmc.business_hours as BusinessHours | null })),
        // ranges is Json to the generated types; day_ranges_valid holds it to [["HH:MM","HH:MM"], …].
        dayHours: ((p as unknown as { shift_days?: { day: string; ranges: [string, string][]; like_weekday?: string | null }[] | null }).shift_days ?? []),
        // A first visit in the last minutes of another visit of theirs (visitsWithFirstVisitTail).
        firstVisitOverlapMinutes: p.first_visit_overlap_minutes ?? 0,
        // What they can have on at once, across types (busyForCapacity).
        appointmentsAtOnce: p.appointments_at_once,
      })),
      types,
      appointments: [
        ...appointments.map((a) => ({ practitionerId: a.practitioner_id, typeId: a.appointment_type_id, starts_at: a.starts_at, ends_at: a.ends_at, ...(a.class_session_id ? {} : { units: a.appointment_types?.capacity_units ?? 1 }) })),
        ...needed,
        ...held.flatMap((h) => practitioners.map((p) => ({ practitionerId: p.id, starts_at: h.starts_at, ends_at: h.ends_at }))),
      ],
      blocks: [...blocks.filter((b) => !isRoomBlock(b)), ...roomsClosed].map((b): SlotBlock => ({ clinicId: b.clinic_id, practitionerId: b.practitioner_id, starts_at: b.starts_at, ends_at: b.ends_at })),
      bookingWindowDays: windowDays,
      minimumNoticeMinutes: config.minimumNoticeMinutes,
      from: window?.from,
      maxTimesPerList: window?.maxTimesPerList,
    })
    // Named only when narrowed: "with Natacha" is what a patient of hers
    // expects to hear, and a list of everyone tells a new person nothing.
    const withWhom = practitionerIds && availability ? practitioners.filter((p) => practitionerIds.includes(p.id)).map((p) => p.full_name).filter(Boolean) : null
    return { now, timeZone, availability, withWhom, businessHours, teamBackOn }
  } catch (err) {
    console.error('[receptionist] could not compute free times:', (err as Error)?.message ?? err)
    return fallback(timeZone, businessHours)
  }
}

/**
 * The day the team can next answer (teamAnswersOn), read with the diary's
 * blocks: a clinic closed for Christmas is closed whatever its week says. A
 * read that fails leaves the weekly hours, as before.
 */
async function loadTeamBackOn(
  supabase: SupabaseClient<Database>,
  accountId: string,
  opts: { now: Date; timeZone: string; businessHours: BusinessHours | null; clinicId: string | null; members: { id: string; hours: BusinessHours | null }[] },
): Promise<TeamBackOn | null> {
  if (!opts.businessHours) return null
  const { data, error } = await supabase
    .from('availability_blocks')
    .select('clinic_id, practitioner_id, room_id, starts_at, ends_at')
    .eq('account_id', accountId)
    .gt('ends_at', startOfLocalDate(clinicDateOf(opts.now, opts.timeZone), opts.timeZone).toISOString())
    .lt('starts_at', new Date(opts.now.getTime() + (TEAM_BACK_MAX_DAYS + 1) * 86400000).toISOString())
    .order('starts_at')
    .limit(1000)
  if (error) console.error('[receptionist] could not read the closed days:', error.message)
  const blocks = (data ?? [])
    // Nobody's in particular: the first clinic's own, whose hours these are.
    .filter((b) => b.practitioner_id || !opts.clinicId || b.clinic_id === opts.clinicId)
    .map((b) => ({ practitionerId: b.practitioner_id, roomId: b.room_id, starts_at: b.starts_at, ends_at: b.ends_at }))
  // From today's start, not from now: a block that began this morning has to
  // cover the hours already gone too, and it does.
  const closed = closedTeamDates({ from: clinicDateOf(opts.now, opts.timeZone), days: TEAM_BACK_MAX_DAYS + 1, timeZone: opts.timeZone, clinicHours: opts.businessHours, members: opts.members, blocks })
  return teamAnswersOn(opts.now, opts.timeZone, opts.businessHours, closed)
}

/**
 * The calendar a returning patient is offered: their own practitioner's
 * times (loadPatientPractitioners), or -- when their own has no free time
 * at all in the window -- the rest of the team's, with `insteadOf` naming
 * who they would normally see.
 *
 * "No free time at all" is what a practitioner on leave looks like: an
 * absence blocks their calendar for the days (record_staff_absence,
 * decide_staff_absence), and a deactivated or no-longer-bookable one is not
 * read at all. Narrowing to them used to leave the receptionist with nothing
 * to offer, so a patient of someone on maternity leave was asked which days
 * suited them and then handed to a person -- every time, for as long as the
 * leave lasted. A practitioner who is merely busy for a fortnight is treated
 * the same way, which is what a patient who wants to come this week wants.
 *
 * Returns the practitioners the times are really with, which is what the
 * booking and find_free_times must then use too: null once widened.
 */
export async function loadPatientCalendar(
  supabase: SupabaseClient<Database>,
  accountId: string,
  config: ReceptionistConfig,
  offeredTypes: OfferedType[],
  practitionerIds: string[] | null,
  // The conversation the times are offered in (loadReceptionistCalendar's offeredTo).
  offeredTo?: string | null,
): Promise<{ calendar: ReceptionistCalendar; practitionerIds: string[] | null }> {
  const own = await loadReceptionistCalendar(supabase, accountId, config, offeredTypes, undefined, undefined, practitionerIds, offeredTo)
  // Times on duty are nobody's: they do not show their own practitioner is in.
  const theirs = own.availability?.groups.filter((group) => !group.onDuty) ?? []
  const needTheirs = !own.availability || theirs.length > 0 || offeredTypes.some((type) => !type.onDuty)
  if (!practitionerIds || !needTheirs || hasFreeTimes(own.availability && { groups: theirs })) return { calendar: own, practitionerIds }
  // Theirs sees patients only at clinics it does not work for: not somebody
  // with no free time, and saying so would be false. A colleague's.
  if (config.clinicIds?.length && !(await anyoneWorksAt(supabase, practitionerIds, config.clinicIds))) return { calendar: own, practitionerIds }
  const team = await loadReceptionistCalendar(supabase, accountId, config, offeredTypes, undefined, undefined, null, offeredTo)
  // Nobody has anything either (or the calendar could not be read): the
  // narrowed answer stands, and a colleague picks the time as before.
  if (!hasFreeTimes(team.availability && { groups: team.availability.groups.filter((group) => !group.onDuty) })) return { calendar: own, practitionerIds }
  const { data: usual } = await supabase.from('team_members').select('full_name').eq('account_id', accountId).in('id', practitionerIds)
  const names = (usual ?? []).map((m) => m.full_name).filter((name): name is string => Boolean(name))
  return { calendar: { ...team, insteadOf: names.length ? names : null }, practitionerIds: null }
}

/** The account's clinics that are not archived, by name. */
export async function readOpenClinics(supabase: SupabaseClient<Database>, accountId: string): Promise<{ id: string; name: string }[]> {
  return must(await supabase.from('clinics').select('id, name').eq('account_id', accountId).is('archived_at', null).order('name')) ?? []
}

/** Whether any of these practitioners sees patients at any of these clinics; true when it cannot be read. */
async function anyoneWorksAt(supabase: SupabaseClient<Database>, practitionerIds: string[], clinicIds: string[]): Promise<boolean> {
  const { data, error } = await supabase.from('team_member_clinics').select('team_member_id').in('team_member_id', practitionerIds).in('clinic_id', clinicIds).limit(1)
  return Boolean(error) || (data ?? []).length > 0
}

function must<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new Error(result.error.message)
  return result.data ?? []
}

/**
 * Every row, past PostgREST's max_rows (1000 here). A busy clinic over a
 * 90-day window passes it, and a list cut short at the cap would turn every
 * appointment after it into a free slot. Advances by what each page actually
 * returned, so a server cap lower than the page asked for still reads
 * everything; an empty page ends it.
 */
async function readAll<T>(page: (range: { from: number; to: number }) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const PAGE = 1000
  const MAX_ROWS = 20000
  const rows: T[] = []
  for (;;) {
    const batch = must(await page({ from: rows.length, to: rows.length + PAGE - 1 }))
    if (batch.length === 0) return rows
    rows.push(...batch)
    if (rows.length > MAX_ROWS) throw new Error(`more than ${MAX_ROWS} rows`)
  }
}

/**
 * Builds the system prompt from the config.
 *
 * Every constraint the clinic set is stated as a rule the model must follow,
 * and the guardrails come last so they are the most recent thing in the
 * prompt. Note what is NOT delegated to the model: it offers times from a
 * list computed here, never confirms a booking. Writing to the calendar is
 * the booking code's job, and a model that believes it booked something will
 * say so to a patient -- and a listed time can be taken between this draft
 * and a person sending it.
 */
export function buildSystemPrompt(
  config: ReceptionistConfig,
  opts: {
    testMode: boolean
    /** Already narrowed to this person (typesForAudience). */
    offeredTypes: PromptType[]
    /** The ad's first-visit offer, for someone not known to come from the ad. */
    adOnlyTypes?: PromptType[]
    /** The plain first visit, when someone from the ad is offered the offer (typesForAudience's `regular`). */
    regularFirstVisit?: PromptType
    audience?: ReceptionistAudience
    calendar: ReceptionistCalendar
    leadOrigin?: LeadOrigin | null
    /** What they answered in the clinic's lead form (leadFormSection). */
    leadForm?: LeadFormAnswer[]
    /** Whether the find_free_times tool is on this request. */
    searchTool?: boolean
    /** book_appointment is on this request -- only ever with sendsItself. */
    canBook?: boolean
    /** add_to_waitlist is on this request -- only ever with sendsItself. */
    canWaitlist?: boolean
    /** Visits they already have, which they may want to move. */
    bookedVisits?: BookedVisit[]
    /** Times their visit was changed without them coming (loadRepeatChanges). */
    changesWithoutComing?: number
    /** From how many on the next is a person's (changeLimits). */
    changeLimits?: ChangeLimits
    /** A real draft for staff to send, to this person (not Try Alba). */
    draft?: { personName: string | null }
    /** What the lead already holds, so a new patient is not asked for it again. */
    knownDetails?: { name: boolean; email: boolean; phone?: boolean }
    /**
     * Sent without a person reading it first (receptionist-draft-cron, when
     * the clinic's hours switches say so), rather than left as a draft. The
     * model is then given hand_over_to_colleague.
     */
    sendsItself?: boolean
    /** Booking for a child of the person writing (minorsSection); absent, nothing is said about it. */
    minors?: { forNewChild: PromptType[]; forReturningChild: PromptType[]; children: PromptChild[] }
    /** Booking for someone new they bring (someoneTheyBringSection); canGive: give_visit_to is on. */
    bringsSomeone?: { types: PromptType[]; referred: boolean; canGive: boolean }
    /** Their own first visit as someone a patient referred (referralSection), for someone new. */
    referral?: { types: PromptType[] }
    /** What the visits after the first and the bonos cost (laterPricesSection). */
    laterPrices?: { sessions: PromptType[]; packages: PromptPackage[]; bonosAsked?: boolean }
    /** The part of the day nearly all their visits are in (usualPartOfDay), or null. */
    usualPartOfDay?: PartOfDay | null
    /** The clinic's address, contact and hours from its settings (clinicDetailsSection). */
    clinicDetails?: PromptClinic[]
    /** The practitioners' full names (loadTeamNames, teamSection). */
    team?: string[]
    /** Those of them who only do visits nobody else does (loadSeparateWork). */
    separate?: SeparateWork[]
    /** What this clinic asks them before any price or time (questionsFirst); null where it does not. */
    questionsFirst?: QuestionsFirst | null
  },
): ReceptionistPrompt {
  const personName = promptSafeName(opts.draft?.personName)
  const adOnly = opts.adOnlyTypes ?? []
  // Asked before anything else (questionsFirstSection), or worked in later.
  const first = opts.questionsFirst ?? null
  // The role part is the same for every conversation, so it goes by the
  // clinic's setting; who is asked first is said with what comes first.
  const questions = config.questionsFirst ? '' : config.qualificationQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')
  // Only when there are types to offer: with none, the types section already
  // says booking goes to a colleague, and a list would contradict it.
  // Times are listed when there is something to book or a visit to move.
  const hasTimes = Boolean(opts.offeredTypes.length || adOnly.length || opts.bookedVisits?.length)
  const availability = hasTimes ? opts.calendar.availability : null

  // What is the same for every conversation at this clinic first, and what
  // is about this person and this moment after it: see utils/receptionistPrompt.ts.
  // Sections that refer to one another ("the Booking list below", "Stop and
  // hand over to a person when") still read in the right direction.
  // The clinic part is a patient's too, byte for byte, so the two share one
  // cache entry: see utils/receptionistPrompt.ts.
  const clinic = clinicPromptPart({
    personaName: config.personaName,
    toneLine: TONE_WORDING[config.tone] ?? TONE_WORDING.warm_brief!,
    languages: config.languages,
    clinicDetails: opts.clinicDetails ?? [],
    team: opts.team ?? [],
    separate: opts.separate,
    knowledge: config.knowledge,
    noKnowledge: `# What you know about this clinic\n\nNothing ${opts.clinicDetails?.length ? 'else ' : ''}has been configured yet. For anything ${opts.clinicDetails?.length ? 'not under "The clinic"' : 'about the clinic'}, say you will check with your colleague rather than guessing.`,
    sendsItself: Boolean(opts.sendsItself),
  })
  // What only a lead's conversation has, after it.
  const role = [
    `${ROLE_HEADING}\nYou answer enquiries from prospective patients.`,
    // Whatever the tone, an opener like "¡Perfecto!" is what makes a reply
    // read as a bot, and it is the first thing an owner trying Alba notices.
    `Sound like an experienced clinic receptionist: neutral, professional, to the point. Do not open with an exclamation or filler ("¡Perfecto!", "¡Genial!", "¡Estupendo!", "¡Claro!", "¡Claro que sí!", "¡Por supuesto!", "Great!", "Perfect!"), do not use emojis -- not even to answer one of theirs -- and do not greet with an exclamation ("¡Hola, María!", "¡Buenas tardes!"), and do not praise the patient's question. Start with the substance.`,
    // The whole conversation is in the messages, and a receptionist who asks
    // for something the patient said three messages ago reads as a form.
    `Read the whole conversation before replying. Never ask for something the patient has already told you or that is already known about them, and never repeat a question that has been answered.`,
    // "¿Tengo artrosis, me podéis ayudar?" answered only with "lo valoramos
    // en la primera visita" gives the patient no reason to come to it. A line
    // on how chiropractic is used for that, honest about what it is not,
    // does -- and the assessment is still the chiropractor's.
    `# When they mention a condition\nIf the patient names a condition or symptom (artrosis, ciática, hernia discal, dolor cervical...) and asks whether you can help, first say in one or two sentences how chiropractic care is generally used for it -- for example to improve mobility, ease stiffness and reduce the load on the affected joints -- taking what the clinic knowledge says about it first when it covers it. Speak in general terms ("se trabaja para", "puede ayudar a"), never diagnose them, never promise a result, never describe what an adjustment does to the nerve, joint or disc, and never say it replaces their doctor's treatment. Then say the chiropractor will assess their particular case at the first visit, and move on to booking.`,
    questions
      ? `# Questions you may work in\nOnly once the patient's own request has been dealt with, at most one per reply, and never as a condition for booking. Skip any the conversation or "What you already know about this person" already answers. A question about how they heard about the clinic is for the clinic's records: never ask it when that is already known, never ask it to work out a price (answer the price as "What you can offer" says), and otherwise ask it at most once, at the very end, after a time has been agreed.\n\n${questions}`
      : '',
    // After the condition section, as it always was: it ends "move on to
    // booking", and read after the hand-over rules it won over them -- an ad
    // lead's worsening migraines went unhanded 6 times in 6 (eval, 21 Nov).
    escalationSection(config.escalationRules, Boolean(opts.sendsItself)),
    config.neverSays ? `# Never\n\n${config.neverSays}` : '',
    // Offered to a lead too, refused there (receptionistDraft.ts), only so
    // that a lead's tools are a patient's and the two share one cache entry.
    opts.sendsItself && opts.canBook ? `stop_follow_ups is for the clinic's own patients: never call it in this conversation.` : '',
    opts.testMode
      ? `# Test mode\nYou are being tried out by the clinic owner. Nothing you say reaches a patient and nothing is booked. Answer exactly as you would for real -- confidentiality included: the owner is trying what a patient would get.`
      : '',
    opts.draft
      ? opts.sendsItself
        ? `# This reply is sent as it is\nIt goes straight to them: nobody at the clinic reads it first. Write the message itself and nothing else -- no preamble, no options to choose between, no notes to anyone. Whenever a rule under "Stop and hand over to a person when" applies, they want something you cannot do, or you are not sure what to answer, call hand_over_to_colleague with the reason before you reply. ${opts.canBook ? `${CONFIRM_BEFORE_BOOKING} Then call book_appointment with it (to move a visit they already have, with move_visit_on); only once it confirms, tell them it is booked, with the day, time and who with. If it refuses, offer another free time or call hand_over_to_colleague. To cancel a visit they already have, call cancel_appointment with visit_on.` : 'When they accept a time, call hand_over_to_colleague saying exactly what to book or move (type, day, time and who with): a colleague books it, and you tell them they will get a confirmation.'}`
        : `# This reply is a draft\nA member of staff will read what you write before it is sent, and may edit it. Write the message itself and nothing else -- no preamble, no options to choose between, no notes to the reader. That member of staff is the colleague who books, moves and cancels, and they do it as they send this: so write it as the clinic answering itself, not as somebody passing it on. When they accept a time or ask for a change or a cancellation, write it as done ("Te confirmo el jueves 3 a las 16:30 con …", "Te la cancelo") -- never "se lo paso a mi compañera" or "mi compañera te lo confirmará", which would reach them from that very colleague. Only something the chiropractor must see (a symptom, a complaint) is still passed on in the words: "se lo paso a [the chiropractor's name]". (A clinic answering in drafts sent none of 26 drafts as written in its first two days: they all said a colleague would confirm, and the colleague was the one sending them, 30 Nov - 1 Dec 2026.)`
      : '',
  ]

  const conversation = [
    receptionistClockSection(opts.calendar.now, opts.calendar.timeZone),
    opts.leadOrigin ? leadOriginSection(opts.leadOrigin) : '',
    leadFormSection(opts.leadForm ?? []),
    opts.audience ? audienceSection(opts.audience) : '',
    // They are writing from their phone: asking for its number is asking for
    // what the clinic already has, whatever the clinic knowledge says a
    // booking needs.
    // Unless they are not: the website chat and Messenger carry no number,
    // and a new patient booked without one never gets a confirmation.
    opts.knownDetails?.phone === false
      ? `They are writing from the chat on the clinic's website or from Messenger, so the clinic does not have their phone number. ${newPatientDetailsSection(opts.knownDetails)} To book them you also need their mobile number: ask for it together with those, once, and pass it to book_appointment as phone exactly as they wrote it.`
      : `Never ask for their phone number when they are writing on WhatsApp: you are talking to them on it. ${newPatientDetailsSection(opts.knownDetails ?? { name: false, email: false })}`,
    // Booking outranks qualifying. A patient who writes "quiero una cita" and
    // gets "¿qué te ocurre?" back has been handed a form before they were
    // handed an appointment, and that is where enquiries go quiet.
    first?.ask.length ? questionsFirstSection(config.personaName, first) : `# What comes first\nThe aim of every conversation is to get the patient booked. If they ask for an appointment, move towards booking in this same reply: ${availability ? 'offer times from the Booking list below, or ask which days suit them if you need to know first' : 'ask which days or times suit them'}. Do not ask about their symptoms, how long they have had them or how they heard about the clinic first -- none of that is a condition for booking. If they asked a question, answer it before anything else.${first ? ` ${QUESTIONS_ASKED_LINE}` : ''}`,
    // "¿Cuánto cuesta la sesión?" from someone who has never been was answered
    // with the single-session and package prices, and "you need a first
    // visit" -- without its price, the one number they needed.
    opts.audience && opts.audience !== 'existing'
      ? `# Prices for someone new\nThey have not been to the clinic yet, so whatever they call it -- la cita, la sesión, la visita, la consulta -- a question about the price is about their first visit: give that price only, as "What you can offer" says for them. Only if they then ask about the visits after it, give the session price from "Visits after the first (length and price), and bonos" (or the clinic knowledge, for anything not there) -- and about bonos only what that section says -- and add that your colleague, the chiropractor, will explain their care plan and how many sessions they need at the first visit. After giving a price, offer to send them availability.`
      : '',
    // The types come from the database at the moment of drafting, not from
    // the model's reading of the knowledge cards: an owner who withholds a
    // type, or archives it, has it gone from the next reply.
    offeredTypesSection(opts.offeredTypes, adOnly, { referralVisit: Boolean(opts.referral?.types.length), regularFirstVisit: opts.regularFirstVisit }),
    opts.laterPrices ? laterPricesSection(opts.laterPrices) : '',
    opts.referral ? referralSection({ ...opts.referral, canBook: !!opts.canBook, sendsItself: !!opts.sendsItself }) : '',
    opts.minors ? minorsSection({ ...opts.minors, canBook: !!opts.canBook, sendsItself: !!opts.sendsItself, bringsSomeone: Boolean(opts.bringsSomeone) }) : '',
    opts.bringsSomeone ? someoneTheyBringSection({ types: opts.bringsSomeone.types, referred: opts.bringsSomeone.referred, canGive: opts.bringsSomeone.canGive, canBook: !!opts.canBook, sendsItself: !!opts.sendsItself }) : '',
    rescheduleSection(opts.bookedVisits ?? [], opts.calendar.timeZone, { listVisits: true, canBook: opts.canBook }),
    opts.usualPartOfDay ? usualPartOfDaySection(opts.usualPartOfDay) : '',
    repeatChangeSection(opts.changesWithoutComing ?? 0, { canBook: opts.canBook, sendsItself: opts.sendsItself, limit: opts.bookedVisits?.length ? opts.changeLimits?.move : opts.changeLimits?.book }),
    // The real free times, computed by loadReceptionistCalendar, as a list to
    // offer from. Without one -- the calendar could not be read -- the model
    // asks when suits and a colleague picks the time (#691): a model told to
    // "offer times" with nothing to offer from invents them.
    hasTimes
      ? receptionistBookingSection({ availability, slotsPerReply: config.slotsPerReply, bookingWindowDays: config.bookingWindowDays, searchTool: opts.searchTool && Boolean(availability), withWhom: opts.calendar.withWhom, insteadOf: opts.calendar.insteadOf })
      : '',
    // The single most important line in this prompt. When it can book, what
    // it may say is held to what book_appointment and cancel_appointment
    // actually did.
    opts.canBook
      ? `Never say an appointment is booked, moved or confirmed unless book_appointment has just confirmed it in this reply, and never that one is cancelled unless cancel_appointment has.`
      : `You must NEVER state that an appointment is booked, confirmed or reserved. A member of staff or the booking system confirms them${availability ? ', and a listed time can be taken before then' : ''}. ${availability ? 'If the patient accepts a time, say you are passing it on and that they will get a confirmation.' : 'Once the patient has said when suits them, say you are passing it on and that they will get a confirmation.'}`,
    opts.canWaitlist ? WAITLIST_SECTION : '',
    // Flattened by promptSafeName: the name is whatever the person typed into
    // a form, and must not be able to start a section of its own.
    personName ? `The person you are replying to is called ${personName}.` : '',
    // Last, so nothing above can be read as overriding it.
    CONFIDENTIALITY_SECTION,
  ]

  return { clinic, role: role.filter(Boolean).join('\n\n'), conversation: conversation.filter(Boolean).join('\n\n') }
}

/**
 * Whether a lead arriving now should be handed to the receptionist.
 *
 * Leads are created with ai_state 'none', and the only thing that has ever
 * changed it is a button in the Inbox -- which sets 'paused' when a person
 * takes over and 'handling' when they hand back. So a lead could only reach
 * 'handling' by a person first taking over a conversation the receptionist
 * was never on.
 *
 * The consequence was quiet and total: the tick that drafts replies looks for
 * ai_state 'handling', so with nothing ever setting it, it had nothing to do
 * on any lead in any clinic. The switch said the receptionist reads real
 * enquiries; no enquiry was ever given to it.
 *
 * Which is what the switch means, then: on, new leads arrive with the
 * receptionist on them. Off, they arrive exactly as they always did.
 */
export async function receptionistHandlesNewLeads(supabase: any, accountId: string): Promise<boolean> {
  const { data } = await supabase
    .from('receptionist_config')
    .select('enabled')
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data?.enabled) return false
  // Switched on is not enough: the subscription may not include it, or be a
  // trial that has used its allowance. A lead marked as the AI's that nothing
  // drafts for is a question nobody reads.
  const { data: subscription } = await supabase
    .from('subscriptions')
    .select(TRIAL_ALLOWANCE_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!hasReceptionist(subscription)) return false
  return !(await trialAllowanceUsedUp(supabase, accountId, subscription))
}

/**
 * Whether a lead the receptionist is handling will actually be drafted for:
 * switched on, and the account entitled to the receptionist (on its own or
 * through Growth) -- the same two things the drafting tick
 * (receptionist-draft-cron) checks before it looks at a lead.
 *
 * What the WhatsApp webhook asks when a lead on 'handling' writes. If the
 * answer is yes, the message is exactly what the tick is waiting for and the
 * lead stays the AI's. If no, nothing is going to draft a reply, and leaving
 * the lead marked as the AI's would hide a question nobody is reading -- so it
 * goes to a person.
 */
export async function receptionistDraftsFor(supabase: any, accountId: string): Promise<boolean> {
  return receptionistHandlesNewLeads(supabase, accountId)
}
