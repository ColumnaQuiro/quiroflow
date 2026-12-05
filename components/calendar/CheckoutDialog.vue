<script setup lang="ts">
import { salidaLeadsWith, type AppointmentStage } from '../../utils/appointmentStage'
import { formatEur, formatTime } from '../../utils/billing'
import { carePlanCadenceLabel, carePlanGapDays, type PlanCadence } from '../../utils/carePlanCadence'
import { markerForVisit, visitMarkerLabel, type CarePlanVisitMarker } from '../../utils/carePlanVisitMarkers'
import { findFreeSlots, firstClash, type Busy } from '../../utils/freeSlots'
import type { VisitPayment } from '../../utils/visitPayment'
import { effectiveDuration, type AppointmentTypeOverride } from '../../utils/appointmentOverrides'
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
// The footer button does what is ticked in one press -- "Cobrar con bono y
// reservar lun 7 · 11:20" -- where the panel took five: open, check in,
// process, book next, book. "Solo cobrar" beside it charges and books
// nothing. The steps before it (arrived, in session, to checkout) are the
// clinic's choice (accounts.calendar_flow_steps): only the ones it marks are
// drawn, each a press to mark, and none is needed -- charging is what says
// the patient came (utils/completeVisit). Where the clinic checks patients in
// and this one has not been, the main button is "Marcar llegada" instead and
// the charge sits beside it (salidaLeadsWith).
//
// Every visit opens here, and the desk works in this window: cancelling the
// visit (CancelStep: the fee and the waitlist questions) replaces it, with a
// way back. Never a side panel.

export interface CheckoutAppointment {
  id: string
  patient_id: string
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  /** When they went in with the practitioner (the flow's "Consulta"), if that step was marked. */
  flow_with_practitioner_at?: string | null
  /** When they were sent to pay (the flow's "Pasa a cobro"), if that step was marked. */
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
  /** The in-clinic steps this clinic marks (accounts.calendar_flow_steps). */
  flowSteps: readonly string[]
  /** The calendar's visible hours and slot size, for proposing the next visit. */
  dayStartHour: number
  dayEndHour: number
  stepMin: number
  /** Whether the clinic is open that day (its business hours). */
  isOpenDay: (day: Date) => boolean
  readOnly?: boolean
  /** The rest of the visit, as the "La cita" column. Absent, that column has the forms only. */
  panel?: CheckoutPanelProps | null
  /** 'cobro' (the flow tracker's "Cobrar") opens the detailed charge in the Cobro column; the others are what every visit opens on. */
  initialTab?: 'salida' | 'cita' | 'cobro'
  /** Without billing_access there is no Cobro column. A negative on purpose:
   *  an absent boolean prop reads as false, so callers that pass nothing bill. */
  noBilling?: boolean
  /**
   * The next visit's time, picked on the calendar itself ("Elegir en el
   * calendario"): the window reopens with it ticked, so its one button books
   * it -- after charging, as with a time picked from the week below -- in the
   * room it was picked in.
   */
  initialPick?: { at: string; roomId: string | null } | null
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
   * charged and the next one booked.
   */
  'book-on-calendar': []
}>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { fire } = useAutomations()
const { formatWeekdayDate, formatShortDate } = useDates()

const a = computed(() => props.appointment)
const patientName = computed(() => `${a.value.patients?.first_name ?? ''} ${a.value.patients?.last_name ?? ''}`.trim())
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

// ---- The clinic's steps -------------------------------------------------
// Marked here, they hold until the calendar reloads, so the pill shows its
// time at once.
type FlowStep = 'arrived' | 'withp' | 'checkout'
const FLOW_FIELD = { arrived: 'checked_in_at', withp: 'flow_with_practitioner_at', checkout: 'flow_checkout_at' } as const
const markedNow = ref<Partial<Record<FlowStep, string>>>({})
function markedAt(step: FlowStep): string | null {
  return markedNow.value[step] ?? a.value[FLOW_FIELD[step]] ?? null
}
const steps = computed(() =>
  (['arrived', 'withp', 'checkout'] as const)
    .filter((k) => props.flowSteps.includes(k))
    .map((k) => ({
      key: k,
      label: k === 'arrived' ? t('Arrived', 'Llegó') : k === 'withp' ? t('In session', 'Consulta') : t('To checkout', 'Pasa a cobro'),
      at: markedAt(k),
    })),
)
const isToday = computed(() => sameDay(new Date(a.value.starts_at), new Date()))
// Marking is for a visit today that is still open: done or missed, there is
// nothing left to mark, and another day's would be a time that never happened.
const canMark = computed(() => !props.readOnly && isToday.value && !charged.value && ['pending', 'online', 'resched', 'confirmed', 'arrived', 'withp', 'checkout'].includes(props.stage))
const leadsWithCheckin = computed(() => !markedAt('arrived') && !charged.value && salidaLeadsWith(props.stage, props.flowSteps, a.value.starts_at, a.value.ends_at) === 'checkin')

async function mark(step: FlowStep): Promise<boolean> {
  if (!canMark.value || markedAt(step)) return false
  const at = new Date().toISOString()
  const { data, error: err } = await supabase
    .from('appointments')
    .update(step === 'arrived' ? { checked_in_at: at } : step === 'withp' ? { flow_with_practitioner_at: at } : { flow_checkout_at: at })
    .eq('id', a.value.id)
    .is(FLOW_FIELD[step], null)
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
  process: () => Promise<boolean>
  offered: boolean
  canProcess: boolean
  summary: string
  paidAhead: boolean
  finishable: boolean
  finish: () => Promise<boolean>
  busy: boolean
} | null>(null)
const checkoutOffered = ref(false)
const charged = ref(false)
const pending = ref<{ renewal: { name: string } | null; sellRenewal: () => Promise<boolean>; busy: boolean } | null>(null)

// ---- Próxima cita ------------------------------------------------------
const ONE_OFF_STAGES = ['first_visit', 'first_visit_offer', 'report']
interface Plan extends PlanCadence {
  name: string
  total_visits: number | null
  started_at: string
  visit_markers: CarePlanVisitMarker[] | null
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
const picked = ref<Date | null>(null)
const booked = ref<Date | null>(null)
// Confirmed to the patient, as a booking from the new-appointment panel is
// (NewAppointmentPanel's "Send WhatsApp confirmation", on by default).
const sendConfirmation = ref(true)

// The next visit's type, offered from the clinic's types (the panel's list,
// archived ones out). Its length is that type's for this practitioner; the
// same type as this visit keeps this visit's length, as booking it always has.
const nextTypeId = ref('')
const nextTypeTouched = ref(false)
const nextTypes = computed(() => props.panel?.appointmentTypes ?? [])
const nextType = computed(() => nextTypes.value.find((x) => x.id === nextTypeId.value) ?? null)
const nextTypeName = computed(() => nextType.value?.name ?? (nextTypeId.value && nextTypeId.value === a.value.appointment_type_id ? (a.value.appointment_types?.name ?? '') : ''))
const nextDurationMin = computed(() => {
  const type = nextType.value
  if (!type || type.id === a.value.appointment_type_id) return durationMin.value
  return Math.max(5, effectiveDuration(type.duration_minutes, type.id, a.value.practitioner_id, props.panel?.overrides ?? []))
})
function chooseNextType(id: string) {
  nextTypeTouched.value = true
  nextTypeId.value = id
}

const planLabel = computed(() => (plan.value ? carePlanCadenceLabel(plan.value, t) : ''))
const hasNext = computed(() => futures.value.length > 0)

onMounted(async () => {
  const typeId = a.value.appointment_type_id
  const [type, plans, future, room] = await Promise.all([
    typeId ? supabase.from('appointment_types').select('stage').eq('id', typeId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase
      .from('care_plans')
      .select('name, frequency_value, frequency_unit, visits_per_period, total_visits, started_at, visit_markers')
      .eq('patient_id', a.value.patient_id)
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at, appointment_types(name, color), team_members(full_name)')
      .eq('patient_id', a.value.patient_id)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('starts_at', new Date(Math.max(Date.now(), new Date(a.value.ends_at).getTime())).toISOString())
      .order('starts_at')
      .limit(6),
    a.value.room_id ? supabase.from('calendar_resources').select('name').eq('id', a.value.room_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  carryType.value = !!typeId && !type.error && !ONE_OFF_STAGES.includes((type.data as { stage?: string } | null)?.stage ?? '')
  // The next visit is of this one's type unless the desk picks another; a
  // one-off (a first visit, a report) is not repeated, so it starts empty.
  if (!nextTypeTouched.value) nextTypeId.value = carryType.value ? (typeId ?? '') : ''
  plan.value = ((plans.data ?? [])[0] as unknown as Plan | undefined) ?? null
  futures.value = (future.data ?? []) as typeof futures.value
  roomName.value = (room.data as { name?: string | null } | null)?.name ?? null
  await Promise.all([proposeSlots(), readPlanPosition()])
})

/**
 * Where this visit sits on the plan: the Nth since it started that was not
 * cancelled, missed or deleted -- the rule care_plan_marked_visits numbers
 * visits by -- and the next marked visit after it ("Re-exam on visit 18").
 */
async function readPlanPosition() {
  const p = plan.value
  if (!p || new Date(p.started_at).getTime() > new Date(a.value.starts_at).getTime()) return
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('patient_id', a.value.patient_id)
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .gte('starts_at', p.started_at)
    .lte('starts_at', a.value.starts_at)
  visitNumber.value = count ?? 0
  if (!visitNumber.value) return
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

// ---- The week of free times ---------------------------------------------
// Monday of the week on screen, and what is booked in it for the same
// practitioner or room.
const weekStart = ref<Date | null>(null)
const weekBusy = ref<Busy[]>([])
let weekRead = 0

function mondayOf(d: Date): Date {
  const m = new Date(d)
  m.setHours(0, 0, 0, 0)
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7))
  return m
}
async function readBusy(from: Date, to: Date): Promise<Busy[]> {
  const who = [a.value.practitioner_id ? `practitioner_id.eq.${a.value.practitioner_id}` : null, a.value.room_id ? `room_id.eq.${a.value.room_id}` : null].filter(Boolean).join(',')
  if (!who) return []
  const { data } = await supabase
    .from('appointments')
    .select('starts_at, ends_at')
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .gte('ends_at', from.toISOString())
    .lte('starts_at', to.toISOString())
    .or(who)
  return ((data ?? []) as { starts_at: string; ends_at: string }[]).map((b) => ({ start: new Date(b.starts_at).getTime(), end: new Date(b.ends_at).getTime() }))
}
async function showWeek(monday: Date) {
  const read = ++weekRead
  weekStart.value = monday
  const end = new Date(monday)
  end.setDate(end.getDate() + 7)
  const busy = await readBusy(monday, end)
  if (read === weekRead) weekBusy.value = busy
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
async function proposeSlots() {
  slotsLoading.value = true
  try {
    const start = new Date(a.value.starts_at)
    const proposed = new Date(start)
    proposed.setDate(proposed.getDate() + (plan.value ? carePlanGapDays(plan.value) : 7))
    if (proposed.getTime() < Date.now()) {
      proposed.setTime(Date.now())
      proposed.setMinutes(Math.ceil(proposed.getMinutes() / props.stepMin) * props.stepMin, 0, 0)
    }
    target.value = proposed
    const from = new Date(proposed)
    from.setHours(0, 0, 0, 0)
    const to = new Date(from)
    to.setDate(to.getDate() + 14)
    const busy = await readBusy(from, to)
    const first = findFreeSlots({
      from: proposed,
      durationMin: nextDurationMin.value,
      stepMin: props.stepMin,
      // Closed days give no window; open ones use the calendar's hours.
      windowsFor: (day: Date) => (props.isOpenDay(day) ? null : []),
      busy,
      count: 1,
      days: 14,
      dayStartHour: props.dayStartHour,
      dayEndHour: props.dayEndHour,
    })[0]
    // Picked on the calendar: that one, whatever the plan proposes. Otherwise
    // nothing is ticked -- the desk chooses the time (approved 3 Dec 2026: a
    // ticked time was booked by a press meant only to charge). The plan's time
    // is drawn dashed as the suggestion.
    const fromCalendar = props.initialPick && !props.readOnly ? new Date(props.initialPick.at) : null
    picked.value = fromCalendar
    await showWeek(mondayOf(fromCalendar ?? first ?? proposed))
  } finally {
    slotsLoading.value = false
  }
}

type SlotState = 'free' | 'busy' | 'picked' | 'plan'
interface DaySlots { day: Date; slots: { at: Date; state: SlotState }[] }
const MAX_PER_DAY = 5
/**
 * Each open day of the week, with up to five times: the visit's own time of
 * day (struck through when it is taken) and the free times nearest to it, at
 * least a visit's length apart so they are real alternatives rather than the
 * same gap five minutes on. The picked time and the plan's are always in.
 */
const week = computed<DaySlots[]>(() => {
  const monday = weekStart.value
  if (!monday) return []
  const now = Date.now()
  const dur = nextDurationMin.value
  const gap = Math.max(props.stepMin, dur)
  const startOfDay = props.dayStartHour * 60
  const endOfDay = props.dayEndHour * 60
  const own = new Date(a.value.starts_at)
  const anchor = own.getHours() * 60 + own.getMinutes()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const out: DaySlots[] = []
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday)
    day.setDate(day.getDate() + i)
    if (day.getTime() < today.getTime() || !props.isOpenDay(day)) continue
    const at = (m: number) => {
      const d = new Date(day)
      d.setMinutes(m)
      return d
    }
    const isFree = (d: Date) => !firstClash(d.getTime(), d.getTime() + dur * 60000, weekBusy.value)
    const chosen: number[] = []
    if (anchor >= startOfDay && anchor + dur <= endOfDay && at(anchor).getTime() >= now) chosen.push(anchor)
    const free: number[] = []
    for (let m = startOfDay; m + dur <= endOfDay; m += props.stepMin) {
      const d = at(m)
      if (d.getTime() >= now && isFree(d)) free.push(m)
    }
    free.sort((x, y) => Math.abs(x - anchor) - Math.abs(y - anchor) || x - y)
    for (const m of free) {
      if (chosen.length >= MAX_PER_DAY) break
      if (chosen.every((c) => Math.abs(c - m) >= gap)) chosen.push(m)
    }
    for (const must of [picked.value, target.value]) {
      if (!must || !sameDay(must, day)) continue
      const m = must.getHours() * 60 + must.getMinutes()
      if (chosen.includes(m)) continue
      // In place of the time furthest from the visit's own.
      if (chosen.length >= MAX_PER_DAY) chosen.sort((x, y) => Math.abs(x - anchor) - Math.abs(y - anchor)).pop()
      chosen.push(m)
    }
    const slots = chosen
      .sort((x, y) => x - y)
      .map((m) => {
        const d = at(m)
        const state: SlotState = picked.value?.getTime() === d.getTime() ? 'picked' : !isFree(d) ? 'busy' : target.value?.getTime() === d.getTime() ? 'plan' : 'free'
        return { at: d, state }
      })
    out.push({ day, slots })
  }
  return out
})
const weekLabel = computed(() => {
  if (!weekStart.value) return ''
  const who = a.value.team_members?.full_name
  return [t(`Week of ${formatShortDate(weekStart.value)}`, `Semana del ${formatShortDate(weekStart.value)}`), who].filter(Boolean).join(' · ')
})
const weekHasTimes = computed(() => week.value.some((d) => d.slots.some((s) => s.state !== 'busy')))
function pick(at: Date) {
  if (props.readOnly || booked.value) return
  picked.value = picked.value?.getTime() === at.getTime() ? null : at
}

// ---- The one button ----------------------------------------------------
const working = ref(false)
const error = ref('')

const willCharge = computed(() => checkoutOffered.value && !charged.value && !!checkout.value?.canProcess)
const willRenew = computed(() => !!pending.value?.renewal && !props.readOnly)
// Paid ahead and now happened: nothing to charge, but the visit is still open
// (VisitCheckout's finishable), so the button closes it.
const willFinish = computed(() => !!checkout.value?.finishable && !charged.value && !props.readOnly)
const willBook = computed(() => !!picked.value && !booked.value && !props.readOnly)
const pickedLabel = computed(() => (picked.value ? `${slotDay(picked.value)} · ${formatTime(picked.value)}` : ''))

/** "Cobrar con bono, vender Bono 10 y reservar lun 7 · 11:25", from what is ticked. */
function joined(parts: string[], and: string) {
  const sentence = parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} ${and} ${parts[parts.length - 1]}`
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}
function label(book: boolean) {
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
  if (book && willBook.value) {
    en.push(`book ${pickedLabel.value}`)
    es.push(`reservar ${pickedLabel.value}`)
  }
  if (!en.length) return t('Done', 'Listo')
  return t(joined(en, 'and'), joined(es, 'y'))
}
const primaryLabel = computed(() => (working.value ? t('Working…', 'Un momento…') : label(true)))
// The second button only when it does something the first does not: charge
// (or sell) while a next visit is ticked, and book nothing.
const chargeOnlyOffered = computed(() => (willCharge.value || willRenew.value) && willBook.value)
const busy = computed(() => working.value || marking.value || !!checkout.value?.busy || !!pending.value?.busy)

async function bookNext(start: Date): Promise<boolean> {
  const end = new Date(start.getTime() + nextDurationMin.value * 60000)
  // The room of the column it was clicked in, when it is the time picked on
  // the calendar; any other time keeps this visit's room.
  const fromCalendar = props.initialPick && new Date(props.initialPick.at).getTime() === start.getTime()
  const { data: created, error: err } = await supabase
    .from('appointments')
    .insert({
      account_id: store.accountId!,
      clinic_id: store.currentClinicId!,
      patient_id: a.value.patient_id,
      room_id: fromCalendar ? props.initialPick!.roomId : a.value.room_id,
      practitioner_id: a.value.practitioner_id,
      appointment_type_id: nextTypeId.value || null,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: 'booked',
    })
    .select('id')
    .single()
  if (err || !created) {
    error.value = err?.message ?? t('Could not book the next visit.', 'No se ha podido reservar la próxima cita.')
    return false
  }
  fire('appointment.booked', { patientId: a.value.patient_id, appointmentId: created.id })
  if (sendConfirmation.value) useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: created.id } }).catch(() => {})
  booked.value = start
  return true
}

/** Does what is ticked, in order: charge, sell the renewal, book. `book` false is "Solo cobrar". */
async function run(book: boolean) {
  if (busy.value) return
  const booking = book && willBook.value
  if (!willCharge.value && !willFinish.value && !willRenew.value && !booking) {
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
    if (booking && picked.value) {
      const ok = await bookNext(picked.value)
      if (!ok) return
      emit('changed')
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

// The "La cita" column's panel: the footer's No-show, Delete and Certificate,
// the history line and the "⋯" menu's undo actions act through it (its
// defineExpose).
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
const moreItems = computed(
  () => !!citaPanel.value && (citaPanel.value.arrived || citaPanel.value.canDelete || citaPanel.value.canMarkDone || !!citaPanel.value.undoable || citaPanel.value.canUndoVisit),
)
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
const MARKABLE = ['arrived', 'withp', 'checkout'] as const
function markable(key: string): FlowStep | null {
  return (MARKABLE as readonly string[]).includes(key) && canMark.value && !markedAt(key as FlowStep) ? (key as FlowStep) : null
}
// The current step in its stage's colour, as the calendar's pill draws it:
// in session violet, to checkout amber, the rest green.
function trackTone(key: string): 'success' | 'info' | 'warning' {
  return key === 'withp' ? 'info' : key === 'checkout' ? 'warning' : 'success'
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
  deleteOpen.value = true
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
watch(billingOpen, (open) => {
  if (!open) checkoutKey.value++
})
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-6" data-cy="checkout-dialog" v-backdrop-close="() => emit('close')">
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
            <span class="truncate" data-cy="checkout-dialog-name">{{ patientName }}</span>
            <span v-if="owesCents > 0" class="rounded-pill border border-danger-border bg-danger-bg px-2 py-0.5 text-[12px] font-normal tracking-normal text-danger-text">{{ t(`Owes ${formatEur(owesCents)}`, `Debe ${formatEur(owesCents)}`) }}</span>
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
        <NuxtLink :to="`/patients/${a.patient_id}`" class="inline-flex h-8 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] font-normal text-ink-700 hover:border-line-controlHover touch:h-11" data-cy="checkout-dialog-chart">
          {{ t('Chart', 'Ficha') }}
        </NuxtLink>
        <button type="button" class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('Close', 'Cerrar')" data-cy="checkout-dialog-close" @click="emit('close')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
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
                    'rounded-pill border border-success-border bg-success-bg py-[3px] pl-[7px] pr-[9px] font-semibold text-success-text': s.state === 'current' && trackTone(s.key) === 'success',
                    'rounded-pill border border-info-border bg-info-bg py-[3px] pl-[7px] pr-[9px] font-semibold text-info-text': s.state === 'current' && trackTone(s.key) === 'info',
                    'rounded-pill border border-warning-border bg-warning-bg py-[3px] pl-[7px] pr-[9px] font-semibold text-warning-text': s.state === 'waiting' || (s.state === 'current' && trackTone(s.key) === 'warning'),
                    'text-ink-700': s.state === 'done',
                    'text-ink-faint': s.state === 'next',
                  }"
                >
                  <span
                    class="h-[7px] w-[7px] shrink-0 rounded-full"
                    :class="{
                      'bg-success-accent': s.state === 'done' || (s.state === 'current' && trackTone(s.key) === 'success'),
                      'bg-info-accent': s.state === 'current' && trackTone(s.key) === 'info',
                      'bg-warning-accent': s.state === 'waiting' || (s.state === 'current' && trackTone(s.key) === 'warning'),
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
        <button v-if="citaPanel?.unconfirmed" type="button" :disabled="citaPanel.busy" class="h-7 shrink-0 rounded-ctl border border-line-control bg-surface px-2.5 text-[12px] text-ink-700 hover:bg-surface-subtle disabled:opacity-60 touch:h-11" data-cy="mark-confirmed" @click="citaPanel.markConfirmed()">
          {{ t('Mark as confirmed', 'Marcar como confirmada') }}
        </button>
        <button
          v-if="historyAll.length"
          type="button"
          class="h-7 shrink-0 rounded-ctl px-2 text-[12.5px] text-brand-text hover:bg-brand-tint touch:h-11"
          :class="histOpen ? 'bg-brand-tint' : ''"
          :aria-expanded="histOpen"
          data-cy="checkout-dialog-history-all"
          @click="histOpen = !histOpen"
        >
          {{ t('See all', 'Ver todo') }} · <span class="tabular-nums">{{ historyAll.length }}</span>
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
              @details="billingOpen = true"
            />
            <p v-if="!checkoutOffered && !checkout?.paidAhead && !checkout?.finishable" class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13px] text-ink-700" data-cy="checkout-dialog-nothing-to-charge">
              {{ charged ? t('Charged.', 'Cobrada.') : t('Nothing to charge on this visit.', 'No hay nada que cobrar en esta visita.') }}
              <button type="button" class="ml-1 font-normal text-brand-text hover:underline" data-cy="checkout-dialog-open-billing" @click="billingOpen = true">{{ t('Open billing', 'Abrir el cobro') }}</button>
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

          <label v-if="!readOnly && !booked && nextTypes.length" class="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-2 text-[12px] text-ink-muted">
            {{ t('Type', 'Tipo') }}
            <select :value="nextTypeId" class="h-8 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] text-ink-900 touch:h-11" data-cy="checkout-next-type" @change="chooseNextType(($event.target as HTMLSelectElement).value)">
              <option value="">{{ t('No type', 'Sin tipo') }}</option>
              <option v-for="ty in nextTypes" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
            </select>
          </label>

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
            <div v-if="weekHasTimes" role="radiogroup" :aria-label="t('Next visit', 'Próxima cita')" class="grid gap-1.5" :style="{ gridTemplateColumns: `repeat(${week.length}, minmax(0, 1fr))` }">
              <div v-for="d in week" :key="d.day.getTime()" class="flex min-w-0 flex-col gap-1.5">
                <span class="truncate text-center text-[11.5px] font-normal capitalize text-ink-700">{{ slotDay(d.day) }}</span>
                <button
                  v-for="s in d.slots"
                  :key="s.at.getTime()"
                  type="button"
                  role="radio"
                  :aria-checked="s.state === 'picked'"
                  :aria-label="`${slotDay(s.at)} ${formatTime(s.at)}${s.state === 'busy' ? ` · ${t('taken', 'ocupado')}` : s.state === 'plan' ? ` · ${t('the plan\'s', 'la del plan')}` : ''}`"
                  :disabled="s.state === 'busy' || readOnly || !!booked"
                  class="h-[30px] w-full rounded-ctlSm border tabular-nums text-[11.5px]"
                  :class="{
                    'border-brand bg-brand font-normal text-brand-on': s.state === 'picked',
                    'cursor-not-allowed border-line-faint bg-surface-subtle text-ink-faint line-through': s.state === 'busy',
                    'border-dashed border-brand-tintDeepBorder text-brand-text hover:bg-brand-tint': s.state === 'plan',
                    'border-line-control bg-surface text-ink-700 hover:bg-surface-subtle': s.state === 'free',
                  }"
                  data-cy="checkout-slot"
                  :data-state="s.state"
                  @click="pick(s.at)"
                >
                  {{ formatTime(s.at) }}
                </button>
              </div>
            </div>
            <p v-else class="text-[13px] text-ink-muted" data-cy="checkout-week-empty">{{ t('No free time this week for this practitioner.', 'No hay huecos libres esta semana para este profesional.') }}</p>
          </template>
          <p v-if="!readOnly && !booked && !picked" class="text-[12px] text-ink-muted" data-cy="checkout-pick-hint">
            {{ hasNext ? t('They already have a visit booked; tick a time to book another.', 'Ya tiene próxima cita; marca una hora para reservar otra.') : t('No time ticked: tick one to book it.', 'Ninguna hora marcada: marca una para reservarla.') }}
          </p>
          <button
            v-if="!readOnly && !booked"
            type="button"
            class="-mx-1 flex items-center gap-1.5 self-start rounded-ctlSm px-1 py-1 text-[13px] font-normal text-brand-text hover:bg-brand-tint"
            data-cy="checkout-book-on-calendar"
            @click="emit('book-on-calendar')"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
            {{ t('Pick on the calendar', 'Elegir en el calendario') }}
          </button>
          <label v-if="!readOnly && !booked" class="flex items-center gap-3 text-[12.5px] text-ink-muted">
            <span class="flex-1">{{ t('Send WhatsApp confirmation', 'Enviar confirmación por WhatsApp') }}</span>
            <SettingsToggle v-model="sendConfirmation" :aria-label="t('Send WhatsApp confirmation', 'Enviar confirmación por WhatsApp')" data-cy="checkout-send-confirmation" />
          </label>
          <p v-if="booked" class="rounded-ctl border border-success-border bg-success-bg px-3 py-2 text-[13px] font-semibold text-success-text" data-cy="checkout-dialog-booked">{{ t(`Booked ${slotDay(booked)} · ${formatTime(booked)}`, `Reservada ${slotDay(booked)} · ${formatTime(booked)}`) }}</p>

          <h4 class="mt-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Their upcoming visits', 'Sus próximas citas') }}</h4>
          <ul v-if="futures.length || (picked && !booked)" class="flex flex-col gap-1.5" data-cy="checkout-dialog-futures">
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
            <li v-if="picked && !booked" class="relative flex items-center gap-2 rounded-ctl border border-dashed border-brand-tintDeepBorder bg-brand-tint py-1.5 pl-4 pr-2.5" data-cy="checkout-dialog-new">
              <UiAppointmentTypeBar :color="nextType?.color" />
              <p class="min-w-0 flex-1 text-[13px] font-normal text-brand-text"><span class="capitalize">{{ slotDay(picked) }}</span> · <span class="tabular-nums">{{ formatTime(picked) }}</span></p>
              <span class="truncate text-[12px] text-ink-muted">{{ nextTypeName }}</span>
              <UiPill tone="brand">{{ t('new', 'nueva') }}</UiPill>
            </li>
          </ul>
          <p v-else class="text-[12.5px] text-ink-muted">{{ t('Nothing booked after today.', 'No tiene nada reservado después de hoy.') }}</p>
        </section>
      </div>

      <!-- The visit's actions, and the one button. -->
      <footer class="flex flex-wrap items-center gap-2 border-t border-line bg-surface-subtle/40 px-5 py-3 md:px-6">
        <button v-if="canCancel" type="button" class="h-10 rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle touch:h-11" data-cy="checkout-dialog-cancel" @click="cancelling = true">{{ t('Cancel appointment…', 'Cancelar cita…') }}</button>
        <button v-if="canNoShow" type="button" :disabled="citaPanel?.busy" class="h-10 rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50 touch:h-11" data-cy="checkout-dialog-no-show" @click="noShow">{{ t('No-show', 'No vino') }}</button>
        <button v-if="canMove" type="button" class="h-10 rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle touch:h-11" data-cy="checkout-dialog-move" @click="emit('reschedule', a.id)">{{ t('Move…', 'Mover…') }}</button>
        <div v-if="moreItems" class="relative">
          <button type="button" class="flex h-10 w-10 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('More actions', 'Más acciones')" :aria-expanded="moreOpen" data-cy="checkout-dialog-more" @click="moreOpen = !moreOpen">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
          <div v-if="moreOpen" class="absolute bottom-full left-0 z-10 mb-1.5 flex min-w-[240px] flex-col rounded-ctl border border-line bg-surface p-1 shadow-popover" role="menu">
            <button v-if="citaPanel?.canMarkDone" type="button" role="menuitem" :disabled="citaPanel.busy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="mark-done" @click="menu(citaPanel.markDone)">
              {{ t('Done, nothing to charge', 'Hecha, sin cobro') }}
            </button>
            <button v-if="citaPanel?.undoable" type="button" role="menuitem" :disabled="citaPanel.busy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="undo-stage" @click="menu(citaPanel.undo)">
              {{ citaPanel.undoable.label }}
            </button>
            <button v-if="citaPanel?.canUndoVisit" type="button" role="menuitem" :disabled="citaPanel.busy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="undo-visit" @click="menu(citaPanel.askUndoVisit)">
              {{ citaPanel.undoVisitLabel }}
            </button>
            <button v-if="citaPanel?.arrived" type="button" role="menuitem" :disabled="citaPanel?.certificateBusy" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" data-cy="checkout-dialog-certificate" @click="certificate">
              {{ citaPanel?.certificateBusy ? t('Preparing…', 'Preparando…') : t('Certificate of attendance', 'Justificante de asistencia') }}
            </button>
            <button v-if="citaPanel?.canDelete" type="button" role="menuitem" class="flex h-10 items-center rounded-ctlSm px-3 text-left text-[13px] font-normal text-danger-text hover:bg-danger-bg" data-cy="checkout-dialog-delete" @click="askDelete">
              {{ t('Delete appointment', 'Eliminar cita') }}
            </button>
          </div>
        </div>
        <p v-if="error" role="alert" class="min-w-0 flex-1 text-[13px] text-danger-text" data-cy="checkout-dialog-error">{{ error }}</p>
        <span v-else class="flex-1" />
        <!-- While the detailed charge is open, its own button charges. -->
        <template v-if="billingOpen" />
        <template v-else-if="leadsWithCheckin">
          <!-- The clinic checks patients in and this one has not been: that
               leads, and the charge waits beside it for when they come out
               (or for now, if they pay first). -->
          <UiBtn class="!h-10" :disabled="busy" data-cy="checkout-dialog-charge" @click="run(true)">{{ primaryLabel }}</UiBtn>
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
          <UiBtn v-if="chargeOnlyOffered" class="!h-10" :disabled="busy" data-cy="checkout-dialog-charge-only" @click="run(false)">{{ t('Charge only', 'Solo cobrar') }}</UiBtn>
          <button
            type="button"
            class="flex h-11 items-center rounded-ctl bg-brand px-5 text-[14px] font-semibold text-brand-on hover:bg-brand-hover disabled:opacity-60"
            :disabled="busy"
            data-cy="checkout-dialog-primary"
            @click="run(true)"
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
