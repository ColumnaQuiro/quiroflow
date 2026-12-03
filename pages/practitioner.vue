<script setup lang="ts">
import type { AppointmentPanelInputs } from '~/composables/useAppointmentPanelLoader'
import { hoursKnownOn, practitionerWindowsOn, type BusinessHours } from '~/utils/businessHours'
import { clickOpensPanel } from '~/utils/calendarView'
import { orderTypes } from '~/utils/appointmentTypes'
import { listingSummary, sideLettersFor, type Listings } from '~/utils/spinalListings'
import type { NoShowRisk } from '~/utils/noShowRisk'
import { renewalDue } from '~/utils/planRenewal'
import { appointmentStage, pendingFormsFlag, pendingFormsLabel } from '~/utils/appointmentStage'
// PracticeHub's "Practitioner Dashboard" is a chronological worklist of a
// practitioner's own day, click a patient to jump straight into charting.
// Not built: PH's grid mode (patients currently "with practitioner") --
// day/week + check-in + privacy mode covers the rest of what PH offers.
//
// Redesign note: the old standalone "Flow Tracker" toggle + 3-column kanban
// (CalendarFlowTracker, since removed from pages/calendar.vue too) is superseded here
// by the always-on 5-stage summary strip at the top of the worklist panel,
// per the design handoff. It's driven by the same real fields the kanban
// used (checked_in_at, flow_with_practitioner_at, visit_notes existence,
// status) plus one new mapping: "In room" is set the moment a checked-in
// patient is opened for charting (there's no separate "in room" timestamp
// in the schema), and "Invoiced" is approximated by status === 'completed'
// (that's the same transition AppointmentBillingTab performs on payment).
// flow_checkout_at ("awaiting checkout") has no slot in the 5-stage model
// and isn't driven from this screen anymore -- it's still fully live via
// the calendar page's kanban.
interface Room { id: string; name: string }
interface AppointmentType { id: string; name: string; duration_minutes: number; color: string; default_price_cents: number; sort_order: number | null; archived_at: string | null }
interface TeamMember { id: string; full_name: string; color: string }

interface AppointmentRow {
  id: string
  patient_id: string
  room_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  confirmation_status: string | null
  source: string
  /** pending_forms: the computed field (20261020065435_patient_pending_forms.sql). */
  patients: { first_name: string; last_name: string | null; pending_forms?: number; red_flags?: string | null } | null
  appointment_types: { name: string; color: string } | null
  /** The visit's listing, as a line: "C5 D · L5 I/D". */
  listing?: string
}

const supabase = useSupabaseClient()
const logAccess = useAccessLog()
const store = useAccountStore()
const { timeZone: accountTimeZone } = useAccountTimeZone()
const { scope, can, restricted } = usePermission()
const t = useT()

const canSeeAll = computed(() => scope('calendar_scope') === 'all')

const viewMode = ref<'day' | 'week'>('day')
const anchorDate = ref(new Date())
const practitionerId = ref(store.teamMember?.id ?? '')
const privacyMode = ref(false)
const selectedAppointment = ref<AppointmentRow | null>(null)
const rooms = ref<Room[]>([])
const appointmentTypes = ref<AppointmentType[]>([])
const teamMembers = ref<TeamMember[]>([])
const referenceLoaded = ref(false)
const appointments = ref<AppointmentRow[]>([])
const chartedAppointmentIds = ref<Set<string>>(new Set())
const loading = ref(true)

// The visit's details, money and history open in the same panel the calendar
// uses (CalendarAppointmentPanel), loaded for this one visit. Clinical notes
// are not in it: they are the charting pane beside the list.
const { load: loadPanel } = useAppointmentPanelLoader()
const panelInputs = ref<AppointmentPanelInputs | null>(null)
// The window's Salida proposes the next visit on the practitioner's own open
// days and steps (accounts.calendar_flow_steps), as the calendar does.
const clinicCal = useCalendarClinicSettings(computed(() => store.accountId))
// Read on the client (localStorage): the e2e suite's pin for the side panel.
const sidePanelPinned = ref(false)
onMounted(() => (sidePanelPinned.value = clickOpensPanel()))
function isOpenDayFor(day: Date): boolean {
  const clinicHours = store.currentClinic?.business_hours as BusinessHours | null | undefined
  const mine = (teamMembers.value.find((m) => m.id === panelInputs.value?.appointment.practitioner_id) as { business_hours?: BusinessHours | null } | undefined)?.business_hours ?? null
  if (!hoursKnownOn(day, clinicHours, mine)) return true
  return practitionerWindowsOn(day, clinicHours, mine).length > 0
}

function toDateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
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
function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

const weekDays = computed(() => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchorDate.value), i)))

const teamDirectory = useTeamDirectory()
async function loadReferenceData() {
  const [{ data: types }] = await Promise.all([
    supabase.from('appointment_types').select('id, name, duration_minutes, color, default_price_cents, sort_order, archived_at'),
    teamDirectory.ensureLoaded().catch(() => {}),
  ])
  appointmentTypes.value = orderTypes(types ?? [])
  // Practitioners only, and not deactivated ones -- My Day is a treating
  // worklist, so front desk and admin staff have no column here. Same
  // filter the Calendar's own practitioner tabs already use.
  teamMembers.value = teamDirectory.practitioners.value
  referenceLoaded.value = true
}

async function loadRooms() {
  if (!store.currentClinicId) {
    rooms.value = []
    return
  }
  const { data } = await supabase.from('calendar_resources').select('id, name').eq('clinic_id', store.currentClinicId).order('name')
  rooms.value = data ?? []
}

// "Sign & complete" can trigger two overlapping calls to loadDay() -- one
// from ExamAutofill's first-save @saved emit, another explicit one once the
// status update lands -- and a plain `await` chain doesn't guarantee the
// later call's response also arrives later. This token guards against a
// slow, stale response clobbering a newer one: only the most recently
// *started* call is allowed to commit its results.
//
// `silent` keeps what is on screen while it refreshes. Saving a note, signing
// a visit or editing it in the panel all reload the day, and each used to
// swap the whole page for the skeleton -- which also unmounted the charting
// pane beside the list, so the note being written was torn down and fetched
// again from scratch. Only a different day, week or practitioner is a new
// page worth a skeleton.
let loadDayToken = 0
async function loadDay(silent = false) {
  const token = ++loadDayToken
  if (!store.currentClinicId || !practitionerId.value) {
    appointments.value = []
    chartedAppointmentIds.value = new Set()
    // Or the skeleton stays up for good: loading starts out true.
    loading.value = false
    return
  }
  if (!silent) loading.value = true
  const rangeStart = viewMode.value === 'day' ? startOfDay(anchorDate.value) : startOfWeek(anchorDate.value)
  const rangeEnd = viewMode.value === 'day' ? addDays(rangeStart, 1) : addDays(rangeStart, 7)

  const { data } = await supabase
    .from('appointments')
    .select(
      'id, patient_id, room_id, practitioner_id, appointment_type_id, starts_at, ends_at, status, checked_in_at, flow_with_practitioner_at, flow_checkout_at, confirmation_status, source, patients(first_name, last_name, pending_forms, red_flags), appointment_types(name, color), visit_notes(appointment_id), visit_listings(listings)',
    )
    .eq('clinic_id', store.currentClinicId)
    .eq('practitioner_id', practitionerId.value)
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .gte('starts_at', rangeStart.toISOString())
    .lt('starts_at', rangeEnd.toISOString())
    .order('starts_at')

  if (token !== loadDayToken) return

  // Whether each visit has a note comes embedded in the same request, rather
  // than as a second round trip once the list is back.
  type Row = AppointmentRow & { visit_notes: { appointment_id: string }[] | null; visit_listings: { listings: Listings } | { listings: Listings }[] | null }
  const rows = (data as unknown as Row[]) ?? []
  // One-to-one on appointment_id, so PostgREST may embed an object or a list.
  const listingOf = (r: Row) => (Array.isArray(r.visit_listings) ? r.visit_listings[0]?.listings : r.visit_listings?.listings) ?? null
  appointments.value = rows.map((r) => {
    const { visit_notes: _notes, visit_listings: _listings, ...a } = r
    return { ...a, listing: listingSummary(listingOf(r), (x) => x, sideLettersFor(t)) }
  })
  chartedAppointmentIds.value = new Set(rows.filter((a) => (a.visit_notes ?? []).length > 0).map((a) => a.id))
  loadRenewals([...new Set(appointments.value.map((a) => a.patient_id).filter(Boolean))])

  // Keep the selection pointed at the fresh row (not the stale pre-reload
  // object) so the charting pane's header/status reflect what just changed.
  if (selectedAppointment.value) {
    selectedAppointment.value = appointments.value.find((a) => a.id === selectedAppointment.value!.id) ?? null
  }

  loading.value = false
}

// "Revisión" beside a patient whose care plan is ending (utils/planRenewal):
// their latest plan, and how many of its visits they have attended. Read
// after the list, so it never holds the day up.
const renewalPatients = ref<Set<string>>(new Set())
async function loadRenewals(patientIds: string[]) {
  if (!patientIds.length) {
    renewalPatients.value = new Set()
    return
  }
  const { data: plans } = await supabase.from('care_plans').select('patient_id, total_visits, started_at, next_phases').in('patient_id', patientIds).order('started_at', { ascending: false })
  const latest = new Map<string, { total_visits: number; started_at: string; next_phases: unknown }>()
  for (const p of (plans as { patient_id: string; total_visits: number; started_at: string; next_phases: unknown }[] | null) ?? []) if (!latest.has(p.patient_id)) latest.set(p.patient_id, p)
  if (!latest.size) {
    renewalPatients.value = new Set()
    return
  }
  const since = [...latest.values()].map((p) => p.started_at).sort()[0]!
  const { data: done } = await supabase.from('appointments').select('patient_id, starts_at').in('patient_id', [...latest.keys()]).eq('status', 'completed').is('deleted_at', null).gte('starts_at', since)
  const count = new Map<string, number>()
  for (const a of (done as { patient_id: string; starts_at: string }[] | null) ?? []) if (a.starts_at >= latest.get(a.patient_id)!.started_at) count.set(a.patient_id, (count.get(a.patient_id) ?? 0) + 1)
  renewalPatients.value = new Set([...latest].filter(([id, p]) => renewalDue(p, count.get(id) ?? 0)).map(([id]) => id))
}

function appointmentsForDay(day: Date) {
  const key = toDateKey(day)
  return appointments.value.filter((a) => toDateKey(new Date(a.starts_at)) === key)
}

// None of these needs another's answer, so they go out together rather than
// one round trip after the next.
onMounted(() => Promise.all([loadReferenceData(), loadRooms(), loadDay()]))
watch(() => store.currentClinicId, () => Promise.all([loadRooms(), loadDay()]))
// Wrapped: a watcher passes its new values as the first argument, which would
// read as `silent`.
watch([viewMode, anchorDate, practitionerId], () => loadDay())
// After an edit on this page: same day, so keep it on screen.
const refreshDay = () => loadDay(true)

// Layout, and why: once a visit is open the day's list folds to a strip of
// times, and the patient -- flags, note, plan, money -- takes a fixed column
// beside the note (PractitionerPatientRail). Before this the flags sat under
// the note, the clock and the flow strip, 1600px down at 1440x900 and 2200
// at 1024, so the one thing that must not be missed mid-treatment was the
// one thing never on screen. With nobody open the list stays wide and the
// space beside it shows who is next, then what the day still needs.
// Below lg there is no room for a column: the same content becomes a bar
// pinned over the note, and the list a row of times.
const isLg = useMediaQuery('(min-width: 1024px)')
const listOpen = ref(false)
const listFolded = computed(() => !!selectedAppointment.value && !listOpen.value)

function patientName(a: AppointmentRow) {
  return `${a.patients?.first_name ?? ''} ${a.patients?.last_name ?? ''}`.trim()
}
function initialsOf(a: AppointmentRow) {
  return ((a.patients?.first_name?.[0] ?? '') + (a.patients?.last_name?.[0] ?? '')).toUpperCase() || '?'
}
function visitLineOf(a: AppointmentRow) {
  const parts = [formatTime(a.starts_at), a.appointment_types?.name ?? t('No type', 'Sin tipo')]
  const room = rooms.value.find((r) => r.id === a.room_id)?.name
  if (room) parts.push(room)
  return parts.join(' · ')
}

// Who is next: someone already waiting, else the first visit still to come
// (or still open, from earlier today), else nobody.
const nextUp = computed(() => {
  if (viewMode.value !== 'day') return null
  const open = appointments.value.filter((a) => a.status === 'booked' && !chartedAppointmentIds.value.has(a.id))
  const waiting = open.find((a) => a.checked_in_at && !a.flow_with_practitioner_at)
  if (waiting) return waiting
  const soon = Date.now() - 30 * 60_000
  return open.find((a) => Date.parse(a.starts_at) >= soon) ?? open[0] ?? null
})

// A visit picked from the week opens on its own day, where there is room to
// chart it beside the patient.
function openFromWeek(a: AppointmentRow) {
  anchorDate.value = new Date(a.starts_at)
  viewMode.value = 'day'
  selectAppointment(a)
}

async function selectAppointment(appointment: AppointmentRow) {
  selectedAppointment.value = appointment
  listOpen.value = false
  // The chart beside the list is the patient's record, as much as their own
  // page is.
  if (appointment.patient_id) logAccess('record_opened', appointment.patient_id)
  // Opening the chart is, in practice, the moment the practitioner is now
  // "in room" with the patient -- there's no separate UI for that transition
  // on this screen, so it's inferred here rather than left permanently unset.
  if (appointment.checked_in_at && !appointment.flow_with_practitioner_at && appointment.status === 'booked') {
    const now = new Date().toISOString()
    appointment.flow_with_practitioner_at = now
    await supabase.from('appointments').update({ flow_with_practitioner_at: now }).eq('id', appointment.id)
  }
}
// Signed and completed: the visit closes and the day's list comes back,
// with this one now ticked off and who is next beside it -- the way
// PracticeHub returns to its day view. Staying on the note after signing
// left nothing to say the patient had been dealt with but the autosave's
// "Saved".
// A read-only calendar signs without completing, and the view has already
// said so; only a completed visit gets its own toast.
const { showToast } = useToast()
function closeFinishedVisit(completed: boolean) {
  const a = selectedAppointment.value
  if (!a) return
  selectedAppointment.value = null
  listOpen.value = false
  if (completed) {
    const name = privacyMode.value ? '' : patientName(a)
    showToast(name ? t(`${name}: visit completed`, `${name}: visita completada`) : t('Visit completed', 'Visita completada'), 'success')
  }
  // Below lg the page itself scrolls, and the note was long: start the list
  // from its top rather than wherever the sign button was.
  if (!isLg.value) window.scrollTo({ top: 0 })
}

// The panel needs a round trip or two before it can open, so the button says
// it heard the click; and only the last visit asked for may open, or a slow
// answer for an earlier click opens the wrong patient's panel.
const openingPanelId = ref<string | null>(null)
let panelToken = 0
async function openEditModal(appointment: AppointmentRow) {
  const token = ++panelToken
  openingPanelId.value = appointment.id
  const inputs = await loadPanel(appointment.id)
  if (token !== panelToken) return
  panelInputs.value = inputs
  openingPanelId.value = null
}
async function onPanelChanged() {
  const id = panelInputs.value?.appointment.id
  if (id) {
    const token = ++panelToken
    const inputs = await loadPanel(id)
    if (token === panelToken) panelInputs.value = inputs
  }
  await refreshDay()
}

// Each booked visit's no-show risk, beside the status on its row.
const { riskFor } = useNoShowRisk()
const riskByPatient = ref<Map<string, NoShowRisk>>(new Map())
watch(appointments, async (list) => {
  const ids = list.filter((a) => a.status === 'booked' && a.patient_id).map((a) => a.patient_id)
  riskByPatient.value = await riskFor(ids)
})

const { fire } = useAutomations()

async function toggleCheckedIn(appt: AppointmentRow) {
  const next = appt.checked_in_at ? null : new Date().toISOString()
  appt.checked_in_at = next
  await supabase.from('appointments').update({ checked_in_at: next }).eq('id', appt.id)
  if (next) fire('appointment.checked_in', { patientId: appt.patient_id, appointmentId: appt.id })
}

const STATUS_TONE: Record<string, 'brand' | 'success' | 'danger' | 'neutral'> = {
  booked: 'brand',
  completed: 'success',
  no_show: 'danger',
}
function statusTone(status: string) {
  return STATUS_TONE[status] ?? 'neutral'
}
function statusLabel(status: string) {
  if (status === 'no_show') return t('No-show', 'No presentado')
  if (status === 'booked') return t('Booked', 'Reservada')
  if (status === 'completed') return t('Completed', 'Completada')
  return status.charAt(0).toUpperCase() + status.slice(1)
}

const STAGE_NAME_DEFS: [string, string][] = [
  ['Booked', 'Reservada'],
  ['Arrived', 'Llegada'],
  ['In room', 'En consulta'],
  ['Charted', 'Registrada'],
  ['Invoiced', 'Facturada'],
]
function stageIndex(a: AppointmentRow) {
  if (a.status === 'completed') return 4
  if (chartedAppointmentIds.value.has(a.id)) return 3
  if (a.flow_with_practitioner_at) return 2
  if (a.checked_in_at) return 1
  return 0
}
function stageName(a: AppointmentRow) {
  const [en, es] = STAGE_NAME_DEFS[stageIndex(a)]
  return t(en, es)
}
// Forms sent and not completed, by the calendar's rule (pendingFormsFlag), so
// both screens flag the same visits.
function formsPending(a: AppointmentRow) {
  return pendingFormsFlag(appointmentStage(a), a.starts_at, a.patients?.pending_forms)
}

const FLOW_STAGE_DEFS = [
  { key: 'booked', en: 'Booked', es: 'Reservada' },
  { key: 'arrived', en: 'Arrived', es: 'Llegada' },
  { key: 'in_room', en: 'In room', es: 'En consulta' },
  { key: 'charted', en: 'Charted', es: 'Registrada' },
  { key: 'invoiced', en: 'Invoiced', es: 'Facturada' },
] as const

const flowStages = computed(() => {
  const total = appointments.value.length
  const counts: Record<string, number> = {
    booked: total,
    arrived: appointments.value.filter((a) => !!a.checked_in_at).length,
    in_room: appointments.value.filter((a) => !!a.flow_with_practitioner_at).length,
    charted: appointments.value.filter((a) => chartedAppointmentIds.value.has(a.id)).length,
    invoiced: appointments.value.filter((a) => a.status === 'completed').length,
  }
  return FLOW_STAGE_DEFS.map((def) => {
    const count = counts[def.key]
    const barClass = total === 0 || count === 0 ? 'bg-toggle-off' : count === total ? 'bg-success-accent' : 'bg-brand'
    return { key: def.key, label: t(def.en, def.es), count, barClass }
  })
})

// In the staff member's language, not the browser's: the server renders it
// too, and with `undefined` the two disagreed ("Thursday, Nov 5" against
// "Thursday 5 Nov"), which Vue reported as a hydration mismatch on every load.
const dayLabel = computed(() => anchorDate.value.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'long', month: 'short', day: 'numeric' }))
const headerMeta = computed(() => {
  // Not "0 visits" while the day is still loading: it says something false.
  if (viewMode.value !== 'day' || loading.value) return dayLabel.value
  const total = appointments.value.length
  const charted = chartedAppointmentIds.value.size
  const visitWord = total === 1 ? t('visit', 'visita') : t('visits', 'visitas')
  return `${dayLabel.value} · ${total} ${visitWord} · ${charted} ${t('charted', 'registradas')}`
})
// The appointment panel loads when first opened (Lazy*), and is fetched
// while the browser is idle once the page is up, so opening one does not wait.
onMounted(() => warmChunks(() => [
  import('~/components/calendar/CheckoutDialog.vue'),
]))
</script>

<template>
  <!-- Below lg the page scrolls as one, header included, so on a phone the
  header's wrapped rows go up and out of the way and only the patient stays
  pinned over the note. From lg each column scrolls on its own instead. -->
  <div class="flex h-full flex-col overflow-y-auto bg-surface-page lg:overflow-hidden">
    <!-- One bar: the day, the clock and the filters. The clock was a card
    above the list and the flow strip another; together they put the first
    patient 230px down on every screen. -->
    <header class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2.5 sm:px-5 lg:min-h-14">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h1 class="text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('My Day', 'Mi Día') }}</h1>
        <div class="flex items-center gap-1">
          <button type="button" class="flex h-8 w-8 items-center justify-center rounded-ctl border border-line-control text-ink-500 hover:border-line-controlHover touch:h-11 touch:w-11" :aria-label="t('Previous', 'Anterior')" @click="anchorDate = addDays(anchorDate, viewMode === 'day' ? -1 : -7)"><UiChevron dir="left" /></button>
          <button type="button" class="flex h-8 items-center rounded-ctl border border-line-control px-2.5 text-[12.5px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11" @click="anchorDate = new Date()">{{ t('Today', 'Hoy') }}</button>
          <button type="button" class="flex h-8 w-8 items-center justify-center rounded-ctl border border-line-control text-ink-500 hover:border-line-controlHover touch:h-11 touch:w-11" :aria-label="t('Next', 'Siguiente')" @click="anchorDate = addDays(anchorDate, viewMode === 'day' ? 1 : 7)"><UiChevron dir="right" /></button>
        </div>
        <p class="text-[12.5px] text-ink-muted2">{{ headerMeta }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2 lg:ml-auto">
        <!-- Registro de jornada: the viewer's own clock, whoever's day is shown. -->
        <TimeclockClockCard
          v-if="store.accountId && store.teamMember"
          :account-id="store.accountId"
          :team-member-id="store.teamMember.id"
          :time-zone="accountTimeZone"
          month-to="/jornada?tab=mine"
          inline
        />
        <!-- Holds its place until the names arrive, rather than showing an
        empty select with only its chevron. -->
        <UiSkeleton v-if="canSeeAll && !referenceLoaded" class="h-8 w-32 rounded-ctl touch:h-11" />
        <div v-else-if="canSeeAll" class="relative">
          <select
            v-model="practitionerId"
            :aria-label="t('Practitioner', 'Profesional')"
            class="h-8 appearance-none rounded-ctl border border-line-control bg-surface px-2.5 pr-6 text-[13px] text-ink-500 hover:border-line-controlHover focus:border-brand focus:outline-none touch:h-11"
          >
            <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
          </select>
          <svg width="8" height="8" viewBox="0 0 10 10" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden="true">
            <path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" />
          </svg>
        </div>
        <button
          type="button"
          class="flex h-8 items-center gap-1.5 rounded-ctl border px-2.5 text-[13px] font-normal touch:h-11"
          :class="privacyMode ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500 hover:border-line-controlHover'"
          :aria-pressed="privacyMode"
          @click="privacyMode = !privacyMode"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
            <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
            <circle cx="8" cy="8" r="2" />
          </svg>
          {{ t('Privacy', 'Privacidad') }}
        </button>
        <div class="flex h-8 overflow-hidden rounded-ctl border border-line-control text-[12.5px] touch:h-11">
          <button type="button" class="px-3" :class="viewMode === 'day' ? 'bg-brand font-normal text-brand-on' : 'text-ink-500 hover:bg-surface-subtle'" :aria-pressed="viewMode === 'day'" @click="viewMode = 'day'">{{ t('Day', 'Día') }}</button>
          <button type="button" class="border-l border-line-control px-3" :class="viewMode === 'week' ? 'bg-brand font-normal text-brand-on' : 'text-ink-500 hover:bg-surface-subtle'" :aria-pressed="viewMode === 'week'" @click="viewMode = 'week'">{{ t('Week', 'Semana') }}</button>
        </div>
      </div>
    </header>

    <div class="flex-1 bg-surface-page lg:flex lg:min-h-0 lg:overflow-hidden">
      <!-- The day's visits -->
      <aside
        v-if="viewMode === 'day'"
        class="shrink-0 border-b border-line bg-surface-sidebar lg:overflow-y-auto lg:border-b-0 lg:border-r"
        :class="listFolded ? 'lg:w-[76px]' : 'lg:w-[372px]'"
        :aria-label="t(`The day's visits`, 'Visitas del día')"
        data-cy="myday-worklist"
        :data-folded="listFolded"
      >
        <div v-if="loading" class="space-y-2 p-3">
          <UiSkeleton v-for="i in 5" :key="i" class="h-12 w-full rounded-ctl" />
        </div>

        <!-- Folded: a strip of times, the open visit marked, red flags dotted. -->
        <div v-else-if="listFolded" class="flex items-center gap-1 overflow-x-auto px-2 py-2 lg:flex-col lg:overflow-x-visible lg:px-2">
          <button
            type="button"
            class="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-ctl border border-line-control bg-surface px-2.5 text-ink-500 hover:border-line-controlHover lg:h-auto lg:w-[60px] lg:flex-col lg:gap-0.5 lg:px-0 lg:py-1.5"
            :aria-label="t('Show the whole day', 'Ver el día entero')"
            data-cy="myday-list-open"
            @click="listOpen = true"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" /></svg>
            <span class="tabular-nums text-[11px] text-ink-muted2">{{ chartedAppointmentIds.size }}/{{ appointments.length }}</span>
          </button>
          <ul class="flex items-center gap-1 lg:flex-col lg:gap-0.5">
            <li v-for="a in appointments" :key="a.id" class="relative shrink-0">
              <button
                type="button"
                class="flex w-[60px] flex-col items-center gap-[3px] rounded-ctl border py-1.5"
                :class="selectedAppointment?.id === a.id ? 'border-brand bg-brand-tint' : 'border-transparent hover:bg-surface-subtle'"
                :aria-current="selectedAppointment?.id === a.id || undefined"
                :aria-label="`${formatTime(a.starts_at)} ${privacyMode ? '' : patientName(a)}`"
                data-cy="myday-strip-visit"
                @click="selectAppointment(a)"
              >
                <span class="tabular-nums text-[11px]" :class="selectedAppointment?.id === a.id ? 'font-semibold text-brand-text' : 'text-ink-faint'">{{ formatTime(a.starts_at) }}</span>
                <span
                  class="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-normal"
                  :class="[
                    selectedAppointment?.id === a.id ? 'bg-brand text-brand-on' : a.status === 'completed' ? 'bg-success-bg text-success-text' : a.status === 'no_show' ? 'bg-danger-bg text-danger-text' : 'bg-brand-tint text-brand-text',
                    { 'blur-sm select-none': privacyMode },
                  ]"
                >
                  <svg v-if="a.status === 'completed' && selectedAppointment?.id !== a.id" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  <template v-else>{{ initialsOf(a) }}</template>
                </span>
                <span v-if="nextUp?.id === a.id && selectedAppointment?.id !== a.id" class="text-[11px] font-normal leading-none text-brand-text">{{ t('Next', 'Sig.') }}</span>
              </button>
              <span
                v-if="a.patients?.red_flags?.trim()"
                class="pointer-events-none absolute right-[11px] top-[22px] h-2 w-2 rounded-full border-2 border-surface-sidebar bg-danger-text"
                :title="t('Red flags on the record', 'Señales rojas en la ficha')"
              />
            </li>
          </ul>
        </div>

        <template v-else>
          <!-- Where the day stands: the five stages, counted. -->
          <div class="grid grid-cols-5 gap-1 border-b border-line px-3 py-2.5">
            <div v-for="stage in flowStages" :key="stage.key" class="flex min-w-0 flex-col gap-1">
              <div class="h-1 w-full rounded-full" :class="stage.barClass" />
              <span class="truncate text-[11px] text-ink-muted2">{{ stage.label }}</span>
              <span class="tabular-nums text-[12.5px] font-normal leading-none text-ink-700">{{ stage.count }}</span>
            </div>
          </div>
          <UiEmptyState v-if="appointments.length === 0" class="!px-3 !py-4" :title="t('No appointments for this day.', 'No hay citas para este día.')">
            <template #icon>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="3" y="4" width="14" height="13" rx="2" /><path d="M3 8h14M7 2.5v3M13 2.5v3" stroke-linecap="round" /></svg>
            </template>
          </UiEmptyState>
          <ul v-else class="flex flex-col gap-0.5 p-2">
            <li v-for="a in appointments" :key="a.id" class="group relative">
              <div
                class="flex cursor-pointer gap-2.5 rounded-ctl border px-2.5 py-2"
                :class="selectedAppointment?.id === a.id ? 'border-brand bg-brand-tint shadow-selected' : nextUp?.id === a.id ? 'border-brand-tintBorder bg-surface shadow-card' : 'border-transparent hover:bg-surface-subtle'"
                @click="selectAppointment(a)"
              >
                <button
                  type="button"
                  class="relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
                  :class="a.checked_in_at ? 'bg-success-accent text-success-on' : 'border border-line-control bg-surface text-ink-faint3 hover:border-line-controlHover hover:text-ink-muted2'"
                  :title="a.checked_in_at ? `${t('Arrived', 'Llegada')} ${formatTime(a.checked_in_at)}` : t('Mark as arrived', 'Marcar como llegado')"
                  :aria-label="a.checked_in_at ? `${t('Arrived', 'Llegada')} ${formatTime(a.checked_in_at)}` : t('Mark as arrived', 'Marcar como llegado')"
                  @click.stop="toggleCheckedIn(a)"
                >
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
                <span class="mt-[3px] w-[40px] shrink-0 tabular-nums text-[12px]" :class="nextUp?.id === a.id && selectedAppointment?.id !== a.id ? 'font-semibold text-brand-text' : 'text-ink-muted2'">{{ formatTime(a.starts_at) }}</span>
                <span class="min-w-0 flex-1 pr-7">
                  <!-- The name keeps the whole line: the status and the flags
                  go on the line below, where they used to cut it to "Jor…".
                  It wraps rather than truncates: beside the status pill a
                  two-surname name lost its second surname at 372px, and the
                  surname is what tells two Lucías apart. -->
                  <span class="flex items-start gap-2">
                    <!-- Completed: crossed off the day, as on PracticeHub, so
                    what is left stands out from what is done. -->
                    <span
                      class="min-w-0 flex-1 break-words text-[13.5px] font-normal leading-snug"
                      :class="[a.status === 'completed' && selectedAppointment?.id !== a.id ? 'text-ink-muted2 line-through' : 'text-ink-900', { 'blur-sm select-none': privacyMode }]"
                      data-cy="worklist-name"
                      >{{ patientName(a) }}</span
                    >
                    <UiPill v-if="nextUp?.id === a.id && selectedAppointment?.id !== a.id" tone="brand" class="shrink-0 whitespace-nowrap">{{ t('Next', 'Siguiente') }}</UiPill>
                    <UiPill v-else :tone="statusTone(a.status)" dot class="shrink-0 whitespace-nowrap">{{ stageIndex(a) >= 3 && a.status === 'booked' ? stageName(a) : statusLabel(a.status) }}</UiPill>
                  </span>
                  <span class="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-muted2">
                    <span class="inline-flex min-w-0 items-center gap-1.5">
                      <span class="h-[6px] w-[6px] shrink-0 rounded-full" :class="{ 'bg-ink-faint3': !a.appointment_types?.color }" :style="a.appointment_types?.color ? { backgroundColor: a.appointment_types.color } : undefined" />
                      <span class="truncate">{{ a.appointment_types?.name ?? t('No type', 'Sin tipo') }}</span>
                    </span>
                    <!-- Red flags on the record; the text on hover for clinical
                         roles only, as on the calendar. -->
                    <UiPill
                      v-if="a.patients?.red_flags?.trim()"
                      tone="danger"
                      class="whitespace-nowrap"
                      :title="can('visit_notes_access') ? `${t('Red flags', 'Señales rojas')}: ${a.patients.red_flags.trim()}` : t('Red flags on the record', 'Señales rojas en la ficha')"
                      data-cy="worklist-red-flags"
                    >
                      <CalendarRedFlagIcon :label="t('Red flags', 'Señales rojas')" />{{ t('Red flag', 'Alerta roja') }}
                    </UiPill>
                    <UiPill v-if="renewalPatients.has(a.patient_id)" tone="warning" class="whitespace-nowrap" data-cy="worklist-renewal">{{ t('Review', 'Revisión') }}</UiPill>
                    <span
                      v-if="formsPending(a) > 0"
                      class="inline-flex h-5 w-5 items-center justify-center rounded-pill bg-warning-bg text-warning-text"
                      :title="pendingFormsLabel(formsPending(a), t)"
                      data-cy="worklist-forms"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" :aria-label="pendingFormsLabel(formsPending(a), t)"><path d="M9 4h6v3H9z" /><path d="M9 5.5H6v15h12v-15h-3" /><path d="M12 11v3.5M12 17.5h.01" /></svg>
                    </span>
                    <PractitionerNoShowRiskPill v-if="a.status === 'booked' && !a.checked_in_at" :risk="riskByPatient.get(a.patient_id)" />
                  </span>
                  <span v-if="a.listing" class="mt-0.5 block truncate text-[11.5px] font-normal text-ink-600" data-cy="worklist-listing">{{ a.listing }}</span>
                </span>
              </div>
              <button
                type="button"
                data-cy="practitioner-open-appointment"
                class="pointer-events-none absolute bottom-1 right-1 flex h-8 w-8 items-center justify-center rounded-ctlSm opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(pointer:coarse)]:pointer-events-auto [@media(pointer:coarse)]:opacity-100 touch:h-10 touch:w-10"
                :class="{ 'pointer-events-auto animate-pulse opacity-100': openingPanelId === a.id }"
                :aria-busy="openingPanelId === a.id || undefined"
                :title="t('Appointment details', 'Detalles de la cita')"
                :aria-label="t('Appointment details', 'Detalles de la cita')"
                @click.stop="openEditModal(a)"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" class="text-ink-faint hover:text-ink-600" aria-hidden="true">
                  <path d="M11 2.5l2.5 2.5-8 8-3 .5.5-3 8-8z" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </button>
            </li>
          </ul>
        </template>
      </aside>

      <!-- The patient, in a column of its own beside the note (from lg). -->
      <div
        v-if="viewMode === 'day' && selectedAppointment && isLg"
        class="w-[288px] shrink-0 overflow-y-auto border-r border-line bg-surface xl:w-[304px]"
        data-cy="myday-rail"
      >
        <PractitionerPatientRail
          :key="selectedAppointment.id"
          :patient-id="selectedAppointment.patient_id"
          :appointment-id="selectedAppointment.id"
          :starts-at="selectedAppointment.starts_at"
          :status="selectedAppointment.status"
          :visit-line="visitLineOf(selectedAppointment)"
        />
      </div>

      <main class="min-w-0 flex-1 lg:overflow-y-auto">
        <!-- Week view. 7 columns need more room than a phone has, so this
        scrolls horizontally as a unit rather than squeezing each day
        illegibly thin -- same trade-off as the Patients table. -->
        <div v-if="viewMode === 'week'" class="overflow-x-auto p-4 sm:p-5">
          <div v-if="loading" class="grid min-w-[840px] grid-cols-7 gap-3">
            <UiSkeleton v-for="i in 7" :key="i" class="h-40 rounded-card" />
          </div>
          <div v-else class="grid min-w-[840px] grid-cols-7 gap-3">
            <div v-for="day in weekDays" :key="toDateKey(day)" class="overflow-hidden rounded-card border border-line bg-surface shadow-card">
              <div class="border-b border-line-row bg-surface-subtle2 px-2 py-1.5">
                <span class="text-[12px] font-normal text-ink-700">{{ day.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric' }) }}</span>
              </div>
              <div class="min-h-[120px] space-y-1 p-1.5">
                <button
                  v-for="a in appointmentsForDay(day)"
                  :key="a.id"
                  type="button"
                  class="block w-full rounded-ctlSm border-l-[3px] px-1.5 py-1 text-left text-[11.5px]"
                  :class="a.status === 'completed' ? 'border-success-accent bg-success-bg2' : a.status === 'no_show' ? 'border-danger-text bg-danger-bg' : 'border-warning-accent bg-warning-bg2'"
                  @click="openFromWeek(a)"
                >
                  <p class="truncate font-normal text-ink-700" :class="{ 'blur-sm select-none': privacyMode }">
                    {{ formatTime(a.starts_at) }} {{ a.patients?.first_name }}
                  </p>
                  <p v-if="a.status === 'no_show'" class="truncate text-danger-text">{{ t('No-show', 'No presentado') }}</p>
                  <p v-else-if="a.checked_in_at" class="truncate text-success-text">{{ t('Arrived', 'Llegada') }}</p>
                </button>
                <p v-if="appointmentsForDay(day).length === 0" class="px-1 py-2 text-center text-[11.5px] text-ink-faint">—</p>
              </div>
            </div>
          </div>
        </div>

        <!-- A visit open: the note, with the patient pinned over it below lg.
        :key forces a full teardown/recreate on every patient switch --
        without it, Vue patches the same instance (and everything it
        mounts: ExamAutofill, FilesTab, VisitNotesTab, NotesPanel) with new
        props instead of remounting, leaving stale component-local state
        (a previous patient's noteId, an in-flight upload's captured
        patientId) to silently attach the next patient's write to the
        last one's record. See ExamAutofill.vue and FilesTab.vue for the
        matching defense-in-depth fixes; this key is what makes those the
        belt to this component's suspenders, not the only guard. -->
        <PractitionerMyDayPatientView
          v-else-if="selectedAppointment"
          :key="selectedAppointment.id"
          :appointment="selectedAppointment"
          :rooms="rooms"
          :visit-line="visitLineOf(selectedAppointment)"
          :pinned-patient="!isLg"
          @charted="refreshDay"
          @done="closeFinishedVisit"
        />

        <!-- Nobody open: who is next, then what the day still needs. All
        three lists stay outside the loading switch, so changing day does
        not reload them. -->
        <div v-else class="flex flex-col gap-4 p-4 sm:p-5">
          <section v-if="nextUp && !loading" class="rounded-card border border-line bg-surface p-4 shadow-card sm:p-5" data-cy="myday-next-up">
            <p class="mb-3 text-[12px] text-ink-muted2">
              {{ t('Next', 'Siguiente') }} · <span class="tabular-nums text-ink-700">{{ formatTime(nextUp.starts_at) }}</span>
              <template v-if="nextUp.checked_in_at"> · {{ t('waiting since', 'en sala de espera desde las') }} <span class="tabular-nums text-ink-700">{{ formatTime(nextUp.checked_in_at) }}</span></template>
            </p>
            <PractitionerPatientRail
              :key="nextUp.id"
              :class="{ 'blur-sm select-none': privacyMode }"
              :patient-id="nextUp.patient_id"
              :appointment-id="nextUp.id"
              :starts-at="nextUp.starts_at"
              :status="nextUp.status"
              :visit-line="visitLineOf(nextUp)"
              variant="wide"
            >
              <template #actions>
                <UiBtn variant="primary" :size="isLg ? 'md' : 'lg'" data-cy="myday-start-visit" @click="selectAppointment(nextUp)">{{ t('Start visit', 'Empezar visita') }}</UiBtn>
              </template>
            </PractitionerPatientRail>
          </section>
          <!-- Holds the next patient's place while the day loads, so the
          lists under it do not arrive first and then get pushed down. -->
          <section v-else-if="loading && viewMode === 'day'" class="rounded-card border border-line bg-surface p-4 shadow-card sm:p-5" aria-busy="true">
            <UiSkeleton class="mb-3 h-3 w-28 rounded-ctlSm" />
            <div class="flex items-center gap-3">
              <UiSkeleton class="h-12 w-12 shrink-0 rounded-full" />
              <div class="flex-1 space-y-1.5"><UiSkeleton class="h-4 w-40 rounded-ctlSm" /><UiSkeleton class="h-3 w-56 max-w-full rounded-ctlSm" /></div>
            </div>
            <div class="mt-4 grid gap-3 lg:grid-cols-3">
              <UiSkeleton v-for="i in 3" :key="i" class="h-24 rounded-card" />
            </div>
          </section>
          <UiEmptyState
            v-else-if="viewMode === 'day' && appointments.length > 0"
            class="!p-0"
            :title="t('Everyone on today\'s list has been seen.', 'Ya has visto a todos los de hoy.')"
            :description="t('Pick a visit to open its note.', 'Elige una visita para abrir su nota.')"
          >
            <template #icon>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 10.3l3.2 3.2L15 6.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </template>
          </UiEmptyState>
          <!-- Who has not confirmed between now and tomorrow night, riskiest
          first. Not about the day shown. -->
          <PractitionerNeedsConfirming
            :clinic-id="store.currentClinicId"
            :practitioner-id="practitionerId || null"
            :can-see-all="canSeeAll"
            :privacy-mode="privacyMode"
            @message="(id) => navigateTo(`/inbox?open=${encodeURIComponent(id)}`)"
          />
          <!-- What automations asked this person (or their role) to do. -->
          <PractitionerMyDayTasks :privacy-mode="privacyMode" />
          <PractitionerLowStock v-if="store.isOwner" to="/settings/products" />
        </div>
      </main>
    </div>

    <!-- The e2e suite pins the side panel (clickOpensPanel), as on the calendar. -->
    <LazyCalendarAppointmentPanel
      v-if="panelInputs && sidePanelPinned"
      :key="panelInputs.appointment.id"
      :appointment="panelInputs.appointment"
      :view="panelInputs.view"
      :payment="panelInputs.payment"
      :price-cents="panelInputs.priceCents"
      :rooms="rooms"
      :appointment-types="appointmentTypes.filter((x) => !x.archived_at || x.id === panelInputs!.appointment.appointment_type_id)"
      :team-members="teamMembers"
      :overrides="panelInputs.overrides"
      :activity="panelInputs.activity"
      no-move
      @close="panelInputs = null"
      @changed="onPanelChanged"
      @book-next="navigateTo({ path: '/calendar', query: { patient: panelInputs!.appointment.patient_id } })"
    />
    <!-- The same window the calendar opens (canvas G1-G3), on La cita: what
         the side panel showed here. Moving a visit is the calendar's, so its
         Mover opens that visit there. -->
    <LazyCalendarCheckoutDialog
      v-else-if="panelInputs"
      :key="panelInputs.appointment.id"
      :appointment="panelInputs.appointment"
      :panel="{
        appointment: panelInputs.appointment,
        view: panelInputs.view,
        payment: panelInputs.payment,
        priceCents: panelInputs.priceCents,
        rooms,
        appointmentTypes: appointmentTypes.filter((x) => !x.archived_at || x.id === panelInputs!.appointment.appointment_type_id),
        teamMembers,
        overrides: panelInputs.overrides,
        activity: panelInputs.activity,
      }"
      initial-tab="cita"
      :no-billing="!can('billing_access')"
      :owes-cents="panelInputs.view.owesCents"
      :stage="panelInputs.view.stage"
      :flow-steps="clinicCal.settings.value.flowSteps"
      :day-start-hour="8"
      :day-end-hour="21"
      :step-min="15"
      :is-open-day="isOpenDayFor"
      :read-only="restricted('calendar_read_only')"
      @close="panelInputs = null"
      @changed="onPanelChanged"
      @reschedule="(id: string) => navigateTo({ path: '/calendar', query: { appointment: id } })"
      @book-on-calendar="navigateTo({ path: '/calendar', query: { patient: panelInputs!.appointment.patient_id } })"
    />
  </div>
</template>
