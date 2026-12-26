<script setup lang="ts">
// Booking for an already-signed-in patient -- same slot-computation logic as
// pages/book/[slug].vue (the public/anonymous flow), but backed by
// get_patient_booking_info/create_patient_booking, which resolve the patient
// via auth.uid() server-side and skip contact capture entirely.
import { blockedRangesFor, readBookingBlockedTimes, readBookingBusyTimes, readOnlineBookingMinNotice, readOpenRoomTimes, readOpenRoomTypes, readPractitionerDayHours, readPractitionerLocationHours, readTypeBookingWindows, readTypeClinics, type LocationHoursRow, type OpenRoomTypeRow, type PractitionerDayHoursRow } from '../../utils/bookingAvailability'
import { offeredAtClinic } from '../../utils/typeClinics'

interface BookingClinic {
  id: string
  name: string
  address: string | null
  business_hours: Record<string, [string, string][]>
  /** The zone business_hours are written in. Absent before 20260930141539. */
  timezone?: string | null
}
interface BookingAppointmentType {
  id: string
  name: string
  duration_minutes: number
  color: string
  default_price_cents: number
  /** This type's booking horizon; null means the clinic's (settings.max_days_ahead). */
  online_max_days_ahead: number | null
  /**
   * "Patient doesn't choose a practitioner": booked with the first practitioner
   * listed for the clinic, as on the web page. Absent before 20260925181500.
   */
  online_bypass_practitioner?: boolean
  /** What the clinic tells patients about it; null (or absent, before 20261116183812) for nothing. */
  online_description?: string | null
}
// Types that are paid online when booked. The app cannot take that payment,
// so create_patient_booking refuses them and they come separately, only so
// this page can say why they are missing and where they can be booked.
interface OnlinePaymentType {
  id: string
  name: string
  default_price_cents: number
  online_deposit_cents: number | null
}
interface BookingTeamMember {
  id: string
  full_name: string
  color: string
  clinic_ids: string[]
  /**
   * Their own week, which decides their slots when set (practitionerWindowsForDay).
   * Absent before 20260930141539, when the clinic's hours were all the app had.
   */
  business_hours?: Record<string, [string, string][]> | null
}
interface BookingInfo {
  settings: { max_days_ahead: number | null; booking_slug: string | null; change_notice_hours?: number | null } | null
  clinics: BookingClinic[]
  appointment_types: BookingAppointmentType[]
  team_members: BookingTeamMember[]
  overrides: AppointmentTypeOverride[]
  // Absent from get_patient_booking_info before 20260925161500.
  online_payment_types?: OnlinePaymentType[]
}
// The appointment being moved, when this page is reached as
// /book?reschedule=<id>. reschedule_patient_appointment keeps its clinic,
// practitioner and length and only changes the time, so the slots offered are
// that practitioner's, at that length, within its own type's horizon.
interface RescheduleTarget {
  id: string
  clinic_id: string
  /** Null for one seen by whoever is on duty («Sala abierta»). */
  practitioner_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  clinics: { open_room: boolean } | null
  appointment_types: { on_duty: boolean; class_capacity: number | null; name: string; online_max_days_ahead: number | null; online_booking_windows?: OnlineBookingWindows | null } | null
  team_members: { full_name: string } | null
}

const supabase = useSupabaseClient()
// Family accounts: who the visit is for -- the person the app is showing,
// changed here with "¿Para quién es la cita?" (composables/useFamily.ts).
// create_patient_booking checks the login may book for them.
const family = useFamily()
// Booking for a family member only while the clinic shows family in the app.
const { features } = usePatientAppExtras()
const forPatient = () => (family.active.value ? { p_patient_id: family.active.value.patientId } : {})
const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))

// Reached as /book?reschedule=<id> from the visits screen. The slot picker is
// identical either way -- only the RPC at the end differs -- so this reuses
// the whole flow rather than duplicating an availability calendar somewhere
// else.
const route = useRoute()
const rescheduleId = computed(() => (typeof route.query.reschedule === 'string' ? route.query.reschedule : null))
// Back to wherever the booking was opened from (Visits for a reschedule),
// Home when there is nothing to go back to.
const router = useRouter()
function goBackFromBook() {
  if (window.history.length > 1) router.back()
  else navigateTo('/')
}
const rescheduleTarget = ref<RescheduleTarget | null>(null)

const phase = ref<'loading' | 'not_available' | 'change_limit' | 'select' | 'datetime' | 'confirm' | 'success'>('loading')

const info = ref<BookingInfo | null>(null)
const clinicId = ref('')
const appointmentTypeId = ref('')
const teamMemberId = ref('')
// «Sala abierta»: the types seen by whoever is on duty (get_open_room_types).
// Nobody is asked for one -- teamMemberId is then ON_DUTY, sent as null --
// unless the clinic lets the patient choose, and its times come already
// counted from the database (get_open_room_times).
const ON_DUTY = '__on_duty__'
const openRoomTypes = ref<OpenRoomTypeRow[]>([])
const dutyOf = (typeId: string) => openRoomTypes.value.find((r) => r.clinic_id === clinicId.value && r.appointment_type_id === typeId) ?? null
const dutyType = computed(() => dutyOf(appointmentTypeId.value))
const hasDutyTypes = computed(() => openRoomTypes.value.some((r) => r.clinic_id === clinicId.value))
// The same for the visit being moved, whose type may not be booked online.
const movingOnDuty = computed(() => {
  const target = rescheduleTarget.value
  return !!target?.clinics?.open_room && !!target.appointment_types?.on_duty && target.appointment_types.class_capacity == null
})
const onDuty = computed(() => (rescheduleTarget.value ? movingOnDuty.value : !!dutyType.value))
const askedFor = computed(() => (teamMemberId.value && teamMemberId.value !== ON_DUTY ? teamMemberId.value : null))
// Under each type: who sees them.
function typeWho(type: BookingAppointmentType): string {
  const duty = dutyOf(type.id)
  if (duty) {
    return duty.patient_may_choose
      ? t('Seen by whoever is on duty, or ask for someone', 'Te atiende el profesional de turno, o puedes pedir a alguien')
      : t('Seen by whoever is on duty', 'Te atiende el profesional de turno')
  }
  return type.online_bypass_practitioner ? '' : t('You can choose a practitioner', 'Puedes elegir profesional')
}

// The week per location of whoever works at more than one clinic
// (get_practitioner_location_hours). Empty for everybody else.
const locationHours = ref<LocationHoursRow[]>([])
// Practitioners' one-off days from today on (get_practitioner_day_hours): an
// extra Friday is offered, a day off is not, as assert_booking_slot_open
// judges them.
const dayHours = ref<PractitionerDayHoursRow[]>([])
// The times each type can be booked online, for the types that have them
// (get_appointment_type_booking_windows); a move reads its own type's. Either
// way they narrow the practitioner's hours to the times the type is offered,
// as assert_booking_type_window does when it books.
const typeWindows = ref<Record<string, OnlineBookingWindows>>({})
// The clinics each type is offered at, for the types not offered at all of
// them; the database refuses the rest.
const typeClinics = ref<Record<string, string[]>>({})
const typesAt = (id: string) => (info.value?.appointment_types ?? []).filter((type) => offeredAtClinic(typeClinics.value[type.id], id))
const offeredTypes = computed(() => typesAt(clinicId.value))
// accounts.online_booking_min_notice_hours: nothing sooner than this many
// hours from now is offered, and the database refuses it too.
const minNoticeHours = ref(0)
const slotTypeWindows = computed(() => ({
  windows: rescheduleTarget.value ? (rescheduleTarget.value.appointment_types?.online_booking_windows ?? null) : (typeWindows.value[appointmentTypeId.value] ?? null),
  practitionerId: teamMemberId.value,
}))

const clinic = computed(() => info.value?.clinics.find((c) => c.id === clinicId.value) ?? null)
const appointmentType = computed(() => info.value?.appointment_types.find((t) => t.id === appointmentTypeId.value) ?? null)
const teamMember = computed(() => info.value?.team_members.find((m) => m.id === teamMemberId.value) ?? null)
const availablePractitioners = computed(() => (info.value?.team_members ?? []).filter((m) => m.clinic_ids.includes(clinicId.value)))
// The practitioner whose calendar the slots come from. When moving an
// appointment it is the appointment's own, which may not be listed for new
// bookings -- then their hours are unknown here and the clinic's stand in;
// reschedule_patient_appointment checks the real ones.
//
// Their hours are the ones they work at the clinic chosen
// (practitionerHoursAt): somebody at two locations can have a week for each,
// and the time they are down to be at the other one is not offered here.
// Without it the app listed a time assert_booking_slot_open then refused.
const slotPractitioner = computed(() => {
  const member = info.value?.team_members.find((m) => m.id === teamMemberId.value)
  if (!member) return null
  return {
    ...member,
    business_hours: withDayHours(
      practitionerHoursAt(clinicId.value, clinic.value?.business_hours, member.business_hours, locationHours.value.filter((l) => l.team_member_id === member.id)),
      dayHours.value.filter((d) => d.team_member_id === member.id),
    ),
  }
})
// Every time here is the clinic's, as on the web page. Slots used to be built
// with setHours, in the PHONE's zone, so a patient whose phone was set to
// another zone was offered the clinic's hours shifted by the difference.
const clinicTimeZone = computed(() => clinic.value?.timezone || DEFAULT_CLINIC_TIMEZONE)

const effectiveDurationMinutes = computed(() =>
  rescheduleTarget.value
    ? Math.round((new Date(rescheduleTarget.value.ends_at).getTime() - new Date(rescheduleTarget.value.starts_at).getTime()) / 60000)
    : dutyType.value
    ? (appointmentType.value?.duration_minutes ?? 0)
    : appointmentType.value
    ? effectiveDuration(appointmentType.value.duration_minutes, appointmentTypeId.value, teamMemberId.value, info.value?.overrides ?? [])
    : 0,
)
const effectivePrice = computed(() =>
  appointmentType.value
    ? effectivePriceCents(appointmentType.value.default_price_cents, appointmentTypeId.value, teamMemberId.value, info.value?.overrides ?? [])
    : 0,
)

function formatPrice(cents: number) {
  return (cents / 100).toLocaleString(locale.value, { style: 'currency', currency: moneyCurrency() })
}

// "Patient doesn't choose a practitioner" -- pages/book/[slug].vue shows no
// practitioner choice for such a type and books the first practitioner who
// works at the clinic. The list comes in the web page's order, and
// create_patient_booking refuses anyone else for this type.
const bypassPractitioner = computed(() => (dutyType.value ? !dutyType.value.patient_may_choose : !!appointmentType.value?.online_bypass_practitioner))
function practitionerWithoutAsking() {
  if (dutyType.value) return ON_DUTY
  return availablePractitioners.value.length === 1 || bypassPractitioner.value ? (availablePractitioners.value[0]?.id ?? '') : ''
}
watch(appointmentTypeId, () => {
  if (dutyType.value || bypassPractitioner.value || teamMemberId.value === ON_DUTY) teamMemberId.value = practitionerWithoutAsking()
})

const onlinePaymentTypes = computed(() => info.value?.online_payment_types ?? [])
// The public booking page, which takes the payment these types need.
const config = useRuntimeConfig()
const webBookingUrl = computed(() => {
  const slug = info.value?.settings?.booking_slug
  return slug ? `${config.public.apiBase}/book/${encodeURIComponent(slug)}` : null
})

onMounted(async () => {
  await family.load()
  const { data, error } = await supabase.rpc('get_patient_booking_info', forPatient())
  if (error || !data) {
    phase.value = 'not_available'
    return
  }
  const parsed = data as unknown as BookingInfo
  if (parsed.clinics.length === 0) {
    phase.value = 'not_available'
    return
  }
  info.value = parsed
  if (await changesUsedUp()) {
    phase.value = 'change_limit'
    return
  }
  await Promise.all([loadLocationHours(parsed), loadDayHours(parsed), loadTypeWindows(parsed), loadTypeClinics(parsed), loadMinNotice(parsed), loadOpenRoom(parsed)])

  if (rescheduleId.value) {
    await startReschedule(parsed)
    return
  }

  clinicId.value = (parsed.clinics.find((c) => typesAt(c.id).length > 0) ?? parsed.clinics[0]).id
  if (offeredTypes.value.length === 1) appointmentTypeId.value = offeredTypes.value[0].id
  teamMemberId.value = practitionerWithoutAsking()
  phase.value = 'select'
})

// Said before they choose a time rather than after: moving a visit needs a
// change left, and a new one is the clinic's only past the limit
// (appointment_change_limit). If this fails, the database refuses as well.
async function changesUsedUp(): Promise<boolean> {
  const { data } = await supabase.rpc('get_my_change_allowance', forPatient())
  const { max, used } = (data ?? {}) as { max?: number | null; used?: number }
  if (max == null || used == null) return false
  return rescheduleId.value ? used >= max : used > max
}

// Asked only when somebody works at more than one location -- nobody else can
// have a week per location, and this is one more round trip. If it fails (or
// the database predates 20261119124321) the app offers their one week as
// before, and assert_booking_slot_open still refuses a time they are not there.
async function loadLocationHours(parsed: BookingInfo) {
  const shared = parsed.team_members.filter((m) => m.clinic_ids.length > 1).map((m) => m.id)
  locationHours.value = await readPractitionerLocationHours(supabase, shared)
}

// If this fails (or the database predates 20261125125008) the app offers their
// usual week, and assert_booking_slot_open still refuses a day they took off.
async function loadDayHours(parsed: BookingInfo) {
  dayHours.value = await readPractitionerDayHours(supabase, parsed.team_members.map((m) => m.id), clinicDaysAgo(1), clinicDaysAgo(-400))
}

// If this fails (or the database predates 20261122184746) every free time is
// offered as before, and create_patient_booking refuses one outside a window.
async function loadTypeWindows(parsed: BookingInfo) {
  typeWindows.value = await readTypeBookingWindows(supabase, parsed.appointment_types.map((t) => t.id))
}

// If this fails every type is listed at every clinic, and the database refuses
// one that is not offered there.
async function loadTypeClinics(parsed: BookingInfo) {
  if (parsed.clinics.length > 1) typeClinics.value = await readTypeClinics(supabase, parsed.appointment_types.map((type) => type.id))
}

// If this fails (or the database predates 20261123101508) the soonest free
// time is offered as before, and the booking functions refuse one inside the
// notice.
async function loadMinNotice(parsed: BookingInfo) {
  minNoticeHours.value = await readOnlineBookingMinNotice(supabase, parsed.clinics[0].id)
}

async function loadOpenRoom(parsed: BookingInfo) {
  openRoomTypes.value = await readOpenRoomTypes(supabase, parsed.clinics.map((c) => c.id))
}

function onClinicChange() {
  if (!offeredTypes.value.some((type) => type.id === appointmentTypeId.value)) appointmentTypeId.value = offeredTypes.value.length === 1 ? offeredTypes.value[0].id : ''
  teamMemberId.value = practitionerWithoutAsking()
}

// Moving an appointment: there is nothing to choose but the time, so this
// goes straight to the calendar with the appointment's own clinic and
// practitioner. Its clinic has to be one the app books at, for its hours.
async function startReschedule(parsed: BookingInfo) {
  const { data } = await supabase
    .from('appointments')
    .select('id, clinic_id, practitioner_id, appointment_type_id, starts_at, ends_at, clinics(open_room), appointment_types(name, on_duty, class_capacity, online_max_days_ahead, online_booking_windows), team_members(full_name)')
    .eq('id', rescheduleId.value!)
    .maybeSingle()
  const target = data as unknown as RescheduleTarget | null
  if (!target || !parsed.clinics.some((c) => c.id === target.clinic_id)) {
    phase.value = 'not_available'
    return
  }
  rescheduleTarget.value = target
  clinicId.value = target.clinic_id
  teamMemberId.value = target.practitioner_id ?? ON_DUTY
  phase.value = 'datetime'
}

const canContinueFromSelect = computed(() => !!clinicId.value && !!appointmentTypeId.value && !!teamMemberId.value)

// --- date/time ---
const viewMonth = ref(startOfMonth(new Date()))
const selectedDate = ref<Date | null>(null)
const selectedSlot = ref<Date | null>(null)
// The practitioner's appointments and the blocks that apply to them (their
// own, and whole-clinic closures), for the selected day.
const busyRanges = ref<{ starts_at: string; ends_at: string; joinable?: boolean }[]>([])
// A type on duty: its starts with a place left, around the selected day.
const dutyTimes = ref<Date[]>([])
const slotsLoading = ref(false)
const slotsError = ref(false)
// Only the newest day's answer is used: tapping two days quickly could
// otherwise show the first day's busy times under the second.
let slotsRun = 0

const monthLabel = computed(() => viewMonth.value.toLocaleDateString(locale.value, { month: 'long', year: 'numeric' }))

// How far ahead this type can be booked: its own limit, else the clinic's --
// the same fallback pages/book/[slug].vue uses, and the one
// create_patient_booking enforces (start time no later than now + that many
// days). reschedule_patient_appointment applies the same limit to a move,
// from the appointment's own type.
const typeMaxDaysAhead = computed(() =>
  rescheduleTarget.value ? (rescheduleTarget.value.appointment_types?.online_max_days_ahead ?? null) : (appointmentType.value?.online_max_days_ahead ?? null),
)
const maxDaysAhead = computed(() => typeMaxDaysAhead.value ?? info.value?.settings?.max_days_ahead ?? 90)
const typeName = computed(() => rescheduleTarget.value?.appointment_types?.name ?? appointmentType.value?.name ?? '')
const practitionerName = computed(() => rescheduleTarget.value?.team_members?.full_name ?? teamMember.value?.full_name ?? (onDuty.value ? t('whoever is on duty', 'el profesional de turno') : ''))
const latestStart = computed(() => new Date(Date.now() + maxDaysAhead.value * 86400000))
// Calendar cells compared as the clinic's dates.
const clinicToday = computed(() => clinicDateOf(new Date(), clinicTimeZone.value))
const lastBookableDate = computed(() => clinicDateOf(latestStart.value, clinicTimeZone.value))
// reschedule_patient_appointment refuses a new time inside the clinic's
// change notice ("Please choose a time further ahead"), and this page offered
// those times all the same. The earliest start it will take, when moving.
// The clinic's minimum notice for online booking applies to both.
const earliestStart = computed(() => {
  const notice = Math.max(minNoticeHours.value, rescheduleTarget.value ? (info.value?.settings?.change_notice_hours ?? 0) : 0)
  return new Date(Date.now() + notice * 3600000)
})
const lastBookableDay = computed(() => {
  const d = new Date(latestStart.value)
  d.setHours(23, 59, 59, 999)
  return d
})
const canGoToNextMonth = computed(() => {
  const next = new Date(viewMonth.value.getFullYear(), viewMonth.value.getMonth() + 1, 1)
  return next <= lastBookableDay.value
})
const canGoToPrevMonth = computed(() => viewMonth.value > startOfMonth(new Date()))

const calendarDays = computed(() => {
  const first = viewMonth.value
  const firstWeekday = (first.getDay() + 6) % 7 // Monday = 0
  const gridStart = new Date(first)
  gridStart.setDate(first.getDate() - firstWeekday)
  const days: { date: Date; inMonth: boolean; bookable: boolean }[] = []
  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart)
    date.setDate(gridStart.getDate() + i)
    const key = calendarDateKey(date)
    days.push({
      date,
      inMonth: date.getMonth() === first.getMonth(),
      bookable: dayHasHours(date) && key >= clinicToday.value && key <= lastBookableDate.value,
    })
  }
  return days
})

// The practitioner's own week when they have one, the clinic's otherwise --
// the web page's rule. The clinic's alone offered a practitioner's days off.
function dayHasHours(date: Date) {
  const hours = clinic.value?.business_hours
  if (!hours) return false
  return bookingWindowsFor(calendarDateKey(date), hours, slotPractitioner.value?.business_hours, slotTypeWindows.value).length > 0
}

function prevMonth() {
  if (!canGoToPrevMonth.value) return
  viewMonth.value = new Date(viewMonth.value.getFullYear(), viewMonth.value.getMonth() - 1, 1)
}
function nextMonth() {
  if (!canGoToNextMonth.value) return
  viewMonth.value = new Date(viewMonth.value.getFullYear(), viewMonth.value.getMonth() + 1, 1)
}

async function selectDate(day: { date: Date; bookable: boolean }) {
  if (!day.bookable) return
  selectedDate.value = day.date
  selectedSlot.value = null
  slotsLoading.value = true
  slotsError.value = false
  const mine = ++slotsRun
  // A day either side of the phone's day: the clinic's day can start or end
  // outside it when the two zones differ.
  const from = new Date(day.date.getTime() - 86400000).toISOString()
  const to = new Date(day.date.getTime() + 2 * 86400000).toISOString()
  if (onDuty.value) {
    const target = rescheduleTarget.value
    const read = await readOpenRoomTimes(supabase, { clinicId: clinicId.value, appointmentTypeId: target?.appointment_type_id ?? appointmentTypeId.value, from, to, teamMemberId: askedFor.value, movingId: target?.id })
    if (mine !== slotsRun) return
    dutyTimes.value = read.times
    slotsError.value = read.failed
    slotsLoading.value = false
    return
  }
  // utils/bookingAvailability, the same reads as the web page. The type being
  // booked matters: a visit of it with a place left at its start
  // (appointment_types.places_per_slot) can be joined there. Closures and
  // time blocked off count too: a bank holiday or a practitioner's afternoon
  // off was once offered like any other.
  const [busy, blocked] = await Promise.all([
    readBookingBusyTimes(supabase, { clinicId: clinicId.value, teamMemberId: teamMemberId.value, appointmentTypeId: appointmentTypeId.value, from, to }),
    readBookingBlockedTimes(supabase, clinicId.value, from, to),
  ])
  if (mine !== slotsRun) return
  // A failed read is not a free day: with no busy times every slot looked
  // open, and the patient only learned otherwise at the last step.
  if (busy.failed || blocked.failed) {
    busyRanges.value = []
    slotsError.value = true
    slotsLoading.value = false
    return
  }
  // The appointment being moved is busy time on this practitioner's
  // calendar, but not in its own way: reschedule_patient_appointment skips it.
  const appointments = busy.rows.filter(
    (b) => !rescheduleTarget.value || new Date(b.starts_at).getTime() !== new Date(rescheduleTarget.value.starts_at).getTime() || new Date(b.ends_at).getTime() !== new Date(rescheduleTarget.value.ends_at).getTime(),
  )
  const blocks = blockedRangesFor(blocked.rows, teamMemberId.value)
  busyRanges.value = [...appointments, ...blocks]
  slotsLoading.value = false
}

// Built as the web page builds them (utils/bookingSlots.ts).
const daySlots = computed(() => {
  if (!selectedDate.value || effectiveDurationMinutes.value <= 0) return []
  if (onDuty.value) {
    const key = calendarDateKey(selectedDate.value)
    return dutyTimes.value.filter((time) => time >= earliestStart.value && time <= latestStart.value && clinicDateOf(time, clinicTimeZone.value) === key)
  }
  return bookingSlotsForDay({
    date: calendarDateKey(selectedDate.value),
    timeZone: clinicTimeZone.value,
    clinicHours: clinic.value?.business_hours,
    practitionerHours: slotPractitioner.value?.business_hours,
    durationMinutes: effectiveDurationMinutes.value,
    busy: busyRanges.value,
    notBefore: earliestStart.value,
    notAfter: latestStart.value,
    type: slotTypeWindows.value,
  })
})

function pickSlot(slot: Date) {
  selectedSlot.value = slot
  phase.value = 'confirm'
}

// --- confirm + submit ---
const note = ref('')
const submitting = ref(false)
const submitError = ref('')
const confirmation = ref<{ starts_at: string } | null>(null)

async function submitBooking() {
  if (!selectedSlot.value) return
  submitError.value = ''
  submitting.value = true

  if (rescheduleId.value) {
    const { data, error } = await supabase.rpc('reschedule_patient_appointment', {
      p_appointment_id: rescheduleId.value,
      p_starts_at: selectedSlot.value.toISOString(),
    })
    submitting.value = false
    if (error) {
      submitError.value = bookingErrorMessage(error.message, t)
      return
    }
    confirmation.value = data as unknown as { starts_at: string }
    phase.value = 'success'
    return
  }

  const { data, error } = await supabase.rpc('create_patient_booking', {
    p_clinic_id: clinicId.value,
    // Null: whoever is on duty. The generated type does not know it may be.
    p_team_member_id: askedFor.value as string,
    p_appointment_type_id: appointmentTypeId.value,
    p_starts_at: selectedSlot.value.toISOString(),
    p_note: note.value,
    ...forPatient(),
  })
  submitting.value = false
  if (error) {
    submitError.value = bookingErrorMessage(error.message, t)
    return
  }
  confirmation.value = data as unknown as { starts_at: string }
  phase.value = 'success'
}
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- Back goes where they came from (Visits, for a reschedule), not always Home. -->
    <AppPageHeader :title="rescheduleId ? t('Change appointment', 'Cambiar cita') : t('New appointment', 'Nueva cita')" back @back="goBackFromBook" />
    <div class="mx-auto flex w-full min-h-0 max-w-[44rem] flex-1 flex-col p-4">

    <AppSkeletonList v-if="phase === 'loading'" :rows="4" class="flex-1" />
    <div v-else-if="phase === 'not_available'" class="flex flex-1 items-center justify-center px-6 text-center text-sm text-ink-muted">
      <template v-if="rescheduleId">{{ t("This appointment can't be moved from the app — please contact the clinic.", 'Esta cita no se puede cambiar desde la app: contacta con la clínica.') }}</template>
      <template v-else>{{ t("Online booking isn't available for your clinic right now — please contact them directly.", 'Ahora mismo tu clínica no tiene disponible la reserva online: contacta directamente con ella.') }}</template>
    </div>

    <div v-else-if="phase === 'change_limit'" class="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center" data-cy="book-change-limit">
      <p class="text-sm text-ink-muted">{{ t('You have used the changes you can make on your own. Write to the clinic and they will sort it out with you.', 'Ya has hecho los cambios que puedes hacer por tu cuenta. Escribe a la clínica y lo ven contigo.') }}</p>
      <AppButton v-if="features.messages" to="/messages" variant="primary" data-cy="book-change-limit-write">{{ t('Write to the clinic', 'Escribir a la clínica') }}</AppButton>
    </div>

    <div v-else-if="phase === 'select'" class="space-y-4">
      <fieldset v-if="family.hasFamily.value && features.family" data-cy="book-for-whom">
        <legend class="block text-[12.5px] font-normal text-ink-700">{{ t('Who is it for?', '¿Para quién es la cita?') }}</legend>
        <div class="mt-1.5 flex flex-wrap gap-2">
          <button
            v-for="p in family.people.value"
            :key="p.patientId"
            type="button"
            class="h-10 rounded-ctl px-4 text-[13.5px] font-normal"
            :class="family.active.value?.patientId === p.patientId ? 'border-[1.5px] border-brand bg-brand-tint text-brand-text' : 'border border-line-control bg-surface text-ink-700'"
            :aria-pressed="family.active.value?.patientId === p.patientId"
            :data-cy="`book-for-${p.firstName}`"
            @click="family.switchTo(p.patientId)"
          >
            {{ p.isSelf ? t('Me', 'Para mí') : p.firstName }}
          </button>
        </div>
      </fieldset>
      <div v-if="info!.clinics.length > 1">
        <label class="block text-[12.5px] font-normal text-ink-700">{{ t('Clinic', 'Clínica') }}</label>
        <select v-model="clinicId" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-[13.5px]" @change="onClinicChange">
          <option v-for="c in info!.clinics" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </div>

      <div>
        <label class="block text-[12.5px] font-normal text-ink-700">{{ t('Appointment type', 'Tipo de cita') }}</label>
        <!-- Where some types are seen by whoever is on duty, each says who: a
             list, because a select's options are one line. -->
        <div v-if="hasDutyTypes && offeredTypes.length > 0" role="radiogroup" :aria-label="t('Appointment type', 'Tipo de cita')" class="mt-1 divide-y divide-line-divider overflow-hidden rounded-ctl border border-line-control">
          <button
            v-for="type in offeredTypes"
            :key="type.id"
            type="button"
            role="radio"
            :aria-checked="type.id === appointmentTypeId"
            class="flex w-full items-center gap-3 bg-surface px-3 py-3 text-left"
            data-cy="book-type"
            @click="appointmentTypeId = type.id"
          >
            <span class="h-[18px] w-[18px] shrink-0 rounded-full border-2" :class="type.id === appointmentTypeId ? 'border-[5px] border-brand' : 'border-line-control'" aria-hidden="true" />
            <span class="min-w-0">
              <span class="block text-[13.5px] text-ink-900">{{ type.name }} · {{ type.duration_minutes }} min</span>
              <span v-if="typeWho(type)" class="block text-[12.5px] text-ink-muted" data-cy="book-type-who">{{ typeWho(type) }}</span>
            </span>
          </button>
        </div>
        <select v-else-if="offeredTypes.length > 0" v-model="appointmentTypeId" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-[13.5px]">
          <option v-for="type in offeredTypes" :key="type.id" :value="type.id">{{ type.name }} ({{ type.duration_minutes }} min)</option>
        </select>
        <p v-if="offeredTypes.length > 0 && appointmentType?.online_description" class="mt-1.5 whitespace-pre-line break-words text-[12.5px] text-ink-700">{{ appointmentType.online_description }}</p>
        <p v-if="offeredTypes.length === 0" class="mt-1 text-[12.5px] text-ink-muted">{{ t("None of this clinic's appointments can be booked from the app.", 'Ninguna de las citas de esta clínica se puede reservar desde la app.') }}</p>
      </div>

      <!-- Types the clinic takes payment for when they are booked. The app
           cannot take a payment, so the server refuses them here; the web
           booking page can. -->
      <div v-if="onlinePaymentTypes.length > 0" class="rounded-card border border-line bg-surface shadow-card-subtle p-3 text-[12.5px] text-ink-muted">
        <p>
          {{ t("These appointments are paid online when you book them, which the app can't do yet:", 'Estas citas se pagan online al reservarlas, y la app todavía no puede hacerlo:') }}
        </p>
        <ul class="mt-1 list-disc pl-4">
          <li v-for="type in onlinePaymentTypes" :key="type.id">
            {{ type.name }}<template v-if="type.online_deposit_cents"> ({{ t(`${formatPrice(type.online_deposit_cents)} deposit`, `${formatPrice(type.online_deposit_cents)} de señal`) }})</template>
          </li>
        </ul>
        <p class="mt-1">
          <template v-if="webBookingUrl">
            {{ t('Book them on the', 'Resérvalas en la') }}
            <a :href="webBookingUrl" target="_blank" rel="noopener" class="font-normal text-brand-text">{{ t("clinic's booking page", 'página de reservas de la clínica') }}</a>
            {{ t('or contact the clinic.', 'o contacta con la clínica.') }}
          </template>
          <template v-else>{{ t('Contact the clinic to book them.', 'Contacta con la clínica para reservarlas.') }}</template>
        </p>
      </div>

      <!-- As on the web page: a type the clinic assigns the practitioner for
           offers no choice. -->
      <div v-if="!bypassPractitioner">
        <label class="block text-[12.5px] font-normal text-ink-700">{{ t('Practitioner', 'Profesional') }}</label>
        <select v-model="teamMemberId" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-[13.5px]" data-cy="book-practitioner">
          <option v-if="dutyType" :value="ON_DUTY">{{ t('Anyone', 'Cualquiera') }}</option>
          <option v-for="m in availablePractitioners" :key="m.id" :value="m.id">{{ m.full_name }}</option>
        </select>
      </div>
      <p v-else-if="!teamMemberId" class="text-[12.5px] text-ink-muted">{{ t('No practitioner can be booked for this at this clinic.', 'En esta clínica no hay ningún profesional con quien reservar esto.') }}</p>

      <AppButton variant="primary" class="w-full" :disabled="!canContinueFromSelect" @click="phase = 'datetime'">{{ t('Continue', 'Continuar') }}</AppButton>
    </div>

    <div v-else-if="phase === 'datetime'" class="space-y-4">
      <div class="flex items-center justify-between">
        <button type="button" class="px-2 text-[13px] text-ink-muted disabled:opacity-30" :disabled="!canGoToPrevMonth" :aria-label="t('Previous month', 'Mes anterior')" @click="prevMonth">&lsaquo;</button>
        <p class="text-[13.5px] font-medium text-ink-900 first-letter:uppercase">{{ monthLabel }}</p>
        <button type="button" class="px-2 text-[13px] text-ink-muted disabled:opacity-30" :disabled="!canGoToNextMonth" :aria-label="t('Next month', 'Mes siguiente')" @click="nextMonth">&rsaquo;</button>
      </div>
      <p class="text-[12px] text-ink-faint">
        {{
          rescheduleTarget
            ? t(`${typeName} can be moved up to ${maxDaysAhead} days ahead.`, `${typeName} se puede mover a una fecha de hasta ${maxDaysAhead} días vista.`)
            : t(`${typeName} can be booked up to ${maxDaysAhead} days ahead.`, `${typeName} se puede reservar con hasta ${maxDaysAhead} días de antelación.`)
        }}
      </p>
      <div class="grid grid-cols-7 gap-1 text-center text-[12px]">
        <button
          v-for="day in calendarDays"
          :key="day.date.toISOString()"
          type="button"
          class="aspect-square rounded-ctl"
          :class="[
            !day.inMonth ? 'text-ink-faint2' : day.bookable ? 'text-ink-900' : 'text-ink-faint',
            selectedDate && isSameDay(day.date, selectedDate) ? 'bg-brand text-brand-on' : day.bookable ? 'hover:bg-surface-subtle' : '',
          ]"
          :disabled="!day.bookable"
          @click="selectDate(day)"
        >
          {{ day.date.getDate() }}
        </button>
      </div>

      <div v-if="selectedDate">
        <div v-if="slotsLoading" class="text-[13px] text-ink-faint">{{ t('Loading times…', 'Cargando horas…') }}</div>
        <p v-else-if="slotsError" class="text-[13px] text-danger-text" data-cy="book-slots-error">
          {{ t('Could not load the times.', 'No se han podido cargar las horas.') }}
          <button type="button" class="ml-1 font-normal underline" @click="selectDate({ date: selectedDate, bookable: true })">{{ t('Try again', 'Reintentar') }}</button>
        </p>
        <div v-else-if="daySlots.length === 0" class="text-[13px] text-ink-faint">{{ t('No times available this day.', 'No hay horas disponibles este día.') }}</div>
        <div v-else class="grid grid-cols-3 gap-2">
          <button
            v-for="slot in daySlots"
            :key="slot.toISOString()"
            type="button"
            class="rounded-ctl border border-line-control py-2 text-[12.5px] text-ink-700 hover:border-brand hover:text-brand-text"
            @click="pickSlot(slot)"
          >
            {{ slot.toLocaleTimeString(locale, { ...clockHourOptions(), minute: '2-digit', timeZone: clinicTimeZone }) }}
          </button>
        </div>
      </div>
    </div>

    <div v-else-if="phase === 'confirm'" class="space-y-4">
      <div class="rounded-card border border-line bg-surface shadow-card p-4">
        <p class="text-[13.5px] font-normal text-ink-900">{{ typeName }}</p>
        <p v-if="practitionerName" class="mt-1 text-[12.5px] text-ink-muted">{{ t('with', 'con') }} {{ practitionerName }}</p>
        <p class="mt-1 text-[12.5px] text-ink-muted first-letter:uppercase">{{ selectedSlot?.toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', ...clockHourOptions(), minute: '2-digit', timeZone: clinicTimeZone }) }}</p>
        <p v-if="appointmentType && !rescheduleTarget" class="mt-1 text-[12.5px] text-ink-muted">{{ formatPrice(effectivePrice) }}</p>
      </div>
      <!-- The reschedule RPC moves the existing appointment and takes no
           note, so asking for one here would quietly discard it. -->
      <div v-if="!rescheduleId">
        <label class="block text-[12.5px] font-normal text-ink-700">{{ t('Note (optional)', 'Nota (opcional)') }}</label>
        <textarea v-model="note" rows="3" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-[13.5px]" />
      </div>
      <p v-else class="text-[12.5px] text-ink-muted">{{ t('This will move your existing appointment to the time above.', 'Tu cita actual se moverá a la hora de arriba.') }}</p>
      <p v-if="submitError" class="text-[12.5px] text-danger-text">{{ submitError }}</p>
      <AppButton variant="primary" class="w-full" :disabled="submitting" @click="submitBooking">{{ submitting ? (rescheduleId ? t('Moving…', 'Cambiando…') : t('Booking…', 'Reservando…')) : rescheduleId ? t('Confirm the change', 'Confirmar el cambio') : t('Confirm booking', 'Confirmar reserva') }}</AppButton>
      <button type="button" class="w-full text-center text-[12.5px] text-ink-muted" @click="phase = 'datetime'"><AppChevron dir="left" /> {{ t('Choose a different time', 'Elegir otra hora') }}</button>
    </div>

    <div v-else-if="phase === 'success'" class="flex flex-1 flex-col items-center justify-center gap-3 text-center">
      <p class="text-[15px] font-normal text-ink-900">{{ rescheduleId ? t('Appointment changed', 'Cita cambiada') : t('Appointment booked', 'Cita reservada') }}</p>
      <p v-if="family.actingForOther.value" class="text-[13px] text-ink-700">{{ t(`For ${family.active.value?.firstName}`, `Para ${family.active.value?.firstName}`) }}</p>
      <p class="text-[13px] text-ink-muted first-letter:uppercase">{{ confirmation && new Date(confirmation.starts_at).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', ...clockHourOptions(), minute: '2-digit', timeZone: clinicTimeZone }) }}</p>
      <NuxtLink to="/" class="mt-2 text-[13px] font-normal text-brand-text">{{ t('Back to home', 'Volver al inicio') }}</NuxtLink>
    </div>
    </div>
  </div>
</template>
