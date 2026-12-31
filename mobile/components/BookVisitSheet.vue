<script setup lang="ts">
// "Book the next visit": a bottom sheet that offers the day the care plan
// says the patient is due, a few working days around it, and the free times
// on the chosen day, so the next visit is one tap.
//
// Reusable on purpose. The patient record opens it from Book, My Day links to
// /patients/<id>?book=1, and finishing a visit will open it with its own
// header (the `header` slot) -- so it takes only the patient and optional
// hints, and works out everything else itself.
//
// The times are read the way the online booking page and the patient app
// read them (utils/bookingSlots.ts), but every half hour rather than one visit
// after another: the practitioner's own hours (the
// clinic's when they have none), whole visits inside a window, clear of the
// availability blocks for them or the whole clinic -- read in the CLINIC's
// time zone, not the phone's. Another patient already booked at that time
// does NOT grey a time out: most clinics see several patients an hour with
// one practitioner, as the web calendar now assumes too (utils/moveClash).
//
// The insert is the web's staff booking (NewAppointmentPanel): same columns,
// source 'staff'. save_appointment_if_free is service-role only, so the block
// check is the client-side one the web's move check does (utils/moveClash),
// asked again of the database right before the insert -- the slots on screen
// can be minutes old.
import type { BusinessHours } from '../../utils/businessHours'
import type { BookingBusyRange, StaffTime, StaffTimeState } from '../../utils/bookingSlots'
import type { AppointmentTypeOverride } from '../../utils/appointmentOverrides'
import type { ClashCandidateBlock } from '../../utils/moveClash'
import { planVisitsToBook } from '../../utils/planRenewal'
import type { RepeatRule } from '../../utils/repeatSeries'
import type { RepeatChoice } from './BookVisitOptions.vue'
import type { SendChannel } from '../../utils/sendRoutes'

const props = defineProps<{
  patientId: string
  /** Who the visit is with. Default: the patient's practitioner, else the signed-in one. */
  practitionerId?: string | null
  /** The visit's type. Default: the type of their last visit. */
  typeId?: string | null
  /** YYYY-MM-DD to centre the days on. Default: worked out from the care plan. */
  suggestedDate?: string | null
  /**
   * An exact start the agenda asked for (a slot held down on the timeline).
   * Offered on its day even when it is off the usual grid of whole visits --
   * the web's staff calendar books any free time -- and preselected.
   */
  preferredStart?: string | null
  /** The heading. Default: "Book the next visit", or "Move the visit". */
  title?: string | null
  /**
   * Move this visit instead of booking a new one: the same days, free times
   * and clash check, but the visit keeps its length and type, and saving is
   * the web's reschedule (calendar.vue confirmReschedule).
   */
  move?: {
    appointmentId: string
    startsAt: string
    endsAt: string
    roomId: string | null
    /** The room it was dragged to on the agenda's room columns, when that is
     *  another one (null: out of any room). Absent: it stays where it is. */
    toRoomId?: string | null
  } | null
  /** The room a new visit goes in: the agenda's room column a slot was held in. */
  roomId?: string | null
  /** That room's name (the new one, for a move), said beside the practitioner. */
  roomName?: string | null
  /**
   * Start with "the rest of the plan" on: every visit the care plan still has
   * unbooked, at its cadence from the time chosen (the record's "Book the
   * plan's visits", the web's Repeat → Follow care plan).
   */
  followPlan?: boolean
  /**
   * The time was picked on the agenda (placing a visit, canvas C4): no days
   * and no grid of times here, only what is about to be booked and the button.
   */
  placed?: boolean
  /**
   * The moments tapped on the agenda so far, in order; the first is
   * `preferredStart`. Two or more are booked together, each with whose column
   * and room it was tapped in, and told to the patient in one message.
   */
  picks?: { startsAt: string; practitionerId: string | null; roomId: string | null }[]
  /** Placed: a bar under the agenda, which stays live for the next tap, rather than a sheet over it. */
  bar?: boolean
  /** The clinic to book at, when it is not the one the app is working in (the all-clinics day). */
  clinicId?: string | null
}>()

const emit = defineEmits<{
  /** `count`: how many were booked, when it was a series. */
  booked: [{ appointmentId: string; startsAt: string; endsAt: string; count?: number }]
  close: []
  /** Placed: take back the moment at this position. */
  removePick: [index: number]
}>()

const moving = computed(() => !!props.move)
// The room the visit ends up in: the one it was dragged to, the one it is in,
// or, for a new visit, the room column its slot was held in.
const targetRoomId = computed(() => (props.move ? (props.move.toRoomId !== undefined ? props.move.toRoomId : props.move.roomId) : roomTouched.value ? room.value || null : (props.roomId ?? null)))
const roomChanged = computed(() => !!props.move && targetRoomId.value !== props.move.roomId)

const supabase = useSupabaseClient()
const { insertVisits, saveMove: writeMove } = useBookVisits()
const { place } = usePlaceInCalendar()
const t = useT()
const { context, ownDiaryOnly } = usePractitionerContext()

interface TypeRow { id: string; name: string; duration_minutes: number; sort_order: number | null; on_duty: boolean }
interface PractitionerRow { id: string; full_name: string; business_hours: BusinessHours | null }
interface ClinicRow { id: string; timezone: string | null; business_hours: BusinessHours | null; open_room: boolean }
interface VisitRow { starts_at: string; appointment_type_id: string | null; practitioner_id: string | null }
interface PlanRow { frequency_value: number; frequency_unit: 'week' | 'month'; visits_per_period: number | null; total_visits: number | null; started_at: string }
interface PatientRow { first_name: string; default_practitioner_id: string | null; clinic_id: string | null; is_minor: boolean; do_not_contact: boolean }

const loading = ref(true)
const loadError = ref('')
const patient = ref<PatientRow | null>(null)
const types = ref<TypeRow[]>([])
const allPractitioners = ref<PractitionerRow[]>([])
// Every practitioner's links to a clinic, each with the week they work there when they have one.
const clinicLinks = ref<{ team_member_id: string; clinic_id: string; business_hours: BusinessHours | null }[]>([])
const dayHours = ref<{ team_member_id: string; day: string; ranges: [string, string][]; like_weekday?: string | null }[]>([])
const overrides = ref<AppointmentTypeOverride[]>([])
const clinic = ref<ClinicRow | null>(null)
const plan = ref<PlanRow | null>(null)
const lastVisit = ref<VisitRow | null>(null)
const nextVisit = ref<VisitRow | null>(null)

// -- The rest of the booking (BookVisitOptions) --------------------------------
const note = ref('')
const rooms = ref<{ id: string; name: string }[]>([])
const roomTouched = ref(false)
const room = ref(props.roomId ?? '')
function chooseRoom(id: string) {
  roomTouched.value = true
  room.value = id
}
const shownRoomName = computed(() => (roomTouched.value ? (rooms.value.find((r) => r.id === room.value)?.name ?? null) : props.roomName))
const repeat = ref<RepeatChoice>('none')
const sendConfirmation = ref(true)
const confirmBy = ref<SendChannel | null>(null)
const askDeposit = ref(true)

const typeId = ref('')
const deposit = useTypeDeposit(typeId)
const practitionerId = ref('')
const anchorDate = ref('')
const selectedDate = ref('')
const selectedSlot = ref<number | null>(null)
const changing = ref(false)
// Moving only: why, and whether the patient hears about it.
const reasons = ref<{ id: string; name: string }[]>([])
const reasonId = ref<string | null>(null)
const notifyPatient = ref(true)

// calendar_scope 'own': this person sees, and may book, only their own
// diary. Offering anyone else's free times would read them through an RLS
// filter that hides that person's appointments -- every slot would look free
// (ownDiaryOnly, from usePractitionerContext).

const practitioners = computed(() => {
  if (!context.value) return []
  if (ownDiaryOnly.value) {
    const me = allPractitioners.value.find((p) => p.id === context.value!.teamMemberId)
    return [me ?? { id: context.value.teamMemberId, full_name: context.value.fullName, business_hours: null }]
  }
  return allPractitioners.value
})
// With the hours they work at THIS clinic (practitionerHoursAt): somebody at
// two locations can have a week for each, and the time they are down to be at
// the other one is not theirs here. Everything below reads business_hours off
// this, so the days, the times and the series check all follow.
const practitioner = computed(() => withHoursHere(practitionerId.value))
function withHoursHere(id: string) {
  const chosen = practitioners.value.find((p) => p.id === id)
  if (!chosen) return null
  return {
    ...chosen,
    business_hours: withDayHours(
      practitionerHoursAt(clinic.value?.id, clinic.value?.business_hours, chosen.business_hours, clinicLinks.value.filter((l) => l.team_member_id === chosen.id)),
      dayHours.value.filter((d) => d.team_member_id === chosen.id),
    ),
  }
}
const type = computed(() => types.value.find((x) => x.id === typeId.value) ?? null)
// «Sala abierta»: a type seen by whoever is on duty is booked at the clinic
// with nobody's name, unless somebody is chosen. practitionerId is then
// ON_DUTY, saved as null, and its times and what is left of them are the
// database's (get_open_room_calendar), as on the web.
const ON_DUTY = '__on_duty__'
const isDutyType = computed(() => !!clinic.value?.open_room && !!type.value?.on_duty)
const onDuty = computed(() => isDutyType.value && practitionerId.value === ON_DUTY)
const savedPractitionerId = computed(() => (practitionerId.value === ON_DUTY ? null : practitionerId.value || null))
const whoName = computed(() => (onDuty.value ? t('whoever is on duty', 'quien esté de turno') : practitioner.value?.full_name))
const dutyTimes = ref<{ starts_at: string; places: number; taken: number }[]>([])
async function readDuty(fromIso: string, toIso: string) {
  const { data, error } = await supabase.rpc('get_open_room_calendar', { p_clinic_id: clinic.value!.id, p_from: fromIso, p_to: toIso })
  return { rows: ((data ?? []) as { appointment_type_id: string; starts_at: string; places: number; taken: number }[]).filter((r) => r.appointment_type_id === typeId.value), error }
}
/** A place left at that start; the visit being moved does not take one from itself. */
function dutyFree(row: { starts_at: string; places: number; taken: number } | undefined) {
  if (!row) return false
  const own = props.move && !typeChanged.value && Date.parse(props.move.startsAt) === Date.parse(row.starts_at) ? 1 : 0
  return row.taken - own < row.places
}
/** Whether one start has a place, asked now. */
async function dutyPlaceAt(start: Date): Promise<{ free: boolean; error: boolean }> {
  const { rows, error } = await readDuty(start.toISOString(), new Date(start.getTime() + 60000).toISOString())
  return { free: dutyFree(rows.find((r) => Date.parse(r.starts_at) === start.getTime())), error: !!error }
}
// A moved visit keeps its own length, as a drag on the web calendar does.
// A move can change the visit's type too (the web's "Cambiar"): kept at its
// own length unless the type is changed, then the new type's length.
const typeChanged = computed(() => !!props.move && !!props.typeId && typeId.value !== props.typeId)
const duration = computed(() => {
  if (props.move && !typeChanged.value) return Math.max(5, Math.round((Date.parse(props.move.endsAt) - Date.parse(props.move.startsAt)) / 60000))
  return durationWith(practitionerId.value)
})
function durationWith(who: string) {
  if (isDutyType.value) return type.value!.duration_minutes
  return type.value ? effectiveDuration(type.value.duration_minutes, type.value.id, who, overrides.value) : 30
}
const timeZone = computed(() => clinic.value?.timezone || DEFAULT_CLINIC_TIMEZONE)

// Staff booking treats "no hours set anywhere" as no restriction (the web
// calendar's opt-in rule). bookingSlotsForDay needs windows to step through,
// so that case gets a plain working day, and the sheet says so.
const FALLBACK_DAY: [string, string][] = [['08:00', '20:00']]
const FALLBACK_HOURS: BusinessHours = { mon: FALLBACK_DAY, tue: FALLBACK_DAY, wed: FALLBACK_DAY, thu: FALLBACK_DAY, fri: FALLBACK_DAY, sat: FALLBACK_DAY, sun: [] }
const hoursConfigured = computed(() => hasBusinessHoursConfigured(clinic.value?.business_hours) || hasBusinessHoursConfigured(practitioner.value?.business_hours))
const clinicHours = computed<BusinessHours | null>(() => (hoursConfigured.value ? (clinic.value?.business_hours ?? null) : FALLBACK_HOURS))

function isWorkingDay(date: string) {
  return bookingWindowsFor(date, clinicHours.value, practitioner.value?.business_hours).length > 0
}

const todayKey = computed(() => clinicDateOf(new Date(), timeZone.value))

// The care plan's cadence after the visit they are next booked for, or the
// last one they had: the date care_plan_continuity_alerts would call them due.
const suggestion = computed<{ date: string; reason: string }>(() => {
  if (props.suggestedDate) return { date: props.suggestedDate, reason: '' }
  const base = nextVisit.value ?? lastVisit.value
  if (plan.value && base) {
    const from = clinicDateOf(new Date(base.starts_at), timeZone.value)
    const date = nextDueDate(plan.value, from)
    return { date: date < todayKey.value ? todayKey.value : date, reason: `${t('Care plan', 'Plan')}: ${cadenceLabel(plan.value, t)}` }
  }
  return { date: addDaysToDate(todayKey.value, 7), reason: plan.value ? `${t('Care plan', 'Plan')}: ${cadenceLabel(plan.value, t)}` : '' }
})
// What the sheet says about where the suggested day came from.
const suggestionLead = computed(() => {
  if (props.suggestedDate) return ''
  if (suggestion.value.reason) return `${suggestion.value.reason} → ${t('around', 'hacia el')} ${longDay(suggestion.value.date)}`
  return t('No care plan: a week out', 'Sin plan: dentro de una semana')
})

function firstWorkingDayFrom(date: string) {
  for (let i = 0; i < 60; i++) {
    const d = addDaysToDate(date, i)
    if (isWorkingDay(d)) return d
  }
  return date
}

// One working day before the anchor (when that is not in the past), the
// anchor, and the working days after it -- five chips. A date chosen with
// "Other date…" is kept even when nobody works that day, so the answer
// ("no free times") is on screen rather than the choice silently moving.
const dayChips = computed(() => {
  if (!anchorDate.value) return []
  const out: string[] = []
  for (let i = 1; i <= 14; i++) {
    const d = addDaysToDate(anchorDate.value, -i)
    if (d < todayKey.value) break
    if (isWorkingDay(d)) {
      out.push(d)
      break
    }
  }
  out.push(anchorDate.value)
  for (let i = 1; out.length < 5 && i <= 60; i++) {
    const d = addDaysToDate(anchorDate.value, i)
    if (isWorkingDay(d)) out.push(d)
  }
  return out
})

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
function chipWeekday(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(locale.value, { weekday: 'short', timeZone: 'UTC' })
}
function chipDay(date: string) {
  return Number(date.slice(8, 10))
}
function longDay(date: string) {
  return shortDayLabel(new Date(`${date}T12:00:00Z`), locale.value, 'UTC')
}

// -- Busy time on the chosen day -------------------------------------------
const busy = ref<BookingBusyRange[]>([])
const slotsLoading = ref(false)
const slotsError = ref('')
let busyRun = 0

async function fetchBusy(fromIso: string, toIso: string, practId: string) {
  if (!clinic.value) return { blocks: [] as ClashCandidateBlock[], error: null as string | null }
  // This clinic's blocks, and the practitioner's own at any clinic: someone
  // who works at two clinics is still one person (useMoveClashCheck);
  // another clinic's closure is that clinic's.
  const blocks = await supabase
    .from('availability_blocks')
    .select('starts_at, ends_at, practitioner_id, room_id, note, clinic_id')
    .or(`clinic_id.eq.${clinic.value.id},practitioner_id.eq.${practId}`)
    .lt('starts_at', toIso)
    .gt('ends_at', fromIso)
  return { blocks: (blocks.data as ClashCandidateBlock[] | null) ?? [], error: blocks.error?.message ?? null }
}

async function loadBusy() {
  if (!selectedDate.value || !practitionerId.value || !clinic.value) return
  const run = ++busyRun
  slotsLoading.value = true
  slotsError.value = ''
  const from = startOfLocalDate(selectedDate.value, timeZone.value).toISOString()
  const to = startOfLocalDate(nextDate(selectedDate.value), timeZone.value).toISOString()
  if (onDuty.value) {
    const { rows, error } = await readDuty(from, to)
    if (run !== busyRun) return
    if (error) slotsError.value = t('Could not load the free times.', 'No se han podido cargar las horas libres.')
    dutyTimes.value = rows
    slotsLoading.value = false
    return
  }
  const { blocks, error } = await fetchBusy(from, to, practitionerId.value)
  if (run !== busyRun) return
  if (error) slotsError.value = t('Could not load the free times.', 'No se han podido cargar las horas libres.')
  // A block for this practitioner, or one naming nobody (the whole clinic).
  // A room's own block does not close the practitioner's diary.
  busy.value = blocks.filter((b) => b.practitioner_id === practitionerId.value || (b.practitioner_id === null && b.room_id === null))
  slotsLoading.value = false
}

const preferredMs = computed(() => (props.preferredStart ? Date.parse(props.preferredStart) : null))
// Every time of the day: the free ones as before, and the blocked and
// out-of-hours ones greyed but still choosable -- the desk puts a visit over
// lunch or on top of another on purpose, as the web calendar lets it after
// asking (utils/bookingSlots.ts staffDayTimes). The time held down on the
// agenda is listed whether or not it is on the grid of whole visits.
const times = computed<StaffTime[]>(() => {
  if (!selectedDate.value || !practitionerId.value) return []
  const p = preferredMs.value
  if (onDuty.value) {
    const list: StaffTime[] = dutyTimes.value
      .filter((r) => Date.parse(r.starts_at) > Date.now())
      .map((r) => ({ at: new Date(r.starts_at), state: dutyFree(r) ? 'free' : 'busy' }))
    // A start the agenda asked for that nobody is on duty at: greyed, and theirs to force.
    if (p !== null && clinicDateOf(new Date(p), timeZone.value) === selectedDate.value && !list.some((x) => x.at.getTime() === p)) list.push({ at: new Date(p), state: 'closed' })
    return list.sort((a, b) => a.at.getTime() - b.at.getTime())
  }
  return staffDayTimes({
    date: selectedDate.value,
    timeZone: timeZone.value,
    clinicHours: clinicHours.value,
    practitionerHours: practitioner.value?.business_hours,
    durationMinutes: duration.value,
    busy: busy.value,
    extra: p !== null && clinicDateOf(new Date(p), timeZone.value) === selectedDate.value ? [new Date(p)] : [],
  })
})
const freeCount = computed(() => times.value.filter((x) => x.state === 'free').length)
const selectedState = computed<StaffTimeState | null>(() => times.value.find((x) => x.at.getTime() === selectedSlot.value)?.state ?? null)
const forcing = computed(() => selectedState.value === 'busy' || selectedState.value === 'closed')
function slotClass(s: StaffTime) {
  const chosen = selectedSlot.value === s.at.getTime()
  if (s.state === 'free') return chosen ? 'bg-brand font-normal text-brand-on' : 'border border-line-control bg-surface text-ink-700'
  if (chosen) return 'border-[1.5px] border-warning-border bg-warning-bg font-semibold text-warning-text'
  return `border border-dashed border-line bg-surface-subtle text-ink-faint ${s.state === 'busy' ? 'line-through' : ''}`
}

// The time of day they usually come, preselected when it is free that day --
// most patients keep their slot.
const usualTime = computed(() => {
  const visit = nextVisit.value ?? lastVisit.value
  return visit ? clinicTimeLabel(new Date(visit.starts_at), timeZone.value) : null
})
// A time already chosen stays chosen, free or not: one picked on purpose in
// blocked time must not be dropped when the diary is read again.
watch(times, (list) => {
  if (selectedSlot.value !== null && list.some((s) => s.at.getTime() === selectedSlot.value)) return
  if (preferredMs.value !== null && list.some((s) => s.at.getTime() === preferredMs.value)) {
    selectedSlot.value = preferredMs.value
    return
  }
  if (moving.value) {
    selectedSlot.value = null
    return
  }
  const usual = usualTime.value ? list.find((s) => s.state === 'free' && clinicTimeLabel(s.at, timeZone.value) === usualTime.value) : undefined
  selectedSlot.value = usual ? usual.at.getTime() : null
})

watch([selectedDate, practitionerId, () => (onDuty.value ? typeId.value : '')], () => {
  selectedSlot.value = null
  loadBusy()
})
// Placed: the first moment tapped can change while this is open.
const whoTouched = ref(false)
watch([() => props.preferredStart, () => props.suggestedDate, () => props.practitionerId], () => {
  if (loading.value || !props.bar) return
  if (!whoTouched.value) practitionerId.value = startingPractitioner()
  if (props.suggestedDate) anchorDate.value = selectedDate.value = props.suggestedDate
  const p = preferredMs.value
  selectedSlot.value = p !== null && times.value.some((x) => x.at.getTime() === p) ? p : null
})
/** On duty unless a colleague's column was tapped, or the visit being moved is somebody's. */
function startingPractitioner() {
  return isDutyType.value && !props.practitionerId && !ownDiaryOnly.value ? ON_DUTY : usualPractitioner()
}
// A type on duty starts with nobody chosen, and any other needs somebody.
watch(typeId, () => {
  if (loading.value) return
  if (isDutyType.value && !ownDiaryOnly.value) practitionerId.value = ON_DUTY
  else if (practitionerId.value === ON_DUTY) practitionerId.value = usualPractitioner()
})
function usualPractitioner() {
  const candidates = [props.practitionerId, patient.value?.default_practitioner_id, lastVisit.value?.practitioner_id, context.value?.teamMemberId]
  return candidates.find((id) => id && practitioners.value.some((m) => m.id === id)) ?? practitioners.value[0]?.id ?? ''
}

function pickDay(date: string) {
  selectedDate.value = date
}
function onOtherDate(e: Event) {
  const value = (e.target as HTMLInputElement).value
  if (!value) return
  anchorDate.value = value < todayKey.value ? todayKey.value : value
  selectedDate.value = anchorDate.value
}

// -- Loading what the sheet needs -------------------------------------------
async function load() {
  if (!context.value) return
  loading.value = true
  loadError.value = ''
  const nowIso = new Date().toISOString()
  const [p, ty, pr, links, ov, cl, pl, last, next, dh] = await Promise.all([
    supabase.from('patients').select('first_name, default_practitioner_id, clinic_id, is_minor, do_not_contact').eq('id', props.patientId).maybeSingle(),
    // Not group classes: a class place is taken in its session, from the web calendar.
    supabase.from('appointment_types').select('id, name, duration_minutes, sort_order, on_duty').is('archived_at', null).is('class_capacity', null).order('sort_order', { nullsFirst: false }).order('name'),
    supabase.from('team_members').select('id, full_name, business_hours').is('deleted_at', null).eq('is_practitioner', true).order('full_name'),
    supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours'),
    supabase.from('appointment_type_overrides').select('appointment_type_id, team_member_id, duration_minutes, price_cents'),
    supabase.from('clinics').select('id, timezone, business_hours, open_room').is('archived_at', null).order('name'),
    supabase.from('care_plans').select('frequency_value, frequency_unit, visits_per_period, total_visits, started_at').eq('patient_id', props.patientId).order('created_at', { ascending: false }).limit(1),
    supabase
      .from('appointments')
      .select('starts_at, appointment_type_id, practitioner_id')
      .eq('patient_id', props.patientId)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .order('starts_at', { ascending: false })
      .limit(1),
    supabase
      .from('appointments')
      .select('starts_at, appointment_type_id, practitioner_id')
      .eq('patient_id', props.patientId)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('starts_at', nowIso)
      .order('starts_at', { ascending: false })
      .limit(1),
    // One-off days from today on (shift_days): an extra Friday is a working
    // day here too, a day off is not. If it fails, their usual week.
    supabase.from('shift_days').select('team_member_id, day, ranges, like_weekday').gte('day', nowIso.slice(0, 10)),
  ])
  dayHours.value = (dh.data as typeof dayHours.value | null) ?? []
  const failed = [p, ty, pr, cl].find((r) => r.error)
  if (failed || !p.data) {
    loadError.value = failed?.error?.message ?? t('Patient not found.', 'Paciente no encontrado.')
    loading.value = false
    return
  }
  patient.value = p.data as PatientRow
  types.value = (ty.data as TypeRow[]) ?? []
  overrides.value = (ov.data as AppointmentTypeOverride[]) ?? []
  plan.value = ((pl.data as PlanRow[]) ?? [])[0] ?? null
  lastVisit.value = ((last.data as VisitRow[]) ?? [])[0] ?? null
  nextVisit.value = ((next.data as VisitRow[]) ?? [])[0] ?? null
  await loadPlanRemaining()

  const clinics = (cl.data as ClinicRow[]) ?? []
  // The clinic the app is working in (the agenda, My Day), as the web books
  // into store.currentClinicId -- not the patient's home clinic: booked
  // there from clinic B's agenda, the visit landed on A, never showed on the
  // agenda it was made from, and was checked against A's closures.
  clinic.value = clinics.find((c) => c.id === (props.clinicId ?? context.value!.clinicId)) ?? clinics.find((c) => c.id === patient.value!.clinic_id) ?? clinics[0] ?? null

  // The practitioners who work at this clinic, when the clinic has any linked.
  clinicLinks.value = (links.data as typeof clinicLinks.value | null) ?? []
  const linked = new Set(clinicLinks.value.filter((l) => l.clinic_id === clinic.value?.id).map((l) => l.team_member_id))
  const everyone = (pr.data as PractitionerRow[]) ?? []
  // A visit being moved keeps its practitioner even when they are not
  // linked to this clinic: dropped from the list, the move silently handed
  // the visit to someone else.
  allPractitioners.value = linked.size > 0 ? everyone.filter((m) => linked.has(m.id) || (props.move && m.id === props.practitionerId)) : everyone

  const typeCandidates = [props.typeId, lastVisit.value?.appointment_type_id, nextVisit.value?.appointment_type_id]
  typeId.value = typeCandidates.find((id) => id && types.value.some((x) => x.id === id)) ?? types.value[0]?.id ?? ''
  practitionerId.value = startingPractitioner()
  if (!props.move && clinic.value) {
    supabase.from('calendar_resources').select('id, name').eq('clinic_id', clinic.value.id).order('name').then(({ data }) => (rooms.value = data ?? []))
  }

  // A day picked on the agenda, or the day of the visit being moved, is
  // kept as it is: the answer for that day ("no free times") belongs on
  // screen, not a quiet jump to the next working day.
  anchorDate.value = props.preferredStart || props.move ? suggestion.value.date : firstWorkingDayFrom(suggestion.value.date)
  selectedDate.value = anchorDate.value
  if (props.move) {
    const { data: reasonRows } = await supabase.from('reschedule_reasons').select('id, name').order('name')
    reasons.value = (reasonRows as { id: string; name: string }[] | null) ?? []
    notifyPatient.value = !patient.value.is_minor && !patient.value.do_not_contact
  }
  loading.value = false
}
watch(() => context.value?.teamMemberId, (id) => id && load(), { immediate: true })

// -- Booking -----------------------------------------------------------------
const booking = ref(false)
const bookError = ref('')

// -- The rest of the care plan, as one series --------------------------------
// The plan's visits with no appointment yet: total, less those completed or
// booked since it started -- the web panel's count, so opening this twice
// does not book the plan twice. A plan with no end books its next few
// (planVisitsToBook), less those already booked ahead. Not offered to someone who sees only their
// own diary: a colleague's visits would not be counted and the plan would be
// booked over again. Capped at 26, as on the web.
const MAX_PLAN_SERIES = 26
const planRemaining = ref(0)
const seriesOn = ref(false)
async function loadPlanRemaining() {
  planRemaining.value = 0
  const p = plan.value
  if (!p || props.move || ownDiaryOnly.value) return
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('patient_id', props.patientId)
    .in('status', p.total_visits === null ? ['booked'] : ['completed', 'booked'])
    .is('deleted_at', null)
    .gte('starts_at', p.total_visits === null ? new Date().toISOString() : p.started_at)
  planRemaining.value = planVisitsToBook(p, 0, count ?? 0)
  seriesOn.value = !!props.followPlan && planRemaining.value > 1
}
// Several moments tapped on the agenda are the dates themselves: no series on top.
const severalPicks = computed(() => (props.picks?.length ?? 0) > 1)
const seriesAvailable = computed(() => !moving.value && !severalPicks.value && planRemaining.value > 1)
// The web panel's plain repeat: eight visits; daily steps over days nobody works.
const REPEAT_OCCURRENCES = 8
const REPEAT_UNIT = { daily: 'day', weekly: 'week', monthly: 'month' } as const
watch(seriesOn, (on) => on && (repeat.value = 'none'))
watch(repeat, (r) => r !== 'none' && (seriesOn.value = false))
const series = computed<Date[]>(() => {
  if (moving.value || severalPicks.value || !selectedStart.value) return []
  if (repeat.value !== 'none') {
    const rule: RepeatRule = { unit: REPEAT_UNIT[repeat.value], every: 1, count: REPEAT_OCCURRENCES }
    if (repeat.value === 'daily') rule.skipDay = (d) => !isWorkingDay(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
    return seriesStartsInZone(selectedStart.value, rule, timeZone.value)
  }
  if (!seriesOn.value || !seriesAvailable.value || !plan.value) return []
  const p = plan.value
  return seriesStartsInZone(selectedStart.value, { unit: p.frequency_unit, every: p.frequency_value, perPeriod: planVisitsPerPeriod(p), count: Math.min(planRemaining.value, MAX_PLAN_SERIES) }, timeZone.value)
})
const seriesPreview = computed(() => series.value.map((d) => new Date(d).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', timeZone: timeZone.value })).join(', '))

// Every visit this books, when it is more than one: the moments tapped on the
// agenda, each with whose column and room it was tapped in (unless one was
// chosen here for all), or the series.
type Slot = { start: Date; practitionerId: string; roomId: string | null; durationMin: number }
const slots = computed<Slot[]>(() => {
  if (severalPicks.value) {
    return props.picks!.map((p) => {
      const who = whoTouched.value || ownDiaryOnly.value ? practitionerId.value : p.practitionerId && practitioners.value.some((m) => m.id === p.practitionerId) ? p.practitionerId : startingPractitioner()
      return { start: new Date(p.startsAt), practitionerId: who, roomId: roomTouched.value ? room.value || null : p.roomId, durationMin: durationWith(who) }
    })
  }
  return series.value.map((start) => ({ start, practitionerId: practitionerId.value, roomId: targetRoomId.value, durationMin: duration.value }))
})
const several = computed(() => slots.value.length > 1)
const whenLabel = (d: Date) => `${longDay(clinicDateOf(d, timeZone.value))} · ${clockLabel(clinicTimeLabel(d, timeZone.value))}`
const pickRows = computed(() => (props.picks ?? []).map((p, i) => ({ key: p.startsAt, label: whenLabel(new Date(p.startsAt)), who: several.value && slots.value[i] ? (practitioners.value.find((m) => m.id === slots.value[i]!.practitionerId)?.full_name ?? '') : '' })))

// Dates that do not fit, waiting for the desk's answer (BookSeriesConflicts).
const pending = ref<{ slots: Slot[]; problems: { index: number; key: string; label: string; reason: string }[] } | null>(null)
watch([selectedSlot, selectedDate, practitionerId, typeId, seriesOn, repeat, room, () => props.picks], () => (pending.value = null))
async function checkSlots(list: Slot[]) {
  const found: { index: number; reason: string }[] = []
  const duty = list.flatMap((s, index) => (s.practitionerId === ON_DUTY ? [{ s, index }] : []))
  const checks = await Promise.all(duty.map(({ s }) => dutyPlaceAt(s.start)))
  if (checks.some((c) => c.error)) return null
  duty.forEach(({ index }, i) => !checks[i]!.free && found.push({ index, reason: t('No place left', 'Sin plazas') }))
  for (const who of new Set(list.map((s) => s.practitionerId).filter((id) => id !== ON_DUTY))) {
    const own = list.flatMap((s, index) => (s.practitionerId === who ? [{ s, index }] : []))
    const last = own[own.length - 1]!.s
    const { blocks, error } = await fetchBusy(own[0]!.s.start.toISOString(), new Date(last.start.getTime() + last.durationMin * 60000).toISOString(), who)
    if (error) return null
    for (const { s, index } of own) {
      const reasons: string[] = []
      if (moveClashes({ appointmentId: '', practitionerId: who, roomId: s.roomId, clinicId: clinic.value!.id, startsAt: s.start, endsAt: new Date(s.start.getTime() + s.durationMin * 60000) }, blocks).length) reasons.push(t('Blocked', 'Bloqueada'))
      const inHours = staffDayTimes({ date: clinicDateOf(s.start, timeZone.value), timeZone: timeZone.value, clinicHours: clinicHours.value, practitionerHours: withHoursHere(who)?.business_hours, durationMinutes: s.durationMin, busy: [], notBefore: new Date(0), extra: [s.start] }).find((x) => x.at.getTime() === s.start.getTime())?.state === 'free'
      if (!inHours) reasons.push(t('Not working then', 'Fuera de horario'))
      if (reasons.length) found.push({ index, reason: reasons.join(' · ') })
    }
  }
  return found.sort((a, b) => a.index - b.index).map((f) => ({ ...f, key: list[f.index]!.start.toISOString(), label: whenLabel(list[f.index]!.start) }))
}

async function insert(list: Slot[]) {
  const { ids, error, failed } = await insertVisits(
    list.map((s) => ({ start: s.start, durationMin: s.durationMin, practitionerId: s.practitionerId === ON_DUTY ? null : s.practitionerId || null, roomId: s.roomId })),
    {
      accountId: context.value!.accountId,
      clinicId: clinic.value!.id,
      patientId: props.patientId,
      typeId: typeId.value || null,
      typeIds: types.value.map((x) => x.id),
      note: note.value.trim() || null,
      confirm: sendConfirmation.value,
      canMessage: canNotify.value,
      confirmBy: confirmBy.value,
      askDeposit: !!deposit.value && askDeposit.value && list.length === 1,
    },
  )
  if (failed) {
    const why = error ?? t('Could not book the visit.', 'No se ha podido reservar la cita.')
    const day = list[ids.length] ? longDay(clinicDateOf(list[ids.length]!.start, timeZone.value)) : ''
    // Part of it is in: say how much, so a retry is not a blind second copy.
    bookError.value = !ids.length ? why : t(`Booked ${ids.length} of ${list.length}; ${day} failed: ${why}`, `Reservadas ${ids.length} de ${list.length}; ${day} ha fallado: ${why}`)
    if (ids.length) {
      // The dates tapped that are in leave the choice; a series is counted again.
      const inNow = list.slice(0, ids.length).map((s) => (props.picks ?? []).findIndex((p) => Date.parse(p.startsAt) === s.start.getTime()))
      if (severalPicks.value) for (const i of inNow.sort((a, b) => b - a)) emit('removePick', i)
      else await loadPlanRemaining()
    }
    return
  }
  const first = list[0]!
  emit('booked', { appointmentId: ids[0]!, startsAt: first.start.toISOString(), endsAt: new Date(first.start.getTime() + first.durationMin * 60000).toISOString(), ...(ids.length > 1 ? { count: ids.length } : {}) })
}
async function resolvePending(choice: 'skip' | 'all') {
  const p = pending.value
  if (!p || booking.value) return
  const skip = new Set(p.problems.map((x) => x.index))
  const list = choice === 'all' ? p.slots : p.slots.filter((_, i) => !skip.has(i))
  pending.value = null
  if (!list.length) return
  booking.value = true
  await insert(list).finally(() => (booking.value = false))
}

// -- Moving: whether the patient hears about it ------------------------------
const canNotify = computed(() => !!patient.value && !patient.value.is_minor && !patient.value.do_not_contact)

const selectedStart = computed(() => (selectedSlot.value === null ? null : new Date(selectedSlot.value)))
const ctaLabel = computed(() => {
  if (booking.value) return moving.value ? t('Moving…', 'Moviendo…') : t('Booking…', 'Reservando…')
  if (severalPicks.value) return t(`Book ${slots.value.length} visits`, `Reservar ${slots.value.length} citas`)
  if (!selectedStart.value) return t('Pick a time', 'Elige una hora')
  if (series.value.length > 1) return t(`Book ${series.value.length} visits from ${longDay(selectedDate.value)}, ${clockLabel(clinicTimeLabel(selectedStart.value, timeZone.value))}`, `Reservar ${series.value.length} visitas desde el ${longDay(selectedDate.value)}, ${clockLabel(clinicTimeLabel(selectedStart.value, timeZone.value))}`)
  const verb = forcing.value ? (moving.value ? t('Move anyway to', 'Mover igualmente al') : t('Book anyway', 'Reservar igualmente')) : moving.value ? t('Move to', 'Mover al') : t('Book', 'Reservar')
  return `${verb} ${longDay(selectedDate.value)}, ${clockLabel(clinicTimeLabel(selectedStart.value, timeZone.value))}`
})
const heading = computed(() => props.title || (moving.value ? t('Move the visit', 'Mover la cita') : t('Book the next visit', 'Reservar la próxima cita')))

async function saveMove(start: Date, end: Date) {
  const move = props.move!
  const failed = await writeMove({
    appointmentId: move.appointmentId,
    patientId: props.patientId,
    accountId: context.value!.accountId,
    teamMemberId: context.value!.teamMemberId,
    from: move.startsAt,
    start,
    end,
    practitionerId: savedPractitionerId.value,
    changes: { ...(typeChanged.value ? { appointment_type_id: typeId.value || null } : {}), ...(roomChanged.value ? { room_id: targetRoomId.value } : {}) },
    reasonId: reasonId.value,
    notify: notifyPatient.value && canNotify.value,
  })
  if (failed) bookError.value = failed
  else emit('booked', { appointmentId: move.appointmentId, startsAt: start.toISOString(), endsAt: end.toISOString() })
}
const save = (start: Date, end: Date) => (props.move ? saveMove(start, end) : insert([{ start, practitionerId: practitionerId.value, roomId: targetRoomId.value, durationMin: duration.value }]))

async function book() {
  if (!(several.value || selectedStart.value) || !context.value || !clinic.value || booking.value) return
  bookError.value = ''
  booking.value = true
  try {
    if (several.value) {
      // Every date checked, not only the first; a clash or a closed day is
      // put to the desk rather than booked over or quietly dropped.
      const list = slots.value
      const problems = await checkSlots(list)
      if (!problems) bookError.value = t("Couldn't check the other dates. Try again.", 'No se han podido comprobar las demás fechas. Inténtalo de nuevo.')
      else if (problems.length) pending.value = { slots: list, problems }
      else await insert(list)
      return
    }
    const start = selectedStart.value!
    const end = new Date(start.getTime() + duration.value * 60000)
    const roomId = targetRoomId.value
    // A greyed time chosen on purpose is booked over, as the web does once asked.
    if (forcing.value) {
      await save(start, end)
      return
    }
    if (onDuty.value) {
      const place = await dutyPlaceAt(start)
      if (place.error || !place.free) {
        bookError.value = place.error
          ? t("Couldn't check that the time is still free. Try again.", 'No se ha podido comprobar que la hora sigue libre. Inténtalo de nuevo.')
          : t('That time is full. Pick another.', 'Esa hora está llena. Elige otra.')
        if (!place.error) await loadBusy()
        return
      }
      await save(start, end)
      return
    }
    // Asked again now: someone at the desk may have blocked the time since
    // the slots were drawn. Refused, it turns grey and stays chosen, so
    // booking into it after all is one more tap.
    const fresh = await fetchBusy(start.toISOString(), end.toISOString(), practitionerId.value)
    // A failed read is not an empty diary: nothing in the database refuses a
    // visit in blocked time, so booking on would skip the only check there is.
    if (fresh.error) {
      bookError.value = t("Couldn't check that the time is still free. Try again.", 'No se ha podido comprobar que la hora sigue libre. Inténtalo de nuevo.')
      return
    }
    const clashes = moveClashes({ appointmentId: props.move?.appointmentId ?? '', practitionerId: practitionerId.value, roomId, clinicId: clinic.value.id, startsAt: start, endsAt: end }, fresh.blocks)
    if (clashes.length > 0) {
      bookError.value = t('That time is blocked. Pick another.', 'Esa hora está bloqueada. Elige otra.')
      await loadBusy()
      return
    }
    await save(start, end)
  } finally {
    booking.value = false
  }
}

const slotWarning = computed(() => {
  if (!forcing.value || several.value) return ''
  if (selectedState.value === 'closed') return t('This is outside working hours. It will be saved anyway.', 'Está fuera del horario de atención. Se guardará igualmente.')
  return onDuty.value ? t('That time is full. It will be saved anyway.', 'Esa hora está llena. Se guardará igualmente.') : t('This falls in blocked time. It will be saved anyway.', 'Coincide con un bloqueo. Se guardará igualmente.')
})

// -- The bar under the agenda ------------------------------------------------
// The plan's visits open as the sheet, whose dates are worth reading; so does
// anything that needs an answer.
const expanded = ref(!props.bar || !!props.followPlan)
watch([bookError, pending, loadError], ([e, p, l]) => {
  if (e || p || l) expanded.value = true
})
function close() {
  if (props.bar) expanded.value = false
  else emit('close')
}
function chooseSeveral() {
  void place({ patientId: props.patientId, typeId: typeId.value, practitionerId: savedPractitionerId.value, day: selectedDate.value, at: selectedStart.value?.toISOString() })
  emit('close')
}
</script>

<template>
  <PlacePicksBar v-if="!expanded" :picks="pickRows" :cta="ctaLabel" :disabled="loading || booking || !(several || selectedStart)" :warning="slotWarning" @remove="(i) => emit('removePick', i)" @options="expanded = true" @book="book" />
  <AppSheet v-else :label="heading" :width="520" cy="book-visit-sheet" @close="close">
    <slot name="header" />

    <template v-if="loading">
      <UiSkeleton class="h-[58px] w-full rounded-card" />
      <div class="flex gap-1.5"><UiSkeleton v-for="i in 5" :key="i" class="h-[50px] flex-1 rounded-card" /></div>
      <div class="grid grid-cols-4 gap-1.5"><UiSkeleton v-for="i in 8" :key="i" class="h-[38px] rounded-ctl" /></div>
    </template>

    <p v-else-if="loadError" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text">{{ loadError }}</p>

    <p v-else-if="practitioners.length === 0 || types.length === 0" class="rounded-card border border-line bg-surface shadow-card-page px-3.5 py-3 text-[13.5px] text-ink-muted">
      {{ practitioners.length === 0 ? t('No practitioner to book with at this clinic.', 'No hay ningún profesional con quien reservar en esta clínica.') : t('No appointment types set up yet.', 'Aún no hay tipos de cita.') }}
    </p>

    <template v-else>
      <div class="rounded-card border border-line bg-surface shadow-card-page px-3.5 py-2.5">
        <p class="text-[14px] font-normal text-ink-900">{{ heading }}</p>
        <p class="mt-0.5 text-[12.5px] leading-snug text-ink-muted2" data-cy="book-visit-context">
          <template v-if="suggestionLead">{{ suggestionLead }} · </template>
          {{ type?.name }} {{ duration }} min, {{ whoName }}<template v-if="shownRoomName"> · <span data-cy="book-visit-room">{{ shownRoomName }}</span></template>
          <button type="button" class="ml-1 font-normal text-brand-text" @click="changing = !changing">{{ changing ? t('Done', 'Listo') : t('Change', 'Cambiar') }}</button>
        </p>
        <div v-if="changing" class="mt-2.5 grid gap-2" :class="ownDiaryOnly ? 'grid-cols-1' : 'grid-cols-2'">
          <select v-model="typeId" data-cy="book-type" class="h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" :aria-label="t('Type', 'Tipo')">
            <option v-for="x in types" :key="x.id" :value="x.id">{{ x.name }}</option>
          </select>
          <select v-if="!ownDiaryOnly" v-model="practitionerId" @change="whoTouched = true" class="h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" :aria-label="t('Practitioner', 'Profesional')">
            <option v-if="isDutyType" :value="ON_DUTY">{{ t('Whoever is on duty', 'Quien esté de turno') }}</option>
            <option v-for="m in practitioners" :key="m.id" :value="m.id">{{ m.full_name }}</option>
          </select>
        </div>
      </div>

      <!-- Placed on the agenda: the moment itself, large, instead of the grid -->
      <ul v-if="severalPicks" class="border-y border-line-row" data-cy="book-picks">
        <li v-for="(p, i) in pickRows" :key="p.key" class="flex min-h-12 items-center gap-2" :class="i ? 'border-t border-line-row' : ''" data-cy="book-pick">
          <span class="min-w-0 flex-1 text-[15px] tabular-nums text-ink-900 first-letter:uppercase">{{ p.label }}<span v-if="p.who" class="block truncate text-[13px] text-ink-muted">{{ p.who }}</span></span>
          <button type="button" class="-mr-2 h-11 px-2 text-[14px] text-ink-muted" :aria-label="t(`Remove ${p.label}`, `Quitar ${p.label}`)" data-cy="book-pick-remove" @click="emit('removePick', i)">{{ t('Remove', 'Quitar') }}</button>
        </li>
      </ul>
      <div v-else-if="placed && selectedStart" class="px-0.5" data-cy="book-visit-placed">
        <p class="text-[20px] font-semibold capitalize tracking-[-0.015em] text-ink-900">{{ longDay(selectedDate) }} · <span class="tabular-nums">{{ clockLabel(clinicTimeLabel(selectedStart, timeZone)) }}</span></p>
        <p class="text-[13.5px] text-ink-muted first-letter:uppercase">{{ whoName }}<template v-if="shownRoomName"> · {{ shownRoomName }}</template></p>
        <p v-if="slotWarning" role="status" class="mt-2 text-[13px] text-warning-text" data-cy="book-slot-warning">{{ slotWarning }}</p>
      </div>
      <template v-else>
      <div class="flex gap-1.5" role="listbox" :aria-label="t('Day', 'Día')">
        <button
          v-for="d in dayChips"
          :key="d"
          type="button"
          role="option"
          :aria-selected="d === selectedDate"
          class="flex-1 rounded-card py-1.5 text-center"
          :class="d === selectedDate ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'"
          :data-cy="`book-day-${d}`"
          @click="pickDay(d)"
        >
          <span class="block text-[12px] capitalize text-ink-muted2">{{ chipWeekday(d) }}</span>
          <span class="block text-[15px] font-normal text-ink-900">{{ chipDay(d) }}</span>
        </button>
      </div>

      <div class="min-h-[86px]">
        <div v-if="slotsLoading" class="grid grid-cols-4 gap-1.5"><UiSkeleton v-for="i in 8" :key="i" class="h-[38px] rounded-ctl" /></div>
        <p v-else-if="slotsError" class="text-[13px] text-danger-text">{{ slotsError }}</p>
        <template v-else>
          <p v-if="freeCount === 0" class="pb-2 text-[12.5px] text-ink-muted" data-cy="book-no-free">
            {{ onDuty || isWorkingDay(selectedDate) ? t('No free times left on this day.', 'No quedan horas libres este día.') : t(`${practitioner?.full_name ?? 'They'} doesn't work this day.`, `${practitioner?.full_name ?? 'No'} no trabaja este día.`) }}
            {{ times.length ? t('You can still choose a grey time.', 'Aún puedes elegir una hora en gris.') : '' }}
          </p>
          <div v-if="times.length" class="grid grid-cols-4 gap-1.5">
            <button
              v-for="s in times"
              :key="s.at.getTime()"
              type="button"
              class="h-[38px] rounded-ctl text-[14px] tabular-nums"
              :class="slotClass(s)"
              :aria-pressed="selectedSlot === s.at.getTime()"
              :aria-label="`${clockLabel(clinicTimeLabel(s.at, timeZone))}${s.state === 'busy' ? ` (${onDuty ? t('full', 'llena') : t('blocked', 'bloqueada')})` : s.state === 'closed' ? ` (${t('outside hours', 'fuera de horario')})` : ''}`"
              :data-cy="`book-slot-${clinicTimeLabel(s.at, timeZone)}`"
              :data-state="s.state"
              @click="selectedSlot = s.at.getTime()"
            >
              {{ clockLabel(clinicTimeLabel(s.at, timeZone)) }}
            </button>
          </div>
          <p v-if="freeCount > 0 && freeCount < times.length" class="mt-2 text-[11.5px] text-ink-faint">
            {{ onDuty ? t('Grey times are full. You can still choose one.', 'Las horas en gris están llenas. Aun así puedes elegir una.') : t('Grey times are blocked or outside working hours. You can still choose one.', 'Las horas en gris están bloqueadas o fuera de horario. Aun así puedes elegir una.') }}
          </p>
          <p v-if="slotWarning" role="status" class="mt-2 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[12.5px] text-warning-text" data-cy="book-slot-warning">{{ slotWarning }}</p>
        </template>
        <p v-if="!hoursConfigured" class="mt-2 text-[11.5px] text-ink-faint">{{ t('No working hours set up, so 08:00–20:00 counts as open.', 'No hay horario configurado; se toma de 08:00 a 20:00.') }}</p>
      </div>
      </template>

      <template v-if="moving">
        <div v-if="reasons.length" class="flex flex-wrap gap-1.5" role="radiogroup" :aria-label="t('Reason', 'Motivo')">
          <button
            v-for="r in reasons"
            :key="r.id"
            type="button"
            role="radio"
            :aria-checked="reasonId === r.id"
            class="h-8 rounded-ctl px-3 text-[13px]"
            :class="reasonId === r.id ? 'bg-brand-tint font-semibold text-brand-text ring-1 ring-brand' : 'bg-chip-bg text-ink-700'"
            @click="reasonId = reasonId === r.id ? null : r.id"
          >
            {{ r.name }}
          </button>
        </div>
        <label v-if="canNotify" class="flex items-center justify-between gap-3 text-[13.5px] text-ink-700">
          {{ t('Tell the patient the new time', 'Avisar al paciente de la nueva hora') }}
          <input v-model="notifyPatient" type="checkbox" class="h-5 w-5 accent-brand" data-cy="move-notify" />
        </label>
      </template>

      <BookPlanSeries v-if="seriesAvailable && plan" v-model="seriesOn" :open-ended="plan.total_visits === null" :remaining="planRemaining" :max="MAX_PLAN_SERIES" :cadence="cadenceLabel(plan, t)" :dates="seriesOn && series.length > 1 ? seriesPreview : ''" />

      <BookVisitOptions
        v-if="!moving"
        v-model:note="note" v-model:repeat="repeat"
        v-model:confirm="sendConfirmation"
        v-model:confirm-by="confirmBy" :patient-id="patientId"
        v-model:ask-deposit="askDeposit"
        :room="room" :rooms="rooms"
        :can-repeat="!severalPicks" :can-message="canNotify"
        :deposit="several ? null : deposit"
        @update:room="chooseRoom"
      />
      <p v-if="repeat !== 'none' && series.length > 1" class="text-[13px] leading-snug text-ink-muted" data-cy="book-repeat-dates">{{ seriesPreview }}</p>

      <BookSeriesConflicts v-if="pending" :total="pending.slots.length" :problems="pending.problems" @resolve="resolvePending" @back="pending = null" />

      <p v-if="bookError" class="text-[13px] text-danger-text" data-cy="book-visit-error">{{ bookError }}</p>

      <AppButton
        v-if="!pending" variant="primary" :disabled="!(several || selectedStart) || booking"
        data-cy="book-visit-confirm"
        @click="book"
      >
        {{ ctaLabel }}
      </AppButton>
    </template>

    <!-- Opaque and kept at the bottom, so the times scroll under it rather
         than show through it (8 Dec 2026). Placed: Cancel only. -->
    <div class="sticky -bottom-5 -mx-4 flex items-center justify-center gap-5 bg-surface px-4 pb-1 pt-1">
      <label v-if="!loading && !loadError && !placed" class="relative whitespace-nowrap text-[13.5px] font-normal text-brand-text">
        {{ t('Other date…', 'Otra fecha…') }}
        <input type="date" :min="todayKey" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" data-cy="book-other-date" @change="onOtherDate" />
      </label>
      <button v-if="!loading && !loadError && !placed && !moving" type="button" class="min-h-11 whitespace-nowrap text-[13.5px] text-brand-text" data-cy="book-choose-several" @click="chooseSeveral">{{ t('Choose several', 'Elegir varias') }}</button>
      <AppButton variant="quiet" @click="close">{{ bar ? t('Back to the calendar', 'Volver al calendario') : placed ? t('Cancel', 'Cancelar') : t('Not now', 'Ahora no') }}</AppButton>
    </div>
  </AppSheet>
</template>
