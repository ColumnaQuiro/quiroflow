<script setup lang="ts">
import type { BusinessHours } from '~/utils/businessHours'
import { hoursKnownOn, practitionerWindowsOn, withinWindows } from '~/utils/businessHours'
import { effectivePriceCents, effectiveDuration, type AppointmentTypeOverride } from '~/utils/appointmentOverrides'
import { sanitizeSearchToken, searchNameFilter, distinctPreferredName } from '~/utils/searchText'
import { COUNTRIES_BY_NAME } from '~/utils/countries'
import { splitDialPrefix } from '~/utils/phone'
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { typeAsksForDeposit } from '~/utils/depositRelease'
import { findFreeSlots, firstClash, type Busy } from '~/utils/freeSlots'
import { seriesProblems, seriesStarts, type RepeatRule, type SeriesProblem } from '~/utils/repeatSeries'
import { visitMarkerLabel } from '~/utils/carePlanVisitMarkers'
import { raiseInvoice } from '~/utils/raiseInvoice'
import { creditExceedsSpendable } from '~/utils/visitCharging'
import { planVisitsToBook } from '~/utils/planRenewal'
import { usualAppointmentTypeId } from '~/utils/usualAppointmentType'

// A new appointment, from a slot or from "+ Nueva cita". Laid out in the
// order the desk answers the questions on the phone -- the canvas's Create
// board:
//
//   1. who        patient search, autofocused, flags for waitlist and bono,
//                 "Nuevo paciente «q»" when nobody matches
//   2. what for   type cards with duration and price after the practitioner's
//                 overrides
//   3. with whom  practitioners, each saying whether they are free at that
//                 time -- and disabled, with the reason, when they are not
//   4. when       a live free/clash answer, and the next free times
//
// There is no backdrop: the grid stays readable beside it, so "is 20:30
// free?" can be read off the calendar, and a click on another empty slot
// moves this booking there. There is no status or confirmation field: a new
// booking is booked, and whether the patient confirms is theirs to say.
//
// A type with places (a group session) is one more type here, not a dialog of
// its own: the patient becomes optional, and the session is put on the
// calendar or, when it is already there, given one more person
// (composables/useGroupSessionBooking.ts).
//
// Repeat, collect payment, the note and blocking the slot instead are all
// still here, under "More options" -- used less often than the four above,
// not less important.

interface RoomOption { id: string; name: string }
interface AppointmentTypeOption { id: string; name: string; duration_minutes: number; color: string; default_price_cents: number; class_capacity?: number | null }
interface TeamMemberOption { id: string; full_name: string; color: string; business_hours?: unknown }
interface PatientOption { id: string; first_name: string; last_name: string | null; preferred_name?: string | null }

const props = defineProps<{
  rooms: RoomOption[]
  appointmentTypes: AppointmentTypeOption[]
  /** The types with places (group sessions), offered after the visits. */
  groupTypes?: AppointmentTypeOption[]
  teamMembers: TeamMemberOption[]
  prefillDate?: string
  prefillTime?: string
  prefillRoomId?: string
  prefillPractitionerId?: string
  /** Booking from a patient's page: start with them chosen, no search. */
  prefillPatientId?: string
  /**
   * "Reservar las visitas del plan" on the record: start with Repeat set to
   * follow their care plan, once it is loaded and still has visits to book.
   */
  prefillFollowPlan?: boolean
  /** "Book next appointment" on a visit: start on that visit's type, when it can still be booked. */
  prefillAppointmentTypeId?: string
  /** The clinic's slot size, for the next-free-times search. */
  slotMinutes?: number
  /** Types seen by whoever is on duty here («Sala abierta»). */
  dutyTypeIds?: string[]
  /**
   * The clinic the visit is booked at: the column's, when the calendar shows
   * every clinic («Todas las clínicas»). The sidebar's when not given.
   */
  clinicId?: string | null
}>()

const emit = defineEmits<{
  close: []
  /** Who was booked, with what, so the calendar can offer "Reservar otra" on them. Nothing for a block. */
  saved: [booked?: { patientId: string; practitionerId: string; appointmentTypeId: string }]
}>()

const supabase = useSupabaseClient()
const createPatient = useCreatePatient()
const store = useAccountStore()
const clinicId = computed(() => props.clinicId ?? store.currentClinicId)
const clinic = computed(() => store.clinics.find((c) => c.id === clinicId.value) ?? null)
const { fire } = useAutomations()
const { issueFactura } = useFacturas()
const { phoneProblem } = usePhoneValidation()
const t = useT()
const { formatShortDate, formatWeekdayDate } = useDates()

const activeTab = ref<'create' | 'availability'>('create')

function toDateInput(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function toTimeInput(d: Date) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const date = ref(props.prefillDate ?? toDateInput(new Date()))
const time = ref(props.prefillTime ?? '09:00')
const roomId = ref(props.prefillRoomId ?? '')
const practitionerId = ref(props.prefillPractitionerId ?? '')
// Another slot clicked on the grid while this is open moves the booking there.
watch(
  () => [props.prefillDate, props.prefillTime, props.prefillRoomId] as const,
  ([d, tm, r]) => {
    if (d) date.value = d
    if (tm) time.value = tm
    if (r !== undefined) roomId.value = r
  },
)
// The calendar only learns who its practitioners are after mount, so a panel
// opened in that window is handed '' -- and left alone would book an
// appointment with no practitioner at all, which no calendar tab can show.
// Adopt the prefill when it lands, unless the user has already answered this
// themselves. "No practitioner" is a deliberate answer too and is also '', so
// only a flag tells the two apart.
const practitionerChosen = ref(false)
watch(
  () => props.prefillPractitionerId,
  (id) => {
    if (id && !practitionerChosen.value && !onDuty.value) practitionerId.value = id
  },
)
function choosePractitioner(id: string) {
  practitionerId.value = id
  practitionerChosen.value = true
}
// Opened from the "everyone" view (its columns are rooms) or the unassigned
// tab, nothing is prefilled -- and "No practitioner" used to show as already
// chosen. Bookings made there landed on no practitioner's calendar tab and in
// nobody's My Day, both of which list one practitioner's visits only, so the
// patient was booked and still never seen. Until someone is picked, or "No
// practitioner" is picked on purpose, the question stays open.
const practitionerAnswered = computed(() => !!practitionerId.value || practitionerChosen.value || onDuty.value)

const prefilledType = props.appointmentTypes.find((x) => x.id === props.prefillAppointmentTypeId)
const appointmentTypeId = ref((prefilledType ?? props.appointmentTypes[0])?.id ?? '')
// Whether the type was answered by someone rather than defaulted: picked on a
// card, taken from the plan's marker, or handed in ("Book next appointment",
// a place of one type). Choosing the patient only moves the type while it is
// still the default (applyUsualType).
const typeChosen = ref(!!prefilledType)
// «Sala abierta»: a type seen by whoever is on duty goes with nobody unless the
// patient asks for somebody, so that is its answer until one is picked.
const onDuty = computed(() => !!props.dutyTypeIds?.includes(appointmentTypeId.value))
watch(
  onDuty,
  (duty) => {
    if (!practitionerChosen.value) practitionerId.value = duty ? '' : (props.prefillPractitionerId ?? '')
  },
  { immediate: true },
)
function chooseType(id: string) {
  appointmentTypeId.value = id
  typeChosen.value = true
}
// A free place clicked on the grid while this is open (rows mode, one row per
// place) is a place of one type, so the booking moves to that type as well.
watch(
  () => props.prefillAppointmentTypeId,
  (id) => {
    if (id && props.appointmentTypes.some((x) => x.id === id)) chooseType(id)
  },
)
const note = ref('')
const repeat = ref<'none' | 'daily' | 'weekly' | 'monthly' | 'care_plan'>('none')
const sendConfirmation = ref(true)
const error = ref('')
const saving = ref(false)

const overrides = ref<AppointmentTypeOverride[]>([])
onMounted(async () => {
  const { data } = await supabase.from('appointment_type_overrides').select('appointment_type_id, team_member_id, duration_minutes, price_cents')
  overrides.value = data ?? []
})

const allTypes = computed(() => [...props.appointmentTypes, ...(props.groupTypes ?? [])])
const selectedAppointmentType = computed(() => allTypes.value.find((x) => x.id === appointmentTypeId.value))
const isGroup = computed(() => selectedAppointmentType.value?.class_capacity != null)

// A type that asks for a deposit on every booking (Settings › Appointment
// types › payment): the desk can send the link by WhatsApp with the booking,
// and the time is released if it is not paid (server/utils/depositRelease.ts).
// Read for the type chosen, not carried by calendar_reference.
const typeDeposit = ref<{ amountCents: number; hoursToPay: number | null } | null>(null)
const askDeposit = ref(true)
watch(
  appointmentTypeId,
  async (id) => {
    typeDeposit.value = null
    if (!id) return
    const { data } = await supabase.from('appointment_types').select('online_payment_required, deposit_on_every_booking, online_deposit_cents, default_price_cents, deposit_hours_to_pay').eq('id', id).maybeSingle()
    if (appointmentTypeId.value !== id || !data) return
    const asks = typeAsksForDeposit(data, 'staff')
    typeDeposit.value = asks ? { amountCents: data.online_deposit_cents ?? data.default_price_cents ?? 0, hoursToPay: data.deposit_hours_to_pay } : null
  },
  { immediate: true },
)
const durationFor = (typeId: string, practId: string) => {
  const type = allTypes.value.find((x) => x.id === typeId)
  return type ? effectiveDuration(type.duration_minutes, typeId, practId, overrides.value) : 30
}
const priceFor = (typeId: string, practId: string) => {
  const type = allTypes.value.find((x) => x.id === typeId)
  return type ? effectivePriceCents(type.default_price_cents, typeId, practId, overrides.value) : 0
}
const duration = computed(() => durationFor(appointmentTypeId.value, practitionerId.value))
const effectivePrice = computed(() => priceFor(appointmentTypeId.value, practitionerId.value))

const startsAt = computed(() => new Date(`${date.value}T${time.value}`))
const endsAt = computed(() => new Date(startsAt.value.getTime() + duration.value * 60000))
const validTime = computed(() => !Number.isNaN(startsAt.value.getTime()))
const {
  places: groupPlaces,
  weeks: groupWeeks,
  weekCount: groupWeekCount,
  placeCount: groupPlaceCount,
  existing: groupSession,
  left: groupPlacesLeft,
  save: saveGroupSession,
} = useGroupSessionBooking({
  slot: () => (isGroup.value && practitionerId.value && validTime.value ? { typeId: appointmentTypeId.value, practitionerId: practitionerId.value, startsAt: startsAt.value } : null),
  typeCapacity: () => selectedAppointmentType.value?.class_capacity ?? null,
})
const roomLabel = computed(() => props.rooms.find((r) => r.id === roomId.value)?.name ?? null)
const whenLabel = computed(() => (validTime.value ? `${formatWeekdayDate(startsAt.value)} · ${formatTime(startsAt.value)}–${formatTime(endsAt.value)}` : ''))

// -- What keeps a time closed: blocks, the day asked for and two weeks after -
// Another patient at the same time is NOT in the way. Most clinics see
// several patients an hour with one practitioner, so a visit already booked
// then said nothing about whether this one fits, and warning about it on
// every booking taught the desk to ignore the warning. Only blocked time --
// lunch, holidays, a closed room -- still counts (utils/moveClash says the same
// for a move).
interface BlockRow { starts_at: string; ends_at: string; practitioner_id: string | null; room_id: string | null; clinic_id: string; note?: string | null; public_holiday?: string | null }
const blocks = ref<BlockRow[]>([])
const SEARCH_DAYS = 14
// This clinic's blocks, and those of the practitioners on offer wherever
// they are: somebody who works at two clinics is one person, so their own
// blocked time at the other one keeps them away from this one too (as
// useMoveClashCheck reads them).
function clinicOrPractitioners(clinicId: string, practIds: string[]) {
  return [`clinic_id.eq.${clinicId}`, ...(practIds.length ? [`practitioner_id.in.(${practIds.join(',')})`] : [])].join(',')
}
// Each load voids the ones before it: dates typed in quick succession can
// answer out of order, and an older answer landing last would put another
// date's blocks under this one -- hiding a clash that is really there.
let blocksRun = 0
async function loadBlocks() {
  const run = ++blocksRun
  if (!clinicId.value || !validTime.value) return
  const from = new Date(startsAt.value)
  from.setHours(0, 0, 0, 0)
  const to = new Date(from)
  to.setDate(to.getDate() + SEARCH_DAYS)
  const where = clinicOrPractitioners(clinicId.value, props.teamMembers.map((m) => m.id))
  const { data: blk } = await supabase.from('availability_blocks').select('starts_at, ends_at, practitioner_id, room_id, clinic_id, note, public_holiday').or(where).lt('starts_at', to.toISOString()).gt('ends_at', from.toISOString())
  if (run !== blocksRun) return
  blocks.value = blk ?? []
}
watch(date, loadBlocks, { immediate: true })

// Over the rows given, so the whole-series check at save time can ask the
// same question of a range the two-week load above does not cover.
const blockBusy = (b: BlockRow): Busy => ({ start: new Date(b.starts_at).getTime(), end: new Date(b.ends_at).getTime(), label: t('a block', 'un bloqueo') })
// The clinic closed: a block on this whole clinic (no practitioner, no room)
// that is a public holiday or a whole day, the way Settings › Closures writes
// them. A clinic-wide hour ("Reunión") is just a block. Either still counts as
// a clash, but neither is a wall: the desk books the odd patient on a holiday
// and tidies the calendar afterwards, as PracticeHub let them. The card stays
// choosable and "Book it anyway" asks first, as for any other block.
const isClosure = (b: BlockRow) =>
  b.practitioner_id === null &&
  b.room_id === null &&
  b.clinic_id === clinicId.value &&
  (!!b.public_holiday || new Date(b.ends_at).getTime() - new Date(b.starts_at).getTime() >= 20 * 3600 * 1000)
function closureOver(s: number, e: number): BlockRow | null {
  return blocks.value.find((b) => isClosure(b) && new Date(b.starts_at).getTime() < e && new Date(b.ends_at).getTime() > s) ?? null
}
// The rules of utils/moveClash: their own block at any clinic, a block for
// this whole clinic -- not another clinic's.
function practitionerBusyIn(practId: string, blks: BlockRow[]): Busy[] {
  if (!practId) return []
  return blks.filter((b) => b.practitioner_id === practId || (b.practitioner_id === null && b.room_id === null && b.clinic_id === clinicId.value)).map(blockBusy)
}
// The room's own blocks -- a block on a room and no practitioner, which a
// move into that room already counts.
function roomBusyIn(room: string, blks: BlockRow[]): Busy[] {
  if (!room) return []
  return blks.filter((b) => b.practitioner_id === null && b.room_id === room).map(blockBusy)
}
const busyFor = (practId: string) => practitionerBusyIn(practId, blocks.value)
const roomBusy = (room: string) => roomBusyIn(room, blocks.value)
function windowsFor(practId: string, day: Date): [string, string][] | null {
  const clinicHours = clinic.value?.business_hours as BusinessHours | null | undefined
  const hours = (props.teamMembers.find((m) => m.id === practId)?.business_hours ?? null) as BusinessHours | null
  if (!hoursKnownOn(day, clinicHours, hours)) return null
  return practitionerWindowsOn(day, clinicHours, hours)
}
function outsideHours(practId: string, start: Date, end: Date) {
  const windows = windowsFor(practId, start)
  if (windows === null) return false
  const m = start.getHours() * 60 + start.getMinutes()
  const last = end.getHours() * 60 + end.getMinutes() - 1
  return !withinWindows(m, windows) || !withinWindows(last, windows)
}

// -- 3. With whom: each practitioner's answer for this time -----------------
const practitionerCards = computed(() =>
  props.teamMembers.map((m) => {
    const dur = durationFor(appointmentTypeId.value, m.id)
    const s = startsAt.value.getTime()
    const clash = validTime.value ? firstClash(s, s + dur * 60000, busyFor(m.id)) : null
    const off = validTime.value && outsideHours(m.id, startsAt.value, new Date(s + dur * 60000))
    return {
      id: m.id,
      name: m.full_name,
      // Out of hours is a question, not a wall: the card can be chosen, says so
      // in amber, and booking asks "¿Reservarla de todos modos?" (outOfHoursAsk),
      // the way moving a visit there does. A block is the same: the card says
      // so in amber, and "Book it anyway" under the time has to be ticked.
      // Only blocks reach `clash` -- another patient at that time never does.
      off: off || !!clash,
      note:
        validTime.value && closureOver(s, s + dur * 60000)
          ? t('Clinic closed', 'Clínica cerrada')
          : clash
            ? t(`With ${clash.label}`, `Con ${clash.label}`)
            : off
              ? t('Not working then', 'Fuera de horario')
              : t('Free', 'Libre'),
    }
  }),
)
const practitionerName = computed(() => props.teamMembers.find((m) => m.id === practitionerId.value)?.full_name ?? '')
const practitionerFirst = computed(() => practitionerName.value.split(' ')[0])

// -- 4. When: free, or what it clashes with, and the next free times ---------
const clash = computed(() => {
  if (!validTime.value) return null
  const s = startsAt.value.getTime()
  const e = endsAt.value.getTime()
  const p = firstClash(s, e, busyFor(practitionerId.value))
  if (p) {
    // `closure` is what the closure is called ('' when it has no name), or
    // null when the clash is not the clinic closed.
    const closed = closureOver(s, e)
    return { who: practitionerFirst.value, label: p.label ?? '', at: formatTime(new Date(p.start)), closure: closed ? closed.note?.trim() || closed.public_holiday || '' : null }
  }
  const r = firstClash(s, e, roomBusy(roomId.value))
  if (r) return { who: roomLabel.value ?? '', label: r.label ?? '', at: formatTime(new Date(r.start)), closure: null }
  return null
})
const outOfHours = computed(() => validTime.value && !!practitionerId.value && outsideHours(practitionerId.value, startsAt.value, endsAt.value))
// Booking into blocked time on purpose -- a patient squeezed in over lunch --
// is still possible, but has to be asked for.
const allowDoubleBooking = ref(false)
watch([startsAt, practitionerId, roomId], () => (allowDoubleBooking.value = false))

// The places of that start, and the next ones with any (composables/useDutyTimes).
const dutyTimes = useDutyTimes({ supabase, clinicId: () => clinicId.value, typeId: () => (onDuty.value ? appointmentTypeId.value : null), from: () => startsAt.value, days: SEARCH_DAYS })
const dutyAnswer = computed(() => {
  if (!onDuty.value || !validTime.value || !dutyTimes.loaded.value) return null
  const at = dutyTimes.at(startsAt.value)
  if (!at?.places) return { ok: false, note: t('Nobody on duty then', 'Nadie de turno a esa hora') }
  const left = at.places - at.taken
  return left > 0
    ? { ok: true, note: t(`${at.taken} of ${at.places} booked`, `${at.taken} de ${at.places} ocupadas`) }
    : { ok: false, note: t(`Full: ${at.taken} of ${at.places}`, `Lleno: ${at.taken} de ${at.places}`) }
})
const alternatives = computed(() => {
  if (onDuty.value && !practitionerId.value) return validTime.value ? dutyTimes.free(6, startsAt.value) : []
  if (!validTime.value || !practitionerId.value) return []
  const from = new Date(startsAt.value)
  from.setHours(0, 0, 0, 0)
  return findFreeSlots({
    from,
    notBefore: new Date(Math.max(Date.now(), from.getTime())),
    durationMin: duration.value,
    stepMin: props.slotMinutes ?? 30,
    windowsFor: (day) => windowsFor(practitionerId.value, day),
    busy: busyFor(practitionerId.value),
    count: 6,
    days: SEARCH_DAYS,
  }).filter((d) => d.getTime() !== startsAt.value.getTime())
})
function altDayLabel(d: Date) {
  return d.toDateString() === new Date().toDateString() ? t('today', 'hoy') : formatWeekdayDate(d).split(' ').slice(0, 2).join(' ')
}
function pickAlternative(d: Date) {
  date.value = toDateInput(d)
  time.value = toTimeInput(d)
}

// -- 1. Who: search, with the flags that change the booking -----------------
const patientMode = ref<'existing' | 'new'>('existing')
const patientQuery = ref('')
interface PatientResult extends PatientOption {
  sub: string
  flags: string[]
}
// What a result row says about the patient: last visit (or a phone), an
// open bono, the waitlist. Shared by the search and by a patient handed
// in from their own page, so both read the same.
async function describePatients(rows: PatientOption[]): Promise<PatientResult[]> {
  const ids = rows.map((r) => r.id)
  const [{ data: waiting }, { data: packs }, { data: visits }, { data: phones }] = ids.length
    ? await Promise.all([
        supabase.from('waitlist_entries').select('patient_id').in('patient_id', ids).eq('status', 'waiting'),
        supabase.from('package_purchases').select('patient_id, sessions_total, sessions_used, is_closed').in('patient_id', ids),
        supabase.from('appointments').select('patient_id, starts_at, appointment_types(name)').in('patient_id', ids).eq('status', 'completed').order('starts_at', { ascending: false }).limit(200),
        supabase.from('patient_contact_numbers').select('patient_id, number').in('patient_id', ids),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }]
  const waitingIds = new Set((waiting ?? []).map((w: { patient_id: string }) => w.patient_id))
  return rows.map((r) => {
    const last = (visits as { patient_id: string; starts_at: string; appointment_types: { name: string } | null }[] | null)?.find((v) => v.patient_id === r.id)
    const pack = (packs as { patient_id: string; sessions_total: number; sessions_used: number; is_closed: boolean }[] | null)?.find(
      (p) => p.patient_id === r.id && !p.is_closed && p.sessions_used < p.sessions_total,
    )
    const phone = (phones as { patient_id: string; number: string }[] | null)?.find((p) => p.patient_id === r.id)?.number
    const flags: string[] = []
    if (waitingIds.has(r.id)) flags.push(t('On waitlist', 'En espera'))
    if (pack) flags.push(`Bono ${pack.sessions_total - pack.sessions_used}/${pack.sessions_total}`)
    const sub = last
      ? t(`Last visit ${formatShortDate(last.starts_at)}${last.appointment_types ? ` · ${last.appointment_types.name}` : ''}`, `Última visita ${formatShortDate(last.starts_at)}${last.appointment_types ? ` · ${last.appointment_types.name}` : ''}`)
      : (phone ?? t('No visits yet', 'Sin visitas todavía'))
    return { ...r, sub, flags }
  })
}

// The patients who come most are the ones being booked: the matches are
// ordered by their last attended visit, most recent first, and those never
// seen go last, by name. Ordering by name alone put the Marina who comes every
// week below every Maria who came once. A wider pool than is shown, so a
// regular is not cut off by the alphabet before the ordering sees them.
const SEARCH_POOL = 60
const SEARCH_SHOWN = 20
async function mostActiveFirst<T extends { id: string }>(rows: T[]): Promise<T[]> {
  if (rows.length <= 1) return rows
  const { data } = await supabase.rpc('patients_last_attended_at', { p_patient_ids: rows.map((r) => r.id) })
  const last = new Map((data ?? []).map((r) => [r.patient_id, r.last_attended ? Date.parse(r.last_attended) : 0]))
  // Stable sort: equal (never seen) keep the query's name order.
  return [...rows].sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0)).slice(0, SEARCH_SHOWN)
}
const searchResults = ref<PatientResult[]>([])
const searching = ref(false)
let searchTimer: ReturnType<typeof setTimeout>
watch(patientQuery, (q) => {
  clearTimeout(searchTimer)
  if (!q.trim()) {
    searchResults.value = []
    return
  }
  searching.value = true
  searchTimer = setTimeout(async () => {
    // "Name, phone, or email" -- phone numbers live on a separate table, so a
    // matching one is folded in as an extra id.in alongside the name match,
    // same approach as pages/patients/index.vue.
    const token = sanitizeSearchToken(q.trim())
    const { data: phoneMatches } = await supabase.from('patient_contact_numbers').select('patient_id').ilike('number', `%${token}%`)
    const phoneIds = [...new Set((phoneMatches ?? []).map((m) => m.patient_id))]
    const idClause = phoneIds.length > 0 ? `,id.in.(${phoneIds.join(',')})` : ''
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, preferred_name')
      .or(`${searchNameFilter(token)},email.ilike.%${token}%${idClause}`)
      .order('first_name')
      .limit(SEARCH_POOL)
    const described = await describePatients(await mostActiveFirst(data ?? []))
    if (patientQuery.value !== q) return
    searchResults.value = described
    searching.value = false
  }, 250)
})
const selectedPatient = ref<PatientResult | null>(null)
function selectPatient(p: PatientResult) {
  selectedPatient.value = p
  patientQuery.value = ''
  searchResults.value = []
  loadCarePlan(p.id)
  applyUsualType(p.id)
}
// Start the booking on the type this patient is usually booked as, so a
// patient on "Ajuste 60" is not re-picked by hand on every booking
// (utils/usualAppointmentType.ts). Never over a type someone chose.
async function applyUsualType(patientId: string) {
  if (typeChosen.value) return
  const { data } = await supabase
    .from('appointments')
    .select('appointment_type_id, appointment_types(stage)')
    .eq('patient_id', patientId)
    .in('status', ['completed', 'booked'])
    .is('deleted_at', null)
    .not('appointment_type_id', 'is', null)
    .order('starts_at', { ascending: false })
    .limit(20)
  if (typeChosen.value || selectedPatient.value?.id !== patientId) return
  const visits = ((data ?? []) as { appointment_type_id: string | null; appointment_types: { stage: string | null } | null }[]).map((v) => ({
    appointment_type_id: v.appointment_type_id,
    stage: v.appointment_types?.stage ?? null,
  }))
  const usual = usualAppointmentTypeId(visits, props.appointmentTypes.map((x) => x.id))
  // Another patient chosen after the first: back to the default when this
  // one has no usual type, rather than keeping the previous patient's.
  appointmentTypeId.value = usual ?? props.appointmentTypes[0]?.id ?? ''
}
// From a patient's page the patient is already known: choose them at once,
// exactly as picking them from the search would.
onMounted(async () => {
  if (!props.prefillPatientId) return
  const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('id', props.prefillPatientId).maybeSingle()
  if (!data || selectedPatient.value) return
  const [described] = await describePatients([data])
  if (described && !selectedPatient.value) selectPatient(described)
})
function clearPatient() {
  selectedPatient.value = null
  patientMode.value = 'existing'
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy=create-patient-search]')?.focus())
}
const initials = (p: PatientOption) => nameInitials(p)

// The "Reserva una cita" automations this visit would start: named under
// "Enviar confirmación", and held back with it when it is unticked (fire's
// `quiet`). A new patient is asked about as someone with no history yet.
const bookedAutomations = useBookedAutomationsPreview(() => {
  if (patientMode.value === 'existing' && !selectedPatient.value) return null
  return {
    patientId: patientMode.value === 'existing' ? (selectedPatient.value?.id ?? null) : null,
    appointmentTypeId: appointmentTypeId.value || null,
    practitionerId: practitionerId.value || null,
    clinicId: clinicId.value ?? null,
    startsAt: validTime.value ? startsAt.value : null,
  }
})
const bookedAutomationList = computed(() => bookedAutomations.value.join(', '))

const newPatientFirstName = ref('')
const newPatientLastName = ref('')
const newPatientEmail = ref('')
const newPatientPhone = ref('')
const newPatientPhoneCountry = ref(store.defaultPhoneCountry)
const newPatientPhoneError = ref('')
// Cleared as the number is corrected, so it is never a complaint about a
// value that has since been changed.
watch([newPatientPhone, newPatientPhoneCountry], () => {
  newPatientPhoneError.value = ''
})
// "Nuevo paciente «mar»": what was typed becomes the name to start from.
function startNewPatient() {
  const q = patientQuery.value.trim()
  const [first, ...rest] = q.split(/\s+/)
  newPatientFirstName.value = first ? first[0].toUpperCase() + first.slice(1) : ''
  newPatientLastName.value = rest.join(' ')
  patientMode.value = 'new'
  carePlan.value = null
  carePlanRemaining.value = 0
  if (repeat.value === 'care_plan') repeat.value = 'none'
}

// -- Care plan bulk scheduling ---------------------------------------------
// Lets "Repeat" book a patient's whole remaining care plan at once instead
// of one visit at a time. Care plans don't auto-generate appointments
// (0056_care_plans.sql is explicit about that -- progress is inferred from
// real appointments, not a stored schedule), so this is the one place that
// actually creates the plan's future sessions in bulk.
interface CarePlan { id: string; name: string; frequency_value: number; frequency_unit: 'week' | 'month'; visits_per_period: number | null; total_visits: number | null; started_at: string }
const carePlan = ref<CarePlan | null>(null)
// Visits with no appointment at all yet -- stricter than the "remaining" on
// the patient profile, which still counts a booked visit as remaining.
// Booking needs this number, or re-opening the panel mid-plan double-books.
const carePlanRemaining = ref(0)
let carePlanRun = 0
async function loadCarePlan(patientId: string) {
  const run = ++carePlanRun
  carePlan.value = null
  carePlanRemaining.value = 0
  const [{ data: plans }, { data: appts }] = await Promise.all([
    supabase.from('care_plans').select('id, name, frequency_value, frequency_unit, visits_per_period, total_visits, started_at').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(1),
    // A deleted visit keeps its row and its 'booked': it holds no session.
    supabase.from('appointments').select('status, starts_at').eq('patient_id', patientId).is('deleted_at', null),
  ])
  if (run !== carePlanRun) return
  const plan = (plans as CarePlan[] | null)?.[0] ?? null
  if (!plan) return
  const inPlan = (appts ?? []).filter((a) => a.starts_at >= plan.started_at)
  const completed = inPlan.filter((a) => a.status === 'completed').length
  const scheduled = inPlan.filter((a) => a.status === 'booked').length
  carePlan.value = plan
  carePlanRemaining.value = planVisitsToBook(plan, completed, scheduled)
  if (repeat.value === 'care_plan' && carePlanRemaining.value === 0) repeat.value = 'none'
  if (props.prefillFollowPlan && patientId === props.prefillPatientId && carePlanRemaining.value > 0 && repeat.value === 'none') repeat.value = 'care_plan'
}
const carePlanFrequencyLabel = computed(() => (carePlan.value ? carePlanCadenceLabel(carePlan.value, t) : ''))
// A plan with no end books its next few (OPEN_ENDED_BOOK_AHEAD); one with an end, what is left of it.
const carePlanOptionLabel = computed(() =>
  carePlan.value?.total_visits === null
    ? t(`Follow care plan — next ${carePlanRemaining.value} sessions, ${carePlanFrequencyLabel.value}`, `Seguir plan de cuidados — próximas ${carePlanRemaining.value} sesiones, ${carePlanFrequencyLabel.value}`)
    : t(`Follow care plan — ${carePlanRemaining.value} sessions left, ${carePlanFrequencyLabel.value}`, `Seguir plan de cuidados — ${carePlanRemaining.value} sesiones restantes, ${carePlanFrequencyLabel.value}`),
)

// -- Re-exam visits -----------------------------------------------------
// Which of the dates being booked land on one of the plan's re-exam visits
// (utils/carePlanVisitMarkers.ts), numbered by the database against every
// visit the patient already has. A single booking keeps the type the desk
// picked and says so when it is not the plan's; a series ("repeat as the
// plan") books each re-exam date as the plan's type itself. The last visit
// of a phase before a change of cadence comes back the same way, with
// next_phase set and no type: a highlight that says what comes after.
interface BookingMarker {
  starts_at: string
  visit_number: number
  label: string | null
  expected_appointment_type_id: string | null
  expected_type_name: string | null
  next_phase?: unknown
}
const bookingMarkers = ref<BookingMarker[]>([])
async function markersFor(patientId: string, starts: Date[]): Promise<BookingMarker[]> {
  const { data, error: e } = await supabase.rpc('care_plan_visit_markers_at', { p_patient_id: patientId, p_starts_at: starts.map((d) => d.toISOString()), p_with_phase_end: true })
  if (e) {
    console.error('booking: re-exam visits failed', e)
    return []
  }
  return (data as BookingMarker[] | null) ?? []
}
let markerRun = 0
watch(
  () => {
    const pid = patientMode.value === 'existing' && !isGroup.value ? selectedPatient.value?.id : null
    return pid && validTime.value ? `${pid}|${seriesStarts(startsAt.value, repeatRule()).map((d) => d.getTime()).join(',')}` : ''
  },
  async (key) => {
    const run = ++markerRun
    if (!key) {
      bookingMarkers.value = []
      return
    }
    const [pid, times] = key.split('|')
    const rows = await markersFor(pid, times.split(',').map((ms) => new Date(Number(ms))))
    if (run === markerRun) bookingMarkers.value = rows
  },
  { immediate: true },
)
const isSeries = computed(() => repeat.value !== 'none')
const singleMarker = computed(() => (!isSeries.value ? bookingMarkers.value[0] ?? null : null))
const singleMarkerMismatch = computed(() => !!singleMarker.value?.expected_appointment_type_id && singleMarker.value.expected_appointment_type_id !== appointmentTypeId.value)
const markerTypeBookable = computed(() => props.appointmentTypes.some((x) => x.id === singleMarker.value?.expected_appointment_type_id))
const seriesMarkerLine = computed(() =>
  bookingMarkers.value
    .map((m) => {
      const what = visitMarkerLabel(m, t)
      return `${m.visit_number} (${formatShortDate(m.starts_at)}) · ${what}`
    })
    .join(', '),
)

// -- Collect Payment --------------------------------------------------
const collectPayment = ref(false)
const paymentAmount = ref('')
const paymentMethod = ref<'cash' | 'card' | 'credit'>('cash')
watch([collectPayment, effectivePrice], ([on]) => {
  if (on) paymentAmount.value = (effectivePrice.value / 100).toFixed(2)
})
// "Credit on account" was offered to every patient, a new one included, and
// raise_invoice() wrote the spend whatever they held. It is offered only when
// the patient has something to spend -- the same figure the visit panel and
// the Money tab cap a credit payment at (utils/owing spendableCreditOf): the
// credit ledger plus money paid ahead.
const creditPatientId = computed(() => (patientMode.value === 'existing' ? (selectedPatient.value?.id ?? '') : ''))
const {
  spendableCreditCents: bookingSpendableCreditCents,
  loading: bookingCreditLoading,
  refresh: refreshBookingCredit,
} = usePatientFinancialSummary(creditPatientId, { manual: true })
// Read fresh when the desk turns payment on, not from whatever another screen
// cached for this patient earlier.
watch([collectPayment, creditPatientId], ([on, id]) => {
  if (on && id) refreshBookingCredit()
})
const canSpendCredit = computed(() => !!creditPatientId.value && !bookingCreditLoading.value && bookingSpendableCreditCents.value > 0)
// Switching to a patient with nothing to spend takes the choice away with the
// option, rather than leaving a hidden 'credit' selected.
watch(canSpendCredit, (can) => {
  if (!can && !bookingCreditLoading.value && paymentMethod.value === 'credit') paymentMethod.value = 'cash'
})

// -- Repeat: every date the booking lands on --------------------------------
// Bounded rather than open-ended -- 8 occurrences covers a short repeat block
// without silently filling a patient's calendar for months; a care plan is
// capped at 26 for the same reason.
const REPEAT_OCCURRENCES = 8
const MAX_CARE_PLAN_OCCURRENCES = 26
// Calendar arithmetic, in the wall-clock time the rest of this panel reads
// (utils/repeatSeries.ts says why a fixed number of milliseconds was wrong).
// "Daily" steps over days the practitioner does not work -- their own hours,
// or the clinic's for someone who never set any -- and still books eight.
function repeatRule(): RepeatRule {
  // A group session repeats by weeks, and one already on is not put on again.
  if (isGroup.value) return { unit: 'week', every: 1, count: groupSession.value ? 1 : groupWeekCount.value }
  if (repeat.value === 'care_plan' && carePlan.value) {
    return { unit: carePlan.value.frequency_unit, every: carePlan.value.frequency_value, perPeriod: planVisitsPerPeriod(carePlan.value), count: Math.max(1, Math.min(carePlanRemaining.value, MAX_CARE_PLAN_OCCURRENCES)) }
  }
  if (repeat.value === 'daily') return { unit: 'day', every: 1, count: REPEAT_OCCURRENCES, skipDay: (day) => windowsFor(practitionerId.value, day)?.length === 0 }
  if (repeat.value === 'weekly') return { unit: 'week', every: 1, count: REPEAT_OCCURRENCES }
  if (repeat.value === 'monthly') return { unit: 'month', every: 1, count: REPEAT_OCCURRENCES }
  return { unit: 'day', every: 1, count: 1 }
}

// The practitioner's and room's blocks over the whole series. The panel's
// live clash answer only knows the first date and the two weeks after it; a
// monthly or care-plan series runs well past that, so the rest is read here,
// at save time, for exactly this practitioner and room.
async function busyOverSeries(starts: Date[]): Promise<Busy[]> {
  const pid = practitionerId.value
  const rid = roomId.value
  if ((!pid && !rid) || !clinicId.value) return []
  const from = starts[0].toISOString()
  const to = new Date(starts[starts.length - 1].getTime() + duration.value * 60000).toISOString()
  const { data: blk, error: blkError } = await supabase
    .from('availability_blocks')
    .select('starts_at, ends_at, practitioner_id, room_id, clinic_id')
    .or(clinicOrPractitioners(clinicId.value, pid ? [pid] : []))
    .lt('starts_at', to)
    .gt('ends_at', from)
  if (blkError) throw blkError
  return [...practitionerBusyIn(pid, blk ?? []), ...roomBusyIn(rid, blk ?? [])]
}

// A series with dates that do not fit waits here for the desk's answer:
// skip those dates, book them anyway, or go back. Nothing has been written
// while it waits -- not even a new patient.
const pendingSeries = ref<{ starts: Date[]; problems: SeriesProblem[] } | null>(null)
watch([startsAt, practitionerId, roomId, repeat, appointmentTypeId, allowDoubleBooking, groupWeeks], () => (pendingSeries.value = null))

// -- Submit ------------------------------------------------------------------
const hasPatient = computed(() => (patientMode.value === 'existing' ? !!selectedPatient.value : !!newPatientFirstName.value.trim()))
// Joining a session already on asks nothing about the time: it is on.
const blockedByClash = computed(() => !!clash.value && !allowDoubleBooking.value && !groupSession.value)
const groupPast = computed(() => isGroup.value && !groupSession.value && validTime.value && startsAt.value.getTime() < Date.now())
const canBook = computed(() => {
  if (!validTime.value || blockedByClash.value || saving.value) return false
  if (!isGroup.value) return hasPatient.value && practitionerAnswered.value
  if (groupSession.value) return hasPatient.value && groupPlacesLeft.value > 0
  return !!practitionerId.value && groupPlaceCount.value > 0 && !groupPast.value
})
const cta = computed(() => {
  if (saving.value) return t('Booking…', 'Reservando…')
  const joins = isGroup.value && !!groupSession.value
  if (joins && !groupPlacesLeft.value) return t('The session is full', 'La sesión está completa')
  if (!hasPatient.value && (!isGroup.value || joins)) return t('Choose a patient to book', 'Elige paciente para reservar')
  if (isGroup.value ? !practitionerId.value : !practitionerAnswered.value) return t('Choose a practitioner to book', 'Elige profesional para reservar')
  if (blockedByClash.value) return t('Choose another time', 'Elige otra hora')
  if (groupPast.value) return t('That time has passed', 'Esa hora ya ha pasado')
  if (isGroup.value && !joins && groupWeekCount.value > 1) return t(`Create ${groupWeekCount.value} sessions · from ${formatWeekdayDate(startsAt.value)} ${formatTime(startsAt.value)}`, `Crear ${groupWeekCount.value} sesiones · desde ${formatWeekdayDate(startsAt.value)} ${formatTime(startsAt.value)}`)
  if (isGroup.value && !joins) return t(`Create the session · ${formatWeekdayDate(startsAt.value)} ${formatTime(startsAt.value)}`, `Crear la sesión · ${formatWeekdayDate(startsAt.value)} ${formatTime(startsAt.value)}`)
  return t(`Book · ${formatWeekdayDate(startsAt.value)} ${formatTime(startsAt.value)}`, `Reservar · ${formatWeekdayDate(startsAt.value)} ${formatTime(startsAt.value)}`)
})

// Every question is asked before anything is written. The new patient used
// to be inserted first and the out-of-hours confirm() asked after, so
// answering "no" -- or an appointment insert failing -- left a patient behind,
// and the retry created them again.
async function save() {
  error.value = ''
  pendingSeries.value = null
  if (!canBook.value) return
  // Before anything is written: once the visit is booked, a refused payment
  // can only be reported, not fixed from here.
  if (collectPayment.value && !isGroup.value && paymentMethod.value === 'credit') {
    const creditCents = Math.round((parseFloat(paymentAmount.value) || 0) * 100)
    if (!canSpendCredit.value || creditExceedsSpendable(creditCents, bookingSpendableCreditCents.value)) {
      error.value = t(
        `Amount exceeds available credit (${formatMoney(bookingSpendableCreditCents.value)}).`,
        `El importe supera el crédito disponible (${formatMoney(bookingSpendableCreditCents.value)}).`,
      )
      return
    }
  }
  // Checked before anything is written. The number goes in as a second
  // statement after the patient row, so a bad one let through here would
  // leave a patient created and the desk unable to tell whether the number
  // was filed. The field stays optional -- a walk-in who will not give a
  // number still gets booked.
  if (patientMode.value === 'new') {
    newPatientPhoneError.value = phoneProblem(newPatientPhone.value, newPatientPhoneCountry.value)
    if (newPatientPhoneError.value) return
  }
  const starts = seriesStarts(startsAt.value, repeatRule())
  saving.value = true
  try {
    if (starts.length > 1) {
      // Every date, not only the first: the live answer above covers that one.
      let busy: Busy[]
      try {
        busy = await busyOverSeries(starts)
      } catch (e) {
        error.value = (e as { message?: string })?.message ?? t('Could not check the other dates.', 'No se han podido comprobar las demás fechas.')
        return
      }
      const problems = seriesProblems(starts, duration.value, busy, (s, e) => !!practitionerId.value && outsideHours(practitionerId.value, s, e), {
        // "Book it anyway" was an answer about the first date,
        // the only one it was shown for.
        overlapAllowedAt: allowDoubleBooking.value ? [0] : [],
      })
      if (problems.length) {
        pendingSeries.value = { starts, problems }
        return
      }
    } else if (outOfHours.value && !groupSession.value) {
      // Asked in UiConfirmDialog; bookOutOfHours carries on from the answer.
      outOfHoursAsk.value = starts
      return
    }
    await book(starts)
  } finally {
    saving.value = false
  }
}

const outOfHoursAsk = ref<Date[] | null>(null)
async function bookOutOfHours() {
  const starts = outOfHoursAsk.value
  if (!starts) return
  outOfHoursAsk.value = null
  saving.value = true
  try {
    await book(starts)
  } finally {
    saving.value = false
  }
}

async function resolveSeries(choice: 'skip' | 'all') {
  const pending = pendingSeries.value
  if (!pending) return
  const skip = new Set(pending.problems.map((p) => p.index))
  const starts = choice === 'all' ? pending.starts : pending.starts.filter((_, i) => !skip.has(i))
  pendingSeries.value = null
  if (!starts.length) return
  saving.value = true
  try {
    await book(starts)
  } finally {
    saving.value = false
  }
}

// The patient this booking is for, creating them if they are new. Once
// created they stay selected as an existing patient, so a retry after a
// failed appointment insert books them instead of creating them again.
async function bookingPatientId(): Promise<string | null> {
  if (patientMode.value === 'existing') return selectedPatient.value?.id ?? null
  const firstName = newPatientFirstName.value.trim()
  const lastName = newPatientLastName.value.trim() || null
  // The patient and their number in one transaction: a refused number no
  // longer leaves a patient behind with no way to be confirmed or reminded.
  // A dial prefix typed into the number itself wins over the dropdown, so
  // "+44 7700 900123" is not filed as Spanish (or vice versa).
  const { id, error: patientError } = await createPatient(
    {
      account_id: store.accountId!,
      clinic_id: clinicId.value || null,
      first_name: firstName,
      last_name: lastName,
      email: newPatientEmail.value.trim() || null,
      // The practitioner chosen for the visit becomes the patient's default
      // -- until this was set, 1,381 of 1,559 patients had none, and a
      // practitioner's dashboard read "0 total patients" while they had
      // treated thirteen. A default, not a verdict: Overview can change it.
      default_practitioner_id: practitionerId.value || null,
    },
    { phone: newPatientPhone.value.trim() ? splitDialPrefix(newPatientPhone.value, newPatientPhoneCountry.value) : null },
  )
  if (patientError) {
    error.value = patientError.message || t('Could not create patient.', 'No se ha podido crear el paciente.')
    return null
  }
  const newPatient = { id }
  selectedPatient.value = { id: newPatient.id, first_name: firstName, last_name: lastName, sub: t('New patient', 'Paciente nuevo'), flags: [] }
  patientMode.value = 'existing'
  return newPatient.id
}

// Dates already booked from this panel, by patient: a series that failed
// part-way said "Booked 3 of 8", and pressing Book again booked all eight --
// the first three twice. A retry now books only what is still missing.
const bookedHere = new Map<string, string>()
const bookedKey = (patientId: string, at: Date) => `${patientId}|${at.getTime()}`

async function book(requested: Date[]) {
  if (isGroup.value) {
    error.value =
      (await saveGroupSession(requested, duration.value, { clinicId: clinicId.value!, roomId: roomId.value || null }, hasPatient.value ? { id: bookingPatientId, note: note.value.trim() || null, sendConfirmation: sendConfirmation.value } : null)) ?? error.value
    if (!error.value) emit('saved')
    return
  }
  const patientId = await bookingPatientId()
  if (!patientId) return
  const starts = requested.filter((at) => !bookedHere.has(bookedKey(patientId, at)))
  if (!starts.length) {
    emit('saved', { patientId, practitionerId: practitionerId.value, appointmentTypeId: appointmentTypeId.value })
    return
  }

  let firstAppointmentId: string | null = null
  const createdIds: string[] = []
  let failed = false
  // A series is numbered again here, for the dates actually being booked: a
  // skipped clash moves every visit after it along by one.
  const markerType = new Map<number, string>()
  if (starts.length > 1) {
    for (const m of await markersFor(patientId, starts)) {
      if (m.expected_appointment_type_id && props.appointmentTypes.some((x) => x.id === m.expected_appointment_type_id)) markerType.set(new Date(m.starts_at).getTime(), m.expected_appointment_type_id)
    }
  }
  for (const [i, occStart] of starts.entries()) {
    const occEnd = new Date(occStart.getTime() + duration.value * 60000)
    const { data: created, error: apptError } = await supabase
      .from('appointments')
      .insert({
        account_id: store.accountId!,
        clinic_id: clinicId.value!,
        patient_id: patientId,
        room_id: roomId.value || null,
        practitioner_id: practitionerId.value || null,
        appointment_type_id: markerType.get(occStart.getTime()) ?? (appointmentTypeId.value || null),
        starts_at: occStart.toISOString(),
        ends_at: occEnd.toISOString(),
        status: 'booked',
        note: note.value.trim() || null,
      })
      .select('id')
      .single()
    if (apptError || !created) {
      const why = apptError?.message ?? t('Could not create appointment.', 'No se ha podido crear la cita.')
      // Part of a series is already in: say how much, so a retry is not a
      // blind second copy of it.
      error.value = i === 0 ? why : t(`Booked ${i} of ${starts.length}; ${formatWeekdayDate(occStart)} failed: ${why}`, `Reservadas ${i} de ${starts.length}; ${formatWeekdayDate(occStart)} ha fallado: ${why}`)
      // The ones already in are still the patient's: confirmed below.
      failed = true
      break
    }
    if (i === 0) firstAppointmentId = created.id
    createdIds.push(created.id)
    bookedHere.set(bookedKey(patientId, occStart), created.id)
    fire('appointment.booked', { patientId, appointmentId: created.id, quiet: !sendConfirmation.value })
  }
  // One booking, one confirmation. A series -- a care plan's visits -- is one
  // message too: the first visit's confirmation and the list of every date,
  // not a confirmation per visit (send-series-confirmation).
  if (sendConfirmation.value && createdIds.length === 1) useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: createdIds[0] } }).catch(() => {})
  if (sendConfirmation.value && createdIds.length > 1) useStaffFetch('/api/appointments/send-series-confirmation', { method: 'POST', body: { appointmentIds: createdIds } }).catch(() => {})
  // Its deposit, for one visit not paid here and now.
  if (typeDeposit.value && askDeposit.value && !collectPayment.value && createdIds.length === 1) useStaffFetch('/api/appointments/request-deposit', { method: 'POST', body: { appointmentId: createdIds[0] } }).catch(() => {})
  if (failed) return
  // The payment belongs to the first visit asked for, even when a retry is
  // only booking the dates after it.
  firstAppointmentId = bookedHere.get(bookedKey(patientId, requested[0])) ?? firstAppointmentId

  if (collectPayment.value && firstAppointmentId) {
    const amountCents = Math.round((parseFloat(paymentAmount.value) || 0) * 100)
    // The receipt, its line and the payment (with the credit entry, for
    // credit) in one transaction -- raise_invoice(). These were four separate
    // inserts, the receipt written as PAID first and no error read after it,
    // so a refused payment left a visit marked paid with nothing paying it,
    // and the panel closed as if it had been. Nothing is written for a zero
    // amount: there is nothing to invoice, and a number would be spent.
    if (amountCents > 0) {
      const serviceName = selectedAppointmentType.value?.name
      const { invoice, error: chargeError } = await raiseInvoice(supabase, {
        patientId,
        appointmentId: firstAppointmentId,
        description: serviceName ?? 'Appointment',
        amountCents,
        paymentMethod: paymentMethod.value,
      })
      if (!invoice) {
        // The booking stands -- it is in, and the confirmation may already
        // be on its way -- so the panel still closes; retrying from here
        // would book the visit a second time. What did NOT happen has to be
        // said where it cannot be mistaken for success, and long enough to
        // read.
        console.error('[calendar] payment at booking was not recorded', chargeError)
        useToast().showToast(
          t(
            `The appointment is booked, but the payment was NOT recorded (${chargeError}). Take it from the patient's Money tab.`,
            `La cita está reservada, pero el pago NO se ha registrado (${chargeError}). Cóbralo desde la pestaña Dinero del paciente.`,
          ),
          'error',
          20000,
        )
      } else if (invoice.paymentId && paymentMethod.value !== 'credit') {
        // Once, for the payment just recorded. Credit gets none: that money
        // was documented when it was paid in. A factura that cannot be issued
        // does not undo the payment -- issueFactura says so itself.
        await issueFactura({ accountId: store.accountId!, patientId, paymentId: invoice.paymentId, amountCents, purpose: 'visit', serviceName })
      }
    }
  }

  emit('saved', { patientId, practitionerId: practitionerId.value, appointmentTypeId: appointmentTypeId.value })
}

function onKeydown(e: KeyboardEvent) {
  // This listener was added before the question's focus trap, so it hears
  // Escape first: without this, Escape on the question closed the panel.
  if (outOfHoursAsk.value) return
  if (e.key === 'Escape' && !e.defaultPrevented) emit('close')
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  // `autofocus` only applies on page load, not to a panel mounted later.
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy=create-patient-search]')?.focus())
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <!-- No backdrop: the grid stays readable (and clickable) beside it.
       z-50, above the help launcher (z-40) that would otherwise sit on the
       Book button in the bottom-right corner. -->
  <div
    role="dialog"
    aria-modal="false"
    aria-labelledby="new-title"
    data-cy="create-sheet"
    class="create-panel fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-popover sm:w-[520px]"
  >
    <div class="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-3.5 sm:px-6">
      <div class="flex min-w-0 flex-col">
        <h2 id="new-title" class="text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('New appointment', 'Nueva cita') }}</h2>
        <span class="truncate text-[13px] text-ink-muted" data-cy="create-when">{{ whenLabel }}<template v-if="roomLabel"> · {{ roomLabel }}</template></span>
      </div>
      <button type="button" :aria-label="t('Close', 'Cerrar')" class="-mr-2.5 flex h-9 touch:h-11 w-9 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle" @click="emit('close')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>

    <div v-if="activeTab === 'availability'" class="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
      <button type="button" class="-ml-2 mb-3 flex h-9 items-center gap-1 rounded-ctl px-2 text-[13px] font-normal text-brand-text hover:bg-brand-tint touch:h-11" @click="activeTab = 'create'"><UiChevron dir="left" />{{ t('Back to the booking', 'Volver a la cita') }}</button>
      <CalendarAvailabilityBlockInline :clinic-id="clinicId" :rooms="rooms" :prefill-date="date" :prefill-time="time" :prefill-room-id="roomId" @close="emit('close')" @saved="emit('saved')" />
    </div>

    <form v-else class="flex min-h-0 flex-1 flex-col" @submit.prevent="save">
      <div class="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4 sm:px-6">
        <!-- 1. Who -->
        <section>
          <label for="patient-q" class="mb-2 block text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ isGroup && !groupSession ? t('Patient (optional)', 'Paciente (opcional)') : t('Patient', 'Paciente') }}</label>
          <div v-if="selectedPatient && patientMode === 'existing'" class="flex items-center gap-3 rounded-card border-[1.5px] border-brand bg-brand-tint px-3 py-2.5" data-cy="create-patient-selected">
            <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-[13px] font-semibold text-brand-text">{{ initials(selectedPatient) }}</span>
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-[14px] font-normal text-ink-900"><span class="pii">{{ selectedPatient.first_name }} {{ selectedPatient.last_name }}</span></span>
              <span class="truncate text-[12px] text-ink-muted">{{ selectedPatient.sub }}<template v-for="f in selectedPatient.flags" :key="f"> · {{ f }}</template></span>
            </span>
            <button type="button" class="h-9 touch:h-11 shrink-0 rounded-ctl px-3 text-[13px] font-normal text-brand-text hover:bg-surface" @click="clearPatient">{{ t('Change', 'Cambiar') }}</button>
          </div>
          <div v-else-if="patientMode === 'existing'" class="flex flex-col gap-1.5">
            <div class="flex h-9 touch:h-11 items-center gap-2 rounded-ctl border-[1.5px] border-brand bg-surface px-3">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="shrink-0 text-ink-muted" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
              <input
                id="patient-q"
                v-model="patientQuery"
                data-cy="create-patient-search"
                name="patient-search"
                type="search"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                :placeholder="t('Search by name, phone, or email…', 'Buscar por nombre, teléfono o email…')"
                class="h-full min-w-0 flex-1 bg-transparent text-[14px] text-ink-900 outline-none"
              />
            </div>
            <button
              v-for="p in searchResults"
              :key="p.id"
              type="button"
              data-cy="create-patient-result"
              class="flex min-h-9 touch:min-h-11 items-center gap-3 rounded-ctl px-2.5 py-1.5 text-left hover:bg-surface-subtle"
              @click="selectPatient(p)"
            >
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[12px] font-semibold text-ink-500">{{ initials(p) }}</span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-[14px] font-normal text-ink-900"><span class="pii">{{ p.first_name }} {{ p.last_name }}</span><span v-if="distinctPreferredName(p.first_name, p.last_name, p.preferred_name)" class="text-ink-muted" data-cy="create-patient-preferred-name"> “{{ distinctPreferredName(p.first_name, p.last_name, p.preferred_name) }}”</span></span>
                <span class="truncate text-[12px] text-ink-muted">{{ p.sub }}</span>
              </span>
              <UiPill v-for="f in p.flags" :key="f" tone="brand" class="shrink-0" data-cy="create-patient-flag">{{ f }}</UiPill>
            </button>
            <p v-if="patientQuery.trim() && !searching && searchResults.length === 0" class="px-2.5 text-[13px] text-ink-muted">{{ t('No matches', 'Sin resultados') }}</p>
            <button type="button" data-cy="create-new-patient" class="flex min-h-9 touch:min-h-11 items-center gap-2 rounded-ctl border border-dashed border-line-control px-3 text-[13.5px] font-normal text-brand-text hover:bg-brand-tint" @click="startNewPatient">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              <template v-if="patientQuery.trim()">{{ t(`New patient “${patientQuery.trim()}”`, `Nuevo paciente «${patientQuery.trim()}»`) }}</template>
              <template v-else>{{ t('New patient', 'Nuevo paciente') }}</template>
            </button>
          </div>
          <div v-else class="grid grid-cols-2 gap-2" data-cy="create-new-patient-form">
            <input v-model="newPatientFirstName" type="text" :placeholder="t('First name', 'Nombre')" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] text-ink-700 focus:border-brand focus:outline-none" />
            <input v-model="newPatientLastName" type="text" :placeholder="t('Last name', 'Apellidos')" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] text-ink-700 focus:border-brand focus:outline-none" />
            <input v-model="newPatientEmail" type="email" :placeholder="t('Email', 'Email')" class="col-span-2 h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] text-ink-700 focus:border-brand focus:outline-none" />
            <!-- Width pinned: a select takes the width of its LONGEST option
            ("+971 United Arab Emirates") and would leave the number field one
            character wide. The dial code is at the front, so clipping the name
            costs nothing. -->
            <div class="col-span-2 flex min-w-0 gap-2">
              <select v-model="newPatientPhoneCountry" class="h-9 touch:h-11 w-[120px] shrink-0 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none">
                <option v-for="c in COUNTRIES_BY_NAME" :key="c.code" :value="c.code">{{ c.flag }} {{ c.dial }} {{ c.name }}</option>
              </select>
              <input v-model="newPatientPhone" type="tel" :placeholder="t('Phone', 'Teléfono')" class="h-9 touch:h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] text-ink-700 focus:border-brand focus:outline-none" />
            </div>
            <!-- Beside the field, not in the panel's general error slot at the
            bottom: this body scrolls, the phone is near the top of it, and a
            message down by the Book button can be off-screen at the moment it
            appears. -->
            <p v-if="newPatientPhoneError" class="col-span-2 text-[12.5px] text-danger-text">{{ newPatientPhoneError }}</p>
            <button type="button" class="col-span-2 justify-self-start text-[12.5px] font-normal text-brand-text" @click="clearPatient">{{ t('Search existing patients instead', 'Buscar un paciente existente') }}</button>
          </div>
        </section>

        <!-- 2. What for -->
        <section>
          <span class="mb-2 block text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Type', 'Tipo') }}</span>
          <div role="radiogroup" :aria-label="t('Appointment type', 'Tipo de cita')" class="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <button
              v-for="ty in allTypes"
              :key="ty.id"
              type="button"
              role="radio"
              data-cy="create-type"
              :aria-checked="appointmentTypeId === ty.id"
              class="flex min-h-14 items-center gap-2.5 rounded-ctl px-3 py-2 text-left text-ink-900"
              :class="appointmentTypeId === ty.id ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface hover:border-line-controlHover'"
              @click="chooseType(ty.id)"
            >
              <span class="h-2.5 w-2.5 shrink-0 rounded-[3px]" :style="{ background: ty.color || 'rgb(var(--color-brand))' }" aria-hidden="true" />
              <span class="flex min-w-0 flex-col">
                <span class="truncate text-[14px] font-normal">{{ ty.name }}</span>
                <span class="text-[12px] text-ink-muted">{{ durationFor(ty.id, practitionerId) }} min<template v-if="priceFor(ty.id, practitionerId)"> · {{ formatMoney(priceFor(ty.id, practitionerId)) }}</template><template v-if="ty.class_capacity"> · {{ t(`${ty.class_capacity} places`, `${ty.class_capacity} plazas`) }}</template></span>
              </span>
            </button>
          </div>
        </section>

        <div
          v-if="singleMarker"
          class="-mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-ctl border px-3 py-2 text-[12.5px]"
          :class="singleMarkerMismatch ? 'border-warning-border bg-warning-bg text-warning-text' : 'border-brand-tintBorder bg-brand-tint text-brand-text'"
          data-cy="create-marker"
          :data-mismatch="singleMarkerMismatch ? 'true' : undefined"
        >
          <CalendarVisitMarkerIcon :size="14" />
          <span class="font-normal">{{ t(`Visit ${singleMarker.visit_number} of the plan · ${visitMarkerLabel(singleMarker, t)}`, `Visita ${singleMarker.visit_number} del plan · ${visitMarkerLabel(singleMarker, t)}`) }}</span>
          <template v-if="singleMarkerMismatch">
            <span class="w-full">{{ t(`The plan books it as ${singleMarker.expected_type_name}.`, `El plan la reserva como ${singleMarker.expected_type_name}.`) }}</span>
            <button v-if="markerTypeBookable" type="button" class="font-normal underline hover:no-underline" data-cy="create-marker-fix" @click="chooseType(singleMarker.expected_appointment_type_id!)">
              {{ t(`Use ${singleMarker.expected_type_name}`, `Usar ${singleMarker.expected_type_name}`) }}
            </button>
          </template>
        </div>
        <p v-else-if="isSeries && bookingMarkers.length" class="-mt-3 flex items-start gap-2 rounded-ctl border border-brand-tintBorder bg-brand-tint px-3 py-2 text-[12.5px] text-brand-text" data-cy="create-series-markers">
          <CalendarVisitMarkerIcon :size="14" class="mt-0.5" />
          <span>{{ t(`Marked plan visits in this series: ${seriesMarkerLine}. Booked as the plan's type where it has one.`, `Visitas señaladas del plan en esta serie: ${seriesMarkerLine}. Se reservan con el tipo del plan si lo tiene.`) }}</span>
        </p>

        <!-- 3. With whom: working hours and bookings decide what is offered -->
        <section>
          <span class="mb-2 block text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Practitioner', 'Profesional') }}</span>
          <div role="radiogroup" :aria-label="t('Practitioner', 'Profesional')" class="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <button
              v-if="onDuty"
              type="button"
              role="radio"
              data-cy="create-on-duty"
              :aria-checked="practitionerId === ''"
              class="flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-ctl px-3 py-1.5 text-left text-ink-900"
              :class="practitionerId === '' ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface hover:border-line-controlHover'"
              @click="choosePractitioner('')"
            >
              <span class="text-[14px] font-normal">{{ t('Whoever is on duty', 'Quien esté de turno') }}</span>
              <span v-if="dutyAnswer" class="text-[12px]" :class="dutyAnswer.ok ? 'text-ink-muted' : 'text-warning-text'" data-cy="create-on-duty-places">{{ dutyAnswer.note }}</span>
            </button>
            <button
              v-for="p in practitionerCards"
              :key="p.id"
              type="button"
              role="radio"
              data-cy="create-practitioner"
              :aria-checked="practitionerId === p.id"
              class="flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-ctl px-3 py-1.5 text-left"
              :class="
                practitionerId === p.id
                  ? 'border-[1.5px] border-brand bg-brand-tint text-ink-900'
                  : 'border border-line-control bg-surface text-ink-900 hover:border-line-controlHover'
              "
              @click="choosePractitioner(p.id)"
            >
              <span class="text-[14px] font-normal">{{ p.name }}</span>
              <span class="text-[12px]" :class="p.off ? 'font-semibold text-warning-text' : 'font-semibold text-success-text'" :data-cy="p.off ? 'create-practitioner-off-hours' : undefined">{{ p.note }}</span>
            </button>
            <!-- Somebody always gives a group session. -->
            <button
              v-if="!isGroup && !onDuty"
              type="button"
              role="radio"
              data-cy="create-practitioner"
              :aria-checked="practitionerId === '' && practitionerChosen"
              class="flex min-h-14 flex-col items-start justify-center rounded-ctl px-3 py-1.5 text-left text-[14px] font-normal"
              :class="practitionerId === '' && practitionerChosen ? 'border-[1.5px] border-brand bg-brand-tint text-ink-900' : 'border border-line-control bg-surface text-ink-muted hover:border-line-controlHover'"
              @click="choosePractitioner('')"
            >
              {{ t('No practitioner', 'Sin profesional') }}
            </button>
          </div>
        </section>

        <!-- 4. When: the answer to "can she come Thursday at six?" -->
        <section>
          <span class="mb-2 block text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t(`Time · ${duration} min`, `Hora · ${duration} min`) }}</span>
          <div class="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
            <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-600">{{ t('Date', 'Fecha') }}<input v-model="date" type="date" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[13.5px] text-ink-700" /></label>
            <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-600">{{ t('Time', 'Hora') }}<input v-model="time" type="time" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[13.5px] text-ink-700" /></label>
            <label class="col-span-2 flex flex-col gap-1 text-[12px] font-normal text-ink-600 min-[420px]:col-span-1">{{ t('Room', 'Sala') }}
              <select v-model="roomId" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[13.5px] text-ink-700">
                <option value="">{{ t('No room', 'Sin sala') }}</option>
                <option v-for="r in rooms" :key="r.id" :value="r.id">{{ r.name }}</option>
              </select>
            </label>
          </div>

          <CalendarGroupSessionFields v-if="isGroup" v-model:places="groupPlaces" v-model:weeks="groupWeeks" :existing="groupSession" :left="groupPlacesLeft" :starts-at="startsAt" :week-count="groupWeekCount" />

          <!-- A session already on has said its time is fine; the rest is for a new booking. -->
          <template v-if="!groupSession">
          <!-- Free of bookings but outside the practitioner's hours (a closed day, an
               early start): not "free", and booking will ask before it goes ahead. -->
          <div v-if="validTime && !clash && outOfHours" class="mt-3 flex items-start gap-2 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[13px]" data-cy="create-off-hours">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" class="mt-0.5 shrink-0 text-warning-accent" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" /></svg>
            <span><strong class="text-warning-text">{{ t(`${practitionerFirst} is not working ${formatTime(startsAt)}–${formatTime(endsAt)}`, `${practitionerFirst} no trabaja de ${formatTime(startsAt)} a ${formatTime(endsAt)}`) }}</strong><span class="text-ink-700">{{ t('. You can still book it: you will be asked first.', '. Puedes reservarla igualmente: te lo preguntaremos antes.') }}</span></span>
          </div>
          <div v-else-if="validTime && !clash && dutyAnswer && !dutyAnswer.ok" class="mt-3 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[13px]" data-cy="create-duty-full">
            <strong class="text-warning-text">{{ dutyAnswer.note }}</strong><span class="text-ink-700">{{ t('. You can still book it.', '. Puedes reservarla igualmente.') }}</span>
          </div>
          <div v-else-if="validTime && !clash" class="mt-3 flex items-center gap-2 rounded-ctl border border-success-border bg-success-bg px-3 py-2.5 text-[13px]" data-cy="create-free">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-success-accent" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
            <span><strong class="text-success-text">{{ t(`${formatTime(startsAt)}–${formatTime(endsAt)} is free`, `${formatTime(startsAt)}–${formatTime(endsAt)} está libre`) }}</strong><span class="text-ink-500"><template v-if="roomLabel">{{ t(` in ${roomLabel}`, ` en ${roomLabel}`) }}</template><template v-if="practitionerFirst">{{ t(` with ${practitionerFirst}`, ` con ${practitionerFirst}`) }}</template></span></span>
          </div>
          <div v-else-if="clash" class="mt-3 flex flex-col gap-1.5 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[13px]" data-cy="create-clash">
            <span class="flex items-start gap-2">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" class="mt-0.5 shrink-0 text-warning-accent" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" /></svg>
              <span v-if="clash.closure !== null" data-cy="create-closed"><strong class="text-warning-text">{{ t('The clinic is closed then', 'La clínica está cerrada') }}</strong><span class="text-ink-700"><template v-if="clash.closure">{{ ` (${clash.closure})` }}</template>{{ t('. You can still book it, then change the calendar.', '. Puedes reservarla igualmente y cambiar el calendario después.') }}</span></span>
              <span v-else><strong class="text-warning-text">{{ t(`${formatTime(startsAt)}–${formatTime(endsAt)} doesn’t fit`, `${formatTime(startsAt)}–${formatTime(endsAt)} no cabe`) }}</strong><span class="text-ink-700">{{ t(`: ${clash.who} has ${clash.label} at ${clash.at}. Pick another time.`, `: ${clash.who} tiene ${clash.label} a las ${clash.at}. Elige otro hueco.`) }}</span></span>
            </span>
            <label class="flex min-h-9 touch:min-h-11 items-center gap-2 pl-6 text-[12.5px] text-ink-700">
              <input v-model="allowDoubleBooking" type="checkbox" class="h-4 w-4 accent-brand" data-cy="create-double-book" />
              {{ t('Book it anyway', 'Reservar igualmente') }}
            </label>
          </div>

          <template v-if="alternatives.length">
            <span class="mt-3 block text-[12px] text-ink-muted">{{ t(`Other free times for ${selectedAppointmentType?.name ?? 'this appointment'}`, `Otros huecos para ${selectedAppointmentType?.name ?? 'esta cita'}`) }}<template v-if="practitionerFirst">{{ t(` with ${practitionerFirst}`, ` con ${practitionerFirst}`) }}</template></span>
            <div class="mt-1.5 grid grid-cols-3 gap-2" data-cy="create-alternatives">
              <button v-for="a in alternatives" :key="a.getTime()" type="button" class="flex min-h-9 touch:min-h-11 flex-col items-start justify-center rounded-ctl border border-line-control bg-surface px-2.5 py-1 text-left hover:border-brand" @click="pickAlternative(a)">
                <span class="text-[11.5px] text-ink-muted">{{ altDayLabel(a) }}</span>
                <strong class="tabular-nums text-[13.5px] font-normal text-ink-900">{{ formatTime(a) }}</strong>
              </button>
            </div>
          </template>
          </template>
        </section>

        <details class="rounded-card border border-line" data-cy="create-more">
          <summary class="flex min-h-9 touch:min-h-11 cursor-pointer items-center px-3.5 text-[13.5px] font-semibold text-ink-700">{{ t('More options', 'Más opciones') }}</summary>
          <div class="space-y-4 border-t border-line-divider px-3.5 py-3">
            <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-600">{{ t('Note (optional)', 'Nota (opcional)') }}
              <textarea v-model="note" rows="2" :placeholder="t('Any additional notes…', 'Notas adicionales…')" class="rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
            </label>
            <template v-if="!isGroup">
            <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-600">{{ t('Repeat', 'Repetir') }}
              <select v-model="repeat" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700">
                <option value="none">{{ t('Does not repeat', 'No se repite') }}</option>
                <option value="daily">{{ t('Daily (8 occurrences)', 'Diariamente (8 repeticiones)') }}</option>
                <option value="weekly">{{ t('Weekly (8 occurrences)', 'Semanalmente (8 repeticiones)') }}</option>
                <option value="monthly">{{ t('Monthly (8 occurrences)', 'Mensualmente (8 repeticiones)') }}</option>
                <option v-if="carePlan && carePlanRemaining > 0" value="care_plan">
                  {{ carePlanOptionLabel }}
                </option>
              </select>
            </label>
            <p v-if="repeat === 'care_plan' && carePlan" class="text-[12px] text-ink-muted2">
              {{ t(`Books ${Math.min(carePlanRemaining, 26)} appointments from “${carePlan.name}”, ${carePlanFrequencyLabel}, starting at the date and time above.`, `Reserva ${Math.min(carePlanRemaining, 26)} citas de «${carePlan.name}», ${carePlanFrequencyLabel}, empezando en la fecha y hora de arriba.`) }}
            </p>
            <div class="flex items-center justify-between">
              <span class="text-[12.5px] font-normal text-ink-600">{{ t('Collect payment now', 'Cobrar ahora') }}</span>
              <button type="button" role="switch" :aria-checked="collectPayment" :aria-label="t('Collect payment now', 'Cobrar ahora')" data-cy="create-collect-payment" class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors" :class="collectPayment ? 'bg-brand' : 'bg-toggle-off'" @click="collectPayment = !collectPayment">
                <span class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform" :class="collectPayment ? 'translate-x-[18px]' : 'translate-x-0.5'" />
              </button>
            </div>
            <div v-if="collectPayment" class="grid grid-cols-2 gap-3">
              <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-600">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}<input v-model="paymentAmount" type="number" min="0" step="0.01" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13px] text-ink-700" /></label>
              <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-600">{{ t('Method', 'Método') }}
                <select v-model="paymentMethod" data-cy="create-payment-method" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700">
                  <option value="cash">{{ t('Cash', 'Efectivo') }}</option>
                  <option value="card">{{ t('Card', 'Tarjeta') }}</option>
                  <option v-if="canSpendCredit" value="credit">{{ t('Credit on account', 'Crédito en cuenta') }} ({{ formatMoney(bookingSpendableCreditCents) }})</option>
                </select>
              </label>
            </div>
            </template>
            <button type="button" class="text-[12.5px] font-normal text-brand-text" @click="activeTab = 'availability'">{{ t('Block this time instead…', 'Bloquear este horario en su lugar…') }}</button>
          </div>
        </details>

      </div>

      <div class="create-footer flex shrink-0 flex-col gap-3 border-t border-line bg-surface px-5 py-3 sm:px-6">
        <div v-if="!isGroup || hasPatient" class="flex flex-col">
          <label class="flex min-h-9 touch:min-h-11 items-center gap-2 text-[13px] text-ink-700">
            <input v-model="sendConfirmation" type="checkbox" class="h-4 w-4 accent-brand" data-cy="create-send-confirmation" />
            {{ t('Send WhatsApp confirmation', 'Enviar confirmación por WhatsApp') }}
          </label>
          <!-- What else the box decides: the clinic's own "booked" automations go with it, ticked or not. -->
          <p v-if="bookedAutomationList" class="pl-6 text-[12.5px] leading-snug text-ink-muted" data-cy="create-booked-automations">
            {{ sendConfirmation ? t(`Also sent: ${bookedAutomationList}`, `También se envía: ${bookedAutomationList}`) : t(`Not sent either: ${bookedAutomationList}`, `Tampoco se enviará: ${bookedAutomationList}`) }}
          </p>
        </div>
        <label v-if="typeDeposit && !isGroup && !collectPayment && repeat === 'none'" class="flex min-h-9 touch:min-h-11 items-center gap-2 text-[13px] text-ink-700">
          <input v-model="askDeposit" type="checkbox" class="h-4 w-4 accent-brand" data-cy="create-ask-deposit" />
          <span>
            {{ t(`Ask for the ${formatMoney(typeDeposit.amountCents)} deposit by WhatsApp`, `Pedir el depósito de ${formatMoney(typeDeposit.amountCents)} por WhatsApp`) }}
            <span v-if="typeDeposit.hoursToPay" class="text-ink-muted">· {{ t(`released if unpaid in ${typeDeposit.hoursToPay} h`, `se libera si no se paga en ${typeDeposit.hoursToPay} h`) }}</span>
          </span>
        </label>
        <!-- Here rather than at the end of the scrolling body, where a failed
        booking's message sat under this footer and out of sight. -->
        <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="create-error">{{ error }}</p>
        <!-- In the footer, beside the button it answers for: the body scrolls
        and the Repeat field that caused this is folded away under More
        options. -->
        <CalendarSeriesConflicts v-if="pendingSeries" :problems="pendingSeries.problems" :total="pendingSeries.starts.length" @skip="resolveSeries('skip')" @all="resolveSeries('all')" @back="pendingSeries = null" />
        <button
          v-else
          type="submit"
          data-cy="create-submit"
          :disabled="!canBook"
          class="h-[52px] rounded-ctl text-[15px] font-semibold"
          :class="canBook ? 'bg-brand text-brand-on hover:bg-brand-hover' : 'cursor-not-allowed bg-chip-bg text-ink-muted'"
        >
          {{ cta }}
        </button>
      </div>
    </form>

    <UiConfirmDialog
      v-if="outOfHoursAsk"
      :title="t('Outside working hours', 'Fuera del horario de atención')"
      :confirm-label="t('Book anyway', 'Reservar igualmente')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="bookOutOfHours"
      @cancel="outOfHoursAsk = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('This appointment falls outside working hours. Book it anyway?', 'Esta cita está fuera del horario de atención. ¿Reservarla de todos modos?') }}</p>
    </UiConfirmDialog>
  </div>
</template>

<style scoped>
.create-panel {
  animation: create-in 160ms ease-out;
}
@keyframes create-in {
  from {
    transform: translateX(24px);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}
.create-footer {
  padding-bottom: max(0.75rem, env(safe-area-inset-bottom));
}
</style>
