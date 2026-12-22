<script setup lang="ts">
import type { AppointmentPanelInputs } from '~/composables/useAppointmentPanelLoader'
import { hoursKnownOn, practitionerWindowsOn, type BusinessHours } from '~/utils/businessHours'
import { clickOpensPanel } from '~/utils/calendarView'
import { orderTypes } from '~/utils/appointmentTypes'
import { listingSummary, sideLettersFor, type Listings } from '~/utils/spinalListings'
import type { NoShowRisk } from '~/utils/noShowRisk'
import { renewalDue } from '~/utils/planRenewal'
import { appointmentStage, pendingFormsFlag } from '~/utils/appointmentStage'
import { myDayBoard, myDayIsDense } from '~/utils/myDayBoard'
import { uiLocaleTag } from '~/utils/uiLanguage'
import { formatTime as clockTime } from '~/utils/billing'
// PracticeHub's "Practitioner Dashboard" is a chronological worklist of a
// practitioner's own day, click a patient to jump straight into charting.
//
// With nobody open (6 Dec 2026 redesign, canvas V1-B / V1-B2 / V1-B3): one
// centred column -- who is next ("Ahora"), what was already dealt with
// folded into a line, a thin line at the time it is now, then what is left --
// and beside it what the day still needs: how much of it is done, who has not
// confirmed, the person's tasks. Monochrome, no money, no coloured pills.
// The week view and the four-stage strip are gone: the calendar is where the
// week is read, and the day's own counts sit in "El día".
//
// A visit's stages are pending -> arrived -> processed (+ no-show). Arriving
// is the one optional step, and only shows where the clinic marks it
// (accounts.calendar_flow_steps, read as the calendar reads it).
interface Room { id: string; name: string }
interface AppointmentType { id: string; name: string; duration_minutes: number; color: string; default_price_cents: number; sort_order: number | null; archived_at: string | null }
interface TeamMember { id: string; full_name: string; color: string }

interface AppointmentRow {
  id: string
  patient_id: string
  clinic_id: string | null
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
  /** The appointment's own note (0059_appointment_hover_fields.sql). */
  note: string | null
  /** pending_forms: the computed field (20261020065435_patient_pending_forms.sql). */
  patients: { first_name: string; last_name: string | null; pending_forms?: number; red_flags?: string | null; sticky_note?: string | null; date_of_birth?: string | null } | null
  appointment_types: { name: string; color: string } | null
  /** The visit's listing, as a line: "C5 D · L5 I/D". */
  listing?: string
}

const supabase = useSupabaseClient()

const typeDir = useAppointmentTypeDirectory()
const logAccess = useAccessLog()
const store = useAccountStore()
// Listings the clinic switched off (Settings › Clinic type) are not shown under the visits.
const clinicType = useClinicType()
const { timeZone: accountTimeZone } = useAccountTimeZone()
const { scope, can, restricted } = usePermission()
const t = useT()
const { preference } = useLang()

const canSeeAll = computed(() => scope('calendar_scope') === 'all')

const anchorDate = ref(new Date())
const practitionerId = ref(store.teamMember?.id ?? '')
// The eye in the top bar, for the whole app.
const { privacy: privacyMode } = useAppPrivacy()
const selectedAppointment = ref<AppointmentRow | null>(null)
// An online visit is charted from its videoconsulta screen, call beside the note.
const videoVisit = useVideoVisit(() => selectedAppointment.value?.id)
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
// days and the clinic's arrival step (accounts.calendar_flow_steps), as the
// calendar does. The same setting says whether this list offers "Ha llegado".
const clinicCal = useCalendarClinicSettings(computed(() => store.accountId))
const marksArrival = computed(() => clinicCal.settings.value.flowSteps.includes('arrived'))
onMounted(() => void clinicCal.ensure())
watch(() => store.accountId, () => void clinicCal.ensure())
// Read on the client (localStorage): the e2e suite's pin for the side panel.
const sidePanelPinned = ref(false)
onMounted(() => (sidePanelPinned.value = clickOpensPanel()))
// When the visit's practitioner works on a day (null: no hours configured,
// [] a day off): every time the window offers for the next visit fits inside.
function windowsFor(day: Date): [string, string][] | null {
  const clinicHours = store.currentClinic?.business_hours as BusinessHours | null | undefined
  const mine = (teamMembers.value.find((m) => m.id === panelInputs.value?.appointment.practitioner_id) as { business_hours?: BusinessHours | null } | undefined)?.business_hours ?? null
  return hoursKnownOn(day, clinicHours, mine) ? practitionerWindowsOn(day, clinicHours, mine) : null
}

const teamDirectory = useTeamDirectory()
const onDuty = useOnDuty(supabase, () => store.accountId)
async function loadReferenceData() {
  const [{ data: types }] = await Promise.all([
    typeDir.read(),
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
// again from scratch. Only a different day or practitioner is a new page
// worth a skeleton.
let loadDayToken = 0
// A visit picked from "Notas sin firmar": opened once its day has loaded.
const pendingOpenId = ref<string | null>(null)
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
  const rangeStart = startOfDay(anchorDate.value)
  const rangeEnd = addDays(rangeStart, 1)

  // With the ones on duty nobody has yet («Sala abierta»): whoever presses
  // «Empezar visita», or signs its note, is who saw them.
  const [{ data }] = await Promise.all([supabase
    .from('appointments')
    .select(
      'id, patient_id, clinic_id, room_id, practitioner_id, appointment_type_id, starts_at, ends_at, status, checked_in_at, flow_with_practitioner_at, flow_checkout_at, confirmation_status, source, note, patients(first_name, last_name, pending_forms, red_flags, sticky_note, date_of_birth), appointment_types(name, color), visit_notes(appointment_id), visit_listings(listings)',
    )
    .eq('clinic_id', store.currentClinicId)
    .or(`practitioner_id.eq.${practitionerId.value},practitioner_id.is.null`)
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .gte('starts_at', rangeStart.toISOString())
    .lt('starts_at', rangeEnd.toISOString())
    .order('starts_at'), onDuty.ensure()])

  if (token !== loadDayToken) return

  // Whether each visit has a note comes embedded in the same request, rather
  // than as a second round trip once the list is back.
  type Row = AppointmentRow & { visit_notes: { appointment_id: string }[] | null; visit_listings: { listings: Listings } | { listings: Listings }[] | null }
  const rows = ((data as unknown as Row[]) ?? []).filter((r) => r.practitioner_id === practitionerId.value || onDuty.awaits(r, practitionerId.value))
  // One-to-one on appointment_id, so PostgREST may embed an object or a list.
  const listingOf = (r: Row) => (Array.isArray(r.visit_listings) ? r.visit_listings[0]?.listings : r.visit_listings?.listings) ?? null
  appointments.value = rows.map((r) => {
    const { visit_notes: _notes, visit_listings: _listings, ...a } = r
    return { ...a, listing: listingSummary(listingOf(r), (x) => x, sideLettersFor(t)) }
  })
  chartedAppointmentIds.value = new Set(rows.filter((a) => (a.visit_notes ?? []).length > 0).map((a) => a.id))
  const patientIds = [...new Set(appointments.value.map((a) => a.patient_id).filter(Boolean))]
  loadRenewals(patientIds)
  loadLastListings(patientIds, rangeStart)

  // Keep the selection pointed at the fresh row (not the stale pre-reload
  // object) so the charting pane's header/status reflect what just changed.
  if (selectedAppointment.value) {
    selectedAppointment.value = appointments.value.find((a) => a.id === selectedAppointment.value!.id) ?? null
  }
  if (pendingOpenId.value) {
    const hit = appointments.value.find((a) => a.id === pendingOpenId.value)
    pendingOpenId.value = null
    if (hit) selectAppointment(hit)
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

// The listing under a visit that has none yet is the patient's last one --
// what was adjusted last time is what the practitioner checks first. Read
// after the list, like the renewals.
const lastListings = ref<Map<string, string>>(new Map())
async function loadLastListings(patientIds: string[], before: Date) {
  if (!patientIds.length) {
    lastListings.value = new Map()
    return
  }
  const { data } = await supabase
    .from('appointments')
    .select('patient_id, starts_at, visit_listings!inner(listings)')
    .in('patient_id', patientIds)
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .lt('starts_at', before.toISOString())
    .order('starts_at', { ascending: false })
    .limit(400)
  type Hit = { patient_id: string; visit_listings: { listings: Listings } | { listings: Listings }[] | null }
  const out = new Map<string, string>()
  for (const r of (data as unknown as Hit[] | null) ?? []) {
    if (out.has(r.patient_id)) continue
    const l = (Array.isArray(r.visit_listings) ? r.visit_listings[0]?.listings : r.visit_listings?.listings) ?? null
    const line = listingSummary(l, (x) => x, sideLettersFor(t))
    if (line) out.set(r.patient_id, line)
  }
  lastListings.value = out
}

// None of these needs another's answer, so they go out together rather than
// one round trip after the next.
onMounted(() => Promise.all([loadReferenceData(), loadRooms(), loadDay()]))
watch(() => store.currentClinicId, () => Promise.all([loadRooms(), loadDay()]))
// Wrapped: a watcher passes its new values as the first argument, which would
// read as `silent`.
watch([anchorDate, practitionerId], () => loadDay())
// After an edit on this page: same day, so keep it on screen.
const refreshDay = () => loadDay(true)

// Layout, and why: once a visit is open (canvas V3-C1) the day's list folds
// to a 64px strip of times, the patient -- flags, notes, type, plan -- takes
// a fixed 280px column beside the note (PractitionerPatientRail), and the
// patient's history a hideable one on the right (inside
// PractitionerMyDayPatientView). Before this the flags sat under the note,
// 1600px down at 1440x900, so the one thing that must not be missed
// mid-treatment was the one thing never on screen.
// Below lg there is no room for columns: the patient becomes a bar pinned
// over the note, the history goes under it, and the list a row of times.
const isLg = useMediaQuery('(min-width: 1024px)')
const listOpen = ref(false)
const listFolded = computed(() => !!selectedAppointment.value && !listOpen.value)

function patientName(a: AppointmentRow) {
  return fullNameOf(a.patients)
}
function roomOf(a: AppointmentRow) {
  return rooms.value.find((r) => r.id === a.room_id)?.name ?? null
}
/** "Ajuste · Sala 2", under the patient's name. */
function visitMetaOf(a: AppointmentRow) {
  return [a.appointment_types?.name ?? t('No type', 'Sin tipo'), roomOf(a)].filter(Boolean).join(' · ')
}

// --- The day, sorted into its places (utils/myDayBoard) ----------------------
const isToday = computed(() => toDateKey(anchorDate.value) === toDateKey(new Date()))
const board = computed(() => myDayBoard(appointments.value, { marksArrival: marksArrival.value, charted: chartedAppointmentIds.value }))
const dense = computed(() => myDayIsDense(appointments.value))
// "Ahora" is today's: on another day the list is the whole day, in order.
const nowVisit = computed(() => (isToday.value ? board.value.now : null))
const listRows = computed(() => {
  if (!isToday.value) return appointments.value
  // In a dense hour the "Ahora" visit keeps its line, marked as such.
  if (dense.value && board.value.now) return [...board.value.rest, board.value.now].sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  return board.value.rest
})
const waitingIds = computed(() => board.value.waiting.map((a) => a.id))
// Forms sent and not completed, by the calendar's rule (pendingFormsFlag), so
// both screens flag the same visits.
function formsPending(a: AppointmentRow) {
  return pendingFormsFlag(appointmentStage(a), a.starts_at, a.patients?.pending_forms)
}
const formsById = computed(() => Object.fromEntries(appointments.value.map((a) => [a.id, formsPending(a)])))
// This visit's own listing, else the patient's last one.
const listingById = computed(() => Object.fromEntries(appointments.value.map((a) => [a.id, a.listing || lastListings.value.get(a.patient_id) || ''])))
const canReadFlags = computed(() => can('visit_notes_access'))
const canAct = computed(() => !restricted('calendar_read_only'))

function selectAppointment(appointment: AppointmentRow) {
  selectedAppointment.value = appointment
  openedCompleted.value = appointment.status === 'completed'
  listOpen.value = false
  // The chart beside the list is the patient's record, as much as their own
  // page is.
  if (appointment.patient_id) logAccess('record_opened', appointment.patient_id)
}
// «Empezar visita» on one nobody has yet is «Atender»: it becomes theirs.
async function startVisit(a: AppointmentRow) {
  if (canAct.value && !a.practitioner_id) {
    const { row, error } = await attendVisit(supabase, a.id)
    if (!row && !error) {
      showToast(t('Somebody else is already seeing them.', 'Ya le está atendiendo otra persona.'), 'info')
      return void refreshDay()
    }
    if (row) Object.assign(a, { practitioner_id: row.practitioner_id, flow_with_practitioner_at: row.flow_with_practitioner_at })
  }
  selectAppointment(a)
}
function byId(id: string) {
  return appointments.value.find((a) => a.id === id) ?? null
}
function openById(id: string) {
  const a = byId(id)
  if (a) selectAppointment(a)
}
// From "Notas sin firmar": that visit's day, with the visit open.
function openUnsigned(v: { id: string; starts_at: string }) {
  pendingOpenId.value = v.id
  anchorDate.value = new Date(v.starts_at)
}
const unsignedRef = ref<{ reload: () => Promise<void> } | null>(null)
// A note written on a visit that was already completed is its signing (there
// is no button to press on it): the count in the header follows.
function onCharted() {
  void refreshDay()
  if (openedCompleted.value) void unsignedRef.value?.reload()
}

// "Terminar visita" (or "Firmar y completar" without billing): the note is
// signed and the visit completed (PractitionerMyDayPatientView.finish), and
// then the same appointment window the calendar opens comes up over the
// day's list, told when the note was signed (`signedNoteAt`), to charge,
// renew the plan and book the next visit. When it closes, a line says what
// was done -- read back from the visit, not assumed from the clicks. No
// Undo: a factura, once issued, is append-only.
// A read-only calendar signs without completing, and the view has already
// said so; there is nothing to charge or book from here then.
const { showToast } = useToast()
const patientViewRef = ref<{ finish: () => Promise<void>; signing: boolean; readOnlyCalendar: boolean } | null>(null)
const finishLabel = computed(() => {
  const v = patientViewRef.value
  if (v?.signing) return t('Signing…', 'Firmando…')
  if (v?.readOnlyCalendar) return t('Sign note', 'Firmar nota')
  return can('billing_access') ? t('Finish visit', 'Terminar visita') : t('Sign & complete', 'Firmar y completar')
})
const finishing = ref<{ appointment: AppointmentRow; signedAt: string } | null>(null)
// A visit already completed when it was opened (signed earlier, or charged at
// the desk) is not finished again: pressing "Terminar visita" on it completed
// it a second time and brought the checkout back as if it were new. It says
// it is done, and "Ver la cita" opens its window with nothing signed. The note
// stays editable exactly as before (it saves itself). Read when it is opened,
// not live: one completed by its own "Terminar visita" whose note then failed
// to save keeps the button, to sign again.
const openedCompleted = ref(false)
async function closeFinishedVisit(completed: boolean) {
  const a = selectedAppointment.value
  if (!a) return
  selectedAppointment.value = null
  listOpen.value = false
  void unsignedRef.value?.reload()
  // Below lg the page itself scrolls, and the note was long: start the list
  // from its top rather than wherever the sign button was.
  if (!isLg.value) window.scrollTo({ top: 0 })
  if (!completed) return
  finishing.value = { appointment: a, signedAt: new Date().toISOString() }
  await openEditModal(a)
  // The window could not load: the visit is done all the same, and says so.
  if (!panelInputs.value || panelInputs.value.appointment.id !== a.id) {
    finishing.value = null
    toastFinished(a, null, null)
  }
}

/** "<Nombre>: firmada, cobrada con bono y reservada lun 4 ene · 10:00", or "visita completada". */
function toastFinished(a: AppointmentRow, payment: AppointmentPanelInputs['payment'] | null, next: string | null) {
  const name = privacyMode.value ? '' : patientName(a)
  const charged = payment?.kind === 'bono' ? t('charged with a bono', 'cobrada con bono') : payment?.kind === 'settled' ? t('charged', 'cobrada') : ''
  const booked = next ? t(`booked ${next}`, `reservada ${next}`) : ''
  if (!charged && !booked) {
    showToast(name ? t(`${name}: visit completed`, `${name}: visita completada`) : t('Visit completed', 'Visita completada'), 'success')
    return
  }
  const parts = [t('signed', 'firmada'), charged, booked].filter(Boolean)
  const line = new Intl.ListFormat(uiLocaleTag(preference.value), { type: 'conjunction' }).format(parts)
  showToast(name ? `${name}: ${line}` : line.charAt(0).toUpperCase() + line.slice(1), 'success', 6000)
}

// The window closed. After finishing a visit: what it charged (the visit's
// payment, read again) and the next visit booked since it was signed.
async function onDialogClose() {
  panelInputs.value = null
  const f = finishing.value
  finishing.value = null
  if (!f) return
  const [inputs, { data: nextRows }] = await Promise.all([
    loadPanel(f.appointment.id).catch(() => null),
    supabase
      .from('appointments')
      .select('starts_at')
      .eq('patient_id', f.appointment.patient_id)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('starts_at', f.appointment.starts_at)
      .gte('created_at', f.signedAt)
      .order('starts_at')
      .limit(1),
  ])
  const next = (nextRows as { starts_at: string }[] | null)?.[0]?.starts_at ?? null
  const nextLabel = next ? `${new Date(next).toLocaleDateString(uiLocaleTag(preference.value), { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')} · ${clockTime(next)}` : null
  toastFinished(f.appointment, inputs?.payment ?? null, nextLabel)
  await refreshDay()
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
function detailsById(id: string) {
  const a = byId(id)
  if (a) void openEditModal(a)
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

// Each booked visit's no-show risk, on its row.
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
function arrivedById(id: string) {
  const a = byId(id)
  if (a) void toggleCheckedIn(a)
}


// In the staff member's language, not the browser's: the server renders it
// too, and with `undefined` the two disagreed ("Thursday, Nov 5" against
// "Thursday 5 Nov"), which Vue reported as a hydration mismatch on every load.
const dayLabel = computed(() => anchorDate.value.toLocaleDateString(uiLocaleTag(preference.value), { weekday: 'long', day: 'numeric', month: 'long' }))
const clockFor = computed(() => (store.accountId && store.teamMember ? { accountId: store.accountId, teamMemberId: store.teamMember.id, timeZone: accountTimeZone.value } : null))
// The appointment panel loads when first opened (Lazy*), and is fetched
// while the browser is idle once the page is up, so opening one does not wait.
onMounted(() => warmChunks(() => [
  import('~/components/calendar/CheckoutDialog.vue'),
]))
</script>

<template>
  <!-- Below lg the page scrolls as one, header included. From lg each column
  scrolls on its own instead. -->
  <div class="flex h-full flex-col overflow-y-auto bg-surface lg:overflow-hidden">
    <PractitionerMyDayHeader
      v-model:practitioner-id="practitionerId"
      :day-label="dayLabel"
      :can-see-all="canSeeAll"
      :reference-loaded="referenceLoaded"
      :team-members="teamMembers"
      :clock="clockFor"
      :visit-open="!!selectedAppointment"
      @prev="anchorDate = addDays(anchorDate, -1)"
      @today="anchorDate = new Date()"
      @next="anchorDate = addDays(anchorDate, 1)"
    >
      <PractitionerUnsignedNotes ref="unsignedRef" :clinic-id="store.currentClinicId" :practitioner-id="practitionerId || null" :privacy-mode="privacyMode" @open="openUnsigned" />
      <template #visit>
        <NuxtLink
          v-if="selectedAppointment"
          :to="`/patients/${selectedAppointment.patient_id}`"
          target="_blank"
          class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle touch:h-11 touch:w-11"
          :title="t('Open the record', 'Ver ficha')"
          :aria-label="t(`Open the patient's record`, 'Ver ficha del paciente')"
          data-cy="rail-profile"
        >
          <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 14c.6-2.6 2.7-4.25 5.25-4.25s4.65 1.65 5.25 4.25" stroke-linecap="round" /></svg>
        </NuxtLink>
        <NuxtLink
          v-if="selectedAppointment && videoVisit.online.value && selectedAppointment.status === 'booked'"
          :to="videoVisit.href.value"
          class="inline-flex h-10 items-center gap-2 rounded-[10px] border border-line-control bg-surface px-4 text-[14px] text-ink-900 hover:bg-surface-subtle touch:h-11"
          data-cy="myday-video"
        >
          <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.5" /><path d="M10.5 7l4-2.5v7l-4-2.5" stroke-linejoin="round" /></svg>
          {{ t('Video call', 'Videoconsulta') }}
        </NuxtLink>
        <template v-if="selectedAppointment && openedCompleted && selectedAppointment.status === 'completed'">
          <span class="inline-flex items-center gap-1.5 px-1 text-[13px] text-ink-muted" data-cy="myday-visit-completed">
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
            {{ t('Visit completed', 'Visita completada') }}
          </span>
          <button
            type="button"
            class="inline-flex h-10 items-center rounded-[10px] border border-line-control bg-surface px-4 text-[14px] text-ink-700 hover:bg-surface-subtle disabled:opacity-60 touch:h-11"
            :disabled="openingPanelId === selectedAppointment.id"
            data-cy="myday-view-appointment"
            @click="openEditModal(selectedAppointment)"
          >{{ openingPanelId === selectedAppointment.id ? t('Opening…', 'Abriendo…') : t('View the appointment', 'Ver la cita') }}</button>
        </template>
        <button
          v-else
          type="button"
          class="inline-flex h-10 items-center rounded-[10px] bg-brand px-[18px] text-[14px] text-brand-on hover:bg-brand-hover disabled:opacity-60 touch:h-11"
          :disabled="patientViewRef?.signing"
          data-cy="myday-sign"
          @click="patientViewRef?.finish()"
        >{{ finishLabel }}</button>
      </template>
    </PractitionerMyDayHeader>

    <!-- A visit open: the day folded to a strip of times, the patient, the
    note and the history. -->
    <div v-if="selectedAppointment" class="flex-1 bg-surface lg:flex lg:min-h-0 lg:overflow-hidden">
      <nav
        class="shrink-0 border-b border-line bg-surface lg:overflow-y-auto lg:border-b-0 lg:border-r"
        :class="listFolded ? 'lg:w-16' : 'lg:w-[372px]'"
        :aria-label="t(`The day's visits`, 'Visitas del día')"
        data-cy="myday-worklist"
        :data-folded="listFolded"
      >
        <!-- Folded: the times only -- done grey, missed struck through, this one marked. -->
        <div v-if="listFolded" class="flex items-center gap-0.5 overflow-x-auto px-2 py-2 lg:flex-col lg:overflow-x-visible lg:px-0 lg:py-3">
          <button
            type="button"
            class="flex h-9 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle lg:mb-1.5 touch:h-11"
            :title="t('Show the whole day', 'Ver el día entero')"
            :aria-label="t('Show the whole day', 'Ver el día entero')"
            data-cy="myday-list-open"
            @click="listOpen = true"
          >
            <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke-linecap="round" /></svg>
          </button>
          <button
            v-for="a in appointments"
            :key="a.id"
            type="button"
            class="flex w-12 shrink-0 justify-center rounded-ctl py-2 text-[11.5px] tabular-nums touch:py-3"
            :class="[
              selectedAppointment?.id === a.id ? 'bg-surface-subtle font-semibold text-ink-900' : a.status === 'completed' || a.status === 'no_show' ? 'text-ink-faint hover:bg-surface-subtle' : 'text-ink-muted2 hover:bg-surface-subtle',
              { 'line-through': a.status === 'no_show' },
            ]"
            :aria-current="selectedAppointment?.id === a.id || undefined"
            :aria-label="`${clockTime(a.starts_at)} ${privacyMode ? '' : patientName(a)}`"
            :title="privacyMode ? clockTime(a.starts_at) : `${clockTime(a.starts_at)} · ${patientName(a)}`"
            :data-state="a.status"
            data-cy="myday-strip-visit"
            @click="selectAppointment(a)"
          >{{ clockTime(a.starts_at) }}</button>
        </div>

        <!-- The whole day, beside the open visit: one line each. -->
        <ul v-else class="bg-surface px-2 py-2">
          <PractitionerMyDayRow
            v-for="a in appointments"
            :key="a.id"
            :visit="a"
            dense
            :marks-arrival="marksArrival && isToday"
            :listing="clinicType.on('listings') ? (listingById[a.id] ?? '') : ''"
            :forms-pending="formsById[a.id] ?? 0"
            :renewal="renewalPatients.has(a.patient_id)"
            :privacy-mode="privacyMode"
            :can-read-flags="canReadFlags"
            :can-act="canAct"
            :selected="selectedAppointment?.id === a.id"
            :opening="openingPanelId === a.id"
            @open="selectAppointment(a)"
            @details="openEditModal(a)"
            @arrived="toggleCheckedIn(a)"
          />
        </ul>
      </nav>

      <!-- The patient, in a column of its own beside the note (from lg). -->
      <aside v-if="isLg" class="w-[280px] shrink-0 overflow-y-auto border-r border-line bg-surface" :aria-label="t('Patient', 'Paciente')" data-cy="myday-rail">
        <PractitionerPatientRail
          :key="selectedAppointment.id"
          :patient-id="selectedAppointment.patient_id"
          :appointment-id="selectedAppointment.id"
          :starts-at="selectedAppointment.starts_at"
          :status="selectedAppointment.status"
          :visit-meta="visitMetaOf(selectedAppointment)"
          :appointment-note="selectedAppointment.note"
        />
      </aside>

      <main class="min-w-0 flex-1 lg:overflow-hidden">
        <!-- :key forces a full teardown/recreate on every patient switch --
        without it, Vue patches the same instance (and everything it
        mounts: ExamAutofill, the history, the listings) with new props
        instead of remounting, leaving stale component-local state (a
        previous patient's noteId, an in-flight upload's captured patientId)
        to silently attach the next patient's write to the last one's
        record. See ExamAutofill.vue and FilesTab.vue for the matching
        defense-in-depth fixes; this key is what makes those the belt to
        this component's suspenders, not the only guard. -->
        <PractitionerMyDayPatientView
          :key="selectedAppointment.id"
          ref="patientViewRef"
          :appointment="selectedAppointment"
          :rooms="rooms"
          :visit-meta="visitMetaOf(selectedAppointment)"
          :appointment-note="selectedAppointment.note"
          :patient-name="privacyMode ? '' : patientName(selectedAppointment)"
          :pinned-patient="!isLg"
          @charted="onCharted"
          @done="closeFinishedVisit"
        />
      </main>
    </div>

    <!-- Nobody open: the day in one centred column, what it still needs beside it. -->
    <div v-else class="flex-1 lg:flex lg:min-h-0 lg:overflow-hidden">
      <main class="min-w-0 flex-1 lg:overflow-y-auto">
        <div
          class="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-6 sm:px-6 lg:py-10"
          :aria-label="t(`The day's visits`, 'Visitas del día')"
          data-cy="myday-worklist"
          data-folded="false"
        >
          <template v-if="loading">
            <div class="rounded-[14px] bg-surface-subtle px-8 py-7" aria-busy="true">
              <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
              <UiSkeleton class="mt-3 h-8 w-72 max-w-full rounded-ctlSm" />
              <UiSkeleton class="mt-3 h-3.5 w-56 max-w-full rounded-ctlSm" />
              <UiSkeleton class="mt-6 h-11 w-40 rounded-ctl" />
            </div>
            <div class="space-y-3">
              <UiSkeleton v-for="i in 4" :key="i" class="h-12 w-full rounded-ctl" />
            </div>
          </template>

          <template v-else>
            <PractitionerMyDayNowCard
              v-if="nowVisit"
              :key="nowVisit.id"
              :visit="nowVisit"
              :waiting="board.waiting"
              :marks-arrival="marksArrival"
              :room-name="roomOf(nowVisit)"
              :forms-pending="formsById[nowVisit.id] ?? 0"
              :renewal="renewalPatients.has(nowVisit.patient_id)"
              :privacy-mode="privacyMode"
              :can-read-flags="canReadFlags"
              :can-act="canAct"
              :opening="openingPanelId === nowVisit.id"
              @start="startVisit(nowVisit!)"
              @details="openEditModal(nowVisit!)"
              @no-show="openEditModal(nowVisit!)"
              @open="(w) => openById(w.id)"
            />

            <p v-if="appointments.length === 0" class="py-10 text-center text-[14px] text-ink-muted2" data-cy="myday-empty">{{ t('No appointments for this day.', 'No hay citas para este día.') }}</p>
            <p v-else-if="isToday && !nowVisit && board.rest.length === 0" class="flex items-center gap-2 text-[14px] text-ink-600" data-cy="myday-all-seen">
              <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
              {{ t("Everyone on today's list has been seen.", 'Ya has visto a todos los de hoy.') }}
            </p>

            <PractitionerMyDayList
              v-if="appointments.length"
              :before="isToday ? board.before : []"
              :rows="listRows"
              :is-today="isToday"
              :dense="dense"
              :marks-arrival="marksArrival && isToday"
              :now-id="nowVisit?.id ?? null"
              :waiting-ids="waitingIds"
              :listings="clinicType.on('listings') ? listingById : {}"
              :forms="formsById"
              :risks="riskByPatient"
              :renewals="renewalPatients"
              :privacy-mode="privacyMode"
              :can-read-flags="canReadFlags"
              :can-act="canAct"
              :opening-id="openingPanelId"
              @open="openById"
              @details="detailsById"
              @arrived="arrivedById"
            />
          </template>
        </div>
      </main>

      <!-- What the day still needs. Below lg it stacks under the list. -->
      <aside
        class="flex flex-col gap-9 border-t border-line px-4 py-8 sm:px-8 lg:w-[360px] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-t-0 lg:py-10"
        :aria-label="t('Still to do', 'Pendiente')"
      >
        <PractitionerMyDaySummary
          v-if="!loading && appointments.length"
          :total="board.total"
          :done="board.done"
          :no-show="board.noShow"
          :in-room="board.waiting.length"
          :to-come="board.toCome"
          :marks-arrival="marksArrival"
        />
        <!-- Who has not confirmed between now and tomorrow night, riskiest
        first. Not about the day shown. -->
        <PractitionerNeedsConfirming
          :clinic-id="store.currentClinicId"
          :practitioner-id="practitionerId || null"
          :can-see-all="canSeeAll"
          :privacy-mode="privacyMode"
          plain
          @message="(id) => navigateTo(`/inbox?open=${encodeURIComponent(id)}`)"
        />
        <!-- What automations asked this person (or their role) to do. -->
        <PractitionerMyDayTasks :privacy-mode="privacyMode" />
        <PractitionerLowStock v-if="store.isOwner" to="/settings/products" plain />
      </aside>
    </div>

    <!-- The e2e suite pins the side panel (clickOpensPanel), as on the calendar. -->
    <LazyCalendarAppointmentPanel
      v-if="panelInputs && sidePanelPinned && !finishing"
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
      @close="onDialogClose"
      @changed="onPanelChanged"
      @book-next="navigateTo({ path: '/calendar', query: { patient: panelInputs!.appointment.patient_id } })"
    />
    <!-- The same window the calendar opens (canvas G1-G3), on La cita: what
         the side panel showed here. Moving a visit is the calendar's, so its
         Mover opens that visit there. After "Terminar visita" it is always
         this window, told when the note was signed. -->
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
      :initial-tab="finishing ? 'salida' : 'cita'"
      :signed-note-at="finishing && finishing.appointment.id === panelInputs.appointment.id ? finishing.signedAt : null"
      :no-billing="!can('billing_access')"
      :owes-cents="panelInputs.view.owesCents"
      :stage="panelInputs.view.stage"
      :flow-steps="clinicCal.settings.value.flowSteps"
      :day-start-hour="8"
      :day-end-hour="21"
      :step-min="15"
      :windows-for="windowsFor"
      :read-only="restricted('calendar_read_only')"
      @close="onDialogClose"
      @changed="onPanelChanged"
      @reschedule="(id: string) => navigateTo({ path: '/calendar', query: { appointment: id } })"
      @book-on-calendar="navigateTo({ path: '/calendar', query: { patient: panelInputs!.appointment.patient_id } })"
    />
  </div>
</template>
