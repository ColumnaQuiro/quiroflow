<script setup lang="ts">
import { salidaLeadsWith, type AppointmentStage } from '../../utils/appointmentStage'
import { formatTime } from '../../utils/billing'
import { formatMoney } from '../../utils/money'
import { carePlanCadenceLabel, carePlanGapDays, type PlanCadence } from '../../utils/carePlanCadence'
import { nextVisitInLabel } from '../../utils/planRenewal'
import { carePlanTemplateSummary } from '../../utils/carePlanTemplates'
import type { PlanNextChoice } from '../../composables/usePlanRenewal'
import { markerForVisit, visitMarkerLabel, type CarePlanVisitMarker } from '../../utils/carePlanVisitMarkers'
import { checkoutDayTimes, checkoutDayTimesAny, findFreeSlots, firstClash, fitsWorkingWindows, type Busy } from '../../utils/freeSlots'
import type { VisitPayment } from '../../utils/visitPayment'
import { effectiveDuration, type AppointmentTypeOverride } from '../../utils/appointmentOverrides'
import { everyRoomTaken, nextVisitRoom, type NextVisitRoomChoice, type RoomBusyRow } from '../../utils/nextVisitRoom'
import type { BlockView } from './AppointmentBlock.vue'
import type { PanelActivityRow, PanelAppointment } from './AppointmentPanel.vue'

/** What the "La cita" tab draws: the calendar's own panel props for this visit. */
export interface CheckoutPanelProps {
  appointment: PanelAppointment
  view: BlockView
  payment: VisitPayment
  priceCents: number
  rooms: { id: string; name: string }[]
  appointmentTypes: { id: string; name: string; duration_minutes: number; color: string }[]
  teamMembers: { id: string; full_name: string; business_hours?: unknown }[]
  overrides: AppointmentTypeOverride[]
  /** The visit's audit trail when the caller already has it (Mi día's loader). */
  activity?: PanelActivityRow[]
}

// The visit's window: everything about one visit in ONE view, no tabs (canvas
// "Popup de la cita en una sola vista", option A, approved 3 Dec 2026). Under
// the header, one line of history: what happened to the visit, where it stands
// and the steps still to come, with "Ver todo" for who did what. Then:
//
//   La cita        its facts and their edit, flags, notes and the forms still
//                  to fill in (AppointmentPanel in column mode, CheckoutPending)
//   Cobro          how this visit is paid, the same before, during and after it
//                  (VisitCheckout); the detailed charge -- a split payment, a
//                  changed price (AppointmentBillingTab) -- opens in this
//                  column; a bono running out is renewed here too
//   Próxima cita   the care plan, the next visit's type (this one's by
//                  default) and a week of the practitioner's free times.
//                  Nothing is ticked until the desk picks a time.
//
// The footer's one button, "Procesar", does what is ticked in one press --
// charge as chosen in Cobro, start what comes after a plan that ends here,
// book the time ticked -- where the panel took five: open, check in,
// process, book next, book. Nothing ticked, it only charges. What it is about
// to do is its tooltip ("Cobrar con bono y reservar lun 7 · 11:20"); with
// nothing at all to do it reads "Listo" and closes. (Mi Día revamp, 6 Dec
// 2026: one button, "Solo cobrar" gone -- an unticked time already meant
// "only charge".) The one step before it, the arrival, is the clinic's choice
// (accounts.calendar_flow_steps, «Marcar la llegada»): drawn only where the
// clinic marks it, a press to mark, and never needed -- charging is what says
// the patient came (utils/completeVisit). Where the clinic checks patients in
// and this one has not been, the main button is "Marcar llegada" instead and
// "Procesar" sits beside it (salidaLeadsWith).
//
// The header carries the visit's tools as icons (Ficha, its history, the
// certificate of attendance, more actions, close) and the footer's left the
// ones that end it another way (no-show, move, cancel, delete). When the care
// plan ends with this visit, "Próxima cita" asks what comes next --
// maintenance, a new plan from the clinic's templates, or discharge
// (usePlanRenewal, as the staff app's review card) -- and the times it offers
// follow that cadence. Maintenance is chosen to start with only after Mi Día's
// "Terminar visita" (`signedNoteAt`); anywhere else nothing is, so the button
// leaves the plan alone unless someone picks.
//
// Every visit opens here, and the desk works in this window: cancelling the
// visit (CancelStep: the fee and the waitlist questions) replaces it, with a
// way back. Never a side panel.

/**
 * A next visit's time ticked in the window, where a calendar pick put it, and
 * who with: the practitioner of the tab it was ticked in (canvas "Profesional
 * de la próxima cita", B, 14 Dec 2026). Absent, this visit's practitioner.
 */
export interface NextPick { at: string; roomId: string | null; clinicId?: string | null; practitionerId?: string | null }

export interface CheckoutAppointment {
  id: string
  patient_id: string
  /** Its clinic; the calendar can show several at once («Todas las clínicas»). */
  clinic_id?: string | null
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  /** The retired "En consulta" step's time, on visits marked before 6 Dec 2026. */
  flow_with_practitioner_at?: string | null
  /** «Atender» is what put the practitioner on it («Sala abierta»). */
  practitioner_by_flow?: boolean | null
  /** The retired "Pasa a cobro" step's time, on visits marked before 6 Dec 2026. */
  flow_checkout_at?: string | null
  room_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  patients?: { first_name: string | null; last_name: string | null; sticky_note?: string | null; photo_storage_path?: string | null } | null
  appointment_types?: { name: string | null; default_price_cents?: number | null } | null
  team_members?: { full_name: string | null } | null
}

const props = defineProps<{
  appointment: CheckoutAppointment
  /** The patient's whole unpaid balance (patient_live_balances). */
  owesCents: number
  /** Where the visit is (utils/appointmentStage), as the grid draws it. */
  stage: AppointmentStage
  /** Whether this clinic marks the arrival (accounts.calendar_flow_steps has 'arrived'). */
  flowSteps: readonly string[]
  /** The calendar's visible hours and slot size, for proposing the next visit. */
  dayStartHour: number
  dayEndHour: number
  stepMin: number
  /**
   * When the visit's practitioner works on a day: null when no hours are
   * configured anywhere (the visible hours above stand in), [] for a day off.
   * Every time proposed for the next visit fits inside these.
   */
  windowsFor: (day: Date, practitionerId?: string | null) => [string, string][] | null
  readOnly?: boolean
  /** The rest of the visit, as the "La cita" column. Absent, that column has the forms only. */
  panel?: CheckoutPanelProps | null
  /** 'cobro' (the flow tracker's "Cobrar") opens the detailed charge in the Cobro column; the others are what every visit opens on. */
  initialTab?: 'salida' | 'cita' | 'cobro'
  /** Without billing_access there is no Cobro column. A negative on purpose:
   *  an absent boolean prop reads as false, so callers that pass nothing bill. */
  noBilling?: boolean
  /**
   * The next visits' times, picked on the calendar itself ("Elegir en el
   * calendario"): the window reopens with them ticked -- the ones ticked
   * before it closed and the one just picked -- so its one button books them
   * all, after charging, as with times picked from the week below. Each in
   * the room (and clinic) it was picked in.
   */
  initialPicks?: NextPick[] | null
  /**
   * When the practitioner's note for this visit was signed: Mi Día's
   * "Terminar visita" signs it and opens this window, which says so in its
   * status line ("Nota firmada · 10:21"). Absent everywhere else.
   */
  signedNoteAt?: string | null
}>()
const emit = defineEmits<{
  close: []
  /** Something was written: the calendar reloads. */
  changed: []
  /** Move a visit -- this one, or one of their future ones -- in the calendar's reschedule mode. */
  reschedule: [appointmentId: string]
  /**
   * "Elegir en el calendario": the week of free times is the quick case, but
   * the desk often wants the whole diary -- other practitioners, the day as it
   * really is -- to pick from. The host closes this window, lets the desk click
   * a slot on the calendar itself, and reopens it with that time as
   * `initialPick`. Never a side panel: this window is where the visit is
   * charged and the next one booked. It carries the times already ticked,
   * so the window comes back with those and the new one (several next
   * visits can be booked at once).
   */
  'book-on-calendar': [picks: NextPick[], practitionerId: string | null]
}>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { fire } = useAutomations()
const { formatWeekdayDate, formatShortDate } = useDates()
const { can } = usePermission()

const a = computed(() => props.appointment)
// An online visit opens its videoconsulta from here (pages/videoconsulta).
const videoVisit = useVideoVisit(() => props.appointment?.id)
const patientName = computed(() => fullNameOf(a.value.patients))
const durationMin = computed(() => Math.max(5, Math.round((new Date(a.value.ends_at).getTime() - new Date(a.value.starts_at).getTime()) / 60000)))

function sameDay(x: Date, y: Date) {
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}
function slotDay(d: Date) {
  return formatWeekdayDate(d).split(' ').slice(0, 2).join(' ')
}

// ---- Header -------------------------------------------------------------
const roomName = ref<string | null>(null)
// "Seguimiento hoy 11:25 · Sala 1 · Dra. Torres · visita 14 de 24"
const subtitleWhen = computed(() => {
  const start = new Date(a.value.starts_at)
  return `${a.value.appointment_types?.name ?? t('Appointment', 'Cita')} ${sameDay(start, new Date()) ? t('today', 'hoy') : slotDay(start)}`
})
const subtitleWhere = computed(() => [roomName.value, a.value.team_members?.full_name].filter(Boolean) as string[])

// ---- The clinic's step: the arrival ---------------------------------------
// Marked here, it holds until the calendar reloads, so the pill shows its
// time at once. A visit marked under the retired steps ("En consulta",
// "Pasa a cobro") without its arrival counts as in at the first of them.
type FlowStep = 'arrived'
const markedNow = ref<Partial<Record<FlowStep, string>>>({})
function markedAt(step: FlowStep): string | null {
  return markedNow.value[step] ?? a.value.checked_in_at ?? a.value.flow_with_practitioner_at ?? a.value.flow_checkout_at ?? null
}
const steps = computed(() => (props.flowSteps.includes('arrived') ? [{ key: 'arrived' as const, label: t('Arrived', 'Llegó'), at: markedAt('arrived') }] : []))
const isToday = computed(() => sameDay(new Date(a.value.starts_at), new Date()))
// Marking is for a visit today that is still open: done or missed, there is
// nothing left to mark, and another day's would be a time that never happened.
const canMark = computed(() => !props.readOnly && isToday.value && !charged.value && ['pending', 'online', 'resched', 'confirmed', 'arrived'].includes(props.stage))
const leadsWithCheckin = computed(() => !markedAt('arrived') && !charged.value && salidaLeadsWith(props.stage, props.flowSteps, a.value.starts_at, a.value.ends_at) === 'checkin')

async function mark(step: FlowStep): Promise<boolean> {
  if (!canMark.value || markedAt(step)) return false
  const at = new Date().toISOString()
  const { data, error: err } = await supabase
    .from('appointments')
    .update({ checked_in_at: at })
    .eq('id', a.value.id)
    .is('checked_in_at', null)
    .select('id')
  if (err) {
    error.value = err.message
    return false
  }
  // No row: someone marked it first. The reload shows their time; the
  // automations already ran for them.
  if (data?.length) {
    markedNow.value = { ...markedNow.value, [step]: at }
    if (step === 'arrived') fire('appointment.checked_in', { patientId: a.value.patient_id, appointmentId: a.value.id })
  }
  emit('changed')
  return true
}
const marking = ref(false)
async function markStep(step: FlowStep) {
  if (marking.value) return
  marking.value = true
  error.value = ''
  try {
    await mark(step)
  } finally {
    marking.value = false
  }
}
/** The desk's "Marcar llegada": the patient is in, and the salida closes until they come out. */
async function checkIn() {
  if (busy.value) return
  marking.value = true
  error.value = ''
  try {
    if (await mark('arrived')) emit('close')
  } finally {
    marking.value = false
  }
}

// ---- Cobro -------------------------------------------------------------
const checkout = ref<{
  ready: boolean
  process: () => Promise<boolean>
  offered: boolean
  canProcess: boolean
  summary: string
  paidAhead: boolean
  finishable: boolean
  finish: () => Promise<boolean>
  busy: boolean
  blocked: boolean
} | null>(null)
const checkoutOffered = ref(false)
const recharging = ref(false)
const charged = ref(false)
const pending = ref<{ renewal: { name: string } | null; sellRenewal: () => Promise<boolean>; busy: boolean } | null>(null)

// ---- Próxima cita ------------------------------------------------------
const ONE_OFF_STAGES = ['first_visit', 'first_visit_offer', 'report']
interface Plan extends PlanCadence {
  id: string
  name: string
  total_visits: number | null
  started_at: string
  visit_markers: CarePlanVisitMarker[] | null
  next_phases: unknown
}
const plan = ref<Plan | null>(null)
/** This visit's number on the plan (as care_plan_marked_visits counts), 0 when it is not on it. */
const visitNumber = ref(0)
const nextMarker = ref<{ visit: number; label: string } | null>(null)
const carryType = ref(false)
const futures = ref<{ id: string; starts_at: string; ends_at: string; appointment_types: { name: string | null; color: string | null } | null; team_members: { full_name: string | null } | null }[]>([])
const slotsLoading = ref(true)
/** The plan's proposed day and time, drawn dashed when another is picked. */
const target = ref<Date | null>(null)
// Several can be ticked at once -- the next visits of a plan booked in one go,
// as the staff app does (8 Dec 2026) -- each booked by the one button.
const picked = ref<Date[]>([])
const booked = ref<Date[]>([])
// Where a time picked on the calendar was picked: its room and clinic.
const pickedPlaces = new Map<number, NextPick>()
for (const p of props.initialPicks ?? []) pickedPlaces.set(new Date(p.at).getTime(), p)
// Who each ticked time is with, by its time: the tab's practitioner, or under
// «Cualquiera» whoever is free then (this visit's own first).
const pickedWho = ref<Record<number, string | null>>(Object.fromEntries((props.initialPicks ?? []).map((p) => [new Date(p.at).getTime(), p.practitionerId === undefined ? props.appointment.practitioner_id : p.practitionerId])))
const whoOf = (d: Date) => (d.getTime() in pickedWho.value ? pickedWho.value[d.getTime()]! : a.value.practitioner_id)
const isPicked = (d: Date, who?: string | null) => picked.value.some((p) => p.getTime() === d.getTime() && (who === undefined || whoOf(p) === who))

// ---- Who the next visit is with -------------------------------------------
// Tabs, one per practitioner at this clinic with this visit's first, then
// «Cualquiera»: everyone's free times together, each with the initials of who
// has it. Opens on this visit's practitioner -- the patient's usual one.
const ANY = 'any'
const whoOptions = computed(() => {
  const own = a.value.practitioner_id
  const team = (props.panel?.teamMembers ?? []).filter((m) => !!m.id)
  return [...team.filter((m) => m.id === own), ...team.filter((m) => m.id !== own)].map((m) => ({ id: m.id, name: m.full_name }))
})
// «Sala abierta»: a next visit seen by whoever is on duty goes with nobody,
// in a first tab of its own; asking for somebody is still one tab away.
const DUTY = 'duty'
const onDuty = useOnDuty(supabase, () => store.accountId)
const visitClinicId = computed(() => a.value.clinic_id ?? store.currentClinicId ?? null)
const showWho = computed(() => whoOptions.value.length > 1 || nextOnDuty.value)
const whoTabs = computed(() => [...(nextOnDuty.value ? [{ id: DUTY, name: t('On duty', 'De turno') }] : []), ...whoOptions.value, { id: ANY, name: t('Anyone', 'Cualquiera') }])
// From the calendar, the tab the last time was picked with; else this visit's
// practitioner; with none, everyone.
const lastInitial = (props.initialPicks ?? [])[(props.initialPicks ?? []).length - 1]
const nextWho = ref<string>(lastInitial?.practitionerId ?? props.appointment.practitioner_id ?? ANY)
const nameOf = (id: string | null | undefined) => (id ? (whoOptions.value.find((m) => m.id === id)?.name ?? (id === a.value.practitioner_id ? (a.value.team_members?.full_name ?? '') : '')) : '')
function initialsOf(id: string) {
  return nameOf(id)
    .split(/\s+/)
    .filter((w) => w && !/^(dr|dra)\.?$/i.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}
// Confirmed to the patient, as a booking from the new-appointment panel is
// (NewAppointmentPanel's "Send WhatsApp confirmation", on by default).
const sendConfirmation = ref(true)

// The next visit's type, offered from the clinic's types (the panel's list,
// archived ones out). Its length is that type's for this practitioner; the
// same type as this visit keeps this visit's length, as booking it always has.
const nextTypeId = ref('')
const nextTypeTouched = ref(false)
const nextOnDuty = computed(() => onDuty.isDuty(visitClinicId.value, nextTypeId.value))
const nextTypes = computed(() => props.panel?.appointmentTypes ?? [])
const nextType = computed(() => nextTypes.value.find((x) => x.id === nextTypeId.value) ?? null)
const nextTypeName = computed(() => nextType.value?.name ?? (nextTypeId.value && nextTypeId.value === a.value.appointment_type_id ? (a.value.appointment_types?.name ?? '') : ''))
// The "Reserva una cita" automations the next visit would start, named under
// "Enviar confirmación" and held back with it (fire's `quiet`): the first time
// ticked, else a week from now, which is all the filters need of the time.
const bookedAutomations = useBookedAutomationsPreview(() => {
  const first = [...picked.value].sort((x, y) => x.getTime() - y.getTime())[0] ?? null
  return {
    patientId: a.value.patient_id,
    appointmentTypeId: nextTypeId.value || null,
    practitionerId: first ? whoOf(first) : a.value.practitioner_id,
    clinicId: a.value.clinic_id ?? null,
    startsAt: first ?? new Date(Date.now() + 7 * 86_400_000),
  }
})
const bookedAutomationList = computed(() => bookedAutomations.value.join(', '))
/** The next visit's length with this practitioner: their override of the type, if any. */
function durationFor(who: string | null): number {
  const type = nextType.value
  if (!type || (type.id === a.value.appointment_type_id && who === a.value.practitioner_id)) return durationMin.value
  return Math.max(5, effectiveDuration(type.duration_minutes, type.id, who ?? '', props.panel?.overrides ?? []))
}
const nextDurationMin = computed(() => durationFor(a.value.practitioner_id))
function chooseNextType(id: string) {
  nextTypeTouched.value = true
  nextTypeId.value = id
}

const planLabel = computed(() => (plan.value ? carePlanCadenceLabel(plan.value, t) : ''))
const hasNext = computed(() => futures.value.length > 0)

// The type's stage, the room, the plan, where this visit sits on it and the
// visits after it: read with everything else this window reads on opening
// (useAppointmentOpen), one request where there were five. A failed read
// leaves them empty, as each of the five did on its own.
const open = useAppointmentOpen()
// Closed, it forgets what it read: opened again, it shows what is true then.
onBeforeUnmount(() => open.forget(a.value.id))
onMounted(async () => {
  const typeId = a.value.appointment_type_id
  const data = await open.load(a.value.id).catch(() => null)
  carryType.value = !!typeId && !!data && !ONE_OFF_STAGES.includes(data.appointment?.stage ?? '')
  // The next visit is of this one's type unless the desk picks another; a
  // one-off (a first visit, a report) is not repeated, so it starts empty.
  if (!nextTypeTouched.value) nextTypeId.value = carryType.value ? (typeId ?? '') : ''
  plan.value = (data?.plan?.care_plan as unknown as Plan | null | undefined) ?? null
  futures.value = (data?.plan?.future ?? []) as typeof futures.value
  roomName.value = data?.appointment?.room_name ?? null
  await onDuty.ensure()
  await Promise.all([proposeSlots(), readPlanPosition(data?.plan?.visit_number ?? 0)])
})

/**
 * Where this visit sits on the plan: the Nth since it started that was not
 * cancelled, missed or deleted -- the rule care_plan_marked_visits numbers
 * visits by, counted by appointment_open -- and the next marked visit after
 * it ("Re-exam on visit 18").
 */
async function readPlanPosition(count: number) {
  const p = plan.value
  if (!p || new Date(p.started_at).getTime() > new Date(a.value.starts_at).getTime()) return
  visitNumber.value = count
  if (!visitNumber.value) return
  void readPlanEnding(p)
  const markers = Array.isArray(p.visit_markers) ? p.visit_markers : []
  const last = p.total_visits ?? visitNumber.value + 60
  for (let n = visitNumber.value + 1; n <= last; n++) {
    const m = markerForVisit(markers, n)
    if (!m) continue
    let typeName: string | null = null
    if (!m.label?.trim() && m.appointment_type_id) {
      const { data } = await supabase.from('appointment_types').select('name').eq('id', m.appointment_type_id).maybeSingle()
      typeName = (data as { name?: string } | null)?.name ?? null
    }
    nextMarker.value = { visit: n, label: visitMarkerLabel({ label: m.label, expected_type_name: typeName }, t) }
    return
  }
}

// ---- What comes after the plan --------------------------------------------
// The plan ends with this visit (its last numbered one, no phase queued
// after it): "Qué sigue" -- the clinic's maintenance, a new plan (one of the
// clinic's templates; the same plan again for a clinic with none), or
// discharge -- done by the one button, as the staff app's review card does it
// (usePlanRenewal). Maintenance is chosen to start with only when the window
// opens from Mi Día's "Terminar visita" (owner, 6 Dec 2026): the practitioner
// has just finished the visit and maintenance is the usual answer. Opened
// from the calendar nothing is chosen, so "Procesar" never starts a plan the
// desk did not pick. Picking the chosen one again unpicks it. The times below
// follow the chosen cadence (the plan's own while nothing is chosen), and
// discharge books none.
const planEditable = computed(() => !props.readOnly && can('patients_edit'))
const renewal = usePlanRenewal({
  patientId: () => a.value.patient_id,
  accountId: () => store.accountId ?? '',
  teamMemberId: () => store.teamMember?.id ?? null,
  editable: () => planEditable.value,
  canSellBono: () => can('billing_access'),
})
const planEndsHere = ref(false)
const planApplied = ref(false)
const planEditing = ref(false)
async function readPlanEnding(p: Plan) {
  if (!planEditable.value || !p.total_visits || visitNumber.value < p.total_visits) return
  if (Array.isArray(p.next_phases) && p.next_phases.length > 0) return
  await renewal.load({ always: true })
  // Enrolling in a paid membership is asked for, never assumed, in a window
  // whose one button also charges: unticked here (the review card ticks it).
  renewal.withMembership.value = false
  // The review card reads the latest plan by its start; this window by when
  // it was made. Only when both mean the same plan.
  planEndsHere.value = renewal.plan.value?.id === p.id
  if (planEndsHere.value && props.signedNoteAt && !props.readOnly) renewal.chooseNext('maintenance')
}
const planChoiceShown = computed(() => planEndsHere.value && renewal.loaded.value && !!renewal.plan.value && planEditable.value)
const planChoice = computed<PlanNextChoice | null>(() => (planChoiceShown.value ? renewal.nextChoice.value : null))
const discharging = computed(() => planChoice.value === 'discharge')
const PLAN_CHOICES = computed<{ key: PlanNextChoice; label: string }[]>(() => [
  { key: 'maintenance', label: renewal.maintenanceName.value },
  { key: 'new_plan', label: t('New care plan', 'Nuevo plan') },
  { key: 'discharge', label: t('Discharge', 'Alta') },
])
function choosePlan(c: PlanNextChoice) {
  if (props.readOnly || planApplied.value) return
  if (renewal.nextChoice.value === c) {
    renewal.chooseNext(null)
    planEditing.value = false
    return
  }
  renewal.chooseNext(c)
  if (c === 'discharge') {
    picked.value = []
    planEditing.value = false
  }
}
/** "Mantenimiento · en 4 semanas": the plan chosen and how far off its first visit is. */
const planNextLabel = computed(() => `${renewal.name.value.trim() || renewal.maintenanceName.value} · ${nextVisitInLabel(renewal.shape.value, t)}`)
/** A plan is chosen to follow this one (not discharge): its summary, editor and cadence take over. */
const planFollows = computed(() => !!planChoice.value && !discharging.value)
/** "Nuevo plan" with templates to choose from: the picker under the choices. */
const templatePicker = computed(() => planChoice.value === 'new_plan' && renewal.templates.value.length > 0)
/** Days from this visit to the proposed next one: the chosen plan's, else this plan's, else a week. */
const gapDays = computed(() => (planFollows.value ? carePlanGapDays(renewal.shape.value) : plan.value ? carePlanGapDays(plan.value) : 7))
// Proposed again when the cadence changes -- not for the first read, which
// proposes its own.
let proposedGap: number | null = null
watch(gapDays, (gap) => {
  if (proposedGap !== null && gap !== proposedGap) void proposeSlots()
})

// ---- The week of free times ---------------------------------------------
// Monday of the week on screen, and what is booked in it: for the
// practitioners on the tabs, and in every room of this visit's clinic.
const weekStart = ref<Date | null>(null)
type BusyRow = Busy & RoomBusyRow
const weekRows = ref<BusyRow[]>([])
const dutyWeek = useNextOnDuty({ supabase, clinicId: () => visitClinicId.value, typeId: () => (nextOnDuty.value ? nextTypeId.value : null), weekStart: () => weekStart.value })
watch(nextOnDuty, (duty) => {
  if (duty) nextWho.value = lastInitial?.practitionerId ?? DUTY
  else {
    if (nextWho.value === DUTY) nextWho.value = a.value.practitioner_id ?? ANY
    // Ticked with nobody: that was for the type on duty.
    pickedWho.value = Object.fromEntries(Object.entries(pickedWho.value).map(([at, who]) => [at, who ?? a.value.practitioner_id]))
  }
  if (!slotsLoading.value) void proposeSlots()
})
let weekRead = 0
// The rooms of this visit's clinic, in the calendar's order (by name, as
// online booking picks a free one). Each ticked time says which it goes in
// (canvas CtDChVYB…, «Sala de la próxima cita», B).
const clinicRooms = ref<{ id: string; name: string }[]>([])
// Read with the first diary read, once: the clinic's rooms, and the last four
// weeks here -- the room each practitioner usually takes.
let roomsAsked = false
const ROOM_HABIT_DAYS = 28
const roomIds = computed(() => clinicRooms.value.map((r) => r.id))
const roomNameOf = (id: string | null) => clinicRooms.value.find((r) => r.id === id)?.name ?? ''
/**
 * What is booked for this practitioner, and when no room is left: a time
 * with every room taken is not offered. It used to be this visit's room
 * that blocked a time, whoever the next visit was with.
 */
function busyOf(rows: BusyRow[], who: string | null): Busy[] {
  return [...rows.filter((r) => !!who && r.who === who), ...everyRoomTaken(roomIds.value, rows)]
}
// Everything read so far, for each ticked time's room: the room a
// practitioner works in that day, or uses most, from any week looked at.
const seenRows = new Map<string, BusyRow>()
const seenVersion = ref(0)
function remember(rows: BusyRow[]) {
  for (const r of rows) seenRows.set(`${r.start}|${r.end}|${r.who}|${r.room}`, r)
  seenVersion.value++
}

function mondayOf(d: Date): Date {
  const m = new Date(d)
  m.setHours(0, 0, 0, 0)
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7))
  return m
}
interface SlotRow { starts_at: string; ends_at: string; practitioner_id?: string | null; room_id: string | null }
interface SlotReads { rooms: { id: string; name: string }[] | null; habit: SlotRow[] | null; visits: SlotRow[] | null; closures: SlotRow[] | null }
const busyRow = (b: SlotRow): BusyRow => ({ start: new Date(b.starts_at).getTime(), end: new Date(b.ends_at).getTime(), who: b.practitioner_id ?? null, room: b.room_id })
/**
 * What is booked from `from` to `to`, for every practitioner on the tabs and in
 * every room, so changing tab reads nothing: their visits, and the rooms'
 * closures (a room closed for the afternoon is taken, whoever would see the
 * patient). The first read also brings the rooms and their last four weeks.
 * One request, checkout_slot_reads, where there were up to four.
 */
async function readBusy(from: Date, to: Date): Promise<BusyRow[]> {
  const clinicId = a.value.clinic_id ?? store.currentClinicId ?? null
  const ids = [...new Set([a.value.practitioner_id, ...whoOptions.value.map((m) => m.id)].filter((x): x is string => !!x))]
  // The clinic's rooms are added by the function; these are any it would not know.
  const rooms = [...new Set([...roomIds.value, a.value.room_id].filter((x): x is string => !!x))]
  const withRooms = !roomsAsked
  if (!withRooms && !ids.length && !rooms.length) return []
  roomsAsked = true
  const { data, error } = await supabase.rpc('checkout_slot_reads' as never, {
    p_clinic_id: clinicId,
    p_practitioner_ids: ids,
    p_room_ids: rooms,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
    p_habit_since: withRooms && clinicId ? new Date(Date.now() - ROOM_HABIT_DAYS * 86400000).toISOString() : null,
  } as never)
  if (error || !data) {
    if (withRooms) roomsAsked = false
    return []
  }
  const read = data as SlotReads
  if (withRooms) {
    clinicRooms.value = read.rooms ?? []
    remember((read.habit ?? []).map(busyRow))
  }
  const rows = [...(read.visits ?? []), ...(read.closures ?? [])].map(busyRow)
  remember(rows)
  return rows
}
/** What a wider read already holds of [from, to]: the rows overlapping it, as reading it would return. */
interface BusyRead { from: Date; to: Date; rows: BusyRow[] }
function busyWithin(read: BusyRead | undefined, from: Date, to: Date): BusyRow[] | null {
  if (!read || read.from.getTime() > from.getTime() || read.to.getTime() < to.getTime()) return null
  return read.rows.filter((r) => r.end >= from.getTime() && r.start <= to.getTime())
}
async function showWeek(monday: Date, already?: BusyRead) {
  const read = ++weekRead
  weekStart.value = monday
  const end = new Date(monday)
  end.setDate(end.getDate() + 7)
  const rows = busyWithin(already, monday, end) ?? (await readBusy(monday, end))
  if (read === weekRead) weekRows.value = rows
}
function moveWeek(by: number) {
  if (!weekStart.value) return
  const next = new Date(weekStart.value)
  next.setDate(next.getDate() + by * 7)
  void showWeek(next)
}
const canGoBack = computed(() => !!weekStart.value && weekStart.value.getTime() > mondayOf(new Date()).getTime())

/**
 * The next visit, proposed the way the panel's "Book next" always has: this
 * visit plus the plan's interval (a visit every 3-4 days on a twice-a-week
 * plan), a week on with no plan, at the same time. If that time is taken for
 * the same practitioner or room, the next free one after it -- and the week
 * it falls in is the one shown.
 */
let proposeRun = 0
async function proposeSlots() {
  const run = ++proposeRun
  proposedGap = gapDays.value
  slotsLoading.value = true
  try {
    const start = new Date(a.value.starts_at)
    const proposed = new Date(start)
    proposed.setDate(proposed.getDate() + gapDays.value)
    if (proposed.getTime() < Date.now()) {
      proposed.setTime(Date.now())
      proposed.setMinutes(Math.ceil(proposed.getMinutes() / props.stepMin) * props.stepMin, 0, 0)
    }
    // One read for the two weeks searched and the week then shown -- the first
    // free time's (inside the three weeks from the proposal's Monday), or the
    // one picked on the calendar when it is near -- so showing it reads nothing.
    const fromCalendar = !props.readOnly ? (props.initialPicks ?? []).map((p) => new Date(p.at)) : []
    if (nextOnDuty.value) {
      const free = await dutyWeek.firstFree(proposed)
      if (run !== proposeRun) return
      target.value = free
      if (!picked.value.length) picked.value = [...fromCalendar].sort((x, y) => x.getTime() - y.getTime())
      await showWeek(mondayOf(fromCalendar[fromCalendar.length - 1] ?? picked.value[0] ?? free ?? proposed))
      return
    }
    const from = mondayOf(proposed)
    const to = new Date(from)
    to.setDate(to.getDate() + 21)
    const pick = fromCalendar[fromCalendar.length - 1] ?? picked.value[0]
    const pickWeek = pick ? mondayOf(pick) : null
    if (pickWeek && Math.abs(pickWeek.getTime() - from.getTime()) <= 8 * 7 * 86400000) {
      const pickEnd = new Date(pickWeek)
      pickEnd.setDate(pickEnd.getDate() + 7)
      if (pickWeek.getTime() < from.getTime()) from.setTime(pickWeek.getTime())
      if (pickEnd.getTime() > to.getTime()) to.setTime(pickEnd.getTime())
    }
    const rows = await readBusy(from, to)
    const busy = busyOf(rows, a.value.practitioner_id)
    // A later proposal (the plan chosen after this changed) wins.
    if (run !== proposeRun) return
    const first = findFreeSlots({
      from: proposed,
      durationMin: nextDurationMin.value,
      stepMin: props.stepMin,
      windowsFor: props.windowsFor,
      busy,
      count: 1,
      days: 14,
      dayStartHour: props.dayStartHour,
      dayEndHour: props.dayEndHour,
    })[0]
    // The plan's time, unless the practitioner is not working then (a visit
    // charged after hours puts it at "now"): then the first free time inside
    // their hours after it.
    const proposedDay = new Date(proposed)
    proposedDay.setHours(0, 0, 0, 0)
    target.value = fitsWorkingWindows(proposed, nextDurationMin.value, props.windowsFor(proposedDay)) ? proposed : (first ?? null)
    // Picked on the calendar: that one, whatever the plan proposes. Otherwise
    // nothing is ticked -- the desk chooses the time (approved 3 Dec 2026: a
    // ticked time was booked by a press meant only to charge). The plan's time
    // is drawn dashed as the suggestion. Proposed again (another plan chosen
    // below), a time already ticked stays ticked.
    if (!picked.value.length) picked.value = [...fromCalendar].sort((x, y) => x.getTime() - y.getTime())
    // The week of the time just picked on the calendar (the last one).
    await showWeek(mondayOf(fromCalendar[fromCalendar.length - 1] ?? picked.value[0] ?? first ?? proposed), { from, to, rows })
  } finally {
    if (run === proposeRun) slotsLoading.value = false
  }
}

type SlotState = 'free' | 'busy' | 'picked' | 'plan'
/** `who`: who a tick books it with; `initials`, under «Cualquiera», everyone free then. */
interface DaySlots { day: Date; slots: { at: Date; state: SlotState; who: string | null; initials: string }[] }
// Three times a day open, five with «Más horas»: five on every day stacked a
// column taller than the dialog, and pushed «Sus próximas citas» -- the
// visits the desk most needs to see before booking another -- below the fold
// (16 Dec 2026).
const FEW_PER_DAY = 3
const MAX_PER_DAY = 5
const moreTimes = ref(false)
/**
 * Each open day of the week, with up to five times: the visit's own time of
 * day (struck through when it is taken) and the free times nearest to it, at
 * least a visit's length apart so they are real alternatives rather than the
 * same gap five minutes on. Every one fits inside the practitioner's hours
 * (utils/freeSlots checkoutDayTimes); the time picked on the calendar is in
 * whatever it is, the plan's only when it is inside them.
 */
const weekAll = computed(() => weekWith(MAX_PER_DAY))
const weekFew = computed(() => weekWith(FEW_PER_DAY))
const week = computed<DaySlots[]>(() => (moreTimes.value ? weekAll.value : weekFew.value))
const slotCount = (w: DaySlots[]) => w.reduce((n, d) => n + d.slots.length, 0)
const hasMoreTimes = computed(() => slotCount(weekAll.value) > slotCount(weekFew.value))
function weekWith(max: number): DaySlots[] {
  const monday = weekStart.value
  if (!monday) return []
  if (nextWho.value === DUTY) return weekOnDuty(monday, max)
  if (nextWho.value === ANY && showWho.value) return weekForAnyone(monday, max)
  const who = nextWho.value === ANY ? a.value.practitioner_id : nextWho.value
  const busy = busyOf(weekRows.value, who)
  const now = Date.now()
  const dur = durationFor(who)
  const own = new Date(a.value.starts_at)
  const anchor = own.getHours() * 60 + own.getMinutes()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const out: DaySlots[] = []
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday)
    day.setDate(day.getDate() + i)
    if (day.getTime() < today.getTime()) continue
    const windows = props.windowsFor(day, who)
    const mine = picked.value.filter((p) => whoOf(p) === who)
    const pickedHere = mine.some((p) => sameDay(p, day))
    if (windows && windows.length === 0 && !pickedHere) continue
    const at = (m: number) => {
      const d = new Date(day)
      d.setMinutes(m)
      return d
    }
    const isFree = (d: Date) => !firstClash(d.getTime(), d.getTime() + dur * 60000, busy)
    const slots = checkoutDayTimes({
      day,
      durationMin: dur,
      stepMin: props.stepMin,
      windows,
      dayStartHour: props.dayStartHour,
      dayEndHour: props.dayEndHour,
      anchorMin: anchor,
      busy,
      now,
      max,
      picked: mine,
      // The plan's time is this visit's practitioner's.
      plan: who === a.value.practitioner_id ? target.value : null,
    }).map((m) => {
      const d = at(m)
      const state: SlotState = isPicked(d, who) ? 'picked' : !isFree(d) ? 'busy' : who === a.value.practitioner_id && target.value?.getTime() === d.getTime() ? 'plan' : 'free'
      return { at: d, state, who, initials: '' }
    })
    out.push({ day, slots })
  }
  return out
}
function weekOnDuty(monday: Date, max: number): DaySlots[] {
  const own = new Date(a.value.starts_at)
  return dutyWeek
    .week(monday, { anchorMin: own.getHours() * 60 + own.getMinutes(), max, picked: picked.value.filter((p) => whoOf(p) === null), plan: target.value })
    .map((d) => ({ day: d.day, slots: d.slots.map((s) => ({ ...s, who: null, initials: '' })) }))
}
/** «Cualquiera»: every practitioner's free times together, with who has each. */
function weekForAnyone(monday: Date, max: number): DaySlots[] {
  const now = Date.now()
  const own = new Date(a.value.starts_at)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const out: DaySlots[] = []
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday)
    day.setDate(day.getDate() + i)
    if (day.getTime() < today.getTime()) continue
    const people = whoOptions.value.map((m) => ({ id: m.id, windows: props.windowsFor(day, m.id), busy: busyOf(weekRows.value, m.id), durationMin: durationFor(m.id) }))
    const pickedHere = picked.value.filter((p) => sameDay(p, day))
    if (!pickedHere.length && people.every((p) => p.windows && p.windows.length === 0)) continue
    const times = checkoutDayTimesAny({
      day,
      people,
      stepMin: props.stepMin,
      dayStartHour: props.dayStartHour,
      dayEndHour: props.dayEndHour,
      anchorMin: own.getHours() * 60 + own.getMinutes(),
      now,
      max,
      picked: pickedHere.map((p) => ({ at: p, who: whoOf(p) })),
    })
    const slots = times.map(({ min, who: free }) => {
      const d = new Date(day)
      d.setMinutes(min)
      const ticked = picked.value.find((p) => p.getTime() === d.getTime())
      // A tick books this visit's practitioner when they are free then.
      const who = ticked ? whoOf(ticked) : free.includes(a.value.practitioner_id ?? '') ? a.value.practitioner_id : (free[0] ?? null)
      return { at: d, state: (ticked ? 'picked' : 'free') as SlotState, who, initials: (ticked ? [who ?? ''] : free).map(initialsOf).filter(Boolean).join(' · ') }
    })
    if (slots.length) out.push({ day, slots })
  }
  return out
}
const weekLabel = computed(() => {
  if (!weekStart.value) return ''
  const who = showWho.value ? (nextWho.value === DUTY ? t('on duty', 'de turno') : nextWho.value === ANY ? t('everyone', 'todos') : nameOf(nextWho.value)) : a.value.team_members?.full_name
  return [t(`Week of ${formatShortDate(weekStart.value)}`, `Semana del ${formatShortDate(weekStart.value)}`), who].filter(Boolean).join(' · ')
})
const weekHasTimes = computed(() => week.value.some((d) => d.slots.some((s) => s.state !== 'busy')))
/**
 * Ticks a time with `who`, or unticks it. One visit per time: the same time
 * ticked in another practitioner's tab moves the tick to them.
 */
function pick(at: Date, who: string | null = whoOf(at)) {
  if (props.readOnly || booked.value.length || discharging.value) return
  const key = at.getTime()
  // A room chosen for it was chosen for that practitioner: untick or move, and it goes.
  if (key in pickedRoom.value) {
    const rooms = { ...pickedRoom.value }
    delete rooms[key]
    pickedRoom.value = rooms
  }
  if (isPicked(at, who)) {
    picked.value = picked.value.filter((p) => p.getTime() !== key)
    const rest = { ...pickedWho.value }
    delete rest[key]
    pickedWho.value = rest
    return
  }
  pickedWho.value = { ...pickedWho.value, [key]: who }
  if (!isPicked(at)) picked.value = [...picked.value, at].sort((x, y) => x.getTime() - y.getTime())
}
// ---- Which room each ticked time goes in ---------------------------------
// Said under each ticked time, and changeable there (canvas CtDChVYB…,
// «Sala de la próxima cita», B): today's room with today's practitioner, the
// room another one works in that day or uses most, else the first free one
// (utils/nextVisitRoom). Only free rooms are offered, and «Sin asignar».
const pickedRoom = ref<Record<number, string | null>>({})
const localDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}
const pickedRooms = computed(() => {
  void seenVersion.value
  const rows = [...seenRows.values()]
  return new Map<number, NextVisitRoomChoice>(
    picked.value.map((d) => {
      const who = whoOf(d)
      const start = d.getTime()
      return [start, nextVisitRoom({ roomIds: roomIds.value, rows, start, end: start + durationFor(who) * 60000, who, todayWho: a.value.practitioner_id, todayRoomId: a.value.room_id, dayOf: localDay })]
    }),
  )
})
/** The room a ticked time is booked in: chosen here, else the calendar column it was picked in, else its choice. */
function roomOf(d: Date): string | null {
  const ms = d.getTime()
  if (ms in pickedRoom.value) return pickedRoom.value[ms]!
  const place = pickedPlaces.get(ms)
  if (place) return place.roomId
  return pickedRooms.value.get(ms)?.roomId ?? null
}
/** A time picked on the calendar of another clinic keeps that clinic's room. */
const roomChoosable = (d: Date) => {
  const place = pickedPlaces.get(d.getTime())
  return clinicRooms.value.length > 0 && (!place?.clinicId || place.clinicId === (a.value.clinic_id ?? place.clinicId))
}
function roomOptions(d: Date) {
  const free = pickedRooms.value.get(d.getTime())?.freeRoomIds ?? []
  const current = roomOf(d)
  return clinicRooms.value.filter((r) => free.includes(r.id) || r.id === current)
}
/** Why it is in that room, when it is not where the desk would assume. */
function roomWhy(d: Date): string {
  const ms = d.getTime()
  if (ms in pickedRoom.value || pickedPlaces.has(ms)) return ''
  const c = pickedRooms.value.get(ms)
  // On duty, the place is what counts, not the room.
  if (!c || (nextOnDuty.value && !whoOf(d))) return ''
  if (c.reason === 'theirs' && whoOf(d) !== a.value.practitioner_id) return t('Their room', 'Su sala')
  if (c.reason === 'none') return t('No room is free then', 'No hay ninguna sala libre a esa hora')
  if (c.reason === 'free' && c.takenRoomId) {
    const name = roomNameOf(c.takenRoomId)
    return t(`${name} is taken then`, `${name} está ocupada a esa hora`)
  }
  return ''
}
function chooseRoom(d: Date, id: string) {
  pickedRoom.value = { ...pickedRoom.value, [d.getTime()]: id || null }
}

/** "Elegir en el calendario", carrying the times already ticked, and who the next one is with. */
function bookOnCalendar() {
  emit(
    'book-on-calendar',
    picked.value.map((d) => ({ ...(pickedPlaces.get(d.getTime()) ?? { at: d.toISOString(), clinicId: a.value.clinic_id ?? null }), roomId: roomOf(d), practitionerId: whoOf(d) })),
    nextWho.value === DUTY ? null : nextWho.value === ANY ? a.value.practitioner_id : nextWho.value,
  )
}

// ---- The one button ----------------------------------------------------
const working = ref(false)
const error = ref('')

// While the detailed charge ("Dividir el pago o cambiar un precio") is open,
// its own button charges: the footer's never charges through the quick one
// hidden behind it, but still books, sells and starts the plan.
const willCharge = computed(() => !billingOpen.value && checkoutOffered.value && !charged.value && !!checkout.value?.canProcess)
const willRenew = computed(() => !!pending.value?.renewal && !props.readOnly)
// Paid ahead and now happened: nothing to charge, but the visit is still open
// (VisitCheckout's finishable), so the button closes it.
const willFinish = computed(() => !billingOpen.value && !!checkout.value?.finishable && !charged.value && !props.readOnly)
const willBook = computed(() => picked.value.length > 0 && !booked.value.length && !props.readOnly && !discharging.value)
const willPlan = computed(() => planChoiceShown.value && !!planChoice.value && !planApplied.value)
const whenLabel = (d: Date) => `${slotDay(d)} · ${formatTime(d)}`
/** "lun 7 · 11:20", or "3 citas" when several are ticked. */
const pickedLabel = computed(() => (picked.value.length === 1 ? whenLabel(picked.value[0]!) : picked.value.length > 1 ? t(`${picked.value.length} visits`, `${picked.value.length} citas`) : ''))

/** "Cobrar con bono, vender Bono 10 y reservar lun 7 · 11:25", from what is ticked. */
function joined(parts: string[], and: string) {
  const sentence = parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} ${and} ${parts[parts.length - 1]}`
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}
function label() {
  const how = checkout.value?.summary ?? ''
  const renew = pending.value?.renewal?.name ?? ''
  const en: string[] = []
  const es: string[] = []
  if (willCharge.value) {
    en.push(`charge ${how}`)
    es.push(`cobrar ${how}`)
  }
  if (willFinish.value) {
    en.push('close the visit')
    es.push('cerrar la visita')
  }
  if (willRenew.value) {
    en.push(`sell ${renew}`)
    es.push(`vender ${renew}`)
  }
  if (willPlan.value) {
    if (discharging.value) {
      en.push('discharge')
      es.push('dar el alta')
    } else {
      const planName = renewal.name.value.trim() || renewal.maintenanceName.value
      en.push(`start ${planName}`)
      es.push(`empezar ${planName}`)
    }
  }
  if (willBook.value) {
    en.push(`book ${pickedLabel.value}`)
    es.push(`reservar ${pickedLabel.value}`)
  }
  if (!en.length) return t('Done', 'Listo')
  return t(joined(en, 'and'), joined(es, 'y'))
}
const nothingToDo = computed(() => !willCharge.value && !willFinish.value && !willRenew.value && !willPlan.value && !willBook.value)
/** "Procesar"; "Listo" when nothing is left to do, and the press only closes. */
// With the detailed charge open and the visit not charged yet, the button
// does not charge, so it says what it does ("Reservar lun 7 · 11:20") rather
// than "Procesar", which reads as taking the money.
const primaryLabel = computed(() =>
  working.value
    ? t('Working…', 'Un momento…')
    : chargeBlocked.value
      ? t('Process · check the amounts', 'Procesar · revisa los importes')
      : nothingToDo.value
        ? t('Done', 'Listo')
        : billingOpen.value && !charged.value
          ? label()
          : t('Process', 'Procesar'),
)
/** What "Procesar" is about to do, as a sentence: its tooltip. */
const primaryDescription = computed(() => label())
const busy = computed(() => working.value || marking.value || recharging.value || !!checkout.value?.busy || !!pending.value?.busy || renewal.busy.value)
// The quick charge's split does not add up: the button waits for it rather
// than closing, or booking without charging (VisitCheckout `blocked`).
const chargeBlocked = computed(() => !billingOpen.value && !charged.value && !!checkout.value?.blocked)

/** Books one next visit at `start`; its id, or null with `error` set. */
async function bookNext(start: Date): Promise<string | null> {
  const who = whoOf(start)
  const end = new Date(start.getTime() + durationFor(who) * 60000)
  // The room said under it: chosen there, the column it was clicked in on
  // the calendar, or the one nextVisitRoom found (no longer always this visit's).
  const place = pickedPlaces.get(start.getTime())
  const { data: created, error: err } = await supabase
    .from('appointments')
    .insert({
      account_id: store.accountId!,
      // The clinic of the column picked in, else this visit's own.
      clinic_id: ((place ? place.clinicId : null) ?? a.value.clinic_id ?? store.currentClinicId)!,
      patient_id: a.value.patient_id,
      room_id: roomOf(start),
      practitioner_id: who,
      appointment_type_id: nextTypeId.value || null,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: 'booked',
    })
    .select('id')
    .single()
  if (err || !created) {
    error.value = err?.message ?? t('Could not book the next visit.', 'No se ha podido reservar la próxima cita.')
    return null
  }
  fire('appointment.booked', { patientId: a.value.patient_id, appointmentId: created.id, quiet: !sendConfirmation.value })
  return created.id
}

/**
 * Every time ticked, in order, with ONE confirmation for them all -- the
 * first visit and the list of dates (send-series-confirmation) when there
 * are several, as the staff app's bookMany sends -- not a WhatsApp per visit.
 * A failure stops there: what was booked stays booked and leaves the ticked
 * list, so pressing again does not book it twice.
 */
async function bookPicked(): Promise<boolean> {
  const ids: string[] = []
  let ok = true
  for (const start of [...picked.value].sort((x, y) => x.getTime() - y.getTime())) {
    const id = await bookNext(start)
    if (!id) {
      ok = false
      break
    }
    ids.push(id)
    booked.value = [...booked.value, start]
    picked.value = picked.value.filter((p) => p.getTime() !== start.getTime())
  }
  if (sendConfirmation.value && ids.length === 1) useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: ids[0] } }).catch(() => {})
  if (sendConfirmation.value && ids.length > 1) useStaffFetch('/api/appointments/send-series-confirmation', { method: 'POST', body: { appointmentIds: ids } }).catch(() => {})
  return ok
}

/** Does what is ticked, in order: charge, sell the renewal, what comes after the plan, book. */
async function run() {
  if (busy.value || chargeBlocked.value) return
  if ((willCharge.value || willFinish.value) && asksWho()) return
  const booking = willBook.value
  if (nothingToDo.value) {
    emit('close')
    return
  }
  working.value = true
  error.value = ''
  try {
    if (willCharge.value) {
      const ok = await checkout.value!.process()
      if (!ok) return
      charged.value = true
      emit('changed')
    }
    if (willFinish.value) {
      const ok = await checkout.value!.finish()
      if (!ok) return
      emit('changed')
    }
    // After the charge, so the visit draws from the bono it was going to
    // (see CheckoutPending for why not before).
    if (willRenew.value) {
      const ok = await pending.value!.sellRenewal()
      emit('changed')
      if (!ok) return
    }
    // Before the booking, so the visit booked falls in the plan just started.
    if (willPlan.value) {
      const ok = await renewal.renew(false)
      if (!ok) {
        error.value = renewal.error.value || t("Couldn't create the plan. Try again.", 'No se ha podido crear el plan. Inténtalo de nuevo.')
        return
      }
      planApplied.value = true
      emit('changed')
    }
    if (booking && picked.value.length) {
      const ok = await bookPicked()
      if (booked.value.length) emit('changed')
      if (!ok) return
    }
    emit('close')
  } finally {
    working.value = false
  }
}

// On the window, not the overlay: the window opens with focus still on the
// calendar block that was clicked, so a listener on the overlay never heard it.
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  // A question, a menu or the cancel step first; then the window.
  if (deleteOpen.value) deleteOpen.value = false
  else if (moreOpen.value) moreOpen.value = false
  else if (histOpen.value) histOpen.value = false
  else if (cancelling.value) cancelling.value = false
  else emit('close')
}

// -- Who saw them («Sala abierta») ----------------------------------------
// A visit on duty is charged to somebody: its reports and commissions are
// theirs. Nobody down for it, the charge asks first (CalendarAttendedBy). A
// calendar this person cannot change is charged as it is.
const isDutyVisit = computed(() => onDuty.isDuty(visitClinicId.value, a.value.appointment_type_id))
const askingWho = ref(false)
function asksWho(): boolean {
  askingWho.value = isDutyVisit.value && !a.value.practitioner_id && !props.readOnly
  return askingWho.value
}
function openBilling() {
  if (!asksWho()) billingOpen.value = true
}
function finishVisit() {
  if (!asksWho()) return citaPanel.value?.markDone()
}
// Their own price for the type: the quick charge is drawn again with it.
watch(() => a.value.practitioner_id, () => {
  askingWho.value = false
  if (!isDutyVisit.value || charged.value || billingOpen.value) return
  open.forget(a.value.id)
  recharging.value = true
  checkoutKey.value++
})
// Drawn again it has nothing to charge until it has read the visit: a press in
// that moment booked the next visit and left this one unpaid, so the button waits.
watch(() => checkout.value?.ready, (ready) => {
  if (ready) recharging.value = false
})
watch(isDutyVisit, () => {
  if (billingOpen.value && asksWho()) billingOpen.value = false
})

// -- One view, no tabs ---------------------------------------------------
// The detailed charge (split payment, changed price) opens inside the Cobro
// column, in place of the quick one, with a way back.
const billingOpen = ref(!props.noBilling && props.initialTab === 'cobro')
// Cancelling replaces the whole window (CancelStep has its own header).
const cancelling = ref(false)
// As the panel: a booked visit, by someone who may change the calendar. Not
// one just charged in this window: it is done now, whatever the prop says.
const canCancel = computed(() => a.value.status === 'booked' && !props.readOnly && !charged.value)
const canMove = canCancel

// The "La cita" column's panel: the footer's No-show and Delete, the header's
// Certificate, the history line and the "⋯" menu's undo actions act through
// it (its defineExpose).
interface TrackStepView { key: string; label: string; when: string; state: 'done' | 'current' | 'next' | 'waiting' }
interface HistoryEventView { at: string; text: string; who?: string; flow?: boolean }
const citaPanel = ref<{
  markNoShow: () => Promise<void>
  remove: () => Promise<boolean>
  downloadCertificate: () => Promise<void>
  canAct: boolean
  canDelete: boolean
  arrived: boolean
  busy: boolean
  certificateBusy: boolean
  history: HistoryEventView[]
  trackSteps: TrackStepView[]
  onTrack: boolean
  stageTitle: string
  unconfirmed: boolean
  markConfirmed: () => void
  canMarkDone: boolean
  markDone: () => Promise<void>
  undoable: { label: string } | null
  undo: () => void
  canUndoVisit: boolean
  undoVisitLabel: string
  askUndoVisit: () => void
  error: string
} | null>(null)
const canNoShow = computed(() => !!citaPanel.value?.canAct && !citaPanel.value.arrived && !charged.value)
const moreOpen = ref(false)
// The header's "⋯": the visit closed another way, or a step undone. The
// certificate and Delete have their own icons now.
const moreItems = computed(() => !!citaPanel.value && (citaPanel.value.canMarkDone || !!citaPanel.value.undoable || citaPanel.value.canUndoVisit))
const canDelete = computed(() => !!citaPanel.value?.canDelete)
const canCertificate = computed(() => !!citaPanel.value?.arrived)
// No-show asks about the missed-appointment fee, which the panel draws in
// its column.
async function noShow() {
  await citaPanel.value?.markNoShow()
}
function menu(action: () => unknown) {
  moreOpen.value = false
  void action()
}

// -- The history line ----------------------------------------------------
// What happened to the visit (booked, reminded, confirmed, moved), the last
// few in order, then the track: where it stands and what is still to come.
// The clinic's steps still to mark are dashed buttons in it.
const histOpen = ref(false)
const historyAll = computed(() => citaPanel.value?.history ?? [])
const historyPast = computed(() =>
  historyAll.value
    .filter((e) => !e.flow)
    .slice(0, 3)
    .reverse(),
)
const track = computed(() => (citaPanel.value?.onTrack ? (citaPanel.value.trackSteps ?? []) : []))
const MARKABLE = ['arrived'] as const
function markable(key: string): FlowStep | null {
  return (MARKABLE as readonly string[]).includes(key) && canMark.value && !markedAt(key as FlowStep) ? (key as FlowStep) : null
}
function when(at: string) {
  const d = new Date(at)
  return sameDay(d, new Date()) ? formatTime(d) : formatShortDate(d)
}
function certificate() {
  moreOpen.value = false
  void citaPanel.value?.downloadCertificate()
}
// Asked here, on top of whichever tab is open. It used to be the panel's own
// question, drawn inside "La cita" -- hidden by v-show while the menu was used
// from Salida -- so "Eliminar cita" opened nothing visible and the visit stayed.
const deleteOpen = ref(false)
const deleting = ref(false)
function askDelete() {
  moreOpen.value = false
  histOpen.value = false
  deleteOpen.value = true
}
function toggleHistory() {
  moreOpen.value = false
  histOpen.value = !histOpen.value
}
function toggleMore() {
  histOpen.value = false
  moreOpen.value = !moreOpen.value
}
async function confirmDelete() {
  if (deleting.value || !citaPanel.value) return
  deleting.value = true
  error.value = ''
  try {
    // The panel's soft delete: it emits changed and close on success.
    const ok = await citaPanel.value.remove()
    deleteOpen.value = false
    if (!ok) {
      error.value = citaPanel.value?.error || t('The appointment was not deleted.', 'No se ha eliminado la cita.')
      return
    }
    emit('close')
  } finally {
    deleting.value = false
  }
}
// CancelStep reads the names as strings.
const cancelAppointment = computed(() => ({
  id: a.value.id,
  patient_id: a.value.patient_id,
  clinic_id: a.value.clinic_id ?? null,
  practitioner_id: a.value.practitioner_id,
  appointment_type_id: a.value.appointment_type_id,
  starts_at: a.value.starts_at,
  ends_at: a.value.ends_at,
  patients: a.value.patients ? { first_name: a.value.patients.first_name ?? '', last_name: a.value.patients.last_name ?? null } : null,
  appointment_types: a.value.appointment_types?.name ? { name: a.value.appointment_types.name } : null,
  team_members: a.value.team_members?.full_name ? { full_name: a.value.team_members.full_name } : null,
}))
function onCancelled() {
  emit('changed')
  emit('close')
}
// The quick checkout read the receipt when it mounted: after the detailed
// charge has changed it, it is drawn again from scratch.
const checkoutKey = ref(0)
// Paid in the detailed charge: back on the quick one it reads "Cobrada", not
// "nothing to charge", and the buttons stop offering to charge it.
function onBillingCompleted() {
  charged.value = true
  emit('changed')
}
watch(billingOpen, (isOpen) => {
  if (isOpen) return
  // Not from what the window read when it opened (useAppointmentOpen).
  open.forget(a.value.id)
  checkoutKey.value++
})
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-6" data-cy="checkout-dialog" v-backdrop-close="() => emit('close')"> <!-- ui-primitives-ok: a workspace of three columns with the patient as its header -->
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="patientName"
      class="flex max-h-[calc(100vh-24px)] w-full flex-col overflow-hidden rounded-t-[18px] bg-surface shadow-popover md:max-h-[calc(100vh-48px)] md:rounded-card"
      :class="cancelling ? 'md:max-w-[600px]' : 'h-[calc(100dvh-24px)] md:h-[min(760px,calc(100dvh-48px))] md:max-w-[1150px]'"
    >
      <!-- One fixed height: sized to its content, the window jumped taller or
      shorter as each column finished loading. The columns scroll inside it
      instead, if they must. The cancel step keeps its own, smaller size. -->
      <!-- Cancelling: its own header, back to the window or close. -->
      <CalendarCancelStep v-if="cancelling" :appointment="cancelAppointment" :room-name="roomName ?? ''" @back="cancelling = false" @close="emit('close')" @done="onCancelled" />
      <template v-else>
      <header class="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-line px-5 py-3.5 md:px-6">
        <PatientsAvatar :first-name="a.patients?.first_name" :last-name="a.patients?.last_name" :photo-path="a.patients?.photo_storage_path" :size="44" />
        <div class="min-w-0 flex-1">
          <h2 class="flex flex-wrap items-center gap-2 text-[18px] font-semibold tracking-[-0.012em] text-ink-900">
            <span class="truncate pii" data-cy="checkout-dialog-name">{{ patientName }}</span>
            <span v-if="owesCents > 0" class="rounded-pill border border-danger-border bg-danger-bg px-2 py-0.5 text-[12px] font-normal tracking-normal text-danger-text">{{ t(`Owes ${formatMoney(owesCents)}`, `Debe ${formatMoney(owesCents)}`) }}</span>
          </h2>
          <p class="mt-0.5 truncate text-[12.5px] text-ink-muted" data-cy="checkout-dialog-facts">
            {{ subtitleWhen }} <span class="tabular-nums">{{ formatTime(a.starts_at) }}</span>
            <template v-for="w in subtitleWhere" :key="w"> · {{ w }}</template>
            <template v-if="visitNumber && plan">
              · <template v-if="plan.total_visits">{{ t('visit', 'visita') }} <span class="tabular-nums">{{ visitNumber }}</span> {{ t('of', 'de') }} <span class="tabular-nums">{{ plan.total_visits }}</span></template>
              <template v-else>{{ t('visit', 'visita') }} <span class="tabular-nums">{{ visitNumber }}</span> {{ t('of the plan', 'del plan') }}</template>
            </template>
          </p>
        </div>
        <!-- The visit's tools: icons, no border, a grey ground on hover, each named by its tooltip. -->
        <div class="relative flex shrink-0 items-center gap-0.5">
          <NuxtLink
            v-if="videoVisit.online.value && a.status === 'booked'"
            :to="videoVisit.href.value"
            class="flex h-9 shrink-0 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11"
            :title="t('Open the video call', 'Abrir la videoconsulta')"
            data-cy="checkout-dialog-video"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.5" /><path d="M10.5 7l4-2.5v7l-4-2.5" stroke-linejoin="round" /></svg>
            {{ t('Video call', 'Videoconsulta') }}
          </NuxtLink>
          <NuxtLink :to="`/patients/${a.patient_id}`" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11" :title="t('Chart', 'Ficha')" :aria-label="t('Chart', 'Ficha')" data-cy="checkout-dialog-chart">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 13.5c.7-2.6 2.8-4 5.25-4s4.55 1.4 5.25 4" /></svg>
          </NuxtLink>
          <button
            v-if="historyAll.length"
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11"
            :class="histOpen ? 'bg-surface-subtle text-ink-900' : ''"
            :title="t('History of the appointment', 'Historial de la cita')"
            :aria-label="t('History of the appointment', 'Historial de la cita')"
            :aria-expanded="histOpen"
            data-cy="checkout-dialog-history-all"
            @click="toggleHistory"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" /></svg>
          </button>
          <button
            v-if="canCertificate"
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11"
            :disabled="citaPanel?.certificateBusy"
            :title="citaPanel?.certificateBusy ? t('Preparing…', 'Preparando…') : t('Certificate of attendance', 'Justificante de asistencia')"
            :aria-label="t('Certificate of attendance', 'Justificante de asistencia')"
            data-cy="checkout-dialog-certificate"
            @click="certificate"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.5h5.5L12 4v10.5H4z" /><path d="M6 9.5l1.5 1.5 3-3.2" /></svg>
          </button>
          <button
            v-if="moreItems"
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11"
            :class="moreOpen ? 'bg-surface-subtle text-ink-900' : ''"
            :title="t('More actions', 'Más acciones')"
            :aria-label="t('More actions', 'Más acciones')"
            :aria-expanded="moreOpen"
            data-cy="checkout-dialog-more"
            @click="toggleMore"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="3.5" cy="8" r=".9" /><circle cx="8" cy="8" r=".9" /><circle cx="12.5" cy="8" r=".9" /></svg>
          </button>
          <div v-if="moreOpen && moreItems" class="absolute right-10 top-full z-30 mt-1.5 flex min-w-[240px] flex-col rounded-ctl border border-line bg-surface p-1 shadow-popover" role="menu">
            <button v-if="citaPanel?.canMarkDone" type="button" role="menuitem" :disabled="citaPanel.busy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="mark-done" @click="menu(finishVisit)">
              {{ t('Done, nothing to charge', 'Hecha, sin cobro') }}
            </button>
            <button v-if="citaPanel?.undoable" type="button" role="menuitem" :disabled="citaPanel.busy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="undo-stage" @click="menu(citaPanel.undo)">
              {{ citaPanel.undoable.label }}
            </button>
            <button v-if="citaPanel?.canUndoVisit" type="button" role="menuitem" :disabled="citaPanel.busy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="undo-visit" @click="menu(citaPanel.askUndoVisit)">
              {{ citaPanel.undoVisitLabel }}
            </button>
          </div>
          <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11" :title="t('Close', 'Cerrar')" :aria-label="t('Close', 'Cerrar')" data-cy="checkout-dialog-close" @click="emit('close')">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
      </header>

      <!-- The history line: what happened, where it stands, what is to come. -->
      <div class="relative flex min-h-[46px] shrink-0 items-center gap-2 border-b border-line bg-surface-subtle px-5 py-1.5 md:px-6" data-cy="checkout-dialog-history-line">
        <span class="hidden shrink-0 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint sm:inline">{{ t('History', 'Historial') }}</span>
        <ol class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap py-0.5" :aria-label="t('Where the visit stands', 'En qué punto está la cita')" data-cy="stage-track">
          <template v-for="e in historyPast" :key="`h-${e.at}-${e.text}`">
            <li class="flex items-center gap-1.5 text-[12px] text-ink-muted">
              <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-ink-faint3" aria-hidden="true" />{{ e.text }} <span class="tabular-nums text-[11.5px]">{{ when(e.at) }}</span>
            </li>
            <li class="h-px w-3 shrink-0 bg-line-controlHover" aria-hidden="true" />
          </template>
          <template v-if="panel">
            <template v-for="(s, i) in track" :key="s.key">
              <li
                class="flex items-center gap-1.5 text-[12px]"
                :data-state="s.state"
                :aria-current="s.state === 'current' ? 'step' : undefined"
                :data-cy="(MARKABLE as readonly string[]).includes(s.key) ? `checkout-step-${s.key}` : undefined"
              >
                <button
                  v-if="s.state === 'next' && markable(s.key)"
                  type="button"
                  class="inline-flex h-7 items-center gap-1 rounded-ctl border border-dashed border-line-control bg-surface px-2.5 text-[12px] text-ink-700 hover:border-brand hover:bg-brand-tint hover:text-brand-text disabled:opacity-60 touch:h-11"
                  :disabled="busy"
                  @click="markStep(markable(s.key)!)"
                >
                  + {{ s.label }}
                </button>
                <span
                  v-else
                  class="inline-flex items-center gap-1.5"
                  :class="{
                    'rounded-pill border border-success-border bg-success-bg py-[3px] pl-[7px] pr-[9px] font-semibold text-success-text': s.state === 'current',
                    'rounded-pill border border-warning-border bg-warning-bg py-[3px] pl-[7px] pr-[9px] font-semibold text-warning-text': s.state === 'waiting',
                    'text-ink-700': s.state === 'done',
                    'text-ink-faint': s.state === 'next',
                  }"
                >
                  <span
                    class="h-[7px] w-[7px] shrink-0 rounded-full"
                    :class="{
                      'bg-success-accent': s.state === 'done' || s.state === 'current',
                      'bg-warning-accent': s.state === 'waiting',
                      'bg-surface ring-[1.5px] ring-inset ring-ink-faint3': s.state === 'next',
                    }"
                    aria-hidden="true"
                  />
                  {{ s.label }}
                  <span v-if="s.when" class="tabular-nums text-[11.5px] font-normal text-ink-muted">{{ s.when }}</span>
                </span>
              </li>
              <li v-if="i < track.length - 1" class="h-px w-3 shrink-0 bg-line-controlHover" aria-hidden="true" />
            </template>
            <li v-if="citaPanel && !citaPanel.onTrack" class="text-[12px] font-semibold text-ink-700">{{ citaPanel.stageTitle }}</li>
          </template>
          <!-- Without the panel: the clinic's steps alone, as before. -->
          <template v-else>
            <li v-for="st in steps" :key="st.key" :data-cy="`checkout-step-${st.key}`">
              <UiPill v-if="st.at || !canMark">{{ st.label }} <span class="tabular-nums">{{ st.at ? formatTime(st.at) : '—' }}</span></UiPill>
              <button v-else type="button" class="inline-flex h-7 items-center gap-1 rounded-ctl border border-dashed border-line-control bg-surface px-2.5 text-[12px] text-ink-700 hover:border-brand hover:bg-brand-tint hover:text-brand-text disabled:opacity-60 touch:h-11" :disabled="busy" @click="markStep(st.key)">+ {{ st.label }}</button>
            </li>
          </template>
        </ol>
        <!-- From Mi Día's "Terminar visita": the note it signed on the way here. -->
        <span v-if="signedNoteAt" class="inline-flex shrink-0 items-center gap-1 rounded-pill bg-brand-tint py-[3px] pl-2 pr-2.5 text-[12px] font-normal text-brand-text" data-cy="checkout-dialog-note-signed">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
          {{ t('Note signed', 'Nota firmada') }} · <span class="tabular-nums">{{ formatTime(signedNoteAt) }}</span>
        </span>
        <button v-if="citaPanel?.unconfirmed" type="button" :disabled="citaPanel.busy" class="h-7 shrink-0 rounded-ctl border border-line-control bg-surface px-2.5 text-[12px] text-ink-700 hover:bg-surface-subtle disabled:opacity-60 touch:h-11" data-cy="mark-confirmed" @click="citaPanel.markConfirmed()">
          {{ t('Mark as confirmed', 'Marcar como confirmada') }}
        </button>
        <div v-if="histOpen" class="absolute right-4 top-full z-20 mt-1.5 flex max-h-[360px] w-[min(400px,calc(100vw-40px))] flex-col gap-1 overflow-y-auto rounded-card border border-line bg-surface p-3 shadow-popover md:right-6" role="dialog" :aria-label="t('History of the appointment', 'Historial de la cita')" data-cy="checkout-dialog-history">
          <span class="mb-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('History of the appointment · who and when', 'Historial de la cita · quién y cuándo') }}</span>
          <ol class="flex flex-col">
            <li v-for="(e, i) in historyAll" :key="i" class="grid grid-cols-[96px_minmax(0,1fr)] gap-2.5 border-b border-line-divider py-1.5 text-[12.5px] last:border-b-0">
              <span class="tabular-nums text-[11.5px] text-ink-muted">{{ formatShortDate(e.at) }} {{ formatTime(e.at) }}</span>
              <span class="min-w-0 text-ink-700">{{ e.text }}<span v-if="e.who" class="text-ink-muted"> · {{ e.who }}</span></span>
            </li>
          </ol>
        </div>
      </div>

      <!-- The three columns: the visit, its charge, the next one. Each scrolls on its own if it must. -->
      <div class="grid min-h-0 flex-1 overflow-y-auto md:overflow-hidden md:divide-x md:divide-line" :class="noBilling ? 'md:grid-cols-2' : 'md:grid-cols-3'">
        <!-- La cita -->
        <section class="flex min-w-0 flex-col gap-3 p-5 md:overflow-y-auto" :aria-label="t('The visit', 'La cita')" data-cy="checkout-dialog-cita">
          <h3 class="text-[14px] font-semibold tracking-[-0.012em] text-ink-900">{{ t('The visit', 'La cita') }}</h3>
          <CalendarAttendedBy
            v-if="isDutyVisit && a.status !== 'cancelled' && a.status !== 'no_show'"
            :appointment="a"
            :team-members="panel?.teamMembers ?? []"
            :asking="askingWho"
            :read-only="readOnly || a.status === 'completed' && !!a.practitioner_id"
            @changed="emit('changed')"
          />
          <CalendarAppointmentPanel
            v-if="panel"
            ref="citaPanel"
            embedded
            column
            :appointment="panel.appointment"
            :view="panel.view"
            :payment="panel.payment"
            :price-cents="panel.priceCents"
            :rooms="panel.rooms"
            :appointment-types="panel.appointmentTypes"
            :team-members="panel.teamMembers"
            :overrides="panel.overrides"
            :activity="panel.activity"
            @close="emit('close')"
            @changed="emit('changed')"
            @reschedule="emit('reschedule', a.id)"
          />
          <CalendarCheckoutPending
            :parts="['forms']"
            :appointment-id="a.id"
            :patient-id="a.patient_id"
            :first-name="a.patients?.first_name ?? null"
            :sticky-note="null"
            :visit-to-charge="false"
            :read-only="readOnly"
          />
        </section>

        <!-- Cobro: the same whenever it happens -->
        <section v-if="!noBilling" class="flex min-w-0 flex-col gap-3 border-t border-line p-5 md:overflow-y-auto md:border-t-0" :aria-label="t('Payment', 'Cobro')" data-cy="checkout-dialog-cobro">
          <div class="flex items-center gap-2">
            <h3 class="flex-1 text-[14px] font-semibold tracking-[-0.012em] text-ink-900">{{ t('Payment', 'Cobro') }}</h3>
            <button v-if="billingOpen" type="button" class="h-8 rounded-ctl px-2 text-[12.5px] text-brand-text hover:bg-brand-tint touch:h-11" data-cy="checkout-dialog-billing-back" @click="billingOpen = false">
              {{ t('Back to the quick charge', 'Volver al cobro rápido') }}
            </button>
          </div>
          <div v-if="billingOpen" data-cy="checkout-dialog-billing">
            <CalendarAppointmentBillingTab
              :appointment-id="a.id"
              :patient-id="a.patient_id"
              :appointment-type-name="a.appointment_types?.name ?? undefined"
              :appointment-type-price-cents="a.appointment_types?.default_price_cents ?? undefined"
              :status="a.status"
              @completed="onBillingCompleted"
            />
          </div>
          <!-- Kept mounted while the detailed charge is open: the way of paying chosen is still there on the way back. -->
          <div v-show="!billingOpen" class="flex flex-col gap-3">
            <CalendarVisitCheckout
              ref="checkout"
              :key="checkoutKey"
              external
              :appointment-id="a.id"
              :patient-id="a.patient_id"
              :appointment-type-name="a.appointment_types?.name ?? undefined"
              :appointment-type-price-cents="a.appointment_types?.default_price_cents ?? undefined"
              :status="a.status"
              :checked-in-at="a.checked_in_at"
              :starts-at="a.starts_at"
              @offered="(v: boolean) => (checkoutOffered = v)"
              @completed="emit('changed')"
              @details="openBilling"
            />
            <p v-if="!recharging && !checkoutOffered && !checkout?.paidAhead && !checkout?.finishable" class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13px] text-ink-700" data-cy="checkout-dialog-nothing-to-charge">
              {{ charged ? t('Charged.', 'Cobrada.') : t('Nothing to charge on this visit.', 'No hay nada que cobrar en esta visita.') }}
              <button type="button" class="ml-1 font-normal text-brand-text hover:underline" data-cy="checkout-dialog-open-billing" @click="openBilling">{{ t('Open billing', 'Abrir el cobro') }}</button>
            </p>
            <CalendarCheckoutPending
              ref="pending"
              :parts="['bono']"
              :appointment-id="a.id"
              :patient-id="a.patient_id"
              :first-name="a.patients?.first_name ?? null"
              :sticky-note="null"
              :visit-to-charge="checkoutOffered && !charged"
              :read-only="readOnly"
            />
          </div>
        </section>

        <!-- Próxima cita -->
        <section class="flex min-w-0 flex-col gap-2.5 border-t border-line bg-surface-subtle/40 p-5 md:overflow-y-auto md:border-t-0" :aria-label="t('Next visit', 'Próxima cita')" data-cy="checkout-dialog-next">
          <h3 class="text-[14px] font-semibold tracking-[-0.012em] text-ink-900">{{ t('Next visit', 'Próxima cita') }}</h3>
          <div v-if="plan" class="flex flex-col gap-1.5 rounded-ctl bg-surface-subtle px-3 py-2.5" data-cy="checkout-dialog-plan">
            <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-[13px] font-normal text-ink-900">{{ plan.name }} · {{ planLabel }}</span>
              <span v-if="visitNumber && plan.total_visits" class="shrink-0 tabular-nums text-[12px] text-ink-muted">{{ visitNumber }}/{{ plan.total_visits }}</span>
            </div>
            <div v-if="visitNumber && plan.total_visits" class="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
              <div class="h-full rounded-full bg-brand" :style="{ width: `${Math.min(100, Math.round((visitNumber / plan.total_visits) * 100))}%` }" />
            </div>
            <p v-if="nextMarker || hasNext" class="text-[12px] text-ink-muted">
              <template v-if="nextMarker">{{ t(`${nextMarker.label} on visit`, `${nextMarker.label} en la visita`) }} <span class="tabular-nums">{{ nextMarker.visit }}</span></template>
              <template v-if="nextMarker && hasNext"> · </template>
              <template v-if="hasNext">{{ t('already has', 'ya tiene') }} <span class="tabular-nums">{{ slotDay(new Date(futures[0]!.starts_at)) }} · {{ formatTime(futures[0]!.starts_at) }}</span></template>
            </p>
          </div>
          <p v-else class="text-[12.5px] text-ink-muted">{{ t('No care plan: a week on.', 'Sin plan: una semana después.') }}</p>

          <!-- The plan ends with this visit: what comes next, done by the one button. -->
          <div v-if="planChoiceShown" class="flex flex-col gap-2" data-cy="checkout-plan-next">
            <p class="text-[12.5px] text-ink-700">{{ t('The plan ends with this visit · what comes next', 'El plan acaba en esta · qué sigue') }}</p>
            <div role="radiogroup" :aria-label="t('What comes next', 'Qué sigue')" class="grid grid-cols-3 gap-1.5">
              <button
                v-for="c in PLAN_CHOICES"
                :key="c.key"
                type="button"
                role="radio"
                :aria-checked="planChoice === c.key"
                :disabled="readOnly || planApplied || busy"
                class="flex min-w-0 items-center gap-2 rounded-ctl border px-2.5 py-2 text-left text-[12.5px] disabled:cursor-default touch:min-h-11"
                :class="planChoice === c.key ? 'border-brand-tintDeepBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700 hover:bg-surface-subtle'"
                :data-cy="`checkout-plan-next-${c.key}`"
                @click="choosePlan(c.key)"
              >
                <span class="h-3.5 w-3.5 shrink-0 rounded-full border" :class="planChoice === c.key ? 'border-[4px] border-brand' : 'border-line-controlHover bg-surface'" aria-hidden="true" />
                <span class="min-w-0 truncate">{{ c.label }}</span>
              </button>
            </div>
            <p v-if="!planChoice" class="text-[12px] text-ink-muted" data-cy="checkout-plan-none">{{ t('Nothing chosen: the plan is left as it is.', 'Sin elegir: el plan se queda como está.') }}</p>
            <label v-if="templatePicker" class="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-2 text-[12px] text-ink-muted">
              {{ t('Plan', 'Plan') }}
              <select
                :value="renewal.templateId.value"
                :disabled="readOnly || planApplied || busy"
                class="h-8 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] text-ink-900 touch:h-11"
                data-cy="checkout-plan-template"
                @change="renewal.chooseTemplate(($event.target as HTMLSelectElement).value)"
              >
                <option v-for="tpl in renewal.templates.value" :key="tpl.id" :value="tpl.id">{{ tpl.name }} · {{ carePlanTemplateSummary(tpl, t) }}</option>
              </select>
            </label>
            <p v-if="discharging" class="text-[12.5px] text-ink-muted" data-cy="checkout-plan-discharge">{{ renewal.describeDischarge.value }}</p>
            <label v-if="planChoice && renewal.offerMembership.value && renewal.membership.value" class="flex items-start gap-2 text-[12.5px] text-ink-700">
              <input v-model="renewal.withMembership.value" type="checkbox" class="mt-0.5 h-4 w-4 accent-brand" :disabled="planApplied" data-cy="checkout-plan-membership" />
              <span>
                {{ t(`Paid by ${renewal.membership.value.name}`, `Con ${renewal.membership.value.name}`) }} · {{ formatMoney(renewal.membership.value.price_cents) }}{{ renewal.membershipPeriod.value }}
                <span class="block text-[12px] text-ink-muted">{{ renewal.activeMembershipId.value ? t('They already have it: the plan is paid by it.', 'Ya la tiene: el plan se paga con ella.') : t("The clinic's membership. Collected as usual, in Money.", 'La membresía de la clínica. Se cobra como siempre, en Dinero.') }}</span>
              </span>
            </label>
          </div>

          <!-- The plan chosen and when its first visit falls; "cambiar" opens its type, name and cadence. -->
          <div v-if="planFollows && !booked.length" class="flex items-center gap-2 text-[12.5px]" data-cy="checkout-plan-summary">
            <span class="min-w-0 truncate text-ink-700">{{ planNextLabel }}</span>
            <button v-if="!readOnly && !planApplied" type="button" class="shrink-0 rounded-ctlSm px-1 text-[12px] text-brand-text hover:bg-brand-tint" :aria-expanded="planEditing" data-cy="checkout-plan-change" @click="planEditing = !planEditing">
              {{ planEditing ? t('Done', 'Listo') : t('change', 'cambiar') }}
            </button>
          </div>
          <div v-if="planFollows && planEditing && !booked.length" class="flex flex-col gap-2.5 rounded-ctl border border-line p-2.5" data-cy="checkout-plan-editor">
            <label class="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-2 text-[12px] text-ink-muted">
              {{ t('Name', 'Nombre') }}
              <input v-model="renewal.name.value" class="h-8 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] text-ink-900 touch:h-11" data-cy="checkout-plan-name" />
            </label>
            <AppointmentsPlanShapeFields v-model="renewal.shape.value" cy-prefix="checkout-plan" />
          </div>

          <label v-if="!readOnly && !booked.length && nextTypes.length && !discharging && (!planFollows || planEditing)" class="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-2 text-[12px] text-ink-muted">
            {{ t('Type', 'Tipo') }}
            <select :value="nextTypeId" class="h-8 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] text-ink-900 touch:h-11" data-cy="checkout-next-type" @change="chooseNextType(($event.target as HTMLSelectElement).value)">
              <option value="">{{ t('No type', 'Sin tipo') }}</option>
              <option v-for="ty in nextTypes" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
            </select>
          </label>

          <template v-if="!discharging">
          <!-- Who with: this visit's practitioner first, others, then «Cualquiera» (canvas B, 14 Dec 2026). -->
          <div v-if="showWho && !readOnly && !booked.length" v-glide role="tablist" :aria-label="t('Who with', 'Con quién')" class="-mb-1 flex shrink-0 gap-4 overflow-x-auto border-b border-line" data-cy="checkout-next-who">
            <button
              v-for="o in whoTabs"
              :key="o.id"
              type="button"
              role="tab"
              :aria-selected="nextWho === o.id"
              class="-mb-px shrink-0 whitespace-nowrap border-b-2 py-1.5 text-[12.5px] touch:py-2.5"
              :class="nextWho === o.id ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
              :data-cy="o.id === ANY ? 'checkout-next-who-any' : o.id === DUTY ? 'checkout-next-who-duty' : `checkout-next-who-${o.id}`"
              @click="nextWho = o.id"
            >
              {{ o.name }}
            </button>
          </div>
          <div v-if="slotsLoading" class="grid grid-cols-5 gap-1.5" aria-busy="true">
            <UiSkeleton v-for="i in 15" :key="i" class="h-[30px] rounded-ctlSm" />
          </div>
          <template v-else-if="weekStart">
            <div class="flex items-center gap-1">
              <span class="min-w-0 flex-1 truncate text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted" data-cy="checkout-week-label">{{ weekLabel }}</span>
              <button type="button" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle disabled:opacity-40 touch:h-11 touch:w-11" :disabled="!canGoBack" :aria-label="t('Previous week', 'Semana anterior')" data-cy="checkout-week-prev" @click="moveWeek(-1)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
              </button>
              <button type="button" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('Next week', 'Semana siguiente')" data-cy="checkout-week-next" @click="moveWeek(1)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
              </button>
            </div>
            <div v-if="weekHasTimes" role="group" :aria-label="t('Next visits', 'Próximas citas')" class="grid gap-1.5" :style="{ gridTemplateColumns: `repeat(${week.length}, minmax(0, 1fr))` }">
              <div v-for="d in week" :key="d.day.getTime()" class="flex min-w-0 flex-col gap-1.5">
                <span class="truncate text-center text-[11.5px] font-normal capitalize text-ink-700">{{ slotDay(d.day) }}</span>
                <button
                  v-for="s in d.slots"
                  :key="s.at.getTime()"
                  type="button"
                  role="checkbox"
                  :aria-checked="s.state === 'picked'"
                  :aria-label="`${slotDay(s.at)} ${formatTime(s.at)}${s.initials ? ` · ${s.initials}` : ''}${s.state === 'busy' ? ` · ${t('taken', 'ocupado')}` : s.state === 'plan' ? ` · ${t('the plan\'s', 'la del plan')}` : ''}`"
                  :disabled="s.state === 'busy' || readOnly || !!booked.length"
                  class="flex w-full flex-col items-center justify-center rounded-ctlSm border tabular-nums text-[11.5px]"
                  :style="{ height: s.initials ? '40px' : '30px' }"
                  :class="{
                    'border-brand bg-brand font-normal text-brand-on': s.state === 'picked',
                    'cursor-not-allowed border-line-faint bg-surface-subtle text-ink-faint line-through': s.state === 'busy',
                    'border-dashed border-brand-tintDeepBorder text-brand-text hover:bg-brand-tint': s.state === 'plan',
                    'border-line-control bg-surface text-ink-700 hover:bg-surface-subtle': s.state === 'free',
                  }"
                  data-cy="checkout-slot"
                  :data-state="s.state"
                  :data-who="s.who ?? ''"
                  @click="pick(s.at, s.who)"
                >
                  <span>{{ formatTime(s.at) }}</span>
                  <span v-if="s.initials" class="text-[9.5px] leading-tight" :class="s.state === 'picked' ? 'opacity-80' : 'text-ink-faint'">{{ s.initials }}</span>
                </button>
              </div>
            </div>
            <button
              v-if="weekHasTimes && (hasMoreTimes || moreTimes)"
              type="button"
              class="-mt-0.5 self-start rounded-ctlSm px-1 text-[12px] text-ink-muted underline-offset-2 hover:text-ink-900 hover:underline"
              :aria-expanded="moreTimes"
              data-cy="checkout-more-times"
              @click="moreTimes = !moreTimes"
            >
              {{ moreTimes ? t('Fewer times', 'Menos horas') : t('More times', 'Más horas') }}
            </button>
            <p v-if="!weekHasTimes" class="text-[13px] text-ink-muted" data-cy="checkout-week-empty">{{ nextWho === DUTY ? t('No places left this week.', 'No quedan plazas esta semana.') : nextWho === ANY && showWho ? t('Nobody has free time this week.', 'Nadie tiene huecos libres esta semana.') : t('No free time this week for this practitioner.', 'No hay huecos libres esta semana para este profesional.') }}</p>
          </template>
          <p v-if="!readOnly && !booked.length && !picked.length" class="text-[12px] text-ink-muted" data-cy="checkout-pick-hint">
            {{ hasNext ? t('They already have a visit booked; tick a time to book another.', 'Ya tiene próxima cita; marca una hora para reservar otra.') : t('No time ticked: tick one to book it.', 'Ninguna hora marcada: marca una para reservarla.') }}
          </p>
          <p v-else-if="!readOnly && !booked.length" class="text-[12px] text-ink-muted" data-cy="checkout-pick-more">
            {{ t('Tick more times to book several.', 'Marca más horas para reservar varias.') }}
          </p>
          <!-- As used as the week's times, so a full-width button, not a link
          (14 Dec 2026) -- but drawn like the times above it, in a hairline:
          the black outline outweighed the window's own primary button. -->
          <button
            v-if="!readOnly && !booked.length"
            type="button"
            class="flex h-9 w-full items-center justify-center gap-2 rounded-ctl border border-line-control bg-surface text-[12.5px] font-normal text-ink-700 hover:bg-surface-subtle hover:text-ink-900 touch:h-11"
            data-cy="checkout-book-on-calendar"
            @click="bookOnCalendar"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
            {{ t('Pick on the calendar', 'Elegir en el calendario') }}
          </button>
          <div v-if="!readOnly && !booked.length" class="flex flex-col gap-1">
            <label class="flex items-center gap-3 text-[12.5px] text-ink-muted">
              <span class="flex-1">{{ t('Send WhatsApp confirmation', 'Enviar confirmación por WhatsApp') }}</span>
              <UiSwitch v-model="sendConfirmation" :aria-label="t('Send WhatsApp confirmation', 'Enviar confirmación por WhatsApp')" data-cy="checkout-send-confirmation" />
            </label>
            <!-- The clinic's own "booked" automations go with the switch, on or off. -->
            <p v-if="bookedAutomationList" class="text-[12px] leading-snug text-ink-muted" data-cy="checkout-booked-automations">
              {{ sendConfirmation ? t(`Also sent: ${bookedAutomationList}`, `También se envía: ${bookedAutomationList}`) : t(`Not sent either: ${bookedAutomationList}`, `Tampoco se enviará: ${bookedAutomationList}`) }}
            </p>
          </div>
          </template>
          <p v-if="booked.length === 1" class="rounded-ctl border border-success-border bg-success-bg px-3 py-2 text-[13px] font-semibold text-success-text" data-cy="checkout-dialog-booked">{{ t(`Booked ${whenLabel(booked[0]!)}`, `Reservada ${whenLabel(booked[0]!)}`) }}</p>
          <p v-else-if="booked.length" class="rounded-ctl border border-success-border bg-success-bg px-3 py-2 text-[13px] font-semibold text-success-text" data-cy="checkout-dialog-booked">{{ t(`${booked.length} visits booked`, `${booked.length} citas reservadas`) }}</p>

          <h4 class="mt-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Their upcoming visits', 'Sus próximas citas') }}</h4>
          <ul v-if="futures.length || picked.length" class="flex flex-col gap-1.5" data-cy="checkout-dialog-futures">
            <!-- Each in its type's colour, as the patient record's Citas tab marks them. -->
            <li v-for="f in futures" :key="f.id" class="relative flex items-center gap-2 rounded-ctl border border-line bg-surface py-1.5 pl-4 pr-2.5" data-cy="checkout-dialog-future">
              <UiAppointmentTypeBar :color="f.appointment_types?.color" />
              <div class="min-w-0 flex-1">
                <p class="text-[13px] font-normal text-ink-900"><span class="capitalize">{{ slotDay(new Date(f.starts_at)) }}</span> · <span class="tabular-nums">{{ formatTime(f.starts_at) }}</span></p>
                <p class="truncate text-[12px] text-ink-muted">{{ f.appointment_types?.name ?? t('Appointment', 'Cita') }}<template v-if="f.team_members?.full_name"> · {{ f.team_members.full_name }}</template></p>
              </div>
              <UiBtn v-if="!readOnly" size="sm" :data-cy="`checkout-dialog-move-${f.id}`" @click="emit('reschedule', f.id)">{{ t('Move', 'Mover') }}</UiBtn>
            </li>
            <!-- What the button is about to book, where it will sit. -->
            <li v-for="p in picked" :key="p.getTime()" class="relative flex items-center gap-2 rounded-ctl border border-dashed border-brand-tintDeepBorder bg-brand-tint py-1.5 pl-4 pr-2.5" data-cy="checkout-dialog-new">
              <UiAppointmentTypeBar :color="nextType?.color" />
              <!-- Two lines, as the visits already booked above: when, then what and who with. -->
              <div class="min-w-0 flex-1">
                <p class="text-[13px] font-normal text-brand-text"><span class="capitalize">{{ slotDay(p) }}</span> · <span class="tabular-nums">{{ formatTime(p) }}</span></p>
                <p class="truncate text-[12px] text-ink-muted" data-cy="checkout-dialog-new-what">{{ [nextTypeName, showWho ? (whoOf(p) ? nameOf(whoOf(p)) : nextOnDuty ? t('On duty', 'De turno') : '') : '', roomChoosable(p) ? '' : roomNameOf(roomOf(p))].filter(Boolean).join(' · ') }}</p>
                <p v-if="roomChoosable(p) && roomWhy(p)" class="truncate text-[12px] text-ink-muted" data-cy="checkout-dialog-new-room-why">{{ roomWhy(p) }}</p>
              </div>
              <!-- Its room, changeable: the free ones then, and «Sin asignar». -->
              <select
                v-if="roomChoosable(p)"
                class="h-8 w-[5.75rem] shrink-0 rounded-ctl border border-line-control bg-surface px-1.5 text-[12.5px] text-ink-700 touch:h-11"
                :disabled="readOnly || busy"
                :aria-label="t(`Room for ${whenLabel(p)}`, `Sala de ${whenLabel(p)}`)"
                :data-room="roomOf(p) ?? ''"
                data-cy="checkout-dialog-new-room"
                @change="chooseRoom(p, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="r in roomOptions(p)" :key="r.id" :value="r.id" :selected="r.id === roomOf(p)">{{ r.name }}</option>
                <option value="" :selected="!roomOf(p)">{{ t('Unassigned', 'Sin asignar') }}</option>
              </select>
              <UiPill tone="brand">{{ t('new', 'nueva') }}</UiPill>
              <!-- A time picked on the calendar may be in a week not on screen: untick it here. -->
              <button
                v-if="!readOnly"
                type="button"
                class="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11"
                :disabled="busy"
                :aria-label="t(`Untick ${whenLabel(p)}`, `Desmarcar ${whenLabel(p)}`)"
                data-cy="checkout-dialog-new-remove"
                @click="pick(p)"
              >
                <UiCloseIcon />
              </button>
            </li>
          </ul>
          <p v-else class="text-[12.5px] text-ink-muted">{{ t('Nothing booked after today.', 'No tiene nada reservado después de hoy.') }}</p>
        </section>
      </div>

      <!-- The visit ended another way, as icons; and the one button. -->
      <footer class="flex flex-wrap items-center gap-2 border-t border-line bg-surface-subtle/40 px-5 py-3 md:px-6">
        <div v-if="canNoShow || canMove || canCancel || canDelete" class="flex items-center gap-0.5">
          <button v-if="canNoShow" type="button" :disabled="citaPanel?.busy" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11" :title="t('No-show', 'No vino')" :aria-label="t('Mark as a no-show', 'Marcar que no vino')" data-cy="checkout-dialog-no-show" @click="noShow">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6.5" cy="5.5" r="2.75" /><path d="M1.5 13.5c.6-2.5 2.6-4 5-4 1.3 0 2.4.4 3.3 1.1M11 9.5l3.5 3.5M14.5 9.5L11 13" /></svg>
          </button>
          <button v-if="canMove" type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11" :title="t('Move the appointment', 'Mover la cita')" :aria-label="t('Move the appointment', 'Mover la cita')" data-cy="checkout-dialog-move" @click="emit('reschedule', a.id)">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="1.5" /><path d="M2 6.5h12M5 1.5v3M11 1.5v3M6 10.5h4M8.5 9l1.5 1.5L8.5 12" /></svg>
          </button>
          <button v-if="canCancel" type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11" :title="t('Cancel the appointment…', 'Cancelar la cita…')" :aria-label="t('Cancel the appointment…', 'Cancelar la cita…')" data-cy="checkout-dialog-cancel" @click="cancelling = true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="1.5" /><path d="M2 6.5h12M5 1.5v3M11 1.5v3M6.5 8.75l3 3M9.5 8.75l-3 3" /></svg>
          </button>
          <button v-if="canDelete" type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11" :title="t('Delete the appointment', 'Eliminar la cita')" :aria-label="t('Delete the appointment', 'Eliminar la cita')" data-cy="checkout-dialog-delete" @click="askDelete">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5" /></svg>
          </button>
        </div>
        <p v-if="error" role="alert" class="min-w-0 flex-1 text-[13px] text-danger-text" data-cy="checkout-dialog-error">{{ error }}</p>
        <span v-else class="flex-1" />
        <!-- While the detailed charge is open, its own button charges; this one
             stays for what else is ticked (the next visits, the plan), and once
             the visit is charged there -- 0 € included -- to close. It used to
             be gone whenever the detailed charge was open, so a visit repriced
             to 0 € there could not book its next visit. -->
        <template v-if="billingOpen && !charged && nothingToDo" />
        <template v-else-if="leadsWithCheckin">
          <!-- The clinic checks patients in and this one has not been: that
               leads, and the charge waits beside it for when they come out
               (or for now, if they pay first). -->
          <UiBtn class="!h-10" :disabled="busy || chargeBlocked" :title="primaryDescription" data-cy="checkout-dialog-charge" @click="run">{{ primaryLabel }}</UiBtn>
          <button
            type="button"
            class="flex h-11 items-center rounded-ctl bg-brand px-5 text-[14px] font-semibold text-brand-on hover:bg-brand-hover disabled:opacity-60"
            :disabled="busy"
            data-cy="checkout-dialog-checkin"
            @click="checkIn"
          >
            {{ marking ? t('Working…', 'Un momento…') : t('Mark arrived', 'Marcar llegada') }}
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="flex h-11 items-center rounded-ctl bg-brand px-5 text-[14px] font-semibold text-brand-on hover:bg-brand-hover disabled:opacity-60"
            :disabled="busy || chargeBlocked"
            :title="primaryDescription"
            data-cy="checkout-dialog-primary"
            @click="run"
          >
            {{ primaryLabel }}
          </button>
        </template>
      </footer>
      </template>
    </section>

    <UiConfirmDialog
      v-if="deleteOpen"
      tone="danger"
      :title="t('Delete this appointment?', '¿Eliminar esta cita?')"
      :confirm-label="t('Delete appointment', 'Eliminar cita')"
      :cancel-label="t('Keep it', 'Mantenerla')"
      :busy="deleting"
      @confirm="confirmDelete"
      @cancel="deleteOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('It disappears from the calendar. To keep a record of it, cancel it or mark it as a no-show instead.', 'Desaparece del calendario. Para que quede constancia, cancélala o márcala como «No vino».') }}</p>
    </UiConfirmDialog>
  </div>
</template>
