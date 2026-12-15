<script setup lang="ts">
import { formatEur, formatTime } from '~/utils/billing'
import type { BusinessHours, DayHoursRow } from '~/utils/businessHours'
import { dateKeyFor, dayHoursOn, dayKeyFor, hasBusinessHoursConfigured, hoursKnownOn, outsideWorkingHours, practitionerHoursAt, practitionerWindowsForDay, practitionerWindowsOn, unionWorkingWindows, windowsForDay, withDayHours, withinWindows } from '~/utils/businessHours'
import type { AppointmentTypeOverride } from '~/utils/appointmentOverrides'
import { isBirthdayOn } from '~/utils/birthday'
import { appointmentStage, isProcessedVisit, isUnprocessedVisit, matchesFilter, needsNextBookingFlag, nextStepWithin, pendingFormsFlag, STAGE_FILTERS, stageCounts, type AppointmentStage, type StageFilter } from '~/utils/appointmentStage'
import { calendarNoteSource, practitionerBadgeLabels, shortPatientName } from '~/utils/appointmentBlock'
import { bonoForVisit, type VisitPayment } from '~/utils/visitPayment'
import { listDayCloseState, listPaymentTotals, type ListAction, type ListDayClose, type ListVisit } from '~/utils/calendarList'
import { visitPaymentsFromRows, type VisitPaymentRows } from '~/composables/useVisitPayments'
import { visitMarkerLabel } from '~/utils/carePlanVisitMarkers'
import { raiseInvoice } from '~/utils/raiseInvoice'
import { CALENDAR_RETURN_DAY_KEY, calendarDayFromQuery } from '~/utils/patientBackLink'
import { effectivePriceCents } from '~/utils/appointmentOverrides'
import { orderTypes } from '~/utils/appointmentTypes'
import { applyCalendarAvisos, CALENDAR_SIZE_SCALE, clickOpensPanel, defaultCalendarView, loadCalendarView, saveCalendarView } from '~/utils/calendarView'
import { gridBandMinutes, gridEndHour, gridLinearTops, gridOpenHourRange, gridMinuteAt, gridRowsPerHour, gridStackRows, gridStretchedTops, gridYAt, type HourTops } from '~/utils/calendarRows'
import { onlineBookingBands, type PractitionerDay } from '~/utils/calendarBookingWindows'
import { intersectWindows, typeWindowsOn, type OnlineBookingWindows } from '~/utils/bookingSlots'
import { hasPlaceTypes, placeBandMinutes, placesOf, placeOfferStarts, planPlaces, summarisePlaces, type PlaceOffer, type PlacePlan, type PlaceTone, type PlaceTypeInfo } from '~/utils/calendarPlaces'
import type { MoveClash } from '~/utils/moveClash'
import type { BlockView, VisitMarkerView } from '~/components/calendar/AppointmentBlock.vue'
import type { FlowRow } from '~/components/calendar/FlowTracker.vue'
import { isRouteAllowed } from '~/utils/routePermissions'
import type { Database } from '~/types/database.types'

const DEFAULT_START_HOUR = 8

// Row scale: these are floors, not fixed values -- on a viewport taller
// than 12 hours' worth of rows, the actual per-hour height grows to fill
// whatever vertical space is available (tracked via ResizeObserver below).
// Raised well past what most viewports compute on their own so rows read
// as comfortably tall on a normal screen; the grid (12h worth of rows) then
// runs taller than the viewport on most screens and the scroll container
// (scrollAreaRef, overflow-y-auto below) takes over instead of shrinking
// rows to force everything to fit above the fold. Raised again (127/81 ->
// 150/96) on the front desk's ask: at 81px a half-hour visit in the week
// was ~38px, two cramped lines; at 96 the name, time and badges breathe.
const DAY_HOUR_PX_MIN = 150
const WEEK_HOUR_PX_MIN = 96
const DAY_HEADER_PX = 40 // h-10 room-header row, excluded from available grid height
const WEEK_HEADER_PX = 56 // day label + room-label rows (week view has room sub-columns per day, like Day view)
const WEEK_ROOM_ROW_PX = 24 // the room-label row of WEEK_HEADER_PX, absent when the clinic has no rooms
const WEEK_ROOM_COL_PX = 128 // min width per room sub-column, when there is room for it
// ...and the narrowest it gives way to before the week scrolls sideways. At
// 128 a working week with one room and Unassigned needed 1,338px, so on a
// 1440px laptop Friday started off the edge of the screen. The floor was then
// 76, which a clinic with six tables and a first-visit room still blew
// through: eight sub-columns a day is 3,040px for the working week, and the
// front desk saw under two days of it at a time. A week is read across, so
// it now always fits on a laptop; under WEEK_NARROW_BELOW_PX a block keeps
// only the patient's first name or initials and the practitioner's colour
// (utils/appointmentBlock). Below this, two letters no longer fit and the
// week scrolls again -- in practice a tablet, or a full week of nine
// sub-columns a day.
const WEEK_ROOM_COL_MIN_PX = 18
// Narrower than this, a room sub-column gives up the double-booking strip
// down its right (its few pixels are the name's) and splits overlapping
// visits into fewer lanes: past these, the rest are a "+N" chip. 70 is where
// a block beside the strip falls under WEEK_NARROW_BELOW_PX (56 + the 10px
// strip + 2px a side), so the strip goes when the block turns narrow and not
// before; every width the old 76px floor allowed is untouched.
const WEEK_NARROW_COL_PX = 70
const WEEK_NARROW_MAX_LANES = 2
const WEEK_SLIVER_COL_PX = 36

const scrollAreaRef = ref<HTMLElement | null>(null)
// The panels and dialogs load when first opened (Lazy*): the new- and
// existing-appointment panels alone are ~110 KB of source the calendar's
// first paint does not draw. The ones opened all day are fetched while the
// browser is idle once the calendar is up, so the first click does not wait.
onMounted(() => warmChunks(() => [
  import('~/components/calendar/NewAppointmentPanel.vue'),
  import('~/components/calendar/AppointmentPanel.vue'),
]))
const scrollAreaHeight = ref(0)
let scrollAreaObserver: ResizeObserver | null = null
onMounted(() => {
  if (!scrollAreaRef.value) return
  scrollAreaObserver = new ResizeObserver(([entry]) => {
    scrollAreaHeight.value = entry.contentRect.height
  })
  scrollAreaObserver.observe(scrollAreaRef.value)
})
onUnmounted(() => scrollAreaObserver?.disconnect())

// The person's own view (the gear's "Tu vista", utils/calendarView): how big
// a visit is drawn, which flags they want on it, what a click opens. Per
// browser, read once the page is in the browser, saved on every change.
const calendarView = reactive(defaultCalendarView())
onMounted(() => Object.assign(calendarView, loadCalendarView()))
watch(calendarView, (v) => saveCalendarView(v), { deep: true })
// Compacta fits most of a working day on a laptop screen, Amplia gives a
// short visit room for its type and practitioner; Normal is what it was.
const sizeScale = computed(() => CALENDAR_SIZE_SCALE[calendarView.size])

const DAY_HOUR_PX = computed(() => Math.round(Math.max(DAY_HOUR_PX_MIN, Math.floor((scrollAreaHeight.value - dayHeaderPx.value) / gridHours.value)) * sizeScale.value))
const WEEK_HOUR_PX = computed(() => Math.round(Math.max(WEEK_HOUR_PX_MIN, Math.floor((scrollAreaHeight.value - weekHeaderPx.value) / gridHours.value)) * sizeScale.value))

// A short appointment's floor only needs to fit one line: below 40px a
// block collapses to name, stage and money on a single row (utils/
// appointmentBlock), close to a real 15min slot's natural height, instead of
// forcing every short appointment to occupy ~2 grid rows.
const DAY_MIN_BLOCK_PX = 22
const WEEK_MIN_BLOCK_PX = 18
// Availability/unavailable bands only need to fit a centered one-line label.
const DAY_MIN_AVAILABILITY_PX = 20
const WEEK_MIN_AVAILABILITY_PX = 16

// Overlapping appointments split into equal-width side-by-side columns --
// every appointment stays fully visible (nothing layered behind another),
// at the cost of each one getting narrower as more pile up at the same
// time. Past maxLanes, the remaining appointments in that cluster collapse
// into a single "+N more" chip in the last lane rather than splitting into
// slivers too narrow to read at all. Day view's room columns are wider
// than week view's, so it tolerates a couple more lanes before that kicks in.
const DAY_MAX_LANES = 6
// A strip down the right of every column that no visit is drawn over, the way
// Google Calendar and PracticeHub keep one: a card used to fill the column
// from edge to edge, so a taken time had no bare grid left to click, and a
// second visit at that time could only be booked from the "+ New appointment"
// button. Narrower in the week views, whose columns go down to 76px.
const DAY_GUTTER_PX = 20
const WEEK_GUTTER_PX = 10
const WEEK_MAX_LANES = 4
const OVERFLOW_CHIP_PX = 20
// Rows mode (stackMode below): each visit at least one line, under the
// compact threshold so a day block reads time, name, stage and money on one
// row, and as tall as its length where nothing is stacked under it.
const DAY_ROW_PX = 30
const WEEK_ROW_PX = 22

// clinic_id: rooms of several clinics are held at once while «Todas las
// clínicas» is on (utils/calendarClinics); calendar_reference leaves it out.
interface Room { id: string; name: string; clinic_id?: string }
interface AppointmentType {
  id: string
  name: string
  duration_minutes: number
  color: string
  default_price_cents: number
  sort_order: number | null
  archived_at: string | null
  class_capacity?: number | null
  // Missing until the migration adding them to calendar_reference is applied.
  online_booking_enabled?: boolean | null
  online_booking_windows?: OnlineBookingWindows | null
  practitioner_ids?: string[] | null
  // How many people it takes at the same start (20261202164523); missing
  // until 20261205184207 adds it to calendar_reference.
  places_per_slot?: number | null
}
interface TeamMember { id: string; full_name: string; color: string; business_hours: BusinessHours | null }
interface TeamMemberClinic { team_member_id: string; clinic_id: string; business_hours?: BusinessHours | null }

interface AvailabilityBlock { id: string; clinic_id?: string | null; room_id: string | null; practitioner_id: string | null; starts_at: string; ends_at: string; note: string | null; color: string | null; series_id: string | null; kind: string | null; band?: boolean }

interface AppointmentRow {
  id: string
  patient_id: string
  /** Which clinic's columns it is drawn in when several are on screen. */
  clinic_id?: string | null
  room_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  rescheduled: boolean
  confirmation_status: string | null
  deleted_at: string | null
  note: string | null
  source: string
  confirmation_sent_at: string | null
  reminder_sent_at: string | null
  /** Set once the reminder cron has dealt with this time (utils/appointmentReminderDue). */
  reminder_claimed_at?: string | null
  same_day_info_sent_at: string | null
  created_at: string
  /** pending_forms: the computed field (20261020065435_patient_pending_forms.sql). */
  patients: { first_name: string; last_name: string | null; sticky_note: string | null; photo_storage_path?: string | null; pending_forms?: number; red_flags?: string | null; tags?: string[]; date_of_birth?: string | null } | null
  appointment_types: { name: string; color: string; default_price_cents: number } | null
  team_members: { full_name: string; color: string } | null
  /**
   * Set only on a moved-away marker: the slot this visit USED to hold, drawn
   * faded where it was. The real visit is `_movedFrom`, and `_movedTo` is
   * where it is now.
   */
  _movedFrom?: AppointmentRow
  _movedTo?: string
  /** A place in a group class (class_sessions); drawn as part of the class's one block. */
  class_session_id?: string | null
  /** Set only on a class's block: the session, and how full it is. */
  _class?: { sessionId: string; taken: number; capacity: number }
  /** The week in rows mode: one start with places, folded into one row with
   *  its count (summarisePlaces). Drawn in place of its visits. */
  _places?: { booked: number; places: number; tone: PlaceTone; mixed: boolean; typeName: string; color: string }
}

interface ClassSessionRow {
  id: string
  clinic_id?: string | null
  room_id: string | null
  practitioner_id: string
  appointment_type_id: string
  starts_at: string
  ends_at: string
  capacity: number
  appointment_types: { name: string; color: string } | null
  team_members: { full_name: string; color: string } | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const { can, restricted } = usePermission()
// calendar_read_only: sees the diary, changes nothing in it. The database
// has refused the writes since 0047; this stops offering them -- booking,
// dragging, resizing, blocking time -- instead of letting each one fail.
const readOnly = computed(() => restricted('calendar_read_only'))
const t = useT()
const { formatShortDate, formatWeekdayDate, formatLongWeekdayDate } = useDates()

// With several clinics on screen, the finest of their slots: a click in a
// 15-minute clinic's columns must not snap to another's half hours.
const SLOT_MIN = computed(() =>
  allClinicsOn.value
    ? Math.min(...shownClinics.value.map((c) => c.slot_duration_minutes ?? 30))
    : (store.currentClinic?.slot_duration_minutes ?? 30),
)

// Cash Shift ("Caja") was only reachable from the account-menu dropdown --
// surfacing it directly on the calendar too, where staff actually work
// through the day, matches PracticeHub's placement.
const cashShiftOpen = ref(false)
// The toolbar's cash icon: the list's close beside the grid (CashSide), not
// the dialog. It and the "Today" drawer share the right edge, one at a time.
const cashSideOpen = ref(false)
function toggleCashSide() {
  cashSideOpen.value = !cashSideOpen.value
  // Closed for now, not remembered closed: the drawer comes back as it was
  // left the next time the calendar opens.
  if (cashSideOpen.value) todayOpen.value = false
}
// The top bar's "+ › Nueva cita" (AppNewMenu), while this page is on screen:
// the same panel the toolbar's own button used to open.
useNewAppointmentHandler().provide(() => {
  if (!readOnly.value) openCreateModal()
})
// The calendar's settings (canvas D1): a wide panel over the calendar,
// with the person's own view and, for owners, the clinic's rules.
const settingsPanelOpen = ref(false)
// The "Today" drawer: who is in the building (the flow tracker) and the
// day's numbers. It used to sit, with the mini month, the display switches
// and the legend, in a permanent 238px column beside the grid; that column
// is gone and the grid has the width. At lg+ the drawer opens as a column on
// the right and stays as each device left it, like the app sidebar's
// collapse; below lg it slides over the grid and is not remembered.
const TODAY_PANEL_KEY = 'quiroflow-calendar-today-open'
const todayOpen = ref(false)
const wideScreen = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
onMounted(() => {
  try {
    if (wideScreen()) todayOpen.value = localStorage.getItem(TODAY_PANEL_KEY) === '1'
  } catch {
    // Storage blocked: the drawer starts closed.
  }
})
function toggleToday() {
  todayOpen.value = !todayOpen.value
  if (todayOpen.value) cashSideOpen.value = false
  try {
    if (wideScreen()) localStorage.setItem(TODAY_PANEL_KEY, todayOpen.value ? '1' : '0')
  } catch {
    // Storage blocked: open for this visit only.
  }
}

// The toolbar's popovers (the mini month, display and key, the less-used
// actions). One open at a time; a press anywhere outside the one that is
// open, or Escape, closes it. A press rather than an overlay, so the grid
// underneath stays usable with a popover open.
type CalendarPop = 'date' | 'view' | 'clinic' | 'more'
const openPop = ref<CalendarPop | null>(null)
function togglePop(pop: CalendarPop) {
  openPop.value = openPop.value === pop ? null : pop
}
function fromToolbarMenu(action: () => void) {
  openPop.value = null
  action()
}
function onPopPointer(e: PointerEvent) {
  const target = e.target as Element | null
  if (openPop.value && !target?.closest?.(`[data-pop="${openPop.value}"]`)) openPop.value = null
}
function onPopKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && openPop.value) openPop.value = null
}
onMounted(() => {
  document.addEventListener('pointerdown', onPopPointer, true)
  document.addEventListener('keydown', onPopKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPopPointer, true)
  document.removeEventListener('keydown', onPopKey)
})
// The phone header's "more" menu (view, cash shift, block time, the day's info).
const phoneMenuOpen = ref(false)
function phoneMenu(action: () => void) {
  phoneMenuOpen.value = false
  action()
}

// Defaults to 'workweek', but this is really just the fallback for a
// browser that's never opened the calendar before -- the real value is
// whatever the user last picked, persisted in localStorage below so a
// refresh doesn't silently snap back to a hardcoded default.
const CALENDAR_VIEW_MODE_KEY = 'quiroflow-calendar-view-mode'
const viewMode = ref<'day' | 'workweek' | 'week' | 'month'>('workweek')
onMounted(() => {
  const stored = localStorage.getItem(CALENDAR_VIEW_MODE_KEY)
  // 'month' is no longer offered (8 Dec 2026): a browser that last used it
  // opens on the default instead.
  if (stored === 'day' || stored === 'workweek' || stored === 'week') viewMode.value = stored
  // A phone that has never chosen gets the day, which is the agenda there --
  // a week of room columns does not fit 375px.
  else if (window.matchMedia('(max-width: 767px)').matches) viewMode.value = 'day'
})
watch(viewMode, (v) => localStorage.setItem(CALENDAR_VIEW_MODE_KEY, v))
const viewOptions = computed(() => [
  { key: 'day' as const, label: t('Day', 'Día') },
  { key: 'workweek' as const, label: t('Work week', 'Semana laboral') },
  { key: 'week' as const, label: t('Week', 'Semana') },
])
// "Calendario | Lista" (canvas B3 for a day, C2 for a week): the range as a
// list of what is left to do, with the cash close beside it. Remembered per
// browser like the view; a month has no list.
const CALENDAR_LIST_KEY = 'quiroflow-calendar-list'
const listMode = ref(false)
// The view and "Calendario | Lista" are one menu in the toolbar (canvas C,
// 6 Dec 2026): two segmented controls side by side read as four buttons.
// The button names both when the list is on: "Semana · Lista".
const viewButtonLabel = computed(() => {
  const view = viewOptions.value.find((v) => v.key === viewMode.value)?.label ?? ''
  return listMode.value && viewMode.value !== 'month' ? `${view} · ${t('List', 'Lista')}` : view
})
function pickView(key: (typeof viewOptions.value)[number]['key']) {
  viewMode.value = key
  openPop.value = null
}
function pickListMode(on: boolean) {
  listMode.value = on
  openPop.value = null
}
onMounted(() => {
  try {
    listMode.value = localStorage.getItem(CALENDAR_LIST_KEY) === '1'
  } catch {
    // Storage blocked: the grid.
  }
})
watch(listMode, (v) => {
  try {
    localStorage.setItem(CALENDAR_LIST_KEY, v ? '1' : '0')
  } catch {
    // Storage blocked: it lasts until the page is left.
  }
})
const showList = computed(() => listMode.value && viewMode.value !== 'month' && !isPhone.value)

// --- «Todas las clínicas» (canvas NNCbALrp…, option A, 11 Dec 2026) ---
// A «Clínica» menu beside the view: the clinic on screen, or every clinic this
// person reaches, each as its own group of columns in the day view. Only for
// an account with several clinics and a person who reaches several of them
// (utils/calendarClinics): a one-clinic account sees nothing new.
//
// Picking one clinic there is the sidebar's switch (store.setCurrentClinic),
// so the rest of the app follows it as it always has. «Todas» leaves the
// sidebar's clinic alone and only changes what the grid draws; it is
// remembered like the view.
//
// Day view only, for now: a week of several clinics is the clinics × days
// grid planned for later (canvas option B). In a week, a month, the list or
// the phone agenda the choice is kept, but the calendar shows the sidebar's
// clinic and the menu's button names it.
const CALENDAR_ALL_CLINICS_KEY = 'quiroflow-calendar-all-clinics'
const allClinicsChosen = ref(false)
onMounted(() => {
  try {
    allClinicsChosen.value = localStorage.getItem(CALENDAR_ALL_CLINICS_KEY) === '1'
  } catch {
    // Storage blocked: one clinic.
  }
})
watch(allClinicsChosen, (v) => {
  try {
    localStorage.setItem(CALENDAR_ALL_CLINICS_KEY, v ? '1' : '0')
  } catch {
    // Storage blocked: it lasts until the page is left.
  }
})
const calendarClinics = computed(() => reachableClinics(store.clinics, store.teamMember, teamMemberClinics.value))
// Not before the memberships are known: until then everyone looks like
// somebody assigned to no clinic, who reaches all of them.
const clinicMenuShown = computed(() => referenceLoaded.value && showsClinicMenu(store.clinics.length, calendarClinics.value.length))
const allClinicsOn = computed(() => allClinicsChosen.value && clinicMenuShown.value && viewMode.value === 'day' && !showList.value && !isPhone.value)
const shownClinics = computed(() => (allClinicsOn.value ? calendarClinics.value : store.clinics.filter((c) => c.id === store.currentClinicId)))
const shownClinicIds = computed(() => shownClinics.value.map((c) => c.id))
function clinicById(id: string | null | undefined) {
  return store.clinics.find((c) => c.id === (id ?? store.currentClinicId)) ?? null
}
function clinicHoursOf(id: string | null | undefined) {
  return (clinicById(id)?.business_hours ?? null) as BusinessHours | null
}
const clinicButtonLabel = computed(() => (allClinicsOn.value ? t('All clinics', 'Todas las clínicas') : (store.currentClinic?.name ?? '')))
function pickCalendarClinic(id: string | null) {
  openPop.value = null
  if (id === null) {
    allClinicsChosen.value = true
    // All of them is a day view, for now.
    viewMode.value = 'day'
    listMode.value = false
    return
  }
  allClinicsChosen.value = false
  if (id !== store.currentClinicId) store.setCurrentClinic(id)
}

// What the list shows (CalendarListView): the range's visits, as the list's
// rules read them (utils/calendarList). Classes, moved-away markers, cancelled
// and deleted visits are not things left to do.
const listRefreshKey = ref(0)
const clinicCal = useCalendarClinicSettings(computed(() => store.accountId))
onMounted(() => void clinicCal.ensure())
const listDays = computed(() => (viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value))
function toListVisit(a: AppointmentRow): ListVisit {
  const payment = visitPaymentById.value[a.id] ?? null
  return {
    id: a.id,
    patientId: a.patient_id,
    patientName: `${a.patients?.first_name ?? ''} ${a.patients?.last_name ?? ''}`.trim(),
    startsAt: a.starts_at,
    endsAt: a.ends_at,
    typeName: a.appointment_types?.name ?? null,
    roomName: rooms.value.find((r) => r.id === a.room_id)?.name ?? null,
    stage: stageOf(a),
    unprocessed: unprocessedOf(a),
    payment,
    bono: bonoForVisit(payment ?? { kind: 'none' }, packagesByPatient.value[a.patient_id]),
    priceCents: priceFor(a),
    owesCents: owesCents(a.patient_id),
    hasNext: hasFutureAppointment(a),
  }
}
// A day (or the month) closes one day; a week shows each day's close.
const cashSideMode = computed<'day' | 'week'>(() => (viewMode.value === 'day' || viewMode.value === 'month' ? 'day' : 'week'))
const showCashSide = computed(() => cashSideOpen.value && can('payments_allocate') && !showList.value && !isPhone.value && !stripPatient.value)
const listVisits = computed(() =>
  showList.value || (showCashSide.value && cashSideMode.value === 'week')
    ? listDays.value
        .flatMap((d) => appointmentsByDay.value.get(toDateKey(d)) ?? [])
        .filter((a) => !a.deleted_at && !a._movedFrom && !a._class && !a.class_session_id && a.status !== 'cancelled')
        .map(toListVisit)
    : [],
)
// A row's button, routed to what the panel would do: the same writes, the
// same automations. An update RLS refuses matches no rows and answers
// success, hence the read-back.
type ListWrite = { confirmation_status: 'confirmed' } | { checked_in_at: string } | { flow_with_practitioner_at: string }
async function listWrite(id: string, values: ListWrite) {
  const { data, error } = await supabase.from('appointments').update(values).eq('id', id).select('id')
  if (error || !data?.length) {
    console.error('calendar list: write failed', error ?? 'no row updated')
    return false
  }
  await reloadAfterChange({ money: false })
  return true
}
async function onListAction(action: ListAction, id: string) {
  const appt = findVisit(id)
  if (!appt || readOnly.value) return
  const at = new Date().toISOString()
  switch (action) {
    case 'confirm':
      await listWrite(id, { confirmation_status: 'confirmed' })
      return
    case 'checkin':
      if (await listWrite(id, { checked_in_at: at })) fire('appointment.checked_in', { patientId: appt.patient_id, appointmentId: id })
      return
    case 'session':
      await listWrite(id, { flow_with_practitioner_at: at })
      return
    case 'charge':
    case 'process':
      if (can('billing_access')) openCheckout(appt)
      else openEditModal(appt, 'billing')
      return
    case 'receipt':
    case 'collect':
      openEditModal(appt, 'billing')
      return
    case 'reschedule':
      startReschedule(appt)
      return
    case 'book':
      void bookNextFor(appt)
      return
    case 'remind':
      useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: id } }).catch((e) => console.error('calendar list: reminder failed', e))
  }
}
function onListOpen(id: string) {
  const a = findVisit(id)
  if (a) handleAppointmentClick(a)
}
function onListOpenDay(key: string) {
  const [y, m, d] = key.split('-').map(Number)
  anchorDate.value = new Date(y!, m! - 1, d!)
  viewMode.value = 'day'
}
// How visits at the same time share a column: side by side ('columns', the
// default) or one under the other ('rows'), with the hour growing to fit
// them. Rows are for an open treatment room -- one room, several tables, ten
// visits at 09:00 -- where columns leave each name a sliver. Remembered per
// browser, like the view.
const CALENDAR_STACK_MODE_KEY = 'quiroflow-calendar-stack-mode'
const stackMode = ref<'columns' | 'rows'>('columns')
onMounted(() => {
  if (localStorage.getItem(CALENDAR_STACK_MODE_KEY) === 'rows') stackMode.value = 'rows'
})
watch(stackMode, (v) => localStorage.setItem(CALENDAR_STACK_MODE_KEY, v))
const rowsMode = computed(() => stackMode.value === 'rows')
// PracticeHub never shows a merged "all practitioners" calendar -- with
// several practitioners double-booking the same room at different times,
// a merged view stacks unrelated appointments on top of each other into an
// unreadable pile. One practitioner tab at a time, like PH, sidesteps that
// entirely instead of trying to render overlaps nicely.
const CALENDAR_PRACTITIONER_KEY = 'quiroflow-calendar-practitioner'
// An appointment can end up with no practitioner at all -- a PracticeHub
// import whose practitioner name matched nobody, a public-API booking that
// omitted one, a form saved as "Unassigned". With one tab per practitioner
// and nothing else, those rows match no tab and simply never render, while
// still being counted in "Today at a glance" -- so the grid disagrees with
// the number above it and the appointment looks lost. This filter value is
// the tab that shows them.
const UNASSIGNED_PRACTITIONER = '__unassigned'
// The whole clinic at once. It was left out on purpose while two
// practitioners double-booked into one room stacked into an unreadable pile;
// overlapping visits now split into side-by-side lanes (assignOverlapLayout),
// and the front desk's real question -- "who is in the building, who still
// owes" -- is about everyone, not one practitioner. Opt-in: the calendar still
// opens on the last tab used, or the first practitioner.
const ALL_PRACTITIONERS = '__all'
const practitionerFilter = ref('')
// Opens on today, or on the day a patient record's back arrow names
// (/calendar?date=YYYY-MM-DD): opened from an appointment here, the record
// returns to the day it came from rather than to the patient list
// (utils/patientBackLink.ts). The view is already remembered on its own.
const anchorDate = ref(calendarDayFromQuery(useRoute().query.date) ?? new Date())
onMounted(() => {
  // Read once: left in the URL, a refresh days later would reopen that day.
  // (`route` is declared further down; this runs after setup, so it is there.)
  if (route.query.date !== undefined) navigateTo({ query: { ...route.query, date: undefined } }, { replace: true })
})
onBeforeRouteLeave((to) => {
  if (!to.path.startsWith('/patients/')) return
  try {
    sessionStorage.setItem(CALENDAR_RETURN_DAY_KEY, toDateKey(anchorDate.value))
  } catch {
    // Storage refused: the record goes back to today's calendar instead.
  }
})
// The rooms of every clinic on screen (one, or all of them under «Todas»),
// each knowing its clinic. `rooms` is the sidebar clinic's: the week, the
// panels and everything else that only ever shows one clinic read that.
const loadedRooms = ref<Room[]>([])
const rooms = computed(() => roomsAt(store.currentClinicId))
function roomsAt(clinicId: string | null | undefined): Room[] {
  return loadedRooms.value.filter((r) => r.clinic_id === (clinicId ?? store.currentClinicId))
}
const appointmentTypes = ref<AppointmentType[]>([])
// Archived types (Settings -> Appointment Types) are not offered for a new
// appointment, but one already on an appointment stays choosable in that
// appointment's own panel -- otherwise opening "Change" on an old visit would
// show no type and saving would quietly clear it.
const activeAppointmentTypes = computed(() => appointmentTypes.value.filter((x) => !x.archived_at))
// A class's places are taken in its session ("New class", the class's panel),
// never as a visit on their own: the database refuses one.
const visitTypes = computed(() => activeAppointmentTypes.value.filter((x) => x.class_capacity == null))
function typesForPanel(currentTypeId: string | null | undefined) {
  return appointmentTypes.value.filter((x) => !x.archived_at || x.id === currentTypeId)
}
const loadedTeamMembers = ref<TeamMember[]>([])
const teamMemberClinics = ref<TeamMemberClinic[]>([])
// One-off days (shift_days): somebody's hours on one date instead of their
// week's -- an extra Friday, a day off. Merged into business_hours below.
const dayHours = ref<(DayHoursRow & { team_member_id: string })[]>([])
const overrides = ref<AppointmentTypeOverride[]>([])
const appointments = ref<AppointmentRow[]>([])
const classSessions = ref<ClassSessionRow[]>([])
// The class open in its panel, and the "New class" dialog.
const classPanelId = ref<string | null>(null)
const newClassOpen = ref(false)
const availabilityBlocks = ref<AvailabilityBlock[]>([])
// "Franjas" (calendar_bands): named, coloured stretches painted behind the
// visits, PracticeHub's availability. They block nothing -- clicks on them
// book as on any empty slot -- and only their name opens them to edit.
const calendarBands = ref<AvailabilityBlock[]>([])
const loading = ref(true)
// The range in view could not be read. `loading` stays true with it, so the
// grid keeps its placeholders and its columns stay unclickable: an empty week
// drawn over a failed read invites booking on top of visits that are there.
// What used to say so was nothing -- the skeleton simply never resolved.
const rangeFailed = ref(false)
const retryingRange = ref(false)
async function retryRange() {
  if (retryingRange.value) return
  retryingRange.value = true
  try {
    await loadRange()
  } finally {
    retryingRange.value = false
  }
}
const { showToast } = useToast()

const modalOpen = ref(false)
const modalMode = ref<'create' | 'edit'>('create')
const editingAppointment = ref<AppointmentRow | null>(null)
// The open appointment is looked up by id in the live list, so a reload after
// a step taken in the panel hands it the fresh row.
const openAppointment = computed(() => {
  if (!modalOpen.value || modalMode.value !== 'edit' || !editingAppointment.value) return null
  const id = editingAppointment.value.id
  // The flow tracker opens today's visits while the grid may be on another
  // week, so today's own rows are the fallback -- and a moved-away marker
  // opens its visit wherever it went, often a day not on screen.
  return (
    appointments.value.find((a) => a.id === id) ??
    todayRows.value.find((a) => a.id === id) ??
    movedAwayMarkers.value.find((m) => m._movedFrom?.id === id)?._movedFrom ??
    null
  )
})
/** The tab the appointment panel opens on; the flow tracker's "Cobrar" asks for Cobro. */
const panelInitialTab = ref<'summary' | 'billing'>('summary')
const prefill = ref<{ date: string; time: string; roomId: string; practitionerId?: string; appointmentTypeId?: string; clinicId?: string | null } | null>(null)

// Booking from a patient's page (/calendar?patient=<id>): the slot is still
// chosen here, as always, but whichever way the new-appointment panel opens
// it starts with that patient instead of a search. Cleared once the visit is
// booked, or with the chip's x.
const route = useRoute()
const bookingFor = ref<{ id: string; name: string; followPlan: boolean } | null>(null)
watch(
  () => route.query.patient,
  async (id) => {
    if (typeof id !== 'string' || !id) {
      bookingFor.value = null
      return
    }
    const { data, error } = await supabase.from('patients').select('id, first_name, last_name').eq('id', id).maybeSingle()
    if (error) throw error
    if (route.query.patient !== id) return
    // &repeat=plan: "Reservar las visitas del plan" -- the panel starts
    // repeating by the patient's care plan.
    bookingFor.value = data ? { id: data.id, name: `${data.first_name} ${data.last_name ?? ''}`.trim(), followPlan: route.query.repeat === 'plan' } : null
  },
  { immediate: true },
)
// "Reservar otra": several visits for one patient at times that follow no
// rule (Repeat covers the ones that do). Once a booking made for a patient --
// from their record, or "Reservar próxima cita" -- is saved, a strip offers
// another; taking it pins them again, with the practitioner and type the last
// one was opened with, so the desk keeps clicking slots without searching for
// them each time.
const bookAgain = ref<{ patientId: string; name: string; practitionerId: string; appointmentTypeId: string } | null>(null)
const bookAgainCarry = ref<{ patientId: string; practitionerId: string; appointmentTypeId: string } | null>(null)
function startBookAgain() {
  const b = bookAgain.value
  if (!b) return
  bookAgain.value = null
  bookAgainCarry.value = { patientId: b.patientId, practitionerId: b.practitionerId, appointmentTypeId: b.appointmentTypeId }
  navigateTo({ query: { ...route.query, patient: b.patientId, repeat: undefined } }, { replace: true })
}
function stopBookingFor() {
  bookAgainCarry.value = null
  bookingFor.value = null
  navigateTo({ query: { ...route.query, patient: undefined, repeat: undefined } }, { replace: true })
}

const blockModalOpen = ref(false)
// "Ausencia imprevista": block a practitioner's days and move or cancel their visits in one go.
const absenceOpen = ref(false)
const editingBlock = ref<AvailabilityBlock | null>(null)
// fromGrid: the day, column and times came from a stretch dragged on the grid,
// so the dialog shows them as context instead of asking for them again.
const blockPrefill = ref<{ date: string; time: string; endTime?: string; roomId: string; fromGrid?: boolean; clinicId?: string | null } | null>(null)

// "Display" toggles, in the toolbar's display popover (CalendarDisplayOptions).
//
// Cancelled visits leave the grid: the slot they held is free, and a struck-
// through block sitting in it reads as "taken". showCancelled brings them
// back for the times someone needs to see what was there. (It was
// hideCancelled, default on; flipped so the switch reads the way it acts.)
// No-shows stay by default: the visit happened on paper and the team wants to
// see who did not come. hideNoShows takes them off for a clinic that would
// rather read the slot as free, the way a cancellation is.
const settings = reactive({
  privacyMode: false,
  showCancelled: false,
  hideNoShows: false,
  hideRescheduled: false,
  hideDeleted: true,
  // «Solo horario de apertura» (CalendarSettingsPanel): fit the grid to the
  // hours anyone on screen works. Remembered with the rest below.
  openHoursOnly: false,
})
const displayToggles = computed<{ key: keyof typeof settings; label: string }[]>(() => [
  { key: 'privacyMode', label: t('Privacy mode', 'Modo privacidad') },
  { key: 'showCancelled', label: t('Show cancelled', 'Mostrar canceladas') },
  { key: 'hideNoShows', label: t('Hide no-shows', 'Ocultar no presentadas') },
  { key: 'hideRescheduled', label: t('Hide rescheduled', 'Ocultar reprogramadas') },
  { key: 'hideDeleted', label: t('Hide deleted', 'Ocultar eliminadas') },
])
// The switches above are remembered per browser, like the view and the
// rows/columns choice. They used to reset on every reload, so a clinic that
// hid the markers of moved visits saw them back the next morning and read
// them as the visits themselves still being there. Only known keys with a
// boolean value are read back, so a stale or hand-edited entry cannot put
// anything else into `settings`.
const CALENDAR_DISPLAY_KEY = 'quiroflow-calendar-display'
onMounted(() => {
  try {
    const stored = JSON.parse(localStorage.getItem(CALENDAR_DISPLAY_KEY) ?? '{}') as Record<string, unknown> | null
    for (const key of Object.keys(settings) as (keyof typeof settings)[]) {
      if (typeof stored?.[key] === 'boolean') settings[key] = stored[key] as boolean
    }
  } catch {
    // Storage blocked or unreadable: the defaults stand.
  }
})
watch(
  settings,
  (v) => {
    try {
      localStorage.setItem(CALENDAR_DISPLAY_KEY, JSON.stringify(v))
    } catch {
      // Storage blocked: remembered for this visit only.
    }
  },
  { deep: true },
)

function pad(n: number) {
  return String(n).padStart(2, '0')
}
function toDateKey(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function startOfDay(d: Date) {
  const c = new Date(d)
  c.setHours(0, 0, 0, 0)
  return c
}
function startOfWeek(d: Date) {
  const c = startOfDay(d)
  const day = c.getDay()
  const diff = day === 0 ? -6 : 1 - day
  c.setDate(c.getDate() + diff)
  return c
}
function addDays(d: Date, n: number) {
  const c = new Date(d)
  c.setDate(c.getDate() + n)
  return c
}
function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}
function addMonths(d: Date, n: number) {
  const c = new Date(d)
  c.setMonth(c.getMonth() + n)
  return c
}
function isSameDate(a: Date, b: Date) {
  return toDateKey(a) === toDateKey(b)
}

const weekStart = computed(() => startOfWeek(anchorDate.value))
const weekDays = computed(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart.value, i)))
// Work week shows the same Mon-Sun grid as Week, just fewer day columns --
// data fetching and week navigation stay identical, this only picks which day
// columns render.
//
// The days are the ones somebody works, read from the same hours that hatch
// "Fuera de horario" (workingWindowsFor): on one practitioner's tab their own
// week, on the whole clinic anyone's. It used to be Monday to Friday for
// everyone, so a clinic open on Saturdays had to switch to Week and carry an
// empty Sunday to see it. A day with a visit on it stays whatever the hours
// say, so a one-off Sunday appointment is never hidden. Nobody has set hours
// at all, or none fall in this clinic: Monday to Friday, as before. The app
// agenda does the same (mobile/pages/calendar/index.vue, weekColumnsDates).
const visibleWeekDays = computed(() => {
  if (viewMode.value !== 'workweek') return weekDays.value
  const worked = (d: Date) => {
    const windows = workingWindowsFor(d)
    return windows === null ? d.getDay() >= 1 && d.getDay() <= 5 : windows.length > 0
  }
  const booked = (d: Date) => (appointmentsByDay.value.get(toDateKey(d)) ?? []).some(isApptVisible)
  const open = weekDays.value.filter((d) => worked(d) || booked(d))
  return open.length ? open : weekDays.value.slice(0, 5)
})
// The week grid's own width, so its room sub-columns can share it out.
const weekScrollerRef = ref<HTMLElement | null>(null)
const weekScrollerWidth = ref(0)
let weekScrollerObserver: ResizeObserver | undefined
watch(weekScrollerRef, (el) => {
  weekScrollerObserver?.disconnect()
  if (!el) return
  weekScrollerObserver = new ResizeObserver(([entry]) => (weekScrollerWidth.value = entry?.contentRect.width ?? 0))
  weekScrollerObserver.observe(el)
})
onBeforeUnmount(() => weekScrollerObserver?.disconnect())

const rangeLabel = computed(() => {
  if (viewMode.value === 'day') return formatLongWeekdayDate(anchorDate.value)
  if (viewMode.value === 'month') {
    const label = anchorDate.value.toLocaleDateString(t('en-GB', 'es-ES'), { month: 'long', year: 'numeric' })
    return label.charAt(0).toUpperCase() + label.slice(1)
  }
  const days = visibleWeekDays.value
  return `${formatShortDate(weekStart.value)} – ${formatShortDate(days[days.length - 1])}`
})
/** The toolbar's label where it is short of room (below xl): "vie, 30 oct" for a day. */
const rangeLabelShort = computed(() =>
  viewMode.value === 'day' ? anchorDate.value.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short' }) : rangeLabel.value,
)
function stepDate(dir: -1 | 1) {
  // From the 1st, so 31 January steps to February rather than into March.
  if (viewMode.value === 'month') anchorDate.value = addMonths(startOfMonth(anchorDate.value), dir)
  else anchorDate.value = addDays(anchorDate.value, viewMode.value === 'day' ? dir : dir * 7)
}

// Month view (components/calendar/MonthOccupancy.vue): whose time it counts
// is the tab that is open -- one practitioner, or everyone at the clinic.
const monthPractitioners = computed(() => {
  const pid = singlePractitionerId.value
  return pid ? clinicTeamMembers.value.filter((m) => m.id === pid) : clinicTeamMembers.value
})
function openDayFromMonth(day: Date) {
  anchorDate.value = day
  viewMode.value = 'day'
}
function goToday() {
  anchorDate.value = new Date()
}

// The calendar's single-key shortcuts (useShortcuts; listed under "?"). The
// keys Google Calendar uses, which most front desks already know: j/k for
// the next and previous day or week, t for today, c to create.
useShortcuts({
  c: () => openCreateModal(),
  n: () => openCreateModal(),
  t: () => goToday(),
  j: () => stepDate(1),
  k: () => stepDate(-1),
  d: () => (viewMode.value = 'day'),
  w: () => (viewMode.value = 'workweek'),
})


// One request for the types, practitioners, overrides, clinic memberships
// and this clinic's rooms (calendar_reference): they were five, fired
// together, and requests fired together queue behind each other on the
// database. loadRooms() stays for a clinic change, which needs only the rooms.
async function loadReferenceData() {
  const token = ++roomsToken
  const { data, error } = await supabase.rpc('calendar_reference' as never, { p_clinic_id: store.currentClinicId } as never)
  if (error) throw error
  const ref = (data ?? {}) as unknown as {
    appointment_types: AppointmentType[]
    team_members: TeamMember[]
    overrides: AppointmentTypeOverride[]
    team_member_clinics: TeamMemberClinic[]
    rooms: Room[]
    day_hours?: (DayHoursRow & { team_member_id: string })[]
  }
  appointmentTypes.value = orderTypes(ref.appointment_types ?? [])
  loadedTeamMembers.value = ref.team_members ?? []
  overrides.value = ref.overrides ?? []
  teamMemberClinics.value = ref.team_member_clinics ?? []
  dayHours.value = ref.day_hours ?? []
  if (token === roomsToken) loadedRooms.value = (ref.rooms ?? []).map((r) => ({ ...r, clinic_id: store.currentClinicId ?? undefined }))
}

// Each practitioner with the hours they work at the clinic on screen
// (practitionerHoursAt): somebody at two locations can have a week for each,
// and the time they are down to be at the other one is not theirs here. The
// grid's hatching, the panels' out-of-hours warnings and the month's
// occupancy all read business_hours off this list, so they follow. Their
// one-off days ride along under their dates (withDayHours), which is how an
// extra Friday stops being hatched and shows in the work week.
//
// Worked out for each clinic on screen: under «Todas las clínicas» somebody
// who works at two of them is in both groups, and free in each only during
// their hours THERE -- the same reading a single clinic gets.
const teamByClinic = computed(() => {
  const ids = new Set([...shownClinicIds.value, ...(store.currentClinicId ? [store.currentClinicId] : [])])
  const byClinic = new Map<string, { all: TeamMember[]; here: TeamMember[] }>()
  for (const clinicId of ids) {
    const clinicHours = clinicHoursOf(clinicId)
    const all = loadedTeamMembers.value.map((m) => {
      const locations = teamMemberClinics.value.filter((tc) => tc.team_member_id === m.id).map((tc) => ({ clinic_id: tc.clinic_id, business_hours: tc.business_hours ?? null }))
      const days = dayHours.value.filter((d) => d.team_member_id === m.id)
      return { ...m, business_hours: withDayHours(practitionerHoursAt(clinicId, clinicHours, m.business_hours, locations), days) }
    })
    const here = all.filter((m) => teamMemberClinics.value.some((tc) => tc.team_member_id === m.id && tc.clinic_id === clinicId))
    byClinic.set(clinicId, { all, here })
  }
  return byClinic
})
/** Every practitioner, with the hours they work at this clinic. */
function teamMembersAt(clinicId: string | null | undefined): TeamMember[] {
  return teamByClinic.value.get(clinicId ?? store.currentClinicId ?? '')?.all ?? []
}
/** The practitioners assigned to this clinic, with their hours there. */
function clinicTeamMembersAt(clinicId: string | null | undefined): TeamMember[] {
  return teamByClinic.value.get(clinicId ?? store.currentClinicId ?? '')?.here ?? []
}
const teamMembers = computed<TeamMember[]>(() => teamMembersAt(store.currentClinicId))

// Whose agenda the picker offers: the clinic's practitioners, or under
// «Todas» everyone assigned to any clinic on screen, once each.
const clinicTeamMembers = computed(() => {
  if (!allClinicsOn.value) return clinicTeamMembersAt(store.currentClinicId)
  const seen = new Map<string, TeamMember>()
  for (const id of shownClinicIds.value) for (const m of clinicTeamMembersAt(id)) if (!seen.has(m.id)) seen.set(m.id, m)
  return [...seen.values()].sort((a, b) => a.full_name.localeCompare(b.full_name, 'es'))
})

// Where the grid ends (utils/calendarRows gridEndHour): 20:00, or the latest
// anyone here closes, or the latest a visit or class in the range ends --
// whichever is later. It was a fixed 20:00, and a clinic open until 20:30
// had its last half hour, and every visit booked in it, off the bottom.
const endHour = computed(() => {
  if (openHourRange.value) return openHourRange.value.end
  const closing = shownClinicIds.value
    .flatMap((id) => [clinicHoursOf(id), ...clinicTeamMembersAt(id).map((m) => m.business_hours)])
    .flatMap((hours) => Object.values(hours ?? {}).flat().map((w) => w[1]))
  const ends = [...appointments.value, ...classSessions.value].map((v) => visitSpanMinutes(v)[1])
  return gridEndHour(closing, ends)
})
/** A visit's start and end in minutes from midnight of the day it starts on;
 *  one running past midnight ends at 24:00. */
function visitSpanMinutes(v: { starts_at: string; ends_at: string }): [number, number] {
  const s = new Date(v.starts_at)
  const e = new Date(v.ends_at)
  const startMin = s.getHours() * 60 + s.getMinutes()
  if (e <= s) return [startMin, startMin]
  return [startMin, startOfDay(e).getTime() === startOfDay(s).getTime() ? e.getHours() * 60 + e.getMinutes() : 24 * 60]
}
// "Solo horario de apertura": the grid runs from the first hour anyone on
// screen works to the last, over the days on screen (and, under «Todas las
// clínicas», every clinic shown), and never cuts off a visit booked outside
// them (utils/calendarRows gridOpenHourRange). Off, it is 08:00 to closing --
// a switch, not the default, because the grey hours are also where a visit
// squeezed in before opening gets booked. Nobody's hours set for one of those
// days means there is nothing to fit to, and the usual range stands.
//
// Taken out on 6 Dec 2026 to keep the settings few, and back on 15 Dec: a
// clinic whose Tuesdays start at 17:00 faced nine grey hours and asked for it.
const openHourRange = computed(() => {
  if (!settings.openHoursOnly || viewMode.value === 'month') return null
  const days = viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value
  const windows: [string, string][] = []
  for (const d of days) {
    for (const clinicId of shownClinicIds.value) {
      const w = workingWindowsFor(d, clinicId)
      if (w === null) return null
      windows.push(...w)
    }
  }
  // Only what is drawn: a cancelled visit left hidden must not stretch it.
  const keys = new Set(days.map(toDateKey))
  const drawn = days.flatMap((d) => appointmentsByDay.value.get(toDateKey(d)) ?? []).filter(isApptVisible)
  const classes = classSessions.value.filter((c) => keys.has(toDateKey(new Date(c.starts_at))))
  return gridOpenHourRange(windows, [...drawn, ...classes].map(visitSpanMinutes))
})
const startHour = computed(() => openHourRange.value?.start ?? DEFAULT_START_HOUR)
const gridHours = computed(() => endHour.value - startHour.value)
const totalMin = computed(() => gridHours.value * 60)

// Keeps practitionerFilter pointing at a real, visible tab -- restores the
// last-used practitioner from localStorage when it's still valid for this
// clinic, otherwise falls back to the first tab (e.g. right after switching
// clinics, or on first load).
function ensureValidPractitionerFilter() {
  // The unassigned tab is only offered alongside real practitioner tabs
  // (below), so it counts as valid only while there is a tab bar to leave it
  // from -- otherwise switching to a clinic with no practitioners would strand
  // the calendar on a filter nothing can clear.
  const unassignedSelectable = clinicTeamMembers.value.length > 0
  const pseudo = (v: string) => (v === UNASSIGNED_PRACTITIONER || v === ALL_PRACTITIONERS) && unassignedSelectable
  if (pseudo(practitionerFilter.value)) return
  if (clinicTeamMembers.value.some((m) => m.id === practitionerFilter.value)) return
  const stored = localStorage.getItem(CALENDAR_PRACTITIONER_KEY) ?? ''
  const restorable = pseudo(stored) || clinicTeamMembers.value.some((m) => m.id === stored)
  practitionerFilter.value = (restorable ? stored : '') || (clinicTeamMembers.value[0]?.id ?? '')
}
watch(practitionerFilter, (v) => {
  if (v) localStorage.setItem(CALENDAR_PRACTITIONER_KEY, v)
})

// What the create forms should prefill their Practitioner select with. The
// unassigned tab is a filter, not a team member, so it prefills as no choice
// rather than as an id that matches no option (and no row in team_members).
const prefillPractitionerId = computed(() =>
  practitionerFilter.value === UNASSIGNED_PRACTITIONER || practitionerFilter.value === ALL_PRACTITIONERS ? '' : practitionerFilter.value,
)
/** One real practitioner's tab is open (not "everyone", not "no practitioner"). */
const singlePractitionerId = computed(() => (clinicTeamMembers.value.some((m) => m.id === practitionerFilter.value) ? practitionerFilter.value : null))

// A quick switch between clinics must not leave the first clinic's rooms as
// the columns of the second.
let roomsToken = 0
async function loadRooms() {
  const token = ++roomsToken
  const ids = shownClinicIds.value
  if (!ids.length) {
    loadedRooms.value = []
    return
  }
  let query = supabase.from('calendar_resources').select('id, name, clinic_id')
  query = ids.length === 1 ? query.eq('clinic_id', ids[0]) : query.in('clinic_id', ids)
  const { data, error } = await query.order('name')
  if (error) throw error
  if (token !== roomsToken) return
  loadedRooms.value = data ?? []
}

// `silent` reloads without the skeleton: after a step in the open panel the
// grid should update in place, not blink.
//
// patients.pending_forms is a computed field (a SQL function on the patient
// row), so "has forms to complete" rides in this same read -- no request of
// its own per range, none per block.
const APPOINTMENT_SELECT =
  'id, patient_id, room_id, practitioner_id, appointment_type_id, starts_at, ends_at, status, checked_in_at, flow_with_practitioner_at, flow_checkout_at, rescheduled, confirmation_status, confirmation_sent_at, reminder_sent_at, reminder_claimed_at, same_day_info_sent_at, created_at, deleted_at, note, source, patients(first_name, last_name, sticky_note, photo_storage_path, pending_forms, red_flags, tags, date_of_birth), appointment_types(name, color, default_price_cents), team_members(full_name, color), class_session_id, clinic_id'

// `keepClasses` is for the reload after a write to an appointment: the class
// sessions themselves only change through the class panels, which reload the
// whole range, so that reload leaves them as they are and saves the request
// -- provided the ones held are this range's (classesKey): a reload that
// overtakes a navigation still in flight voids its answer, classes included.
let classesKey = ''
async function loadAppointments(silent = false, keepClasses = false) {
  if (!store.currentClinicId) {
    appointments.value = []
    rangeFailed.value = false
    loading.value = false // or "No clinic selected" sits behind the skeleton
    loadToday() // clears today's panels too
    return
  }
  // A block carried into the next week keeps the grid drawn while that
  // week loads, rather than putting it behind placeholders.
  if (dragState.value) silent = true
  if (!silent) loading.value = true
  const rangeStart = viewMode.value === 'day' ? startOfDay(anchorDate.value) : weekStart.value
  const rangeEnd = viewMode.value === 'day' ? addDays(rangeStart, 1) : addDays(rangeStart, 7)

  const token = ++loadToken
  // One clinic, or every clinic of «Todas las clínicas».
  const clinicIds = shownClinicIds.value
  const rangeClassesKey = `${clinicIds.join(',')}|${rangeStart.toISOString()}|${rangeEnd.toISOString()}|${practitionerFilter.value}`
  const reuseClasses = keepClasses && classesKey === rangeClassesKey
  let query = supabase.from('appointments').select(APPOINTMENT_SELECT)
  query = clinicIds.length === 1 ? query.eq('clinic_id', clinicIds[0]) : query.in('clinic_id', clinicIds)
  query = query
    .gte('starts_at', rangeStart.toISOString())
    .lt('starts_at', rangeEnd.toISOString())
    .order('starts_at')
  if (practitionerFilter.value === UNASSIGNED_PRACTITIONER) query = query.is('practitioner_id', null)
  else if (practitionerFilter.value && practitionerFilter.value !== ALL_PRACTITIONERS) query = query.eq('practitioner_id', practitionerFilter.value)
  // The group classes on in the range, drawn as one block each (classBlocks).
  let classQuery = supabase
    .from('class_sessions')
    .select('id, clinic_id, room_id, practitioner_id, appointment_type_id, starts_at, ends_at, capacity, appointment_types(name, color), team_members!class_sessions_practitioner_id_fkey(full_name, color)')
  classQuery = clinicIds.length === 1 ? classQuery.eq('clinic_id', clinicIds[0]) : classQuery.in('clinic_id', clinicIds)
  classQuery = classQuery
    .is('cancelled_at', null)
    .gte('starts_at', rangeStart.toISOString())
    .lt('starts_at', rangeEnd.toISOString())
  if (practitionerFilter.value === UNASSIGNED_PRACTITIONER) classQuery = classQuery.is('practitioner_id', null)
  else if (practitionerFilter.value && practitionerFilter.value !== ALL_PRACTITIONERS) classQuery = classQuery.eq('practitioner_id', practitionerFilter.value)
  // A failed read never draws an empty week over the one on screen
  // (utils/supabaseFailures.ts reports it and the layout's toast says so).
  // A reload after a write leaves the grid as it was; a range being opened
  // stays on its placeholders and says it failed, with a retry (rangeFailed).
  let data: unknown
  let sessions: unknown
  try {
    ;[data, sessions] = await Promise.all([query.then(dataOrThrow), reuseClasses ? classSessions.value : classQuery.then(dataOrThrow)])
  } catch (e) {
    if (token !== loadToken) return
    if (!silent) rangeFailed.value = true
    console.error('calendar: appointments failed', e)
    return
  }
  if (token !== loadToken) return
  rangeFailed.value = false

  classSessions.value = (sessions as unknown as ClassSessionRow[] | null) ?? []
  classesKey = rangeClassesKey
  appointments.value = keepDraggedRow((data as unknown as AppointmentRow[]) ?? [])
  const patientIds = [...new Set(appointments.value.map((a) => a.patient_id))]
  const appointmentIds = appointments.value.map((a) => a.id)
  loading.value = false
  // Everything else a block draws -- the owing badge, "Sin próxima", the bono
  // count, how often a visit was moved, the markers, the waitlist offers on
  // freed slots -- is detail on blocks that are already right without it, so
  // the grid does not wait for it. One request (calendar_range_details) where
  // there were a dozen, each chunked by 150 ids. Balances and next visits are
  // per patient, not per range, so what the last range left behind is still
  // true for anyone in this one until it lands.
  loadRangeDetails(token, appointmentIds, patientIds, rangeStart, rangeEnd).catch((e) => console.error('calendar: range details failed', e))
  // Today's panels (glance, flow tracker) describe today whatever range is in
  // view, so paging through weeks does not refetch them -- only a first load,
  // a clinic switch or an edit marks them stale. Started once the grid has
  // drawn, not beside its queries: the grid is what the desk is waiting for,
  // and on a slow connection the extra requests held its skeleton up.
  if (todayStale) {
    todayStale = false
    const withTakings = todayTakingsStale
    todayTakingsStale = false
    loadToday(withTakings)
      .catch((e) => console.error('calendar: today failed', e))
      .finally(() => (todayLoaded.value = true)) // a failure shows zeros, not a placeholder forever
  }
}

type RangePackage = { patient_id: string; package_name: string; sessions_total: number; sessions_used: number; is_closed: boolean; purchased_at: string | null }
// What calendar_range_details returns: the rows of the selects it replaced,
// under the caller's own policies, each read below exactly as it was.
interface RangeDetails {
  visit_payments: VisitPaymentRows
  package_purchases: RangePackage[]
  /** Live bonos shared with these patients (a family bono), from 20261120093315. */
  shared_package_purchases: RangePackage[]
  reschedules: { appointment_id: string }[]
  balances: { patient_id: string | null; outstanding_cents: number | null }[]
  future_appointments: { id: string; patient_id: string }[]
  moves: MoveOut[]
  waitlist_offers: WaitlistOffer[]
  visit_markers: Database['public']['Functions']['care_plan_marked_visits']['Returns']
}
async function loadRangeDetails(token: number, appointmentIds: string[], patientIds: string[], rangeStart: Date, rangeEnd: Date) {
  // The ids go in the body, so a whole-clinic week of several hundred visits
  // is one request: as .in() filters they had to be cut into chunks of 150,
  // or the gateway refused the URL with 414.
  // Under «Todas las clínicas» the slots freed at the other clinics too: the
  // function reads one clinic's waitlist, and everything else it returns is
  // keyed by visit or patient rather than by clinic.
  const otherClinics = shownClinicIds.value.filter((id) => id !== store.currentClinicId)
  const otherOffers = otherClinics.length
    ? supabase
        .from('waitlist_entries')
        .select('id, clinic_id, offered_starts_at, offered_ends_at, offered_room_id, offered_practitioner_id, offer_expires_at, patients(first_name, last_name)')
        .in('clinic_id', otherClinics)
        .eq('status', 'offered')
        .gte('offered_starts_at', rangeStart.toISOString())
        .lt('offered_starts_at', rangeEnd.toISOString())
        .then(({ data }) => (data ?? []) as unknown as WaitlistOffer[])
    : Promise.resolve([] as WaitlistOffer[])
  const { data, error } = await supabase.rpc(
    'calendar_range_details' as never,
    {
      p_clinic_id: store.currentClinicId,
      p_account_id: store.accountId,
      p_from: rangeStart.toISOString(),
      p_to: rangeEnd.toISOString(),
      p_appointment_ids: appointmentIds,
      p_patient_ids: patientIds,
      // Also mark the last visit of a phase before a change of cadence (20261123101831).
      p_with_phase_end: true,
    } as never,
  )
  if (error) throw error
  const offersElsewhere = await otherOffers
  if (token !== loadToken) return
  const details = (data ?? {}) as unknown as Partial<RangeDetails>
  details.waitlist_offers = [...(details.waitlist_offers ?? []).map((o) => ({ ...o, clinic_id: store.currentClinicId })), ...offersElsewhere]

  applyLiveBalances(details.balances ?? [])
  applyFutureAppointmentIds(patientIds, details.future_appointments ?? [])
  applyBlockDetails(appointmentIds, details)
  applyVisitMarkers(details.visit_markers ?? [])
  await loadMovedAwayMarkers(token, details.moves ?? [])
}

// Which visits in range are a care plan's re-exam (utils/carePlanVisitMarkers.ts),
// and whether each is booked as the type the plan asks for. Numbered in the
// database across every visit the patient has, not just this range's.
const visitMarkerById = ref<Record<string, VisitMarkerView>>({})
function applyVisitMarkers(rows: RangeDetails['visit_markers']) {
  const map: Record<string, VisitMarkerView> = {}
  for (const m of rows) {
    map[m.appointment_id] = {
      visit: m.visit_number,
      label: visitMarkerLabel(m, t),
      mismatch: m.mismatch,
      expectedTypeId: m.expected_appointment_type_id,
      expectedTypeName: m.expected_type_name,
    }
  }
  visitMarkerById.value = map
}

// Where a visit used to be. Moving an appointment moves the row itself --
// nothing is left at the old time -- so the slot it held is drawn from
// appointment_reschedules: one faded marker per move out of this range, for
// the visit wherever it is now (often outside the range: moved to tomorrow).
// "Hide rescheduled" hides these markers, and only these; it used to hide
// the moved visits themselves, which made confirmed visits vanish from
// today and completed ones from past days.
const movedAwayMarkers = ref<AppointmentRow[]>([])
/** A move out of a slot in the range (appointment_reschedules), from calendar_range_details. */
interface MoveOut {
  id: string
  appointment_id: string
  from_starts_at: string
}
// The moves arrive with the range's details. A visit moved out of the range
// is not among its appointments, so those rows -- and only those -- are one
// more read, when there are any.
async function loadMovedAwayMarkers(token: number, moves: MoveOut[]) {
  const loaded = new Map(appointments.value.map((a) => [a.id, a]))
  const missing = [...new Set(moves.map((m) => m.appointment_id).filter((id) => !loaded.has(id)))]
  if (missing.length) {
    const rows = await fetchByIds(missing, (chunk) => {
      const clinicIds = shownClinicIds.value
      let q = supabase.from('appointments').select(APPOINTMENT_SELECT)
      q = (clinicIds.length === 1 ? q.eq('clinic_id', clinicIds[0]) : q.in('clinic_id', clinicIds)).in('id', chunk)
      if (practitionerFilter.value === UNASSIGNED_PRACTITIONER) q = q.is('practitioner_id', null)
      else if (practitionerFilter.value && practitionerFilter.value !== ALL_PRACTITIONERS) q = q.eq('practitioner_id', practitionerFilter.value)
      return q
    })
    if (token !== loadToken) return
    for (const a of rows as unknown as AppointmentRow[]) loaded.set(a.id, a)
  }
  const markers: AppointmentRow[] = []
  for (const m of moves) {
    const real = loaded.get(m.appointment_id)
    // Another clinic's visit, or one the practitioner filter leaves out.
    if (!real) continue
    const fromMs = Date.parse(m.from_starts_at)
    // Moved away and later back again: the visit is in that slot itself.
    if (fromMs === Date.parse(real.starts_at)) continue
    const durationMs = Date.parse(real.ends_at) - Date.parse(real.starts_at)
    markers.push({
      ...real,
      id: `moved-${m.id}`,
      starts_at: new Date(fromMs).toISOString(),
      ends_at: new Date(fromMs + durationMs).toISOString(),
      _movedFrom: real,
      _movedTo: real.starts_at,
    })
  }
  movedAwayMarkers.value = markers
}

// Bumped on every load, so a slow response for a range the user has already
// navigated away from cannot land on top of the current one.
let loadToken = 0
// Set by anything that could have changed today's visits; the next grid load
// refreshes today's panels and clears it. Starts set, for the first load.
let todayStale = true
// The day's takings ("Cobrado", "Facturado") are two more requests, and only
// a write that can move money changes them. Set with todayStale by anything
// that could; a write that cannot (a resize, a step in the flow tracker)
// refreshes today's visits and leaves the takings as they are.
let todayTakingsStale = true
/**
 * After a write: the grid in place, and today's panels, which the write may
 * have touched. Four requests -- the range's appointments and their details,
 * today's and theirs -- where it was the whole first load over again.
 * `money: false` when the write cannot have taken or charged anything.
 */
function reloadAfterChange({ money = true }: { money?: boolean } = {}) {
  listRefreshKey.value++
  todayStale = true
  if (money) todayTakingsStale = true
  return loadAppointments(true, true)
}

const visitPaymentById = ref<Record<string, VisitPayment>>({})
// Every bono each patient can draw from, their own and those shared with
// them; bonoForVisit picks out the live ones.
const packagesByPatient = ref<Record<string, RangePackage[]>>({})
const movedCountById = ref<Record<string, number>>({})
interface WaitlistOffer {
  id: string
  offered_starts_at: string
  offered_ends_at: string | null
  offered_room_id: string | null
  offered_practitioner_id: string | null
  offer_expires_at: string | null
  patients: { first_name: string; last_name: string | null } | null
  clinic_id?: string | null
}
const waitlistOffers = ref<WaitlistOffer[]>([])

// Second-rank detail -- how each visit was paid, the bono count, how often a
// visit was moved, the waitlist offers standing on freed slots.
function applyBlockDetails(appointmentIds: string[], details: Partial<RangeDetails>) {
  const packages = [...(details.package_purchases ?? []), ...(details.shared_package_purchases ?? [])]
  const reschedules = details.reschedules ?? []
  const offers = details.waitlist_offers ?? []

  visitPaymentById.value = visitPaymentsFromRows(appointmentIds, details.visit_payments)
  // Per patient, the packs tomorrow's visit could draw from (bonoForVisit):
  // a family bono shared with them counts as much as one of their own, and
  // holding two means the checkout asks which.
  const byPatient: typeof packagesByPatient.value = {}
  for (const p of packages) (byPatient[p.patient_id] ??= []).push(p)
  packagesByPatient.value = byPatient
  const moved: Record<string, number> = {}
  for (const r of reschedules) moved[r.appointment_id] = (moved[r.appointment_id] ?? 0) + 1
  movedCountById.value = moved
  waitlistOffers.value = offers.filter((o) => o.offered_starts_at)
}

// patient_live_balances.outstanding_cents: what the patient has unpaid. Only
// the owing side is ever drawn on the calendar -- a credit balance is not the
// front desk's problem at a glance, and it lives in the hover card and the
// panel.
//
// Not -balance_cents, which is what this read before. The balance is
// paid-minus-invoiced over the patient's whole history, so a child on a
// parent's bono carried a red badge for visits the parent had paid for: 49
// patients wore one, 10 owed anything. See utils/owing.ts.
const outstandingByPatient = ref<Record<string, number>>({})
function owesCents(patientId: string) {
  return Math.max(0, outstandingByPatient.value[patientId] ?? 0)
}

// --- Today, whatever day the grid is on ---
// "Today at a glance" and the flow tracker describe the real calendar day,
// not the day or week the grid is navigated to, so they load on their own.
// The glance mirrors PracticeHub's widget: "Booked" is every visit that
// belonged to today at some point (including ones since moved to another
// day), and the other four are a breakdown of that same total. The flow
// tracker covers the whole clinic whichever practitioner tab is open: it is
// who is in the building, and the building is shared.
const todayRows = ref<AppointmentRow[]>([])
const todayGlance = ref({ booked: 0, seen: 0, rescheduled: 0, cancelled: 0, missed: 0 })
const todayOwedByPatient = ref<Record<string, number>>({})
// Until the first answer, the glance and the tracker show placeholders, not
// zeros: "0 booked" on a full day reads as a fact.
const todayLoaded = ref(false)
// Collected and invoiced today, beside the counts -- for a role that can open
// the day sheet it comes from (Reports > Daily Transactions).
const takings = useDayTakings()
const seesTakings = computed(() => isRouteAllowed(store, '/reports/daily-transactions'))
let todayToken = 0
async function loadToday(withTakings = true) {
  const clinicId = store.currentClinicId
  if (!clinicId) {
    todayRows.value = []
    todayGlance.value = { booked: 0, seen: 0, rescheduled: 0, cancelled: 0, missed: 0 }
    todayLoaded.value = true
    return
  }
  const token = ++todayToken
  const start = startOfDay(new Date())
  const end = addDays(start, 1)
  if (seesTakings.value && withTakings) takings.load(clinicId, start, end)
  // Today's rows, and beside them calendar_today_details: the moves out of
  // today and what each patient waiting to pay owes. The balances used to be
  // a second round, once the rows said who was at checkout; the function
  // picks the same visits itself.
  const [{ data: rows }, details] = await Promise.all([
    supabase.from('appointments').select(APPOINTMENT_SELECT).eq('clinic_id', clinicId).gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at'),
    supabase.rpc(
      'calendar_today_details' as never,
      { p_clinic_id: clinicId, p_account_id: store.accountId, p_from: start.toISOString(), p_to: end.toISOString() } as never,
    ),
  ])
  if (token !== todayToken) return
  // A failure here leaves the counts without their moves and the tracker
  // without "debe", as a failed read of either did before; it does not take
  // today's visits with it.
  if (details.error) console.error('calendar: today details failed', details.error)
  const { moves = [], balances = [] } = (details.data ?? {}) as unknown as Partial<{
    moves: { appointment_id: string; to_starts_at: string }[]
    balances: { patient_id: string | null; outstanding_cents: number | null }[]
  }>
  // A deleted visit never happened; it is neither booked nor anyone's flow.
  const live = ((rows as unknown as AppointmentRow[]) ?? []).filter((a) => !a.deleted_at)
  const liveIds = new Set(live.map((a) => a.id))
  const movedAway = new Set(
    moves
      .filter((m) => (m.to_starts_at < start.toISOString() || m.to_starts_at >= end.toISOString()) && !liveIds.has(m.appointment_id))
      .map((m) => m.appointment_id),
  )
  todayGlance.value = {
    booked: live.length + movedAway.size,
    seen: live.filter((a) => a.status === 'completed').length,
    rescheduled: movedAway.size,
    cancelled: live.filter((a) => a.status === 'cancelled').length,
    missed: live.filter((a) => a.status === 'no_show').length,
  }
  todayRows.value = live
  todayLoaded.value = true

  // What each patient in the building owes, for the tracker's "debe X €".
  const paying = new Set(live.filter((a) => stageOf(a) === 'arrived').map((a) => a.patient_id))
  const owed: Record<string, number> = {}
  for (const b of balances) if (b.patient_id && paying.has(b.patient_id)) owed[b.patient_id] = Math.max(0, b.outstanding_cents ?? 0)
  todayOwedByPatient.value = owed
}
/** "32 %": whole numbers, es-ES spacing, of the day's Booked total. */
function glancePct(count: number) {
  const booked = todayGlance.value.booked
  return `${booked > 0 ? Math.round((count / booked) * 100) : 0}\u00a0%`
}
const takingsRows = computed(() =>
  seesTakings.value
    ? [
        { key: 'collected', label: t('Collected', 'Cobrado'), value: formatEur(takings.collectedCents.value) },
        { key: 'invoiced', label: t('Invoiced', 'Facturado'), value: formatEur(takings.invoicedCents.value) },
      ]
    : [],
)
const glanceRows = computed(() => [
  { key: 'booked', label: t('Booked', 'Reservadas'), value: String(todayGlance.value.booked), tone: 'text-ink-900' },
  { key: 'seen', label: t('Seen', 'Atendidas'), value: `${todayGlance.value.seen} (${glancePct(todayGlance.value.seen)})`, tone: 'text-success-text' },
  { key: 'rescheduled', label: t('Rescheduled', 'Reprogramadas'), value: `${todayGlance.value.rescheduled} (${glancePct(todayGlance.value.rescheduled)})`, tone: 'text-warning-text' },
  { key: 'cancelled', label: t('Cancelled', 'Canceladas'), value: `${todayGlance.value.cancelled} (${glancePct(todayGlance.value.cancelled)})`, tone: 'text-danger-text' },
  { key: 'missed', label: t('No-shows', 'No vinieron'), value: `${todayGlance.value.missed} (${glancePct(todayGlance.value.missed)})`, tone: 'text-ink-muted2' },
])

// The "Today" icon's tooltip: what its pill used to show, who is in now.
const todayToggleLabel = computed(() =>
  todayLoaded.value ? t(`Today in the clinic · ${flowRows.value.length} in`, `Hoy en la clínica · ${flowRows.value.length} dentro`) : t('Today in the clinic', 'Hoy en la clínica'),
)
const flowRows = computed<FlowRow[]>(() =>
  todayRows.value
    .map((a) => ({ a, stage: stageOf(a) }))
    .filter(({ stage }) => stage === 'arrived' || stage === 'withp')
    .map(({ a, stage }) => {
      const name = `${a.patients?.first_name ?? ''} ${a.patients?.last_name ?? ''}`.trim()
      // In at the check-in, or -- marked under a later step only -- at the
      // first of those it has.
      const inAt = a.checked_in_at ?? a.flow_with_practitioner_at ?? a.flow_checkout_at
      const booked = formatTime(a.starts_at)
      const owed = todayOwedByPatient.value[a.patient_id] ?? 0
      const parts =
        stage === 'withp' && a.flow_with_practitioner_at
          ? [t(`since ${formatTime(a.flow_with_practitioner_at)} · booked ${booked}`, `desde las ${formatTime(a.flow_with_practitioner_at)} · cita ${booked}`)]
          : [inAt ? t(`arrived ${formatTime(inAt)} · booked ${booked}`, `llegó ${formatTime(inAt)} · cita ${booked}`) : t(`booked ${booked}`, `cita ${booked}`)]
      if (owed > 0) parts.push(t(`owes ${formatEur(owed)}`, `debe ${formatEur(owed)}`))
      return { id: a.id, name, stage, sub: parts.join(' · ') }
    }),
)

function findVisit(id: string) {
  return appointments.value.find((a) => a.id === id) ?? todayRows.value.find((a) => a.id === id) ?? null
}
function openFromFlow(id: string, tab: 'summary' | 'billing' = 'summary') {
  const appt = findVisit(id)
  if (appt) openEditModal(appt, tab)
}
// The tracker's one step forward. Once the patient is in, the arrival is
// the only step there is, so the next thing is taking the money: the same
// checkout the list's "Cobrar" opens, never a write of its own.
async function advanceFromFlow(id: string) {
  const appt = findVisit(id)
  if (!appt || readOnly.value) return
  // A clinic that marks «En consulta»: a patient waiting goes in first.
  if (nextStepWithin(stageOf(appt), clinicCal.settings.value.flowSteps) === 'withp') {
    await listWrite(id, { flow_with_practitioner_at: new Date().toISOString() })
    return
  }
  if (can('billing_access')) openCheckout(appt)
  else openEditModal(appt, 'billing')
}
function applyLiveBalances(rows: RangeDetails['balances']) {
  const map: Record<string, number> = {}
  for (const b of rows) map[b.patient_id!] = b.outstanding_cents ?? 0
  outstandingByPatient.value = map
}

// Which of today's/this-view's appointments' patients have some OTHER
// upcoming appointment already on the books -- drives the calendar-with-X
// icon on a block ("no future appointment") so staff can spot who needs a
// follow-up booked without opening each patient.
const futureAppointmentIdsByPatient = ref<Record<string, Set<string>>>({})
// Who the map above has been asked about. The grid now draws before it
// answers, and absence from the map reads as "nothing booked" -- without
// this every block would wear "Sin próxima" until the answer landed.
const futureCheckedPatients = ref<Set<string>>(new Set())
// The rows are at most two future visits per patient -- not cancelled, not
// deleted (deleting leaves the row, still 'booked') -- which is all
// hasFutureAppointment asks: more than one, or one that is not this visit.
// Read whole, 150 patients to a request, a busy clinic's future could pass
// the API's 1,000-row cap, and the patients cut off wore "Sin próxima" with a
// visit booked.
function applyFutureAppointmentIds(patientIds: string[], rows: RangeDetails['future_appointments']) {
  const map: Record<string, Set<string>> = {}
  for (const a of rows) {
    ;(map[a.patient_id] ??= new Set()).add(a.id)
  }
  futureAppointmentIdsByPatient.value = map
  futureCheckedPatients.value = new Set(patientIds)
}
function hasFutureAppointment(appt: AppointmentRow) {
  if (!futureCheckedPatients.value.has(appt.patient_id)) return true // not known yet, so not flagged
  const ids = futureAppointmentIdsByPatient.value[appt.patient_id]
  if (!ids) return false
  return ids.size > 1 || !ids.has(appt.id)
}

// Its own counter, not loadToken: blocks reload alone after a block is
// saved, and that must not void an appointments load still in flight.
let blocksToken = 0
async function loadAvailabilityBlocks() {
  const token = ++blocksToken
  if (!store.currentClinicId) {
    availabilityBlocks.value = []
    calendarBands.value = []
    return
  }
  const rangeStart = viewMode.value === 'day' ? startOfDay(anchorDate.value) : weekStart.value
  const rangeEnd = viewMode.value === 'day' ? addDays(rangeStart, 1) : addDays(rangeStart, 7)

  const clinicIds = shownClinicIds.value
  const blocksQuery = supabase.from('availability_blocks').select('id, clinic_id, room_id, practitioner_id, starts_at, ends_at, note, color, series_id, kind')
  const bandsQuery = supabase.from('calendar_bands').select('id, clinic_id, room_id, practitioner_id, starts_at, ends_at, note, color, series_id')
  const [{ data, error }, bands] = await Promise.all([
    (clinicIds.length === 1 ? blocksQuery.eq('clinic_id', clinicIds[0]) : blocksQuery.in('clinic_id', clinicIds))
      .lt('starts_at', rangeEnd.toISOString())
      .gt('ends_at', rangeStart.toISOString())
      .order('starts_at'),
    (clinicIds.length === 1 ? bandsQuery.eq('clinic_id', clinicIds[0]) : bandsQuery.in('clinic_id', clinicIds))
      .lt('starts_at', rangeEnd.toISOString())
      .gt('ends_at', rangeStart.toISOString())
      .order('starts_at'),
  ])
  if (error) throw error
  if (token !== blocksToken) return
  availabilityBlocks.value = data ?? []
  // A band that cannot be read is a background missing, not a broken diary.
  calendarBands.value = (bands.data ?? []).map((b) => ({ ...b, kind: null, band: true }))
}

// The range in view: appointments and blocks side by side, not one after the
// other -- neither needs anything from the other.
function loadRange() {
  // The month view fetches its own month; the grid's range is not on screen.
  // Today's panels beside it still describe today, so they load as they
  // would after the grid.
  if (viewMode.value === 'month') {
    if (todayStale && store.currentClinicId) {
      todayStale = false
      todayTakingsStale = false
      loadToday()
        .catch((e) => console.error('calendar: today failed', e))
        .finally(() => (todayLoaded.value = true))
    }
    return Promise.resolve()
  }
  return Promise.all([loadAppointments(), loadAvailabilityBlocks().catch((e) => console.error('calendar: availability failed', e))])
}

// First paint used to be five round trips in a row (types/team -> rooms ->
// appointments -> balances -> blocks), and on the way the range was fetched
// two or three times over: restoring the saved view and then the saved
// practitioner each tripped the watcher below, the first time with no
// practitioner at all -- the whole clinic's week, thrown away.
//
// Now the page settles its view and practitioner before anything watches
// them, and asks for the range at the same time as the reference data
// whenever the practitioner it will show is already known (the one used last
// time). If the reference data then says that tab is gone, the filter moves
// and the watcher reloads; loadToken drops the stale answer.
const referenceLoaded = ref(false)
let mounted = false
onMounted(async () => {
  const clinicAtStart = store.currentClinicId
  const stored = localStorage.getItem(CALENDAR_PRACTITIONER_KEY)
  if (stored) practitionerFilter.value = stored
  const reference = loadReferenceData()
  ensureReminderSettings().catch((e) => console.error('calendar: reminder settings failed', e))
  const early = stored ? rangeKey() : null
  if (early) loadRange()
  await reference.catch((e) => console.error('calendar: reference data failed', e))
  referenceLoaded.value = true
  ensureValidPractitionerFilter()
  // The watchers below only start listening now, so the filter settling
  // above is not a second load.
  await nextTick()
  mounted = true
  // «Todas las clínicas» is only known once the memberships are: its rooms
  // are every clinic's, not the one calendar_reference brought.
  if (allClinicsOn.value) await loadRooms().catch((e) => console.error('calendar: rooms failed', e))
  // Anything that moved meanwhile -- the tab, or a click on Next while the
  // team was still loading -- means the early answer is for the wrong range.
  if (store.currentClinicId !== clinicAtStart) await onClinicChanged()
  else if (rangeKey() !== early) await loadRange()
  if (typeof route.query.appointment === 'string' && route.query.appointment) await openFromLink(route.query.appointment)
  // ?new=1: "+ Nuevo › Nueva cita" from another screen (AppNewMenu). Opens the
  // same panel as the toolbar's button, then drops the query so a reload or
  // Back does not open it again.
  if (route.query.new === '1') {
    await navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
    if (!readOnly.value) openCreateModal()
  }
})
function rangeKey() {
  return `${viewMode.value}|${toDateKey(anchorDate.value)}|${practitionerFilter.value}|${shownClinicIds.value.join(',')}`
}
async function onClinicChanged() {
  todayStale = true
  todayTakingsStale = true
  // Rooms are only the day view's columns; the practitioner tabs come from
  // the team already loaded, so the range need not wait for them.
  const roomsLoaded = loadRooms().catch((e) => console.error('calendar: rooms failed', e))
  const before = practitionerFilter.value
  ensureValidPractitionerFilter()
  // A changed filter reloads through the watcher below.
  await Promise.all([roomsLoaded, practitionerFilter.value === before ? loadRange() : null])
}
watch(() => store.currentClinicId, () => {
  if (mounted) onClinicChanged()
})
watch([viewMode, anchorDate, practitionerFilter], () => {
  if (!mounted) return
  loadRange()
})
// «Todas las clínicas» on or off (or a week/month taking it off): the other
// clinics' rooms, a practitioner tab that still exists, and the range.
watch(allClinicsOn, async () => {
  if (!mounted) return
  const before = practitionerFilter.value
  ensureValidPractitionerFilter()
  const roomsLoaded = loadRooms().catch((e) => console.error('calendar: rooms failed', e))
  // A changed view or filter reloads through the watcher above.
  await Promise.all([roomsLoaded, practitionerFilter.value === before ? loadRange() : null])
})

// Opening one visit from elsewhere (/calendar?appointment=<id>) -- a row in
// the patient's Appointments tab. The calendar moves to that visit's clinic,
// day and a practitioner tab that shows it, then opens its panel once the
// range holding it has loaded. Closing the panel leaves you on that day.
const pendingOpenId = ref<string | null>(null)
async function openFromLink(id: string) {
  const { data, error } = await supabase
    .from('appointments')
    .select('id, clinic_id, practitioner_id, starts_at, class_session_id')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle()
  if (route.query.appointment !== id) return
  navigateTo({ query: { ...route.query, appointment: undefined } }, { replace: true })
  if (error || !data) {
    if (error) console.error('calendar: linked appointment failed', error)
    showToast(t('That appointment is no longer in the calendar.', 'Esa cita ya no está en la agenda.'), 'error')
    return
  }
  // Already on screen under «Todas las clínicas»: no need to switch.
  const shown = allClinicsOn.value && shownClinicIds.value.includes(data.clinic_id)
  if (data.clinic_id && data.clinic_id !== store.currentClinicId && !shown && store.clinics.some((c) => c.id === data.clinic_id)) {
    store.setCurrentClinic(data.clinic_id)
    // The clinic watcher settles its own tab first, so the one chosen below wins.
    await nextTick()
  }
  // Keep the tab in use when it already shows the visit ("everyone", or its
  // own practitioner); otherwise its practitioner's tab, or everyone's when
  // that practitioner has no tab here any more.
  const own = data.practitioner_id ?? UNASSIGNED_PRACTITIONER
  if (clinicTeamMembers.value.length > 0 && practitionerFilter.value !== ALL_PRACTITIONERS && practitionerFilter.value !== own) {
    practitionerFilter.value = clinicTeamMembers.value.some((m) => m.id === data.practitioner_id) ? data.practitioner_id! : ALL_PRACTITIONERS
  }
  if (viewMode.value === 'month') viewMode.value = 'day'
  anchorDate.value = new Date(data.starts_at)
  if (data.class_session_id) {
    classPanelId.value = data.class_session_id
    return
  }
  pendingOpenId.value = data.id
  // Lets the watchers above start the range's load before looking for it.
  await nextTick()
  openPendingIfLoaded()
}
function openPendingIfLoaded() {
  const id = pendingOpenId.value
  if (!id || loading.value) return
  pendingOpenId.value = null
  const appt = appointments.value.find((a) => a.id === id)
  if (appt) openEditModal(appt)
}
watch(loading, openPendingIfLoaded)
watch(
  () => route.query.appointment,
  (id) => {
    if (mounted && typeof id === 'string' && id) openFromLink(id)
  },
)

// A clinic with no rooms (Settings -> Rooms) has one column a
// day, and it is not "Unassigned": there is nothing to assign a visit to.
// Headed "Sin asignar", it read as "these visits are missing something" --
// a clinic with two practitioners and no rooms then made a room per
// practitioner to fix it, and moved visits between those columns expecting
// the practitioner to follow, which it does not. So with no rooms the
// column has no name and the room-label rows are not drawn at all.
const hasRooms = computed(() => (allClinicsOn.value ? loadedRooms.value.some((r) => shownClinicIds.value.includes(r.clinic_id ?? '')) : rooms.value.length > 0))
// With rooms, "Unassigned" only takes a column while a visit on screen has no
// room: empty, it was a whole column of nothing on most days (canvas
// "Calendario — lujo y simplicidad", 6 Dec 2026). With no rooms it is the
// only column there is.
// Anything the grid draws there counts: a visit, a class or a moved-away
// marker with no room (columnRows), a slot freed by a cancellation and
// offered to the waitlist, and a new visit being booked with no room.
// Under «Todas las clínicas» each clinic has its own (utils/calendarClinics).
function unassignedInUse(clinicId: string | null | undefined) {
  const none = noRoomColumn(clinicId, allClinicsOn.value)
  for (const [key, rows] of columnRows.value) {
    if (key.endsWith(`|${none}`) && rows.length) return true
  }
  if (waitlistOffers.value.some((o) => !o.offered_room_id && colIdOf(null, o.clinic_id) === none)) return true
  return !!(modalOpen.value && modalMode.value === 'create' && prefill.value && !prefill.value.roomId && colIdOf(null, prefill.value.clinicId) === none)
}
interface DayColumn { id: string; name: string; clinicId: string | null; lastOfClinic?: boolean }
function columnsOfClinic(clinicId: string | null | undefined): DayColumn[] {
  const own = roomsAt(clinicId)
  const cid = clinicId ?? store.currentClinicId
  const named = own.map((r) => ({ id: r.id, name: r.name, clinicId: cid }))
  if (own.length > 0 && !unassignedInUse(cid)) return named
  return [...named, { id: noRoomColumn(cid, allClinicsOn.value), name: own.length > 0 ? t('Unassigned', 'Sin asignar') : '', clinicId: cid }]
}
// «Todas las clínicas»: each clinic's columns, as that clinic's day view
// draws them, side by side in the menu's order. A visit is booked into, and
// dropped onto, the clinic of the column it lands in.
const dayClinicGroups = computed(() =>
  allClinicsOn.value
    ? shownClinics.value.map((c) => {
        const columns = columnsOfClinic(c.id)
        columns[columns.length - 1] = { ...columns[columns.length - 1], lastOfClinic: true }
        return { id: c.id, name: c.name, columns }
      })
    : [],
)
const dayColumns = computed<DayColumn[]>(() => (allClinicsOn.value ? dayClinicGroups.value.flatMap((g) => g.columns) : columnsOfClinic(store.currentClinicId)))
/** The column a visit (or anything else with a room) is drawn in. */
function colIdOf(roomId: string | null | undefined, clinicId: string | null | undefined) {
  return columnOf(roomId, clinicId ?? store.currentClinicId, allClinicsOn.value)
}
/** Whose clinic a column is: a room's, or that of its «Sin asignar». */
function clinicOfCol(columnId: string): string | null {
  if (isNoRoomColumn(columnId)) return clinicOfNoRoomColumn(columnId) ?? store.currentClinicId
  return loadedRooms.value.find((r) => r.id === columnId)?.clinic_id ?? store.currentClinicId
}
// The visits of one clinic on the day on screen, for its header.
function clinicVisitCount(clinicId: string) {
  return (appointmentsByDay.value.get(toDateKey(anchorDate.value)) ?? []).filter((a) => a.clinic_id === clinicId && a.status !== 'cancelled' && !a.deleted_at && !a.class_session_id).length
}
// A clinic's first column carries what is said once per clinic (the online
// hours' label, a whole-clinic band's name): ci === 0 with one clinic.
function firstOfClinic(ci: number) {
  return ci === 0 || dayColumns.value[ci - 1]?.clinicId !== dayColumns.value[ci]?.clinicId
}
// «Solo esta» in a clinic's header: back to that one clinic.
function showOnlyClinic(clinicId: string) {
  pickCalendarClinic(clinicId)
}
// Each column of a grouped day shares the width equally, and a clinic's header
// takes as many shares as it has columns: flex bases in proportion to the
// shares, so the 1px borders between columns do not push the headers out of
// line with the columns under them.
function groupedColumnStyle(shares = 1) {
  return allClinicsOn.value ? { flex: `${shares} 1 ${shares}px`, minWidth: '0' } : undefined
}
const DAY_COL_MIN_PX = 220
const GROUPED_DAY_COL_MIN_PX = 150
const CLINIC_HEADER_PX = 34
const dayHeaderPx = computed(() => (hasRooms.value ? DAY_HEADER_PX : 0) + (allClinicsOn.value ? CLINIC_HEADER_PX : 0))
const weekHeaderPx = computed(() => (hasRooms.value ? WEEK_HEADER_PX : WEEK_HEADER_PX - WEEK_ROOM_ROW_PX))
// Each room sub-column of the week: as wide as the screen allows up to
// WEEK_ROOM_COL_PX, no narrower than WEEK_ROOM_COL_MIN_PX (past that, scroll).
// 58 is the hour gutter, and each day column draws a 1px border on top of
// its sub-columns: left out, the week overflowed by a pixel or two whenever
// the division came out nearly whole. Before the grid is measured, the old
// width.
const weekColPx = computed(() => {
  const days = visibleWeekDays.value.length
  const cols = days * dayColumns.value.length
  if (!weekScrollerWidth.value || !cols) return WEEK_ROOM_COL_PX
  return Math.max(WEEK_ROOM_COL_MIN_PX, Math.min(WEEK_ROOM_COL_PX, Math.floor((weekScrollerWidth.value - 58 - days) / cols)))
})

function blockLabel(block: AvailabilityBlock) {
  if (block.note) return block.note
  const who = block.practitioner_id ? teamMembers.value.find((m) => m.id === block.practitioner_id)?.full_name : null
  // A break, training or meeting says so ("Descanso"); a plain block says whose.
  const kind = blockKindName(block.kind)
  if (kind) return who ? `${t(kind.en, kind.es)} · ${who}` : t(kind.en, kind.es)
  if (who) return t(`Blocked for ${who}`, `Bloqueado para ${who}`)
  return block.room_id === null ? t('Blocked (whole clinic)', 'Bloqueado (toda la clínica)') : t('Blocked', 'Bloqueado')
}

// A block's own colour (availability_blocks.color) reaches its CSS as a
// variable; .cal-blocked-tinted mixes it into the stripes against the surface
// token, so it reads in both themes. No colour: the grey stripes as before.
function blockTint(block: AvailabilityBlock): Record<string, string> {
  return block.color ? { '--block-color': block.color } : {}
}
function blocksForRoom(roomId: string) {
  return availabilityBlocks.value.filter((b) => inColumn(b, roomId) && blockAppliesToFilter(b))
}
// A practitioner's own block shows on their tab and on the whole-clinic one,
// where its label ("Bloqueado para Marta") says whose it is.
function blockAppliesToFilter(b: AvailabilityBlock) {
  return b.practitioner_id === null || b.practitioner_id === practitionerFilter.value || practitionerFilter.value === ALL_PRACTITIONERS
}
function openBlockCreateModal(roomId?: string) {
  blockPrefill.value = { date: toDateKey(anchorDate.value), time: '09:00', roomId: roomId ?? '' }
  editingBlock.value = null
  blockModalOpen.value = true
}
// The clinic a block being made or edited belongs to: its own, or the
// column's it was drawn in (all clinics on screen), or the sidebar's.
const blockClinicId = computed(() => editingBlock.value?.clinic_id ?? blockPrefill.value?.clinicId ?? store.currentClinicId)
function openBlockEditModal(block: AvailabilityBlock) {
  editingBlock.value = block
  blockModalOpen.value = true
}
async function onBlockSaved() {
  blockModalOpen.value = false
  await loadAvailabilityBlocks()
}
// The absence panel blocked their days and moved or cancelled visits: both show.
function refreshAfterAbsence() {
  loadRange()
}

function isApptVisible(appt: AppointmentRow) {
  if (appt.status === 'cancelled' && !settings.showCancelled) return false
  if (appt.status === 'no_show' && settings.hideNoShows) return false
  // A moved visit is a real visit wherever it now sits, so it always shows.
  // What "Hide rescheduled" hides is the marker left at its old slot.
  if (appt._movedFrom) {
    if (settings.hideRescheduled) return false
    return isApptVisible(appt._movedFrom)
  }
  if (appt.deleted_at && settings.hideDeleted) return false
  return true
}

// The loaded range grouped by calendar day, once per change to it. Every
// column, day header and count used to filter the whole list for itself, on
// every render -- and the grid renders on every slot the pointer crosses, so
// a whole-clinic week re-parsed each start time thousands of times a second.
const appointmentsByDay = computed(() => {
  const byDay = new Map<string, AppointmentRow[]>()
  for (const a of appointments.value) {
    const key = toDateKey(new Date(a.starts_at))
    const rows = byDay.get(key)
    if (rows) rows.push(a)
    else byDay.set(key, [a])
  }
  return byDay
})

// Best-effort practitioner line under a room's column header (the app has
// no fixed room->practitioner assignment, so this reflects whoever's
// actually booked in that room today). Everyone booked there, not the first
// one found: a shared room read as one person's. And nothing under
// "Unassigned", which is not a room anyone works in -- named after whoever
// had a visit without a room, it read as that person's column.
function roomPractitionerLabel(roomId: string) {
  if (isNoRoomColumn(roomId)) return ''
  const names = [...new Set(appointments.value.filter((a) => a.room_id === roomId && a.team_members?.full_name).map((a) => a.team_members!.full_name))]
  if (names.length > 2) return t(`${names.length} practitioners`, `${names.length} profesionales`)
  return names.join(' · ')
}

// The grid's vertical scale: where each hour starts (utils/calendarRows).
// Every hour the same height in columns mode; in rows mode an hour grows to
// fit the most visits any column on screen has starting in it. Everything
// that turns a time into a position, or a position into a time, goes
// through these -- never hours x hourPx, which is only true of the first.
// Held still while a visit is dragged in rows mode: the hours would
// otherwise grow and shrink under the pointer as the visit changes hour,
// and the time under the pointer with them.
let heldTops: HourTops | null = null
// Stretched band by band at the clinic's slot lines (gridBandMinutes), not
// hour by hour: every row then sits between its own slot's line and the next.
function rowsTops(hourPx: number, rowPx: number, days: Date[]) {
  const keys = new Set(days.map(toDateKey))
  const band = gridBandMinutes(SLOT_MIN.value)
  const bands = (gridHours.value * 60) / band
  const rows = new Array<number>(bands).fill(0)
  for (const [key, list] of rowsByColumn.value) {
    if (!keys.has(key.split('|')[0])) continue
    gridRowsPerHour(list.map((a) => minuteOfGrid(a.starts_at)), bands, band).forEach((n, h) => (rows[h] = Math.max(rows[h], n)))
  }
  return gridStretchedTops(hourPx, rows, rowPx, band)
}
const dayTops = computed<HourTops>(() => {
  if (dragState.value && heldTops && viewMode.value === 'day') return heldTops
  if (!rowsMode.value || viewMode.value !== 'day') return gridLinearTops(gridHours.value, DAY_HOUR_PX.value)
  if (placesOn.value) {
    // A band as tall as the most rows any column plans for it, places included.
    const rows = new Array<number>(dayPlaceBands.value).fill(0)
    for (const plan of dayPlacePlans.value.values()) plan.rowsPerBand.forEach((n, h) => (rows[h] = Math.max(rows[h], n)))
    return gridStretchedTops(DAY_HOUR_PX.value, rows, DAY_ROW_PX, dayPlaceBand.value)
  }
  return rowsTops(DAY_HOUR_PX.value, DAY_ROW_PX, [anchorDate.value])
})
const weekTops = computed<HourTops>(() => {
  if (dragState.value && heldTops && viewMode.value !== 'day') return heldTops
  if (!rowsMode.value || viewMode.value === 'day' || viewMode.value === 'month') return gridLinearTops(gridHours.value, WEEK_HOUR_PX.value)
  return rowsTops(WEEK_HOUR_PX.value, WEEK_ROW_PX, visibleWeekDays.value)
})

/** Minutes from the grid's first hour to a time, on its own day. */
function minuteOfGrid(iso: string) {
  const d = new Date(iso)
  return d.getHours() * 60 + d.getMinutes() - startHour.value * 60
}
function timeToPx(iso: string, tops: HourTops) {
  return Math.max(0, gridYAt(tops, minuteOfGrid(iso)))
}
function durationToPx(startIso: string, endIso: string, tops: HourTops, minFloor: number) {
  const start = minuteOfGrid(startIso)
  const mins = (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000
  return Math.max(minFloor, gridYAt(tops, start + mins) - gridYAt(tops, start))
}
/** A slot of the clinic's length starting `min` minutes into the grid. */
function slotTop(tops: HourTops, min: number) {
  return gridYAt(tops, min)
}
function slotHeight(tops: HourTops, min: number) {
  return gridYAt(tops, min + SLOT_MIN.value) - gridYAt(tops, min)
}

// The last top is where the grid ends, whatever its bands.
const dayGridHeight = computed(() => dayTops.value[dayTops.value.length - 1])
const weekGridHeight = computed(() => weekTops.value[weekTops.value.length - 1])
const hourMarks = computed(() => Array.from({ length: gridHours.value }, (_, i) => startHour.value + i))
function hourLabel(h: number) {
  return `${pad(h)}:00`
}
// m is minutes elapsed since the grid's first hour, startHour (matches slotMarks below).
function slotLabel(m: number) {
  const total = startHour.value * 60 + m
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

// Sub-hour gridlines at the clinic's own slot size (commonly 15 or 30min),
// drawn lighter than the hour lines so the grid reads as one visual scale
// like PracticeHub's, rather than only marking full hours.
const slotMarks = computed(() => {
  const marks: number[] = []
  for (let m = SLOT_MIN.value; m < totalMin.value; m += SLOT_MIN.value) {
    if (m % 60 !== 0) marks.push(m)
  }
  return marks
})

// Which hours are greyed out as "nobody working".
//
// On one practitioner's tab that is their own schedule (Settings -> Team),
// with the clinic's hours standing in only for someone who never set any. On
// the whole-clinic and no-practitioner tabs it is the union of everyone
// assigned here: an hour is only closed if NO ONE works it. null means
// "unrestricted" -- nobody configured anything that could close an hour --
// and then nothing is hatched, same opt-in rule as before.
//
// Per clinic: under «Todas las clínicas» each group of columns is hatched by
// its own clinic's hours and the hours its practitioners work there.
function workingWindowsFor(date: Date, clinicId: string | null = store.currentClinicId): [string, string][] | null {
  const clinicHours = clinicHoursOf(clinicId)
  const here = clinicTeamMembersAt(clinicId)
  const pid = singlePractitionerId.value
  if (pid) {
    // Their tab, at a clinic they are not assigned to: nobody of theirs works here.
    const member = here.find((m) => m.id === pid)
    if (!member && allClinicsOn.value) return []
    const hours = member?.business_hours ?? null
    const dateKey = dateKeyFor(date)
    if (!dayHoursOn(hours, dateKey) && !hasBusinessHoursConfigured(clinicHours) && !hasBusinessHoursConfigured(hours)) return null
    return practitionerWindowsForDay(windowsForDay(date, clinicHours), hours, dayKeyFor(date), dateKey)
  }
  return unionWorkingWindows(date, clinicHours, here.map((m) => m.business_hours))
}

function isWorkingTime(date: Date, clinicId: string | null = store.currentClinicId): boolean {
  const windows = workingWindowsFor(date, clinicId)
  return windows === null || withinWindows(date.getHours() * 60 + date.getMinutes(), windows)
}
// Whether a time is outside the hours of the practitioner an appointment
// actually belongs to.
//
// isWorkingTime above answers what the GRID should hatch, and on anything but
// a single practitioner's tab that is the union of everyone working -- an
// hour is only closed when nobody works it. Right for shading, wrong for a
// move: it says Wednesday 09:30 is open because Natacha works it, while the
// appointment being dropped there belongs to Jordana, who does not. Lauren
// McCoy was reassigned to Jordana and then moved twice inside her Wednesday
// morning, and neither step said anything.
//
// teamMembers rather than clinicTeamMembers: a practitioner not assigned to
// the clinic being viewed would otherwise fall back to the clinic's hours,
// which is the same silent pass this is fixing.
function apptOutsideWorkingHours(at: Date, practitionerId: string | null, clinicId: string | null = store.currentClinicId): boolean {
  return outsideWorkingHours(
    at,
    clinicHoursOf(clinicId),
    (teamMembersAt(clinicId).find((m) => m.id === practitionerId)?.business_hours ?? null) as BusinessHours | null,
  )
}

// Closed stretches of one day as merged rects, so a closed morning is one
// hatched band carrying one "Fuera de horario" label rather than a stack of
// slot-sized stripes. Worked out at the clinic's slot size, so a lunch break
// ending at :30 still hatches correctly.
function closedSlotRects(forDate: Date, tops: HourTops, clinicId: string | null) {
  const windows = workingWindowsFor(forDate, clinicId)
  if (windows === null) return []
  const rects: { top: number; height: number }[] = []
  for (let m = 0; m < totalMin.value; m += SLOT_MIN.value) {
    if (withinWindows(startHour.value * 60 + m, windows)) continue
    const top = slotTop(tops, m)
    const slotPx = slotHeight(tops, m)
    const last = rects[rects.length - 1]
    if (last && Math.abs(last.top + last.height - top) < 0.5) last.height += slotPx
    else rects.push({ top, height: slotPx })
  }
  return rects
}
// Per day on screen, at the current view's scale -- every room column of a
// day shares its day's rects, so they are worked out once, not per column.
// Keyed by day and clinic: a grouped day has one set per clinic.
const closedRectsByDay = computed(() => {
  const tops = topsForView()
  const days = viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value
  return new Map(days.flatMap((d) => shownClinicIds.value.map((c) => [`${toDateKey(d)}|${c}`, closedSlotRects(d, tops, c)] as const)))
})
function closedRectsFor(day: Date, clinicId: string | null = store.currentClinicId) {
  return closedRectsByDay.value.get(`${toDateKey(day)}|${clinicId}`) ?? []
}

// The hours kept for booking a type online (utils/calendarBookingWindows),
// tinted in that type's colour so the front desk sees them before filling
// them with something else. Who counts is who the hatching counts: the
// practitioner on their own tab, everyone assigned here on the clinic's --
// each with the hours they work, since a window is only offered inside them.
function practitionerDaysFor(date: Date, clinicId: string | null): PractitionerDay[] {
  const clinicHours = clinicHoursOf(clinicId)
  const pid = singlePractitionerId.value
  const here = clinicTeamMembersAt(clinicId)
  const members = pid ? here.filter((m) => m.id === pid) : here
  return members.map((m) => ({
    id: m.id,
    working: hoursKnownOn(date, clinicHours, m.business_hours) ? practitionerWindowsOn(date, clinicHours, m.business_hours) : null,
  }))
}
function hhmmMinutes(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + (m || 0)
}
function bookingBandRects(forDate: Date, tops: HourTops, clinicId: string | null) {
  return onlineBookingBands(appointmentTypes.value, dayKeyFor(forDate), practitionerDaysFor(forDate, clinicId)).flatMap((band) => {
    const from = Math.max(0, hhmmMinutes(band.from) - startHour.value * 60)
    const to = Math.min(totalMin.value, hhmmMinutes(band.to) - startHour.value * 60)
    if (to <= from) return []
    const top = gridYAt(tops, from)
    return [{ key: `${band.from}-${band.to}`, top, height: gridYAt(tops, to) - top, color: band.types[0].color, label: band.types.map((x) => x.name).join(' · ') }]
  })
}
// Where the clinic painted a band of its own, it says what that time is for:
// the automatic one from the online hours is not drawn under it as well.
const bookingBandsByDay = computed(() => {
  const tops = topsForView()
  const days = viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value
  return new Map(
    days.flatMap((d) =>
      shownClinicIds.value.map((c) => {
        const painted = paintedBandsOnDay(d)
          .filter((b) => (b.clinic_id ?? store.currentClinicId) === c)
          .map((b) => blockBoxOnDay(b, d, tops, 0))
        const auto = bookingBandRects(d, tops, c).filter((r) => !painted.some((p) => p.top < r.top + r.height && p.top + p.height > r.top))
        return [`${toDateKey(d)}|${c}`, auto] as const
      }),
    ),
  )
})
function paintedBandsOnDay(day: Date) {
  const dayStart = startOfDay(day).getTime()
  const dayEnd = addDays(startOfDay(day), 1).getTime()
  return calendarBands.value.filter((b) => blockAppliesToFilter(b) && new Date(b.starts_at).getTime() < dayEnd && new Date(b.ends_at).getTime() > dayStart)
}
// The bands in one day's column: its own room's, and the whole clinic's.
function paintedBandsFor(day: Date, roomId: string) {
  return paintedBandsOnDay(day).filter((b) => inColumn(b, roomId))
}
// A block or band in a column: on its room, or on the whole of the column's
// clinic (no room). Blocks of several clinics are loaded under «Todas».
function inColumn(b: { room_id: string | null; clinic_id?: string | null }, columnId: string) {
  if (b.room_id !== null) return b.room_id === columnId
  return (b.clinic_id ?? store.currentClinicId) === clinicOfCol(columnId)
}
// A soft wash of its colour with a solid edge, like the online hours, so the
// visits on it stay the loudest thing. No colour: a grey wash.
function paintedBandStyle(band: AvailabilityBlock, day: Date, tops: HourTops) {
  const box = blockBoxOnDay(band, day, tops, 0)
  const c = band.color ?? 'rgb(var(--color-ink-500))'
  return { top: `${box.top}px`, height: `${box.height}px`, background: `color-mix(in srgb, ${c} 16%, transparent)`, boxShadow: `inset 3px 0 0 ${c}` }
}
// A whole-clinic band names itself once, in the day's first column.
function paintedBandLabelled(band: AvailabilityBlock, columnIndex: number) {
  return band.room_id !== null || columnIndex === 0
}
function bookingBandsFor(day: Date, clinicId: string | null = store.currentClinicId) {
  return bookingBandsByDay.value.get(`${toDateKey(day)}|${clinicId}`) ?? []
}
// A wash of the type's colour, light enough not to drown the visits booked
// on it, with a solid edge down the day's first column so a pale type still
// reads against the grid. The edge only there: repeated on every room column
// it read as stripes rather than one stretch of the day.
function bookingBandStyle(band: { top: number; height: number; color: string }, firstColumn: boolean) {
  return {
    top: `${band.top}px`,
    height: `${band.height}px`,
    background: `color-mix(in srgb, ${band.color} 14%, transparent)`,
    boxShadow: firstColumn ? `inset 3px 0 0 ${band.color}` : undefined,
  }
}

// Placeholder visits while a range loads: a few per column at fixed, varied
// times, so the skeleton reads as a diary rather than as stripes. Hours
// nobody works stay hatched and empty, as they will be once it loads.
const SKELETON_BLOCKS: [number, number][][] = [
  [[1, 1], [2.5, 0.5], [4, 1], [6.5, 1.5]],
  [[0.5, 1], [3, 1], [5.5, 0.5], [8, 1]],
  [[2, 1.5], [4.5, 1], [7.5, 0.5], [9, 1]],
  [[1.5, 0.5], [3.5, 1.5], [7, 1]],
]
function skeletonBlocks(index: number, tops: HourTops, day?: Date, clinicId: string | null = store.currentClinicId) {
  const closed = day ? closedRectsFor(day, clinicId) : []
  return SKELETON_BLOCKS[index % SKELETON_BLOCKS.length]
    .map(([at, hours]) => ({ top: gridYAt(tops, at * 60) + 1, height: gridYAt(tops, (at + hours) * 60) - gridYAt(tops, at * 60) - 3 }))
    .filter((b) => !closed.some((r) => b.top < r.top + r.height && b.top + b.height > r.top))
}
// Before the rooms are known: three columns for a day, one per day for a week.
const skeletonColumns = computed<(Date | null)[]>(() => (viewMode.value === 'day' ? [null, null, null] : visibleWeekDays.value))
// The unassigned column is usually empty; placeholders there would promise
// visits that are not coming. Unless it is the only column there is.
function skeletonInColumn(roomId: string) {
  return !isNoRoomColumn(roomId) || roomsAt(clinicOfCol(roomId)).length === 0
}

// --- Stage, block, counts ---
// One stage per appointment, from utils/appointmentStage -- the block, the
// counts row and the day headers all read it from there. The clinic's
// reminder setting decides whether a visit nobody has asked about yet is
// "Sin confirmar" (a reminder is coming) or "Confirmada"; a class's block is
// not a visit and has no reminder of its own.
const { settings: reminderSettings, ensure: ensureReminderSettings } = useReminderSettings()
function stageOf(appt: AppointmentRow): AppointmentStage {
  return appointmentStage(appt, appt._class ? null : reminderSettings.value)
}

// Whether the visit's charge is recorded (a receipt or a bono session); null
// until the range's payment details have arrived.
function chargedOf(appt: AppointmentRow): boolean | null {
  const payment = visitPaymentById.value[appt.id]
  if (!payment) return null
  return payment.kind !== 'none' && payment.kind !== 'void'
}
function unprocessedOf(appt: AppointmentRow): boolean {
  return !appt.deleted_at && !appt._class && isUnprocessedVisit(stageOf(appt), appt.ends_at, chargedOf(appt), now.value, freeVisitOf(appt))
}
// A visit of a type that costs nothing: closing it is all there is to process
// (isProcessedVisit). Not a class place, whose price lives on the class, and
// not a visit with no type, which may well be charged by hand.
function freeVisitOf(appt: AppointmentRow): boolean {
  return !appt._class && !!appt.appointment_type_id && priceFor(appt) === 0
}

function firstName(full: string | null | undefined) {
  return (full ?? '').trim().split(/\s+/)[0] || null
}

// On the whole-clinic tab each block carries its practitioner's initials in
// their colour, and each tab carries the same badge, so the tab bar is the
// grid's legend. The initials are the shortest that tell THIS clinic's team
// apart: "L" unless two people start with L.
const badgeLabels = computed(() => practitionerBadgeLabels(clinicTeamMembers.value))
function practitionerBadgeFor(id: string | null, member: { full_name: string; color: string } | null) {
  if (!id || !member) return { initials: '', color: null, name: null }
  // Someone not on this clinic's team (they moved clinic since) still gets
  // initials, worked out against the team they are being read beside.
  const initials = badgeLabels.value.get(id) ?? practitionerBadgeLabels([...clinicTeamMembers.value, { id, full_name: member.full_name }]).get(id) ?? '?'
  return { initials, color: member.color || null, name: member.full_name }
}

// Built once per appointment per change, not on every render: a fresh object
// each time re-rendered every block on the grid whenever anything on the
// page moved -- the pointer crossing a slot was enough.
const blockViewById = computed(() => {
  const views = new Map<string, BlockView>()
  for (const a of appointments.value) views.set(a.id, buildBlockView(a))
  return views
})
function blockView(appt: AppointmentRow): BlockView {
  // Today's rows (the flow tracker's) can be outside the range on screen.
  return blockViewById.value.get(appt.id) ?? buildBlockView(appt)
}
function buildBlockView(appt: AppointmentRow): BlockView {
  // A deleted visit only reaches the grid with "Hide deleted" off, and it
  // used to be drawn exactly like a live one: deleting it seemed to do
  // nothing, and a clinic with the switch off on one browser saw visits the
  // front desk had removed. It takes a cancelled visit's look instead --
  // struck, faded, dashed -- and drops the flags a cancelled one drops
  // (forms pending, no next visit). The pill says "Eliminada".
  const stage = appt.deleted_at ? 'cancelled' : stageOf(appt)
  const payment = visitPaymentById.value[appt.id] ?? { kind: 'none' as const }
  // The flags this person switched off are dropped before the block decides
  // what fits. The "moved N times" mark is no longer drawn on the block (the
  // calendar redesign took it off): a move count said little the history does
  // not. The visit's own note, or the patient's, is, as an icon (clinic request, 7 Dec 2026: the
  // desk could not tell which visits carried one without hovering each); the
  // text stays the hover card's and the panel's.
  return applyCalendarAvisos({
    id: appt.id,
    name: `${appt.patients?.first_name ?? ''} ${appt.patients?.last_name ?? ''}`.trim(),
    shortName: shortPatientName(appt.patients?.first_name, appt.patients?.last_name),
    firstName: appt.patients?.first_name?.trim(),
    lastName: appt.patients?.last_name?.trim(),
    stage,
    deleted: !!appt.deleted_at,
    processed: !appt.deleted_at && isProcessedVisit(stage, chargedOf(appt), freeVisitOf(appt)),
    arrivedAt: appt.checked_in_at ? formatTime(appt.checked_in_at) : null,
    timeLabel: formatTime(appt.starts_at),
    typeName: appt.appointment_types?.name ?? null,
    typeColor: appt.appointment_types?.color ?? null,
    practitionerName: firstName(appt.team_members?.full_name),
    owesCents: owesCents(appt.patient_id),
    bono: bonoForVisit(payment, packagesByPatient.value[appt.patient_id]),
    hasNote: !appt.deleted_at && !!calendarNoteSource(appt.note, appt.patients?.sticky_note),
    noteFrom: calendarNoteSource(appt.note, appt.patients?.sticky_note) ?? undefined,
    pendingForms: pendingFormsFlag(stage, appt.starts_at, appt.patients?.pending_forms, now.value),
    redFlags: appt.patients?.red_flags?.trim() || null,
    tags: appt.patients?.tags ?? [],
    movedCount: 0,
    noNext: needsNextBookingFlag(stage, appt.starts_at, hasFutureAppointment(appt), now.value),
    // Not on a visit that did not happen: nobody is there to wish it to.
    birthday: !appt.deleted_at && stage !== 'cancelled' && stage !== 'noshow' && isBirthdayOn(appt.patients?.date_of_birth, toDateKey(new Date(appt.starts_at))),
    marker: visitMarkerById.value[appt.id] ?? null,
    // The gear's "Profesional en la cita" off: no initial, and the meta line
    // names the practitioner in words where it has room.
    practitioner: practitionerFilter.value === ALL_PRACTITIONERS && calendarView.practitionerBadge ? practitionerBadgeFor(appt.practitioner_id, appt.team_members) : null,
  }, calendarView)
}

// The counts' toggle. One at a time: it answers "show me who is X", and
// everything else dims rather than disappears, so the day keeps its shape.
// A day header's count ("3 sin confirmar" over Tuesday) narrows it to that
// day; the footer's chips cover everything on screen.
const stageFilter = ref<StageFilter | null>(null)
const stageFilterDay = ref<string | null>(null)
function isDimmed(appt: AppointmentRow) {
  if (!stageFilter.value) return false
  if (stageFilterDay.value && toDateKey(new Date(appt.starts_at)) !== stageFilterDay.value) return true
  return !matchesFilter(stageFilter.value, stageOf(appt), owesCents(appt.patient_id), unprocessedOf(appt))
}
function toggleStageFilter(f: StageFilter, day: Date | null = null) {
  const dayKey = day ? toDateKey(day) : null
  const same = stageFilter.value === f && stageFilterDay.value === dayKey
  stageFilter.value = same ? null : f
  stageFilterDay.value = same ? null : dayKey
}
function clearStageFilter() {
  stageFilter.value = null
  stageFilterDay.value = null
}

function countsFor(rows: AppointmentRow[]) {
  return stageCounts(rows.filter((a) => !a.deleted_at).map((a) => ({ stage: stageOf(a), patientId: a.patient_id, owesCents: owesCents(a.patient_id), unprocessed: unprocessedOf(a) })))
}
// The row above the grid covers what the grid shows: the day in Day view,
// the visible days otherwise.
// Today's visits still to process, for the footer's "Caja · faltan N": the
// close waits on them (cash_close_requires_processed), so the desk sees how
// many are left before opening it.
const todayUnprocessed = computed(() => countsFor(todayRows.value).counts.unprocessed)
const rangeCounts = computed(() => {
  const days = viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value
  return countsFor(days.flatMap((d) => appointmentsByDay.value.get(toDateKey(d)) ?? []))
})
const { stageLabel, filterLabel } = useStageLabels()
// The toolbar's filter (CalendarFilterMenu): every count, zero or not, in the
// order the desk reads them -- before the visit, then the day itself.
const filterItems = computed(() =>
  STAGE_FILTERS.map((f) => ({
    key: f,
    n: rangeCounts.value.counts[f],
    label: f === 'owes' && rangeCounts.value.owedCents > 0 ? `${filterLabel(f)} · ${formatEur(rangeCounts.value.owedCents)}` : filterLabel(f),
  })),
)
// «Qué citas se ven» in the settings panel, the same way round for all four (on = on screen).
const showVisits = computed(() => ({ cancelled: settings.showCancelled, noShows: !settings.hideNoShows, rescheduled: !settings.hideRescheduled, deleted: !settings.hideDeleted }))
function toggleShowVisits(k: 'cancelled' | 'noShows' | 'rescheduled' | 'deleted') {
  if (k === 'cancelled') settings.showCancelled = !settings.showCancelled
  else if (k === 'noShows') settings.hideNoShows = !settings.hideNoShows
  else if (k === 'rescheduled') settings.hideRescheduled = !settings.hideRescheduled
  else settings.hideDeleted = !settings.hideDeleted
}
function pickFilter(f: StageFilter | null) {
  if (!f) clearStageFilter()
  else if (!(stageFilter.value === f && !stageFilterDay.value)) onCountChip(f)
}

/** The words after the bold total: "citas hoy", "citas esta semana". */
const countsNoun = computed(() => {
  const one = rangeCounts.value.total === 1
  const noun = t(one ? 'appointment' : 'appointments', one ? 'cita' : 'citas')
  if (viewMode.value === 'day') return isSameDate(anchorDate.value, new Date()) ? `${noun} ${t('today', 'hoy')}` : noun
  return rangeIncludesToday.value ? `${noun} ${t('this week', 'esta semana')}` : noun
})

// "Sin procesar" in the band: besides dimming the rest, it lists those
// visits (canvas C1), each one a press away from its checkout. In a week
// they are spread over five columns and easy to miss one by one.
const unprocessedListOpen = ref(false)
function onCountChip(f: StageFilter) {
  if (f === 'unprocessed' && rangeCounts.value.counts.unprocessed > 0) {
    if (!(stageFilter.value === f && !stageFilterDay.value)) toggleStageFilter(f)
    unprocessedListOpen.value = !unprocessedListOpen.value
    return
  }
  toggleStageFilter(f)
}
const rangeUnprocessed = computed(() => {
  const days = viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value
  return days
    .flatMap((d) => appointmentsByDay.value.get(toDateKey(d)) ?? [])
    .filter((a) => unprocessedOf(a))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .map((appt) => {
      const view = blockView(appt)
      const room = rooms.value.find((r) => r.id === appt.room_id)?.name
      const price = priceFor(appt)
      const money = view.bono ? t('bono', 'bono') : price > 0 ? formatEur(price) : null
      return {
        appt,
        when: viewMode.value === 'day' ? formatTime(appt.starts_at) : `${formatWeekdayDate(new Date(appt.starts_at)).split(' ')[0]} · ${formatTime(appt.starts_at)}`,
        name: view.name,
        what: [view.typeName, room, money].filter(Boolean).join(' · '),
      }
    })
})
const unprocessedListTitle = computed(() => {
  const n = rangeUnprocessed.value.length
  return viewMode.value === 'day'
    ? t(`${n} unprocessed on this day`, `${n} sin procesar este día`)
    : t(`${n} unprocessed this week`, `${n} sin procesar esta semana`)
})
watch(() => rangeUnprocessed.value.length, (n) => { if (n === 0) unprocessedListOpen.value = false })
function processFromList(appt: AppointmentRow) {
  unprocessedListOpen.value = false
  if (can('billing_access') && !readOnly.value) openCheckout(appt)
  else openEditModal(appt)
}

// How each day of the week on screen ended at the cash desk (canvas C1):
// "L ✓", "M −5 €", "X sin cerrar", and the week's takings. Read from the
// week's cash shifts and payments (useWeekCloses, the list's own source), only
// for someone who may see the cash -- and only on the grid: the list reads
// its own.
const gridCloseRange = computed(() => {
  if (viewMode.value === 'day' || viewMode.value === 'month' || showList.value || !can('payments_allocate')) return null
  const days = visibleWeekDays.value
  if (!days.length) return null
  const first = days[0]!
  const last = days[days.length - 1]!
  return { start: new Date(first.getFullYear(), first.getMonth(), first.getDate()), end: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1) }
})
const gridCloseRangeKey = computed(() => (gridCloseRange.value ? `${gridCloseRange.value.start.toISOString()}|${gridCloseRange.value.end.toISOString()}` : ''))
const gridCloseStable = ref<{ start: Date; end: Date } | null>(null)
watch(gridCloseRangeKey, () => (gridCloseStable.value = gridCloseRange.value), { immediate: true })
const gridWeek = useWeekCloses(gridCloseStable)
watch(listRefreshKey, () => {
  if (gridCloseStable.value) void gridWeek.load()
})
function dayCloseOf(day: Date): ListDayClose | null {
  if (!gridCloseStable.value) return null
  const active = (appointmentsByDay.value.get(toDateKey(day)) ?? []).length > 0
  return listDayCloseState(day, gridWeek.shifts.value, now.value, active)
}
/** "cerrado 19:32", "cerrado · −5 €", "sin cerrar", "abierto", "mañana". */
function dayCloseNote(day: Date): { label: string; cls: string } | null {
  const c = dayCloseOf(day)
  if (!c) return null
  switch (c.kind) {
    case 'closed':
      if (c.diffCents) return { label: c.late ? t(`closed late · ${formatEur(c.diffCents)}`, `cerrado tarde · ${formatEur(c.diffCents)}`) : t(`closed · ${formatEur(c.diffCents)}`, `cerrado · ${formatEur(c.diffCents)}`), cls: 'text-danger-text' }
      return { label: c.late ? t('closed late', 'cerrado tarde') : t(`closed ${formatTime(c.at)}`, `cerrado ${formatTime(c.at)}`), cls: 'text-success-text' }
    case 'open':
      return { label: t('open', 'abierto'), cls: 'text-warning-text' }
    case 'unclosed':
      return { label: t('not closed', 'sin cerrar'), cls: 'text-warning-text' }
    case 'tomorrow':
      return { label: t('tomorrow', 'mañana'), cls: 'text-ink-faint' }
    default:
      return null
  }
}
const weekCloses = computed(() =>
  gridCloseStable.value
    ? visibleWeekDays.value.map((day) => {
        const c = dayCloseOf(day)
        const letter = formatWeekdayDate(day).split(' ')[0]!.slice(0, 1).toUpperCase()
        const note = dayCloseNote(day)
        let label = letter
        let cls = 'text-ink-faint'
        if (c?.kind === 'closed') {
          label = c.diffCents ? `${letter} ${formatEur(c.diffCents)}` : `${letter} ✓`
          cls = c.diffCents ? 'bg-danger-bg text-danger-text' : 'bg-success-bg text-success-text'
        } else if (c?.kind === 'open' || c?.kind === 'unclosed') {
          label = `${letter} ${note?.label ?? ''}`
          cls = 'bg-warning-bg text-warning-text'
        }
        // A day not closed yet (or today's) opens its close: that day's list,
        // with the cash panel beside it.
        const opens = c?.kind === 'unclosed' || c?.kind === 'open'
        return { key: toDateKey(day), label, title: `${formatWeekdayDate(day)}${note ? ` · ${note.label}` : ''}`, cls, opens }
      })
    : [],
)
// The same closes as a dot under each day of the month strip (canvas C):
// where the strip is shown it replaces the row of "L sin cerrar" chips.
// Today's open cash and tomorrow say nothing; only a day that needs looking
// at, or one that is done, gets a dot.
const stripCloses = computed(() => {
  const byDay = new Map<string, MonthStripClose>()
  if (!gridCloseStable.value) return byDay
  for (const day of visibleWeekDays.value) {
    const c = dayCloseOf(day)
    if (c?.kind === 'closed') byDay.set(toDateKey(day), c.diffCents ? 'difference' : 'closed')
    else if (c?.kind === 'unclosed') byDay.set(toDateKey(day), 'unclosed')
  }
  return byDay
})
const stripUnclosedDays = computed(() => [...stripCloses.value.values()].filter((c) => c === 'unclosed').length)
// The cash icon: a past day on screen is that day's close, made late; today,
// a future day or the month is today's shift. Its dot is something to look
// at -- a visit of today still to process, or a day of the week not closed.
const cashSideDay = computed(() => (viewMode.value === 'day' && toDateKey(anchorDate.value) < toDateKey(now.value) ? anchorDate.value : null))
const cashNeedsLooking = computed(() => todayUnprocessed.value > 0 || stripUnclosedDays.value > 0)
const cashToggleLabel = computed(() => {
  const parts = [cashSideMode.value === 'day' ? t('Cash close', 'Cierre de caja') : t('Closes of the week', 'Cierres de la semana')]
  if (todayUnprocessed.value > 0) parts.push(t(`${todayUnprocessed.value} left`, `faltan ${todayUnprocessed.value}`))
  if (stripUnclosedDays.value > 0) parts.push(t(`${stripUnclosedDays.value} ${stripUnclosedDays.value === 1 ? 'day' : 'days'} this week not closed`, `${stripUnclosedDays.value} ${stripUnclosedDays.value === 1 ? 'día' : 'días'} de esta semana sin cerrar`))
  return parts.join(' · ')
})
const weekTakingsCents = computed(() => (gridCloseStable.value ? listPaymentTotals(gridWeek.payments.value).totalCents : null))
/** A week day header's "22 citas" (canvas C1): the visits that are on, not
 *  the cancelled or deleted ones a display switch may be showing. */
function dayTotal(day: Date) {
  return (appointmentsByDay.value.get(toDateKey(day)) ?? []).filter((a) => !a.deleted_at && !a._class && stageOf(a) !== 'cancelled').length
}
// Equal-width column positioning for an overlapping block: each lane gets
// an even fraction of the column's width (_totalCols-wide), at its natural
// time-based top/height -- unlike a cascade, lanes never overlap each
// other, so there's no need to crop height or stack z-index to keep a
// block from hiding the one behind it.
// The lanes share what is left of the column beside its gutter.
const weekNarrow = computed(() => viewMode.value !== 'day' && weekColPx.value < WEEK_NARROW_COL_PX)
// A room's heading in a narrow week column: "Sala 3" is "3" there, the word
// every heading shares being the part that pushed the numbers off. The full
// name is the heading's tooltip.
function roomShortLabel(name: string) {
  return name.replace(/^(sala|room|camilla|cabina|box|consulta|consultorio)\s+/i, '')
}
const gutterPx = computed(() => (viewMode.value === 'day' ? DAY_GUTTER_PX : weekNarrow.value ? 0 : WEEK_GUTTER_PX))
// The gap either side of a block: 2px, 1px in a narrow week column, none in a
// full week's 20px one, where the column's own divider separates the blocks
// and those 2px are what two initials needed.
const blockInsetPx = computed(() => (!weekNarrow.value ? 2 : weekColPx.value < 26 ? 0 : 1))
function columnStyle(block: LayoutBlock, top: number, height: number, indent = 0) {
  const totalCols = Math.max(block._totalCols, 1)
  const lanes = `(100% - ${gutterPx.value}px)`
  const inset = blockInsetPx.value
  return {
    left: `calc(${lanes} * ${block._col / totalCols} + ${inset + indent}px)`,
    width: `calc(${lanes} / ${totalCols} - ${inset * 2 + indent}px)`,
    top: `${top}px`,
    height: `${height}px`,
    zIndex: '10',
  }
}

function openCreateModal() {
  openCreateAt(anchorDate.value, '09:00', null)
}

interface LaidOutAppointment extends AppointmentRow {
  _col: number
  _totalCols: number
}
interface OverflowBlock {
  _overflow: true
  _col: number
  _totalCols: number
  starts_at: string
  count: number
  /** The visits folded into the chip, in start order: Day view lists them
   *  when the chip is clicked. */
  hidden: AppointmentRow[]
}
type LayoutBlock = LaidOutAppointment | OverflowBlock

function isOverflowBlock(b: LayoutBlock): b is OverflowBlock {
  return (b as OverflowBlock)._overflow === true
}

// Assigns each appointment in a pre-sorted (by start time) list a lane via
// a greedy sweep (grouped into clusters of transitively overlapping
// appointments). The lane index (_col) and cluster size (_totalCols) drive
// an equal-width column split in the template, so every appointment in a
// cluster stays fully visible instead of any of them being hidden behind
// another. Past maxLanes, the remaining appointments in that cluster
// collapse into a single "+N more" marker in the last lane.
//
// "Overlapping" is judged by each block's RENDERED end, not its real
// ends_at: durationToPx enforces a minimum block height so short
// appointments stay readable, which means a block can visually extend past
// its real end time. Two back-to-back 15min appointments booked tighter
// than that minimum would otherwise both get "no conflict, full width" from
// this function while visually overlapping on screen the moment they
// render -- effMs converts that same minFloorPx into minutes so the
// clustering sees exactly the collision the render will actually produce.
function assignOverlapLayout(sorted: AppointmentRow[], maxLanes: number, hourPx: number, minFloorPx: number): LayoutBlock[] {
  const minDurationMs = (minFloorPx / hourPx) * 3600000
  const effEndMs = (appt: AppointmentRow) => {
    const start = new Date(appt.starts_at).getTime()
    const end = new Date(appt.ends_at).getTime()
    return Math.max(end, start + minDurationMs)
  }

  const result: LayoutBlock[] = []
  let cluster: LaidOutAppointment[] = []
  let clusterEnd = -Infinity

  // The lanes are written onto the raw rows: this runs inside a computed
  // (layoutByColumn), and writing through the reactive proxy would tell
  // everything reading a block to update again. The computed returning a new
  // layout is what re-renders the blocks.
  function flush() {
    if (cluster.length === 0) return
    const colEnds: number[] = []
    const lanes: number[] = []
    for (const appt of cluster) {
      const start = new Date(appt.starts_at).getTime()
      let col = colEnds.findIndex((end) => end <= start)
      if (col === -1) {
        col = colEnds.length
        colEnds.push(0)
      }
      colEnds[col] = effEndMs(appt)
      lanes.push(col)
      toRaw(appt)._col = col
    }
    const totalCols = colEnds.length
    if (totalCols <= maxLanes) {
      for (const appt of cluster) toRaw(appt)._totalCols = totalCols
      result.push(...cluster)
    } else {
      const visible = cluster.filter((_, i) => lanes[i] < maxLanes - 1)
      const hidden = cluster.filter((_, i) => lanes[i] >= maxLanes - 1)
      for (const a of visible) toRaw(a)._totalCols = maxLanes
      result.push(...visible)
      result.push({
        _overflow: true,
        _col: maxLanes - 1,
        _totalCols: maxLanes,
        starts_at: hidden.reduce((min, a) => (a.starts_at < min ? a.starts_at : min), hidden[0].starts_at),
        count: hidden.length,
        hidden,
      })
    }
    cluster = []
    clusterEnd = -Infinity
  }

  for (const appt of sorted as LaidOutAppointment[]) {
    const start = new Date(appt.starts_at).getTime()
    if (cluster.length > 0 && start >= clusterEnd) flush()
    cluster.push(appt)
    clusterEnd = Math.max(clusterEnd, effEndMs(appt))
  }
  flush()
  return result
}

// Every column's blocks, laid out once per change to what is on screen.
// Day view splits columns by room, but two appointments can still be
// double-booked (or just overlap) in the same room -- without the lanes,
// they'd all render at full column width and stack on top of each other.
//
// Week view mirrors Day view's room columns (one sub-column per room, per
// day) instead of cramming every room's appointments into a single day
// column -- that's what was forcing 3-4 way lane splits and truncating
// patient names down to a few characters even when nothing was genuinely
// double-booked.
function columnKey(dayKey: string, roomId: string) {
  return `${dayKey}|${roomId}`
}
// What each column holds, in start order. The rows-mode scale counts from
// this, and the layout below places from it.
const columnRows = computed(() => {
  const columns = new Map<string, AppointmentRow[]>()
  const place = (dayKey: string, a: AppointmentRow) => {
    if (!isApptVisible(a)) return
    // A class's places are drawn as the class's one block, below.
    if (a.class_session_id && !a._class) return
    const key = columnKey(dayKey, colIdOf(a.room_id, a.clinic_id))
    const col = columns.get(key)
    if (col) col.push(a)
    else columns.set(key, [a])
  }
  for (const [dayKey, rows] of appointmentsByDay.value) {
    for (const a of rows) place(dayKey, a)
  }
  // Laid out with the visits rather than under them, so a marker and the
  // visit booked into the freed slot sit side by side instead of one
  // covering the other. Counts, today's glance and conflict checks read
  // appointmentsByDay, which the markers never enter.
  for (const m of movedAwayMarkers.value) place(toDateKey(new Date(m.starts_at)), m)
  for (const c of classBlocks.value) place(toDateKey(new Date(c.starts_at)), c)
  for (const rows of columns.values()) rows.sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  return columns
})
// Rows mode: every visit full width, stacked in the hour it starts in
// (gridStackRows), then run down to its end (runRowsToTheirEnd). Its box is
// kept here, by row, rather than written onto the row like the lanes: a row
// switched back to columns would otherwise carry its old box with it.
// Visits at the same start go shortest first, so the one that runs longest is
// the last row there and the one with nothing stacked under it to stop it.
function assignRowLayout(list: AppointmentRow[], tops: HourTops, rowPx: number, boxes: Map<AppointmentRow, RowBox>): LayoutBlock[] {
  const sorted = [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.ends_at.localeCompare(b.ends_at))
  const rowTops = gridStackRows(sorted.map((a) => minuteOfGrid(a.starts_at)), tops, rowPx)
  return sorted.map((a, i) => {
    const raw = toRaw(a) as LaidOutAppointment
    raw._col = 0
    raw._totalCols = 1
    boxes.set(raw, { top: rowTops[i], height: rowPx })
    return a as LaidOutAppointment
  })
}
// Two visits side by side in a 40px column are 18px each, which still holds
// two initials; in a sliver of one, a second lane would hold nothing, so the
// second visit is the "+1" chip that opens the day.
const weekMaxLanes = computed(() => (weekColPx.value >= WEEK_NARROW_COL_PX ? WEEK_MAX_LANES : weekColPx.value >= WEEK_SLIVER_COL_PX ? WEEK_NARROW_MAX_LANES : 1))

// Rows mode in the day view, one row per place (utils/calendarPlaces): a type
// that takes several people at the same start gets a row per place there,
// booked or free, and a count beside them ("2/4"). Only once some type takes
// more than one; a diary without such a type is drawn as rows mode always
// drew it. The week view keeps its rows as they were: a week of 15-minute
// slots four rows deep does not fit on a screen.
const PLACE_RAIL_PX = 66
// With each practitioner's own places where they have them
// (appointment_type_overrides.places_per_slot).
const placeTypes = computed(
  () =>
    new Map<string, PlaceTypeInfo>(
      appointmentTypes.value.map((x) => [
        x.id,
        {
          name: x.name,
          places: Math.max(1, Math.floor(x.places_per_slot ?? 1)),
          byPractitioner: Object.fromEntries(overrides.value.filter((o) => o.appointment_type_id === x.id && o.places_per_slot).map((o) => [o.team_member_id, o.places_per_slot as number])),
        },
      ]),
    ),
)
// Not under «Todas las clínicas»: a place's row is planned against one
// clinic's practitioners and types, so the grouped day draws rows mode's
// visits as rows and leaves the free places to each clinic's own day.
const placesOn = computed(() => rowsMode.value && viewMode.value === 'day' && hasPlaceTypes(placeTypes.value) && !allClinicsOn.value)
function placeDuration(type: AppointmentType, practitionerId: string | null) {
  return overrides.value.find((o) => o.appointment_type_id === type.id && o.team_member_id === practitionerId)?.duration_minutes ?? type.duration_minutes
}
// A type that takes several at one start with somebody: by itself, or by a
// practitioner's own places.
const multiPlaceTypes = computed(() =>
  appointmentTypes.value.filter((x) => !x.archived_at && (Math.floor(x.places_per_slot ?? 1) > 1 || overrides.value.some((o) => o.appointment_type_id === x.id && (o.places_per_slot ?? 1) > 1))),
)
// Bands of the slot, cut finer where a type with places starts more often
// (Ajuste every 15 minutes in a diary of 30-minute slots), so every start
// with places has its own band and its own line.
const dayPlaceBand = computed(() =>
  placeBandMinutes(SLOT_MIN.value, [
    ...multiPlaceTypes.value.map((x) => x.duration_minutes),
    ...overrides.value.filter((o) => o.duration_minutes && multiPlaceTypes.value.some((x) => x.id === o.appointment_type_id)).map((o) => o.duration_minutes as number),
  ]),
)
const dayPlaceBands = computed(() => Math.round((gridHours.value * 60) / dayPlaceBand.value))
// Empty places are drawn where one practitioner's diary is on screen -- their
// own tab, or a clinic with one practitioner -- at each start a type with
// places is booked at in their hours (and inside the type's own windows,
// where it has them: an information session on Thursdays at 19:00). In the
// clinic's one column only: with rooms, nothing says which room an empty
// place is in, so only booked starts show their places there.
const placeOfferPractitionerId = computed(() => singlePractitionerId.value ?? (clinicTeamMembers.value.length === 1 ? clinicTeamMembers.value[0].id : null))
const dayPlaceOffers = computed<PlaceOffer[]>(() => {
  const pid = placeOfferPractitionerId.value
  if (!placesOn.value || !pid || rooms.value.length > 0) return []
  const date = anchorDate.value
  const clinicHours = store.currentClinic?.business_hours as BusinessHours | null | undefined
  const member = clinicTeamMembers.value.find((m) => m.id === pid)
  if (!member || !hoursKnownOn(date, clinicHours, member.business_hours)) return []
  const working = practitionerWindowsOn(date, clinicHours, member.business_hours)
  const weekday = dayKeyFor(date)
  const offset = startHour.value * 60
  const out: PlaceOffer[] = []
  for (const type of multiPlaceTypes.value) {
    if (type.practitioner_ids?.length && !type.practitioner_ids.includes(pid)) continue
    const own = typeWindowsOn(type.online_booking_windows, weekday, pid)
    const windows = (own ? intersectWindows(own, working) : working).map(([a, b]) => [hhmmMinutes(a) - offset, hhmmMinutes(b) - offset] as [number, number])
    for (const start of placeOfferStarts(windows, placeDuration(type, pid))) {
      if (start >= 0 && start < totalMin.value) out.push({ start, places: placesOf(placeTypes.value, type.id, pid), typeId: type.id, practitionerId: pid })
    }
  }
  return out
})
// Whether a row on the grid takes a place: a cancelled visit, a class's block
// or the marker left where a visit was moved from does not.
function takesPlace(a: AppointmentRow) {
  return !a._class && !a._movedFrom && !a.deleted_at && a.status !== 'cancelled'
}
const dayPlacePlans = computed(() => {
  const plans = new Map<string, PlacePlan<AppointmentRow>>()
  if (!placesOn.value) return plans
  const dayKey = toDateKey(anchorDate.value)
  const offersKey = columnKey(dayKey, '__none')
  const keys = [...columnRows.value.keys()].filter((k) => k.startsWith(`${dayKey}|`))
  if (dayPlaceOffers.value.length && !keys.includes(offersKey)) keys.push(offersKey)
  for (const key of keys) {
    const visits = (columnRows.value.get(key) ?? []).map((a) => {
      const start = minuteOfGrid(a.starts_at)
      return {
        key: a,
        start,
        end: start + (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000,
        typeId: a.appointment_type_id,
        practitionerId: a.practitioner_id,
        counts: takesPlace(a),
        label: overflowEntryName(a),
      }
    })
    plans.set(key, planPlaces(visits, key === offersKey ? dayPlaceOffers.value : [], placeTypes.value, dayPlaceBands.value, dayPlaceBand.value))
  }
  return plans
})
interface PlaceDrawing {
  rails: { key: string; top: number; height: number; count: string; tone: PlaceTone; note: string; title: string; pips: string[] }[]
  free: { key: string; top: number; time: string; label: string; practitionerId: string | null; typeId: string | null }[]
  conts: { key: string; top: number; label: string }[]
}
const PLACE_PIP: Record<'on' | 'off' | 'over', string> = { on: 'bg-ink-700', off: 'border border-line-control', over: 'bg-warning-accent' }
// The rails, free places and "goes on" rows of each column, in px.
const dayPlaceDrawing = computed(() => {
  const out = new Map<string, PlaceDrawing>()
  const tops = dayTops.value
  const rowTop = (band: number, offset: number) => tops[band] + offset * DAY_ROW_PX
  for (const [key, plan] of dayPlacePlans.value) {
    const typeName = (id: string | null) => (id ? appointmentTypes.value.find((x) => x.id === id)?.name ?? '' : '')
    out.set(key.split('|')[1], {
      rails: plan.rails.map((r) => {
        const over = r.booked - r.places
        return {
          key: `${r.start}-${r.practitionerId ?? ''}`,
          top: rowTop(r.band, r.offset),
          height: r.rows * DAY_ROW_PX,
          count: `${r.booked}/${r.places}`,
          tone: r.tone,
          note: r.mixed ? t('mixed', 'mezcla') : over > 0 ? t(`+${over} over`, `+${over} de más`) : r.tone === 'full' ? t('full', 'lleno') : '',
          title: [t(`${r.booked} of ${r.places} places taken`, `${r.booked} de ${r.places} plazas ocupadas`), r.mixed ? t('Two types at one time', 'Dos tipos a la vez') : typeName(r.typeId)].filter(Boolean).join(' · '),
          pips: Array.from({ length: Math.max(r.booked, r.places) }, (_, i) => PLACE_PIP[i >= r.places ? 'over' : i < r.booked ? 'on' : 'off']),
        }
      }),
      free: plan.free.map((f, i) => ({
        key: `${f.start}-${f.practitionerId ?? ''}-${i}`,
        top: rowTop(f.band, f.offset),
        time: slotLabel(f.start),
        label: typeName(f.typeId),
        practitionerId: f.practitionerId,
        typeId: f.typeId,
      })),
      // Only where the visit itself does not reach: it runs down to its end
      // (runRowsToTheirEnd) unless a row under it stops it first.
      conts: plan.conts
        .map((c) => ({
          key: `${c.start}`,
          top: rowTop(c.band, c.offset),
          label: t(`Continues: ${c.label}, until ${slotLabel(c.until)}`, `Sigue ${c.label} · hasta ${slotLabel(c.until)}`),
        }))
        .filter((c) => !covered(key, c.top)),
    })
  }
  return out
})
// Whether a visit's block in this column already runs over a row's top.
function covered(columnKey: string, top: number) {
  const { blocks, boxes } = layoutByColumn.value
  return (blocks.get(columnKey) ?? []).some((a) => {
    const box = boxes.get(toRaw(a) as AppointmentRow)
    return !!box && box.top < top && top < box.top + box.height
  })
}
const NO_PLACES: PlaceDrawing = { rails: [], free: [], conts: [] }
function placesInColumn(roomId: string): PlaceDrawing {
  return dayPlaceDrawing.value.get(roomId) ?? NO_PLACES
}
// A free place clicked: a new visit of that type, with that practitioner, at
// that time -- or, while picking a time for something else, that time.
function bookPlace(f: PlaceDrawing['free'][number], roomId: string) {
  const room = roomOfColumn(roomId)
  if (picking.value) {
    pickSlot(anchorDate.value, f.time, room)
    return
  }
  openCreateAt(anchorDate.value, f.time, room, { practitionerId: f.practitionerId ?? undefined, appointmentTypeId: f.typeId ?? undefined })
}
// The week in rows mode: each start with places is one row with its count
// ("17:00 · 3/4 Ajuste") instead of a row per visit, and a click on it opens
// that day. Four rows per quarter hour do not fit a week; what it is read for
// is how full each afternoon is.
const weekPlacesOn = computed(() => rowsMode.value && viewMode.value !== 'day' && viewMode.value !== 'month' && hasPlaceTypes(placeTypes.value))
function foldPlaces(list: AppointmentRow[]): AppointmentRow[] {
  const visits = list.map((a) => {
    const start = minuteOfGrid(a.starts_at)
    return { key: a, start, end: start + (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000, typeId: a.appointment_type_id, practitionerId: a.practitioner_id, counts: takesPlace(a), label: '' }
  })
  return summarisePlaces(visits, placeTypes.value).map((row) => {
    if ('visit' in row) return row.visit
    const s = row.summary
    const first = s.keys[0]
    const type = s.typeId ? appointmentTypes.value.find((x) => x.id === s.typeId) : null
    return {
      ...first,
      id: `places:${first.id}`,
      _places: {
        booked: s.booked,
        places: s.places,
        tone: s.tone,
        mixed: s.mixed,
        typeName: type?.name ?? t('Two types', 'Dos tipos'),
        // Two types share no colour: the bar is then the theme's neutral line.
        color: type?.color ?? '',
      },
    }
  })
}
// What each column draws, row by row: the week folds its places; everything
// else is columnRows as it is.
const rowsByColumn = computed(() => {
  if (!weekPlacesOn.value) return columnRows.value
  const out = new Map<string, AppointmentRow[]>()
  for (const [key, list] of columnRows.value) out.set(key, foldPlaces(list))
  return out
})

// The new visit being booked, on the free place it will take: the first one
// at its time (of its type, when it has one), a row tall. A time with no free
// place left shows nothing here; the panel itself says whether it is free.
type CreateGhost = { min: number; label: string; taken: boolean; box?: Record<string, string> } | null
function dayCreateGhost(roomId: string): CreateGhost {
  return placesOn.value ? placeCreateGhost(roomId) : createGhostFor(toDateKey(anchorDate.value), roomId)
}
function placeCreateGhost(roomId: string): CreateGhost {
  const g = createGhostFor(toDateKey(anchorDate.value), roomId)
  if (!g) return null
  const typeId = prefill.value?.appointmentTypeId
  const free = placesInColumn(roomId).free.find((f) => f.time === g.label && (!typeId || f.typeId === typeId))
  if (!free) return null
  return {
    min: g.min,
    label: g.label,
    taken: false,
    box: { top: `${free.top + 1}px`, height: `${DAY_ROW_PX - 3}px`, left: `${blockInsetPx.value + PLACE_RAIL_PX}px`, right: `${DAY_GUTTER_PX + blockInsetPx.value}px` },
  }
}
// Each visit's row in a column planned by places: on its start's rows, inset
// past the count when it has one.
function assignPlaceLayout(list: AppointmentRow[], plan: PlacePlan<AppointmentRow>, tops: HourTops, boxes: Map<AppointmentRow, RowBox>): LayoutBlock[] {
  const rows = new Map(plan.visits.map((v) => [v.key, v]))
  return list.map((a) => {
    const raw = toRaw(a) as LaidOutAppointment
    raw._col = 0
    raw._totalCols = 1
    const row = rows.get(a)
    if (row) boxes.set(raw, { top: tops[row.band] + row.offset * DAY_ROW_PX, height: DAY_ROW_PX, indent: row.railed ? PLACE_RAIL_PX : 0, over: row.over })
    return a as LaidOutAppointment
  })
}
interface RowBox { top: number; height: number; indent?: number; over?: boolean }

const layoutByColumn = computed(() => {
  const day = viewMode.value === 'day'
  const rows = rowsMode.value
  const blocks = new Map<string, LayoutBlock[]>()
  const boxes = new Map<AppointmentRow, RowBox>()
  const plans = dayPlacePlans.value
  for (const [key, list] of rowsByColumn.value) {
    if (!rows) {
      blocks.set(
        key,
        day
          ? assignOverlapLayout(list, DAY_MAX_LANES, DAY_HOUR_PX.value, DAY_MIN_BLOCK_PX)
          : assignOverlapLayout(list, weekMaxLanes.value, WEEK_HOUR_PX.value, WEEK_MIN_BLOCK_PX),
      )
      continue
    }
    const plan = day ? plans.get(key) : undefined
    const tops = day ? dayTops.value : weekTops.value
    const rowPx = day ? DAY_ROW_PX : WEEK_ROW_PX
    blocks.set(key, plan ? assignPlaceLayout(list, plan, tops, boxes) : assignRowLayout(list, tops, rowPx, boxes))
    const free = plan ? plan.free.map((f) => tops[f.band] + f.offset * DAY_ROW_PX) : []
    runRowsToTheirEnd(list, tops, rowPx, free, boxes)
  }
  return { blocks, boxes }
})
// Rows mode: each row as long as its visit, the way the columns view draws it
// (utils/calendarRows gridRowHeights): down to its end on the same scale,
// stopping only at the next row or free place stacked under it in the column.
function runRowsToTheirEnd(list: AppointmentRow[], tops: HourTops, rowPx: number, free: number[], boxes: Map<AppointmentRow, RowBox>) {
  const rows = list.map((a) => ({ a, box: boxes.get(toRaw(a)) })).filter((r): r is { a: AppointmentRow; box: RowBox } => !!r.box)
  const rowTops = rows.map((r) => r.box.top)
  const ends = rows.map((r) => gridYAt(tops, minuteOfGrid(r.a.starts_at) + (Date.parse(r.a.ends_at) - Date.parse(r.a.starts_at)) / 60_000))
  const heights = gridRowHeights(rowTops, ends, [...rowTops, ...free], rowPx)
  rows.forEach((r, i) => (r.box.height = heights[i]))
}
// Where a visit's block goes: its row in rows mode, else its time and length.
function apptBox(appt: AppointmentRow, tops: HourTops, minFloor: number): RowBox {
  const box = layoutByColumn.value.boxes.get(toRaw(appt))
  if (box) return box
  return { top: timeToPx(appt.starts_at, tops), height: durationToPx(appt.starts_at, appt.ends_at, tops, minFloor) }
}
/** columnStyle for a visit, inset from its box by `above` and `below` px. */
function apptStyle(appt: LayoutBlock, tops: HourTops, minFloor: number, above: number, below: number) {
  const box = apptBox(appt as AppointmentRow, tops, minFloor)
  return columnStyle(appt, box.top + above, Math.max(0, box.height - above - below), box.indent ?? 0)
}
/** Past the places of its start (rows mode, one row per place). */
function overPlaces(appt: AppointmentRow) {
  return !!layoutByColumn.value.boxes.get(toRaw(appt))?.over
}
// Each group class as one block: its time, room and type, and how many of
// its places are taken -- counted from the places loaded with the range.
const classBlocks = computed<AppointmentRow[]>(() => {
  const taken = new Map<string, number>()
  for (const a of appointments.value) {
    if (a.class_session_id && a.status !== 'cancelled' && !a.deleted_at) taken.set(a.class_session_id, (taken.get(a.class_session_id) ?? 0) + 1)
  }
  return classSessions.value.map((c) => ({
    id: `class:${c.id}`,
    patient_id: '',
    clinic_id: c.clinic_id ?? null,
    room_id: c.room_id,
    practitioner_id: c.practitioner_id,
    appointment_type_id: c.appointment_type_id,
    starts_at: c.starts_at,
    ends_at: c.ends_at,
    status: 'booked',
    checked_in_at: null,
    flow_with_practitioner_at: null,
    flow_checkout_at: null,
    rescheduled: false,
    confirmation_status: null,
    deleted_at: null,
    note: null,
    source: 'staff',
    confirmation_sent_at: null,
    reminder_sent_at: null,
    same_day_info_sent_at: null,
    created_at: c.starts_at,
    patients: null,
    appointment_types: c.appointment_types ? { ...c.appointment_types, default_price_cents: 0 } : null,
    team_members: c.team_members,
    _class: { sessionId: c.id, taken: taken.get(c.id) ?? 0, capacity: c.capacity },
  }))
})
// A place opened from its class's panel: the visit's own panel, for charging,
// a bono session or undoing it.
function openClassPlace(id: string) {
  const appt = appointments.value.find((a) => a.id === id)
  if (!appt) return
  classPanelId.value = null
  openEditModal(appt)
}
function layoutForRoomOnDay(day: Date, roomId: string): LayoutBlock[] {
  return layoutByColumn.value.blocks.get(columnKey(toDateKey(day), roomId)) ?? []
}
function blocksForRoomOnDay(day: Date, roomId: string) {
  const dayStart = startOfDay(day).getTime()
  const dayEnd = addDays(startOfDay(day), 1).getTime()
  return availabilityBlocks.value.filter(
    (b) =>
      inColumn(b, roomId) &&
      blockAppliesToFilter(b) &&
      new Date(b.starts_at).getTime() < dayEnd &&
      new Date(b.ends_at).getTime() > dayStart,
  )
}
// Where a block sits in one day's column, cut to that day's grid hours. An
// approved holiday is ONE block from its first midnight to the midnight after
// its last day, so drawn whole it filled each day from the top and ran on for
// days below the column's end -- and its label, centred in all of it, landed
// wherever that clipping left it, or nowhere. Cut to the day, the label sits
// in the middle of what is visible.
function blockBoxOnDay(block: AvailabilityBlock, day: Date, tops: HourTops, minFloor: number) {
  const gridStart = startOfDay(day)
  gridStart.setHours(startHour.value)
  const gridEnd = startOfDay(day)
  gridEnd.setHours(endHour.value)
  const s = Math.max(new Date(block.starts_at).getTime(), gridStart.getTime())
  const e = Math.min(new Date(block.ends_at).getTime(), gridEnd.getTime())
  const top = gridYAt(tops, (s - gridStart.getTime()) / 60_000)
  return {
    top,
    height: Math.max(minFloor, gridYAt(tops, (e - gridStart.getTime()) / 60_000) - top),
  }
}
// The week column is too narrow for "Vacaciones · Lucía Fisio" on one line,
// so the note is split where decide_staff_absence joined it: what it is, then
// whose. A block with no note still says "Blocked".
// The narrow week column's label for a block with no note: its kind, or "Blocked".
function blockShortLabel(block: AvailabilityBlock): string {
  const kind = blockKindName(block.kind)
  return kind ? t(kind.en, kind.es) : t('Blocked', 'Bloqueado')
}
function blockLabelLines(block: AvailabilityBlock): [string, string] {
  if (!block.note) return [blockLabel(block), '']
  const [what, ...rest] = block.note.split(' · ')
  return [what ?? block.note, rest.join(' · ')]
}
function openCreateModalForDay(day: Date) {
  if (picking.value) {
    pickSlot(day, '09:00', null)
    return
  }
  openCreateAt(day, '09:00', null)
}
function showOverflowDay(day: Date) {
  anchorDate.value = day
  viewMode.value = 'day'
}
// Day view's "+N más" chip lists the visits it folds in. The week chip sends
// you to Day view, but Day view had nowhere further to go: its chip was a
// label, so a seventh visit at 18:00 could only be reached by switching to
// rows. One list open at a time, keyed by column and chip; any other click
// closes it (the chip and the list stop their own clicks).
const openOverflowKey = ref<string | null>(null)
function toggleOverflowList(key: string) {
  openOverflowKey.value = openOverflowKey.value === key ? null : key
}
function closeOverflowList() {
  openOverflowKey.value = null
}
onMounted(() => document.addEventListener('click', closeOverflowList))
onUnmounted(() => document.removeEventListener('click', closeOverflowList))
watch([anchorDate, viewMode, stackMode], closeOverflowList)
function overflowEntryName(a: AppointmentRow): string {
  if (a._class) return a.appointment_types?.name ?? t('Group session', 'Sesión en grupo')
  if (a._movedFrom) return `${movedMarkerName(a)} · ${movedMarkerLabel(a)}`
  return `${a.patients?.first_name ?? ''} ${a.patients?.last_name ?? ''}`.trim() || t('No patient', 'Sin paciente')
}
function openOverflowEntry(a: AppointmentRow, e: MouseEvent) {
  closeOverflowList()
  if (a._class) classPanelId.value = a._class.sessionId
  else if (a._movedFrom) openEditModal(a._movedFrom)
  else handleAppointmentClick(a, e)
}
function openEditModal(appointment: AppointmentRow, tab: 'summary' | 'billing' = 'summary') {
  closeHoverCardNow()
  // The visit's window, not the side panel (canvas G1-G3): every way of
  // opening a visit -- a click, the list, the flow tracker's "Cobrar", a deep
  // link -- lands in the one window, on La cita or Cobro. The side panel is
  // left for the test suite, which pins it (clickOpensPanel), and classes.
  if (!clickOpensPanel() && !appointment._class) {
    openCheckout(appointment, tab === 'billing' ? 'cobro' : 'cita')
    return
  }
  panelInitialTab.value = tab
  editingAppointment.value = appointment
  modalMode.value = 'edit'
  modalOpen.value = true
}
async function onSaved() {
  modalOpen.value = false
  await reloadAfterChange()
}
async function onCreated(booked?: { patientId: string; practitionerId: string; appointmentTypeId: string }) {
  // Only a booking that started on a patient offers another: one opened from
  // an empty slot was not "this patient's visits".
  const pinned = !!(bookNext.value || bookingFor.value)
  if (bookingFor.value) stopBookingFor()
  bookAgain.value = null
  await onSaved()
  if (!pinned || !booked?.patientId || readOnly.value) return
  const { data } = await supabase.from('patients').select('first_name, last_name').eq('id', booked.patientId).maybeSingle()
  if (!data) return
  bookAgain.value = { ...booked, name: `${data.first_name} ${data.last_name ?? ''}`.trim() }
}

// --- Drag-to-move / drag-to-resize ---
// Mutates the real appointment object in `appointments.value` live during
// the drag rather than tracking a separate shadow position -- the existing
// per-column layout functions (blocksForRoom/layoutForRoom/
// layoutForRoomOnDay, timeToPx/durationToPx/columnStyle) already key off
// an appointment's own starts_at/ends_at/room_id, so this gets a fully
// WYSIWYG live preview (including realistic overlap-column behavior) for
// free instead of a separate rendering path just for the dragged block.
interface DragState {
  apptId: string
  mode: 'move' | 'resize'
  pointerId: number
  startClientX: number
  startClientY: number
  origStartsAt: string
  origEndsAt: string
  origRoomId: string | null
  origClinicId: string | null
  // The grid scrolls under a drag (the edge auto-scroll below, or the
  // wheel), so the time is measured from where the pointer is in the grid,
  // not on the screen.
  startScrollTop: number
  // Where in the grid the pointer went down, in px from its top: a drag is
  // measured in minutes under the pointer, which in rows mode are not the
  // same number of px in every hour.
  startGridY: number
  // The column the block was last over. Over the time gutter or a
  // period-change strip there is no column, and the block stays where it was
  // rather than jumping back to the day it came from.
  lastCol: { roomId: string | null; dayKey: string; clinicId: string | null } | null
}
const dragState = ref<DragState | null>(null)
// The row being dragged, held so a range load mid-drag (the drag went on to
// the next week) keeps it on the grid: the new week's rows do not include it.
let dragRow: AppointmentRow | null = null
let dragLastX = 0
let dragLastY = 0
let dragRectsStale = false
// Distinguishes "dragged" from "clicked" -- a pointerdown/pointerup pair
// with no meaningful movement in between should still open the edit modal
// like before, but the browser's own synthesized click after a real drag
// must NOT reopen it. Reset by the click handler itself once consumed.
const dragMoved = ref(false)
let dragColumnRects: { roomId: string | null; dayKey: string; clinicId: string | null; rect: DOMRect }[] = []

function topsForView() {
  return viewMode.value === 'day' ? dayTops.value : weekTops.value
}
// How far a drag has gone, as a signed minute delta snapped to the slot:
// the minutes under where the pointer is now less those under where it went
// down. On a linear grid that is px / hourPx x 60, as it always was; in rows
// mode a tall hour takes more px to cross than a short one, and the delta
// follows the hour lines the pointer actually passes.
function dragDeltaMinutes(startY: number, dy: number, tops: HourTops) {
  const totalMin = gridMinuteAt(tops, startY + dy) - gridMinuteAt(tops, startY)
  return Math.round(totalMin / SLOT_MIN.value) * SLOT_MIN.value
}
function captureColumnRects() {
  dragColumnRects = Array.from(document.querySelectorAll<HTMLElement>('[data-cal-col]')).map((el) => ({
    roomId: el.dataset.roomId ? roomOfColumn(el.dataset.roomId) : null,
    clinicId: el.dataset.clinicId || store.currentClinicId,
    dayKey: el.dataset.dayKey || toDateKey(anchorDate.value),
    rect: el.getBoundingClientRect(),
  }))
}
function columnAtPoint(x: number, y: number) {
  if (dragRectsStale) {
    captureColumnRects()
    dragRectsStale = false
  }
  return dragColumnRects.find((c) => x >= c.rect.left && x <= c.rect.right && y >= c.rect.top && y <= c.rect.bottom)
}
function gridScroller() {
  return document.querySelector<HTMLElement>('[data-cy=grid-scroller]')
}

function startAppointmentDrag(appt: AppointmentRow, mode: 'move' | 'resize', e: PointerEvent) {
  // Pressing on a visit is the start of a move or a click, never a request
  // for its card: a card opening under the pointer while a block is being
  // carried hid the very slots it was being carried to.
  if (e.pointerType === 'mouse' && e.button === 0) closeHoverCardNow()
  if (appt.status !== 'booked' || readOnly.value) return
  // A right or middle click is not a drag, and a second finger landing while
  // one block is being dragged does not take the drag over: it used to
  // replace the drag state mid-move, leaving the first block drawn wherever
  // it had got to, neither saved nor put back.
  if (e.pointerType === 'mouse' && e.button !== 0) return
  if (dragState.value) return
  // A slot click while reschedule-mode is active (see startReschedule below)
  // is what moves the appointment now -- starting an unrelated drag on some
  // other block mid-pick would just be confusing.
  if (picking.value) return
  e.stopPropagation()
  // Read before the drag starts: once it has, the scale is the held one.
  heldTops = rowsMode.value ? topsForView() : null
  dragState.value = {
    apptId: appt.id,
    mode,
    pointerId: e.pointerId,
    startClientX: e.clientX,
    startClientY: e.clientY,
    origStartsAt: appt.starts_at,
    origEndsAt: appt.ends_at,
    origRoomId: appt.room_id,
    origClinicId: appt.clinic_id ?? store.currentClinicId,
    startScrollTop: gridScroller()?.scrollTop ?? 0,
    startGridY: 0,
    lastCol: null,
  }
  dragRow = appt
  dragLastX = e.clientX
  dragLastY = e.clientY
  dragMoved.value = false
  captureColumnRects()
  dragRectsStale = false
  // Every column starts at the grid's top, so any of them says where it is.
  const col = dragColumnRects[0]
  if (col && dragState.value) dragState.value.startGridY = e.clientY - col.rect.top
  window.addEventListener('pointermove', onAppointmentDragMove)
  window.addEventListener('pointerup', onAppointmentDragEnd)
  window.addEventListener('pointercancel', onAppointmentDragCancel)
  window.addEventListener('blur', abortAppointmentDrag)
  window.addEventListener('keydown', onAppointmentDragKeydown)
  // Capture: the grid's own scroller does not bubble its scroll to window.
  window.addEventListener('scroll', onDragScroll, true)
}

function stopListeningForDrag() {
  window.removeEventListener('pointermove', onAppointmentDragMove)
  window.removeEventListener('pointerup', onAppointmentDragEnd)
  window.removeEventListener('pointercancel', onAppointmentDragCancel)
  window.removeEventListener('blur', abortAppointmentDrag)
  window.removeEventListener('keydown', onAppointmentDragKeydown)
  window.removeEventListener('scroll', onDragScroll, true)
  stopDragEdges()
}

function onDragScroll() {
  if (!dragState.value) return
  dragRectsStale = true
  if (dragMoved.value) applyDrag()
}

// --- Carrying a block past what is on screen ---
// The grid is taller than the window (see DAY_HOUR_PX_MIN), and a visit
// often has to go to another week. Holding a dragged block near the top or
// bottom of the grid scrolls it; holding it over the strip at either side
// turns to the previous or next week (day, in Day view). Each waits a moment
// first, so passing through on the way somewhere else does neither.
const EDGE_SCROLL_ZONE_PX = 36
const EDGE_SCROLL_DWELL_MS = 200
const PERIOD_STRIP_PX = 32
// The left strip sits just past the hour labels, which say where the block
// is going and are not to be covered; the pointer over the labels counts too.
const TIME_GUTTER_PX = 58
const PERIOD_DWELL_MS = 650
const PERIOD_REPEAT_MS = 1100
let edgeScrollRaf = 0
let edgeScrollSince = 0
let periodTimer: ReturnType<typeof setTimeout> | null = null
// Which strip the pointer is holding over, for its highlight.
const dragPeriodEdge = ref<-1 | 1 | null>(null)
// Where the strips are drawn: the visible part of the grid, below its header.
const dragStripBox = ref<{ top: number; bottom: number; left: number; right: number } | null>(null)

function gridHeaderPx() {
  return viewMode.value === 'day' ? dayHeaderPx.value : weekHeaderPx.value
}
function measureStripBox() {
  const el = gridScroller()
  if (!el) return null
  const r = el.getBoundingClientRect()
  // clientWidth leaves the vertical scrollbar out of the right strip.
  return { top: r.top + gridHeaderPx(), bottom: r.top + el.clientHeight, left: r.left, right: r.left + el.clientWidth }
}
function stopDragEdges() {
  if (edgeScrollRaf) cancelAnimationFrame(edgeScrollRaf)
  edgeScrollRaf = 0
  edgeScrollSince = 0
  if (periodTimer) clearTimeout(periodTimer)
  periodTimer = null
  dragPeriodEdge.value = null
  dragStripBox.value = null
}
function edgeScrollTick() {
  edgeScrollRaf = 0
  const el = gridScroller()
  const box = dragStripBox.value
  if (!el || !box || !dragState.value) return
  const y = dragLastY
  const topZone = box.top + EDGE_SCROLL_ZONE_PX
  const bottomZone = box.bottom - EDGE_SCROLL_ZONE_PX
  const depth = y < topZone ? y - topZone : y > bottomZone ? y - bottomZone : 0
  if (!depth) {
    edgeScrollSince = 0
    return
  }
  const now = performance.now()
  if (!edgeScrollSince) edgeScrollSince = now
  if (now - edgeScrollSince >= EDGE_SCROLL_DWELL_MS) {
    // Faster the deeper into the zone, up to ~16px a frame.
    const step = Math.sign(depth) * Math.min(16, 3 + Math.abs(depth) / 3)
    const before = el.scrollTop
    el.scrollTop += step
    if (el.scrollTop === before) return // at the top or bottom already
  }
  edgeScrollRaf = requestAnimationFrame(edgeScrollTick)
}
function updateDragEdges() {
  const s = dragState.value
  if (!s || !dragMoved.value) return
  if (!dragStripBox.value) dragStripBox.value = measureStripBox()
  const box = dragStripBox.value
  if (!box) return
  if (!edgeScrollRaf) edgeScrollRaf = requestAnimationFrame(edgeScrollTick)
  // A resize stays on its own day; only a move changes period.
  const inStrip = dragLastY >= box.top && dragLastY <= box.bottom
  const edge: -1 | 1 | null = s.mode !== 'move' || !inStrip ? null : dragLastX <= box.left + TIME_GUTTER_PX + PERIOD_STRIP_PX ? -1 : dragLastX >= box.right - PERIOD_STRIP_PX ? 1 : null
  if (edge === dragPeriodEdge.value) return
  dragPeriodEdge.value = edge
  if (periodTimer) clearTimeout(periodTimer)
  periodTimer = null
  if (edge) periodTimer = setTimeout(() => turnPeriodWhileDragging(edge), PERIOD_DWELL_MS)
}
function turnPeriodWhileDragging(dir: -1 | 1) {
  periodTimer = null
  const s = dragState.value
  if (!s || dragPeriodEdge.value !== dir) return
  // The block lands on the same weekday and room of the period it is
  // carried into, until the pointer finds a column there.
  if (s.lastCol) {
    const [y, m, d] = s.lastCol.dayKey.split('-').map(Number)
    s.lastCol = { ...s.lastCol, dayKey: toDateKey(addDays(new Date(y, m - 1, d), viewMode.value === 'day' ? dir : dir * 7)) }
  }
  stepDate(dir)
  nextTick(() => {
    dragRectsStale = true
    applyDrag()
  })
  // Still holding there: keep turning.
  periodTimer = setTimeout(() => turnPeriodWhileDragging(dir), PERIOD_REPEAT_MS)
}
// A range load while a block is being carried keeps that block: it is the
// live row the drag is moving, wherever it has got to. So does one landing
// while the drop's reschedule dialog is up (dragRow is kept for exactly
// that): the next week's rows can arrive after the release.
function keepDraggedRow(rows: AppointmentRow[]) {
  const row = dragState.value || (dragRow && pendingReschedule.value?.appointmentId === dragRow.id) ? dragRow : null
  if (!row) return rows
  const i = rows.findIndex((a) => a.id === row.id)
  if (i >= 0) rows[i] = row
  else rows.push(row)
  return rows
}

// A drag that ends any way other than a release on the grid puts the block
// back where it was. On the iPad the browser takes a finger that starts on a
// block and moves as a scroll, and says so with pointercancel, never
// pointerup: the block stayed drawn a slot or two away from its real time
// until the next reload, and the stale "moved" flag swallowed the next tap
// on any block. Switching apps mid-drag (blur) and Escape end it the same way.
function abortAppointmentDrag() {
  const s = dragState.value
  stopListeningForDrag()
  dragRow = null
  if (!s) return
  dragState.value = null
  const appt = appointments.value.find((a) => a.id === s.apptId)
  if (appt) {
    appt.starts_at = s.origStartsAt
    appt.ends_at = s.origEndsAt
    appt.room_id = s.origRoomId
    appt.clinic_id = s.origClinicId
  }
  dragMoved.value = false
}
function onAppointmentDragCancel(e: PointerEvent) {
  if (dragState.value && e.pointerId === dragState.value.pointerId) abortAppointmentDrag()
}
function onAppointmentDragKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') abortAppointmentDrag()
}
onBeforeUnmount(stopListeningForDrag)

function onAppointmentDragMove(e: PointerEvent) {
  const s = dragState.value
  if (!s || e.pointerId !== s.pointerId) return
  dragLastX = e.clientX
  dragLastY = e.clientY
  if (!dragMoved.value) {
    if (Math.abs(e.clientX - s.startClientX) < 5 && Math.abs(e.clientY - s.startClientY) < 5) return
    dragMoved.value = true
    closeHoverCardNow()
  }
  applyDrag()
  updateDragEdges()
}

// Puts the dragged block where the pointer (and the grid's scroll) says.
function applyDrag() {
  const s = dragState.value
  if (!s) return
  const appt = appointments.value.find((a) => a.id === s.apptId)
  if (!appt) return
  const scrolled = (gridScroller()?.scrollTop ?? s.startScrollTop) - s.startScrollTop
  const deltaMin = dragDeltaMinutes(s.startGridY, dragLastY - s.startClientY + scrolled, topsForView())

  if (s.mode === 'resize') {
    const newEnd = new Date(new Date(s.origEndsAt).getTime() + deltaMin * 60000)
    const minEnd = new Date(new Date(s.origStartsAt).getTime() + SLOT_MIN.value * 60000)
    appt.ends_at = (newEnd < minEnd ? minEnd : newEnd).toISOString()
  } else {
    const newStart = new Date(new Date(s.origStartsAt).getTime() + deltaMin * 60000)
    const durationMs = new Date(s.origEndsAt).getTime() - new Date(s.origStartsAt).getTime()
    const over = columnAtPoint(dragLastX, dragLastY)
    if (over) s.lastCol = { roomId: over.roomId, dayKey: over.dayKey, clinicId: over.clinicId }
    const col = s.lastCol
    let finalStart = newStart
    if (col) {
      appt.room_id = col.roomId
      // Dropped in another clinic's column (all clinics on screen): that clinic's now.
      appt.clinic_id = col.clinicId
      const [y, m, d] = col.dayKey.split('-').map(Number)
      finalStart = new Date(y, m - 1, d, newStart.getHours(), newStart.getMinutes(), 0, 0)
    }
    appt.starts_at = finalStart.toISOString()
    appt.ends_at = new Date(finalStart.getTime() + durationMs).toISOString()
  }
}

interface PendingReschedule {
  appointmentId: string
  patientId: string
  patientName: string
  appointmentTypeName: string | null
  origStartsAt: string
  newStartsAt: string
  newEndsAt: string
  newRoomId: string | null
  /** Set when the visit moves to another clinic's column («Todas las clínicas»). */
  newClinicId?: string | null
  revert: () => void
}
const pendingReschedule = ref<PendingReschedule | null>(null)

// A move, resize or slot pick that lands in blocked time asks first
// (CalendarMoveClashDialog), the way a new booking needs "Book it anyway"
// ticked. Another patient at the same time is not asked about (utils/moveClash). `proceed` carries on exactly as a clash-free move would;
// `back` undoes the live preview.
const { findMoveClashes } = useMoveClashCheck()
const moveClash = ref<{ clashes: MoveClash[]; proceed: () => void; back: () => void } | null>(null)
function onMoveClashConfirm() {
  const c = moveClash.value
  moveClash.value = null
  c?.proceed()
}
function onMoveClashCancel() {
  const c = moveClash.value
  moveClash.value = null
  c?.back()
}

// Outside working hours asks too, in UiConfirmDialog where it used to be the
// browser's confirm(). A promise, so both callers still read as "ask, and
// stop on a no": a drag reverts and a slot pick stays in picking mode,
// exactly as declining the native box did.
const outOfHoursAsk = ref<{ verb: 'move' | 'save'; answer: (yes: boolean) => void } | null>(null)
function askOutOfHours(verb: 'move' | 'save') {
  return new Promise<boolean>((resolve) => {
    // After this turn: the click the browser synthesizes from the drag's own
    // release is still on its way, and must not land on a dialog.
    setTimeout(() => {
      outOfHoursAsk.value = {
        verb,
        answer: (yes) => {
          outOfHoursAsk.value = null
          resolve(yes)
        },
      }
    }, 0)
  })
}

// A drag that leaves the start where it was -- a resize, or the same time in
// another room -- is not a reschedule: the patient comes when they were told
// to. It saves as it is, with no reason to give, no "moved" flag, no
// appointment_reschedules row and no "your appointment has moved" message.
// An update RLS refuses is not an error: it matches no rows and answers
// success, so both saves read the row back and treat "none" as refused.
function moveFailed(error: { message: string } | null) {
  showToast(
    error
      ? t(`The appointment wasn't moved: ${error.message}`, `La cita no se ha movido: ${error.message}`)
      : t("The appointment wasn't moved. You don't have permission to change it, or it was deleted meanwhile.", 'La cita no se ha movido. No tienes permiso para cambiarla, o se ha eliminado mientras tanto.'),
    'error',
  )
}

async function saveInPlace(appointmentId: string, values: { ends_at: string; room_id: string | null; clinic_id?: string }, revert: () => void) {
  const { data, error } = await supabase.from('appointments').update(values).eq('id', appointmentId).select('id')
  if (error || !data?.length) {
    revert()
    moveFailed(error)
    return
  }
  // A resize or a change of room: nothing was charged or paid.
  await reloadAfterChange({ money: false })
}

// --- Reschedule mode ---
// Drag-and-drop above only works within whatever days/rooms are currently
// rendered in the DOM -- there's no way to drag an appointment onto a week
// that isn't on screen. This is the PracticeHub-style alternative: a
// "Reschedule" button (on the hover card and the edit modal) puts the
// calendar into a picking mode that survives free navigation -- anchorDate,
// viewMode, and the mini-calendar all keep working normally -- and the next
// click on an empty slot (any day, any view, once you've navigated there)
// builds the same PendingReschedule object the drag flow does, reusing its
// confirm dialog/audit-row/fee/resend-confirmation logic unchanged.
interface ReschedulingAppointment {
  id: string
  patientId: string
  patientName: string
  appointmentTypeName: string | null
  startsAt: string
  endsAt: string
  // Whose hours the slot about to be picked has to be checked against. The
  // drag path reads it off the appointment row it is moving; this path has
  // navigated away from that row, so it is carried.
  practitionerId: string | null
  /** Where it is now, to tell a move to another clinic's column. */
  clinicId: string | null
}
const reschedulingAppointment = ref<ReschedulingAppointment | null>(null)

function startReschedule(appt: {
  id: string
  patient_id: string
  clinic_id?: string | null
  practitioner_id: string | null
  starts_at: string
  ends_at: string
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string } | null
}) {
  modalOpen.value = false
  hoveredAppt.value = null
  pickingNextFor.value = null
  reschedulingAppointment.value = {
    id: appt.id,
    patientId: appt.patient_id,
    patientName: appt.patients ? `${appt.patients.first_name} ${appt.patients.last_name ?? ''}`.trim() : '',
    appointmentTypeName: appt.appointment_types?.name ?? null,
    startsAt: appt.starts_at,
    endsAt: appt.ends_at,
    practitionerId: appt.practitioner_id,
    clinicId: appt.clinic_id ?? store.currentClinicId,
  }
}
function cancelRescheduleMode() {
  reschedulingAppointment.value = null
}

// Builds the exact same PendingReschedule shape onAppointmentDragEnd does,
// from a slot click instead of a drag. `day`/`time`/`roomId` come from
// whichever grid the user clicked in (Day or Week view, any date). If the
// appointment being moved happens to also be in the currently-loaded range
// (e.g. rescheduling within the same visible week), it's live-mutated the
// same way a drag does for an immediate WYSIWYG preview and a working
// revert() on cancel; if it isn't (a genuinely different week), there's
// nothing in memory to preview -- confirmReschedule()'s reload is what
// makes the new position show up once that week comes into view.
async function pickRescheduleSlot(day: Date, time: string, roomId: string | null, clinicId: string | null) {
  const src = reschedulingAppointment.value
  if (!src || moveClash.value || outOfHoursAsk.value) return
  const [h, m] = time.split(':').map(Number)
  const newStartsAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0)
  const durationMs = new Date(src.endsAt).getTime() - new Date(src.startsAt).getTime()
  const newEndsAt = new Date(newStartsAt.getTime() + durationMs)

  if (
    apptOutsideWorkingHours(newStartsAt, src.practitionerId, clinicId) ||
    apptOutsideWorkingHours(new Date(newEndsAt.getTime() - 1), src.practitionerId, clinicId)
  ) {
    if (!(await askOutOfHours('move'))) return
    // Picking mode may have been left while the question was up.
    if (reschedulingAppointment.value !== src) return
  }

  const clashes = await findMoveClashes({ appointmentId: src.id, practitionerId: src.practitionerId, roomId, clinicId, startsAt: newStartsAt, endsAt: newEndsAt })
  // Picking mode may have been left while the lookup was out.
  if (reschedulingAppointment.value !== src) return
  if (clashes.length) {
    // Going back leaves picking mode on: the next click is another try.
    moveClash.value = { clashes, proceed: () => placeRescheduled(src, newStartsAt, newEndsAt, roomId, clinicId), back: () => {} }
    return
  }
  placeRescheduled(src, newStartsAt, newEndsAt, roomId, clinicId)
}

function placeRescheduled(src: ReschedulingAppointment, newStartsAt: Date, newEndsAt: Date, roomId: string | null, clinicId: string | null) {
  const live = appointments.value.find((a) => a.id === src.id)
  const orig = live ? { starts_at: live.starts_at, ends_at: live.ends_at, room_id: live.room_id, clinic_id: live.clinic_id } : null
  // Picked in another clinic's column (all clinics on screen): it moves there.
  const movesClinic = !!clinicId && !!src.clinicId && clinicId !== src.clinicId
  function revert() {
    if (live && orig) {
      live.starts_at = orig.starts_at
      live.ends_at = orig.ends_at
      live.room_id = orig.room_id
      live.clinic_id = orig.clinic_id
    }
  }
  if (live) {
    live.starts_at = newStartsAt.toISOString()
    live.ends_at = newEndsAt.toISOString()
    live.room_id = roomId
    if (movesClinic) live.clinic_id = clinicId
  }

  pendingReschedule.value = {
    appointmentId: src.id,
    patientId: src.patientId,
    patientName: src.patientName,
    appointmentTypeName: src.appointmentTypeName,
    origStartsAt: src.startsAt,
    newStartsAt: newStartsAt.toISOString(),
    newEndsAt: newEndsAt.toISOString(),
    newRoomId: roomId,
    newClinicId: movesClinic ? clinicId : undefined,
    revert,
  }
  reschedulingAppointment.value = null
}

async function onAppointmentDragEnd(e: PointerEvent) {
  const s = dragState.value
  // Another finger lifting is not the end of this drag. The listeners used to
  // come off first, so it ended the drag without saving or reverting it.
  if (s && e.pointerId !== s.pointerId) return
  stopListeningForDrag()
  dragRow = null
  if (!s) return
  dragState.value = null
  if (!dragMoved.value) return

  const appt = appointments.value.find((a) => a.id === s.apptId)
  if (!appt) return
  const orig = { starts_at: s.origStartsAt, ends_at: s.origEndsAt, room_id: s.origRoomId, clinic_id: s.origClinicId }

  function revert() {
    appt!.starts_at = orig.starts_at
    appt!.ends_at = orig.ends_at
    appt!.room_id = orig.room_id
    appt!.clinic_id = orig.clinic_id
  }

  // The hours of the clinic it was dropped at.
  const dropClinic = appt.clinic_id ?? store.currentClinicId
  if (
    apptOutsideWorkingHours(new Date(appt.starts_at), appt.practitioner_id, dropClinic) ||
    apptOutsideWorkingHours(new Date(new Date(appt.ends_at).getTime() - 1), appt.practitioner_id, dropClinic)
  ) {
    if (!(await askOutOfHours('save'))) {
      revert()
      return
    }
  }

  // Where it was dropped, taken now: the lookup below is a round trip, and
  // the live row can be replaced by a reload in the meantime.
  const next = { starts_at: appt.starts_at, ends_at: appt.ends_at, room_id: appt.room_id, clinic_id: appt.clinic_id ?? null }
  const same = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()
  const sameStart = same(next.starts_at, orig.starts_at)
  const movesClinic = !!next.clinic_id && next.clinic_id !== orig.clinic_id
  // Snapped back to where it started: nothing to save or to ask about.
  if (sameStart && same(next.ends_at, orig.ends_at) && next.room_id === orig.room_id && !movesClinic) return

  function proceed() {
    if (sameStart) {
      saveInPlace(appt!.id, { ends_at: next.ends_at, room_id: next.room_id, ...(movesClinic ? { clinic_id: next.clinic_id! } : {}) }, revert)
      return
    }
    dragRow = appt!
    pendingReschedule.value = {
      appointmentId: appt!.id,
      patientId: appt!.patient_id,
      patientName: appt!.patients ? `${appt!.patients.first_name} ${appt!.patients.last_name ?? ''}`.trim() : '',
      appointmentTypeName: appt!.appointment_types?.name ?? null,
      origStartsAt: orig.starts_at,
      newStartsAt: next.starts_at,
      newEndsAt: next.ends_at,
      newRoomId: next.room_id,
      newClinicId: movesClinic ? next.clinic_id : undefined,
      revert,
    }
  }

  const clashes = await findMoveClashes({ appointmentId: appt.id, practitionerId: appt.practitioner_id, roomId: next.room_id, clinicId: dropClinic, startsAt: next.starts_at, endsAt: next.ends_at })
  if (clashes.length) {
    moveClash.value = { clashes, proceed, back: revert }
    return
  }
  proceed()
}

function cancelReschedule() {
  pendingReschedule.value?.revert()
  pendingReschedule.value = null
  dragRow = null
}

async function confirmReschedule(payload: { reasonId: string | null; note: string; applyFee: boolean; resendConfirmation: boolean }) {
  const pending = pendingReschedule.value
  if (!pending) return

  const { data: moved, error } = await supabase
    .from('appointments')
    .update({ starts_at: pending.newStartsAt, ends_at: pending.newEndsAt, room_id: pending.newRoomId, rescheduled: true, ...(pending.newClinicId ? { clinic_id: pending.newClinicId } : {}) })
    .eq('id', pending.appointmentId)
    .select('id')
  if (error || !moved?.length) {
    pending.revert()
    moveFailed(error)
    pendingReschedule.value = null
    return
  }

  await supabase.from('appointment_reschedules').insert({
    account_id: store.accountId!,
    appointment_id: pending.appointmentId,
    from_starts_at: pending.origStartsAt,
    to_starts_at: pending.newStartsAt,
    reason_id: payload.reasonId,
    note: payload.note || null,
    fee_applied: payload.applyFee,
    created_by: store.teamMember?.id ?? null,
  })
  // The time it left, to the waitlist -- when the clinic offers freed slots
  // automatically; the server decides (offer-next, movedFrom).
  useStaffFetch('/api/waitlist/offer-next', { method: 'POST', body: { appointmentId: pending.appointmentId, movedFrom: pending.origStartsAt } }).catch(() => {})

  if (payload.applyFee && store.schedulingPolicyFeeCents) {
    // The fee's receipt and its line in one transaction (raise_invoice):
    // written as two inserts, a refused line left a receipt with a total and
    // nothing on it. Unpaid -- it goes on the patient's balance.
    const { invoice: feeInvoice, error: feeError } = await raiseInvoice(supabase, {
      patientId: pending.patientId,
      description: 'Scheduling policy fee',
      amountCents: store.schedulingPolicyFeeCents,
    })
    // The move itself stands; it is the fee that is missing, and nothing else
    // on screen would say so.
    if (!feeInvoice) {
      console.error('[calendar] scheduling policy fee was not raised', feeError)
      useToast().showToast(
        t(
          `The appointment was moved, but the fee was NOT added (${feeError}). Add it from the patient's Money tab.`,
          `La cita se ha movido, pero el cargo NO se ha añadido (${feeError}). Añádelo desde la pestaña Dinero del paciente.`,
        ),
        'error',
        20000,
      )
    }
  }

  if (payload.resendConfirmation) {
    fire('appointment.rescheduled', { patientId: pending.patientId, appointmentId: pending.appointmentId })
  }

  pendingReschedule.value = null
  dragRow = null
  // Reschedule-mode moves can land on a day/week that isn't the one already
  // loaded into `appointments.value` (drag-and-drop moves never leave the
  // loaded range, so this was a no-op for that flow before) -- reloading
  // whatever range is currently in view is what makes the appointment show
  // up in its new slot if that's the range being looked at, and disappear
  // from it otherwise.
  await reloadAfterChange()
}

// Wraps openEditModal so the click the browser synthesizes right after a
// real drag doesn't reopen the modal the drag was meant to replace.
function handleAppointmentClick(appt: AppointmentRow, e?: MouseEvent) {
  if (dragMoved.value) {
    dragMoved.value = false
    return
  }
  // A slot click while reschedule-mode is active is what moves the
  // appointment -- opening some other appointment's edit modal mid-pick
  // would be a confusing second interaction on top of that. The click is not
  // lost either: it picks the slot under the card, which then asks about the
  // clash like any other move onto a taken time. It used to do nothing, so a
  // visit could not be moved beside another one this way at all.
  if (picking.value) {
    if (e && appt.id !== reschedulingAppointment.value?.id) pickSlotUnder(e)
    return
  }
  if (opensCheckout(appt)) {
    openCheckout(appt)
    return
  }
  openEditModal(appt)
}

// A click on a visit opens its window (CalendarCheckoutDialog, canvas B2 and
// G1-G3) on the salida, whatever its stage: it is where the desk checks the
// patient in or charges them, as the clinic's steps say (salidaLeadsWith), and
// books the next one. Its "La cita" tab is what the side panel was. A class,
// the ghost of a moved visit, a deleted one, someone who cannot take payments
// or is only looking (read-only) open the same window on La cita instead
// (openEditModal).
function opensCheckout(appt: AppointmentRow): boolean {
  if (readOnly.value || appt._class || appt._movedFrom || appt.deleted_at) return false
  if (!can('billing_access') || clickOpensPanel()) return false
  return true
}
const checkoutAppointment = ref<AppointmentRow | null>(null)
const checkoutTab = ref<'salida' | 'cita' | 'cobro'>('salida')
function openCheckout(appt: AppointmentRow, tab: 'salida' | 'cita' | 'cobro' = 'salida') {
  closeHoverCardNow()
  modalOpen.value = false
  checkoutTab.value = tab
  checkoutAppointment.value = appt
  // A time picked on the calendar belongs to the window it was picked for,
  // and is set again right after this by the pick that reopens it.
  checkoutPicks.value = null
}
// Looked up by id in the live list, as openAppointment is: a step taken in the
// window reloads the grid, and the window is handed the fresh row.
const checkoutRow = computed(() => {
  const c = checkoutAppointment.value
  if (!c) return null
  return appointments.value.find((a) => a.id === c.id) ?? todayRows.value.find((a) => a.id === c.id) ?? c
})
// What the window's "La cita" tab draws: the props the side panel was given.
const checkoutPanel = computed(() => {
  const r = checkoutRow.value
  if (!r) return null
  return {
    appointment: r,
    view: blockView(r),
    payment: paymentFor(r),
    priceCents: priceFor(r),
    rooms: rooms.value,
    appointmentTypes: typesForPanel(r.appointment_type_id),
    teamMembers: clinicTeamMembers.value,
    overrides: overrides.value,
  }
})
// "Elegir en el calendario" in the window: the window closes, the calendar
// itself is where the next visit's time is picked -- any day, any column, as
// "Mover…" picks a new time -- and the window opens again with that time
// ticked, so its one button charges and books it. It used to open the
// new-appointment side panel instead, which took the visit out of the window
// it was being charged in.
const pickingNextFor = ref<AppointmentRow | null>(null)
type NextPick = { at: string; roomId: string | null; clinicId?: string | null; practitionerId?: string | null }
/**
 * The times ticked in the window, handed to it as it reopens: the ones it
 * had ticked when it went to the calendar, and the one just picked there.
 * Several next visits can be booked at once, so a pick adds to them.
 */
const checkoutPicks = ref<NextPick[] | null>(null)
/** What the window had ticked when "Elegir en el calendario" closed it. */
let picksBeforeCalendar: NextPick[] = []
/** Who the time picked on the calendar is with: the window's tab then (null: the visit's practitioner). */
let pickNextPractitioner: string | null = null
// Either pick mode: a slot click picks rather than books.
const picking = computed(() => !!reschedulingAppointment.value || !!pickingNextFor.value)
function checkoutBookOnCalendar(picks: NextPick[] = [], practitionerId: string | null = null) {
  const row = checkoutRow.value
  checkoutAppointment.value = null
  checkoutPicks.value = null
  picksBeforeCalendar = picks
  pickNextPractitioner = practitionerId
  if (!row || readOnly.value) return
  reschedulingAppointment.value = null
  pickingNextFor.value = row
}
/** Out of the pick, back to the window it came from, as it was. */
function cancelPickNext() {
  const row = pickingNextFor.value
  pickingNextFor.value = null
  if (!row) return
  openCheckout(row)
  checkoutPicks.value = picksBeforeCalendar.length ? picksBeforeCalendar : null
}
function closeCheckout() {
  checkoutAppointment.value = null
  checkoutPicks.value = null
}
// clinicId: the clinic of the column picked in, which differs from the
// sidebar's only under «Todas las clínicas».
function pickSlot(day: Date, time: string, roomId: string | null, clinicId: string | null = store.currentClinicId) {
  if (reschedulingAppointment.value) void pickRescheduleSlot(day, time, roomId, clinicId)
  else if (pickingNextFor.value) void pickNextVisitSlot(day, time, roomId, clinicId)
}
// The same questions a move asks before it lands -- outside working hours,
// blocked time -- then the window, with the time ticked.
async function pickNextVisitSlot(day: Date, time: string, roomId: string | null, clinicId: string | null) {
  const src = pickingNextFor.value
  if (!src || moveClash.value || outOfHoursAsk.value) return
  const [h, m] = time.split(':').map(Number)
  const startsAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0)
  if (startsAt.getTime() < Date.now()) {
    useToast().showToast(t('That time has already passed. Pick a later one.', 'Esa hora ya ha pasado. Elige una posterior.'), 'error')
    return
  }
  const endsAt = new Date(startsAt.getTime() + (new Date(src.ends_at).getTime() - new Date(src.starts_at).getTime()))
  // With whoever the window's tab was on, which need not be this visit's practitioner.
  const practitionerId = pickNextPractitioner ?? src.practitioner_id
  if (apptOutsideWorkingHours(startsAt, practitionerId, clinicId) || apptOutsideWorkingHours(new Date(endsAt.getTime() - 1), practitionerId, clinicId)) {
    if (!(await askOutOfHours('save'))) return
    if (pickingNextFor.value !== src) return
  }
  const clashes = await findMoveClashes({ appointmentId: src.id, practitionerId, roomId, clinicId, startsAt, endsAt })
  if (pickingNextFor.value !== src) return
  const place = () => {
    pickingNextFor.value = null
    openCheckout(src)
    const at = startsAt.toISOString()
    checkoutPicks.value = [...picksBeforeCalendar.filter((p) => new Date(p.at).getTime() !== startsAt.getTime()), { at, roomId, clinicId, practitionerId }]
  }
  // Going back leaves the pick on: the next click is another try.
  if (clashes.length) {
    moveClash.value = { clashes, proceed: place, back: () => {} }
    return
  }
  place()
}
// Escape leaves either pick, when nothing is open on top of the calendar.
function onPickKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || moveClash.value || outOfHoursAsk.value || pendingReschedule.value) return
  if (pickingNextFor.value) cancelPickNext()
  else if (reschedulingAppointment.value) cancelRescheduleMode()
}
onMounted(() => window.addEventListener('keydown', onPickKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onPickKey))
function checkoutReschedule(appointmentId: string) {
  checkoutAppointment.value = null
  checkoutPicks.value = null
  // Their future visit is usually outside the range on screen: read it, then
  // hand it to the same reschedule mode the panel's "Move" starts.
  void supabase
    .from('appointments')
    .select(APPOINTMENT_SELECT)
    .eq('id', appointmentId)
    .maybeSingle()
    .then(({ data }) => {
      if (data) startReschedule(data as unknown as AppointmentRow)
    })
}
// When the visit's practitioner works on a day, for the next visit the
// checkout proposes: their week at this clinic with its one-off days
// (teamMembers carries both), the clinic's for someone who never set any; null
// when nothing is configured, [] for a day off. Not workingWindowsFor: that is
// whoever's tab is open, or everyone's union, so it offered hours this
// practitioner does not work -- and the grid's visible 08:00-21:00 stood in
// for the hours themselves.
// Another practitioner's, when the window's tab is on them.
function checkoutWindowsFor(day: Date, practitionerId?: string | null): [string, string][] | null {
  // The visit's own clinic, which under «Todas las clínicas» need not be the sidebar's.
  const clinicId = checkoutRow.value?.clinic_id ?? store.currentClinicId
  const clinicHours = clinicHoursOf(clinicId)
  const pid = practitionerId === undefined ? checkoutRow.value?.practitioner_id : practitionerId
  if (!pid) return unionWorkingWindows(day, clinicHours, clinicTeamMembersAt(clinicId).map((m) => m.business_hours))
  const hours = (teamMembersAt(clinicId).find((m) => m.id === pid)?.business_hours ?? null) as BusinessHours | null
  return hoursKnownOn(day, clinicHours, hours) ? practitionerWindowsOn(day, clinicHours, hours) : null
}
// The slot of the column a click on a card landed in.
function pickSlotUnder(e: MouseEvent) {
  const colEl = (e.currentTarget as HTMLElement | null)?.closest<HTMLElement>('[data-cal-col]')
  const c = gridColumns.value.find((g) => g.dayKey === colEl?.dataset.dayKey && g.roomId === colEl?.dataset.roomId)
  if (!colEl || !c) return
  const min = snapMin(e.clientY - colEl.getBoundingClientRect().top, topsForView())
  pickSlot(c.day, slotLabel(min), roomOfColumn(c.roomId), c.clinicId)
}

const { fire } = useAutomations()

// The visit's price with the practitioner's override, for "45 € al cobrar"
// and for the Cobro tab.
function priceFor(appt: AppointmentRow) {
  if (!appt.appointment_type_id || !appt.appointment_types) return 0
  return effectivePriceCents(appt.appointment_types.default_price_cents, appt.appointment_type_id, appt.practitioner_id ?? '', overrides.value)
}
function paymentFor(appt: AppointmentRow): VisitPayment {
  return visitPaymentById.value[appt.id] ?? { kind: 'none' }
}

// Hovering a block (mouse only) or moving the keyboard's cell onto it shows
// the read-only hover card, once the pointer rests (HOVER_REST_MS below).
// The card has no controls, but the pointer can travel onto it and it stays
// open there; a click on it opens the visit. On touch there is no card at
// all -- a tap opens the panel, whose header says the same things.
const hoveredAppt = ref<AppointmentRow | null>(null)
const hoverPos = ref({ x: 0, y: 0 })
const hoverCardEl = ref<any>(null)
let hoverShowTimer: ReturnType<typeof setTimeout> | null = null
let hoverHideTimer: ReturnType<typeof setTimeout> | null = null
let hoverAnchorRect: DOMRect | null = null
let hoverX = 0
let hoverResizeObserver: ResizeObserver | null = null

// Hovercard is a fixed 300px wide (AppointmentHoverCard.vue) -- shown on
// whichever side of the block actually has room, so on a block near the
// right edge of the screen it opens to the left instead of clamping back
// over the block itself and blocking clicks on it.
const HOVERCARD_WIDTH = 300
const HOVERCARD_GAP = 10

// The card's height isn't just unknown until first render -- it keeps
// changing after that too (usePatientFinancialSummary's balance/package
// fetch resolves async, "Recent activity" populates once loaded), so a
// single post-mount measurement still clipped a card that grew taller
// after that. A ResizeObserver re-clamps every time the real height
// changes instead, however many times that happens.
function updateHoverY() {
  if (!hoverAnchorRect) return
  const height = hoverCardEl.value?.$el?.offsetHeight ?? 380
  hoverPos.value = { x: hoverX, y: Math.max(8, Math.min(hoverAnchorRect.top, window.innerHeight - height - 8)) }
}

watch(hoveredAppt, async (appt) => {
  hoverResizeObserver?.disconnect()
  hoverResizeObserver = null
  if (!appt) return
  await nextTick()
  // $el is a comment node, not an element, when the card rendered nothing
  // (or failed to render), and observe() throws on that (JAVASCRIPT-NUXT-35).
  const el = hoverCardEl.value?.$el as Node | undefined
  if (!(el instanceof Element)) return
  hoverResizeObserver = new ResizeObserver(updateHoverY)
  hoverResizeObserver.observe(el)
  updateHoverY()
})
onUnmounted(() => hoverResizeObserver?.disconnect())

// The card waits for the pointer to come to rest on a block (HOVER_REST_MS
// after the last movement), the way PracticeHub's does: at a flat 300 ms from
// entering, it opened while the pointer was still travelling to a block, or
// pressing on one to drag it, and covered the slots around it. Once a card is
// up, moving to the next block swaps it quickly.
const HOVER_REST_MS = 550
const HOVER_SWAP_MS = 150
const HOVER_HIDE_MS = 250
// Nothing to glance at while something else has the floor: a drag, the
// panel, or the move it is asking about.
function hoverBlocked() {
  return !!(dragState.value || modalOpen.value || pendingReschedule.value || moveClash.value || outOfHoursAsk.value)
}
function hoverDelayFor(appt: AppointmentRow) {
  return hoveredAppt.value && hoveredAppt.value.id !== appt.id ? HOVER_SWAP_MS : HOVER_REST_MS
}
function onBlockPointerEnter(appt: AppointmentRow, event: PointerEvent) {
  if (event.pointerType !== 'mouse' || hoverBlocked() || event.buttons) return
  showHoverCardFor(appt, (event.currentTarget as HTMLElement).getBoundingClientRect(), hoverDelayFor(appt))
}
// Still moving over the block: the wait starts again.
function onBlockPointerMove(appt: AppointmentRow, event: PointerEvent) {
  if (event.pointerType !== 'mouse' || hoverBlocked()) return
  if (event.buttons) {
    if (hoverShowTimer) clearTimeout(hoverShowTimer)
    hoverShowTimer = null
    return
  }
  if (hoveredAppt.value?.id === appt.id) return
  showHoverCardFor(appt, (event.currentTarget as HTMLElement).getBoundingClientRect(), hoverDelayFor(appt))
}
// The card is somewhere to read, not only to glance at: the pointer can move
// on to it (to scroll a long one, or click it to open the visit) and it stays.
function onHoverCardEnter() {
  if (hoverHideTimer) {
    clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
  if (hoverShowTimer) {
    clearTimeout(hoverShowTimer)
    hoverShowTimer = null
  }
}
function onHoverCardClick() {
  const appt = hoveredAppt.value
  if (appt) openEditModal(appt)
}
function showHoverCardFor(appt: AppointmentRow, rect: DOMRect, delay: number) {
  // Only the card being kept is spared its hide; another visit's waits.
  if (hoverHideTimer && hoveredAppt.value?.id === appt.id) {
    clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
  if (hoverShowTimer) clearTimeout(hoverShowTimer)
  hoverShowTimer = setTimeout(() => {
    hoverShowTimer = null
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer)
      hoverHideTimer = null
    }
    hoveredAppt.value = appt
    const spaceRight = window.innerWidth - rect.right
    const spaceLeft = rect.left
    const showRight = spaceRight >= HOVERCARD_WIDTH + HOVERCARD_GAP || spaceRight >= spaceLeft
    hoverX = showRight
      ? Math.min(rect.right + HOVERCARD_GAP, window.innerWidth - HOVERCARD_WIDTH - HOVERCARD_GAP)
      : Math.max(HOVERCARD_GAP, rect.left - HOVERCARD_WIDTH - HOVERCARD_GAP)
    hoverAnchorRect = rect
    // Rough guess for the instant the card appears, before the resize
    // observer above has attached and measured anything real yet.
    hoverPos.value = { x: hoverX, y: Math.max(8, Math.min(rect.top, window.innerHeight - 380)) }
  }, delay)
}
function cancelHoverShow() {
  if (hoverShowTimer) {
    clearTimeout(hoverShowTimer)
    hoverShowTimer = null
  }
  if (hoverHideTimer) clearTimeout(hoverHideTimer)
  hoverHideTimer = setTimeout(() => {
    hoverHideTimer = null
    hoveredAppt.value = null
  }, HOVER_HIDE_MS)
}
// Dragging an appointment keeps the pointer over the calendar the whole
// time, so mouseleave never fires on the original block -- the hover card
// would otherwise stay open (and stale) through the entire drag.
function closeHoverCardNow() {
  if (hoverShowTimer) {
    clearTimeout(hoverShowTimer)
    hoverShowTimer = null
  }
  if (hoverHideTimer) {
    clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
  hoveredAppt.value = null
}
// The hovered row as it is now. hoveredAppt is the object that was under the
// pointer, and a refresh (realtime, a check-in from the flow tracker) replaces
// rows rather than mutating them, so the card would show the old row beside a
// view built from the new one.
const hoveredRow = computed(() => {
  const appt = hoveredAppt.value
  if (!appt) return null
  return appointments.value.find((a) => a.id === appt.id) ?? appt
})
const hoveredRoomName = computed(() => rooms.value.find((r) => r.id === hoveredAppt.value?.room_id)?.name ?? null)

// --- Empty slots: hover, keyboard focus, touch ---
// Every column on screen, left to right: rooms in Day view, day x room in the
// week views. A cell is (column, minute since the grid's first hour), one slot tall.
const gridColumns = computed(() => {
  const days = viewMode.value === 'day' ? [anchorDate.value] : visibleWeekDays.value
  return days.flatMap((day) => dayColumns.value.map((c) => ({ day, dayKey: toDateKey(day), roomId: c.id, roomName: c.name, clinicId: c.clinicId })))
})
interface Cell { col: number; min: number }
const focusCell = ref<Cell | null>(null)
const hoverCell = ref<Cell | null>(null)
const gridHasFocus = ref(false)
// The focus cell was put there by a finger's first tap, not by the keyboard:
// it is a slot about to be booked, not a visit being selected.
const focusByTouch = ref(false)
let lastPointerType = 'mouse'

function colIndex(dayKey: string, roomId: string) {
  return gridColumns.value.findIndex((c) => c.dayKey === dayKey && c.roomId === roomId)
}
function cellStart(cell: Cell): Date {
  const c = gridColumns.value[cell.col]
  const d = new Date(c.day)
  d.setHours(startHour.value, cell.min, 0, 0)
  return d
}
function cellTimeLabel(cell: Cell) {
  return slotLabel(cell.min)
}
// Where in its column an event landed, in px from the top. Measured from
// clientY rather than read off offsetY: offsetY is relative to whatever
// element was hit, and is not set at all on some synthesised events -- a
// tap came through as "Reservar NaN:NaN".
function yInColumn(e: MouseEvent) {
  return e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top
}
function snapMin(offsetY: number, tops: HourTops) {
  if (!Number.isFinite(offsetY)) return 0
  const m = Math.floor(gridMinuteAt(tops, offsetY) / SLOT_MIN.value) * SLOT_MIN.value
  return Math.min(Math.max(0, m), totalMin.value - SLOT_MIN.value)
}

// The visible appointment covering a cell, if any -- what Enter opens.
function appointmentAtCell(cell: Cell): AppointmentRow | null {
  const c = gridColumns.value[cell.col]
  if (!c) return null
  const at = cellStart(cell).getTime()
  return (
    appointments.value.find(
      (a) =>
        isApptVisible(a) &&
        a.status !== 'cancelled' &&
        colIdOf(a.room_id, a.clinic_id) === c.roomId &&
        toDateKey(new Date(a.starts_at)) === c.dayKey &&
        new Date(a.starts_at).getTime() <= at &&
        new Date(a.ends_at).getTime() > at,
    ) ?? null
  )
}
// Free = nothing booked or blocked across the slot, and somebody works then.
// Hatched hours still take a click (with the out-of-hours confirm), but the
// grid does not invite one there.
function cellIsFree(cell: Cell): boolean {
  const c = gridColumns.value[cell.col]
  if (!c) return false
  const start = cellStart(cell).getTime()
  const end = start + SLOT_MIN.value * 60000
  const overlaps = (s: string, e: string) => new Date(s).getTime() < end && new Date(e).getTime() > start
  if (appointments.value.some((a) => isApptVisible(a) && a.status !== 'cancelled' && colIdOf(a.room_id, a.clinic_id) === c.roomId && overlaps(a.starts_at, a.ends_at))) return false
  if (blocksForRoomOnDay(c.day, c.roomId).some((b) => overlaps(b.starts_at, b.ends_at))) return false
  if (freedSlotsFor(c.dayKey, c.roomId).some((f) => overlaps(f.offered_starts_at, f.offered_ends_at ?? f.offered_starts_at))) return false
  return isWorkingTime(new Date(start), c.clinicId)
}

// What the ghost is drawn on: the keyboard's cell while the grid has focus,
// otherwise whatever the pointer is over.
const ghostCell = computed<Cell | null>(() => (gridHasFocus.value && focusCell.value) || hoverCell.value)
// While the create panel is open, the slot it is booking is marked solid on
// the grid -- it has no backdrop, so the two are read side by side.
function createGhostFor(dayKey: string, roomId: string) {
  if (!modalOpen.value || modalMode.value !== 'create' || !prefill.value) return null
  if (prefill.value.date !== dayKey || colIdOf(prefill.value.roomId || null, prefill.value.clinicId) !== roomId) return null
  const [h, m] = prefill.value.time.split(':').map(Number)
  const min = h * 60 + m - startHour.value * 60
  // Over a taken slot the full-width marker would hide the visit already
  // there; the gutter carries it instead (gutterMarkFor).
  const taken = !!appointmentAtCell({ col: colIndex(dayKey, roomId), min })
  return { min, label: prefill.value.time, taken }
}
// The gutter beside a taken slot: outlined where a click (or a second tap)
// would book another visit at that time, solid while that one is being booked.
function gutterMarkFor(dayKey: string, roomId: string): { min: number; solid: boolean } | null {
  const creating = createGhostFor(dayKey, roomId)
  if (creating) return creating.taken ? { min: creating.min, solid: true } : null
  if (readOnly.value || picking.value || modalOpen.value) return null
  const cell = gridHasFocus.value && focusCell.value ? (focusByTouch.value ? focusCell.value : null) : hoverCell.value
  if (!cell) return null
  const c = gridColumns.value[cell.col]
  if (!c || c.dayKey !== dayKey || c.roomId !== roomId || !appointmentAtCell(cell)) return null
  return { min: cell.min, solid: false }
}
function ghostFor(dayKey: string, roomId: string) {
  const cell = ghostCell.value
  if (!cell || readOnly.value || picking.value || (modalOpen.value && modalMode.value === 'create')) return null
  const c = gridColumns.value[cell.col]
  if (!c || c.dayKey !== dayKey || c.roomId !== roomId) return null
  if (appointmentAtCell(cell)) return null
  return { min: cell.min, free: cellIsFree(cell), label: cellTimeLabel(cell) }
}
// The appointment under the keyboard's cell is "selected": ringed, and the
// one Enter opens.
const selectedApptId = computed(() => {
  if (!gridHasFocus.value || !focusCell.value || focusByTouch.value) return null
  return appointmentAtCell(focusCell.value)?.id ?? null
})

// Keyboard focus on a block shows the same card, straight away.
watch(
  () => selectedApptId.value,
  (id) => {
    if (!id) {
      if (hoveredAppt.value && !hoverCell.value) closeHoverCardNow()
      return
    }
    const appt = appointments.value.find((a) => a.id === id)
    nextTick(() => {
      const el = document.querySelector<HTMLElement>(`[data-appt-id="${id}"]`)
      if (appt && el) showHoverCardFor(appt, el.getBoundingClientRect(), 0)
    })
  },
)

// The time the pointer is at, marked in the hour gutter so a row can be read
// off without following a gridline across the screen. Over a visit it is that
// visit's start: an 11:15 visit hovered in its lower half read "11:30", the
// slot under the pointer, which is not a time the visit has.
const pointerGutterMin = ref<number | null>(null)
const gutterHoverMin = computed(() => {
  if (gridHasFocus.value && focusCell.value && !focusByTouch.value) return focusCell.value.min
  return pointerGutterMin.value
})
// The start of whatever is under the pointer -- a visit, a class, a "+N"
// chip or one of its entries, a moved visit's marker, a start with places --
// in grid minutes; null over the bare column. Each carries its own start in
// data-starts-at: going by data-appt-id alone covered plain visits only, and a
// moved visit's marker read the time it went TO rather than the one it is at.
function blockStartMinUnder(e: PointerEvent): number | null {
  if (e.target === e.currentTarget) return null
  const el = (e.target as Element | null)?.closest?.('[data-starts-at]')
  if (!el || !(e.currentTarget as Element).contains(el)) return null
  const min = minuteOfGrid(el.getAttribute('data-starts-at') ?? '')
  return Number.isFinite(min) && min >= 0 && min < totalMin.value ? min : null
}
function clearColumnHover() {
  hoverCell.value = null
  pointerGutterMin.value = null
}

function onColumnPointerMove(e: PointerEvent, dayKey: string, roomId: string, tops: HourTops) {
  if (e.pointerType !== 'mouse' || dragState.value) {
    pointerGutterMin.value = null
    return
  }
  if (rangeSelect.value?.dragged) {
    hoverCell.value = null
    return
  }
  const gutterMin = blockStartMinUnder(e) ?? snapMin(yInColumn(e), tops)
  if (pointerGutterMin.value !== gutterMin) pointerGutterMin.value = gutterMin
  // Only the bare column: over a block or a band the pointer is on that, not
  // on a free slot.
  if (e.target !== e.currentTarget) {
    hoverCell.value = null
    return
  }
  const col = colIndex(dayKey, roomId)
  const min = snapMin(yInColumn(e), tops)
  if (hoverCell.value?.col !== col || hoverCell.value?.min !== min) hoverCell.value = { col, min }
}
function onColumnPointerDown(e: PointerEvent, day: Date, roomId: string, tops: HourTops) {
  lastPointerType = e.pointerType
  startRangeSelect(e, day, roomId, tops)
}

// Pressing on an empty slot and dragging down (or up) selects a stretch of
// time; letting go there opens "Bloquear horario" for exactly that stretch,
// the way PracticeHub creates availability. A press that does not leave its
// slot is still a click, and books as before.
interface RangeSelect {
  dayKey: string
  day: Date
  roomId: string
  tops: HourTops
  el: HTMLElement
  anchor: number
  cur: number
  dragged: boolean
  /** Let go: drawn under the dialog until it closes. */
  done: boolean
}
const rangeSelect = shallowRef<RangeSelect | null>(null)
let suppressColumnClick = false
function startRangeSelect(e: PointerEvent, day: Date, roomId: string, tops: HourTops) {
  if (e.pointerType !== 'mouse' || e.button !== 0 || e.target !== e.currentTarget) return
  if (readOnly.value || picking.value || loading.value || dragState.value || modalOpen.value) return
  const min = snapMin(yInColumn(e), tops)
  rangeSelect.value = { dayKey: toDateKey(day), day, roomId, tops, el: e.currentTarget as HTMLElement, anchor: min, cur: min, dragged: false, done: false }
  window.addEventListener('pointermove', onRangeSelectMove)
  window.addEventListener('pointerup', onRangeSelectUp)
  window.addEventListener('pointercancel', cancelRangeSelect)
  window.addEventListener('keydown', onRangeSelectKey)
}
function stopRangeSelectListeners() {
  window.removeEventListener('pointermove', onRangeSelectMove)
  window.removeEventListener('pointerup', onRangeSelectUp)
  window.removeEventListener('pointercancel', cancelRangeSelect)
  window.removeEventListener('keydown', onRangeSelectKey)
  document.body.style.userSelect = ''
}
function onRangeSelectMove(e: PointerEvent) {
  const sel = rangeSelect.value
  if (!sel || sel.done) return
  const min = snapMin(e.clientY - sel.el.getBoundingClientRect().top, sel.tops)
  if (min === sel.cur) return
  const dragged = sel.dragged || min !== sel.anchor
  if (dragged && !sel.dragged) {
    document.body.style.userSelect = 'none'
    window.getSelection()?.removeAllRanges()
    hoverCell.value = null
    closeHoverCardNow()
  }
  rangeSelect.value = { ...sel, cur: min, dragged }
}
function onRangeSelectUp() {
  const sel = rangeSelect.value
  stopRangeSelectListeners()
  if (!sel || !sel.dragged) {
    rangeSelect.value = null
    return
  }
  // The click that follows this release would book the slot it landed on.
  suppressColumnClick = true
  setTimeout(() => (suppressColumnClick = false), 0)
  const from = Math.min(sel.anchor, sel.cur)
  const to = Math.max(sel.anchor, sel.cur) + SLOT_MIN.value
  rangeSelect.value = { ...sel, done: true }
  blockPrefill.value = { date: sel.dayKey, time: slotLabel(from), endTime: slotLabel(to), roomId: roomOfColumn(sel.roomId) ?? '', fromGrid: true, clinicId: clinicOfCol(sel.roomId) }
  editingBlock.value = null
  blockModalOpen.value = true
}
function cancelRangeSelect() {
  stopRangeSelectListeners()
  rangeSelect.value = null
}
function onRangeSelectKey(e: KeyboardEvent) {
  if (e.key === 'Escape') cancelRangeSelect()
}
watch(blockModalOpen, (open) => {
  if (!open && rangeSelect.value?.done) rangeSelect.value = null
})
onUnmounted(stopRangeSelectListeners)
// The stretch being selected, where it is drawn in this column.
function rangeSelectFor(dayKey: string, roomId: string) {
  const sel = rangeSelect.value
  if (!sel?.dragged || sel.dayKey !== dayKey || sel.roomId !== roomId) return null
  const from = Math.min(sel.anchor, sel.cur)
  const to = Math.max(sel.anchor, sel.cur) + SLOT_MIN.value
  const top = gridYAt(sel.tops, from)
  return { top, height: gridYAt(sel.tops, to) - top, label: `${slotLabel(from)} – ${slotLabel(to)}` }
}

// A tap on touch shows the ghost first and books on the second tap on the
// same cell, so a finger resting on the grid while scrolling does not open a
// form. A mouse click books straight away, as it always has.
function onColumnClick(e: MouseEvent, day: Date, roomId: string, tops: HourTops) {
  if (suppressColumnClick || blockModalOpen.value) {
    suppressColumnClick = false
    return
  }
  // The cell under the pointer, not the nearest slot boundary: a click in the
  // lower half of 18:00-18:30 is a click on 18:00.
  const cell = { col: colIndex(toDateKey(day), roomId), min: snapMin(yInColumn(e), tops) }
  const time = slotLabel(cell.min)
  const room = roomOfColumn(roomId)
  const clinicId = clinicOfCol(roomId)
  if (picking.value) {
    pickSlot(day, time, room, clinicId)
    return
  }
  if (lastPointerType === 'touch' || lastPointerType === 'pen') {
    const same = focusCell.value?.col === cell.col && focusCell.value?.min === cell.min && gridHasFocus.value
    focusCell.value = cell
    gridHasFocus.value = true
    focusByTouch.value = true
    if (!same) return
  }
  // Arrow keys carry on from wherever the mouse last booked.
  focusCell.value = cell
  openCreateAt(day, time, room, { clinicId })
}

function openCreateAt(day: Date, time: string, roomId: string | null, place?: { practitionerId?: string; appointmentTypeId?: string; clinicId?: string | null }) {
  // Every way of booking -- the button, a slot click, Enter on a cell, the
  // phone agenda -- ends here, so a read-only calendar is refused once.
  if (readOnly.value) return
  // A slot clicked while "book next" is open only moves that booking; any
  // other way in starts from nothing.
  // "Reservar otra" carries the last booking's practitioner and type while
  // the patient stays pinned.
  if (!(modalOpen.value && modalMode.value === 'create')) {
    const carry = bookAgainCarry.value
    bookNext.value = carry && bookingFor.value?.id === carry.patientId ? { ...carry } : null
  }
  // A free place clicked (rows mode, one row per place) says whose and of
  // what type, as well as when.
  // The clinic of the column clicked; anything else books at the sidebar's.
  prefill.value = { date: toDateKey(day), time, roomId: roomId ?? '', practitionerId: place?.practitionerId, appointmentTypeId: place?.appointmentTypeId, clinicId: place?.clinicId ?? store.currentClinicId }
  modalMode.value = 'create'
  editingAppointment.value = null
  modalOpen.value = true
}

// "Book next appointment" on an open visit: the usual end of a visit is
// booking the one after it, so the new-appointment panel opens on the same
// patient, with the same practitioner, room and type, at the same time one
// care-plan interval on (a visit every 4 days on a twice-a-week plan), or a
// week on for a patient with no plan. Only a starting point: the panel checks
// it against the diary, its date and time are fields like any other, and a
// slot clicked on the grid still moves it. A first visit or a report is not
// what comes next, so those leave the type at the panel's own default.
const ONE_OFF_STAGES = ['first_visit', 'first_visit_offer', 'report']
const bookNext = ref<{ patientId: string; practitionerId: string; appointmentTypeId: string } | null>(null)
async function bookNextFor(a: AppointmentRow) {
  if (readOnly.value) return
  const carriesType = !!a.appointment_type_id && visitTypes.value.some((x) => x.id === a.appointment_type_id)
  const [type, plans] = await Promise.all([
    carriesType ? supabase.from('appointment_types').select('stage').eq('id', a.appointment_type_id!).maybeSingle() : null,
    // The patient's current plan, as the new-appointment panel reads it.
    supabase.from('care_plans').select('frequency_value, frequency_unit, visits_per_period').eq('patient_id', a.patient_id).order('created_at', { ascending: false }).limit(1),
  ])
  const appointmentTypeId = type && !type.error && !ONE_OFF_STAGES.includes(type.data?.stage ?? '') ? a.appointment_type_id! : ''
  const plan = plans.data?.[0]
  const start = new Date(a.starts_at)
  const day = new Date(start)
  day.setDate(day.getDate() + (plan ? carePlanGapDays(plan) : 7))
  // A visit opened from weeks back: a week after it is in the past too.
  const from = day.getTime() > Date.now() ? day : anchorDate.value
  modalOpen.value = false
  openCreateAt(from, `${pad(start.getHours())}:${pad(start.getMinutes())}`, a.room_id, { clinicId: a.clinic_id ?? store.currentClinicId })
  bookNext.value = {
    patientId: a.patient_id,
    practitionerId: a.practitioner_id && teamMembers.value.some((m) => m.id === a.practitioner_id) ? a.practitioner_id : '',
    appointmentTypeId,
  }
}

const gridRef = ref<HTMLElement | null>(null)
// Only KEYBOARD focus draws the focus cell. A mouse click also focuses the
// grid (it is tabbable), and drawing a ghost at the keyboard's cell then would
// fight the one under the pointer.
function onGridFocus() {
  if (!gridRef.value?.matches(':focus-visible')) return
  activateKeyboardFocus()
}
function activateKeyboardFocus() {
  gridHasFocus.value = true
  focusByTouch.value = false
  if (!focusCell.value) {
    // Start where the day is: now, if it is on screen, else the first hour
    // anybody works.
    const nowMin = now.value.getHours() * 60 + now.value.getMinutes() - startHour.value * 60
    const onScreen = gridColumns.value.findIndex((c) => isSameDate(c.day, now.value))
    const min = onScreen >= 0 && nowMin >= 0 && nowMin < totalMin.value ? Math.floor(nowMin / SLOT_MIN.value) * SLOT_MIN.value : 0
    focusCell.value = { col: Math.max(0, onScreen), min }
  }
}
function onGridBlur(e: FocusEvent) {
  if (gridRef.value?.contains(e.relatedTarget as Node | null)) return
  gridHasFocus.value = false
}
function onGridKeydown(e: KeyboardEvent) {
  if (!gridHasFocus.value && e.key.startsWith('Arrow')) {
    e.preventDefault()
    activateKeyboardFocus()
    return
  }
  const cell = focusCell.value
  if (!cell) return
  const lastCol = gridColumns.value.length - 1
  const lastMin = totalMin.value - SLOT_MIN.value
  let next: Cell | null = null
  switch (e.key) {
    case 'ArrowUp':
      next = { col: cell.col, min: Math.max(0, cell.min - SLOT_MIN.value) }
      break
    case 'ArrowDown':
      next = { col: cell.col, min: Math.min(lastMin, cell.min + SLOT_MIN.value) }
      break
    case 'ArrowLeft':
      next = { col: Math.max(0, cell.col - 1), min: cell.min }
      break
    case 'ArrowRight':
      next = { col: Math.min(lastCol, cell.col + 1), min: cell.min }
      break
    case 'Enter':
    case ' ': {
      e.preventDefault()
      // Mid-load, what is in a cell is not known yet: Enter could book over a
      // visit that is on its way. The cursor still moves.
      if (loading.value) return
      const appt = appointmentAtCell(cell)
      // Picking a new time for a visit: Enter picks the cell, taken or not.
      if (appt && !picking.value) handleAppointmentClick(appt)
      else {
        const c = gridColumns.value[cell.col]
        if (picking.value) pickSlot(c.day, slotLabel(cell.min), roomOfColumn(c.roomId), c.clinicId)
        else openCreateAt(c.day, slotLabel(cell.min), roomOfColumn(c.roomId), { clinicId: c.clinicId })
      }
      return
    }
    case 'Escape':
      gridRef.value?.blur()
      return
    default:
      return
  }
  e.preventDefault()
  focusByTouch.value = false
  focusCell.value = next
  nextTick(() => document.querySelector('[data-grid-focus]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
}
// Read out by screen readers as the focus moves.
const focusAnnouncement = computed(() => {
  const cell = focusCell.value
  if (!gridHasFocus.value || !cell) return ''
  const c = gridColumns.value[cell.col]
  if (!c) return ''
  const appt = appointmentAtCell(cell)
  const where = [viewMode.value === 'day' ? '' : formatWeekdayDate(c.day), c.roomName, cellTimeLabel(cell)].filter(Boolean).join(', ')
  if (appt) return `${where}: ${blockView(appt).name}, ${stageLabel(stageOf(appt), appt.checked_in_at ? formatTime(appt.checked_in_at) : null)}`
  return `${where}: ${cellIsFree(cell) ? t('free', 'libre') : t('unavailable', 'no disponible')}`
})
// Where the keyboard's cell sits in its column, for the focus ring.
function focusRectFor(dayKey: string, roomId: string, tops: HourTops) {
  const cell = focusCell.value
  if (!gridHasFocus.value || !cell) return null
  const c = gridColumns.value[cell.col]
  if (!c || c.dayKey !== dayKey || c.roomId !== roomId) return null
  return { top: slotTop(tops, cell.min), height: slotHeight(tops, cell.min) }
}

// A slot freed by a cancellation and offered to the waitlist. It is not free
// -- someone has until the offer expires to take it -- so it is drawn where
// the cancelled visit was, naming who has it and until when.
function freedSlotsFor(dayKey: string, roomId: string) {
  const nowMs = now.value.getTime()
  return waitlistOffers.value.filter(
    (o) =>
      colIdOf(o.offered_room_id, o.clinic_id) === roomId &&
      toDateKey(new Date(o.offered_starts_at)) === dayKey &&
      (!o.offer_expires_at || new Date(o.offer_expires_at).getTime() > nowMs) &&
      (practitionerFilter.value === ALL_PRACTITIONERS || !o.offered_practitioner_id || o.offered_practitioner_id === practitionerFilter.value),
  )
}
function freedSlotLabel(o: WaitlistOffer) {
  const who = `${o.patients?.first_name ?? ''} ${o.patients?.last_name ?? ''}`.trim() || t('the waitlist', 'la lista de espera')
  return t(`Slot offered to ${who}`, `Hueco ofrecido a ${who}`)
}
// "Moved to Thu 1 Oct 10:00" on the marker left at a visit's old slot --
// same day reads as just the time.
function movedMarkerName(m: AppointmentRow) {
  if (settings.privacyMode) return t('Moved', 'Movida')
  return `${m.patients?.first_name ?? ''} ${m.patients?.last_name ?? ''}`.trim()
}
function movedMarkerLabel(m: AppointmentRow) {
  const to = new Date(m._movedTo!)
  const sameDay = toDateKey(to) === toDateKey(new Date(m.starts_at))
  const day = to.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short' })
  const when = sameDay ? formatTime(m._movedTo!) : `${day} ${formatTime(m._movedTo!)}`
  return t(`Moved to ${when}`, `Movida al ${when}`)
}
function freedSlotUntil(o: WaitlistOffer) {
  return o.offer_expires_at ? t(`replies by ${formatTime(o.offer_expires_at)}`, `responde antes de las ${formatTime(o.offer_expires_at)}`) : ''
}

// --- Phone: the day as a one-column agenda ---
// Below md the day view is PhoneAgenda instead of the room grid. Its
// "Mis citas / Toda la clínica" switch is the practitioner filter, reduced to
// the two choices that make sense on a phone.
const isPhone = useMediaQuery('(max-width: 767px)')
const showAgenda = computed(() => isPhone.value && viewMode.value === 'day')
const myPractitionerId = computed(() => (clinicTeamMembers.value.some((m) => m.id === store.teamMember?.id) ? store.teamMember!.id : null))
const agendaScope = computed<'mine' | 'all'>(() => (myPractitionerId.value && practitionerFilter.value === myPractitionerId.value ? 'mine' : 'all'))
function setAgendaScope(scope: 'mine' | 'all') {
  practitionerFilter.value = scope === 'mine' && myPractitionerId.value ? myPractitionerId.value : ALL_PRACTITIONERS
}
// Arriving on the agenda with some other practitioner's tab selected: pick
// the phone's own meaning -- my day if I have one, else the clinic's.
watch([showAgenda, () => clinicTeamMembers.value.length], ([on]) => {
  if (!on || !clinicTeamMembers.value.length) return
  if (practitionerFilter.value !== ALL_PRACTITIONERS && practitionerFilter.value !== myPractitionerId.value) setAgendaScope(myPractitionerId.value ? 'mine' : 'all')
})
const agendaItems = computed(() => {
  return (appointmentsByDay.value.get(toDateKey(anchorDate.value)) ?? [])
    .filter(isApptVisible)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .map((a) => ({ id: a.id, startsAt: a.starts_at, endsAt: a.ends_at, view: blockView(a), stickyNote: a.patients?.sticky_note?.trim() || null }))
})
const agendaCounts = computed(() => {
  const c = countsFor(appointmentsByDay.value.get(toDateKey(anchorDate.value)) ?? []).counts
  return { unconfirmed: c.pending, owe: c.owes, waiting: rangeCounts.value.counts.arrived }
})
function openAgendaItem(id: string) {
  const appt = appointments.value.find((a) => a.id === id)
  if (appt) openEditModal(appt)
}

// "Now": a thin line in the brand colour across today, in every view, that
// moves with the clock. It was red until 6 Dec 2026 (canvas "Calendario —
// lujo y simplicidad"): red is money on this calendar, and with the blocks
// now soft tints the purple line is found at a glance without shouting.
const now = ref(new Date())
// The phone header shows "Today" only when another day is on screen.
const isTodayShown = computed(() => isSameDate(anchorDate.value, now.value))
/** Whether the day, week or month on screen holds today: "Today" is offered only when it does not. */
const rangeIncludesToday = computed(() => {
  const n = now.value
  if (viewMode.value === 'day') return isSameDate(anchorDate.value, n)
  if (viewMode.value === 'month') return anchorDate.value.getFullYear() === n.getFullYear() && anchorDate.value.getMonth() === n.getMonth()
  return visibleWeekDays.value.some((d) => isSameDate(d, n))
})

// "Expand the calendar" (useCalendarWide): the sidebar folds to its icons and
// the month shows as one row over the grid (CalendarMonthStrip). Hovering a
// visit then marks, in that row, the days the patient comes this month, and
// rings their visits on the grid -- "when is she coming back?" without
// opening anything. The patient stays marked when the pointer leaves the
// visit, so it can go up and read the row, until another visit is hovered or
// the row's × is pressed.
const { wide: calendarWide, toggleWide: toggleCalendarWide } = useCalendarWide()
// Shown expanded or not: with the full menu it is the only way to see when a
// hovered patient comes back without opening anything, and a clinic that
// never presses "Expand" lost it entirely.
const showMonthStrip = computed(() => viewMode.value !== 'month' && !isPhone.value)
const stripRange = computed<[Date, Date]>(() => {
  if (viewMode.value === 'day') return [anchorDate.value, anchorDate.value]
  const days = visibleWeekDays.value
  return [days[0] ?? anchorDate.value, days[days.length - 1] ?? anchorDate.value]
})
const stripMonth = ref(new Date(anchorDate.value.getFullYear(), anchorDate.value.getMonth(), 1))
// The row follows the grid to the month most of the visible days are in.
watch(
  stripRange,
  ([start, end]) => {
    const mid = new Date((start.getTime() + end.getTime()) / 2)
    stripMonth.value = new Date(mid.getFullYear(), mid.getMonth(), 1)
  },
  { immediate: true },
)
function shiftStripMonth(months: -1 | 1) {
  stripMonth.value = new Date(stripMonth.value.getFullYear(), stripMonth.value.getMonth() + months, 1)
}
const stripPatient = ref<{ id: string; name: string } | null>(null)
// The patient is marked only while their visit is hovered: when the card goes,
// the strip, the pill and the grid's outlines go with it.
watch(hoveredAppt, (appt) => {
  const next = showMonthStrip.value && appt?.patient_id ? { id: appt.patient_id, name: blockView(appt).name } : null
  if (next?.id !== stripPatient.value?.id) stripPatient.value = next
})
watch(showMonthStrip, (on) => {
  if (!on) stripPatient.value = null
})
// Day key to the colour of the patient's first visit that day (its type's).
const stripMarked = ref(new Map<string, string | null>())
const stripMarkedState = ref<'ready' | 'loading' | 'failed'>('ready')
let stripToken = 0
// Of the strip month's visits, how many are still ahead of now, for the pill
// ("Faltan 2 citas en dic"); and how many the month had, for a month that is
// over. Both come from the month's own query below.
const stripRemaining = ref(0)
const stripTotal = ref(0)
// Asked fresh whenever the patient or the month changes: one small query per
// patient hovered, and never a stale answer after a visit is booked or moved.
watch([() => stripPatient.value?.id ?? null, stripMonth], async ([patientId, month]) => {
  const token = ++stripToken
  if (!patientId) {
    stripMarked.value = new Map()
    stripMarkedState.value = 'ready'
    return
  }
  stripMarkedState.value = 'loading'
  const from = new Date(month.getFullYear(), month.getMonth(), 1)
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 1)
  const { data, error } = await supabase
    .from('appointments')
    .select('starts_at, appointment_types(color)')
    .eq('patient_id', patientId)
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .gte('starts_at', from.toISOString())
    .lt('starts_at', to.toISOString())
    .order('starts_at')
  if (token !== stripToken) return
  // supabase-js answers a failure with { data: null, error }: saying "0
  // visits" then would be a wrong answer, not an empty one.
  if (error) {
    stripMarked.value = new Map()
    stripMarkedState.value = 'failed'
    return
  }
  const nowIso = new Date().toISOString()
  stripTotal.value = data?.length ?? 0
  stripRemaining.value = (data ?? []).filter((r) => new Date(r.starts_at).toISOString() >= nowIso).length
  // In start order, so the first visit of a day sets its colour.
  const marked = new Map<string, string | null>()
  for (const r of (data ?? []) as { starts_at: string; appointment_types: { color: string | null } | { color: string | null }[] | null }[]) {
    const day = toDateKey(new Date(r.starts_at))
    const type = Array.isArray(r.appointment_types) ? r.appointment_types[0] : r.appointment_types
    if (!marked.has(day)) marked.set(day, type?.color ?? null)
  }
  stripMarked.value = marked
  stripMarkedState.value = 'ready'
})
function isMarkedPatient(appt: AppointmentRow) {
  return showMonthStrip.value && !!stripPatient.value && appt.patient_id === stripPatient.value.id
}
let nowTimer: ReturnType<typeof setInterval> | null = null
// A tab left in the background can go minutes without its timers firing;
// catch up the moment it is looked at again.
function tickNow() {
  now.value = new Date()
}
function onVisible() {
  if (document.visibilityState === 'visible') tickNow()
}
onMounted(() => {
  nowTimer = setInterval(tickNow, 30000)
  document.addEventListener('visibilitychange', onVisible)
})
onUnmounted(() => {
  if (nowTimer) clearInterval(nowTimer)
  document.removeEventListener('visibilitychange', onVisible)
})
const nowWithinHours = computed(() => now.value.getHours() >= startHour.value && now.value.getHours() < endHour.value)
const showNowLine = computed(() => viewMode.value === 'day' && isSameDate(now.value, anchorDate.value) && nowWithinHours.value)
const nowLinePx = computed(() => timeToPx(now.value.toISOString(), dayTops.value))
// Week views: the line runs across today's room columns only, and the time
// sits in the gutter when today is one of the days shown.
const showWeekNowLabel = computed(() => viewMode.value !== 'day' && nowWithinHours.value && visibleWeekDays.value.some((d) => isSameDate(d, now.value)))
const nowLineWeekPx = computed(() => timeToPx(now.value.toISOString(), weekTops.value))
function showNowLineOn(day: Date) {
  return nowWithinHours.value && isSameDate(day, now.value)
}
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- Phones get one compact row: the date, Today, back/forward, and a
         "more" menu for everything else. The full toolbar below wrapped onto
         three rows of 44px controls there, pushing the day itself half off
         the screen, and its "+ New Appointment" repeated the agenda's own
         round button. CSS rather than isPhone, so the server renders the
         right one and nothing jumps on load. -->
    <header class="relative flex shrink-0 flex-col border-b border-line bg-surface px-3 py-2 md:hidden" data-cy="calendar-phone-header">
      <div class="flex items-center gap-1.5">
        <p class="min-w-0 flex-1 truncate pl-1 text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ rangeLabel }}</p>
        <button
          v-if="!isTodayShown"
          type="button"
          class="h-9 shrink-0 rounded-ctlSm border border-line-control px-3 text-[13px] font-normal text-ink-600"
          @click="goToday"
        >
          {{ t('Today', 'Hoy') }}
        </button>
        <button type="button" :aria-label="t('Previous period', 'Periodo anterior')" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctlSm border border-line-control text-ink-500" @click="stepDate(-1)">
          <svg width="7" height="11" viewBox="0 0 7 11" fill="none"><path d="M6 1L1 5.5L6 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button type="button" :aria-label="t('Next period', 'Periodo siguiente')" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctlSm border border-line-control text-ink-500" @click="stepDate(1)">
          <svg width="7" height="11" viewBox="0 0 7 11" fill="none"><path d="M1 1L6 5.5L1 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button
          type="button"
          :aria-label="t('More', 'Más')"
          :aria-expanded="phoneMenuOpen"
          data-cy="calendar-phone-more"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctlSm border border-line-control text-ink-500"
          @click="phoneMenuOpen = !phoneMenuOpen"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
        </button>
      </div>
      <div v-if="bookingFor || bookAgain || readOnly" class="mt-2 flex">
        <span v-if="bookingFor && !readOnly" class="inline-flex h-8 max-w-full items-center gap-1.5 rounded-ctl bg-brand-tint pl-3 pr-1.5 text-[12.5px] font-normal text-brand-text">
          <span class="truncate">{{ t(`Booking for ${bookingFor.name} · pick a time`, `Reservando para ${bookingFor.name} · elige una hora`) }}</span>
          <button type="button" class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-pill hover:bg-surface relative touch:after:absolute touch:after:-inset-3 touch:after:content-['']" :aria-label="t('Stop booking for this patient', 'Dejar de reservar para este paciente')" @click="stopBookingFor"><UiCloseIcon /></button>
        </span>
        <span v-else-if="bookAgain && !readOnly" class="inline-flex h-8 max-w-full items-center gap-1.5 rounded-ctl bg-success-bg pl-3 pr-1.5 text-[12.5px] font-normal text-success-text">
          <span class="truncate">{{ t(`Booked for ${bookAgain.name}`, `Reservada para ${bookAgain.name}`) }}</span>
          <button type="button" class="shrink-0 rounded-pill px-2 py-0.5 text-brand-text underline-offset-2 hover:underline" @click="startBookAgain">{{ t('Book another', 'Reservar otra') }}</button>
          <button type="button" class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-pill hover:bg-surface relative touch:after:absolute touch:after:-inset-3 touch:after:content-['']" :aria-label="t('Dismiss', 'Descartar')" @click="bookAgain = null"><UiCloseIcon /></button>
        </span>
        <span v-else-if="readOnly" class="inline-flex h-7 items-center rounded-ctl bg-chip-bg px-3 text-[12.5px] font-normal text-chip-text">{{ t('Read-only', 'Solo lectura') }}</span>
      </div>

      <template v-if="phoneMenuOpen">
        <div class="fixed inset-0 z-30" @click="phoneMenuOpen = false" />
        <div class="absolute right-3 top-[calc(100%-4px)] z-40 w-60 overflow-hidden rounded-card border border-line bg-surface py-1 shadow-popover" role="menu" data-cy="calendar-phone-menu">
          <p class="px-3.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('View', 'Vista') }}</p>
          <button
            v-for="v in ([['day', t('Day', 'Día')], ['workweek', t('Work week', 'Semana laboral')], ['week', t('Week', 'Semana')]] as const)"
            :key="v[0]"
            type="button"
            role="menuitemradio"
            :aria-checked="viewMode === v[0]"
            class="flex h-10 w-full items-center justify-between px-3.5 text-left text-[14px] text-ink-900 active:bg-surface-subtle"
            @click="phoneMenu(() => (viewMode = v[0]))"
          >
            {{ v[1] }}
            <svg v-if="viewMode === v[0]" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.4L6.6 11.4L12.5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="text-brand" /></svg>
          </button>
          <div class="my-1 h-px bg-line-divider" />
          <button v-if="!readOnly && !showAgenda" type="button" role="menuitem" class="flex h-10 w-full items-center px-3.5 text-left text-[14px] font-normal text-brand-text active:bg-surface-subtle" @click="phoneMenu(() => openCreateModal())">
            {{ t('New appointment', 'Nueva cita') }}
          </button>
          <button v-if="!readOnly" type="button" role="menuitem" class="flex h-10 w-full items-center px-3.5 text-left text-[14px] text-ink-900 active:bg-surface-subtle" @click="phoneMenu(() => openBlockCreateModal())">
            {{ t('Block time', 'Bloquear horario') }}
          </button>
          <button v-if="can('payments_allocate')" type="button" role="menuitem" class="flex h-10 w-full items-center px-3.5 text-left text-[14px] text-ink-900 active:bg-surface-subtle" @click="phoneMenu(() => (cashShiftOpen = true))">
            {{ t('Cash shift', 'Turno de caja') }}
          </button>
          <button type="button" role="menuitem" class="flex h-10 w-full items-center px-3.5 text-left text-[14px] text-ink-900 active:bg-surface-subtle" @click="phoneMenu(() => (todayOpen = true))">
            {{ t('Calendar info', 'Info del calendario') }}
          </button>
        </div>
      </template>
    </header>

    <!-- Tablets and computers: one 48px row. The date (which opens a mini
         month), the view, whose agenda, then the day's people, display and
         less-used actions behind icons, and the one main action. It used to
         be a header, a row of practitioner tabs and a row of counts -- about
         150px over the grid, and a 238px column beside it. The counts are in
         the strip under the grid now; the column's contents are in the
         popovers here and the "Today" drawer. -->
    <!-- The page's headings, for a screen reader's outline: the toolbar has
         no visible title (the sidebar already says where you are), and the
         flow tracker's h2s are in a drawer that starts closed. -->
    <h1 class="sr-only">{{ t('Calendar', 'Calendario') }}</h1>
    <h2 class="sr-only" data-cy="calendar-range-heading">{{ rangeLabel }}</h2>
    <header class="hidden h-12 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 md:flex lg:px-5 xl:gap-3 touch:h-[60px]" data-cy="calendar-toolbar">
      <!-- The arrows and "Today" come first, and never move. With the date
           in front of them, every change in its length ("23 nov – 27 nov",
           then "30 nov – 4 dic") slid them sideways under the pointer, so
           the next press of ‹ missed. "Today" is always there, greyed while
           today is on screen, instead of appearing and pushing the rest of
           the row along; the date follows in a slot of fixed width for the
           same reason. -->
      <button
        type="button"
        data-cy="calendar-wide"
        :aria-pressed="calendarWide"
        :aria-label="t('Expand calendar', 'Ampliar calendario')"
        :title="calendarWide ? t('Back to the full menu', 'Volver al menú completo') : t('Expand the calendar: fold the menu', 'Ampliar el calendario: plegar el menú')"
        class="hidden h-8 shrink-0 items-center gap-1.5 rounded-ctl border px-2 text-[12.5px] font-normal lg:flex touch:h-11"
        :class="calendarWide ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
        @click="toggleCalendarWide"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11" /><path :d="calendarWide ? 'M10.5 6.5L9 8l1.5 1.5' : 'M9 6.5L10.5 8L9 9.5'" /></svg>
        <span class="hidden 2xl:inline">{{ calendarWide ? t('Full menu', 'Menú completo') : t('Expand', 'Ampliar') }}</span>
      </button>

      <div class="relative flex shrink-0 items-center gap-0.5" data-pop="date">
        <button type="button" data-cy="calendar-prev" :aria-label="t('Previous', 'Anterior')" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11" @click="stepDate(-1)">
          <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M6 1L1 5.5L6 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button type="button" data-cy="calendar-next" :aria-label="t('Next', 'Siguiente')" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11" @click="stepDate(1)">
          <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M1 1L6 5.5L1 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button
          type="button"
          data-cy="calendar-today"
          :disabled="rangeIncludesToday"
          class="h-8 rounded-ctlSm px-2.5 text-[12.5px] font-normal text-ink-600 enabled:hover:bg-surface-subtle enabled:hover:text-ink-900 disabled:cursor-default disabled:text-ink-faint touch:h-11"
          @click="goToday"
        >
          {{ t('Today', 'Hoy') }}
        </button>
        <button
          type="button"
          data-cy="calendar-date-picker"
          :aria-expanded="openPop === 'date'"
          :aria-label="t(`Pick a date: ${rangeLabel}`, `Elegir fecha: ${rangeLabel}`)"
          class="ml-1.5 flex h-8 min-w-[10.5rem] items-center gap-1.5 rounded-ctl px-1.5 text-[18px] font-semibold tabular-nums tracking-tightTitle text-ink-900 hover:bg-surface-subtle 2xl:min-w-[15rem] touch:h-11"
          :class="openPop === 'date' ? 'bg-surface-subtle' : ''"
          @click="togglePop('date')"
        >
          <span class="hidden whitespace-nowrap first-letter:uppercase xl:inline">{{ rangeLabel }}</span>
          <span class="whitespace-nowrap first-letter:uppercase xl:hidden">{{ rangeLabelShort }}</span>
          <span v-if="viewMode === 'day' && isTodayShown" class="rounded-pill bg-brand-tint px-[7px] py-[3px] text-[11px] font-normal leading-none tracking-normal text-brand-text">{{ t('Today', 'Hoy') }}</span>
          <svg width="10" height="7" viewBox="0 0 11 7" fill="none" class="text-ink-faint" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <div v-if="openPop === 'date'" class="absolute left-0 top-[calc(100%+6px)] z-40 w-[252px] rounded-card border border-line bg-surface p-3 shadow-popover">
          <CalendarMiniMonth :selected="anchorDate" @pick="(d: Date) => { anchorDate = d; openPop = null }" />
        </div>
      </div>

      <!-- The view and "Calendario | Lista" in one menu (canvas C, 6 Dec
           2026): the button says what is on screen ("Semana", "Semana ·
           Lista"), the menu holds both choices. A month has no list. -->
      <div class="relative shrink-0" data-pop="view">
        <button
          type="button"
          data-cy="calendar-view"
          :data-view="viewMode"
          aria-haspopup="menu"
          :aria-expanded="openPop === 'view'"
          :aria-label="t(`View: ${viewButtonLabel}`, `Vista: ${viewButtonLabel}`)"
          class="flex h-8 items-center gap-2 whitespace-nowrap rounded-ctl pl-3 pr-2.5 text-[12.5px] font-normal touch:h-11"
          :class="openPop === 'view' ? 'bg-brand-tint text-brand-text' : 'text-ink-700 hover:bg-surface-subtle hover:text-ink-900'"
          @click="togglePop('view')"
        >
          {{ viewButtonLabel }}
          <svg width="9" height="6" viewBox="0 0 11 7" fill="none" class="text-ink-muted" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <div v-if="openPop === 'view'" role="menu" class="absolute left-0 top-[calc(100%+6px)] z-40 w-52 rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="calendar-view-menu">
          <button
            v-for="v in viewOptions"
            :key="v.key"
            type="button"
            role="menuitemradio"
            :aria-checked="viewMode === v.key"
            :data-cy="`calendar-view-${v.key}`"
            class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
            :class="viewMode === v.key ? 'font-semibold text-brand-text' : 'text-ink-900'"
            @click="pickView(v.key)"
          >
            <span class="w-3.5 shrink-0" aria-hidden="true">{{ viewMode === v.key ? '✓' : '' }}</span>{{ v.label }}
          </button>
          <template v-if="viewMode !== 'month'">
            <div class="my-1 h-px bg-line-divider" />
            <button
              v-for="v in ([[false, t('Calendar', 'Calendario')], [true, t('List', 'Lista')]] as const)"
              :key="String(v[0])"
              type="button"
              role="menuitemradio"
              :aria-checked="listMode === v[0]"
              :data-cy="v[0] ? 'calendar-show-list' : 'calendar-show-grid'"
              class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
              :class="listMode === v[0] ? 'font-semibold text-brand-text' : 'text-ink-900'"
              @click="pickListMode(v[0])"
            >
              <span class="w-3.5 shrink-0" aria-hidden="true">{{ listMode === v[0] ? '✓' : '' }}</span>{{ v[1] }}
            </button>
          </template>
        </div>
      </div>

      <!-- «Clínica» (canvas NNCbALrp…, option A, 11 Dec 2026): the clinic
           on screen, or «Todas las clínicas» last. Only for an account with
           several clinics, to someone who reaches several of them. -->
      <div v-if="clinicMenuShown && !isPhone" class="relative shrink-0" data-pop="clinic">
        <button
          type="button"
          data-cy="calendar-clinic"
          :data-all="allClinicsOn || undefined"
          aria-haspopup="menu"
          :aria-expanded="openPop === 'clinic'"
          :aria-label="t(`Clinic: ${clinicButtonLabel}`, `Clínica: ${clinicButtonLabel}`)"
          class="flex h-8 max-w-[220px] items-center gap-2 whitespace-nowrap rounded-ctl pl-3 pr-2.5 text-[12.5px] font-normal touch:h-11"
          :class="openPop === 'clinic' ? 'bg-brand-tint text-brand-text' : 'text-ink-700 hover:bg-surface-subtle hover:text-ink-900'"
          @click="togglePop('clinic')"
        >
          <span class="truncate">{{ clinicButtonLabel }}</span>
          <svg width="9" height="6" viewBox="0 0 11 7" fill="none" class="shrink-0 text-ink-muted" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <div v-if="openPop === 'clinic'" role="menu" class="absolute left-0 top-[calc(100%+6px)] z-40 w-64 rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="calendar-clinic-menu">
          <button
            v-for="c in calendarClinics"
            :key="c.id"
            type="button"
            role="menuitemradio"
            :aria-checked="!allClinicsOn && store.currentClinicId === c.id"
            data-cy="calendar-clinic-option"
            :data-clinic-id="c.id"
            class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
            :class="!allClinicsOn && store.currentClinicId === c.id ? 'font-semibold text-brand-text' : 'text-ink-900'"
            @click="pickCalendarClinic(c.id)"
          >
            <span class="w-3.5 shrink-0" aria-hidden="true">{{ !allClinicsOn && store.currentClinicId === c.id ? '✓' : '' }}</span><span class="truncate">{{ c.name }}</span>
          </button>
          <div class="my-1 h-px bg-line-divider" />
          <button
            type="button"
            role="menuitemradio"
            :aria-checked="allClinicsOn"
            data-cy="calendar-clinic-all"
            class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
            :class="allClinicsOn ? 'font-semibold text-brand-text' : 'text-ink-900'"
            @click="pickCalendarClinic(null)"
          >
            <span class="w-3.5 shrink-0" aria-hidden="true">{{ allClinicsOn ? '✓' : '' }}</span>{{ t('All clinics', 'Todas las clínicas') }}
          </button>
          <p v-if="viewMode !== 'day' || listMode" class="px-3.5 pb-2 pt-0.5 text-[12px] leading-[17px] text-ink-muted">{{ t('All clinics opens the day view.', 'Todas las clínicas abre la vista de día.') }}</p>
        </div>
      </div>

      <!-- Whose agenda: the whole clinic, one practitioner, or the visits
           with nobody. A drop-down, so any number of practitioners fits
           (CalendarPractitionerPicker). -->
      <template v-if="!isPhone">
        <div v-if="!referenceLoaded" data-cy="practitioner-tabs-loading" class="flex min-w-0 items-center overflow-hidden" aria-busy="true">
          <UiSkeleton class="h-8 w-40 shrink-0 rounded-ctl" />
        </div>
        <CalendarPractitionerPicker
          v-else-if="clinicTeamMembers.length > 0"
          v-model="practitionerFilter"
          :members="clinicTeamMembers"
          :labels="badgeLabels"
          :all-value="ALL_PRACTITIONERS"
          :unassigned-value="UNASSIGNED_PRACTITIONER"
        />
      </template>

      <span class="grow" />

      <span v-if="readOnly" class="inline-flex h-7 shrink-0 items-center rounded-ctl bg-chip-bg px-3 text-[12.5px] font-normal text-chip-text" data-cy="calendar-read-only">{{ t('Read-only', 'Solo lectura') }}</span>

      <span class="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />

      <!-- Two icons share the right edge, one panel at a time (canvas
           BTohGB4f, 8 Dec 2026): the cash close, and the "Today" drawer.
           Their tooltips (plugins/tooltip.client.ts) carry what the
           buttons used to spell out. -->
      <button
        v-if="can('payments_allocate') && !showList && !isPhone && !stripPatient"
        type="button"
        data-cy="calendar-cash-toggle"
        :aria-expanded="showCashSide"
        :aria-label="cashToggleLabel"
        :title="cashToggleLabel"
        class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
        :class="showCashSide ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
        @click="toggleCashSide"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>
        <span v-if="cashNeedsLooking" class="absolute right-1 top-1 h-[7px] w-[7px] rounded-full border-[1.5px] border-surface bg-warning-accent" data-cy="calendar-cash-dot" aria-hidden="true" />
      </button>
      <button
        type="button"
        data-cy="calendar-today-toggle"
        aria-controls="calendar-today"
        :aria-expanded="todayOpen"
        :aria-label="todayToggleLabel"
        :title="todayToggleLabel"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
        :class="todayOpen ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
        @click="toggleToday"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>
      </button>

      <button
          type="button"
          data-cy="calendar-display"
          :aria-expanded="settingsPanelOpen"
          aria-haspopup="dialog"
          :aria-label="t('Calendar settings', 'Ajustes del calendario')"
          :title="t('Calendar settings', 'Ajustes del calendario')"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
          :class="settingsPanelOpen ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
          @click="openPop = null; settingsPanelOpen = true"
        >
          <!-- The same drawing as the sidebar's "Ajustes" (utils/navIcons.ts). -->
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="SETTINGS_ICON_PATH" /></svg>
        </button>

      <div v-if="!readOnly || can('payments_allocate')" class="relative shrink-0" data-pop="more">
        <button
          type="button"
          data-cy="calendar-more"
          aria-haspopup="menu"
          :aria-expanded="openPop === 'more'"
          :aria-label="t('More actions', 'Más acciones')"
          :title="t('More actions', 'Más acciones')"
          class="flex h-8 w-8 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
          :class="openPop === 'more' ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
          @click="togglePop('more')"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="13" cy="8" r="1.3" /></svg>
        </button>
        <div v-if="openPop === 'more'" role="menu" class="absolute right-0 top-[calc(100%+6px)] z-40 w-60 rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="calendar-more-menu">
          <template v-if="!readOnly">
            <button type="button" role="menuitem" data-cy="block-time-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => openBlockCreateModal())">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="text-ink-faint" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="M4.2 11.8l7.6-7.6" /></svg>
              {{ t('Block time', 'Bloquear horario') }}
            </button>
            <button type="button" role="menuitem" data-cy="absence-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => (absenceOpen = true))">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="text-ink-faint" aria-hidden="true"><circle cx="8" cy="5.5" r="2.7" /><path d="M2.8 14c.6-2.6 2.6-4 5.2-4s4.6 1.4 5.2 4" /></svg>
              {{ t('Unplanned absence', 'Ausencia imprevista') }}
            </button>
            <button type="button" role="menuitem" data-cy="new-class-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => (newClassOpen = true))">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="text-ink-faint" aria-hidden="true"><circle cx="5.6" cy="6" r="2.2" /><circle cx="11.2" cy="6.6" r="1.7" /><path d="M1.8 13c.4-2 1.8-3.2 3.8-3.2S9 11 9.4 13M10.6 10.2c1.8 0 3 .9 3.5 2.6" /></svg>
              {{ t('New group session', 'Nueva sesión en grupo') }}
            </button>
          </template>
          <div v-if="!readOnly && can('payments_allocate')" class="my-1 h-px bg-line-divider" />
          <button v-if="can('payments_allocate')" type="button" role="menuitem" data-cy="cash-shift-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => (cashShiftOpen = true))">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="text-ink-faint" aria-hidden="true"><rect x="1.8" y="4" width="12.4" height="8" rx="1.6" /><circle cx="8" cy="8" r="1.7" /></svg>
            {{ t('Cash shift', 'Turno de caja') }}
          </button>
        </div>
      </div>

      <!-- No "+ Nueva cita" here since 5 Dec 2026: the top bar's "+" is on
      every screen, this one included, and its "Nueva cita" opens this
      calendar's panel in place (useNewAppointmentHandler below). -->
    </header>

    <!-- Booking for a patient (from their record, a plan or a lead): a
         passing state, so a strip of its own like rescheduling below,
         rather than a permanent place in the toolbar. -->
    <div v-if="bookingFor && !readOnly" class="hidden h-10 shrink-0 items-center gap-3 border-b border-line bg-brand-tint px-4 md:flex lg:px-5">
      <span class="flex min-w-0 items-center gap-1.5 text-[13px] font-normal text-brand-text" data-cy="booking-for">
        <span class="truncate">{{ t(`Booking for ${bookingFor.name} · pick a time`, `Reservando para ${bookingFor.name} · elige una hora`) }}</span>
        <button
          type="button"
          class="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-pill hover:bg-surface touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
          :aria-label="t('Stop booking for this patient', 'Dejar de reservar para este paciente')"
          data-cy="booking-for-clear"
          @click="stopBookingFor"
        ><UiCloseIcon /></button>
      </span>
    </div>
    <!-- Just booked for a pinned patient: another, at a time that follows no
         rule, without searching for them again. -->
    <div v-else-if="bookAgain && !readOnly" class="hidden h-10 shrink-0 items-center gap-3 border-b border-line bg-success-bg px-4 md:flex lg:px-5" data-cy="book-again">
      <span class="min-w-0 truncate text-[13px] font-normal text-success-text">{{ t(`Booked for ${bookAgain.name}`, `Reservada para ${bookAgain.name}`) }}</span>
      <button type="button" class="h-7 shrink-0 rounded-ctlSm px-2 text-[13px] font-normal text-brand-text hover:bg-surface" data-cy="book-again-start" @click="startBookAgain">{{ t('Book another', 'Reservar otra') }}</button>
      <button
        type="button"
        class="relative ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-pill text-success-text hover:bg-surface touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
        :aria-label="t('Dismiss', 'Descartar')"
        data-cy="book-again-dismiss"
        @click="bookAgain = null"
      ><UiCloseIcon /></button>
    </div>

    <!-- On a phone showing a week, the practitioners keep a row of their
         own; from md up they are in the toolbar above. Until the team has
         loaded, placeholder tabs: the "no practitioners" line below used to
         flash on every visit. -->
    <div v-if="isPhone && !referenceLoaded && !showAgenda" data-cy="practitioner-tabs-loading" class="flex h-9 shrink-0 items-center gap-1 overflow-hidden border-b border-line bg-surface px-4 lg:px-6 [@media(pointer:coarse)]:h-12" aria-busy="true">
      <UiSkeleton v-for="w in [96, 64, 112, 88, 104]" :key="w" class="mx-1.5 h-3.5 shrink-0 rounded-ctlSm" :style="{ width: `${w}px` }" />
    </div>
    <div v-else-if="isPhone && clinicTeamMembers.length > 0 && !showAgenda" data-testid="practitioner-tabs" role="group" :aria-label="t('Whose agenda', 'Agenda de')" class="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-4 lg:px-6 [@media(pointer:coarse)]:h-12">
      <button
        type="button"
        data-testid="practitioner-tab-all"
        class="h-8 shrink-0 rounded-ctlSm px-3 text-[12.5px] font-normal transition-colors touch:h-11"
        :class="practitionerFilter === ALL_PRACTITIONERS ? 'bg-brand text-brand-on' : 'text-ink-600 hover:bg-surface-subtle'"
        :aria-pressed="practitionerFilter === ALL_PRACTITIONERS"
        @click="practitionerFilter = ALL_PRACTITIONERS"
      >
        {{ t('Whole clinic', 'Toda la clínica') }}
      </button>
      <span class="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden="true" />
      <button
        v-for="m in clinicTeamMembers"
        :key="m.id"
        type="button"
        data-testid="practitioner-tab"
        class="flex h-8 shrink-0 items-center gap-1.5 rounded-ctlSm px-3 text-[12.5px] font-normal transition-colors touch:h-11"
        :class="practitionerFilter === m.id ? 'bg-brand text-brand-on' : 'text-ink-600 hover:bg-surface-subtle'"
        :aria-pressed="practitionerFilter === m.id"
        @click="practitionerFilter = m.id"
      >
        <CalendarPractitionerBadge :initials="badgeLabels.get(m.id) ?? ''" :color="m.color || null" :name="m.full_name" :class="practitionerFilter === m.id ? 'ring-1 ring-brand-on' : ''" />
        {{ m.full_name }}
      </button>
      <button
        type="button"
        data-testid="practitioner-tab-unassigned"
        class="h-8 shrink-0 rounded-ctlSm px-3 text-[12.5px] font-normal transition-colors touch:h-11"
        :class="practitionerFilter === UNASSIGNED_PRACTITIONER ? 'bg-brand text-brand-on' : 'text-ink-faint hover:bg-surface-subtle'"
        :aria-pressed="practitionerFilter === UNASSIGNED_PRACTITIONER"
        @click="practitionerFilter = UNASSIGNED_PRACTITIONER"
      >
        {{ t('No practitioner', 'Sin profesional') }}
      </button>
    </div>
    <div v-else-if="referenceLoaded && clinicTeamMembers.length === 0 && !showAgenda" class="flex h-9 shrink-0 items-center border-b border-line bg-surface px-6 text-[12.5px] text-ink-faint">
      {{ t('Nobody on the team works at this clinic yet. Add them to it in Settings › Team.', 'Todavía nadie del equipo trabaja en esta clínica. Añádelos a ella en Ajustes › Equipo.') }}
    </div>

    <div v-if="reschedulingAppointment" class="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line bg-brand-tint px-6">
      <p class="truncate text-[13px] text-brand-text">
        <span class="font-normal">{{ t('Rescheduling', 'Reprogramando') }}</span>
        {{ reschedulingAppointment.patientName }}<template v-if="reschedulingAppointment.appointmentTypeName"> · {{ reschedulingAppointment.appointmentTypeName }}</template> —
        {{ t('navigate to any day and click an open slot to move it there.', 'navega a cualquier día y haz clic en un hueco libre para moverla ahí.') }}
      </p>
      <button type="button" class="shrink-0 rounded-ctlSm border border-brand/30 px-2.5 py-1 text-[12.5px] font-normal text-brand-text hover:bg-surface" @click="cancelRescheduleMode">
        {{ t('Cancel', 'Cancelar') }}
      </button>
    </div>
    <!-- Picking the next visit's time for a visit's window ("Elegir en el
         calendario"): a click on any slot takes the time back to the window. -->
    <div v-else-if="pickingNextFor" class="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line bg-brand-tint px-6" data-cy="pick-next-banner">
      <p class="truncate text-[13px] text-brand-text">
        <span class="font-normal">{{ t('Next visit', 'Próxima cita') }}</span>
        {{ pickingNextFor.patients ? `${pickingNextFor.patients.first_name} ${pickingNextFor.patients.last_name ?? ''}`.trim() : '' }}<template v-if="pickingNextFor.appointment_types?.name"> · {{ pickingNextFor.appointment_types.name }}</template> —
        {{ t('go to any day and click a free slot to pick its time.', 've a cualquier día y haz clic en un hueco libre para elegir la hora.') }}
      </p>
      <button type="button" class="shrink-0 rounded-ctlSm border border-brand/30 px-2.5 py-1 text-[12.5px] font-normal text-brand-text hover:bg-surface" data-cy="pick-next-cancel" @click="cancelPickNext">
        {{ t('Cancel', 'Cancelar') }}
      </button>
    </div>

    <!-- The range could not be read. Above the grid and the phone agenda
         alike, because both stay on their placeholders until it is. -->
    <div
      v-if="store.currentClinicId && rangeFailed && viewMode !== 'month'"
      role="alert"
      class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-danger-border bg-danger-bg px-4 py-2 lg:px-6"
      data-cy="calendar-range-failed"
    >
      <p class="min-w-0 flex-1 text-[13px] text-danger-text">
        <span class="font-normal">{{ viewMode === 'day' ? t(`Couldn't load this day's appointments.`, 'No se han podido cargar las citas de este día.') : t(`Couldn't load this week's appointments.`, 'No se han podido cargar las citas de esta semana.') }}</span>
        {{ t('Booking here is paused until they load, so nothing gets booked on top of a visit.', 'Reservar aquí queda en pausa hasta que carguen, para no reservar encima de otra visita.') }}
      </p>
      <UiBtn size="sm" :disabled="retryingRange" data-cy="calendar-range-retry" @click="retryRange">
        {{ retryingRange ? t('Trying again…', 'Reintentando…') : t('Try again', 'Reintentar') }}
      </UiBtn>
    </div>
    <!-- The range, counted, in a band over the grid (canvas A3 for a day,
         C1 for a week): it used to be a footer under the grid, where it was
         read last. Each count is a filter: it dims every block that does not
         match, so the day keeps its shape while one kind stands out.
         "Sin procesar" also lists those visits, to process each one from
         there. Today's takings and the cash close at the far end. -->
    <!-- Since 6 Dec 2026 (canvas C) the month strip leads this row and the
         counts follow it, so the toolbar is two rows instead of three; the
         week's closes are dots under the strip's days, and today's takings
         moved to the "Hoy en la clínica" drawer. While a visit is hovered the
         strip's patient line takes the counts' place. Without the strip (a
         month, a phone) the row is as it was. -->
    <div
      v-if="store.currentClinicId && !showAgenda && (!showList || showMonthStrip)"
      class="relative flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface pr-4 lg:pr-5 touch:h-14"
      :class="showMonthStrip ? 'pl-2.5' : 'pl-4 lg:pl-5'"
      data-cy="calendar-foot"
    >
      <CalendarMonthStrip
        v-if="showMonthStrip"
        class="flex-1"
        :month="stripMonth"
        :range-start="stripRange[0]"
        :range-end="stripRange[1]"
        :marked="stripMarked"
        :marked-state="stripMarkedState"
        :patient-name="stripPatient?.name ?? null"
        :remaining="stripRemaining"
        :total="stripTotal"
        :privacy="settings.privacyMode"
        :closes="stripCloses"
        @pick="showOverflowDay"
        @shift="shiftStripMonth"
      />
      <template v-if="!showList && !stripPatient">
        <span v-if="!showMonthStrip" class="flex-1" />
        <UiSkeleton v-if="loading && viewMode !== 'month'" class="h-8 w-8 shrink-0 rounded-ctl" />
        <CalendarFilterMenu
          v-else-if="viewMode !== 'month'"
          :items="filterItems"
          :total="rangeCounts.total"
          :total-label="countsNoun"
          :active="stageFilterDay ? null : stageFilter"
          data-cy="day-counts"
          @pick="pickFilter"
        />
      </template>

      <!-- The visits still to process on screen, each with its way out.
           Pressing a name (or "Procesar") opens its checkout; they are what
           keeps that day's cash from closing. -->
      <template v-if="unprocessedListOpen">
        <div class="fixed inset-0 z-30" aria-hidden="true" @click="unprocessedListOpen = false" />
        <div
          role="dialog"
          :aria-label="t('Unprocessed visits', 'Visitas sin procesar')"
          class="absolute top-[calc(100%+4px)] z-40 w-[420px] max-w-[calc(100vw-32px)] overflow-hidden rounded-card border border-line bg-surface p-1.5 shadow-popover"
          :class="showMonthStrip ? 'right-4 lg:right-5' : 'left-4 lg:left-5'"
          data-cy="unprocessed-list"
          @keydown.esc="unprocessedListOpen = false"
        >
          <div class="flex items-baseline gap-2 px-3 pb-2 pt-2.5">
            <span class="flex-1 text-[13px] font-normal text-ink-900">{{ unprocessedListTitle }}</span>
            <span class="text-[12px] text-ink-muted">{{ t('They hold up their day\'s cash close', 'Bloquean el cierre de su día') }}</span>
          </div>
          <ul class="max-h-[50vh] overflow-y-auto">
            <li v-for="u in rangeUnprocessed" :key="u.appt.id" class="flex items-center gap-3 border-t border-line-divider px-3 py-2">
              <span class="w-[88px] shrink-0 tabular-nums text-[12px] font-normal text-ink-900">{{ u.when }}</span>
              <button type="button" class="min-w-0 flex-1 text-left" @click="processFromList(u.appt)">
                <span class="block truncate text-[13px] font-normal text-ink-900" :class="settings.privacyMode ? 'select-none blur-sm' : ''">{{ u.name }}</span>
                <span class="block truncate text-[12px] text-ink-muted">{{ u.what }}</span>
              </button>
              <button type="button" class="h-7 shrink-0 rounded-ctlSm bg-warning-accent px-2.5 text-[12px] font-normal text-warning-on hover:opacity-90 touch:h-11" data-cy="unprocessed-process" @click="processFromList(u.appt)">{{ t('Process', 'Procesar') }}</button>
            </li>
          </ul>
          <div class="flex items-center gap-2 border-t border-line-divider px-3 pb-1.5 pt-2">
            <span class="flex-1 text-[12px] text-ink-muted">{{ t('Press a name to open its checkout.', 'Pulsa un nombre para abrir su salida.') }}</span>
            <button v-if="!isPhone" type="button" class="text-[12px] font-normal text-brand-text hover:underline" data-cy="unprocessed-see-list" @click="unprocessedListOpen = false; listMode = true">{{ t('See in the list', 'Ver en lista') }}</button>
          </div>
        </div>
      </template>

      <!-- A week shows how each day's cash ended (canvas C1): as chips here
           where the month strip is not shown, as dots under its days where
           it is (stripCloses). -->
      <div v-if="!showMonthStrip && viewMode !== 'day' && viewMode !== 'month' && weekCloses.length" class="hidden shrink-0 items-center gap-1 xl:flex" data-cy="week-closes">
        <span class="mr-1 text-[12px] text-ink-muted">{{ t('Closes', 'Cierres') }}</span>
        <template v-for="c in weekCloses" :key="c.key">
          <button v-if="c.opens" type="button" class="inline-flex h-[22px] items-center whitespace-nowrap rounded-[6px] px-1.5 text-[11.5px] font-normal hover:underline" :class="c.cls" :title="c.title" data-cy="week-close-open" @click="listMode = true; onListOpenDay(c.key)">{{ c.label }}</button>
          <span v-else class="inline-flex h-[22px] items-center whitespace-nowrap rounded-[6px] px-1.5 text-[11.5px] font-normal" :class="c.cls" :title="c.title">{{ c.label }}</span>
        </template>
      </div>
      <div v-if="!showMonthStrip && weekTakingsCents !== null && viewMode !== 'day'" class="hidden shrink-0 flex-col items-end leading-tight 2xl:flex" data-cy="week-takings">
        <span class="text-[11px] text-ink-muted">{{ t('Taken this week', 'Cobrado semana') }}</span>
        <span class="tabular-nums text-[12.5px] font-normal text-ink-900">{{ formatEur(weekTakingsCents) }}</span>
      </div>
      <!-- Privacy mode: an eye beside the cash close, one press when a patient
           walks up to the desk (it used to be a switch in the settings). -->
      <button
        type="button"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
        :class="settings.privacyMode ? 'bg-brand-tint text-brand' : 'text-ink-700 hover:bg-surface-subtle'"
        :aria-pressed="settings.privacyMode"
        :title="settings.privacyMode ? t('Show names', 'Mostrar nombres') : t('Privacy mode: hide names', 'Modo privacidad: ocultar nombres')"
        :aria-label="t('Privacy mode', 'Modo privacidad')"
        data-cy="toolbar-privacy"
        @click="settings.privacyMode = !settings.privacyMode"
      >
        <svg v-if="settings.privacyMode" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3 4.1M6.1 6.1A13 13 0 0 0 2 12c1 2.5 5 7 10 7a10 10 0 0 0 4-.8" /></svg>
        <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" /></svg>
      </button>
      <NuxtLink
        v-if="!isPhone && !showMonthStrip && takingsRows.length"
        to="/reports/daily-transactions"
        data-cy="glance-takings"
        :title="t('Open Daily transactions', 'Abrir Transacciones del día')"
        class="-mr-2 flex shrink-0 items-baseline gap-3 whitespace-nowrap rounded-ctlSm px-2 py-1 text-[12.5px] text-ink-muted hover:bg-chip-bg"
      >
        <span class="text-ink-faint">{{ t('Today', 'Hoy') }}</span>
        <span v-for="row in takingsRows" :key="row.key" :data-cy="`glance-${row.key}`" class="flex items-baseline gap-1.5">
          {{ row.label }}
          <UiSkeleton v-if="!takings.loaded.value" class="h-3.5 w-12 self-center rounded-ctlSm" />
          <span v-else class="tabular-nums font-normal text-ink-900">{{ row.value }}</span>
        </span>
      </NuxtLink>
    </div>

    <div class="flex flex-1 overflow-hidden">
      <!-- Main content -->
      <!-- Each view below is its own scroller, both ways. The room and day
           headers are sticky, and sticky only works against the element that
           actually scrolls: while this div scrolled vertically and the views
           only horizontally, the headers stuck to a box that never moved and
           scrolled away with the grid. -->
      <div ref="scrollAreaRef" class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div v-if="!store.currentClinicId" class="p-6 text-[13px] text-ink-faint">
          {{ t('No clinic selected.', 'Ninguna clínica seleccionada.') }}
        </div>

        <CalendarMonthOccupancy
          v-else-if="viewMode === 'month'"
          :month="anchorDate"
          :clinic-id="store.currentClinicId"
          :clinic-hours="store.currentClinic?.business_hours as BusinessHours | null | undefined"
          :practitioners="monthPractitioners"
          @open-day="openDayFromMonth"
        />

        <div v-else-if="showAgenda && loading" class="space-y-2 overflow-hidden p-3" aria-busy="true">
          <UiSkeleton class="mb-3 h-10 rounded-ctl" />
          <UiSkeleton v-for="row in 6" :key="row" class="rounded-ctl" :class="row % 3 === 1 ? 'h-[72px]' : 'h-14'" />
        </div>

        <!-- Before the rooms are known: the grid's own shape -- the hours,
             the day or week's columns, placeholder visits -- so nothing moves
             when it arrives. After that the real grid stays up and only its
             contents are placeholders while a range loads (below). -->
        <div v-else-if="!showAgenda && !referenceLoaded" class="flex min-h-0 min-w-0 flex-1 overflow-hidden" aria-busy="true" data-cy="calendar-skeleton">
          <div class="w-[58px] shrink-0 border-r border-line">
            <div class="border-b border-line" :style="{ height: `${viewMode === 'day' ? DAY_HEADER_PX : WEEK_HEADER_PX}px` }" />
            <div class="relative" :style="{ height: `${viewMode === 'day' ? dayGridHeight : weekGridHeight}px` }">
              <span v-for="h in hourMarks" :key="h" class="absolute left-0 right-0 px-2 tabular-nums text-[11px] text-ink-faint" :style="{ top: `${Math.max(0, gridYAt(topsForView(), (h - startHour) * 60) - 7)}px` }">{{ hourLabel(h) }}</span>
            </div>
          </div>
          <div v-for="(day, i) in skeletonColumns" :key="i" class="flex min-w-0 flex-1 flex-col border-r border-line last:border-r-0">
            <div class="flex shrink-0 flex-col items-center justify-center gap-1.5 border-b border-line" :style="{ height: `${viewMode === 'day' ? DAY_HEADER_PX : WEEK_HEADER_PX}px` }">
              <span v-if="day" class="text-[12.5px] font-normal text-ink-900">{{ formatWeekdayDate(day) }}</span>
              <UiSkeleton class="h-3 w-20 rounded-ctlSm" />
            </div>
            <div class="relative" :style="{ height: `${viewMode === 'day' ? dayGridHeight : weekGridHeight}px` }">
              <div v-for="h in hourMarks" :key="h" class="absolute left-0 right-0 border-t border-cal-hour" :style="{ top: `${gridYAt(topsForView(), (h - startHour) * 60)}px` }" />
              <UiSkeleton v-for="(b, j) in skeletonBlocks(i, topsForView())" :key="j" class="absolute left-1 right-1 rounded-ctl" :style="{ top: `${b.top}px`, height: `${b.height}px` }" />
            </div>
          </div>
        </div>

        <CalendarPhoneAgenda
          v-else-if="showAgenda"
          :items="agendaItems"
          :scope="agendaScope"
          :can-scope-mine="!!myPractitionerId"
          :counts="agendaCounts"
          :privacy="settings.privacyMode"
          :now="now"
          :is-today="isSameDate(anchorDate, now)"
          @open="openAgendaItem"
          @scope="setAgendaScope"
          :can-create="!readOnly"
          @create="openCreateModal()"
        />

        <!-- "Lista" (canvas B3 for a day, C2 for a week): what is left to do
             in the range, with the cash close beside it. -->
        <CalendarListView
          v-else-if="showList"
          :mode="viewMode === 'day' ? 'day' : 'week'"
          :visits="listVisits"
          :day="anchorDate"
          :days="listDays"
          :now="now"
          :flow-steps="clinicCal.settings.value.flowSteps"
          :privacy="settings.privacyMode"
          :loading="loading"
          :read-only="readOnly"
          :refresh-key="listRefreshKey"
          :clinic-name="store.currentClinic?.name ?? null"
          :caption="t('Sorted by time', 'Ordenado por hora')"
          @action="onListAction"
          @open="onListOpen"
          @open-day="onListOpenDay"
          @open-cash="cashShiftOpen = true"
        />

        <!-- The grid takes keyboard focus as one stop; arrow keys then move a
             cell cursor across rooms, days and slots (onGridKeydown). -->
        <div
          v-else
          ref="gridRef"
          tabindex="0"
          role="group"
          data-cy="calendar-grid"
          :aria-busy="loading || undefined"
          :aria-label="t('Calendar grid. Arrow keys move between slots; Enter books a free slot or opens an appointment.', 'Calendario. Las flechas mueven entre huecos; Intro reserva un hueco libre o abre una cita.')"
          class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface outline-none"
          @focus="onGridFocus"
          @blur="onGridBlur"
          @keydown="onGridKeydown"
        >
          <span class="sr-only" aria-live="polite">{{ focusAnnouncement }}</span>

          <!-- Day view: room columns -->
          <div v-if="viewMode === 'day'" class="min-h-0 min-w-0 flex-1 overflow-auto" data-cy="grid-scroller" data-view="day" :data-all-clinics="allClinicsOn || undefined">
            <div :style="{ minWidth: `${58 + dayColumns.length * (allClinicsOn ? GROUPED_DAY_COL_MIN_PX : DAY_COL_MIN_PX)}px` }">
              <div v-if="hasRooms || allClinicsOn" class="sticky top-0 z-30 bg-surface">
                <!-- «Todas las clínicas»: one header per clinic over its
                     columns, with the way back to that clinic alone. -->
                <div v-if="allClinicsOn" class="flex">
                  <div class="sticky left-0 z-10 w-[58px] shrink-0 border-b border-r border-line bg-surface" :style="{ height: `${CLINIC_HEADER_PX}px` }"></div>
                  <div
                    v-for="g in dayClinicGroups"
                    :key="g.id"
                    class="flex items-center gap-2 overflow-hidden border-b border-r border-line border-r-line-control px-2.5 last:border-r-0"
                    :style="{ height: `${CLINIC_HEADER_PX}px`, ...groupedColumnStyle(g.columns.length) }"
                    data-cy="clinic-group-head"
                    :data-clinic-id="g.id"
                  >
                    <span class="truncate text-[13px] font-semibold text-ink-900">{{ g.name }}</span>
                    <span v-if="!loading" class="shrink-0 whitespace-nowrap text-[12px] text-ink-muted" data-cy="clinic-group-count">{{ clinicVisitCount(g.id) === 1 ? t('1 appointment', '1 cita') : t(`${clinicVisitCount(g.id)} appointments`, `${clinicVisitCount(g.id)} citas`) }}</span>
                    <span class="grow" />
                    <button type="button" class="shrink-0 whitespace-nowrap rounded-ctlSm px-1 text-[12px] text-ink-muted hover:text-ink-900" data-cy="clinic-only-this" :aria-label="t(`Show only ${g.name}`, `Ver solo ${g.name}`)" @click="showOnlyClinic(g.id)">{{ t('Only this clinic', 'Solo esta') }}</button>
                  </div>
                </div>
                <div v-if="hasRooms" class="flex">
                  <div class="sticky left-0 z-10 h-10 w-[58px] shrink-0 border-b border-r border-line bg-surface"></div>
                  <div
                    v-for="col in dayColumns"
                    :key="col.id"
                    class="flex h-10 flex-1 flex-col items-center justify-center border-b border-r border-line last:border-r-0"
                    :class="{ 'border-r-line-control': allClinicsOn && col.lastOfClinic }"
                    :style="groupedColumnStyle()"
                    data-cy="day-column-head"
                    :data-room="col.name"
                    :data-clinic-id="col.clinicId ?? undefined"
                  >
                    <span class="max-w-full truncate px-1 text-[13px] font-normal text-ink-900">{{ col.name }}</span>
                    <span v-if="!loading && roomPractitionerLabel(col.id)" class="max-w-full truncate px-1 text-[11.5px] leading-none text-ink-muted2" data-cy="day-column-staff">{{ roomPractitionerLabel(col.id) }}</span>
                  </div>
                </div>
              </div>

              <div class="relative flex" :style="{ height: `${dayGridHeight}px` }">
                <div class="sticky left-0 z-[25] w-[58px] shrink-0 border-r border-line bg-surface">
                  <!-- In the gutter, which stays put when the rooms scroll sideways. -->
                  <span v-if="showNowLine" class="pointer-events-none absolute left-1 z-10 -translate-y-1/2 rounded-ctlSm bg-brand px-1.5 py-px tabular-nums text-[11px] font-normal leading-4 text-brand-on" data-cy="now-label" :style="{ top: `${nowLinePx}px` }">{{ formatTime(now) }}</span>
                  <span v-if="gutterHoverMin !== null" class="pointer-events-none absolute left-1 z-[11] -translate-y-1/2 rounded-ctlSm bg-ink-900 px-1.5 py-px tabular-nums text-[11px] font-normal leading-4 text-surface shadow-card" data-cy="hover-time-label" :style="{ top: `${gridYAt(dayTops, gutterHoverMin)}px` }">{{ slotLabel(gutterHoverMin) }}</span>
                  <span
                    v-for="h in hourMarks"
                    :key="h"
                    class="pointer-events-none absolute left-0 right-0 px-2 tabular-nums text-[11px] font-normal text-ink-muted"
                    :style="{ top: `${Math.max(0, gridYAt(dayTops, (h - startHour) * 60) - 7)}px` }"
                  >
                    {{ hourLabel(h) }}
                  </span>
                </div>

                <div
                  v-for="(col, ci) in dayColumns"
                  :key="col.id"
                  data-cal-col
                  :data-room-id="col.id"
                  :data-clinic-id="col.clinicId ?? undefined"
                  :data-day-key="toDateKey(anchorDate)"
                  class="relative flex-1 cursor-pointer border-r border-line last:border-r-0"
                  :style="groupedColumnStyle()"
                  :class="{ 'pointer-events-none': loading, 'border-r-line-control': allClinicsOn && col.lastOfClinic }"
                  @pointerdown="onColumnPointerDown($event, anchorDate, col.id, dayTops)"
                  @pointermove="onColumnPointerMove($event, toDateKey(anchorDate), col.id, dayTops)"
                  @pointerleave="clearColumnHover"
                  @click="onColumnClick($event, anchorDate, col.id, dayTops)"
                >
                  <div v-for="rect in closedRectsFor(anchorDate, col.clinicId)" :key="rect.top" data-cy="closed-hours" class="cal-closed pointer-events-none absolute left-0 right-0" :style="{ top: `${rect.top}px`, height: `${rect.height}px` }">
                  </div>
                  <div v-for="band in bookingBandsFor(anchorDate, col.clinicId)" :key="band.key" data-cy="online-booking-window" class="pointer-events-none absolute left-0 right-0 flex items-start pl-2.5 pr-2 pt-1 text-[11.5px] font-normal text-ink-500" :style="bookingBandStyle(band, firstOfClinic(ci))">
                    <span v-if="firstOfClinic(ci) && band.height >= 22" class="truncate">{{ band.label }} · {{ t('online', 'online') }}</span>
                  </div>
                  <div v-for="band in paintedBandsFor(anchorDate, col.id)" :key="`band-${band.id}`" data-cy="cal-band" class="pointer-events-none absolute left-0 right-0 flex items-start pl-2.5 pr-2 pt-1" :style="paintedBandStyle(band, anchorDate, dayTops)">
                    <button v-if="paintedBandLabelled(band, firstOfClinic(ci) ? 0 : ci)" type="button" class="pointer-events-auto relative z-[1] max-w-full truncate rounded-[4px] px-1 text-[11.5px] font-semibold uppercase tracking-[.04em] text-ink-600 hover:bg-surface/70" data-cy="cal-band-label" @click.stop="openBlockEditModal(band)">{{ band.note || t('Band', 'Franja') }}</button>
                  </div>
                  <div v-for="m in slotMarks" :key="`slot-${m}`" class="pointer-events-none absolute left-0 right-0 border-t" :class="m % 30 === 0 ? 'border-cal-half' : 'border-cal-quarter'" :style="{ top: `${gridYAt(dayTops, m)}px` }" :data-slot="slotLabel(m)" />
                  <div v-for="h in hourMarks" :key="h" class="pointer-events-none absolute left-0 right-0 border-t border-cal-hour" :style="{ top: `${gridYAt(dayTops, (h - startHour) * 60)}px` }" :data-slot="hourLabel(h)" />

                  <!-- A range loading: placeholders where the visits go, and
                       nothing to click until it is known what is free. -->
                  <template v-if="loading">
                    <UiSkeleton v-for="(b, j) in skeletonInColumn(col.id) ? skeletonBlocks(ci, dayTops, anchorDate, col.clinicId) : []" :key="`sk-${j}`" class="absolute left-1 right-1 rounded-tile" :style="{ top: `${b.top}px`, height: `${b.height}px` }" />
                  </template>
                  <template v-else>

                  <div
                    v-for="block in blocksForRoom(col.id)"
                    :key="block.id"
                    class="cal-blocked absolute left-1 right-1 z-0 flex cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-tile border border-line text-[12px] text-ink-muted"
                    :class="{ 'cal-blocked-tinted': !!block.color }"
                    :style="{ top: `${blockBoxOnDay(block, anchorDate, dayTops, DAY_MIN_AVAILABILITY_PX).top + 1}px`, height: `${blockBoxOnDay(block, anchorDate, dayTops, DAY_MIN_AVAILABILITY_PX).height - 3}px`, ...blockTint(block) }"
                    :data-color="block.color ?? undefined"
                    data-cy="cal-blocked"
                    @click.stop="openBlockEditModal(block)"
                  >
                    <strong class="rounded-[4px] bg-surface px-1.5 font-semibold text-ink-700">{{ blockLabel(block) }}</strong>
                  </div>

                  <div
                    v-for="o in freedSlotsFor(toDateKey(anchorDate), col.id)"
                    :key="o.id"
                    data-cy="freed-slot"
                    role="note"
                    class="absolute left-1 right-1 z-[5] flex cursor-default items-center gap-1.5 overflow-hidden rounded-tile border-[1.5px] border-dashed border-success-accent bg-success-bg px-2.5 text-[12px] text-success-text"
                    :style="{ top: `${timeToPx(o.offered_starts_at, dayTops) + 1}px`, height: `${durationToPx(o.offered_starts_at, o.offered_ends_at ?? o.offered_starts_at, dayTops, DAY_MIN_BLOCK_PX) - 3}px` }"
                    @click.stop
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M4 12h16M14 6l6 6-6 6" /></svg>
                    <strong class="truncate font-semibold">{{ freedSlotLabel(o) }}</strong>
                    <span class="truncate text-ink-muted">· {{ freedSlotUntil(o) }}</span>
                  </div>

                  <template v-for="(appt, i) in layoutForRoomOnDay(anchorDate, col.id)" :key="isOverflowBlock(appt) ? `overflow-${col.id}-${i}` : appt.id">
                    <div
                      v-if="isOverflowBlock(appt)"
                      class="absolute"
                      :data-starts-at="appt.starts_at"
                      :style="{ ...columnStyle(appt, timeToPx(appt.starts_at, dayTops), OVERFLOW_CHIP_PX), zIndex: openOverflowKey === `${col.id}-${i}` ? '40' : '10' }"
                    >
                      <button
                        type="button"
                        data-cy="day-overflow-chip"
                        class="flex h-full w-full items-center justify-center overflow-hidden rounded-tile border border-line bg-surface text-[11px] font-normal text-ink-muted2 shadow-card hover:border-line-controlHover"
                        :aria-expanded="openOverflowKey === `${col.id}-${i}`"
                        :title="appt.count === 1 ? t('1 more appointment at this time. Click to see it.', '1 cita más a esta hora. Haz clic para verla.') : t(`${appt.count} more appointments at this time. Click to see them.`, `${appt.count} citas más a esta hora. Haz clic para verlas.`)"
                        @click.stop="toggleOverflowList(`${col.id}-${i}`)"
                      >
                        +{{ appt.count }} {{ t('more', 'más') }}
                      </button>
                      <ul
                        v-if="openOverflowKey === `${col.id}-${i}`"
                        data-cy="day-overflow-list"
                        class="absolute right-0 top-full mt-1 w-56 max-w-[70vw] overflow-hidden rounded-ctl border border-line bg-surface py-1 shadow-pop"
                        @click.stop
                      >
                        <li v-for="h in appt.hidden" :key="h.id">
                          <button
                            type="button"
                            data-cy="day-overflow-entry"
                            :data-appt-id="h._movedFrom?.id ?? h.id"
                            :data-starts-at="h.starts_at"
                            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] text-ink-900 hover:bg-surface-subtle"
                            @click="openOverflowEntry(h, $event)"
                          >
                            <span class="shrink-0 tabular-nums text-[11.5px] text-ink-muted">{{ formatTime(h.starts_at) }}</span>
                            <span class="truncate" :class="settings.privacyMode && !h._class ? 'select-none blur-sm' : ''">{{ overflowEntryName(h) }}</span>
                          </button>
                        </li>
                      </ul>
                    </div>
                    <button
                      v-else-if="appt._class"
                      type="button"
                      data-cy="class-block"
                      :data-session-id="appt._class.sessionId"
                      :data-starts-at="appt.starts_at"
                      class="absolute flex flex-col items-start overflow-hidden rounded-tile border border-brand bg-brand px-2.5 py-1 text-left text-[12px] leading-tight text-brand-on shadow-card"
                      :style="apptStyle(appt, dayTops, DAY_MIN_BLOCK_PX, 1, 2)"
                      @click.stop="classPanelId = appt._class.sessionId"
                    >
                      <strong class="truncate font-semibold">{{ appt.appointment_types?.name }}</strong>
                      <span class="tabular-nums" data-cy="class-block-places">{{ appt._class.taken }}/{{ appt._class.capacity }}</span>
                      <span class="truncate opacity-85">{{ appt._class.capacity - appt._class.taken > 1 ? t(`${appt._class.capacity - appt._class.taken} places left`, `${appt._class.capacity - appt._class.taken} plazas libres`) : appt._class.capacity - appt._class.taken === 1 ? t('1 place left', '1 plaza libre') : t('Full', 'Completa') }}</span>
                    </button>
                    <div
                      v-else-if="appt._movedFrom"
                      data-cy="moved-away-marker"
                      :data-appt-id="appt._movedFrom.id"
                      :data-starts-at="appt.starts_at"
                      class="absolute cursor-pointer"
                      :style="apptStyle(appt, dayTops, DAY_MIN_BLOCK_PX, 1, 2)"
                      :title="`${movedMarkerName(appt)} · ${movedMarkerLabel(appt)}`"
                      @click.stop="openEditModal(appt._movedFrom)"
                    >
                      <div class="flex h-full flex-col overflow-hidden rounded-tile border border-dashed border-line-control bg-surface-page px-2.5 py-1 text-[12px] leading-tight text-ink-muted opacity-60 hover:opacity-90">
                        <span class="truncate font-normal">{{ movedMarkerName(appt) }}</span>
                        <span class="truncate">{{ movedMarkerLabel(appt) }}</span>
                      </div>
                    </div>
                    <div
                      v-else
                      data-cy="appt-block"
                      :data-appt-id="appt.id"
                      :data-starts-at="appt.starts_at"
                      :data-stage="stageOf(appt)"
                      :data-dimmed="isDimmed(appt) || undefined"
                      class="absolute scroll-mt-10 select-none"
                      :class="[appt.status === 'booked' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer', isMarkedPatient(appt) ? 'rounded-tile ring-2 ring-brand ring-offset-1 ring-offset-surface' : overPlaces(appt) ? 'rounded-tile ring-2 ring-warning-accent' : '']"
                      :data-marked-patient="isMarkedPatient(appt) || undefined"
                      :data-over-places="overPlaces(appt) || undefined"
                      :title="overPlaces(appt) ? t('More than this time takes', 'Sobre cupo') : undefined"
                      :style="apptStyle(appt, dayTops, DAY_MIN_BLOCK_PX, 1, 2)"
                      @pointerdown="startAppointmentDrag(appt, 'move', $event)"
                      @click.stop="handleAppointmentClick(appt, $event)"
                      @pointerenter="onBlockPointerEnter(appt, $event)"
                      @pointermove="onBlockPointerMove(appt, $event)"
                      @pointerleave="cancelHoverShow"
                    >
                      <CalendarAppointmentBlock
                        :view="blockView(appt)"
                        density="day"
                        :height="Math.max(0, apptBox(appt, dayTops, DAY_MIN_BLOCK_PX).height - 3)"
                        :lead-time="rowsMode"
                        :selected="selectedApptId === appt.id"
                        :dim="isDimmed(appt)"
                        :size="calendarView.size"
                        :color="calendarView.color"
                        :ring="stageFilter === 'unprocessed' && unprocessedOf(appt) && !isDimmed(appt)"
                        :privacy="settings.privacyMode"
                      />
                      <!-- A row can stop short of its end at the row stacked
                           under it, so its bottom edge is not its end time:
                           no end to drag in rows mode. -->
                      <div
                        v-if="appt.status === 'booked' && !rowsMode"
                        class="absolute inset-x-0 bottom-0 h-[6px] cursor-ns-resize"
                        @pointerdown.stop="startAppointmentDrag(appt, 'resize', $event)"
                      ></div>
                    </div>
                  </template>

                  <!-- One row per place (utils/calendarPlaces): the count beside
                       each start with places, a row per free place, and a row
                       where a longer visit goes on through a start. -->
                  <template v-if="placesOn">
                    <template v-for="p in [placesInColumn(col.id)]" :key="`places-${col.id}`">
                      <div
                        v-for="r in p.rails"
                        :key="`rail-${r.key}`"
                        data-cy="place-count"
                        :data-tone="r.tone"
                        class="pointer-events-none absolute z-[11] flex flex-col items-start gap-1 overflow-hidden pl-1.5 pt-1"
                        :style="{ top: `${r.top + 1}px`, height: `${r.height - 3}px`, left: `${blockInsetPx}px`, width: `${PLACE_RAIL_PX - 4}px` }"
                        :title="r.title"
                      >
                        <span
                          class="rounded px-1 -ml-1 text-[12px] font-semibold leading-[18px] tabular-nums"
                          :class="r.tone === 'over' ? 'bg-warning-bg text-warning-text' : r.tone === 'empty' ? 'font-normal text-ink-500' : 'text-ink-900'"
                        >{{ r.count }}</span>
                        <span aria-hidden="true" class="flex flex-wrap gap-0.5">
                          <span v-for="(pip, i) in r.pips" :key="i" class="h-[6px] w-[6px] rounded-[1.5px]" :class="pip" />
                        </span>
                        <span v-if="r.note" class="whitespace-nowrap text-[11px] leading-none" :class="r.tone === 'over' ? 'text-warning-text' : 'text-ink-500'">{{ r.note }}</span>
                      </div>
                      <button
                        v-for="f in p.free"
                        :key="`free-${f.key}`"
                        type="button"
                        data-cy="place-free"
                        :data-time="f.time"
                        class="absolute z-[12] flex items-center truncate rounded-tile border border-dashed border-line-control bg-surface px-2.5 text-left text-[12px] text-ink-500 hover:border-brand hover:text-brand-text"
                        :style="{ top: `${f.top + 1}px`, height: `${DAY_ROW_PX - 3}px`, left: `${blockInsetPx + PLACE_RAIL_PX}px`, right: `${DAY_GUTTER_PX + blockInsetPx}px` }"
                        :aria-label="f.label ? t(`Book ${f.label} at ${f.time}`, `Reservar ${f.label} a las ${f.time}`) : t(`Book at ${f.time}`, `Reservar a las ${f.time}`)"
                        :disabled="readOnly"
                        @pointerdown.stop
                        @click.stop="bookPlace(f, col.id)"
                      >
                        + {{ t('Free', 'Libre') }}
                      </button>
                      <div
                        v-for="c in p.conts"
                        :key="`cont-${c.key}`"
                        data-cy="place-continues"
                        class="cal-closed pointer-events-none absolute z-[11] flex items-center truncate rounded-tile px-2.5 text-[12px] text-ink-500"
                        :class="settings.privacyMode ? 'select-none blur-sm' : ''"
                        :style="{ top: `${c.top + 1}px`, height: `${DAY_ROW_PX - 3}px`, left: `${blockInsetPx + PLACE_RAIL_PX}px`, right: `${DAY_GUTTER_PX + blockInsetPx}px` }"
                      >
                        {{ c.label }}
                      </div>
                    </template>
                  </template>

                  <template v-for="r in [rangeSelectFor(toDateKey(anchorDate), col.id)]" :key="`range-${col.id}`">
                    <div
                      v-if="r"
                      data-cy="range-select"
                      class="pointer-events-none absolute left-1 right-1 z-[16] flex items-start rounded-tile border-2 border-brand bg-brand-tint/80 px-2.5 py-1 text-[12px] font-normal tabular-nums text-brand-text"
                      :style="{ top: `${r.top + 1}px`, height: `${r.height - 3}px` }"
                    >
                      {{ r.label }}
                    </div>
                  </template>
                  <!-- With one row per place the free places are rows of their
                       own, so the hover, new-visit and gutter markers -- a
                       whole slot tall -- would only cover the visits beside
                       them; the new visit lights up its free place instead. -->
                  <template v-for="g in [placesOn ? null : ghostFor(toDateKey(anchorDate), col.id)]" :key="`ghost-${col.id}`">
                    <div
                      v-if="g && g.free"
                      data-cy="slot-ghost"
                      class="pointer-events-none absolute left-1 right-1 z-[15] flex items-center gap-1.5 rounded-tile border-2 border-brand bg-surface px-2.5 text-[13px] font-normal text-brand-text"
                      :style="{ top: `${slotTop(dayTops, g.min) + 1}px`, height: `${slotHeight(dayTops, g.min) - 3}px` }"
                    >
                      + {{ t(`Book ${g.label}`, `Reservar ${g.label}`) }}<span class="font-normal text-ink-muted"> · {{ t('Enter', 'Intro') }}</span>
                    </div>
                  </template>
                  <template v-for="g in [dayCreateGhost(col.id)]" :key="`new-${col.id}`">
                    <div
                      v-if="g && !g.taken"
                      data-cy="create-ghost"
                      class="pointer-events-none absolute z-[15] flex items-center rounded-tile bg-brand px-2.5 text-[13px] font-semibold text-brand-on shadow-[0_0_0_3px_rgb(var(--color-brand-tint))]"
                      :class="g.box ? '' : 'left-1 right-1'"
                      :style="g.box ?? { top: `${slotTop(dayTops, g.min) + 1}px`, height: `${slotHeight(dayTops, g.min) - 3}px` }"
                    >
                      {{ t(`New appointment · ${g.label}`, `Nueva cita · ${g.label}`) }}
                    </div>
                  </template>
                  <template v-for="g in [placesOn ? null : gutterMarkFor(toDateKey(anchorDate), col.id)]" :key="`gutter-${col.id}`">
                    <div
                      v-if="g"
                      data-cy="gutter-ghost"
                      :data-solid="g.solid || undefined"
                      class="pointer-events-none absolute right-0.5 z-[15] flex items-center justify-center rounded-tile border-2 border-brand text-[13px] font-normal leading-none"
                      :class="g.solid ? 'bg-brand text-brand-on' : 'bg-surface text-brand-text'"
                      :style="{ top: `${slotTop(dayTops, g.min) + 1}px`, height: `${slotHeight(dayTops, g.min) - 3}px`, width: `${DAY_GUTTER_PX - 3}px` }"
                    >
                      +
                    </div>
                  </template>
                  </template>
                  <template v-for="r in [focusRectFor(toDateKey(anchorDate), col.id, dayTops)]" :key="`focus-${col.id}`">
                    <div v-if="r" data-grid-focus class="pointer-events-none absolute left-0.5 right-0.5 z-[16] rounded-tile ring-2 ring-inset ring-brand/60" :style="{ top: `${r.top}px`, height: `${r.height}px` }" />
                  </template>
                </div>

                <div v-if="showNowLine" data-cy="now-line" class="pointer-events-none absolute left-0 right-0 z-20" :style="{ top: `${nowLinePx}px` }">
                  <div class="absolute left-[58px] top-0 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand"></div>
                  <div class="ml-[58px] h-px -translate-y-1/2 bg-brand"></div>
                </div>
              </div>
            </div>
          </div>

          <!-- Week view: day columns, each split into room sub-columns like Day view. -->
          <div v-else ref="weekScrollerRef" class="min-h-0 min-w-0 flex-1 overflow-auto" data-cy="grid-scroller" data-view="week">
            <div class="flex" :style="{ minWidth: `${58 + visibleWeekDays.length * dayColumns.length * weekColPx}px` }">
              <div class="sticky left-0 z-[25] w-[58px] shrink-0 bg-surface">
                <div class="sticky top-0 z-30 border-b border-r border-line bg-surface" :style="{ height: `${weekHeaderPx}px` }"></div>
                <div class="relative border-r border-line" :style="{ height: `${weekGridHeight}px` }">
                  <span v-if="showWeekNowLabel" class="pointer-events-none absolute left-1 z-20 -translate-y-1/2 rounded-ctlSm bg-brand px-1.5 py-px tabular-nums text-[11px] font-normal leading-4 text-brand-on" data-cy="now-label" :style="{ top: `${nowLineWeekPx}px` }">{{ formatTime(now) }}</span>
                  <span v-if="gutterHoverMin !== null" class="pointer-events-none absolute left-1 z-[21] -translate-y-1/2 rounded-ctlSm bg-ink-900 px-1.5 py-px tabular-nums text-[11px] font-normal leading-4 text-surface shadow-card" data-cy="hover-time-label" :style="{ top: `${gridYAt(weekTops, gutterHoverMin)}px` }">{{ slotLabel(gutterHoverMin) }}</span>
                  <span
                    v-for="h in hourMarks"
                    :key="h"
                    class="pointer-events-none absolute left-0 right-0 px-2 tabular-nums text-[11px] font-normal text-ink-muted"
                    :style="{ top: `${Math.max(0, gridYAt(weekTops, (h - startHour) * 60) - 7)}px` }"
                  >
                    {{ hourLabel(h) }}
                  </span>
                </div>
              </div>

              <div v-for="(day, di) in visibleWeekDays" :key="toDateKey(day)" data-cy="week-day-col" :data-day="dayKeyFor(day)" class="flex min-w-0 flex-1 flex-col border-r border-line-control last:border-r-0">
                <div class="sticky top-0 z-30 bg-surface">
                  <!-- The day's name opens that day in Day view; the "+" beside
                       it (a sibling: a button cannot hold a button) books on it. -->
                  <div class="relative">
                  <button
                    type="button"
                    class="flex h-8 w-full items-center gap-1.5 pl-3 pr-7 hover:bg-surface-subtle"
                    :title="t('Open this day', 'Ver este día')"
                    data-cy="week-day-open"
                    @click="showOverflowDay(day)"
                  >
                    <span class="text-[11px] font-medium uppercase tracking-[.06em] text-ink-muted2">{{ formatWeekdayDate(day).split(' ')[0] }}</span>
                    <span
                      class="tabular-nums text-[13.5px] font-semibold"
                      :class="isSameDate(day, new Date()) ? 'flex h-6 w-6 items-center justify-center rounded-full bg-brand-tint text-brand-text' : 'text-ink-900'"
                    >{{ day.getDate() }}</span>
                    <span v-if="!weekNarrow && !loading && dayTotal(day) > 0" class="ml-auto tabular-nums text-[11.5px] text-ink-faint" data-cy="day-header-total">{{ t(`${dayTotal(day)} appts`, `${dayTotal(day)} citas`) }}</span>
                  </button>
                  <button v-if="!readOnly" type="button" :aria-label="t('New appointment on this day', 'Nueva cita este día')" :title="t('New appointment on this day', 'Nueva cita este día')" class="absolute right-0.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-ctlSm text-ink-faint hover:bg-surface-subtle hover:text-brand-text touch:after:absolute touch:after:-inset-2.5 touch:after:content-['']" @click.stop="openCreateModalForDay(day)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" class="h-3 w-3"><path stroke-linecap="round" d="M12 5v14M5 12h14" /></svg></button>
                  </div>
                  <!-- No per-day counts row any more: what still needs someone is
                       in the toolbar's filter (6 Dec 2026), and a visit not yet
                       processed keeps its colour on the grid. -->
                  <div v-if="hasRooms" class="flex h-6 border-b border-line">
                    <div
                      v-for="(col, ci) in dayColumns"
                      :key="col.id"
                      class="flex flex-1 items-center truncate border-r border-line-divider text-[11px] font-normal text-ink-muted last:border-r-0"
                      :class="[weekNarrow ? 'justify-center px-px' : 'px-2', ci % 2 === 1 ? 'cal-room-alt' : '']"
                      :style="{ minWidth: `${weekColPx}px` }"
                      :title="col.name"
                    >
                      <span class="truncate">{{ !weekNarrow ? col.name : isNoRoomColumn(col.id) ? t('N/A', 'S/A') : roomShortLabel(col.name) }}</span>
                    </div>
                  </div>
                </div>

                <div class="relative flex" :style="{ height: `${weekGridHeight}px` }">
                  <div v-if="showNowLineOn(day)" data-cy="now-line" class="pointer-events-none absolute inset-x-0 z-20" :style="{ top: `${nowLineWeekPx}px` }">
                    <div class="absolute left-0 top-0 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand"></div>
                    <div class="h-px -translate-y-1/2 bg-brand"></div>
                  </div>
                  <div
                    v-for="(col, ci) in dayColumns"
                    :key="col.id"
                    data-cal-col
                    :data-room-id="col.id"
                    :data-day-key="toDateKey(day)"
                    class="relative flex-1 cursor-pointer border-r border-line-divider last:border-r-0"
                    :class="{ 'pointer-events-none': loading, 'cal-room-alt': hasRooms && ci % 2 === 1 }"
                    :style="{ minWidth: `${weekColPx}px` }"
                    @pointerdown="onColumnPointerDown($event, day, col.id, weekTops)"
                    @pointermove="onColumnPointerMove($event, toDateKey(day), col.id, weekTops)"
                    @pointerleave="clearColumnHover"
                    @click="onColumnClick($event, day, col.id, weekTops)"
                  >
                    <div v-for="rect in closedRectsFor(day)" :key="rect.top" data-cy="closed-hours" class="cal-closed pointer-events-none absolute left-0 right-0" :style="{ top: `${rect.top}px`, height: `${rect.height}px` }" />
                    <div v-for="band in bookingBandsFor(day)" :key="band.key" data-cy="online-booking-window" class="pointer-events-none absolute left-0 right-0 flex items-start pl-2 pr-1 pt-1 text-[11px] font-normal text-ink-500" :style="bookingBandStyle(band, ci === 0)">
                      <span v-if="ci === 0 && band.height >= 22" class="truncate">{{ band.label }}</span>
                    </div>
                    <div v-for="band in paintedBandsFor(day, col.id)" :key="`band-${band.id}`" data-cy="cal-band" class="pointer-events-none absolute left-0 right-0 flex items-start pl-1.5 pr-1 pt-0.5" :style="paintedBandStyle(band, day, weekTops)">
                      <button v-if="paintedBandLabelled(band, ci)" type="button" class="pointer-events-auto relative z-[1] max-w-full truncate rounded-[4px] px-0.5 text-[10.5px] font-semibold uppercase tracking-[.04em] text-ink-600 hover:bg-surface/70" data-cy="cal-band-label" @click.stop="openBlockEditModal(band)">{{ band.note || t('Band', 'Franja') }}</button>
                    </div>
                    <div v-for="m in slotMarks" :key="`slot-${m}`" class="pointer-events-none absolute left-0 right-0 border-t" :class="m % 30 === 0 ? 'border-cal-half' : 'border-cal-quarter'" :style="{ top: `${gridYAt(weekTops, m)}px` }" :data-slot="slotLabel(m)" />
                    <div v-for="h in hourMarks" :key="h" class="pointer-events-none absolute left-0 right-0 border-t border-cal-hour" :style="{ top: `${gridYAt(weekTops, (h - startHour) * 60)}px` }" :data-slot="hourLabel(h)" />

                    <template v-if="loading">
                      <UiSkeleton v-for="(b, j) in skeletonInColumn(col.id) ? skeletonBlocks(di + ci, weekTops, day) : []" :key="`sk-${j}`" class="absolute left-0.5 right-0.5 rounded-tile" :style="{ top: `${b.top}px`, height: `${b.height}px` }" />
                    </template>
                    <template v-else>

                    <!--
                      Clickable, exactly as in Day view above -- this is the only
                      way to reach the block's Remove button, and `workweek` is
                      the default view, so while this was `pointer-events-none`
                      a block could not be removed at all without first switching
                      to Day. Worse than inert: the click fell through to the
                      cell underneath and opened New Appointment on a slot that
                      was deliberately blocked off.
                    -->
                    <div
                      v-for="block in blocksForRoomOnDay(day, col.id)"
                      :key="block.id"
                      class="cal-blocked absolute left-0.5 right-0.5 z-0 flex cursor-pointer items-center justify-center overflow-hidden rounded-tile border border-line px-0.5 text-[11px] text-ink-muted2"
                      :class="{ 'cal-blocked-tinted': !!block.color }"
                      :style="{ top: `${blockBoxOnDay(block, day, weekTops, WEEK_MIN_AVAILABILITY_PX).top}px`, height: `${blockBoxOnDay(block, day, weekTops, WEEK_MIN_AVAILABILITY_PX).height}px`, ...blockTint(block) }"
                      :data-color="block.color ?? undefined"
                      :title="blockLabel(block)"
                      data-cy="cal-blocked"
                      @click.stop="openBlockEditModal(block)"
                    >
                      <span v-if="block.note" class="flex max-w-full flex-col items-center rounded-[4px] bg-surface px-1 py-px text-center leading-tight">
                        <span class="max-w-full truncate font-normal text-ink-700">{{ blockLabelLines(block)[0] }}</span>
                        <span v-if="blockLabelLines(block)[1]" class="max-w-full truncate">{{ blockLabelLines(block)[1] }}</span>
                      </span>
                      <span v-else class="max-w-full truncate rounded-[4px] bg-surface px-1 py-px tabular-nums text-ink-700">{{ blockShortLabel(block) }}</span>
                    </div>

                    <div
                      v-for="o in freedSlotsFor(toDateKey(day), col.id)"
                      :key="o.id"
                      data-cy="freed-slot"
                      role="note"
                      class="absolute left-0.5 right-0.5 z-[5] flex cursor-default items-center overflow-hidden rounded-tile border-[1.5px] border-dashed border-success-accent bg-success-bg px-1 text-[11px] font-normal text-success-text"
                      :title="`${freedSlotLabel(o)} · ${freedSlotUntil(o)}`"
                      :style="{ top: `${timeToPx(o.offered_starts_at, weekTops)}px`, height: `${durationToPx(o.offered_starts_at, o.offered_ends_at ?? o.offered_starts_at, weekTops, WEEK_MIN_BLOCK_PX) - 2}px` }"
                      @click.stop
                    >
                      <span class="truncate">{{ freedSlotLabel(o) }}</span>
                    </div>

                    <template v-for="(appt, i) in layoutForRoomOnDay(day, col.id)" :key="isOverflowBlock(appt) ? `overflow-${toDateKey(day)}-${col.id}-${i}` : appt.id">
                      <button
                        v-if="isOverflowBlock(appt)"
                        type="button"
                        :data-starts-at="appt.starts_at"
                        class="absolute flex items-center justify-center overflow-hidden rounded-tile border border-line bg-surface text-[11px] font-normal text-ink-muted2 shadow-card hover:border-line-controlHover"
                        :title="appt.count === 1 ? t('1 more appointment at this time. Click to see it in Day view.', '1 cita más a esta hora. Haz clic para verla en la vista Día.') : t(`${appt.count} more appointments at this time. Click to see them all in Day view.`, `${appt.count} citas más a esta hora. Haz clic para verlas todas en la vista Día.`)"
                        :style="columnStyle(appt, timeToPx(appt.starts_at, weekTops), OVERFLOW_CHIP_PX)"
                        @click.stop="showOverflowDay(day)"
                      >
                        +{{ appt.count }}
                      </button>
                      <button
                        v-else-if="appt._class"
                        type="button"
                        data-cy="class-block"
                        :data-session-id="appt._class.sessionId"
                        :data-starts-at="appt.starts_at"
                        class="absolute flex flex-col items-start overflow-hidden rounded-tile border border-brand bg-brand px-1.5 py-0.5 text-left text-[11px] leading-tight text-brand-on"
                        :style="apptStyle(appt, weekTops, WEEK_MIN_BLOCK_PX, 0, 2)"
                        @click.stop="classPanelId = appt._class.sessionId"
                      >
                        <strong class="truncate font-semibold">{{ appt.appointment_types?.name }}</strong>
                        <span class="tabular-nums">{{ appt._class.taken }}/{{ appt._class.capacity }}</span>
                      </button>
                      <!-- A start with places, folded into one row (weekPlacesOn):
                           its time, its count and its type; a click opens the day. -->
                      <button
                        v-else-if="appt._places"
                        type="button"
                        data-cy="place-summary"
                        :data-starts-at="appt.starts_at"
                        :data-tone="appt._places.tone"
                        class="absolute flex items-center gap-1 overflow-hidden rounded-tile border bg-surface pl-[7px] pr-1 text-left text-[11px] leading-none text-ink-900 hover:border-line-controlHover"
                        :class="appt._places.tone === 'over' ? 'border-warning-accent' : 'border-line'"
                        :style="apptStyle(appt, weekTops, WEEK_MIN_BLOCK_PX, 0, 2)"
                        :title="[formatTime(appt.starts_at), t(`${appt._places.booked} of ${appt._places.places} places taken`, `${appt._places.booked} de ${appt._places.places} plazas ocupadas`), appt._places.typeName].join(' · ')"
                        @click.stop="showOverflowDay(day)"
                      >
                        <!-- The count first: in a room's sliver of a day it is
                             all that fits, and the time is on the grid beside it. -->
                        <span aria-hidden="true" class="absolute inset-y-0 left-0 w-[3px] bg-line-control" :style="appt._places.color ? { background: appt._places.color } : undefined" />
                        <span
                          class="shrink-0 rounded px-0.5 font-semibold tabular-nums"
                          :class="appt._places.tone === 'over' ? 'bg-warning-bg text-warning-text' : ''"
                        >{{ appt._places.booked }}/{{ appt._places.places }}</span>
                        <span class="truncate text-ink-500">{{ appt._places.typeName }}</span>
                      </button>
                      <div
                        v-else-if="appt._movedFrom"
                        data-cy="moved-away-marker"
                        :data-appt-id="appt._movedFrom.id"
                        :data-starts-at="appt.starts_at"
                        class="absolute cursor-pointer"
                        :style="apptStyle(appt, weekTops, WEEK_MIN_BLOCK_PX, 0, 2)"
                        :title="`${movedMarkerName(appt)} · ${movedMarkerLabel(appt)}`"
                        @click.stop="openEditModal(appt._movedFrom)"
                      >
                        <div class="flex h-full flex-col overflow-hidden rounded-tile border border-dashed border-line-control bg-surface-page px-1 py-0.5 text-[11px] leading-tight text-ink-muted opacity-60 hover:opacity-90">
                          <span class="truncate font-normal">{{ movedMarkerName(appt) }}</span>
                          <span class="truncate">{{ movedMarkerLabel(appt) }}</span>
                        </div>
                      </div>
                      <div
                        v-else
                        data-cy="appt-block"
                        :data-appt-id="appt.id"
                        :data-starts-at="appt.starts_at"
                        :data-stage="stageOf(appt)"
                      :data-dimmed="isDimmed(appt) || undefined"
                        class="absolute select-none"
                        :class="[appt.status === 'booked' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer', isMarkedPatient(appt) ? 'rounded-tile ring-2 ring-brand ring-offset-1 ring-offset-surface' : '']"
                        :data-marked-patient="isMarkedPatient(appt) || undefined"
                        :style="apptStyle(appt, weekTops, WEEK_MIN_BLOCK_PX, 0, 2)"
                        @pointerdown="startAppointmentDrag(appt, 'move', $event)"
                        @click.stop="handleAppointmentClick(appt, $event)"
                        @pointerenter="onBlockPointerEnter(appt, $event)"
                        @pointermove="onBlockPointerMove(appt, $event)"
                        @pointerleave="cancelHoverShow"
                      >
                        <CalendarAppointmentBlock
                          :view="blockView(appt)"
                          density="week"
                          :height="Math.max(0, apptBox(appt, weekTops, WEEK_MIN_BLOCK_PX).height - 2)"
                          :selected="selectedApptId === appt.id"
                          :dim="isDimmed(appt)"
                        :size="calendarView.size"
                        :color="calendarView.color"
                        :ring="stageFilter === 'unprocessed' && unprocessedOf(appt) && !isDimmed(appt)"
                          :privacy="settings.privacyMode"
                        />
                        <div
                          v-if="appt.status === 'booked' && !rowsMode"
                          class="absolute inset-x-0 bottom-0 h-[6px] cursor-ns-resize"
                          @pointerdown.stop="startAppointmentDrag(appt, 'resize', $event)"
                        ></div>
                      </div>
                    </template>

                    <template v-for="r in [rangeSelectFor(toDateKey(day), col.id)]" :key="`range-${toDateKey(day)}-${col.id}`">
                      <div
                        v-if="r"
                        data-cy="range-select"
                        class="pointer-events-none absolute left-0.5 right-0.5 z-[16] flex items-start overflow-hidden whitespace-nowrap rounded-tile border-2 border-brand bg-brand-tint/80 px-1 py-0.5 text-[11px] font-normal tabular-nums text-brand-text"
                        :style="{ top: `${r.top}px`, height: `${r.height - 2}px` }"
                      >
                        {{ r.label }}
                      </div>
                    </template>
                    <!-- A week column with several rooms is narrower than
                         "+ 17:00", and cut to the column the time lost its
                         last digit. So both markers are at least the column
                         wide and grow past it to fit the time, over the
                         neighbour's blocks (z-10); the last column grows
                         leftwards to stay inside the grid. -->
                    <template v-for="g in [ghostFor(toDateKey(day), col.id)]" :key="`ghost-${toDateKey(day)}-${col.id}`">
                      <div
                        v-if="g && g.free"
                        data-cy="slot-ghost"
                        class="pointer-events-none absolute z-[15] flex w-max min-w-[calc(100%-4px)] items-center whitespace-nowrap rounded-tile border-2 border-brand bg-surface px-1 tabular-nums text-[11px] font-normal text-brand-text"
                        :class="di === visibleWeekDays.length - 1 && ci === dayColumns.length - 1 ? 'right-0.5' : 'left-0.5'"
                        :style="{ top: `${slotTop(weekTops, g.min)}px`, height: `${slotHeight(weekTops, g.min) - 2}px` }"
                      >
                        + {{ g.label }}
                      </div>
                    </template>
                    <template v-for="g in [createGhostFor(toDateKey(day), col.id)]" :key="`new-${toDateKey(day)}-${col.id}`">
                      <div
                        v-if="g && !g.taken"
                        data-cy="create-ghost"
                        class="pointer-events-none absolute z-[15] flex w-max min-w-[calc(100%-4px)] items-center whitespace-nowrap rounded-tile bg-brand px-1 tabular-nums text-[11px] font-normal text-brand-on"
                        :class="di === visibleWeekDays.length - 1 && ci === dayColumns.length - 1 ? 'right-0.5' : 'left-0.5'"
                        :style="{ top: `${slotTop(weekTops, g.min)}px`, height: `${slotHeight(weekTops, g.min) - 2}px` }"
                      >
                        {{ g.label }}
                      </div>
                    </template>
                    <template v-for="g in [weekNarrow ? null : gutterMarkFor(toDateKey(day), col.id)]" :key="`gutter-${toDateKey(day)}-${col.id}`">
                      <div
                        v-if="g"
                        data-cy="gutter-ghost"
                        :data-solid="g.solid || undefined"
                        class="pointer-events-none absolute right-px z-[15] flex items-center justify-center rounded-[4px] border-2 border-brand text-[11px] font-normal leading-none"
                        :class="g.solid ? 'bg-brand text-brand-on' : 'bg-surface text-brand-text'"
                        :style="{ top: `${slotTop(weekTops, g.min)}px`, height: `${slotHeight(weekTops, g.min) - 2}px`, width: `${WEEK_GUTTER_PX - 2}px` }"
                      >
                        +
                      </div>
                    </template>
                    </template>
                    <template v-for="r in [focusRectFor(toDateKey(day), col.id, weekTops)]" :key="`focus-${toDateKey(day)}-${col.id}`">
                      <div v-if="r" data-grid-focus class="pointer-events-none absolute left-0 right-0 z-[16] rounded-tile ring-2 ring-inset ring-brand/60" :style="{ top: `${r.top}px`, height: `${r.height}px` }" />
                    </template>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <CalendarCashSide
        v-if="showCashSide"
        :mode="cashSideMode"
        :day="cashSideDay"
        :days="visibleWeekDays"
        :visits="listVisits"
        :now="now"
        :refresh-key="listRefreshKey"
        :clinic-name="store.currentClinic?.name ?? null"
        :privacy="settings.privacyMode"
        @close="cashSideOpen = false"
        @open="onListOpen"
        @process="(id: string) => onListAction('process', id)"
        @open-day="onListOpenDay"
        @open-cash="cashShiftOpen = true"
      />

      <!-- The "Today" drawer (toggleToday): a column on the right at lg+,
           over the grid below that. -->
      <div v-if="todayOpen" class="fixed inset-0 z-30 bg-scrim/40 lg:hidden" @click="todayOpen = false" />
      <aside
        v-if="todayOpen"
        id="calendar-today"
        data-cy="calendar-today-panel"
        :aria-label="t('Today in the clinic', 'Hoy en la clínica')"
        class="fixed inset-y-0 right-0 z-40 w-[300px] max-w-[88vw] shrink-0 overflow-y-auto border-l border-line bg-surface-sidebar pb-3 shadow-drawer lg:static lg:z-auto lg:w-[264px] lg:shadow-none"
      >
        <div class="sticky top-0 z-10 flex h-11 items-center justify-between bg-surface-sidebar pl-4 pr-2">
          <span class="text-[13px] font-normal text-ink-900">{{ t('Today in the clinic', 'Hoy en la clínica') }}</span>
          <button type="button" data-cy="calendar-today-close" :aria-label="t('Close', 'Cerrar')" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-muted2 hover:bg-surface-subtle touch:h-11 touch:w-11" @click="toggleToday">
            <svg width="13" height="13" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" /></svg>
          </button>
        </div>

        <!-- A phone has no toolbar: the mini month comes here. -->
        <div v-if="isPhone" class="mx-3 mb-3 rounded-card border border-line bg-surface p-3">
          <CalendarMiniMonth :selected="anchorDate" @pick="(d: Date) => { anchorDate = d; todayOpen = false }" />
        </div>

        <div data-cy="flow-tracker" :aria-label="t('Flow tracker', 'Seguimiento de flujo')" role="region" class="mx-3 mb-3">
          <CalendarFlowTracker :rows="flowRows" :marks-session="clinicCal.settings.value.flowSteps.includes('withp')" :privacy="settings.privacyMode" :loading="!todayLoaded" @advance="advanceFromFlow" @open="openFromFlow" />
        </div>

        <div data-cy="today-glance" class="mx-3 mb-3 rounded-card border border-line bg-surface p-3">
          <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Today at a glance', 'Hoy de un vistazo') }}</p>
          <!-- Takings sit in the status row over the grid when it has room
               for them (a month); with the month strip there, and on a
               phone, they are here. -->
          <NuxtLink v-if="(isPhone || showMonthStrip) && takingsRows.length" to="/reports/daily-transactions" class="mt-2 grid grid-cols-2 gap-2" data-cy="glance-takings" :title="t('Open Daily transactions', 'Abrir Transacciones del día')">
            <span v-for="row in takingsRows" :key="row.key" class="rounded-ctl bg-surface-subtle px-2.5 py-2" :data-cy="`glance-${row.key}`">
              <span class="block text-[11px] text-ink-muted">{{ row.label }}</span>
              <UiSkeleton v-if="!takings.loaded.value" class="mt-1 h-4 w-14 rounded-ctlSm" />
              <span v-else class="block tabular-nums text-[14px] font-normal text-ink-900">{{ row.value }}</span>
            </span>
          </NuxtLink>
          <div class="mt-2 space-y-1.5">
            <div v-for="row in glanceRows" :key="row.key" :data-cy="`glance-${row.key}`" class="flex items-center justify-between text-[12.5px]">
              <span :class="row.key === 'booked' ? 'text-ink-600' : row.tone">{{ row.label }}</span>
              <UiSkeleton v-if="!todayLoaded" class="h-3.5 rounded-ctlSm" :class="row.key === 'booked' ? 'w-6' : 'w-14'" />
              <span v-else class="tabular-nums text-[12.5px] font-normal" :class="row.tone">{{ row.value }}</span>
            </div>
          </div>
        </div>

        <div v-if="isPhone" class="mx-3 rounded-card border border-line bg-surface p-3.5">
          <CalendarDisplayOptions
            :settings="settings"
            :toggles="displayToggles"
            :stack-mode="viewMode === 'month' ? null : stackMode"
            @toggle="(k) => (settings[k] = !settings[k])"
            @update:stack-mode="(m) => (stackMode = m)"
          />
        </div>
      </aside>
    </div>


    <LazyCalendarNewAppointmentPanel
      v-if="modalOpen && modalMode === 'create'"
      :clinic-id="prefill?.clinicId ?? store.currentClinicId"
      :rooms="roomsAt(prefill?.clinicId)"
      :appointment-types="visitTypes"
      :team-members="teamMembersAt(prefill?.clinicId)"
      :prefill-date="prefill?.date"
      :prefill-time="prefill?.time"
      :prefill-room-id="prefill?.roomId"
      :prefill-practitioner-id="bookNext?.practitionerId || prefill?.practitionerId || prefillPractitionerId"
      :prefill-patient-id="bookNext?.patientId ?? bookingFor?.id"
      :prefill-appointment-type-id="bookNext?.appointmentTypeId ?? prefill?.appointmentTypeId"
      :prefill-follow-plan="bookingFor?.followPlan"
      :slot-minutes="SLOT_MIN"
      @close="modalOpen = false"
      @saved="onCreated"
    />

    <LazyCalendarAppointmentPanel
      v-if="openAppointment"
      :key="openAppointment.id"
      :appointment="openAppointment"
      :view="blockView(openAppointment)"
      :payment="paymentFor(openAppointment)"
      :price-cents="priceFor(openAppointment)"
      :rooms="roomsAt(openAppointment.clinic_id)"
      :appointment-types="typesForPanel(openAppointment.appointment_type_id)"
      :team-members="clinicTeamMembersAt(openAppointment.clinic_id)"
      :overrides="overrides"
      :initial-tab="panelInitialTab"
      @close="modalOpen = false"
      @changed="reloadAfterChange()"
      @reschedule="startReschedule(openAppointment!)"
      @book-next="bookNextFor(openAppointment!)"
    />
    <LazyCalendarCheckoutDialog
      v-if="checkoutRow"
      :key="checkoutRow.id"
      :appointment="checkoutRow"
      :panel="checkoutPanel"
      :initial-tab="checkoutTab"
      :no-billing="!can('billing_access') || !!checkoutRow.deleted_at"
      :owes-cents="owesCents(checkoutRow.patient_id)"
      :stage="stageOf(checkoutRow)"
      :flow-steps="clinicCal.settings.value.flowSteps"
      :day-start-hour="startHour"
      :day-end-hour="endHour"
      :step-min="SLOT_MIN"
      :windows-for="checkoutWindowsFor"
      :read-only="readOnly"
      :initial-picks="checkoutPicks"
      @close="closeCheckout"
      @changed="reloadAfterChange()"
      @reschedule="checkoutReschedule"
      @book-on-calendar="checkoutBookOnCalendar"
    />
    <LazyCalendarSettingsPanel
      v-if="settingsPanelOpen"
      :model-value="calendarView"
      :stack-mode="viewMode === 'month' ? null : stackMode"
      :show="showVisits"
      :open-hours-only="settings.openHoursOnly"
      @toggle-show="toggleShowVisits"
      @toggle-open-hours="settings.openHoursOnly = !settings.openHoursOnly"
      @update:model-value="(v) => Object.assign(calendarView, v)"
      @update:stack-mode="(m) => (stackMode = m)"
      @close="settingsPanelOpen = false"
    />

    <LazyCalendarRescheduleConfirmModal
      v-if="pendingReschedule"
      :appointment-id="pendingReschedule.appointmentId"
      :patient-id="pendingReschedule.patientId"
      :patient-name="pendingReschedule.patientName"
      :appointment-type-name="pendingReschedule.appointmentTypeName"
      :orig-starts-at="pendingReschedule.origStartsAt"
      :new-starts-at="pendingReschedule.newStartsAt"
      @close="cancelReschedule"
      @confirm="confirmReschedule"
    />

    <UiConfirmDialog
      v-if="outOfHoursAsk"
      :title="t('Outside working hours', 'Fuera del horario de atención')"
      :confirm-label="outOfHoursAsk.verb === 'move' ? t('Move anyway', 'Mover igualmente') : t('Save anyway', 'Guardar igualmente')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="outOfHoursAsk?.answer(true)"
      @cancel="outOfHoursAsk?.answer(false)"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{
          outOfHoursAsk.verb === 'move'
            ? t('This falls outside working hours. Move it anyway?', 'Esto queda fuera del horario de atención. ¿Moverla de todos modos?')
            : t('This falls outside working hours. Save it anyway?', 'Esto queda fuera del horario de atención. ¿Guardarlo de todos modos?')
        }}
      </p>
    </UiConfirmDialog>

    <LazyCalendarMoveClashDialog v-if="moveClash" :clashes="moveClash.clashes" @confirm="onMoveClashConfirm" @cancel="onMoveClashCancel" />

    <LazyCalendarUnplannedAbsence v-if="absenceOpen" @close="absenceOpen = false" @done="refreshAfterAbsence" />
    <LazyCalendarNewClassPanel v-if="newClassOpen" :date="toDateKey(anchorDate)" @close="newClassOpen = false" @created="newClassOpen = false; loadRange()" />
    <LazyCalendarClassSessionPanel v-if="classPanelId" :session-id="classPanelId" :read-only="readOnly" @close="classPanelId = null" @changed="loadRange()" @open-appointment="openClassPlace" />
    <LazyCalendarAvailabilityBlockModal
      v-if="blockModalOpen"
      :clinic-id="blockClinicId"
      :rooms="roomsAt(blockClinicId)"
      :team-members="clinicTeamMembersAt(blockClinicId)"
      :block="editingBlock ?? undefined"
      :prefill-date="blockPrefill?.date"
      :prefill-time="blockPrefill?.time"
      :prefill-end-time="blockPrefill?.endTime"
      :prefill-room-id="blockPrefill?.roomId"
      :prefill-practitioner-id="prefillPractitionerId"
      :from-grid="!editingBlock && !!blockPrefill?.fromGrid"
      @close="blockModalOpen = false"
      @saved="onBlockSaved"
    />

    <LazyCashShiftModal v-if="cashShiftOpen" @close="cashShiftOpen = false" />

    <CalendarAppointmentHoverCard
      v-if="hoveredAppt && !modalOpen"
      ref="hoverCardEl"
      :appointment="hoveredRow!"
      :view="blockView(hoveredRow!)"
      :room-name="hoveredRoomName"
      :price-cents="priceFor(hoveredRow!)"
      :paid="paymentFor(hoveredRow!).kind !== 'none'"
      class="fixed z-30 cursor-pointer"
      :style="{ left: `${hoverPos.x}px`, top: `${hoverPos.y}px` }"
      @pointerenter="onHoverCardEnter"
      @pointerleave="cancelHoverShow"
      @click="onHoverCardClick"
    />

    <!-- While a block is carried: the strips at either side of the grid that
         turn to the previous or next week (day). Drawn only; the drag reads
         the pointer's position against dragStripBox itself. -->
    <template v-if="dragStripBox && dragState?.mode === 'move'">
      <div
        v-for="side in ([-1, 1] as const)"
        :key="side"
        data-cy="drag-period-strip"
        :data-side="side"
        class="pointer-events-none fixed z-[35] flex flex-col items-center justify-center gap-1.5 border-line-control text-[11px] font-normal transition-colors"
        :class="[
          side === -1 ? 'border-r' : 'border-l',
          dragPeriodEdge === side ? 'bg-brand text-brand-on' : 'bg-surface/80 text-ink-muted',
        ]"
        :style="{ top: `${dragStripBox.top}px`, height: `${dragStripBox.bottom - dragStripBox.top}px`, left: `${side === -1 ? dragStripBox.left + TIME_GUTTER_PX : dragStripBox.right - PERIOD_STRIP_PX}px`, width: `${PERIOD_STRIP_PX}px` }"
      >
        <UiChevron :dir="side === -1 ? 'left' : 'right'" />
        <span class="[writing-mode:vertical-rl]" :class="side === -1 ? 'rotate-180' : ''">
          {{ viewMode === 'day' ? (side === -1 ? t('Previous day', 'Día anterior') : t('Next day', 'Día siguiente')) : side === -1 ? t('Previous week', 'Semana anterior') : t('Next week', 'Semana siguiente') }}
        </span>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Hours nobody works: a flat tint just off the white of bookable time, with
   no stripes, so it never shares a pattern with blocks. (It was a heavier grey
   until canvas D, 5 Dec 2026: it read as bands across the week.) */
.cal-closed {
  background: rgb(var(--color-cal-closed));
}
/* Every other room of a week day, a breath off the surface, so each room's
   column can be followed down the day (owner, 6 Dec 2026: "las columnas
   tienen que salir claro en la semana también"). */
.cal-room-alt {
  background: color-mix(in srgb, rgb(var(--color-surface-subtle)) 55%, rgb(var(--color-surface)));
}
/* A deliberate block (leave, training, lunch): fine 1px hatching over the
   surface and an outline, so it reads as placed -- unlike the flat tint of
   closed hours and unlike plain bookable time. Its label sits on a solid chip. */
.cal-blocked {
  border-color: rgb(var(--color-cal-block-border));
  background: repeating-linear-gradient(135deg, rgb(var(--color-cal-block-stripe)) 0 1px, rgb(var(--color-surface)) 1px 8px);
}
/* A block given a colour in "Bloquear horario": the same stripes and outline,
   in its colour, mixed against the surface so dark mode stays dark. */
.cal-blocked.cal-blocked-tinted {
  border-color: color-mix(in srgb, var(--block-color) 55%, rgb(var(--color-surface)));
  background: repeating-linear-gradient(
    135deg,
    color-mix(in srgb, var(--block-color) 34%, rgb(var(--color-surface))) 0 4px,
    color-mix(in srgb, var(--block-color) 12%, rgb(var(--color-surface))) 4px 10px
  );
}
</style>
