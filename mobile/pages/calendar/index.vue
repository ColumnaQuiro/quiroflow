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
import { isBirthdayOn } from '../../../utils/birthday'
import { appointmentStage, isProcessedVisit, isUnconfirmedStage, isUnprocessedVisit, needsNextBookingFlag, pendingFormsFlag, type StageFilter } from '../../../utils/appointmentStage'
import { applyCalendarAvisos, CALENDAR_SIZE_SCALE, defaultCalendarView, loadCalendarView, saveCalendarView } from '../../../utils/calendarView'
import { formatMoney } from '../../../utils/money'
import { blockKindName } from '../../../utils/blockKinds'
import { calendarNoteSource, practitionerBadgeLabels, shortPatientName } from '../../../utils/appointmentBlock'
import { gridLinearTops, gridMinuteAt, gridRowHeights, gridRowsPerHour, gridStackRows, gridStretchedTops, gridYAt, type HourTops } from '../../../utils/calendarRows'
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
  /** The visit's own note: an icon on the block. */
  note?: string | null
  /** pending_forms is a computed field (the web calendar reads it the same way). */
  patients: { first_name: string; last_name: string | null; sticky_note?: string | null; pending_forms?: number; red_flags?: string | null; date_of_birth?: string | null } | null
  appointment_types: { name: string; color: string | null; default_price_cents?: number | null } | null
  /** A place in a group class: drawn as part of its class's one tile. */
  class_session_id?: string | null
  /** Set only on a class's tile: the session, and how full it is. */
  _class?: { sessionId: string; taken: number; capacity: number }
}
interface ClassSession { id: string; starts_at: string; ends_at: string; practitioner_id: string; room_id: string | null; appointment_type_id: string; capacity: number; appointment_types: { name: string; color: string | null } | null }
// kind: what the web's "Bloquear horario" says the block is for (utils/blockKinds.ts).
interface Block { id: string; starts_at: string; ends_at: string; practitioner_id: string | null; room_id: string | null; note: string | null; kind: string | null }
interface Practitioner { id: string; full_name: string; color: string | null; business_hours: BusinessHours | null }

const supabase = useSupabaseClient()
const route = useRoute()
const router = useRouter()
const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const { context, loading: contextLoading, restricted, ownDiaryOnly, can } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const readOnly = computed(() => restricted('calendar_read_only'))

// This phone's own view of the agenda (the gear, CalendarSettingsSheet, design
// E5): how big a visit is drawn, which flags it carries and in what order,
// what a tap opens, the now line, the day's counters. The same setting and
// storage key as the web calendar (utils/calendarView), kept on the phone.
const calendarView = reactive(defaultCalendarView())
onMounted(() => Object.assign(calendarView, loadCalendarView()))
watch(calendarView, (v) => saveCalendarView({ ...v, avisos: { ...v.avisos } }), { deep: true })
const settingsOpen = ref(false)
// The «···» menu in the day bar.
const moreOpen = ref(false)
// The working week: the week view's columns are the days anyone works or
// anything is booked (Mon-Fri for most clinics); off, all seven. This phone's.
const WORKWEEK_KEY = 'quiroflow_agenda_workweek'
const workWeek = ref(true)
onMounted(() => {
  try {
    workWeek.value = localStorage.getItem(WORKWEEK_KEY) !== 'all'
  } catch {}
})
watch(workWeek, (v) => {
  try {
    localStorage.setItem(WORKWEEK_KEY, v ? 'work' : 'all')
  } catch {}
})
// Visits the patient did not come to: shown by default, as on the web
// calendar, whose "Hide no-shows" switch this is. This phone's.
const HIDE_NOSHOWS_KEY = 'quiroflow_agenda_hide_noshows'
const hideNoShows = ref(false)
onMounted(() => {
  try {
    hideNoShows.value = localStorage.getItem(HIDE_NOSHOWS_KEY) === '1'
  } catch {}
})
watch(hideNoShows, (v) => {
  try {
    localStorage.setItem(HIDE_NOSHOWS_KEY, v ? '1' : '0')
  } catch {}
})
// Processed visits (charged and closed, drawn struck through) off the agenda,
// so what is left is what still has to be done: the web calendar's
// «Procesadas» switch (15 Dec 2026). Shown by default. This phone's.
const HIDE_PROCESSED_KEY = 'quiroflow_agenda_hide_processed'
const hideProcessed = ref(false)
onMounted(() => {
  try {
    hideProcessed.value = localStorage.getItem(HIDE_PROCESSED_KEY) === '1'
  } catch {}
})
watch(hideProcessed, (v) => {
  try {
    localStorage.setItem(HIDE_PROCESSED_KEY, v ? '1' : '0')
  } catch {}
})

const today = () => clinicDateOf(new Date(), tz.value)
const day = ref(typeof route.query.day === 'string' ? route.query.day : '')
watch(tz, () => { if (!day.value) day.value = today() }, { immediate: true })
// A link to a day (the Inbox visit sheet's «Ver en el calendario») reaches a
// page kept alive, which read the query once: open that day all the same.
watch(() => route.query.day, (d) => {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) day.value = d
})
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
// A phone on its side (plugins/orientation.client.ts lets only this page
// turn): wide enough for the iPad's columns but under 400px tall. The header
// folds to two rows (no week strip; whose diary, the counters and the view
// share one), and the hours keep the phone's height rather than the iPad's.
// The same 600px line as the CSS `short:` variant (tailwind.tokens.ts).
const short = ref(false)
onMounted(() => {
  const md = window.matchMedia('(min-width: 768px)')
  const lg = window.matchMedia('(min-width: 1024px)')
  const sh = window.matchMedia('(max-height: 600px)')
  const sync = () => {
    wide.value = md.matches
    panelWide.value = lg.matches
    short.value = sh.matches
  }
  sync()
  md.addEventListener('change', sync)
  lg.addEventListener('change', sync)
  sh.addEventListener('change', sync)
  onBeforeUnmount(() => {
    md.removeEventListener('change', sync)
    lg.removeEventListener('change', sync)
    sh.removeEventListener('change', sync)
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
// A link to a visit (the Inbox visit sheet's «Ver en el calendario») opens
// on its practitioner's diary for that visit only: the phone keeps the one it
// remembers, and picking another from the menu wins straight away.
const linkedWho = ref<string | null>(null)
watch(
  () => route.query.practitioner,
  (p) => {
    linkedWho.value = typeof p === 'string' && route.query.place !== '1' ? p : null
  },
  { immediate: true },
)
function setWho(v: string) {
  linkedWho.value = null
  chosenWho.value = v
  selectedId.value = null
  try {
    localStorage.setItem(WHO_KEY, v)
  } catch {}
}
const who = computed(() => {
  const me = context.value?.teamMemberId ?? null
  // Placing a visit (below) opens on the diary it is for, without changing
  // the one this phone remembers.
  const placeWho = typeof route.query.practitioner === 'string' && route.query.place === '1' ? route.query.practitioner : null
  if (placeWho && !ownDiaryOnly.value && practitioners.value.some((p) => p.id === placeWho)) return placeWho
  const linked = linkedWho.value
  if (linked && !ownDiaryOnly.value && practitioners.value.some((p) => p.id === linked)) return linked
  if (ownDiaryOnly.value) return me ?? ALL_PRACTITIONERS
  const c = chosenWho.value
  // A practitioner since removed from this clinic falls back like a first visit.
  if (c === ALL_PRACTITIONERS || c === UNASSIGNED_PRACTITIONER || (c && practitioners.value.some((p) => p.id === c))) return c
  return amPractitioner.value ? me! : ALL_PRACTITIONERS
})
const showWhoTabs = computed(() => !ownDiaryOnly.value && practitioners.value.length > 0)
const whoLabel = computed(() => (who.value === ALL_PRACTITIONERS ? t('Whole clinic', 'Toda la clínica') : who.value === UNASSIGNED_PRACTITIONER ? t('No practitioner', 'Sin profesional') : (practitionerName(who.value) ?? '')))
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
  const [ap, bl, pr, links, cl, cs, dh, ov, rm] = await Promise.all([
    supabase
      .from('appointments')
      .select('id, patient_id, clinic_id, starts_at, ends_at, status, checked_in_at, confirmation_status, source, flow_with_practitioner_at, flow_checkout_at, practitioner_id, room_id, appointment_type_id, class_session_id, note, patients(first_name, last_name, sticky_note, pending_forms, red_flags, date_of_birth), appointment_types(name, color, default_price_cents)')
      .eq('clinic_id', clinicId)
      .neq('status', 'cancelled')
      // Deleted on the web calendar: status stays 'booked', only deleted_at is set.
      .is('deleted_at', null)
      .lt('starts_at', to)
      .gt('ends_at', from)
      .order('starts_at'),
    supabase.from('availability_blocks').select('id, starts_at, ends_at, practitioner_id, room_id, note, kind').eq('clinic_id', clinicId).lt('starts_at', to).gt('ends_at', from),
    needStatic ? supabase.from('team_members').select('id, full_name, color, business_hours').is('deleted_at', null).eq('is_practitioner', true).order('full_name') : none,
    // Every location's links, not only this clinic's: the week somebody works
    // at their OTHER location is what takes that time out of this one.
    needStatic ? supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours') : none,
    needStatic ? supabase.from('clinics').select('business_hours').eq('id', clinicId).maybeSingle() : none,
    // Group classes on in the range, drawn as one tile each (shownAppointments).
    supabase.from('class_sessions').select('id, starts_at, ends_at, practitioner_id, room_id, appointment_type_id, capacity, appointment_types(name, color)').eq('clinic_id', clinicId).is('cancelled_at', null).lt('starts_at', to).gt('ends_at', from),
    // One-off days around today (shift_days): an extra Friday is a working
    // day, as on the web calendar. If it fails, their usual week.
    needStatic ? supabase.from('shift_days').select('team_member_id, day, ranges, like_weekday').gte('day', clinicDaysAgo(120)) : none,
    // Each practitioner's own price for a type, for "Cobrar 45 €" on the
    // unprocessed list (the checkout itself reads its own).
    needStatic ? supabase.from('appointment_type_overrides').select('appointment_type_id, team_member_id, price_cents') : none,
    // The clinic's rooms, for the day's room columns. If it fails, no columns.
    needStatic ? supabase.from('calendar_resources').select('id, name').eq('clinic_id', clinicId) : none,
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
  void loadDetails(run, clinicId, from, to)
  void loadWeekCounts(run, clinicId)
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
    priceOverrides.value = (ov.data as { appointment_type_id: string; team_member_id: string; price_cents: number | null }[] | null) ?? []
    // "Camilla 2" before "Camilla 10".
    rooms.value = ((rm.data as Room[] | null) ?? []).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }))
    staticFor = clinicId
  }
  loading.value = false
}
// What the tiles draw beyond the visit -- owed, bono, nothing booked after, how
// it was paid -- read as the web calendar reads it (useAgendaDetails:
// calendar_range_details), after the visits, quietly. How each ended visit was
// paid is also what "Sin procesar" counts (isUnprocessedVisit). Should that
// read fail, the payments alone, as before.
const details = useAgendaDetails()
const priceOverrides = ref<{ appointment_type_id: string; team_member_id: string; price_cents: number | null }[]>([])
async function loadDetails(run: number, clinicId: string, from: string, to: string) {
  const visits = appointments.value.filter((a) => !a.class_session_id)
  const ok = await details.load({ clinicId, accountId: context.value!.accountId, from, to, appointmentIds: visits.map((a) => a.id), patientIds: [...new Set(visits.map((a) => a.patient_id))] })
  if (!ok && run === loadRun) await loadCharged(run)
}
const { fetchVisitPayments } = useVisitPayments()
const chargedById = ref<Record<string, boolean>>({})
const chargedOf = (a: Appointment): boolean | null => details.chargedOf(a.id) ?? (a.id in chargedById.value ? chargedById.value[a.id] : null)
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
// Five dots a day, as many lit as the day is full beside the busiest day of
// the week (design E1); a day nobody works is greyed.
const weekStrip = computed(() => {
  const counts = new Map<string, number>()
  for (const r of weekCountRows.value) if (inWho(r)) counts.set(dateOfIso(r.starts_at), (counts.get(dateOfIso(r.starts_at)) ?? 0) + 1)
  const most = Math.max(1, ...counts.values())
  return weekDates.value.map((date) => {
    const count = counts.get(date) ?? 0
    return { date, weekday: dayHeadWeekday(date), number: dayHeadNumber(date), count, lit: count ? Math.max(1, Math.round((count / most) * 5)) : 0, closed: !windowsOn(date).length && !count }
  })
})
function pickStripDay(date: string) {
  selectedId.value = null
  if (isWeek.value) openDay(date)
  else day.value = date
}

// The day's counters, as the web calendar's footer: who is in the clinic,
// what is still unprocessed, who has not confirmed. Each is a filter: the
// rest of the day dims, and "Sin procesar" also lists them.
type CounterKey = 'inClinic' | 'unprocessed' | 'unconfirmed'
const counterFilter = ref<CounterKey | null>(null)
const dayVisits = computed(() => appointments.value.filter((a) => !a.class_session_id && inWho(a) && spanDates.value.includes(dateOfIso(a.starts_at))))
const unprocessedOf = (a: Appointment) => {
  if (a._class) return false
  const charged = chargedOf(a)
  return charged !== null && isUnprocessedVisit(stageOf(a), a.ends_at, charged, now.value)
}
function matchesCounter(k: CounterKey, a: Appointment): boolean {
  const s = stageOf(a)
  if (k === 'inClinic') return s === 'arrived' || s === 'withp' || s === 'checkout'
  if (k === 'unprocessed') return unprocessedOf(a)
  return isUnconfirmedStage(s)
}
// Which of the web's day counts each one is (StageFilter).
const COUNTER_FILTER: Record<CounterKey, StageFilter> = { inClinic: 'arrived', unprocessed: 'unprocessed', unconfirmed: 'pending' }
const counterLabels = computed<{ key: CounterKey; label: string }[]>(() => [
  { key: 'inClinic', label: t('In the clinic', 'En clínica') },
  { key: 'unprocessed', label: t('Unprocessed', 'Sin procesar') },
  { key: 'unconfirmed', label: t('Not confirmed', 'Sin confirmar') },
])
const counters = computed(() =>
  counterLabels.value
    .map((c) => ({ ...c, n: dayVisits.value.filter((a) => matchesCounter(c.key, a)).length })),
)
const unprocessedList = computed(() => dayVisits.value.filter(unprocessedOf).sort((a, b) => a.starts_at.localeCompare(b.starts_at)))
// What a row's button says and does (design E2): the bono it draws, or the
// visit's price; two bonos, or nothing to charge, open the checkout sheet.
function priceOf(a: Appointment) {
  const own = priceOverrides.value.find((o) => o.appointment_type_id === a.appointment_type_id && o.team_member_id === a.practitioner_id)?.price_cents
  return own ?? a.appointment_types?.default_price_cents ?? 0
}
function rowAction(a: Appointment): { label: string; quick: boolean; sub: string } {
  const bono = details.bonoOf(a.id, a.patient_id)
  const type = a.appointment_types?.name ?? t('Visit', 'Visita')
  if (bono && bono.choices > 1) return { label: t('Choose bono', 'Elegir bono'), quick: false, sub: `${type} · ${t(`${bono.choices} bonos`, `${bono.choices} bonos`)}` }
  if (bono) return { label: t('With bono', 'Con bono'), quick: true, sub: `${type} · ${t('bono', 'bono')} ${bono.remaining}/${bono.total}` }
  const price = priceOf(a)
  if (price > 0) return { label: t(`Charge ${formatMoney(price)}`, `Cobrar ${formatMoney(price)}`), quick: true, sub: `${type} · ${t('no bono', 'sin bono')}` }
  return { label: t('Process', 'Procesar'), quick: false, sub: type }
}
const quickFor = ref<Appointment | null>(null)
function quickCharge(a: Appointment) {
  if (quickFor.value) return
  if (!rowAction(a).quick) {
    checkoutFor.value = a
    return
  }
  quickFor.value = a
}
async function afterQuick(r: { ok: boolean; error: string | null }) {
  const a = quickFor.value
  quickFor.value = null
  await load(true)
  if (a) say(r.ok ? t(`Charged · ${shown(nameOf(a))}`, `Cobrada · ${shown(nameOf(a))}`) : (r.error ?? t('Could not charge it.', 'No se ha podido cobrar.')))
}
function quickNeedsSheet() {
  const a = quickFor.value
  quickFor.value = null
  if (a) checkoutFor.value = a
}
const dimOf = (a: Appointment) => !!counterFilter.value && !a._class && !matchesCounter(counterFilter.value, a)
const ringOf = (a: Appointment) => counterFilter.value === 'unprocessed' && !a._class && unprocessedOf(a)
function toggleCounter(k: CounterKey) {
  counterFilter.value = counterFilter.value === k ? null : k
}
// The filter, as the web's toolbar funnel (6 Dec 2026): the day's counters
// and "show no-shows" in one sheet, behind one button; with a filter on, the
// button becomes a pill with its name, count and an ×.
const filterOpen = ref(false)
const activeCounter = computed(() => counters.value.find((c) => c.key === counterFilter.value) ?? null)
function pickCounter(k: CounterKey | null) {
  counterFilter.value = k
  filterOpen.value = false
}
watch([day, view, who], () => (counterFilter.value = null))
// "Procesarlas ahora" on the cash close opens today's unprocessed visits here
// (?filter=unprocessed). Kept alive, so a later tap arrives as a new `w`.
// Arriving from another tab, the page is being re-activated when the query
// changes, and a change made then did not stick: it is applied on activation
// too, once per tap (`w`).
let appliedFilterTap: unknown = null
let pageActive = true
async function applyRouteFilter() {
  if (!pageActive || route.query.filter !== 'unprocessed' || route.query.w === appliedFilterTap) return
  appliedFilterTap = route.query.w
  if (day.value !== today()) day.value = today()
  if (view.value !== 'day') view.value = 'day'
  await nextTick()
  counterFilter.value = 'unprocessed'
}
watch(() => [route.query.filter, route.query.w], applyRouteFilter, { immediate: true })
onActivated(async () => {
  pageActive = true
  await nextTick()
  void applyRouteFilter()
})
onDeactivated(() => (pageActive = false))

// Tapping an hour in the time column books another visit at that time, even
// where the hour is taken: a held slot only books a free one, and a clinic
// that sees two patients at once in a room needs the second.
// The time tapped shows in the gutter ("+ 12:00") while the sheet is open.
const gutterMark = ref<{ top: number; label: string } | null>(null)
function onGutterTap(e: MouseEvent) {
  if (readOnly.value || multiDay.value) return
  dismissGutterTip()
  const el = e.currentTarget as HTMLElement
  const m = minuteAtY(el, e.clientY)
  // Room columns are one diary split by room: their practitioner is the
  // diary's. The time column books in no room.
  const only = columns.value.length === 1 || roomColumns.value ? columns.value[0] : null
  gutterMark.value = { top: yOf(m), label: clockLabel(hhmm(m)) }
  newVisit.value = { preferredStart: new Date(wallClockToUtc(day.value, hhmm(m), tz.value)).toISOString(), practitionerId: only ? columnPractitioner(only) : null, date: day.value }
}
// Said once on this phone, the first time the day has visits to add beside:
// the time column books another visit at that time, even a taken one.
const GUTTER_TIP_KEY = 'quiroflow_agenda_gutter_tip'
const gutterTipSeen = ref(true)
onMounted(() => {
  try {
    gutterTipSeen.value = localStorage.getItem(GUTTER_TIP_KEY) === '1'
  } catch {}
})
function dismissGutterTip() {
  if (gutterTipSeen.value) return
  gutterTipSeen.value = true
  try {
    localStorage.setItem(GUTTER_TIP_KEY, '1')
  } catch {}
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
// Swiping sideways does what the arrows do (8 Dec 2026): over the agenda, the
// day (three days, the week) the view shows; over the week strip, the week.
// A swipe is quick, long and mostly sideways, so a scroll, a held slot or a
// dragged visit is never one.
let swipeStart: { x: number; y: number; at: number } | null = null
function onSwipeStart(e: TouchEvent) {
  const f = e.touches[0]
  swipeStart = e.touches.length === 1 && f ? { x: f.clientX, y: f.clientY, at: Date.now() } : null
}
function onSwipeEnd(e: TouchEvent, unit: 'view' | 'week') {
  const s = swipeStart
  swipeStart = null
  const f = e.changedTouches[0]
  if (!s || !f || drag.value) return
  const dx = f.clientX - s.x
  const dy = f.clientY - s.y
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - s.at > HOLD_MS) return
  const n = dx < 0 ? 1 : -1
  if (unit === 'week' && !isWeek.value) {
    day.value = addDaysToDate(day.value, n * 7)
    selectedId.value = null
  } else shiftDay(n)
}

// -- Geometry -----------------------------------------------------------------
const HOUR = computed(() => Math.round((wide.value && !short.value ? 72 : 64) * CALENDAR_SIZE_SCALE[calendarView.size]))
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
// A column is a practitioner's day, everyone's day, one room's day, or (week)
// one day of the scope's diary.
interface Column {
  key: string
  practitionerId: string | null
  name: string
  date: string
  /** A room's column: the room, or null for the visits in none. Undefined: not split by room. */
  roomId?: string | null
}
/** One practitioner's tab is open (not everyone, not "no practitioner"). */
const scopePractitioner = computed(() => (who.value === ALL_PRACTITIONERS || who.value === UNASSIGNED_PRACTITIONER ? null : who.value))
// The week's days: the ones anyone works or anything is booked on, so a
// clinic closed at weekends gets five wider columns, not seven.
const weekColumnsDates = computed(() => {
  if (!workWeek.value) return weekDates.value
  const busy = new Set(appointments.value.map((a) => dateOfIso(a.starts_at)))
  const open = weekDates.value.filter((d) => windowsOn(d).length || busy.has(d))
  return open.length ? open : weekDates.value.slice(0, 5)
})
// -- Rooms --------------------------------------------------------------------
// The day split into a column per room, as the web's day view and
// PracticeHub's draw it: where a visit sits then says which table it is on,
// and two visits at the same time in different rooms each get a room's width
// instead of sharing one column in lanes that shrink to the busiest moment of
// the whole evening. Only where that reads better than the lanes:
// - the day (not three days or the week), and not the iPad's whole clinic,
//   whose columns are the practitioners;
// - a clinic with rooms, on a day when at least half the visits on screen
//   have one -- visits imported or booked with no room would otherwise all
//   pile into "Sin sala" beside empty rooms;
// - when every room fits across at ROOM_MIN_PX: four on a 375px phone. A
//   clinic with more rooms keeps the lanes rather than slivers.
// "Sin sala" is a column only on a day something is in no room. Switched off
// in the agenda's settings, remembered on this device.
interface Room { id: string; name: string }
const rooms = ref<Room[]>([])
const roomIds = computed(() => new Set(rooms.value.map((r) => r.id)))
const inRoom = (a: { room_id: string | null }) => !!a.room_id && roomIds.value.has(a.room_id)
const ROOMS_KEY = 'quiroflow_agenda_rooms'
const roomColumnsOn = ref(true)
onMounted(() => {
  try {
    roomColumnsOn.value = localStorage.getItem(ROOMS_KEY) !== 'off'
  } catch {}
})
watch(roomColumnsOn, (v) => {
  try {
    localStorage.setItem(ROOMS_KEY, v ? 'on' : 'off')
  } catch {}
})
const viewportWidth = ref(390)
onMounted(() => {
  const sync = () => (viewportWidth.value = window.innerWidth)
  sync()
  window.addEventListener('resize', sync)
  onBeforeUnmount(() => window.removeEventListener('resize', sync))
})
const ROOM_MIN_PX = 72
// The time column (pl-12) and, at landscape width, the side panel.
const roomsWidth = computed(() => viewportWidth.value - 48 - (panelWide.value ? 300 : 0))
const roomColumns = computed<Column[] | null>(() => {
  if (!roomColumnsOn.value || multiDay.value || rooms.value.length === 0) return null
  if (wide.value && who.value === ALL_PRACTITIONERS && practitioners.value.length > 0) return null
  const onDay = shownAppointments.value.filter((a) => inWho(a) && dateOfIso(a.starts_at) === day.value)
  const roomed = onDay.filter(inRoom).length
  if (roomed === 0 || roomed * 2 < onDay.length) return null
  const unroomed = roomed < onDay.length
  if ((rooms.value.length + (unroomed ? 1 : 0)) * ROOM_MIN_PX > roomsWidth.value) return null
  const practitionerId = scopePractitioner.value
  return [
    ...rooms.value.map((r) => ({ key: `room:${r.id}`, practitionerId, name: r.name, date: day.value, roomId: r.id })),
    ...(unroomed ? [{ key: 'room:none', practitionerId, name: t('No room', 'Sin sala'), date: day.value, roomId: null }] : []),
  ]
})
const roomName = (id: string | null | undefined) => (id ? (rooms.value.find((r) => r.id === id)?.name ?? null) : null)

const columns = computed<Column[]>(() => {
  if (isWeek.value) return weekColumnsDates.value.map((date) => ({ key: date, practitionerId: scopePractitioner.value, name: dayHead(date), date }))
  if (isThree.value) return spanDates.value.map((date) => ({ key: date, practitionerId: scopePractitioner.value, name: dayHead(date), date }))
  if (roomColumns.value) return roomColumns.value
  const one = scopePractitioner.value
  if (one) return [{ key: one, practitionerId: one, name: practitionerName(one) ?? context.value?.fullName ?? '', date: day.value }]
  if (who.value === UNASSIGNED_PRACTITIONER) return [{ key: UNASSIGNED_PRACTITIONER, practitionerId: null, name: t('No practitioner', 'Sin profesional'), date: day.value }]
  if (!wide.value || practitioners.value.length === 0) return [{ key: 'all', practitionerId: null, name: '', date: day.value }]
  return practitioners.value.map((p) => ({ key: p.id, practitionerId: p.id, name: p.full_name, date: day.value }))
})
const showColumnHeads = computed(() => columns.value.length > 1 || multiDay.value)

// Hours nobody works, tinted as the web calendar tints them (closedSlotRects
// in pages/calendar.vue, .cal-closed): a practitioner's column by their own
// hours (the clinic's standing in if they never set any), everyone's and the
// no-practitioner column by the union of the team -- an hour is closed only
// if nobody works it. null = nothing configured, so nothing is tinted.
// Until 13 Dec 2026 the app drew no such tint and every hour looked bookable.
const CLOSED_STEP = 15
function workingWindowsFor(c: Column): [string, string][] | null {
  const d = new Date(`${c.date}T12:00:00`)
  const clinic = clinicHours.value
  if (c.practitionerId) {
    const hours = practitioners.value.find((p) => p.id === c.practitionerId)?.business_hours ?? null
    if (!dayHoursOn(hours, c.date) && !hasBusinessHoursConfigured(clinic) && !hasBusinessHoursConfigured(hours)) return null
    return practitionerWindowsForDay(windowsForDay(d, clinic), hours, dayKeyFor(d), c.date)
  }
  return unionWorkingWindows(d, clinic, practitioners.value.map((p) => p.business_hours))
}
const closedRects = computed<Record<string, { top: number; height: number }[]>>(() => {
  const out: Record<string, { top: number; height: number }[]> = {}
  for (const c of columns.value) {
    const windows = workingWindowsFor(c)
    const rects: { top: number; height: number }[] = []
    if (windows !== null) {
      for (let m = range.value.start; m < range.value.end; m += CLOSED_STEP) {
        if (withinWindows(m, windows)) continue
        const top = yOf(m)
        const bottom = yOf(m + CLOSED_STEP)
        const last = rects[rects.length - 1]
        if (last && Math.abs(last.top + last.height - top) < 0.5) last.height = bottom - last.top
        else rects.push({ top, height: bottom - top })
      }
    }
    out[c.key] = rects
  }
  return out
})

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
    ...appointments.value.filter((a) => !a.class_session_id && !(hideNoShows.value && a.status === 'no_show') && !(hideProcessed.value && isProcessedVisit(stageOf(a), chargedOf(a)))),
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
// Rows mode: each visit full width, stacked in the hour it starts in, and as
// long as it lasts down to the next row under it (gridRowHeights), the way
// the columns view draws it. At the same start the shortest goes first, so
// the longest is the one nothing stops.
function stack(list: Appointment[], date: string): Placed[] {
  const sorted = [...list].sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at) || Date.parse(x.ends_at) - Date.parse(y.ends_at))
  const starts = sorted.map((a) => minuteOfDay(a.starts_at, date) - range.value.start)
  const rowTops = gridStackRows(starts, tops.value, ROW.value)
  const ends = sorted.map((a, i) => gridYAt(tops.value, starts[i] + (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000))
  const heights = gridRowHeights(rowTops, ends, rowTops, ROW.value)
  return sorted.map((a, i) => ({ a, top: rowTops[i], height: heights[i], lane: 0, lanes: 1 }))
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
    const list = shownAppointments.value.filter(
      (a) =>
        inWho(a) &&
        (!c.practitionerId || a.practitioner_id === c.practitionerId) &&
        (!multiDay.value || dateOfIso(a.starts_at) === c.date) &&
        // A room's column holds that room's visits; "Sin sala" the rest (a
        // room since deleted included).
        (c.roomId === undefined || (c.roomId === null ? !inRoom(a) : a.room_id === c.roomId)),
    )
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
// column. A room's block closes the room, not a diary, so it is drawn only in
// that room's own column.
function blocksFor(c: Column) {
  return blocks.value
    .filter(
      (b) =>
        (b.practitioner_id === null && b.room_id === null) ||
        (c.practitionerId !== null && b.practitioner_id === c.practitionerId) ||
        (!!c.roomId && b.practitioner_id === null && b.room_id === c.roomId),
    )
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

const timeLabel = (iso: string) => clockLabel(clinicTimeLabel(new Date(iso), tz.value))
const { privacy, shown, togglePrivacy } = usePrivacyMode()
const nameOf = (a: Appointment) => fullNameOf(a.patients)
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
  // Switched off in the gear ("Profesional en la cita").
  if (!calendarView.practitionerBadge) return null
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
  // Placing a visit: a tap on another one picks its time (onPlaceTap), as
  // clinics that see two patients at once book beside each other.
  if (placing.value) return
  if (suppressClick) {
    suppressClick = false
    return
  }
  if (a._class) navigateTo(`/class/${a._class.sessionId}`)
  else if (opensCheckout(a)) checkoutFor.value = a
  else if (panelWide.value) selectedId.value = a.id
  else navigateTo(`/calendar/${a.id}`)
}
// The salida sheet (VisitCheckoutSheet, design E3), opened by a tap on any
// visit: it checks the patient in or charges them, as the clinic's steps say
// (salidaLeadsWith), and books the next one; the full visit is its name at
// the top. The web calendar's own rule (opensCheckout in pages/calendar.vue).
// Not for someone who cannot take payments or is only looking: they get the
// visit, as before.
function opensCheckout(a: Appointment): boolean {
  return !readOnly.value && !a._class && can('billing_access')
}
const checkoutFor = ref<Appointment | null>(null)
async function afterCheckout(message: string) {
  checkoutFor.value = null
  await load(true)
  say(message)
}
// Where each visit stands, as the web calendar's pill says it (AppStagePill).
// A class tile has no stage of its own: its places each have one.
const stageOf = (a: Appointment) => appointmentStage(a)
const arrivedAt = (a: Appointment) => (a.checked_in_at ? timeLabel(a.checked_in_at) : null)
// A visit's tile is the web calendar's own block (CalendarAppointmentBlock):
// the same border per stage, type tint, pill, flags and what-fits ladder, so
// a one-line tile is centred and nothing hangs off its edge. The money, bono,
// forms and next-visit flags come from useAgendaDetails, as on the web.
function blockView(a: Appointment, c: Column): BlockView {
  // The flags this person switched off are dropped, and the rest put in their
  // order, before the block decides what fits (applyCalendarAvisos).
  return applyCalendarAvisos({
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
    owesCents: details.owesCents(a.patient_id),
    bono: details.bonoOf(a.id, a.patient_id),
    hasNote: !privacy.value && !!calendarNoteSource(a.note, a.patients?.sticky_note),
    noteFrom: calendarNoteSource(a.note, a.patients?.sticky_note) ?? undefined,
    pendingForms: pendingFormsFlag(stageOf(a), a.starts_at, a.patients?.pending_forms, now.value),
    redFlags: a.patients?.red_flags?.trim() || null,
    processed: isProcessedVisit(stageOf(a), chargedOf(a)),
    movedCount: 0,
    noNext: needsNextBookingFlag(stageOf(a), a.starts_at, details.hasFuture(a.id, a.patient_id), now.value),
    // Not on a visit that did not happen (the web calendar's rule).
    birthday: !['cancelled', 'noshow'].includes(stageOf(a)) && isBirthdayOn(a.patients?.date_of_birth, localDateKey(new Date(a.starts_at))),
  }, calendarView)
}
/** A date's YYYY-MM-DD on this phone's calendar, as the web calendar keys its days. */
function localDateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// A class is changed as a whole, on the web; its tile does not drag.
const canChange = (a: Appointment) => !readOnly.value && a.status === 'booked' && !a._class

// -- Sheets --------------------------------------------------------------------
const newVisit = ref<{ preferredStart: string | null; practitionerId: string | null; date?: string; roomId?: string | null } | null>(null)
// `roomId`: where it was dropped, on the room columns; absent, it keeps its room.
const moveFor = ref<{ a: Appointment; preferredStart: string | null; practitionerId: string | null; date?: string; roomId?: string | null } | null>(null)
const cancelFor = ref<Appointment | null>(null)
const blockAt = ref<{ time: string | null; practitionerId: string | null } | null>(null)
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string) {
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 3500)
}
// -- Placing a visit (8 Dec 2026, canvas C4) -------------------------------------
// Opened by usePlaceInCalendar: the next visit from the checkout sheet, a
// move, the record's «Reservar». The agenda is the picker -- a tap on a moment
// picks it, with who else is booked around it in view -- and a short sheet
// confirms it (BookVisitSheet `placed`), then the app goes back where it was.
interface PlaceInfo { name: string; typeName: string | null; duration: number; move: { id: string; startsAt: string; endsAt: string; roomId: string | null; practitionerId: string | null; typeId: string | null } | null }
const placing = computed(() => {
  const q = route.query
  if (q.place !== '1' || typeof q.patient !== 'string') return null
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  return { patientId: q.patient, typeId: str(q.type), practitionerId: str(q.practitioner), move: str(q.move), plan: q.plan === '1' }
})
const placeInfo = ref<PlaceInfo | null>(null)
const placedAt = ref<{ date: string; minute: number; practitionerId: string | null; roomId?: string | null } | null>(null)
watch(placing, async (p) => {
  placedAt.value = null
  placeInfo.value = null
  if (!p) return
  if (typeof route.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.day)) day.value = route.query.day
  const [patient, type, moving] = await Promise.all([
    supabase.from('patients').select('first_name, last_name').eq('id', p.patientId).maybeSingle(),
    p.typeId ? supabase.from('appointment_types').select('name, duration_minutes').eq('id', p.typeId).maybeSingle() : Promise.resolve({ data: null }),
    p.move ? supabase.from('appointments').select('id, starts_at, ends_at, room_id, practitioner_id, appointment_type_id').eq('id', p.move).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const pt = patient.data as { first_name: string; last_name: string | null } | null
  const ty = type.data as { name: string; duration_minutes: number | null } | null
  const mv = moving.data as { id: string; starts_at: string; ends_at: string; room_id: string | null; practitioner_id: string | null; appointment_type_id: string | null } | null
  const duration = mv ? Math.round((Date.parse(mv.ends_at) - Date.parse(mv.starts_at)) / 60000) : (ty?.duration_minutes ?? 30)
  placeInfo.value = {
    name: pt ? shortPatientName(pt.first_name, pt.last_name) : '',
    typeName: ty?.name ?? null,
    duration: Math.max(5, duration),
    move: mv ? { id: mv.id, startsAt: mv.starts_at, endsAt: mv.ends_at, roomId: mv.room_id, practitionerId: mv.practitioner_id, typeId: mv.appointment_type_id } : null,
  }
}, { immediate: true })
const placedStart = computed(() => (placedAt.value ? new Date(wallClockToUtc(placedAt.value.date, hhmm(placedAt.value.minute), tz.value)).toISOString() : null))
const placedGhost = computed(() => {
  const at = placedAt.value
  if (!at || !placeInfo.value) return null
  const col = columns.value.find((c) => c.date === at.date && (c.roomId === undefined || c.roomId === (at.roomId ?? null)) && (columnPractitioner(c) === at.practitionerId || columns.value.length === 1))
  if (!col) return null
  return { columnKey: col.key, top: yOf(at.minute), height: Math.max(yOf(at.minute + placeInfo.value.duration) - yOf(at.minute), 22), label: `${placeInfo.value.name} · ${clockLabel(hhmm(at.minute))}` }
})
function onPlaceTap(e: MouseEvent, c: Column) {
  if (!placing.value || readOnly.value) return
  if ((e.target as HTMLElement).closest('[data-block]')) return
  const m = minuteAtY(e.currentTarget as HTMLElement, e.clientY)
  placedAt.value = { date: c.date, minute: m, practitionerId: columnPractitioner(c) ?? placing.value.practitionerId, roomId: c.roomId }
  navigator.vibrate?.(10)
}
const { showToast } = useToast()
function leavePlacing(message?: string) {
  placedAt.value = null
  if (message) showToast(message)
  if (window.history.state?.back) router.back()
  else router.replace({ path: '/calendar', query: { day: day.value } })
}
async function afterPlaced(b: { appointmentId: string; count?: number }) {
  const moved = !!placeInfo.value?.move
  await load(true)
  leavePlacing(moved ? t('Visit moved.', 'Cita movida.') : b.count && b.count > 1 ? t(`${b.count} visits booked.`, `${b.count} citas reservadas.`) : t('Visit booked.', 'Cita reservada.'))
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
  // Placing a visit: a plain tap picks the moment (onPlaceTap), no hold.
  if (placing.value) return
  if (readOnly.value || (e.target as HTMLElement).closest('[data-appt],[data-block]')) return
  const column = e.currentTarget as HTMLElement
  pressStart = { x: e.clientX, y: e.clientY }
  const y = e.clientY
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => {
    pressStart = null
    const m = minuteAtY(column, y)
    ghost.value = { columnKey: c.key, top: yOf(m), height: yOf(m + 30) - yOf(m), label: clockLabel(hhmm(m)) }
    navigator.vibrate?.(10)
    newVisit.value = { preferredStart: new Date(wallClockToUtc(c.date, hhmm(m), tz.value)).toISOString(), practitionerId: columnPractitioner(c), date: c.date, roomId: c.roomId ?? null }
  }, HOLD_MS)
}
function onPointerMove(e: PointerEvent) {
  if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 8) cancelHold()
  if (drag.value) moveDrag(e)
}
watch(newVisit, (v) => {
  if (v) return
  ghost.value = null
  gutterMark.value = null
})
// "Block time", from the new-visit sheet on a phone (its header has no room).
function blockInstead() {
  const v = newVisit.value
  newVisit.value = null
  blockAt.value = { time: v?.preferredStart ? clinicTimeLabel(new Date(v.preferredStart), tz.value) : null, practitionerId: v?.practitionerId ?? scopePractitioner.value }
}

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
  // Dropped in another room's column: moved into that room ("Sin sala": out of any).
  const sameRoom = c?.roomId === undefined || (c.roomId === null ? !inRoom(d.a) : c.roomId === d.a.room_id)
  if (date === dateOfIso(d.a.starts_at) && d.minute === minuteOfDay(d.a.starts_at, date) && practitionerId === d.a.practitioner_id && sameRoom) return
  moveFor.value = { a: d.a, preferredStart: new Date(wallClockToUtc(date, hhmm(d.minute), tz.value)).toISOString(), practitionerId, date, ...(sameRoom ? {} : { roomId: c!.roomId }) }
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
    <!-- Placing a visit: who, what, and the way out (canvas C4) -->
    <div v-if="placing" class="flex shrink-0 items-center gap-3 border-b border-brand-tintBorder bg-brand-tint px-4 py-2.5 short:pr-[calc(env(safe-area-inset-right)+1rem)]" role="status" data-cy="agenda-placing">
      <div class="min-w-0 flex-1">
        <p class="truncate text-[15px] font-medium text-brand-text">{{ placeInfo?.move ? t(`Moving ${placeInfo.name}`, `Moviendo a ${placeInfo.name}`) : t(`Placing ${placeInfo?.name ?? ''}`, `Colocando a ${placeInfo?.name ?? ''}`) }}</p>
        <p class="truncate text-[12.5px] text-brand-text/80">
          <template v-if="placeInfo?.typeName">{{ placeInfo.typeName }} · </template><template v-if="placeInfo">{{ placeInfo.duration }} min · </template>{{ t('tap a time', 'toca un hueco') }}
        </p>
      </div>
      <button type="button" class="h-11 shrink-0 rounded-ctl px-3 text-[15px] font-medium text-brand-text active:bg-surface/60" data-cy="agenda-placing-cancel" @click="leavePlacing()">{{ t('Cancel', 'Cancelar') }}</button>
    </div>
    <!-- Day bar, white like the page (assets/css/main.css): the date and four
         buttons on one line, as design E1 lays it out. Privacy mode and "En
         filas" moved into the gear, blocking time into the new-visit sheet
         (still a button here on an iPad, where there is room). -->
    <!-- On its side a phone keeps the same inset on both long edges (the
         island can be on either), so the right one is padded row by row here:
         each row's own colour runs to the edge. The side menu pads the left.
         md:short:, not short:, where md: sets the same property: the plain
         short: rules come earlier in the CSS than md:'s and would lose. -->
    <div class="qf-plane flex shrink-0 items-center gap-0.5 px-3 pb-1 pt-2.5 md:px-5 short:pr-[calc(env(safe-area-inset-right)+0.75rem)] short:pt-1 md:short:pr-[calc(env(safe-area-inset-right)+1.25rem)]">
      <div class="relative flex min-w-0 flex-1">
        <button type="button" class="flex max-w-full items-center gap-1 rounded-ctl py-1 text-left" :aria-label="t(`${title}. Choose a date`, `${title}. Elegir fecha`)" data-cy="agenda-day" @click="openPicker">
          <span class="truncate text-[22px] font-semibold tracking-[-0.02em] text-ink-900 short:text-[19px]">{{ title }}</span>
          <AppChevron dir="down" class="shrink-0 text-ink-muted" />
        </button>
        <!-- Over the title, invisible: a tap on it is a tap on the native picker
             wherever showPicker() is not supported. -->
        <input ref="datePicker" type="date" :value="day" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" tabindex="-1" aria-hidden="true" data-cy="agenda-date-input" @change="jumpTo" />
      </div>
      <button v-if="!shownToday" type="button" class="h-11 shrink-0 rounded-ctl px-3 text-[15px] font-normal text-ink-900 active:bg-surface-subtle" data-cy="agenda-today" @click="day = today(); selectedId = null">{{ t('Today', 'Hoy') }}</button>
      <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :aria-label="isWeek ? t('Previous week', 'Semana anterior') : isThree ? t('Previous three days', 'Tres días antes') : t('Previous day', 'Día anterior')" data-cy="agenda-prev" @click="shiftDay(-1)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :aria-label="isWeek ? t('Next week', 'Semana siguiente') : isThree ? t('Next three days', 'Tres días después') : t('Next day', 'Día siguiente')" data-cy="agenda-next" @click="shiftDay(1)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      </button>
      <!-- Privacy mode, while it is on: one tap turns it off again. -->
      <button v-if="privacy" type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-ink-900" :aria-label="t('Privacy mode', 'Modo privacidad')" aria-pressed="true" data-cy="agenda-privacy-on" @click="togglePrivacy">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3 4.1M6.1 6.1A13 13 0 0 0 2 12c1 2.5 5 7 10 7a9.8 9.8 0 0 0 4-.9" /></svg>
      </button>
      <!-- What is used now and then, in one menu (lujo y simplicidad, 7 Dec
           2026): filter, privacy, the cash, blocking time on a phone, and the
           calendar's settings. They were a row of their own under the week. -->
      <div class="relative shrink-0">
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :class="moreOpen ? 'bg-surface-subtle' : ''" aria-haspopup="menu" :aria-expanded="moreOpen" :aria-label="t('More options', 'Más opciones')" data-cy="agenda-more" @click="moreOpen = !moreOpen">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
        </button>
        <template v-if="moreOpen">
          <div class="fixed inset-0 z-[60]" aria-hidden="true" @click="moreOpen = false" />
          <div role="menu" class="absolute right-0 top-12 z-[61] w-64 overflow-hidden rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="agenda-more-menu">
            <button type="button" role="menuitem" class="flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle" data-cy="agenda-filter" @click="moreOpen = false; filterOpen = true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-700" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
              {{ t('Filter visits', 'Filtrar citas') }}
            </button>
            <button type="button" role="menuitemcheckbox" :aria-checked="privacy" class="flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle" data-cy="agenda-privacy" @click="moreOpen = false; togglePrivacy()">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-700" aria-hidden="true"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" /></svg>
              <span class="flex-1">{{ t('Privacy mode', 'Modo privacidad') }}</span>
              <svg v-if="privacy" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
            </button>
            <!-- On a past day, that day's close (closed late if nobody closed it) -->
            <NuxtLink v-if="can('payments_allocate')" :to="view === 'day' && day < todayDate ? { path: '/cash', query: { day } } : '/cash'" role="menuitem" class="flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle" data-cy="agenda-cash" @click="moreOpen = false">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" class="shrink-0 text-ink-700" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>
              {{ t('Cash', 'Caja') }}
            </NuxtLink>
            <button v-if="!readOnly" type="button" role="menuitem" class="flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle md:hidden" data-cy="agenda-block-menu" @click="moreOpen = false; blockAt = { time: null, practitionerId: scopePractitioner }">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" class="shrink-0 text-ink-700" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></svg>
              {{ t('Block time', 'Bloquear tiempo') }}
            </button>
            <button type="button" role="menuitem" class="flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle border-t border-line-divider" data-cy="agenda-settings" @click="moreOpen = false; settingsOpen = true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-700" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
              {{ t('Calendar settings', 'Ajustes del calendario') }}
            </button>
          </div>
        </template>
      </div>
      <template v-if="!readOnly">
        <button type="button" class="hidden h-11 shrink-0 items-center justify-center gap-1.5 rounded-ctl px-3.5 text-ink-700 active:bg-surface-subtle md:flex" :aria-label="t('Block time', 'Bloquear tiempo')" data-cy="agenda-block" @click="blockAt = { time: null, practitionerId: scopePractitioner }">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></svg>
          <span class="text-[13px] font-normal">{{ t('Block', 'Bloquear') }}</span>
        </button>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900 active:bg-surface-subtle md:w-auto md:gap-1.5 md:rounded-ctl md:border md:border-line md:px-4" :aria-label="t('New visit', 'Nueva cita')" data-cy="agenda-new" @click="startNew">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          <span class="hidden text-[13.5px] font-normal md:inline">{{ t('New visit', 'Nueva cita') }}</span>
        </button>
      </template>
    </div>

    <!-- On a phone on its side (short:) this folds to one row: the week strip
         goes (the date and the arrows above still move the day), and whose
         diary, the counters and the view sit side by side -- the who row is
         `contents` there, so its children are this row's items, put in order. -->
    <div class="flex shrink-0 flex-col gap-1 border-b border-line bg-surface pb-1.5 short:flex-row short:items-center short:gap-1.5 short:pb-0 short:pl-5 short:pr-[calc(env(safe-area-inset-right)+1.25rem)]">
      <!-- The week, always on screen: a tap is that day. The chosen day is a
           brand circle, today's number is brand-coloured; how full each day
           is stays in its label for screen readers, not as dots. -->
      <div class="flex gap-0.5 px-2 short:hidden" role="group" :aria-label="t('This week', 'Esta semana')" data-cy="agenda-week-strip" @touchstart.passive="onSwipeStart" @touchend.passive="onSwipeEnd($event, 'week')">
        <button
          v-for="d in weekStrip"
          :key="d.date"
          type="button"
          class="flex h-[58px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-ctl"
          :class="d.closed ? 'text-ink-faint' : 'text-ink-900'"
          :aria-pressed="d.date === day && !isWeek"
          :aria-label="t(`${d.weekday} ${d.number}, ${d.count} visits`, `${d.weekday} ${d.number}, ${d.count} citas`)"
          :data-cy="`agenda-strip-${d.date}`"
          @click="pickStripDay(d.date)"
        >
          <span class="text-[11px] font-normal text-ink-muted">{{ d.weekday }}</span>
          <span
            class="flex h-[34px] w-[34px] items-center justify-center rounded-full tabular-nums text-[15px] leading-none"
            :class="d.date === day && !isWeek ? 'bg-brand font-medium text-brand-on' : d.date === todayDate ? 'font-semibold text-brand-text' : 'font-normal'"
          >{{ d.number }}</span>
        </button>
      </div>
      <!-- The filter in use, with its way out: only while one is on. The
           filter itself, privacy and the cash are in the «···» menu. -->
      <div v-if="activeCounter" class="flex items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] md:px-5 [&::-webkit-scrollbar]:hidden short:order-2 short:min-w-0 short:flex-1 short:px-0 md:short:px-0" data-cy="agenda-counters">
        <button
          type="button"
          class="flex h-11 shrink-0 items-center"
          :aria-expanded="filterOpen"
          data-cy="agenda-filter-active"
          @click="filterOpen = true"
        >
          <span class="flex h-[34px] items-center gap-1.5 rounded-pill bg-chip-bg pl-3 pr-1 text-[13px] font-normal text-ink-900">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
            {{ activeCounter.label }} · <span class="tabular-nums">{{ activeCounter.n }}</span>
            <span role="button" tabindex="0" class="flex h-7 w-7 items-center justify-center rounded-full" :aria-label="t('Remove the filter', 'Quitar el filtro')" data-cy="agenda-filter-clear" @click.stop="pickCounter(null)">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </span>
          </span>
        </button>
      </div>
      <!-- Whose diary and the view. On a phone whose diary is one chip that
           opens the list (design E1); on an iPad the web's tabs, whose badges
           are the legend for the whole-clinic tiles. -->
      <div class="flex items-center gap-1.5 px-3 md:px-5 short:contents">
        <!-- Short: the phone's one chip, not the iPad's tabs, to leave the
             row to the counters. -->
        <div v-if="showWhoTabs && wide && !short" ref="whoTabs" role="tablist" :aria-label="t('Whose diary', 'De quién')" class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-cy="agenda-practitioners">
          <button type="button" role="tab" :aria-selected="who === ALL_PRACTITIONERS" class="h-10 shrink-0 rounded-ctl px-3.5 text-[13.5px] font-normal" :class="who === ALL_PRACTITIONERS ? 'bg-brand-tint font-medium text-brand-text' : 'text-ink-600'" data-cy="agenda-practitioner-all" @click="setWho(ALL_PRACTITIONERS)">
            {{ t('Whole clinic', 'Toda la clínica') }}
          </button>
          <span class="mx-0.5 h-4 w-px shrink-0 bg-line" aria-hidden="true" />
          <button v-for="pr in practitioners" :key="pr.id" type="button" role="tab" :aria-selected="who === pr.id" class="h-10 shrink-0 whitespace-nowrap rounded-ctl px-3.5 text-[13.5px] font-normal" :class="who === pr.id ? 'bg-brand-tint font-medium text-brand-text' : 'text-ink-600'" data-cy="agenda-practitioner" :data-practitioner-id="pr.id" @click="setWho(pr.id)">
            <span class="inline-flex items-center gap-1.5"><CalendarPractitionerBadge :initials="badgeLabels.get(pr.id) ?? ''" :color="pr.color || null" :name="pr.full_name"  />{{ pr.full_name }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="who === UNASSIGNED_PRACTITIONER" class="h-10 shrink-0 whitespace-nowrap rounded-ctl px-3.5 text-[13.5px] font-normal" :class="who === UNASSIGNED_PRACTITIONER ? 'bg-brand-tint font-medium text-brand-text' : 'text-ink-faint'" data-cy="agenda-practitioner-unassigned" @click="setWho(UNASSIGNED_PRACTITIONER)">
            {{ t('No practitioner', 'Sin profesional') }}
          </button>
        </div>
        <label v-else-if="showWhoTabs" class="relative flex h-11 min-w-0 flex-1 items-center short:order-1 short:w-[170px] short:flex-none" data-cy="agenda-who">
          <span class="flex h-[34px] w-full min-w-0 items-center justify-start gap-1.5 px-2 text-[15px] font-normal text-ink-900">
            <span class="truncate">{{ whoLabel }}</span>
            <AppChevron dir="down" :size="14" class="shrink-0 text-ink-muted" />
          </span>
          <select :value="who" :aria-label="t('Whose diary', 'De quién')" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" data-cy="agenda-who-select" @change="setWho(($event.target as HTMLSelectElement).value)">
            <option :value="ALL_PRACTITIONERS">{{ t('Whole clinic', 'Toda la clínica') }}</option>
            <option v-for="pr in practitioners" :key="pr.id" :value="pr.id">{{ pr.full_name }}</option>
            <option :value="UNASSIGNED_PRACTITIONER">{{ t('No practitioner', 'Sin profesional') }}</option>
          </select>
        </label>
        <div v-else class="flex-1 short:hidden" />
        <div role="tablist" :aria-label="t('View', 'Vista')" class="grid h-11 shrink-0 items-center short:order-3" data-cy="agenda-views">
          <div class="grid gap-0.5 rounded-ctl bg-chip-bg p-[3px]" :class="wide ? 'grid-cols-2' : 'grid-cols-3'">
            <button v-for="v in viewOptions" :key="v" type="button" role="tab" :aria-selected="activeView === v" class="h-[34px] rounded-ctlSm px-3 text-[13px] font-normal" :class="activeView === v ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'" :data-cy="`agenda-view-${v}`" @click="view = v">
              {{ v === 'day' ? t('Day', 'Día') : v === 'three' ? t('3 days', '3 días') : t('Week', 'Semana') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="flex min-h-0 flex-1">
      <div class="flex min-w-0 flex-1 flex-col bg-surface short:pr-[env(safe-area-inset-right)]">
        <AppSkeletonList v-if="contextLoading || loading" :rows="6" class="flex-1" />
        <p v-else-if="loadError" class="m-4 rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text">{{ loadError }}</p>
        <template v-else>
          <div v-if="showColumnHeads" class="flex shrink-0 border-b border-line" :class="narrowWeek ? 'pl-8' : 'pl-12'">
            <template v-for="c in columns" :key="c.key">
              <!-- A phone's week: the weekday over the date, centred, as a phone calendar's week reads. -->
              <button v-if="narrowWeek" type="button" class="flex min-w-0 flex-1 flex-col items-center border-l border-line-row px-0.5 py-1.5 leading-tight" :class="c.date === todayDate ? 'text-brand-text' : 'text-ink-700'" :aria-label="c.name" :data-cy="`agenda-week-open-${c.date}`" @click="openDay(c.date)">
                <span class="max-w-full truncate text-[11px] font-normal" :class="c.date === todayDate ? '' : 'text-ink-muted'">{{ dayHeadWeekday(c.date) }}</span>
                <span class="mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[13.5px] font-normal" :class="c.date === todayDate ? 'bg-brand text-brand-on' : ''">{{ dayHeadNumber(c.date) }}</span>
              </button>
              <button v-else-if="multiDay" type="button" class="min-w-0 flex-1 truncate border-l border-line-row px-2 py-2 text-left text-[12.5px] font-normal" :class="c.date === todayDate ? 'text-brand-text' : 'text-ink-700'" :data-cy="`agenda-week-open-${c.date}`" @click="openDay(c.date)">{{ c.name }}</button>
              <div v-else class="min-w-0 flex-1 truncate border-l border-line-row px-2 py-2 text-[12.5px] font-normal text-ink-700">{{ c.name }}</div>
            </template>
          </div>
          <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" data-cy="agenda-timeline" @touchstart.passive="onSwipeStart" @touchend.passive="onSwipeEnd($event, 'view')">
            <div class="relative flex" :class="narrowWeek ? 'pl-8' : 'pl-12'" :style="{ height: `${totalHeight + 24}px` }">
              <!-- Hour lines -->
              <div v-for="h in hours" :key="h" class="pointer-events-none absolute left-0 right-0 border-t border-line-row" :style="{ top: `${yOf(h * 60)}px` }">
                <span class="absolute top-1 tabular-nums text-[10.5px] text-ink-faint" :class="narrowWeek ? 'left-1.5' : 'left-2'">{{ String(h).padStart(2, '0') }}<template v-if="!narrowWeek">:00</template></span>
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
                @click="onPlaceTap($event, c)"
              >
                <!-- Hours nobody works: a flat tint, under everything else and never in the way of a tap -->
                <div v-for="r in closedRects[c.key]" :key="r.top" class="agenda-closed pointer-events-none absolute left-0 right-0" :style="{ top: `${r.top}px`, height: `${r.height}px` }" data-cy="agenda-closed-hours" />
                <!-- The visit being placed, where the tap put it -->
                <div v-if="placedGhost && placedGhost.columnKey === c.key" class="pointer-events-none absolute left-1 right-1 z-[5] flex items-start overflow-hidden rounded-tile border-[1.5px] border-brand bg-brand-tint px-2 py-1 text-[12px] font-medium text-brand-text" :style="{ top: `${placedGhost.top + 1}px`, height: `${placedGhost.height - 2}px` }" data-cy="agenda-placed">
                  <span class="truncate">{{ placedGhost.label }}</span>
                </div>
                <div
                  v-for="x in blocksFor(c)"
                  :key="x.b.id"
                  data-block
                  class="agenda-blocked absolute overflow-hidden rounded-tile border border-line py-1 text-[11.5px] text-ink-muted"
                  :class="narrowWeek ? 'left-0.5 right-0.5 truncate px-1' : 'left-1 right-1 px-2'"
                  :style="{ top: `${x.top + 1}px`, height: `${x.height - 2}px` }"
                  data-cy="agenda-blocked"
                >
                  {{ blockKindName(x.b.kind) ? t(blockKindName(x.b.kind)!.en, blockKindName(x.b.kind)!.es) : t('Blocked', 'Bloqueado') }}<template v-if="x.b.note"> · {{ x.b.note }}</template>
                </div>

                <button
                  v-for="p in placedByColumn[c.key]"
                  :key="p.a.id"
                  type="button"
                  data-appt
                  class="absolute text-left"
                  :class="[p.a._class ? 'flex flex-col items-start overflow-hidden rounded-tile border border-brand bg-brand px-2 py-1 text-[12px] leading-tight text-brand-on shadow-card' : '', p.a._class && selectedId === p.a.id ? 'ring-2 ring-brand ring-offset-2' : '', drag?.a.id === p.a.id ? 'opacity-30' : '']"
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
                  <CalendarAppointmentBlock v-else :view="blockView(p.a, c)" :density="multiDay ? 'week' : 'day'" :height="p.height - 2" :selected="selectedId === p.a.id" :lead-time="rowsMode && !multiDay" :size="calendarView.size" :color="calendarView.color" :dim="dimOf(p.a)" :ring="ringOf(p.a)" />
                </button>

                <!-- Now, in today's column of the week -->
                <div v-if="multiDay && nowTop !== null && c.date === todayDate" class="pointer-events-none absolute left-0 right-0 z-10 border-t-[1.5px] border-brand" :style="{ top: `${nowTop}px` }" data-cy="agenda-now" />
                <!-- Where a held slot will book -->
                <div v-if="ghost && ghost.columnKey === c.key" class="pointer-events-none absolute flex items-center overflow-hidden rounded-tile border-[1.5px] border-dashed border-brand bg-brand-tint text-[12px] font-normal text-brand-text" :class="narrowWeek ? 'left-0.5 right-0.5 px-1' : 'left-1 right-1 px-2'" :style="{ top: `${ghost.top + 1}px`, height: `${ghost.height - 2}px` }">
                  <span class="truncate">+ <template v-if="!narrowWeek">{{ t('New visit at', 'Nueva cita a las') }} </template>{{ ghost.label }}</span>
                </div>
                <!-- Where a dragged visit will land -->
                <div v-if="drag && drag.columnKey === c.key" class="pointer-events-none absolute overflow-hidden rounded-tile border-[1.5px] border-brand bg-surface py-1 shadow-popover" :class="narrowWeek ? 'left-0.5 right-0.5 px-1' : 'left-1 right-1 px-2'" :style="{ top: `${yOf(drag.minute) + 1}px`, height: `${yOf(drag.minute + drag.duration) - yOf(drag.minute) - 2}px` }" data-cy="agenda-drag">
                  <span class="block truncate text-[12.5px] font-normal text-ink-900">{{ shown(nameOf(drag.a)) }}</span>
                  <span class="block truncate tabular-nums text-[11.5px] text-brand-text">{{ clockLabel(hhmm(drag.minute)) }}<template v-if="!narrowWeek">–{{ clockLabel(hhmm(drag.minute + drag.duration)) }}</template></span>
                </div>
              </div>

              <div v-if="!multiDay && nowTop !== null" class="pointer-events-none absolute left-10 right-0 z-10 border-t-[1.5px] border-brand" :style="{ top: `${nowTop}px` }" data-cy="agenda-now">
                <span class="absolute -left-1 -top-[4.5px] h-2 w-2 rounded-full bg-brand" />
              </div>
              <!-- The time tapped in the gutter, while its new visit is being made -->
              <div v-if="gutterMark && !multiDay" class="pointer-events-none absolute left-0.5 z-[4] flex h-10 w-10 flex-col items-center justify-center rounded-[8px] border-[1.5px] border-brand bg-brand-tint leading-none text-brand-text" :style="{ top: `${gutterMark.top}px` }" aria-hidden="true">
                <span class="text-[15px] font-semibold">+</span>
                <span class="tabular-nums text-[9.5px] font-normal">{{ gutterMark.label }}</span>
              </div>
              <!-- Said once: what a tap on the time column does -->
              <button
                v-if="!gutterTipSeen && !readOnly && !multiDay && appointments.length"
                type="button"
                class="absolute left-12 z-[5] max-w-[270px] rounded-card bg-ink-900 px-3 py-2 text-left text-[12.5px] leading-snug text-surface shadow-popover"
                :style="{ top: `${(nowTop ?? yOf(range.start + 60)) + 12}px` }"
                data-cy="agenda-gutter-tip"
                @click="dismissGutterTip"
              >
                {{ t('Tap a time on the left to add another visit at that time, even if patients are already booked.', 'Toca una hora de la izquierda para añadir otra cita a esa hora, aunque ya haya pacientes.') }}
              </button>
            </div>
            <p v-if="!appointments.length" class="pointer-events-none sticky bottom-4 mx-auto w-fit rounded-ctl bg-surface px-3 py-1.5 text-[12.5px] text-ink-muted shadow-card">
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
            <p class="text-[15px] font-normal text-ink-900">{{ shown(nameOf(selected)) }}</p>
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
      <span class="rounded-card bg-ink-900 px-4 py-2 text-[13px] font-normal text-surface shadow-popover" data-cy="agenda-notice">{{ notice }}</span>
    </div>

    <!-- The moment picked while placing: confirm it (no grid of times) -->
    <BookVisitSheet
      v-if="placing && placedAt && placedStart"
      placed
      :patient-id="placing.patientId"
      :practitioner-id="placedAt.practitionerId ?? placing.practitionerId"
      :type-id="placeInfo?.move?.typeId ?? placing.typeId"
      :suggested-date="placedAt.date"
      :preferred-start="placedStart"
      :room-id="placedAt.roomId ?? null"
      :room-name="placedAt.roomId !== undefined ? roomName(placedAt.roomId ?? null) : null"
      :follow-plan="placing.plan"
      :move="placeInfo?.move ? { appointmentId: placeInfo.move.id, startsAt: placeInfo.move.startsAt, endsAt: placeInfo.move.endsAt, roomId: placeInfo.move.roomId, ...(placedAt.roomId !== undefined ? { toRoomId: placedAt.roomId ?? null } : {}) } : null"
      @booked="afterPlaced"
      @close="placedAt = null"
    />
    <NewVisitSheet
      v-if="newVisit"
      :date="newVisit.date ?? day"
      :preferred-start="newVisit.preferredStart"
      :practitioner-id="newVisit.practitionerId"
      :room-id="newVisit.roomId ?? null"
      :room-name="roomName(newVisit.roomId)"
      :can-block="!wide"
      @booked="(b) => afterBooked(b, t('Visit booked.', 'Cita reservada.'))"
      @block="blockInstead"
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
      :move="{ appointmentId: moveFor.a.id, startsAt: moveFor.a.starts_at, endsAt: moveFor.a.ends_at, roomId: moveFor.a.room_id, ...(moveFor.roomId !== undefined ? { toRoomId: moveFor.roomId } : {}) }"
      :room-name="moveFor.roomId !== undefined ? (roomName(moveFor.roomId) ?? t('No room', 'Sin sala')) : null"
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
    <!-- The filter's sheet: the day's counters, one at a time. "No vino" is in the gear's «Qué citas se ven» since 14 Dec, as on the web. -->
    <div v-if="filterOpen" class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="agenda-filter-sheet" v-backdrop-close="() => (filterOpen = false)">
      <div class="rounded-t-[22px] bg-surface pb-[max(env(safe-area-inset-bottom),1rem)] pt-2 md:w-[400px] md:rounded-[18px]" role="dialog" :aria-label="t('Filter visits', 'Filtrar citas')">
        <div class="mx-auto mb-1 h-1 w-[38px] rounded-full bg-line-control md:hidden" />
        <p class="px-4 pb-2 pt-1 text-[17px] font-semibold text-ink-900">{{ t('Filter visits', 'Filtrar citas') }}</p>
        <button type="button" role="menuitemradio" :aria-checked="!counterFilter" class="flex min-h-12 w-full items-center gap-3 border-b border-line-row px-4 text-left text-[14.5px]" :class="!counterFilter ? 'text-brand-text' : 'text-ink-900'" data-cy="agenda-filter-all" @click="pickCounter(null)">
          <span class="flex-1">{{ t('All visits', 'Todas las citas') }}</span>
          <span class="tabular-nums text-[13px] text-ink-muted">{{ dayVisits.length }}</span>
        </button>
        <button
          v-for="c in counters"
          :key="c.key"
          type="button"
          role="menuitemradio"
          :aria-checked="counterFilter === c.key"
          class="flex min-h-12 w-full items-center gap-3 border-b border-line-row px-4 text-left text-[14.5px]"
          :class="counterFilter === c.key ? 'bg-brand-tint text-brand-text' : 'text-ink-900'"
          :data-cy="`agenda-counter-${c.key}`"
          @click="pickCounter(c.key)"
        >
          <span class="flex-1">{{ c.label }}</span>
          <span class="tabular-nums text-[13px]" :class="counterFilter === c.key ? '' : 'text-ink-muted'">{{ c.n }}</span>
        </button>
      </div>
    </div>
    <!-- "Sin procesar" (design E2): the day's unprocessed visits, highlighted
         on the timeline and processed from here -- each button charges it as
         its checkout would ("Con bono", "Cobrar 45 €"), which marks that the
         patient came. The name opens the checkout, to change anything. -->
    <div v-if="counterFilter === 'unprocessed' && unprocessedList.length" class="fixed inset-x-0 bottom-0 z-40 md:inset-x-auto md:bottom-6 md:right-6 md:w-[400px]" data-cy="agenda-unprocessed">
      <div class="rounded-t-[22px] bg-surface pb-[max(env(safe-area-inset-bottom),1rem)] pt-2 shadow-popover md:rounded-[18px]">
        <div class="mx-auto mb-1 h-1 w-[38px] rounded-full bg-line-control md:hidden" />
        <div class="flex items-center gap-2 px-4 pb-2">
          <p class="flex-1 text-[17px] font-semibold text-ink-900">{{ t(`Unprocessed · ${unprocessedList.length}`, `Sin procesar · ${unprocessedList.length}`) }}</p>
          <span class="text-[12.5px] text-ink-muted">{{ isToday ? t('today', 'hoy') : title }}</span>
          <button type="button" class="-mr-1.5 flex h-11 w-11 items-center justify-center rounded-full" :aria-label="t('Close', 'Cerrar')" data-cy="agenda-unprocessed-close" @click="counterFilter = null">
            <span class="flex h-9 w-9 items-center justify-center rounded-full border border-line text-ink-900"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg></span>
          </button>
        </div>
        <ul class="flex max-h-[40vh] flex-col gap-2 overflow-y-auto px-3">
          <li v-for="a in unprocessedList" :key="a.id" class="flex items-center gap-2.5 rounded-card border border-line bg-surface py-1.5 pl-3 pr-1.5" data-cy="agenda-unprocessed-row">
            <span class="w-10 shrink-0 tabular-nums text-[12.5px] text-ink-muted">{{ timeLabel(a.starts_at) }}</span>
            <button type="button" class="min-h-11 min-w-0 flex-1 text-left" @click="can('billing_access') ? (checkoutFor = a) : navigateTo(`/calendar/${a.id}`)">
              <span class="block truncate text-[14px] font-normal text-ink-900">{{ shown(nameOf(a)) }}</span>
              <span class="block truncate text-[12.5px] text-ink-muted">{{ rowAction(a).sub }}</span>
            </button>
            <button v-if="can('billing_access') && !readOnly" type="button" class="flex h-11 shrink-0 items-center" :disabled="!!quickFor" :data-cy="`agenda-unprocessed-process-${a.id}`" @click="quickCharge(a)">
              <span class="flex h-9 items-center rounded-ctl bg-brand px-3 text-[13px] font-normal text-brand-on" :class="quickFor && quickFor.id !== a.id ? 'opacity-50' : ''">{{ quickFor?.id === a.id ? t('Charging…', 'Cobrando…') : rowAction(a).label }}</span>
            </button>
            <NuxtLink v-else :to="`/calendar/${a.id}`" class="flex h-11 shrink-0 items-center"><span class="flex h-9 items-center rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-900">{{ t('Open', 'Abrir') }}</span></NuxtLink>
          </li>
        </ul>
        <p class="px-4 pt-2 text-[12px] leading-snug text-ink-muted">{{ t('Each button charges the visit as its checkout would, and marks that they came. To change anything, tap the name.', 'Cada botón cobra la visita como en su salida y la marca como «vino». Para cambiar algo, toca el nombre.') }}</p>
      </div>
    </div>
    <QuickVisitCharge v-if="quickFor" :key="quickFor.id" :appointment-id="quickFor.id" :appointment="quickFor" @done="afterQuick" @needs-sheet="quickNeedsSheet" />
    <VisitCheckoutSheet
      v-if="checkoutFor"
      :key="checkoutFor.id"
      :appointment="checkoutFor"
      :practitioner-name="practitionerName(checkoutFor.practitioner_id)"
      :owes-cents="details.owesCents(checkoutFor.patient_id)"
      :bono="details.bonoOf(checkoutFor.id, checkoutFor.patient_id)"
      :pending-forms="pendingFormsFlag(stageOf(checkoutFor), checkoutFor.starts_at, checkoutFor.patients?.pending_forms, now)"
      @changed="load(true)"
      @done="afterCheckout"
      @close="checkoutFor = null; load(true)"
    />
    <CalendarSettingsSheet
      v-if="settingsOpen"
      :view="calendarView"
      :account-id="context?.accountId ?? null"
      :can-steps="can('settings_access') && can('clinic_config')"
      :can-cash="can('settings_access') && can('billing_config')"
      :rows-mode="rowsMode"
      :room-columns="rooms.length ? roomColumnsOn : null"
      :work-week="workWeek"
      :hide-no-shows="hideNoShows"
      :hide-processed="hideProcessed"
      :start-view="activeView"
      :view-options="[...viewOptions]"
      :who="showWhoTabs ? who : null"
      :who-options="showWhoTabs ? [{ value: ALL_PRACTITIONERS, label: t('Whole clinic', 'Toda la clínica') }, ...practitioners.map((p) => ({ value: p.id, label: p.full_name })), { value: UNASSIGNED_PRACTITIONER, label: t('No practitioner', 'Sin profesional') }] : []"
      :counters="counterLabels.map((c) => ({ key: COUNTER_FILTER[c.key], label: c.label }))"
      @update:view="(patch) => Object.assign(calendarView, patch)"
      @update:rows-mode="(v) => (rowsMode = v)"
      @update:room-columns="(v) => (roomColumnsOn = v)"
      @update:work-week="(v) => (workWeek = v)"
      @update:hide-no-shows="(v) => (hideNoShows = v)"
      @update:hide-processed="(v) => (hideProcessed = v)"
      @update:start-view="(v) => (view = v)"
      @update:who="setWho"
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
/* Hours nobody works: the web calendar's flat tint (--color-cal-closed), no
   stripes, so it never reads as a block. */
.agenda-closed {
  background: rgb(var(--color-cal-closed));
}
.agenda-blocked {
  /* Theme variables, so the stripes follow a dark theme too. */
  background: repeating-linear-gradient(135deg, rgb(var(--color-line-row)), rgb(var(--color-line-row)) 6px, rgb(var(--color-surface-subtle)) 6px, rgb(var(--color-surface-subtle)) 12px);
}
</style>
