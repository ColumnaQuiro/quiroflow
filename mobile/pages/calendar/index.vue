<script setup lang="ts">
// Kept alive between tabs: back from the Inbox, the agenda is on the same
// day and view, scrolled where it was (useKeptAlive). Named, because the
// keep-alive matches pages by name and every index.vue is called "index".
defineOptions({ name: 'StaffCalendarPage' })
definePageMeta({ layout: 'practitioner', keepalive: true })

// The agenda: the day as a timeline, read in the CLINIC's time zone.
//
// - Whose diary, as the web's practitioner tabs: "Toda la clínica", one tab
//   per practitioner, "Sin profesional". One column on iPhone; visits that
//   overlap sit side by side.
// - "Semana": a column per day (the scope's visits, overlaps side by side,
//   hold and drag as in the day), on iPad and on iPhone alike. On an iPhone
//   the columns are narrow, so the tiles fall back to the short name; days
//   nobody works are left out to give the rest room. Tapping a day's head
//   opens that day. Tapping the date opens a picker to jump to any day.
// - "3 días" (iPhone): the day and the two after it as columns, wide enough
//   for the full tile; the arrows step three days.
// - iPad: a column per practitioner (the canvas's AppIpadAgenda), and at
//   landscape width the selected visit on the right with Mover / Cancelar.
// - Hold a free slot, or "+", to book (NewVisitSheet -> BookVisitSheet: the
//   same free times and clash check as "Book the next visit"). Hold a visit
//   and drag it to move it (iPhone and iPad; near the top or bottom edge the
//   day scrolls along); letting go opens the move sheet at the new time,
//   which re-checks clashes and logs the reschedule as the web does.
// - A read-only calendar (calendar_read_only) sees all of it and changes
//   nothing; someone who sees only their own diary gets only their column.
//
// calendar/index.vue, not calendar.vue: as calendar.vue this was the PARENT
// of calendar/[id].vue, and with no <NuxtPage /> in it the child never
// rendered.
import type { BusinessHours } from '../../../utils/businessHours'
import { appointmentStage, isUnconfirmedStage, isUnprocessedVisit } from '../../../utils/appointmentStage'
import { CALENDAR_SIZE_SCALE, defaultCalendarView, loadCalendarView, saveCalendarView } from '../../../utils/calendarView'
import { practitionerBadgeLabels, shortPatientName } from '../../../utils/appointmentBlock'
import { gridLinearTops, gridMinuteAt, gridRowsPerHour, gridStackRows, gridStretchedTops, gridYAt, type HourTops } from '../../../utils/calendarRows'
import type { BlockView, PractitionerBadgeView } from '../../../components/calendar/AppointmentBlock.vue'

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

interface Appointment {
  id: string
  patient_id: string
  clinic_id: string | null
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  // The rest of what the web calendar reads a visit's stage from
  // (utils/appointmentStage): confirmed, in session, at checkout.
  confirmation_status: string | null
  source: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  practitioner_id: string | null
  room_id: string | null
  appointment_type_id: string | null
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string; color: string | null } | null
  /** A place in a group class: drawn as part of its class's one tile. */
  class_session_id?: string | null
  /** Set only on a class's tile: the session, and how full it is. */
  _class?: { sessionId: string; taken: number; capacity: number }
}
interface ClassSession { id: string; starts_at: string; ends_at: string; practitioner_id: string; room_id: string | null; appointment_type_id: string; capacity: number; appointment_types: { name: string; color: string | null } | null }
interface Block { id: string; starts_at: string; ends_at: string; practitioner_id: string | null; room_id: string | null; note: string | null }
interface Practitioner { id: string; full_name: string; color: string | null; business_hours: BusinessHours | null }

const supabase = useSupabaseClient()
const route = useRoute()
const t = useT()
const locale = computed(() => t('en-GB', 'es-ES'))
const { context, loading: contextLoading, restricted, ownDiaryOnly, can } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const readOnly = computed(() => restricted('calendar_read_only'))

// This phone's own view of the agenda (the gear, CalendarSettingsSheet): how
// big a visit is drawn. The same setting and storage key as the web calendar
// (utils/calendarView); only the size applies here.
const calendarView = reactive(defaultCalendarView())
onMounted(() => Object.assign(calendarView, loadCalendarView()))
watch(() => calendarView.size, () => saveCalendarView({ size: calendarView.size, avisos: { ...calendarView.avisos }, openOn: calendarView.openOn }))
const settingsOpen = ref(false)

const today = () => clinicDateOf(new Date(), tz.value)
const day = ref(typeof route.query.day === 'string' ? route.query.day : '')
watch(tz, () => { if (!day.value) day.value = today() }, { immediate: true })
// Read against the ticking clock below, so an agenda left open past midnight
// stops calling yesterday "today" (no Today button, the now-line on it).
const todayDate = computed(() => clinicDateOf(now.value, tz.value))
const isToday = computed(() => day.value === todayDate.value)

// -- Day, three days or week ------------------------------------------------------
// Remembered on the device: someone who plans by the week keeps seeing it.
// Three days is the phone's: the day and the two after it as columns, to
// scan for gaps the week list cannot show. An iPad has room for the week's
// columns and the practitioners', so it offers day and week only.
const VIEW_KEY = 'quiroflow_agenda_view'
const view = ref<'day' | 'three' | 'week'>('day')
onMounted(() => {
  try {
    const saved = localStorage.getItem(VIEW_KEY)
    if (saved === 'week' || saved === 'three') view.value = saved
  } catch {}
})
watch(view, (v) => {
  selectedId.value = null
  try {
    localStorage.setItem(VIEW_KEY, v)
  } catch {}
})
// Visits at the same time side by side, or one under the other with the
// hour growing to fit (utils/calendarRows), as on the web calendar. For an
// open treatment room: ten visits at 09:00 side by side on a phone are ten
// slivers with no name in them. Remembered on the device.
const STACK_KEY = 'quiroflow_agenda_stack'
const rowsMode = ref(false)
onMounted(() => {
  try {
    rowsMode.value = localStorage.getItem(STACK_KEY) === 'rows'
  } catch {}
})
watch(rowsMode, (v) => {
  try {
    localStorage.setItem(STACK_KEY, v ? 'rows' : 'columns')
  } catch {}
})
const isWeek = computed(() => view.value === 'week')
const isThree = computed(() => view.value === 'three' && !wide.value)
// Columns by date rather than by practitioner.
const multiDay = computed(() => isWeek.value || isThree.value)
// The week on an iPhone: up to seven columns of ~50px, so the gutter, the
// column heads and the tiles' margins are trimmed to leave the visits room.
const narrowWeek = computed(() => isWeek.value && !wide.value)
const dayHeadWeekday = (date: string) => capital(fmt(date, { weekday: 'short' })).replace('.', '')
const dayHeadNumber = (date: string) => fmt(date, { day: 'numeric' })
// Space either side of a tile in its column (px).
const tileInset = computed(() => (narrowWeek.value ? 2 : 4))
// Monday to Sunday around the day being looked at.
const weekStart = computed(() => {
  const dow = new Date(`${day.value}T00:00:00Z`).getUTCDay()
  return addDaysToDate(day.value, -((dow + 6) % 7))
})
const weekDates = computed(() => Array.from({ length: 7 }, (_, i) => addDaysToDate(weekStart.value, i)))
// Every date on screen.
const spanDates = computed(() => (isWeek.value ? weekDates.value : isThree.value ? [0, 1, 2].map((i) => addDaysToDate(day.value, i)) : [day.value]))
const shownToday = computed(() => (multiDay.value ? spanDates.value.includes(todayDate.value) : isToday.value))

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const fmt = (date: string, o: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00Z`).toLocaleDateString(locale.value, { ...o, timeZone: 'UTC' })
const title = computed(() => {
  if (!multiDay.value) return capital(shortDayLabel(new Date(`${day.value}T12:00:00Z`), locale.value, 'UTC'))
  const dates = spanDates.value
  const first = dates[0]
  const last = dates[dates.length - 1]
  const sameMonth = first.slice(0, 7) === last.slice(0, 7)
  return `${sameMonth ? fmt(first, { day: 'numeric' }) : fmt(first, { day: 'numeric', month: 'short' })} – ${fmt(last, { day: 'numeric', month: 'short' })}`
})
const dayHead = (date: string) => capital(fmt(date, { weekday: 'short', day: 'numeric' }))

// Tapping the date opens the device's own date picker.
const datePicker = ref<HTMLInputElement | null>(null)
function openPicker() {
  try {
    datePicker.value?.showPicker()
  } catch {}
}
function jumpTo(e: Event) {
  const v = (e.target as HTMLInputElement).value
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    day.value = v
    selectedId.value = null
  }
}
function openDay(date: string) {
  day.value = date
  view.value = 'day'
}

// -- Width: columns from iPad portrait, the side panel from landscape --------
const wide = ref(false)
const viewOptions = computed(() => (wide.value ? (['day', 'week'] as const) : (['day', 'three', 'week'] as const)))
// Three days remembered from the phone reads as the day on an iPad.
const activeView = computed(() => (view.value === 'three' && wide.value ? 'day' : view.value))
const panelWide = ref(false)
onMounted(() => {
  const md = window.matchMedia('(min-width: 768px)')
  const lg = window.matchMedia('(min-width: 1024px)')
  const sync = () => {
    wide.value = md.matches
    panelWide.value = lg.matches
  }
  sync()
  md.addEventListener('change', sync)
  lg.addEventListener('change', sync)
  onBeforeUnmount(() => {
    md.removeEventListener('change', sync)
    lg.removeEventListener('change', sync)
  })
})

// -- Data ---------------------------------------------------------------------
const appointments = ref<Appointment[]>([])
const blocks = ref<Block[]>([])
const practitioners = ref<Practitioner[]>([])
const clinicHours = ref<BusinessHours | null>(null)
const loading = ref(true)
const loadError = ref('')

const amPractitioner = computed(() => !!context.value && practitioners.value.some((p) => p.id === context.value!.teamMemberId))
// Whose diary is open, as the web calendar's practitioner tabs: everyone, one
// practitioner, or the visits with none. Remembered on this device; until
// something is chosen, a practitioner opens on their own diary and anyone
// else on the whole clinic. Someone who sees only their own diary gets no tabs.
const ALL_PRACTITIONERS = '__all'
const UNASSIGNED_PRACTITIONER = '__unassigned'
const WHO_KEY = 'quiroflow_agenda_practitioner'
const chosenWho = ref<string | null>(null)
onMounted(() => {
  try {
    chosenWho.value = localStorage.getItem(WHO_KEY)
  } catch {}
})
function setWho(v: string) {
  chosenWho.value = v
  selectedId.value = null
  try {
    localStorage.setItem(WHO_KEY, v)
  } catch {}
}
const who = computed(() => {
  const me = context.value?.teamMemberId ?? null
  if (ownDiaryOnly.value) return me ?? ALL_PRACTITIONERS
  const c = chosenWho.value
  // A practitioner since removed from this clinic falls back like a first visit.
  if (c === ALL_PRACTITIONERS || c === UNASSIGNED_PRACTITIONER || (c && practitioners.value.some((p) => p.id === c))) return c
  return amPractitioner.value ? me! : ALL_PRACTITIONERS
})
const showWhoTabs = computed(() => !ownDiaryOnly.value && practitioners.value.length > 0)
// The open tab in view: on a phone the row scrolls, and your own may be fourth.
const whoTabs = ref<HTMLElement | null>(null)
watch([who, showWhoTabs], async () => {
  await nextTick()
  whoTabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}, { immediate: true })
const inWho = (a: { practitioner_id: string | null }) =>
  who.value === ALL_PRACTITIONERS || (who.value === UNASSIGNED_PRACTITIONER ? a.practitioner_id === null : a.practitioner_id === who.value)
// The home-screen widget's "Pacientes hoy" and the front desk's widget open
// today's whole clinic (?scope=clinic). The page is kept alive, so a later tap
// arrives as a new `w` rather than as a fresh page.
watch(() => [route.query.scope, route.query.w], () => {
  if (route.query.scope !== 'clinic') return
  chosenWho.value = ALL_PRACTITIONERS
  day.value = today()
}, { immediate: true })

let loadRun = 0
// The team, their clinic links and the clinic's hours are read once per
// clinic; the minute-by-minute refresh only asks for the day's visits and
// blocks, which are what change.
let staticFor: string | null = null
async function load(quiet = false) {
  if (!context.value?.clinicId || !day.value) {
    loading.value = !!contextLoading.value
    return
  }
  const run = ++loadRun
  if (!quiet) loading.value = true
  loadError.value = ''
  const dates = spanDates.value
  const from = startOfLocalDate(dates[0], tz.value).toISOString()
  const to = startOfLocalDate(nextDate(dates[dates.length - 1]), tz.value).toISOString()
  const clinicId = context.value.clinicId
  const needStatic = !quiet || staticFor !== clinicId
  const none = Promise.resolve({ data: null, error: null })
  const [ap, bl, pr, links, cl, cs, dh] = await Promise.all([
    supabase
      .from('appointments')
      .select('id, patient_id, clinic_id, starts_at, ends_at, status, checked_in_at, confirmation_status, source, flow_with_practitioner_at, flow_checkout_at, practitioner_id, room_id, appointment_type_id, class_session_id, patients(first_name, last_name), appointment_types(name, color)')
      .eq('clinic_id', clinicId)
      .neq('status', 'cancelled')
      // Deleted on the web calendar: status stays 'booked', only deleted_at is set.
      .is('deleted_at', null)
      .lt('starts_at', to)
      .gt('ends_at', from)
      .order('starts_at'),
    supabase.from('availability_blocks').select('id, starts_at, ends_at, practitioner_id, room_id, note').eq('clinic_id', clinicId).lt('starts_at', to).gt('ends_at', from),
    needStatic ? supabase.from('team_members').select('id, full_name, color, business_hours').is('deleted_at', null).eq('is_practitioner', true).order('full_name') : none,
    // Every location's links, not only this clinic's: the week somebody works
    // at their OTHER location is what takes that time out of this one.
    needStatic ? supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours') : none,
    needStatic ? supabase.from('clinics').select('business_hours').eq('id', clinicId).maybeSingle() : none,
    // Group classes on in the range, drawn as one tile each (shownAppointments).
    supabase.from('class_sessions').select('id, starts_at, ends_at, practitioner_id, room_id, appointment_type_id, capacity, appointment_types(name, color)').eq('clinic_id', clinicId).is('cancelled_at', null).lt('starts_at', to).gt('ends_at', from),
    // One-off days around today (shift_days): an extra Friday is a working
    // day, as on the web calendar. If it fails, their usual week.
    needStatic ? supabase.from('shift_days').select('team_member_id, day, ranges').gte('day', new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10)) : none,
  ])
  if (run !== loadRun) return
  const failed = [ap, bl, pr, links, cl, cs].find((r) => r.error)
  if (failed) {
    // A failed read keeps what is on screen; a quiet refresh says nothing.
    if (!quiet) loadError.value = failed.error!.message
    loading.value = false
    return
  }
  appointments.value = (ap.data as unknown as Appointment[] | null) ?? []
  void loadCharged(run)
  if (!multiDay.value) void loadWeekCounts(run, clinicId)
  classSessions.value = (cs.data as unknown as ClassSession[] | null) ?? []
  blocks.value = (bl.data as Block[] | null) ?? []
  if (needStatic) {
    const allLinks = (links.data as { team_member_id: string; clinic_id: string; business_hours: BusinessHours | null }[] | null) ?? []
    const linked = new Set(allLinks.filter((l) => l.clinic_id === clinicId).map((l) => l.team_member_id))
    const everyone = (pr.data as Practitioner[] | null) ?? []
    const hours = ((cl.data as { business_hours: BusinessHours | null } | null)?.business_hours ?? null)
    // Each with the hours they work at the clinic on screen (practitionerHoursAt),
    // as the web calendar: the day's reach reads business_hours off this list.
    const days = (dh.data as { team_member_id: string; day: string; ranges: [string, string][] }[] | null) ?? []
    practitioners.value = (linked.size ? everyone.filter((p) => linked.has(p.id)) : everyone).map((p) => ({
      ...p,
      business_hours: withDayHours(
        practitionerHoursAt(clinicId, hours, p.business_hours, allLinks.filter((l) => l.team_member_id === p.id)),
        days.filter((d) => d.team_member_id === p.id),
      ),
    }))
    clinicHours.value = hours
    staticFor = clinicId
  }
  loading.value = false
}
// How each ended visit was paid, for "Sin procesar" (utils/appointmentStage
// isUnprocessedVisit): a visit is processed once it is completed with a bono
// session or a receipt that stands. Read after the visits, quietly: a failed
// read leaves the counter at what it was.
const { fetchVisitPayments } = useVisitPayments()
const chargedById = ref<Record<string, boolean>>({})
async function loadCharged(run: number) {
  const ended = appointments.value.filter((a) => !a.class_session_id && new Date(a.ends_at).getTime() <= Date.now())
  try {
    const payments = await fetchVisitPayments(ended.map((a) => a.id))
    if (run !== loadRun) return
    chargedById.value = Object.fromEntries(ended.map((a) => [a.id, (payments[a.id]?.kind ?? 'none') !== 'none' && payments[a.id]?.kind !== 'void']))
  } catch {}
}
// The week strip's dots: how many visits each day of the week has, for the
// diary on screen. One light read of start times; the day's own visits are the
// full read above.
const weekCountRows = ref<{ starts_at: string; practitioner_id: string | null }[]>([])
async function loadWeekCounts(run: number, clinicId: string) {
  const from = startOfLocalDate(weekDates.value[0], tz.value).toISOString()
  const to = startOfLocalDate(nextDate(weekDates.value[6]), tz.value).toISOString()
  const { data, error } = await supabase.from('appointments').select('starts_at, practitioner_id').eq('clinic_id', clinicId).neq('status', 'cancelled').is('deleted_at', null).is('class_session_id', null).gte('starts_at', from).lt('starts_at', to)
  if (run !== loadRun || error) return
  weekCountRows.value = (data as { starts_at: string; practitioner_id: string | null }[] | null) ?? []
}
const weekStrip = computed(() => {
  const counts = new Map<string, number>()
  for (const r of weekCountRows.value) if (inWho(r)) counts.set(dateOfIso(r.starts_at), (counts.get(dateOfIso(r.starts_at)) ?? 0) + 1)
  return weekDates.value.map((date) => ({ date, weekday: dayHeadWeekday(date), number: dayHeadNumber(date), count: counts.get(date) ?? 0 }))
})

// The day's counters, as the web calendar's footer: who is in the clinic, who
// is to pay, what is still unprocessed, who has not confirmed. Each is a
// filter: the rest of the day dims, and "Sin procesar" also lists them.
type CounterKey = 'inClinic' | 'checkout' | 'unprocessed' | 'unconfirmed'
const counterFilter = ref<CounterKey | null>(null)
const dayVisits = computed(() => appointments.value.filter((a) => !a.class_session_id && inWho(a) && spanDates.value.includes(dateOfIso(a.starts_at))))
const unprocessedOf = (a: Appointment) => a.id in chargedById.value && isUnprocessedVisit(stageOf(a), a.ends_at, chargedById.value[a.id], now.value)
function matchesCounter(k: CounterKey, a: Appointment): boolean {
  const s = stageOf(a)
  if (k === 'inClinic') return s === 'arrived' || s === 'withp' || s === 'checkout'
  if (k === 'checkout') return s === 'checkout'
  if (k === 'unprocessed') return unprocessedOf(a)
  return isUnconfirmedStage(s)
}
const counters = computed(() =>
  ([
    { key: 'inClinic', label: t('In the clinic', 'En clínica') },
    { key: 'checkout', label: t('To pay', 'Por cobrar') },
    { key: 'unprocessed', label: t('Unprocessed', 'Sin procesar') },
    { key: 'unconfirmed', label: t('Not confirmed', 'Sin confirmar') },
  ] as { key: CounterKey; label: string }[]).map((c) => ({ ...c, n: dayVisits.value.filter((a) => matchesCounter(c.key, a)).length })),
)
const unprocessedList = computed(() => dayVisits.value.filter(unprocessedOf).sort((a, b) => a.starts_at.localeCompare(b.starts_at)))
const dimOf = (a: Appointment) => !!counterFilter.value && !a._class && !matchesCounter(counterFilter.value, a)
const ringOf = (a: Appointment) => counterFilter.value === 'unprocessed' && !a._class && unprocessedOf(a)
function toggleCounter(k: CounterKey) {
  counterFilter.value = counterFilter.value === k ? null : k
}
watch([day, view, who], () => (counterFilter.value = null))

// Tapping an hour in the time column books another visit at that time, even
// where the hour is taken: a held slot only books a free one, and a clinic
// that sees two patients at once in a room needs the second.
function onGutterTap(e: MouseEvent) {
  if (readOnly.value || multiDay.value) return
  const el = e.currentTarget as HTMLElement
  const m = minuteAtY(el, e.clientY)
  const only = columns.value.length === 1 ? columns.value[0] : null
  newVisit.value = { preferredStart: new Date(wallClockToUtc(day.value, hhmm(m), tz.value)).toISOString(), practitionerId: only ? columnPractitioner(only) : null, date: day.value }
}

// A day inside the week already shown needs no new read.
watch([() => context.value?.clinicId, () => (isWeek.value ? `w${weekStart.value}` : isThree.value ? `3${day.value}` : day.value)], () => load(), { immediate: true })

// Kept current while it is open: a booking at the desk or online shows up
// without leaving the tab.
let poll: ReturnType<typeof setInterval> | undefined
function onVisible() {
  if (document.visibilityState === 'visible' && active.value) load(true)
}
onMounted(() => {
  poll = setInterval(() => {
    if (active.value) load(true)
  }, 60000)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  clearInterval(poll)
  document.removeEventListener('visibilitychange', onVisible)
})

function shiftDay(n: number) {
  day.value = addDaysToDate(day.value, n * (isWeek.value ? 7 : isThree.value ? 3 : 1))
  selectedId.value = null
}

// -- Geometry -----------------------------------------------------------------
const HOUR = computed(() => Math.round((wide.value ? 72 : 64) * CALENDAR_SIZE_SCALE[calendarView.size]))
// Minutes from midnight on `date` (the day shown, or a week column's day).
const minuteOfDay = (iso: string | number, date = day.value) => {
  const at = new Date(iso)
  const d = clinicDateOf(at, tz.value)
  if (d < date) return 0
  if (d > date) return 24 * 60
  const { hour, minute } = wallClock(at, tz.value)
  return hour * 60 + minute
}
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
const dateOfIso = (iso: string) => clinicDateOf(new Date(iso), tz.value)
const windowsOn = (date: string) => {
  const key = weekdayKeyOf(date) as keyof BusinessHours
  // A one-off day (filed under the date by withDayHours) instead of the week's.
  return [...(clinicHours.value?.[key] ?? []), ...practitioners.value.flatMap((p) => dayHoursOn(p.business_hours, date) ?? p.business_hours?.[key] ?? [])] as [string, string][]
}
// From the earliest anyone opens to the latest anyone closes that day -- or
// any day of the week shown (8 to 20 when no hours are set), stretched to
// whatever is actually booked.
const range = computed(() => {
  const windows = spanDates.value.flatMap(windowsOn)
  let start = windows.length ? Math.min(...windows.map((w) => toMinutes(w[0]))) : 8 * 60
  let end = windows.length ? Math.max(...windows.map((w) => toMinutes(w[1]))) : 20 * 60
  for (const a of appointments.value) {
    const d = dateOfIso(a.starts_at)
    start = Math.min(start, minuteOfDay(a.starts_at, d))
    end = Math.max(end, minuteOfDay(a.ends_at, d))
  }
  return { start: Math.floor(start / 60) * 60, end: Math.min(24 * 60, Math.ceil(end / 60) * 60) }
})
const hours = computed(() => {
  const out: number[] = []
  for (let m = range.value.start; m < range.value.end; m += 60) out.push(m / 60)
  return out
})
// Where each hour of the range starts. Every hour HOUR tall, except in rows
// mode, where an hour grows to fit the most visits any column has starting
// in it. A dragged visit holds the scale still, so the hours do not move
// under the finger if a refresh lands mid-drag.
// One line each, under the block's compact threshold; a phone's day row
// stays a comfortable tap.
const ROW = computed(() => (multiDay.value ? 28 : 36))
let heldTops: HourTops | null = null
const tops = computed<HourTops>(() => {
  if (drag.value && heldTops) return heldTops
  const hourCount = (range.value.end - range.value.start) / 60
  if (!rowsMode.value) return gridLinearTops(hourCount, HOUR.value)
  const rows = new Array<number>(hourCount).fill(0)
  for (const { list, date } of Object.values(listsByColumn.value)) {
    gridRowsPerHour(list.map((a) => minuteOfDay(a.starts_at, date) - range.value.start), hourCount).forEach((n, h) => (rows[h] = Math.max(rows[h], n)))
  }
  return gridStretchedTops(HOUR.value, rows, ROW.value)
})
const totalHeight = computed(() => tops.value[tops.value.length - 1])
const yOf = (minute: number) => gridYAt(tops.value, minute - range.value.start)

// -- Columns ------------------------------------------------------------------
// A column is a practitioner's day, everyone's day, or (week) one day of the
// scope's diary.
interface Column { key: string; practitionerId: string | null; name: string; date: string }
/** One practitioner's tab is open (not everyone, not "no practitioner"). */
const scopePractitioner = computed(() => (who.value === ALL_PRACTITIONERS || who.value === UNASSIGNED_PRACTITIONER ? null : who.value))
// The week's days: the ones anyone works or anything is booked on, so a
// clinic closed at weekends gets five wider columns, not seven.
const weekColumnsDates = computed(() => {
  const busy = new Set(appointments.value.map((a) => dateOfIso(a.starts_at)))
  const open = weekDates.value.filter((d) => windowsOn(d).length || busy.has(d))
  return open.length ? open : weekDates.value.slice(0, 5)
})
const columns = computed<Column[]>(() => {
  if (isWeek.value) return weekColumnsDates.value.map((date) => ({ key: date, practitionerId: scopePractitioner.value, name: dayHead(date), date }))
  if (isThree.value) return spanDates.value.map((date) => ({ key: date, practitionerId: scopePractitioner.value, name: dayHead(date), date }))
  const one = scopePractitioner.value
  if (one) return [{ key: one, practitionerId: one, name: practitionerName(one) ?? context.value?.fullName ?? '', date: day.value }]
  if (who.value === UNASSIGNED_PRACTITIONER) return [{ key: UNASSIGNED_PRACTITIONER, practitionerId: null, name: t('No practitioner', 'Sin profesional'), date: day.value }]
  if (!wide.value || practitioners.value.length === 0) return [{ key: 'all', practitionerId: null, name: '', date: day.value }]
  return practitioners.value.map((p) => ({ key: p.id, practitionerId: p.id, name: p.full_name, date: day.value }))
})
const showColumnHeads = computed(() => columns.value.length > 1 || multiDay.value)

const MIN_TILE = 22
interface Placed { a: Appointment; top: number; height: number; lane: number; lanes: number }
// What the timeline draws: every visit, except that a group class's places
// are one tile for the class -- "Escuela de espalda · 6/8" -- opening the
// class's own screen (pages/class/[id].vue), as the web calendar does.
const classSessions = ref<ClassSession[]>([])
const shownAppointments = computed<Appointment[]>(() => {
  const taken = new Map<string, number>()
  for (const a of appointments.value) if (a.class_session_id) taken.set(a.class_session_id, (taken.get(a.class_session_id) ?? 0) + 1)
  return [
    ...appointments.value.filter((a) => !a.class_session_id),
    ...classSessions.value.map((c) => ({
      id: `class:${c.id}`,
      patient_id: '',
      clinic_id: null,
      starts_at: c.starts_at,
      ends_at: c.ends_at,
      status: 'booked',
      checked_in_at: null,
      confirmation_status: null,
      source: null,
      flow_with_practitioner_at: null,
      flow_checkout_at: null,
      practitioner_id: c.practitioner_id,
      room_id: c.room_id,
      appointment_type_id: c.appointment_type_id,
      patients: null,
      appointment_types: c.appointment_types,
      _class: { sessionId: c.id, taken: taken.get(c.id) ?? 0, capacity: c.capacity },
    })),
  ]
})
// A week-list row's first line: the patient, or the class and how full it is
// (never shortened by privacy mode -- it names nobody).
const tileLabel = (a: Appointment) => (a._class ? `${a.appointment_types?.name ?? t('Class', 'Clase')} · ${a._class.taken}/${a._class.capacity}` : shown(nameOf(a)))
// Rows mode: each visit full width, one row, stacked in the hour it starts in.
function stack(sorted: Appointment[], date: string): Placed[] {
  const rowTops = gridStackRows(sorted.map((a) => minuteOfDay(a.starts_at, date) - range.value.start), tops.value, ROW.value)
  return sorted.map((a, i) => ({ a, top: rowTops[i], height: ROW.value, lane: 0, lanes: 1 }))
}
function layout(list: Appointment[], date: string): Placed[] {
  const sorted = [...list].sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at))
  if (rowsMode.value) return stack(sorted, date)
  const out: Placed[] = []
  let cluster: Placed[] = []
  let clusterEnd = -1
  let laneEnds: number[] = []
  const flush = () => {
    const lanes = laneEnds.length || 1
    for (const p of cluster) p.lanes = lanes
    cluster = []
    laneEnds = []
  }
  // Lanes go by how tall a tile is DRAWN, not by the visit's minutes: a tile is
  // never shorter than MIN_TILE px, which on a phone is ~20 minutes, so three
  // back-to-back 15-minute visits shared a lane and each covered the next.
  const drawnMinutes = (MIN_TILE * 60) / HOUR.value
  for (const a of sorted) {
    const s = minuteOfDay(a.starts_at, date)
    const e = Math.max(s + 10, minuteOfDay(a.ends_at, date))
    const drawnEnd = Math.max(e, s + drawnMinutes)
    if (s >= clusterEnd) flush()
    let lane = laneEnds.findIndex((end) => end <= s)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(drawnEnd)
    } else laneEnds[lane] = drawnEnd
    clusterEnd = Math.max(clusterEnd, drawnEnd)
    const p: Placed = { a, top: yOf(s), height: Math.max(MIN_TILE, yOf(e) - yOf(s)), lane, lanes: 1 }
    cluster.push(p)
    out.push(p)
  }
  flush()
  return out
}
// What each column holds; rows mode's scale counts from it.
const listsByColumn = computed(() => {
  const map: Record<string, { list: Appointment[]; date: string }> = {}
  for (const c of columns.value) {
    const list = shownAppointments.value.filter((a) => inWho(a) && (!c.practitionerId || a.practitioner_id === c.practitionerId) && (!multiDay.value || dateOfIso(a.starts_at) === c.date))
    map[c.key] = { list, date: c.date }
  }
  return map
})
const placedByColumn = computed(() => {
  const map: Record<string, Placed[]> = {}
  for (const [key, { list, date }] of Object.entries(listsByColumn.value)) map[key] = layout(list, date)
  return map
})
// A practitioner's own blocks in their column; a whole-clinic closure in every
// column. A room's block closes the room, not a diary, so it is not drawn.
function blocksFor(c: Column) {
  return blocks.value
    .filter((b) => (b.practitioner_id === null && b.room_id === null) || (c.practitionerId !== null && b.practitioner_id === c.practitionerId))
    .map((b) => ({ b, s: minuteOfDay(b.starts_at, c.date), e: minuteOfDay(b.ends_at, c.date) }))
    // A block on another day of the week sits wholly before or after this one.
    .filter(({ s, e }) => e > s)
    .map(({ b, s, e }) => {
      return { b, top: yOf(Math.max(s, range.value.start)), height: Math.max(18, yOf(Math.min(e, range.value.end)) - yOf(Math.max(s, range.value.start))) }
    })
}

const now = ref(new Date())
let tick: ReturnType<typeof setInterval> | undefined
onMounted(() => { tick = setInterval(() => (now.value = new Date()), 30000) })
onBeforeUnmount(() => clearInterval(tick))
const nowTop = computed(() => {
  if (!shownToday.value) return null
  const m = minuteOfDay(now.value.toISOString(), todayDate.value)
  return m >= range.value.start && m <= range.value.end ? yOf(m) : null
})

// Scrolled to now (or the first visit) when a day opens.
const scroller = ref<HTMLElement | null>(null)
// While another tab is showing, the poll rests; coming back catches up.
const { active } = useKeptAlive({ scrollers: [scroller], onReturn: () => load(true) })
watch([loading, day, view], async ([l]) => {
  if (l) return
  await nextTick()
  const firsts = appointments.value.map((a) => minuteOfDay(a.starts_at, dateOfIso(a.starts_at)))
  const target = nowTop.value ?? (firsts.length ? yOf(Math.min(...firsts)) : 0)
  scroller.value?.scrollTo({ top: Math.max(0, target - 80) })
})

const timeLabel = (iso: string) => clinicTimeLabel(new Date(iso), tz.value)
const { privacy, togglePrivacy, shown } = usePrivacyMode()
const nameOf = (a: Appointment) => `${a.patients?.first_name ?? ''} ${a.patients?.last_name ?? ''}`.trim()
const practitionerName = (id: string | null) => practitioners.value.find((p) => p.id === id)?.full_name ?? null
// On the whole clinic each tile carries its practitioner's initials in their
// colour, and each tab carries the same badge, so the tab row is the legend,
// as on the web calendar. The initials are the shortest that tell this
// clinic's team apart: "L" unless two people start with L.
const badgeLabels = computed(() => practitionerBadgeLabels(practitioners.value))
function practitionerBadge(a: Appointment, c: Column): PractitionerBadgeView | null {
  // A practitioner's own column or tab, and the no-practitioner tab, already
  // say whose the visits are.
  if (c.practitionerId || who.value !== ALL_PRACTITIONERS) return null
  if (!a.practitioner_id) return { initials: '', color: null, name: null }
  const p = practitioners.value.find((x) => x.id === a.practitioner_id)
  // Someone no longer on the team: no badge, rather than a "?" that would
  // say nobody is down for it.
  if (!p) return null
  return { initials: badgeLabels.value.get(p.id) ?? '?', color: p.color || null, name: p.full_name }
}

// -- Selection (the side panel on a wide iPad) ---------------------------------
const selectedId = ref<string | null>(null)
const selected = computed(() => appointments.value.find((a) => a.id === selectedId.value) ?? null)
function open(a: Appointment) {
  if (suppressClick) {
    suppressClick = false
    return
  }
  if (a._class) navigateTo(`/class/${a._class.sessionId}`)
  else if (panelWide.value) selectedId.value = a.id
  else navigateTo(`/calendar/${a.id}`)
}
// Where each visit stands, as the web calendar's pill says it (AppStagePill).
// A class tile has no stage of its own: its places each have one.
const stageOf = (a: Appointment) => appointmentStage(a)
const arrivedAt = (a: Appointment) => (a.checked_in_at ? timeLabel(a.checked_in_at) : null)
// A visit's tile is the web calendar's own block (CalendarAppointmentBlock):
// the same border per stage, type tint, pill and what-fits ladder, so a
// one-line tile is centred and nothing hangs off its edge. Money, bonos, notes
// and forms are not loaded here, so those badges stay off.
function blockView(a: Appointment, c: Column): BlockView {
  return {
    id: a.id,
    name: shown(nameOf(a)),
    shortName: privacy.value ? shown(nameOf(a)) : shortPatientName(a.patients?.first_name, a.patients?.last_name),
    firstName: privacy.value ? undefined : a.patients?.first_name?.trim(),
    lastName: privacy.value ? undefined : a.patients?.last_name?.trim(),
    stage: stageOf(a),
    arrivedAt: arrivedAt(a),
    timeLabel: timeLabel(a.starts_at),
    typeName: a.appointment_types?.name ?? null,
    typeColor: a.appointment_types?.color ?? null,
    practitionerName: c.practitionerId ? null : (practitionerName(a.practitioner_id)?.split(/\s+/)[0] ?? null),
    practitioner: practitionerBadge(a, c),
    owesCents: 0,
    bono: null,
    hasNote: false,
    pendingForms: 0,
    movedCount: 0,
    noNext: false,
  }
}
// A class is changed as a whole, on the web; its tile does not drag.
const canChange = (a: Appointment) => !readOnly.value && a.status === 'booked' && !a._class

// -- Sheets --------------------------------------------------------------------
const newVisit = ref<{ preferredStart: string | null; practitionerId: string | null; date?: string } | null>(null)
const moveFor = ref<{ a: Appointment; preferredStart: string | null; practitionerId: string | null; date?: string } | null>(null)
const cancelFor = ref<Appointment | null>(null)
const blockAt = ref<{ time: string | null; practitionerId: string | null } | null>(null)
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string) {
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 3500)
}
function columnPractitioner(c: Column) {
  if (c.practitionerId || who.value === UNASSIGNED_PRACTITIONER) return c.practitionerId
  return amPractitioner.value ? context.value!.teamMemberId : null
}
function startNew() {
  newVisit.value = { preferredStart: null, practitionerId: scopePractitioner.value }
}
async function afterBooked(b: { appointmentId: string }, message: string) {
  newVisit.value = null
  moveFor.value = null
  await load(true)
  if (panelWide.value) selectedId.value = b.appointmentId
  say(message)
}
async function afterCancelled(message: string) {
  cancelFor.value = null
  selectedId.value = null
  await load(true)
  say(message)
}
async function afterBlocked() {
  blockAt.value = null
  await load(true)
  say(t('Time blocked.', 'Tiempo bloqueado.'))
}

// -- Holding a free slot, dragging a visit --------------------------------------
// A press held still for half a second; any movement first is a scroll.
const HOLD_MS = 450
const SNAP = 15
let holdTimer: ReturnType<typeof setTimeout> | undefined
let pressStart: { x: number; y: number } | null = null
let suppressClick = false
const ghost = ref<{ columnKey: string; top: number; height: number; label: string } | null>(null)

function minuteAtY(column: HTMLElement, clientY: number) {
  const rect = column.getBoundingClientRect()
  const m = range.value.start + gridMinuteAt(tops.value, clientY - rect.top)
  return Math.max(range.value.start, Math.min(range.value.end - SNAP, Math.floor(m / SNAP) * SNAP))
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

function cancelHold() {
  clearTimeout(holdTimer)
  pressStart = null
}
function onSlotDown(e: PointerEvent, c: Column) {
  if (readOnly.value || (e.target as HTMLElement).closest('[data-appt],[data-block]')) return
  const column = e.currentTarget as HTMLElement
  pressStart = { x: e.clientX, y: e.clientY }
  const y = e.clientY
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => {
    pressStart = null
    const m = minuteAtY(column, y)
    ghost.value = { columnKey: c.key, top: yOf(m), height: yOf(m + 30) - yOf(m), label: hhmm(m) }
    navigator.vibrate?.(10)
    newVisit.value = { preferredStart: new Date(wallClockToUtc(c.date, hhmm(m), tz.value)).toISOString(), practitionerId: columnPractitioner(c), date: c.date }
  }, HOLD_MS)
}
function onPointerMove(e: PointerEvent) {
  if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 8) cancelHold()
  if (drag.value) moveDrag(e)
}
watch(newVisit, (v) => { if (!v) ghost.value = null })

// Dragging: hold a visit, then move it -- across the day and, on iPad,
// between practitioners' columns. Nothing is written on letting go: the move sheet
// opens at the new time, which checks clashes again and asks whether to tell
// the patient.
const drag = ref<{ a: Appointment; columnKey: string; offsetMin: number; minute: number; duration: number } | null>(null)
const columnEls = ref<Record<string, HTMLElement>>({})
function setColumnEl(key: string, el: unknown) {
  if (el) columnEls.value[key] = el as HTMLElement
}
function onApptDown(e: PointerEvent, a: Appointment, c: Column) {
  if (!canChange(a)) return
  pressStart = { x: e.clientX, y: e.clientY }
  const y = e.clientY
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => {
    pressStart = null
    const s = minuteOfDay(a.starts_at, c.date)
    const col = columnEls.value[c.key]
    const at = col ? minuteAtY(col, y) : s
    heldTops = tops.value
    drag.value = { a, columnKey: c.key, offsetMin: at - s, minute: s, duration: minuteOfDay(a.ends_at, c.date) - s }
    lastPointer = { clientX: e.clientX, clientY: y }
    navigator.vibrate?.(10)
    clearInterval(edgeTimer)
    edgeTimer = setInterval(edgeScroll, 16)
  }, HOLD_MS)
}
// A phone shows a few hours of the day: held near the top or bottom edge,
// the timeline scrolls on its own, faster the closer the finger is, and the
// visit keeps following the finger.
const EDGE = 64
let lastPointer: { clientX: number; clientY: number } | null = null
let edgeTimer: ReturnType<typeof setInterval> | undefined
function edgeScroll() {
  const el = scroller.value
  if (!drag.value || !el || !lastPointer) {
    clearInterval(edgeTimer)
    return
  }
  const r = el.getBoundingClientRect()
  const y = lastPointer.clientY
  const speed = y < r.top + EDGE ? -Math.ceil(((r.top + EDGE - y) / EDGE) * 14) : y > r.bottom - EDGE ? Math.ceil(((y - (r.bottom - EDGE)) / EDGE) * 14) : 0
  if (speed) {
    el.scrollTop += speed
    moveDrag(lastPointer)
  }
}
onBeforeUnmount(() => clearInterval(edgeTimer))
function moveDrag(e: { clientX: number; clientY: number }) {
  lastPointer = { clientX: e.clientX, clientY: e.clientY }
  const d = drag.value!
  for (const [key, el] of Object.entries(columnEls.value)) {
    const r = el.getBoundingClientRect()
    if (e.clientX >= r.left && e.clientX < r.right) d.columnKey = key
  }
  const col = columnEls.value[d.columnKey]
  if (!col) return
  const r = col.getBoundingClientRect()
  const raw = range.value.start + gridMinuteAt(tops.value, e.clientY - r.top) - d.offsetMin
  d.minute = Math.max(range.value.start, Math.min(range.value.end - d.duration, Math.round(raw / SNAP) * SNAP))
}
function onPointerUp() {
  cancelHold()
  const d = drag.value
  if (!d) return
  drag.value = null
  suppressClick = true
  setTimeout(() => (suppressClick = false), 400)
  const c = columns.value.find((x) => x.key === d.columnKey)
  const practitionerId = c?.practitionerId ?? d.a.practitioner_id
  const date = c?.date ?? day.value
  if (date === dateOfIso(d.a.starts_at) && d.minute === minuteOfDay(d.a.starts_at, date) && practitionerId === d.a.practitioner_id) return
  moveFor.value = { a: d.a, preferredStart: new Date(wallClockToUtc(date, hhmm(d.minute), tz.value)).toISOString(), practitionerId, date }
}
// While a visit is being dragged the page must not scroll under the finger.
function onTouchMove(e: TouchEvent) {
  if (drag.value) e.preventDefault()
}
onMounted(() => document.addEventListener('touchmove', onTouchMove, { passive: false }))
onBeforeUnmount(() => document.removeEventListener('touchmove', onTouchMove))
</script>

<template>
  <div class="flex h-full min-h-0 select-none flex-col bg-surface-page" style="-webkit-touch-callout: none" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
    <!-- Day bar, on the back plane (assets/css/main.css), with the diary's
         controls; the plane carries on into the who/view bar below it. On a
         phone the date has a line of its own: beside six 44pt buttons and
         Today it had ~25pt left and read as "1…". -->
    <div class="qf-plane flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-3 pb-1.5 pt-2.5 md:flex-nowrap md:px-5">
      <div class="min-w-0 basis-full md:basis-auto md:flex-1">
        <div class="relative inline-flex max-w-full">
          <button type="button" class="flex max-w-full items-center gap-1 rounded-ctl py-1 text-left" :aria-label="t(`${title}. Choose a date`, `${title}. Elegir fecha`)" data-cy="agenda-day" @click="openPicker">
            <span class="truncate text-[22px] font-[650] tracking-[-0.02em] text-ink-900">{{ title }}</span>
            <AppChevron dir="down" class="text-ink-muted" />
          </button>
          <!-- Over the title, invisible: a tap on it is a tap on the native picker
               wherever showPicker() is not supported. -->
          <input ref="datePicker" type="date" :value="day" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" tabindex="-1" aria-hidden="true" data-cy="agenda-date-input" @change="jumpTo" />
        </div>
      </div>
      <button v-if="!shownToday" type="button" class="h-11 rounded-full bg-surface px-3.5 text-[14px] font-semibold text-ink-900" data-cy="agenda-today" @click="day = today(); selectedId = null">{{ t('Today', 'Hoy') }}</button>
      <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-ink-900" :aria-label="isWeek ? t('Previous week', 'Semana anterior') : isThree ? t('Previous three days', 'Tres días antes') : t('Previous day', 'Día anterior')" data-cy="agenda-prev" @click="shiftDay(-1)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-ink-900" :aria-label="isWeek ? t('Next week', 'Semana siguiente') : isThree ? t('Next three days', 'Tres días después') : t('Next day', 'Día siguiente')" data-cy="agenda-next" @click="shiftDay(1)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      </button>
      <template v-if="!readOnly">
        <button type="button" class="ml-auto flex h-11 w-11 items-center justify-center rounded-full md:ml-0" :class="privacy ? 'bg-brand text-brand-on' : 'bg-surface text-ink-900'" role="switch" :aria-checked="privacy" :aria-label="t('Privacy mode: names as initials', 'Modo privacidad: nombres como iniciales')" data-cy="agenda-privacy" @click="togglePrivacy">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-if="!privacy" d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle v-if="!privacy" cx="12" cy="12" r="3" /><path v-if="privacy" d="M3 3l18 18M10.6 5.1A10.4 10.4 0 0112 5c6.5 0 10 7 10 7a17.6 17.6 0 01-3.1 4M6.6 6.6C3.9 8.3 2 12 2 12s3.5 7 10 7a9.7 9.7 0 005.4-1.6M9.9 9.9a3 3 0 004.2 4.2" /></svg>
        </button>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-ink-900" :aria-label="t('Calendar settings', 'Ajustes del calendario')" data-cy="agenda-settings" @click="settingsOpen = true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
        </button>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-ink-900 md:w-auto md:gap-1.5 md:px-3.5" :aria-label="t('Block time', 'Bloquear tiempo')" data-cy="agenda-block" @click="blockAt = { time: null, practitionerId: scopePractitioner }">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></svg>
          <span class="hidden text-[13px] font-medium md:inline">{{ t('Block', 'Bloquear') }}</span>
        </button>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-on md:w-auto md:gap-1.5 md:px-4" :aria-label="t('New visit', 'Nueva cita')" data-cy="agenda-new" @click="startNew">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          <span class="hidden text-[13.5px] font-semibold md:inline">{{ t('New visit', 'Nueva cita') }}</span>
        </button>
      </template>
    </div>

    <div class="qf-plane qf-lip qf-lip-surface qf-fade flex shrink-0 items-center gap-2 px-3 pt-1 md:px-5">
      <!-- Whose diary, as the web calendar's practitioner tabs. -->
      <div v-if="showWhoTabs" ref="whoTabs" role="tablist" :aria-label="t('Whose diary', 'De quién')" class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-cy="agenda-practitioners">
        <button type="button" role="tab" :aria-selected="who === ALL_PRACTITIONERS" class="h-10 shrink-0 rounded-full px-3.5 text-[13.5px] font-semibold" :class="who === ALL_PRACTITIONERS ? 'bg-brand text-brand-on' : 'text-ink-600'" data-cy="agenda-practitioner-all" @click="setWho(ALL_PRACTITIONERS)">
          {{ t('Whole clinic', 'Toda la clínica') }}
        </button>
        <span class="mx-0.5 h-4 w-px shrink-0 bg-line" aria-hidden="true" />
        <button v-for="pr in practitioners" :key="pr.id" type="button" role="tab" :aria-selected="who === pr.id" class="h-10 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13.5px] font-semibold" :class="who === pr.id ? 'bg-brand text-brand-on' : 'text-ink-600'" data-cy="agenda-practitioner" :data-practitioner-id="pr.id" @click="setWho(pr.id)">
          <span class="inline-flex items-center gap-1.5"><CalendarPractitionerBadge :initials="badgeLabels.get(pr.id) ?? ''" :color="pr.color || null" :name="pr.full_name" :class="who === pr.id ? 'ring-1 ring-brand-on' : ''" />{{ pr.full_name }}</span>
        </button>
        <button type="button" role="tab" :aria-selected="who === UNASSIGNED_PRACTITIONER" class="h-10 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13.5px] font-semibold" :class="who === UNASSIGNED_PRACTITIONER ? 'bg-brand text-brand-on' : 'text-ink-faint'" data-cy="agenda-practitioner-unassigned" @click="setWho(UNASSIGNED_PRACTITIONER)">
          {{ t('No practitioner', 'Sin profesional') }}
        </button>
      </div>
      <div v-else class="flex-1" />
      <!-- Side by side or one under the other. -->
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
        :class="rowsMode ? 'bg-brand text-brand-on' : 'bg-chip-bg text-ink-muted'"
        :aria-pressed="rowsMode"
        :aria-label="t('One under the other', 'En filas')"
        :title="t('One under the other', 'En filas')"
        data-cy="agenda-stack-rows"
        @click="rowsMode = !rowsMode"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="3.6" rx="1" /><rect x="1.5" y="6.2" width="13" height="3.6" rx="1" /><rect x="1.5" y="10.9" width="13" height="3.6" rx="1" /></svg>
      </button>
      <div role="tablist" :aria-label="t('View', 'Vista')" class="grid shrink-0 gap-1 rounded-full bg-chip-bg p-[3px]" :class="wide ? 'w-[152px] grid-cols-2' : 'w-[164px] grid-cols-3'">
        <button v-for="v in viewOptions" :key="v" type="button" role="tab" :aria-selected="activeView === v" class="h-9 rounded-full px-0.5 text-[13px] font-semibold" :class="activeView === v ? 'bg-brand text-brand-on' : 'text-ink-muted'" :data-cy="`agenda-view-${v}`" @click="view = v">
          {{ v === 'day' ? t('Day', 'Día') : v === 'three' ? t('3 days', '3 días') : t('Week', 'Semana') }}
        </button>
      </div>
    </div>

    <!-- The week, always on screen in the day view: a tap is that day, the
         dots say how full each one is for the diary shown. -->
    <div v-if="!multiDay" class="flex shrink-0 gap-0.5 bg-surface px-2 pt-1.5" role="group" :aria-label="t('This week', 'Esta semana')" data-cy="agenda-week-strip">
      <button
        v-for="d in weekStrip"
        :key="d.date"
        type="button"
        class="flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[12px]"
        :class="d.date === day ? 'bg-brand text-brand-on' : d.date === todayDate ? 'text-brand-text' : 'text-ink-700'"
        :aria-pressed="d.date === day"
        :aria-label="`${d.weekday} ${d.number}, ${d.count}`"
        @click="day = d.date; selectedId = null"
      >
        <span class="text-[11px] font-semibold opacity-80">{{ d.weekday }}</span>
        <span class="font-mono text-[15px] font-semibold leading-none">{{ d.number }}</span>
        <span class="flex h-1 gap-[2px]" aria-hidden="true"><span v-for="i in Math.min(5, Math.ceil(d.count / 4))" :key="i" class="h-1 w-1 rounded-full" :class="d.date === day ? 'bg-brand-on' : 'bg-brand'" /></span>
      </button>
    </div>
    <!-- The day's counters, each a filter; and the cash, for whoever takes it. -->
    <div class="flex shrink-0 items-center gap-1.5 overflow-x-auto bg-surface px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:px-5" data-cy="agenda-counters">
      <button
        v-for="c in counters"
        :key="c.key"
        type="button"
        class="flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold"
        :class="counterFilter === c.key ? (c.key === 'unprocessed' ? 'border-warning-accent bg-warning-accent text-surface' : 'border-ink-900 bg-ink-900 text-surface') : c.key === 'unprocessed' && c.n > 0 ? 'border-warning-border bg-warning-bg text-warning-text' : 'border-line bg-surface text-ink-700'"
        :aria-pressed="counterFilter === c.key"
        :data-cy="`agenda-counter-${c.key}`"
        @click="toggleCounter(c.key)"
      >
        {{ c.label }} <span class="font-mono text-[12px]">{{ c.n }}</span>
      </button>
      <NuxtLink v-if="can('payments_allocate')" to="/cash" class="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-semibold text-brand-text" data-cy="agenda-cash">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>
        {{ t('Cash', 'Caja') }}
      </NuxtLink>
    </div>

    <div class="flex min-h-0 flex-1">
      <div class="flex min-w-0 flex-1 flex-col bg-surface">
        <AppSkeletonList v-if="contextLoading || loading" :rows="6" class="flex-1" />
        <p v-else-if="loadError" class="m-4 rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text">{{ loadError }}</p>
        <template v-else>
          <div v-if="showColumnHeads" class="flex shrink-0 border-b border-line" :class="narrowWeek ? 'pl-8' : 'pl-12'">
            <template v-for="c in columns" :key="c.key">
              <!-- A phone's week: the weekday over the date, centred, as a phone calendar's week reads. -->
              <button v-if="narrowWeek" type="button" class="flex min-w-0 flex-1 flex-col items-center border-l border-line-row px-0.5 py-1.5 leading-tight" :class="c.date === todayDate ? 'text-brand-text' : 'text-ink-700'" :aria-label="c.name" :data-cy="`agenda-week-open-${c.date}`" @click="openDay(c.date)">
                <span class="max-w-full truncate text-[11px] font-medium" :class="c.date === todayDate ? '' : 'text-ink-muted'">{{ dayHeadWeekday(c.date) }}</span>
                <span class="mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[13.5px] font-semibold" :class="c.date === todayDate ? 'bg-brand text-brand-on' : ''">{{ dayHeadNumber(c.date) }}</span>
              </button>
              <button v-else-if="multiDay" type="button" class="min-w-0 flex-1 truncate border-l border-line-row px-2 py-2 text-left text-[12.5px] font-semibold" :class="c.date === todayDate ? 'text-brand-text' : 'text-ink-700'" :data-cy="`agenda-week-open-${c.date}`" @click="openDay(c.date)">{{ c.name }}</button>
              <div v-else class="min-w-0 flex-1 truncate border-l border-line-row px-2 py-2 text-[12.5px] font-semibold text-ink-700">{{ c.name }}</div>
            </template>
          </div>
          <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" data-cy="agenda-timeline">
            <div class="relative flex" :class="narrowWeek ? 'pl-8' : 'pl-12'" :style="{ height: `${totalHeight + 24}px` }">
              <!-- Hour lines -->
              <div v-for="h in hours" :key="h" class="pointer-events-none absolute left-0 right-0 border-t border-line-row" :style="{ top: `${yOf(h * 60)}px` }">
                <span class="absolute top-1 font-mono text-[10.5px] text-ink-faint" :class="narrowWeek ? 'left-1.5' : 'left-2'">{{ String(h).padStart(2, '0') }}<template v-if="!narrowWeek">:00</template></span>
              </div>
              <!-- The time column: a tap books another visit at that time. -->
              <button
                v-if="!readOnly && !multiDay"
                type="button"
                class="absolute left-0 top-0 z-[1] w-12"
                :style="{ height: `${totalHeight}px` }"
                :aria-label="t('Book another visit at a time', 'Reservar otra cita a una hora')"
                data-cy="agenda-gutter"
                @click="onGutterTap"
              />

              <div
                v-for="c in columns"
                :key="c.key"
                :ref="(el) => setColumnEl(c.key, el)"
                class="relative min-w-0 flex-1"
                :class="showColumnHeads ? 'border-l border-line-row' : ''"
                :style="{ height: `${totalHeight}px` }"
                data-cy="agenda-column"
                @pointerdown="onSlotDown($event, c)"
              >
                <div
                  v-for="x in blocksFor(c)"
                  :key="x.b.id"
                  data-block
                  class="agenda-blocked absolute overflow-hidden rounded-[8px] border border-line py-1 text-[11.5px] text-ink-muted"
                  :class="narrowWeek ? 'left-0.5 right-0.5 truncate px-1' : 'left-1 right-1 px-2'"
                  :style="{ top: `${x.top + 1}px`, height: `${x.height - 2}px` }"
                  data-cy="agenda-blocked"
                >
                  {{ t('Blocked', 'Bloqueado') }}<template v-if="x.b.note"> · {{ x.b.note }}</template>
                </div>

                <button
                  v-for="p in placedByColumn[c.key]"
                  :key="p.a.id"
                  type="button"
                  data-appt
                  class="absolute text-left"
                  :class="[p.a._class ? 'flex flex-col items-start overflow-hidden rounded-ctl border border-brand bg-brand px-2 py-1 text-[12px] leading-tight text-brand-on shadow-card' : '', p.a._class && selectedId === p.a.id ? 'ring-2 ring-brand ring-offset-2' : '', drag?.a.id === p.a.id ? 'opacity-30' : '']"
                  :style="{ top: `${p.top + 1}px`, height: `${p.height - 2}px`, left: `calc(${(p.lane / p.lanes) * 100}% + ${tileInset}px)`, width: `calc(${100 / p.lanes}% - ${tileInset * 2}px)` }"
                  data-cy="agenda-item"
                  :data-appt-id="p.a.id"
                  @pointerdown.stop="onApptDown($event, p.a, c)"
                  @click="open(p.a)"
                >
                  <!-- A class is one block for all its places, as the web draws it. -->
                  <template v-if="p.a._class">
                    <strong class="max-w-full truncate font-semibold">{{ p.a.appointment_types?.name ?? t('Class', 'Clase') }} · {{ p.a._class.taken }}/{{ p.a._class.capacity }}</strong>
                    <span v-if="p.height >= 38" class="max-w-full truncate opacity-85">{{ p.a._class.capacity - p.a._class.taken > 0 ? t(`${p.a._class.capacity - p.a._class.taken} places left`, `${p.a._class.capacity - p.a._class.taken} plazas libres`) : t('Full', 'Completa') }}</span>
                  </template>
                  <CalendarAppointmentBlock v-else :view="blockView(p.a, c)" :density="multiDay ? 'week' : 'day'" :height="p.height - 2" :selected="selectedId === p.a.id" :lead-time="rowsMode && !multiDay" :size="calendarView.size" :dim="dimOf(p.a)" :ring="ringOf(p.a)" />
                </button>

                <!-- Now, in today's column of the week -->
                <div v-if="multiDay && nowTop !== null && c.date === todayDate" class="pointer-events-none absolute left-0 right-0 z-10 border-t-2 border-danger-text" :style="{ top: `${nowTop}px` }" data-cy="agenda-now" />
                <!-- Where a held slot will book -->
                <div v-if="ghost && ghost.columnKey === c.key" class="pointer-events-none absolute flex items-center overflow-hidden rounded-[8px] border-[1.5px] border-dashed border-brand bg-brand-tint text-[12px] font-semibold text-brand-text" :class="narrowWeek ? 'left-0.5 right-0.5 px-1' : 'left-1 right-1 px-2'" :style="{ top: `${ghost.top + 1}px`, height: `${ghost.height - 2}px` }">
                  <span class="truncate">+ <template v-if="!narrowWeek">{{ t('New visit at', 'Nueva cita a las') }} </template>{{ ghost.label }}</span>
                </div>
                <!-- Where a dragged visit will land -->
                <div v-if="drag && drag.columnKey === c.key" class="pointer-events-none absolute overflow-hidden rounded-[8px] border-[1.5px] border-brand bg-surface py-1 shadow-popover" :class="narrowWeek ? 'left-0.5 right-0.5 px-1' : 'left-1 right-1 px-2'" :style="{ top: `${yOf(drag.minute) + 1}px`, height: `${yOf(drag.minute + drag.duration) - yOf(drag.minute) - 2}px` }" data-cy="agenda-drag">
                  <span class="block truncate text-[12.5px] font-semibold text-ink-900">{{ shown(nameOf(drag.a)) }}</span>
                  <span class="block truncate font-mono text-[11.5px] text-brand-text">{{ hhmm(drag.minute) }}<template v-if="!narrowWeek">–{{ hhmm(drag.minute + drag.duration) }}</template></span>
                </div>
              </div>

              <div v-if="!multiDay && nowTop !== null" class="pointer-events-none absolute left-10 right-0 z-10 border-t-2 border-danger-text" :style="{ top: `${nowTop}px` }" data-cy="agenda-now">
                <span class="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-danger-text" />
              </div>
            </div>
            <p v-if="!appointments.length" class="pointer-events-none sticky bottom-4 mx-auto w-fit rounded-full bg-surface px-3 py-1.5 text-[12.5px] text-ink-muted shadow-card">
              <template v-if="isWeek">{{ readOnly ? t('Nothing booked this week.', 'No hay citas esta semana.') : t('Nothing booked this week. Hold a free slot to book.', 'No hay citas esta semana. Mantén pulsado un hueco para reservar.') }}</template>
              <template v-else>{{ readOnly ? t('Nothing booked this day.', 'No hay citas este día.') : t('Nothing booked. Hold a free slot to book.', 'No hay citas. Mantén pulsado un hueco para reservar.') }}</template>
            </p>
          </div>
        </template>
      </div>

      <!-- The selected visit, beside the day (iPad landscape) -->
      <aside v-if="panelWide" class="flex w-[300px] shrink-0 flex-col gap-2.5 border-l border-line bg-surface-page p-3.5" data-cy="agenda-panel">
        <template v-if="selected">
          <div class="rounded-card border border-line bg-surface p-3.5 shadow-card">
            <p class="text-[15px] font-semibold text-ink-900">{{ shown(nameOf(selected)) }}</p>
            <p class="mt-0.5 text-[12.5px] text-ink-muted">
              {{ selected.appointment_types?.name ?? t('Appointment', 'Cita') }} · {{ timeLabel(selected.starts_at) }}–{{ timeLabel(selected.ends_at) }}
            </p>
            <p v-if="practitionerName(selected.practitioner_id)" class="text-[12.5px] text-ink-muted">{{ practitionerName(selected.practitioner_id) }}</p>
            <AppStagePill v-if="!selected._class" class="mt-2" :stage="stageOf(selected)" :arrived-at="arrivedAt(selected)" />
          </div>
          <AppButton variant="primary" :to="`/calendar/${selected.id}`" data-cy="agenda-panel-open">{{ t('Open visit', 'Abrir la cita') }}</AppButton>
          <div v-if="canChange(selected)" class="grid grid-cols-2 gap-2">
            <AppButton data-cy="agenda-panel-move" @click="moveFor = { a: selected, preferredStart: null, practitionerId: selected.practitioner_id }">{{ t('Move', 'Mover') }}</AppButton>
            <AppButton variant="danger" data-cy="agenda-panel-cancel" @click="cancelFor = selected">{{ t('Cancel', 'Cancelar') }}</AppButton>
          </div>
          <p v-if="!readOnly" class="mt-1 text-[12px] leading-snug text-ink-faint">{{ t('Drag a visit to move it; hold a free slot to book.', 'Arrastra una cita para moverla; mantén pulsado un hueco para crear una.') }}</p>
        </template>
        <p v-else class="mt-8 px-3 text-center text-[13px] leading-snug text-ink-muted">
          {{ readOnly ? t('Pick a visit to see it.', 'Elige una cita para verla.') : t('Pick a visit to see it. Drag one to move it; hold a free slot to book.', 'Elige una cita para verla. Arrastra una para moverla; mantén pulsado un hueco para reservar.') }}
        </p>
      </aside>
    </div>

    <div v-if="notice" class="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-4 md:bottom-6" role="status">
      <span class="rounded-full bg-ink-900 px-4 py-2 text-[13px] font-medium text-surface shadow-popover" data-cy="agenda-notice">{{ notice }}</span>
    </div>

    <NewVisitSheet
      v-if="newVisit"
      :date="newVisit.date ?? day"
      :preferred-start="newVisit.preferredStart"
      :practitioner-id="newVisit.practitionerId"
      @booked="(b) => afterBooked(b, t('Visit booked.', 'Cita reservada.'))"
      @close="newVisit = null"
    />
    <BookVisitSheet
      v-if="moveFor"
      :patient-id="moveFor.a.patient_id"
      :practitioner-id="moveFor.practitionerId"
      :type-id="moveFor.a.appointment_type_id"
      :suggested-date="moveFor.date ?? dateOfIso(moveFor.a.starts_at)"
      :preferred-start="moveFor.preferredStart"
      :title="t(`Move · ${shown(nameOf(moveFor.a))}`, `Mover · ${shown(nameOf(moveFor.a))}`)"
      :move="{ appointmentId: moveFor.a.id, startsAt: moveFor.a.starts_at, endsAt: moveFor.a.ends_at, roomId: moveFor.a.room_id }"
      @booked="(b) => afterBooked(b, t('Visit moved.', 'Cita movida.'))"
      @close="moveFor = null"
    />
    <CancelVisitSheet
      v-if="cancelFor"
      :appointment="{
        id: cancelFor.id,
        patient_id: cancelFor.patient_id,
        clinic_id: cancelFor.clinic_id,
        practitioner_id: cancelFor.practitioner_id,
        appointment_type_id: cancelFor.appointment_type_id,
        starts_at: cancelFor.starts_at,
        ends_at: cancelFor.ends_at,
        patientName: nameOf(cancelFor),
        typeName: cancelFor.appointment_types?.name ?? null,
        practitionerName: practitionerName(cancelFor.practitioner_id),
      }"
      @done="afterCancelled"
      @close="cancelFor = null"
    />
    <!-- "Sin procesar": the visits still to process, each one tap from its page. -->
    <div v-if="counterFilter === 'unprocessed' && unprocessedList.length" class="fixed inset-x-0 bottom-0 z-40 md:inset-x-auto md:bottom-6 md:right-6 md:w-[380px]" data-cy="agenda-unprocessed">
      <div class="rounded-t-[22px] border border-line bg-surface px-3 pb-[max(env(safe-area-inset-bottom),1rem)] pt-2.5 shadow-popover md:rounded-[18px]">
        <div class="flex items-center gap-2 px-1 pb-2">
          <p class="flex-1 text-[16px] font-semibold text-ink-900">{{ t(`Unprocessed · ${unprocessedList.length}`, `Sin procesar · ${unprocessedList.length}`) }}</p>
          <button type="button" class="h-9 rounded-full px-3 text-[13px] font-semibold text-ink-muted" @click="counterFilter = null">{{ t('Close', 'Cerrar') }}</button>
        </div>
        <ul class="flex max-h-[38vh] flex-col gap-1.5 overflow-y-auto">
          <li v-for="a in unprocessedList" :key="a.id">
            <NuxtLink :to="`/calendar/${a.id}`" class="flex min-h-12 items-center gap-3 rounded-card border border-line px-3 py-2">
              <span class="w-11 shrink-0 font-mono text-[12.5px] text-ink-muted">{{ timeLabel(a.starts_at) }}</span>
              <span class="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-900">{{ shown(nameOf(a)) }}</span>
              <span class="shrink-0 rounded-full bg-brand px-3 py-1.5 text-[13px] font-semibold text-brand-on">{{ t('Process', 'Procesar') }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>
    </div>
    <CalendarSettingsSheet
      v-if="settingsOpen"
      :size="calendarView.size"
      :account-id="context?.accountId ?? null"
      :can-steps="can('settings_access') && can('clinic_config')"
      :can-cash="can('settings_access') && can('billing_config')"
      @update:size="(s) => (calendarView.size = s)"
      @close="settingsOpen = false"
    />
    <BlockTimeSheet
      v-if="blockAt"
      :date="day"
      :time="blockAt.time"
      :practitioner-id="blockAt.practitionerId"
      :practitioners="practitioners"
      @saved="afterBlocked"
      @close="blockAt = null"
    />
  </div>
</template>

<style scoped>
.agenda-blocked {
  /* Theme variables, so the stripes follow a dark theme too. */
  background: repeating-linear-gradient(135deg, rgb(var(--color-line-row)), rgb(var(--color-line-row)) 6px, rgb(var(--color-surface-subtle)) 6px, rgb(var(--color-surface-subtle)) 12px);
}
</style>
