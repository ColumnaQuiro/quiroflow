<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { bonoNextSessionCents } from '~/utils/visitCharging'
import type { BusinessHours } from '~/utils/businessHours'
import { hoursKnownOn, practitionerWindowsOn, withinWindows } from '~/utils/businessHours'
import { effectiveDuration, type AppointmentTypeOverride } from '~/utils/appointmentOverrides'
import { hasArrived, isUnconfirmedStage, nextStepWithin, pendingFormsLabel, stageTrackFor, trackIndex } from '~/utils/appointmentStage'
import { matchingMove, parseActivitySummary, type ActivityChange } from '~/utils/appointmentActivity'
import type { VisitPayment } from '~/utils/visitPayment'
import type { MoveClash } from '~/utils/moveClash'
import type { BlockView } from '~/components/calendar/AppointmentBlock.vue'
import type { StageFacts } from '~/composables/useAppointmentStage'
import type { Database } from '~/types/database.types'

type AppointmentUpdate = Database['public']['Tables']['appointments']['Update']

// An existing appointment, opened. Replaces the calendar's use of
// the old AppointmentModal's edit mode, whose Status dropdown made every change of
// state -- arrived, cancelled, no-show -- the same anonymous select, and
// whose form showed the time and room fields first although they are the
// thing least often changed once a visit exists.
//
// The header repeats the hover card's facts in the same order (a touch
// screen has no hover card, so this is where they are seen). Resumen then
// answers, in order: where the patient is and the one next step, the money,
// the notes, the messages already sent. The consequential actions --
// cancel, no-show, move -- sit in the footer, each its own button.

export interface PanelAppointment extends StageFacts {
  id: string
  patient_id: string
  /** Its clinic; the calendar can show several at once («Todas las clínicas»). */
  clinic_id?: string | null
  room_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  status: string
  source: string
  note: string | null
  same_day_info_sent_at: string | null
  created_at: string
  /** Set by "Eliminar cita". The calendar only shows such a visit with
   *  "Hide deleted" off; the panel then says so rather than offering the
   *  delete again. */
  deleted_at?: string | null
  patients: { first_name: string; last_name: string | null; sticky_note: string | null; pending_forms?: number; red_flags?: string | null; tags?: string[] } | null
  appointment_types: { name: string; color: string } | null
  team_members: { full_name: string } | null
}
/** One line of the visit's audit trail (audit_logs), as the History tab reads it. */
export interface PanelActivityRow {
  summary: string
  created_at: string
  /** 'receptionist' for what the AI receptionist did on its own (receptionistAudit.ts). */
  actor: string | null
  team_members: { full_name: string } | null
}
interface RoomOption { id: string; name: string }
interface TypeOption { id: string; name: string; duration_minutes: number; color: string }
interface MemberOption { id: string; full_name: string; business_hours?: unknown }

const props = defineProps<{
  appointment: PanelAppointment
  view: BlockView
  payment: VisitPayment
  rooms: RoomOption[]
  appointmentTypes: TypeOption[]
  teamMembers: MemberOption[]
  overrides: AppointmentTypeOverride[]
  priceCents: number
  /** The tab to open on: the flow tracker's "Cobrar" opens straight on Cobro. */
  initialTab?: 'summary' | 'billing' | 'history'
  /**
   * Hide "Mover…". It hands the visit to the calendar's reschedule mode,
   * which only exists on the calendar, so elsewhere (the practitioner's day)
   * it goes; "Cambiar" still edits the time inline there. Phrased as a
   * negative on purpose: Vue reads an absent boolean prop as false, so the
   * calendar -- which passes nothing -- keeps the button.
   */
  noMove?: boolean
  /**
   * Drawn as the "La cita" tab of the visit's window (CheckoutDialog) instead
   * of a side panel: no scrim, no fixed position, no focus trap, and none of
   * what the window already has -- its header, the quick checkout, the money
   * (the window's Cobro tab), the footer's actions (the window's footer calls
   * them through defineExpose). The history is drawn below the summary.
   */
  embedded?: boolean
  /**
   * Embedded as the first column of the visit's window, beside its Cobro and
   * Próxima cita (canvas "Popup de la cita en una sola vista", option A): the
   * facts and their edit, flags and notes only. Where the visit stands, the
   * messages sent and its history are the window's one-line history (it
   * reads them through defineExpose), and the certificate and the undo
   * actions are in its "⋯" menu.
   */
  column?: boolean
  /** The audit trail, when whoever opened the panel has already loaded it; absent, the panel reads it. */
  activity?: PanelActivityRow[]
}>()
const emit = defineEmits<{ close: []; changed: []; reschedule: []; 'book-next': [] }>()

// An online visit opens its videoconsulta from here (pages/videoconsulta).
// Inside the checkout dialog (`column`) the dialog's header offers it.
const videoVisit = useVideoVisit(() => props.appointment.id)

// Justificante de asistencia (server/api/appointments/[id]/attendance-certificate).
// Opened rather than downloaded where the browser allows it, because the
// next thing anyone does with it is print it for the patient.
const certificateBusy = ref(false)
async function downloadCertificate() {
  certificateBusy.value = true
  try {
    const blob = await useStaffFetch<Blob>(`/api/appointments/${props.appointment.id}/attendance-certificate`, { responseType: 'blob' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `justificante-${props.appointment.starts_at.slice(0, 10)}.pdf`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch (e: any) {
    useToast().showToast(e?.data?.statusMessage ?? t('Could not prepare the certificate.', 'No se pudo preparar el justificante.'), 'error')
  } finally {
    certificateBusy.value = false
  }
}

const supabase = useSupabaseClient()
const store = useAccountStore()
// Whether this patient is getting our WhatsApps at all (useWhatsappReach): a
// reminder that never arrived is the likeliest reason a visit is missed.
const { unreachableSince } = useWhatsappReach(() => ({ accountId: store.accountId, patientId: props.appointment.patient_id, appointmentId: props.appointment.id }))
const unreachableText = computed(() => (unreachableSince.value ? whatsappUnreachableText(unreachableSince.value, t) : null))
const { fire } = useAutomations()
const t = useT()
const { formatShortDate, formatWeekdayDate } = useDates()
const { stageLabel, stageLine, when } = useStageLabels()
const { facts, refresh: refreshFacts } = useAppointmentFacts(() => props.appointment)
// Credit and the pack's rate: kept off the block on purpose, stated here.
const { availableCents, activePackages, refresh: refreshMoney } = usePatientFinancialSummary(() => props.appointment.patient_id)

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'), () => !props.embedded)
// On a phone the panel is full screen and the next step lives in the footer,
// under the thumb, instead of halfway down the summary (canvas: PhoneAppointment).
const isPhone = useMediaQuery('(max-width: 639px)')

const tab = ref<'summary' | 'billing' | 'history'>(props.initialTab ?? 'summary')
// Cancelling is a step inside this panel, not a dialog on top of it.
const step = ref<'main' | 'cancel'>('main')
const busy = ref(false)
const error = ref('')

// After a write the panel waits for the calendar to hand it the row back
// (emit('changed') -> the grid reloads -> a new `appointment`). Until then the
// stage buttons still offer the step just taken: on a slow connection a second
// tap on "Check in" wrote a later arrival time over the first and fired the
// check-in automation twice. So busy holds until the fresh row arrives, or for
// a few seconds if that reload never lands.
let holdTimer: ReturnType<typeof setTimeout> | undefined
function holdUntilRefreshed() {
  busy.value = true
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => (busy.value = false), 4000)
}
watch(
  () => props.appointment,
  () => {
    if (holdTimer === undefined) return
    clearTimeout(holdTimer)
    holdTimer = undefined
    busy.value = false
  },
)
onBeforeUnmount(() => clearTimeout(holdTimer))

// An update RLS refuses is not an error: it matches no rows and answers
// success. Every write here reads its row back and says so when there is none.
const NOT_CHANGED = () =>
  t(
    "Nothing was changed. You don't have permission to change this appointment, or it was deleted meanwhile.",
    'No se ha cambiado nada. No tienes permiso para cambiar esta cita, o se ha eliminado mientras tanto.',
  )

const stage = computed(() => props.view.stage)
const roomName = computed(() => props.rooms.find((r) => r.id === props.appointment.room_id)?.name ?? t('No room', 'Sin sala'))
const initials = computed(() => {
  const p = props.appointment.patients
  return nameInitials(p) || '?'
})
const headerSub = computed(() => {
  const f = facts.value
  if (!f) return '\u00A0'
  const parts = [
    t(`${f.visits} ${f.visits === 1 ? 'visit' : 'visits'}`, `${f.visits} ${f.visits === 1 ? 'visita' : 'visitas'}`),
    f.nextVisitAt
      ? t(`next ${formatShortDate(f.nextVisitAt)} ${formatTime(f.nextVisitAt)}`, `próxima ${formatShortDate(f.nextVisitAt)} ${formatTime(f.nextVisitAt)}`)
      : t('no next visit', 'sin próxima cita'),
  ]
  if (f.phone) parts.push(f.phone)
  return parts.join(' · ')
})
const typeColor = computed(() => props.appointment.appointment_types?.color || 'rgb(var(--color-brand))')

// --- Inline edit ("Cambiar"): time, type, room, practitioner ---------------
const editing = ref(false)
function pad(n: number) {
  return String(n).padStart(2, '0')
}
const form = reactive({ date: '', time: '', duration: 30, typeId: '', roomId: '', practitionerId: '' })
function startEdit() {
  const s = new Date(props.appointment.starts_at)
  form.date = `${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`
  form.time = `${pad(s.getHours())}:${pad(s.getMinutes())}`
  form.duration = Math.round((new Date(props.appointment.ends_at).getTime() - s.getTime()) / 60000)
  form.typeId = props.appointment.appointment_type_id ?? ''
  form.roomId = props.appointment.room_id ?? ''
  form.practitionerId = props.appointment.practitioner_id ?? ''
  editing.value = true
}
watch(
  () => [form.typeId, form.practitionerId],
  ([typeId, practId], old) => {
    if (!editing.value || !old || (typeId === old[0] && practId === old[1])) return
    const type = props.appointmentTypes.find((x) => x.id === typeId)
    if (type) form.duration = effectiveDuration(type.duration_minutes, typeId, practId, props.overrides)
  },
)
// The visit's own clinic's hours, which need not be the sidebar's clinic.
const visitClinicId = computed(() => props.appointment.clinic_id ?? store.currentClinicId)
// «Sala abierta»: with nobody on it, a type on duty is whoever is there then.
const onDuty = useOnDuty(supabase, () => store.accountId)
onMounted(() => void onDuty.ensure())
function outsideHours(at: Date) {
  const clinicHours = store.clinics.find((c) => c.id === visitClinicId.value)?.business_hours as BusinessHours | null | undefined
  const practitionerHours = (props.teamMembers.find((m) => m.id === form.practitionerId)?.business_hours ?? null) as BusinessHours | null
  if (!hoursKnownOn(at, clinicHours, practitionerHours)) return false
  return !withinWindows(at.getHours() * 60 + at.getMinutes(), practitionerWindowsOn(at, clinicHours, practitionerHours))
}
// The blocked time the new time, room or practitioner would land in, asked
// before saving -- as a drag on the calendar asks (CalendarMoveClashDialog).
const { findMoveClashes } = useMoveClashCheck()
const editClashes = ref<MoveClash[] | null>(null)
const outOfHoursAsk = ref(false)
async function saveEdit() {
  error.value = ''
  const startsAt = new Date(`${form.date}T${form.time}`)
  const endsAt = new Date(startsAt.getTime() + form.duration * 60000)
  if (outsideHours(startsAt) || outsideHours(new Date(endsAt.getTime() - 1))) {
    // Asked in UiConfirmDialog; placeEdit carries on from a yes.
    outOfHoursAsk.value = true
    return
  }
  await placeEdit()
}
async function placeEdit() {
  outOfHoursAsk.value = false
  const startsAt = new Date(`${form.date}T${form.time}`)
  const endsAt = new Date(startsAt.getTime() + form.duration * 60000)
  // Instants, not strings: Postgres and toISOString() spell the same moment
  // differently, and comparing the strings marked every edit as a move.
  const same = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()
  const placed =
    !same(startsAt.toISOString(), props.appointment.starts_at) ||
    !same(endsAt.toISOString(), props.appointment.ends_at) ||
    (form.roomId || null) !== props.appointment.room_id ||
    (form.practitionerId || null) !== props.appointment.practitioner_id
  // Only when the visit is put somewhere else: changing just its type must not
  // re-ask about blocked time it was put in on purpose.
  if (placed) {
    busy.value = true
    const clashes = await findMoveClashes({ appointmentId: props.appointment.id, practitionerId: form.practitionerId || null, roomId: form.roomId || null, clinicId: visitClinicId.value, startsAt, endsAt })
    busy.value = false
    if (clashes.length) {
      editClashes.value = clashes
      return
    }
  }
  await commitEdit()
}
async function commitEdit() {
  editClashes.value = null
  const startsAt = new Date(`${form.date}T${form.time}`)
  const endsAt = new Date(startsAt.getTime() + form.duration * 60000)
  // A new start is a move; a longer or shorter visit starting when it did is
  // not -- the patient is still expected when they were told.
  const timeChanged = new Date(props.appointment.starts_at).getTime() !== startsAt.getTime()
  busy.value = true
  const { data: changedRows, error: e } = await supabase
    .from('appointments')
    .update({
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      appointment_type_id: form.typeId || null,
      room_id: form.roomId || null,
      practitioner_id: form.practitionerId || null,
      ...(timeChanged ? { rescheduled: true } : {}),
    })
    .eq('id', props.appointment.id)
    .select('id')
  busy.value = false
  if (e || !changedRows?.length) {
    error.value = e ? e.message : NOT_CHANGED()
    return
  }
  if (timeChanged) {
    // Logged as a drag or "Mover…" logs it (pages/calendar.vue,
    // confirmReschedule): without the row the move was missing from the
    // visit's history and from the calendar's "moved from here" markers.
    // No reason is asked here, so none is recorded. Best-effort, as there:
    // the move itself has been saved.
    const { error: logError } = await supabase.from('appointment_reschedules').insert({
      account_id: store.accountId!,
      appointment_id: props.appointment.id,
      from_starts_at: props.appointment.starts_at,
      to_starts_at: startsAt.toISOString(),
      created_by: store.teamMember?.id ?? null,
    })
    if (logError) console.error('Cambiar: reschedule not logged', logError)
    // The time it left, to the waitlist, when the clinic offers freed slots
    // automatically (offer-next decides, against the row just logged).
    else useStaffFetch('/api/waitlist/offer-next', { method: 'POST', body: { appointmentId: props.appointment.id, movedFrom: props.appointment.starts_at } }).catch(() => {})
    fire('appointment.rescheduled', { patientId: props.appointment.patient_id, appointmentId: props.appointment.id })
  }
  editing.value = false
  emit('changed')
}

// --- Stage track and the one next step --------------------------------------
// The optional steps (calendar gear > De la clínica): a clinic that marks the
// arrival sees Confirmada → Llegó → Hecha and its next-step button goes from
// "Registrar llegada" to charging; one that also marks «En consulta» sees
// Llegó → En consulta → Hecha, with "Pasa a consulta" between; one that
// marks neither is offered the charge from the start.
const clinicSteps = useCalendarClinicSettings(computed(() => store.accountId))
onMounted(() => void clinicSteps.ensure())
const flowSteps = computed(() => clinicSteps.settings.value.flowSteps as readonly string[])
const trackSteps = computed(() => {
  const a = props.appointment
  const track = stageTrackFor(flowSteps.value)
  const idx = Math.max(0, trackIndex(stage.value, track))
  const unconfirmed = isUnconfirmedStage(stage.value)
  const labels: Record<string, string> = {
    confirmed: unconfirmed ? stageLabel(stage.value) : t('Confirmed', 'Confirmada'),
    arrived: t('Arrived', 'Llegó'),
    withp: t('In session', 'En consulta'),
    completed: t('Done', 'Hecha'),
  }
  // A visit marked under the later steps without its arrival: in at the
  // first of them.
  const times: Record<string, string | null> = {
    arrived: a.checked_in_at ?? a.flow_with_practitioner_at ?? a.flow_checkout_at ?? null,
    withp: a.flow_with_practitioner_at ?? null,
  }
  return track.map((key, i) => ({
    key,
    label: labels[key]!,
    when: times[key] ? formatTime(times[key]!) : '',
    state: unconfirmed && i === 0 ? 'waiting' : i < idx ? 'done' : i === idx ? 'current' : 'next',
  })).filter((s) => s.key === 'confirmed' || s.key === 'completed' || flowSteps.value.includes(s.key) || s.state === 'current')
})
const onTrack = computed(() => stage.value !== 'noshow' && stage.value !== 'cancelled')
const next = computed(() => nextStepWithin(stage.value, flowSteps.value))
// In the building with the receipt already paid there is nothing to charge,
// only the visit to close. It happens at a clinic charging in PracticeHub: the
// sync brings the paid receipt in and, before it learned to close the visit
// too (practiceHubClosesVisit), left it open with "Paid" on one line and a
// Charge button under it. Not while the rest of a deposit is still to charge.
const inBuilding = computed(() => stage.value === 'arrived' || stage.value === 'withp' || stage.value === 'checkout')
const paidAtCheckout = computed(() => inBuilding.value && props.payment.kind === 'settled' && !checkoutOffered.value)
const nextLabel = computed(() => {
  switch (next.value) {
    case 'checkin':
      return t('Check in', 'Registrar llegada')
    case 'withp':
      return t('Into session', 'Pasa a consulta')
    case 'charge':
      if (paidAtCheckout.value) return t('Mark as done', 'Marcar como hecha')
      // With the checkout on this screen, the tab is where the receipt is.
      return checkoutOffered.value ? t('Receipt details', 'Detalle del cobro') : t('Charge', 'Cobrar')
    default:
      return ''
  }
})
// Undo the last step, for the tap that landed on the wrong patient. Only a
// step this screen could have made: a visit still carrying the retired
// "Pasa a cobro" timestamp would stay where it is with the field cleared.
const undoable = computed(() => {
  if (props.appointment.status !== 'booked') return null
  const a = props.appointment
  if (a.flow_with_practitioner_at && !a.flow_checkout_at) return { field: 'flow_with_practitioner_at' as const, label: t('Undo session', 'Deshacer consulta') }
  if (a.checked_in_at && !a.flow_with_practitioner_at && !a.flow_checkout_at) return { field: 'checked_in_at' as const, label: t('Undo arrival', 'Deshacer llegada') }
  return null
})

async function update(values: AppointmentUpdate) {
  // The buttons are disabled while busy; this covers the shortcut and any
  // path that reaches here between a click and the re-render.
  if (busy.value) return false
  busy.value = true
  error.value = ''
  const { data, error: e } = await supabase.from('appointments').update(values).eq('id', props.appointment.id).select('id')
  if (e || !data?.length) {
    busy.value = false
    error.value = e ? e.message : NOT_CHANGED()
    return false
  }
  holdUntilRefreshed()
  emit('changed')
  return true
}
async function advance() {
  const now = new Date().toISOString()
  switch (next.value) {
    case 'checkin':
      if (await update({ checked_in_at: now })) fire('appointment.checked_in', { patientId: props.appointment.patient_id, appointmentId: props.appointment.id })
      return
    case 'withp':
      await update({ flow_with_practitioner_at: now })
      return
    case 'charge':
      if (paidAtCheckout.value) await markDone()
      else tab.value = 'billing'
  }
}
function undo() {
  if (undoable.value) update({ [undoable.value.field]: null })
}
// "a" takes the next step and "p" opens Cobro, while this panel is the
// dialog on top (useShortcuts; listed under "?").
useShortcuts(
  {
    a: () => {
      if (step.value === 'main' && next.value && !readOnly.value && !busy.value) advance()
    },
    p: () => {
      if (step.value === 'main') tab.value = 'billing'
    },
  },
  { within: panel },
)
// Confirmed by phone or at the desk, rather than by replying to WhatsApp.
function markConfirmed() {
  update({ confirmation_status: 'confirmed' })
}
// In the building with nothing to charge (a bono visit, a courtesy): done.
async function markDone() {
  if (await update({ status: 'completed' })) fire('appointment.completed', { patientId: props.appointment.patient_id, appointmentId: props.appointment.id })
}
// Undo a visit completed by mistake -- the step-by-step undo above stops at
// 'completed', which is where a wrong tap does the most damage: one
// patient's visit was drawn from their bono on the wrong day and there was no
// way back. undo_visit (20261006170032) reopens it, gives the bono session
// back and voids that session's charge, all or nothing. A visit paid in money
// is refused: that is a refund, from the patient's Money tab.
const canUndoVisit = computed(() => props.appointment.status === 'completed' && !readOnly.value)
const undoVisitOpen = ref(false)
async function undoVisit() {
  busy.value = true
  error.value = ''
  const { error: e } = await supabase.rpc('undo_visit', { p_appointment_id: props.appointment.id })
  busy.value = false
  undoVisitOpen.value = false
  if (e) {
    error.value = undoVisitError(e.hint, e.message)
    return
  }
  refreshFacts()
  refreshMoney()
  emit('changed')
}
function undoVisitError(hint: string | null | undefined, message: string) {
  switch (hint) {
    case 'has_payment':
      return t(
        "This visit has a payment recorded, so it can't be undone here. Refund the payment from the patient's Money tab first.",
        'Esta visita tiene un pago registrado y no se puede deshacer aquí. Devuelve antes el pago desde la pestaña Dinero de la ficha.',
      )
    case 'invoice':
      return t(
        "You can't void this visit's charge: your role only edits receipts on the day they were made. Ask someone who can edit past receipts.",
        'No puedes anular el cargo de esta visita: tu rol solo edita recibos del mismo día. Pídeselo a alguien que pueda editar recibos anteriores.',
      )
    case 'bono':
    case 'bono_session':
      return t("Your role can't give sessions back to a bono.", 'Tu rol no permite devolver sesiones a un bono.')
    case 'not_completed':
      return t('This visit is no longer marked done.', 'Esta visita ya no está marcada como hecha.')
    default:
      return message
  }
}

// --- Money --------------------------------------------------------------------
const methodLabel = (m: string) => ({ cash: t('cash', 'efectivo'), card: t('card', 'tarjeta'), transfer: t('transfer', 'transferencia'), bizum: 'Bizum' })[m] ?? m
const visitMoney = computed<{ title: string; sub: string; right?: string; tone: 'ok' | 'due' | 'muted' }>(() => {
  const p = props.payment
  // The calendar's view.bono is the patient's newest bono of their OWN; the
  // checkout offers every one they can draw from, a family bono shared with
  // them included. Before the visit is drawn, describe what the checkout will
  // offer: two or more is the front desk's choice, so none is named here, and
  // a patient whose only bono is a shared one still shows it.
  const live = activePackages.value
  if (p.kind === 'none' && !props.view.bono?.drawn && live.length > 1) {
    const left = live.reduce((n, x) => n + Math.max(0, x.sessions_total - x.sessions_used), 0)
    return {
      title: t(`${live.length} bonos`, `${live.length} bonos`),
      sub: t('choose which one at checkout', 'elige cuál al cobrar'),
      right: t(`${left} sessions left`, `quedan ${left} sesiones`),
      tone: 'ok',
    }
  }
  const only = live[0]
  const bono = props.view.bono?.drawn
    ? props.view.bono
    : p.kind === 'none' && live.length === 1 && only
      ? { packageName: only.package_name, remaining: only.sessions_total - only.sessions_used, total: only.sessions_total, drawn: false }
      : props.view.bono
  if (bono) {
    // The rate the session is charged at is the bono's, not the type's --
    // the same rounding AppointmentBillingTab bills it with, last-session
    // remainder included (utils/visitCharging bonoNextSessionCents).
    const pack = live.length === 1 ? only : (live.find((x) => x.package_name === bono.packageName) ?? only)
    const rate = !bono.drawn && pack?.sessions_total ? formatMoney(bonoNextSessionCents(pack)) : null
    return {
      title: bono.packageName,
      sub: bono.drawn ? t('session used', 'sesión descontada') : rate ? t(`uses 1 session at ${rate}`, `se descuenta 1 sesión a ${rate}`) : t('uses 1 session', 'se descuenta 1 sesión'),
      right: t(`${bono.remaining} of ${bono.total} left`, `quedan ${bono.remaining} de ${bono.total}`),
      tone: 'ok',
    }
  }
  switch (p.kind) {
    case 'settled':
      return { title: t('Paid', 'Cobrada'), sub: [p.methods.map(methodLabel).join(' + '), p.facturaNumber ?? p.invoiceNumber].join(' · '), tone: 'ok' }
    case 'unpaid':
      return { title: t(`Not paid · ${formatMoney(p.totalCents)}`, `Sin cobrar · ${formatMoney(p.totalCents)}`), sub: p.invoiceNumber, tone: 'due' }
    case 'void':
      return { title: t('Charge voided', 'Cargo anulado'), sub: p.invoiceNumber, tone: 'muted' }
    default:
      return { title: t('Not charged yet', 'Sin cobrar todavía'), sub: props.priceCents ? t(`${formatMoney(props.priceCents)} at checkout`, `${formatMoney(props.priceCents)} al cobrar`) : '', tone: 'muted' }
  }
})
const unpaidList = computed(() =>
  (facts.value?.unpaid ?? []).map((u) => `${u.typeName ? `${u.typeName} ` : ''}${formatShortDate(u.at)}`).join(' · '),
)

// --- Notes ----------------------------------------------------------------------
const stickyNote = ref(props.appointment.patients?.sticky_note ?? '')
const visitNote = ref(props.appointment.note ?? '')
watch(
  () => props.appointment.id,
  () => {
    stickyNote.value = props.appointment.patients?.sticky_note ?? ''
    visitNote.value = props.appointment.note ?? ''
  },
)
const savedNote = ref<'sticky' | 'visit' | null>(null)
// Both notes save on blur and used to say "saved" whatever the database
// answered -- a dropped connection or a role that cannot edit patients lost
// the note while the panel reported it kept. The text stays in the box on a
// failure, so leaving the field again is the retry.
const unsavedNote = ref<'sticky' | 'visit' | null>(null)
async function saveSticky() {
  if ((props.appointment.patients?.sticky_note ?? '') === stickyNote.value) return
  const { data, error: e } = await supabase.from('patients').update({ sticky_note: stickyNote.value.trim() || null }).eq('id', props.appointment.patient_id).select('id')
  if (e || !data?.length) {
    unsavedNote.value = 'sticky'
    return
  }
  unsavedNote.value = null
  savedNote.value = 'sticky'
  emit('changed')
}
async function saveVisitNote() {
  if ((props.appointment.note ?? '') === visitNote.value) return
  const { data, error: e } = await supabase.from('appointments').update({ note: visitNote.value.trim() || null }).eq('id', props.appointment.id).select('id')
  if (e || !data?.length) {
    unsavedNote.value = 'visit'
    return
  }
  unsavedNote.value = null
  savedNote.value = 'visit'
  emit('changed')
}

// --- Messages sent, and the history tab ------------------------------------------
const messages = computed(() =>
  [
    { at: props.appointment.confirmation_sent_at, label: t('Confirmation', 'Confirmación') },
    { at: props.appointment.reminder_sent_at, label: t('Reminder', 'Recordatorio') },
    { at: props.appointment.same_day_info_sent_at, label: t('Same-day info', 'Info del día') },
  ].filter((m): m is { at: string; label: string } => !!m.at),
)
// Who changed what: audit_logs, written by fn_audit_log for every change to
// the status, time, practitioner, room or type (utils/appointmentActivity).
// It was the old hover card's "Recent activity"; the card became read-only
// and one-beat, so the trail lives here now, where there is room for it.
type ActivityRow = PanelActivityRow
const activity = ref<ActivityRow[]>(props.activity ?? [])
// A screen that loaded this one visit (useAppointmentPanelLoader) already has
// the trail from the same request, and reloads it after every change; the
// calendar passes nothing, and the panel reads it itself.
watch(
  () => props.activity,
  (rows) => {
    if (rows) activity.value = rows
  },
)
// On opening it comes with everything else the visit's window reads
// (useAppointmentOpen); after a change to the same visit, the trail alone is
// read again.
const open = useAppointmentOpen()
// Closed, it forgets what it read: opened again, it shows what is true then.
onBeforeUnmount(() => open.forget(props.appointment.id))
let activityReadFor: string | null = null
async function loadActivity() {
  if (props.activity) return
  const id = props.appointment.id
  const again = activityReadFor === id
  activityReadFor = id
  const data = await open.load(id, again ? { parts: ['activity'], fresh: true } : {}).catch(() => null)
  if (props.appointment.id !== id) return
  activity.value = (data?.activity as ActivityRow[] | null | undefined) ?? []
}
// Every write in this panel comes back as a new appointment prop, so a change
// to any logged field reloads the trail.
watch(
  () => [props.appointment.id, props.appointment.status, props.appointment.starts_at, props.appointment.room_id, props.appointment.practitioner_id, props.appointment.appointment_type_id].join('|'),
  () => loadActivity().catch((e) => console.error('appointment panel: activity failed', e)),
  { immediate: true },
)

function statusChangeText(from: string, to: string) {
  switch (to) {
    case 'cancelled':
      return t('Cancelled', 'Cancelada')
    case 'no_show':
      return t('Marked no-show', 'Marcada como no vino')
    case 'completed':
      return t('Marked done', 'Marcada como hecha')
    case 'booked':
      return from === 'completed' ? t('Visit undone', 'Visita deshecha') : t('Restored', 'Reactivada')
    default:
      return t(`Status: ${statusName(from)} → ${statusName(to)}`, `Estado: ${statusName(from)} → ${statusName(to)}`)
  }
}
// The stored status, in words; anything unrecognised keeps its raw value.
function statusName(status: string) {
  switch (status) {
    case 'booked':
      return t('booked', 'reservada')
    case 'completed':
      return t('done', 'hecha')
    case 'cancelled':
      return t('cancelled', 'cancelada')
    case 'no_show':
      return t('no-show', 'no vino')
    default:
      return status
  }
}
function activityText(change: ActivityChange): string {
  switch (change.kind) {
    case 'status':
      return statusChangeText(change.from, change.to)
    case 'time':
      return t('Time changed', 'Hora cambiada')
    case 'practitioner':
      return t('Practitioner changed', 'Profesional cambiado')
    case 'room':
      return t('Room changed', 'Sala cambiada')
    case 'type':
      return t('Type changed', 'Tipo cambiado')
    case 'deleted':
      return t('Deleted', 'Eliminada')
    case 'other':
      return change.text
    default:
      return ''
  }
}

interface HistoryEvent {
  at: string
  text: string
  /** Who did it, when the audit trail knows. */
  who?: string
  /** One of the clinic's steps (arrived, in session, to checkout): the window's history line draws those from the track instead. */
  flow?: boolean
}
const history = computed(() => {
  const a = props.appointment
  // No team member on an audit row: nobody signed in made it. For the
  // booking itself on an online visit that is the patient; otherwise the
  // importer or an automation.
  // The AI receptionist signs its own changes (receptionistAudit.ts).
  const whoOf = (row: ActivityRow, booking = false) =>
    row.team_members?.full_name ??
    (row.actor === 'receptionist'
      ? t('AI receptionist', 'Recepcionista IA')
      : booking && a.source === 'online'
        ? t('The patient, online', 'El paciente, online')
        : t('System', 'Sistema'))

  const created = activity.value.find((r) => parseActivitySummary(r.summary).some((c) => c.kind === 'created'))
  const bookedText =
    a.source === 'online' ? t('Booked online', 'Reservada online') : a.source === 'receptionist' ? t('Booked by the AI receptionist', 'Reservada por la recepcionista IA') : t('Booked', 'Reservada')
  const events: HistoryEvent[] = [{ at: a.created_at, text: bookedText, who: created ? whoOf(created, true) : undefined }]
  for (const m of messages.value) events.push({ at: m.at, text: t(`${m.label} sent`, `${m.label} enviada`) })
  const moves = (facts.value?.reschedules ?? []).map((r) => {
    const ev: HistoryEvent = { at: r.at, text: t(`Moved from ${formatWeekdayDate(r.from)} ${formatTime(r.from)} to ${formatWeekdayDate(r.to)} ${formatTime(r.to)}`, `Movida del ${formatWeekdayDate(r.from)} ${formatTime(r.from)} al ${formatWeekdayDate(r.to)} ${formatTime(r.to)}`) }
    events.push(ev)
    return ev
  })
  for (const row of activity.value) {
    for (const change of parseActivitySummary(row.summary)) {
      if (change.kind === 'created') continue
      // A move already printed from appointment_reschedules, with its exact
      // times: the audit row only says who made it.
      if (change.kind === 'time') {
        const move = matchingMove(row.created_at, moves)
        if (move) {
          move.who = whoOf(row)
          continue
        }
      }
      events.push({ at: row.created_at, text: activityText(change), who: whoOf(row) })
    }
  }
  if (a.checked_in_at) events.push({ at: a.checked_in_at, text: t('Arrived', 'Llegó'), flow: true })
  // Marked under the steps retired on 6 Dec 2026: still part of what happened.
  if (a.flow_with_practitioner_at) events.push({ at: a.flow_with_practitioner_at, text: t('Into session', 'Pasó a consulta'), flow: true })
  if (a.flow_checkout_at) events.push({ at: a.flow_checkout_at, text: t('To checkout', 'Pasó a cobro'), flow: true })
  return events.sort((x, y) => y.at.localeCompare(x.at))
})

// --- Footer actions ---------------------------------------------------------------
// The missed-appointment fee from Settings > Changes & cancellations, offered once
// the visit is marked a no-show, as the cancel step offers its own: nothing,
// onto the balance, or charged to the card on file (which online booking can
// ask for). Both go through /api/appointments/cancellation-fee (kind
// 'missed'), so the invoice and the charge cannot disagree. The card is only
// offered to someone who may see it (billing_config, as card-details checks).
const missedFee = ref<{ cents: number; card: { brand: string; last4: string } | null } | null>(null)
const missedFeeBusy = ref(false)
const missedFeeResult = ref('')
async function maybeApplyMissedFee() {
  const feeCents = await missedAppointmentFeeCents(supabase, store.accountId!)
  if (!feeCents) return
  const res = await useStaffFetch<{ card: { brand: string; last4: string } | null }>('/api/stripe/card-details', { method: 'POST', body: { patientId: props.appointment.patient_id } }).catch(() => ({ card: null }))
  missedFee.value = { cents: feeCents, card: can('billing_access') ? (res?.card ?? null) : null }
}
async function applyMissedFee(charge: 'balance' | 'card') {
  missedFeeBusy.value = true
  try {
    const r = await useStaffFetch<{ charged: boolean; reason?: string }>('/api/appointments/cancellation-fee', { method: 'POST', body: { appointmentId: props.appointment.id, charge, kind: 'missed' } })
    missedFeeResult.value = charge === 'card' && !r.charged
      ? t('The card was declined; the fee is on their balance.', 'La tarjeta fue rechazada; el cargo queda en su saldo.')
      : charge === 'card'
        ? t('Fee charged to the card.', 'Cargo cobrado a la tarjeta.')
        : t('Fee added to their balance.', 'Cargo añadido a su saldo.')
    missedFee.value = null
    emit('changed')
  } catch {
    missedFeeResult.value = t("Couldn't add the fee. Try again.", 'No se ha podido añadir el cargo. Inténtalo de nuevo.')
  } finally {
    missedFeeBusy.value = false
  }
}
function cancelAppointment() {
  step.value = 'cancel'
}
function onCancelled() {
  emit('changed')
  emit('close')
}
async function markNoShow() {
  if (!(await update({ status: 'no_show' }))) return
  fire('appointment.no_show', { patientId: props.appointment.patient_id, appointmentId: props.appointment.id })
  await maybeApplyMissedFee()
}
const deleteOpen = ref(false)
/** Soft delete, so "Hide deleted" has a row to hide. True when it was deleted. */
async function remove(): Promise<boolean> {
  deleteOpen.value = false
  const ok = await update({ deleted_at: new Date().toISOString() })
  if (!ok) return false
  // A bono session drawn on it before it happened goes back to the bono, with
  // its charge voided, as a cancellation gives it back: deleted, the visit
  // will never take it. No session, nothing happens; a completed visit is not
  // touched (return_visit_bono_session).
  if (props.appointment.status !== 'completed') {
    const { error: returnError } = await supabase.rpc('return_visit_bono_session', { p_appointment_id: props.appointment.id })
    if (returnError) useToast().showToast(t(`Deleted, but its bono session did not go back: ${returnError.message}`, `Eliminada, pero su sesión de bono no ha vuelto al bono: ${returnError.message}`), 'error', 10000)
  }
  emit('close')
  return true
}

// A read-only calendar (calendar_read_only) sees the appointment and can
// charge it, but not change it. The database refused those writes already
// (0047), so every control below used to be a button that failed when
// pressed; now they are not offered. Deleting also needs appointments_delete,
// which the database checks too (20260925074722).
const { can, restricted } = usePermission()
const readOnly = computed(() => restricted('calendar_read_only'))
const canDelete = computed(() => !readOnly.value && can('appointments_delete') && !props.appointment.deleted_at)

function onBillingCompleted() {
  refreshFacts()
  refreshMoney()
  emit('changed')
}
const canAct = computed(() => props.appointment.status === 'booked' && !readOnly.value)
// The checkout on the first screen (CalendarVisitCheckout). While it is
// offered, "Procesar" is this screen's one filled button and the flow step
// beside the track steps down to an outline: the track is for clinics that
// follow the patient through the building, not a toll on the way to charging.
const checkoutOffered = ref(false)
const showsCheckout = computed(() => props.appointment.status === 'booked' || props.appointment.status === 'completed')
watch(showsCheckout, (v) => {
  if (!v) checkoutOffered.value = false
})

// The care plan's re-exam, booked as some other type: one click puts it right.
// Only the type -- the time and length the patient was given stay as they are.
async function useExpectedType() {
  const typeId = props.view.marker?.expectedTypeId
  if (typeId && (await update({ appointment_type_id: typeId }))) emit('changed')
}

// What the visit's window (CheckoutDialog) calls from its own footer when this
// is its "La cita" tab: the same writes the side panel's footer makes. The
// window asks "Delete this appointment?" itself and calls `remove` on a yes:
// this panel's own question is drawn inside the "La cita" tab, which is hidden
// (v-show) while the footer's menu is used from Salida or Cobro -- so it opened
// where nobody could see it, the click did nothing, and the visit stayed.
defineExpose({
  markNoShow,
  remove,
  downloadCertificate,
  canAct,
  canDelete,
  arrived: computed(() => hasArrived(stage.value)),
  busy,
  certificateBusy,
  // The window's one-line history (column mode): where the visit stands and
  // what happened to it, and the actions that sat under the track.
  history,
  trackSteps,
  onTrack,
  stageTitle: computed(() => stageLine(props.appointment, stage.value).title),
  unconfirmed: computed(() => !readOnly.value && isUnconfirmedStage(stage.value)),
  markConfirmed,
  canMarkDone: computed(() => !readOnly.value && inBuilding.value && !paidAtCheckout.value),
  markDone,
  undoable: computed(() => (readOnly.value ? null : undoable.value)),
  undo,
  canUndoVisit,
  undoVisitLabel: computed(() => (props.view.bono?.drawn ? t('Remove bono · undo visit', 'Quitar bono · deshacer visita') : t('Undo visit', 'Deshacer visita'))),
  askUndoVisit: () => {
    undoVisitOpen.value = true
  },
  error,
})
</script>

<template>
  <div v-if="!embedded" class="fixed inset-0 z-40 bg-scrim/20" aria-hidden="true" @click="emit('close')" /> <!-- ui-primitives-ok: the same panel is also drawn inside the checkout, without this -->
  <div
    ref="panel"
    :role="embedded ? undefined : 'dialog'"
    :aria-modal="embedded ? undefined : 'true'"
    :aria-labelledby="embedded ? undefined : step === 'cancel' ? 'cancel-title' : 'appt-name'"
    :data-cy="embedded ? 'appt-embedded' : 'appt-sheet'"
    :tabindex="embedded ? undefined : -1"
    :class="embedded ? 'flex min-h-0 flex-1 flex-col' : 'appt-panel fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-popover outline-none sm:w-[560px]'"
  >
    <CalendarCancelStep v-if="step === 'cancel'" :appointment="appointment" :room-name="roomName" @back="step = 'main'" @close="emit('close')" @done="onCancelled" />

    <template v-else>
    <!-- Header: the hover card's facts, in the same order. -->
    <div class="shrink-0" :class="column ? '' : ['border-b border-line px-5 sm:px-6', embedded ? 'pb-3 pt-1' : 'pt-3']">
      <div v-if="!embedded" class="flex items-center justify-between">
        <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Appointment', 'Cita') }}</span>
        <button type="button" :aria-label="t('Close', 'Cerrar')" class="-mr-2.5 flex h-9 touch:h-11 w-9 touch:w-11 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle" @click="emit('close')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div v-if="!embedded" class="flex items-center gap-3">
        <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[15px] font-semibold text-brand-text">{{ initials }}</span>
        <div class="flex min-w-0 flex-1 flex-col">
          <div class="flex min-w-0 items-center gap-2">
            <h2 id="appt-name" class="truncate text-[18px] font-semibold tracking-tightTitle text-ink-900"><span class="pii">{{ view.name }}</span></h2>
            <PatientsSampleMark :patient-id="appointment.patient_id" />
          </div>
          <span class="truncate text-[12.5px] text-ink-muted" data-cy="appt-sheet-facts">{{ headerSub }}</span>
        </div>
        <NuxtLink :to="`/patients/${appointment.patient_id}`" class="flex h-9 touch:h-11 shrink-0 items-center gap-1 rounded-ctl px-3 text-[13px] font-normal text-brand-text hover:bg-brand-tint">
          {{ t('Chart', 'Ficha') }}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" /></svg>
        </NuxtLink>
      </div>

      <p v-if="appointment.deleted_at" class="mt-3 rounded-ctl border border-line-control bg-surface-subtle px-3 py-2 text-[12.5px] text-ink-600" data-cy="appt-deleted-note">
        <span class="font-normal text-ink-900">{{ t('This appointment was deleted.', 'Esta cita está eliminada.') }}</span>
        {{ t('It shows because "Hide deleted" is off in the calendar\'s display options.', 'Se ve porque «Ocultar eliminadas» está desactivado en las opciones de visualización del calendario.') }}
      </p>

      <div v-if="!editing" class="mt-3 flex items-center gap-3 rounded-ctl border border-line bg-surface-subtle px-3 py-2">
        <span class="h-2.5 w-2.5 shrink-0 rounded-[3px]" :style="{ background: typeColor }" aria-hidden="true" />
        <div class="flex min-w-0 flex-1 flex-col text-[13px]">
          <span class="font-normal text-ink-900" data-cy="appt-sheet-when">{{ formatWeekdayDate(appointment.starts_at) }} · <span class="tabular-nums font-normal">{{ formatTime(appointment.starts_at) }}–{{ formatTime(appointment.ends_at) }}</span></span>
          <span class="truncate text-ink-muted">{{ [appointment.appointment_types?.name, appointment.team_members?.full_name ?? (onDuty.isDuty(visitClinicId, appointment.appointment_type_id) ? t('On duty', 'De turno') : null), roomName].filter(Boolean).join(' · ') }}</span>
        </div>
        <button v-if="canAct" type="button" data-cy="appt-edit" class="h-9 touch:h-11 shrink-0 rounded-ctl px-3 text-[13px] font-normal text-brand-text hover:bg-brand-tint" @click="startEdit">{{ t('Change', 'Cambiar') }}</button>
      </div>
      <form v-else class="mt-3 grid grid-cols-2 gap-2.5 rounded-ctl border border-line bg-surface-subtle p-3 text-[12.5px]" data-cy="appt-edit-form" @submit.prevent="saveEdit">
        <label class="flex flex-col gap-1 font-normal text-ink-600">{{ t('Date', 'Fecha') }}<input v-model="form.date" type="date" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-700" /></label>
        <label class="flex flex-col gap-1 font-normal text-ink-600">{{ t('Time', 'Hora') }}<input v-model="form.time" type="time" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-700" /></label>
        <label class="flex flex-col gap-1 font-normal text-ink-600">{{ t('Type', 'Tipo') }}
          <select v-model="form.typeId" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700">
            <option value="">{{ t('No type', 'Sin tipo') }}</option>
            <option v-for="ty in appointmentTypes" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1 font-normal text-ink-600">{{ t('Minutes', 'Minutos') }}<input v-model.number="form.duration" type="number" min="5" step="5" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-700" /></label>
        <label class="flex flex-col gap-1 font-normal text-ink-600">{{ t('Room', 'Sala') }}
          <select v-model="form.roomId" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700">
            <option value="">{{ t('No room', 'Sin sala') }}</option>
            <option v-for="r in rooms" :key="r.id" :value="r.id">{{ r.name }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1 font-normal text-ink-600">{{ t('Practitioner', 'Profesional') }}
          <select v-model="form.practitionerId" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700">
            <option value="">{{ onDuty.isDuty(visitClinicId, form.typeId) ? t('On duty', 'De turno') : t('No practitioner', 'Sin profesional') }}</option>
            <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
          </select>
        </label>
        <div class="col-span-2 flex justify-end gap-2">
          <UiBtn variant="secondary" type="button" @click="editing = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
          <UiBtn variant="primary" type="submit" :disabled="busy" data-cy="appt-edit-save">{{ t('Save', 'Guardar') }}</UiBtn>
        </div>
      </form>

      <div
        v-if="view.marker && !editing"
        class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-ctl border px-3 py-2 text-[12.5px]"
        :class="view.marker.mismatch ? 'border-warning-border bg-warning-bg text-warning-text' : 'border-brand-tintBorder bg-brand-tint text-brand-text'"
        data-cy="appt-marker"
        :data-mismatch="view.marker.mismatch ? 'true' : undefined"
      >
        <CalendarVisitMarkerIcon :size="14" />
        <span class="font-normal">{{ t(`Visit ${view.marker.visit} of the plan · ${view.marker.label}`, `Visita ${view.marker.visit} del plan · ${view.marker.label}`) }}</span>
        <span v-if="view.marker.mismatch" class="w-full" data-cy="appt-marker-mismatch">
          {{
            t(
              `The plan books it as ${view.marker.expectedTypeName}; this is booked as ${appointment.appointment_types?.name ?? 'no type'}.`,
              `El plan la reserva como ${view.marker.expectedTypeName}; esta está como ${appointment.appointment_types?.name ?? 'sin tipo'}.`,
            )
          }}
        </span>
        <button v-if="view.marker.mismatch && canAct" type="button" :disabled="busy" class="font-normal underline hover:no-underline" data-cy="appt-marker-fix" @click="useExpectedType">
          {{ t(`Change to ${view.marker.expectedTypeName}`, `Cambiar a ${view.marker.expectedTypeName}`) }}
        </button>
      </div>

      <div v-if="!embedded" v-glide role="tablist" class="mt-3 flex gap-1">
        <button
          v-for="k in (['summary', 'billing', 'history'] as const)"
          :key="k"
          type="button"
          role="tab"
          :aria-selected="tab === k"
          :data-cy="`appt-tab-${k}`"
          class="-mb-px flex h-9 touch:h-11 items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-normal"
          :class="tab === k ? 'border-brand text-brand-text' : 'border-transparent text-ink-muted hover:text-ink-700'"
          @click="tab = k"
        >
          {{ k === 'summary' ? t('Summary', 'Resumen') : k === 'billing' ? t('Billing', 'Cobro') : t('History', 'Historial') }}
          <span v-if="k === 'billing' && (payment.kind === 'unpaid' || view.owesCents > 0)" class="h-1.5 w-1.5 rounded-full bg-danger-text" aria-hidden="true" />
          <UiPill v-if="k === 'history'" class="tabular-nums">{{ history.length }}</UiPill>
        </button>
      </div>
    </div>

    <div :class="column ? 'pt-3' : 'min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6'">
      <p v-if="error" class="mb-3 rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ error }}</p>

      <!-- Embedded: two columns on a wide window, each section kept whole. -->
      <div v-if="tab === 'summary'" :class="column ? 'flex flex-col gap-4' : embedded ? 'md:columns-2 md:gap-8 [&>*]:mb-6 [&>*]:break-inside-avoid' : 'flex flex-col gap-6'">
        <CalendarVisitCheckout
          v-if="showsCheckout && !embedded"
          :key="appointment.id"
          :appointment-id="appointment.id"
          :patient-id="appointment.patient_id"
          :appointment-type-name="appointment.appointment_types?.name"
          :appointment-type-price-cents="priceCents"
          :status="appointment.status"
          :checked-in-at="appointment.checked_in_at"
          :starts-at="appointment.starts_at"
          @completed="onBillingCompleted"
          @details="tab = 'billing'"
          @offered="checkoutOffered = $event"
        />

        <NuxtLink
          v-if="!column && videoVisit.online.value && appointment.status === 'booked'"
          :to="videoVisit.href.value"
          class="flex h-10 items-center justify-center gap-2 rounded-ctl bg-brand text-[14px] text-brand-on hover:bg-brand-hover touch:h-11"
          data-cy="panel-video"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.5" /><path d="M10.5 7l4-2.5v7l-4-2.5" stroke-linejoin="round" /></svg>
          {{ t('Open the video call', 'Abrir la videoconsulta') }}
        </NuxtLink>
        <!-- Where it stands: status + confirmation + flow, one track. -->
        <section>
          <template v-if="!column">
          <h3 class="mb-2.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Where it stands', 'En qué punto está') }}</h3>
          <ol v-if="onTrack" class="grid gap-1.5" :style="{ gridTemplateColumns: `repeat(${trackSteps.length}, minmax(0, 1fr))` }" :aria-label="t('Appointment stage', 'Estado de la cita')" data-cy="stage-track">
            <li v-for="s in trackSteps" :key="s.key" class="flex min-w-0 flex-col gap-1" :data-state="s.state" :aria-current="s.state === 'current' ? 'step' : undefined">
              <span class="h-1.5 rounded-[3px]" :class="s.state === 'done' || s.state === 'current' ? 'bg-success-accent' : s.state === 'waiting' ? 'bg-warning-accent' : 'bg-line'" />
              <span class="text-[11.5px] font-normal leading-tight [overflow-wrap:anywhere] sm:text-[12.5px]" :class="s.state === 'next' ? 'text-ink-faint' : s.state === 'current' ? 'font-semibold text-success-text' : s.state === 'waiting' ? 'font-semibold text-warning-text' : 'text-ink-700'">{{ s.label }}</span>
              <span class="tabular-nums text-[11px] text-ink-muted">{{ s.when || '\u00A0' }}</span>
            </li>
          </ol>
          <p v-else class="text-[14px] font-normal text-ink-700" data-cy="stage-off-track">{{ stageLine(appointment, stage).title }}</p>
          <p v-if="onTrack && stageLine(appointment, stage).sub" class="mt-2 text-[12.5px] text-ink-muted">{{ stageLine(appointment, stage).title }} · {{ stageLine(appointment, stage).sub }}</p>

          <div v-if="!readOnly && (next || undoable || canUndoVisit || isUnconfirmedStage(stage))" class="mt-3 flex flex-wrap items-center gap-2">
            <button v-if="next && !isPhone" type="button" data-cy="advance-stage" :data-next="next" :disabled="busy" class="flex h-9 touch:h-11 items-center gap-2 rounded-ctl px-4 text-[14px] disabled:opacity-60" :class="checkoutOffered ? 'border border-line-control font-semibold text-ink-700 hover:bg-surface-subtle' : 'bg-brand font-semibold text-brand-on hover:bg-brand-hover'" @click="advance">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              {{ nextLabel }}
              <kbd class="ml-0.5 rounded border border-current px-1 font-mono text-[11px] font-normal leading-4 opacity-70 [@media(pointer:coarse)]:hidden" aria-hidden="true">A</kbd>
            </button>
            <button v-if="isUnconfirmedStage(stage)" type="button" data-cy="mark-confirmed" :disabled="busy" class="h-9 touch:h-11 rounded-ctl border border-line-control px-3.5 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle" @click="markConfirmed">{{ t('Mark as confirmed', 'Marcar como confirmada') }}</button>
            <button v-if="inBuilding && !paidAtCheckout" type="button" data-cy="mark-done" :disabled="busy" class="h-9 touch:h-11 rounded-ctl border border-line-control px-3.5 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle" @click="markDone">{{ t('Done, nothing to charge', 'Hecha, sin cobro') }}</button>
            <button v-if="undoable" type="button" data-cy="undo-stage" :disabled="busy" class="h-9 touch:h-11 rounded-ctl px-3 text-[13px] font-normal text-ink-muted hover:bg-surface-subtle" @click="undo">{{ undoable.label }}</button>
            <button v-if="canUndoVisit" type="button" data-cy="undo-visit" :disabled="busy" class="h-9 touch:h-11 rounded-ctl border border-line-control px-3.5 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle" @click="undoVisitOpen = true">{{ view.bono?.drawn ? t('Remove bono · undo visit', 'Quitar bono · deshacer visita') : t('Undo visit', 'Deshacer visita') }}</button>
          </div>
          </template>

          <!-- Red flags first: the one thing about the patient that changes
               what may be done to them today. Text for clinical roles only. -->
          <div v-if="view.redFlags" class="flex items-start gap-3 rounded-ctl border border-danger-border bg-danger-bg px-3.5 py-2.5" :class="column ? '' : 'mt-3'" data-cy="appt-panel-red-flags">
            <CalendarRedFlagIcon :size="14" class="mt-[2px] shrink-0 text-danger-text" :label="t('Red flags', 'Señales rojas')" />
            <div class="flex min-w-0 flex-1 flex-col text-[12.5px]">
              <strong class="text-[13.5px] text-danger-text">{{ t('Red flags', 'Señales rojas') }}</strong>
              <span v-if="can('visit_notes_access')" class="whitespace-pre-line text-ink-700">{{ view.redFlags }}</span>
              <span v-else class="text-ink-500">{{ t('On the clinical record. Let the practitioner know.', 'En la ficha clínica. Avisa al profesional.') }}</span>
            </div>
          </div>
          <div v-if="view.tags?.length" class="mt-3 flex flex-wrap gap-1.5" data-cy="appt-panel-tags">
            <span v-for="tag in view.tags" :key="tag" class="rounded-pill border border-line bg-chip-bg px-2.5 py-0.5 text-[12px] font-normal text-ink-700">{{ tag }}</span>
          </div>

          <!-- Forms sent and not filled in: a patient like that often does not
               come, so it sits with the visit's standing, not in a tab. -->
          <div v-if="view.pendingForms > 0 && !column" class="mt-3 flex items-center gap-3 rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-2.5" data-cy="appt-panel-forms">
            <div class="flex min-w-0 flex-1 flex-col text-[12.5px]">
              <strong class="text-[13.5px] text-warning-text">{{ pendingFormsLabel(view.pendingForms, t) }}</strong>
              <span class="text-ink-500">{{ stage === 'arrived' ? t('They can fill it in at reception before going in.', 'Puede rellenarlo en recepción antes de pasar.') : t('Sent and still awaiting the patient. Worth a call to check they are coming.', 'Enviado y aún pendiente del paciente. Conviene llamar para confirmar que viene.') }}</span>
            </div>
            <NuxtLink :to="`/patients/${appointment.patient_id}?tab=attachments`" data-cy="appt-panel-forms-open" class="flex h-9 touch:h-11 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-3 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle">
              {{ t('See forms', 'Ver formularios') }}
            </NuxtLink>
          </div>
          <!-- Our WhatsApps are not reaching them, so the reminder for this
               visit has not either: only a call tells them it is on. -->
          <div v-if="unreachableText && appointment.status === 'booked'" class="mt-3 rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-2.5 text-[12.5px]" data-cy="appt-panel-no-whatsapp">
            <strong class="block text-[13.5px] text-warning-text">{{ unreachableText.title }}</strong>
            <span class="text-ink-500">{{ unreachableText.detail }}</span>
          </div>
        </section>

        <!-- Money: this visit, and the patient's balance beside it. Embedded,
             the window's Cobro tab says it. -->
        <section v-if="!embedded">
          <h3 class="mb-2.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Money', 'Dinero') }}</h3>
          <div class="overflow-hidden rounded-card border border-line">
            <div class="flex items-center gap-3 px-3.5 py-3" data-cy="visit-money">
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="text-[12px] text-ink-muted">{{ t('This visit', 'Esta visita') }}</span>
                <span class="text-[14px] font-normal" :class="visitMoney.tone === 'due' ? 'text-danger-text' : 'text-ink-900'">{{ visitMoney.title }}<span v-if="visitMoney.sub" class="font-normal text-ink-muted"> · {{ visitMoney.sub }}</span></span>
              </div>
              <span v-if="visitMoney.right" class="shrink-0 rounded-[6px] border border-brand-tintBorder bg-brand-tint px-2 py-1 text-[12px] font-normal text-brand-text">{{ visitMoney.right }}</span>
            </div>
            <div class="flex items-center gap-3 border-t px-3.5 py-3" :class="view.owesCents > 0 ? 'border-danger-border bg-danger-bg' : 'border-line-divider'" data-cy="patient-balance">
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="text-[12px] text-ink-muted">{{ t('Patient balance', 'Saldo del paciente') }}</span>
                <span v-if="view.owesCents > 0" class="text-[15px] font-semibold text-danger-text">{{ t(`Owes ${formatMoney(view.owesCents)}`, `Debe ${formatMoney(view.owesCents)}`) }}</span>
                <!-- Both can be true: the balance is every charge against every
                     payment, while "available" is loose credit plus unused bono
                     value. When they disagree, say both rather than pick one. -->
                <span v-if="view.owesCents > 0 && availableCents > 0" class="text-[12.5px] font-normal text-success-text">{{ t(`${formatMoney(availableCents)} available`, `${formatMoney(availableCents)} disponible`) }}</span>
                <span v-else-if="view.owesCents <= 0 && availableCents > 0" class="text-[14px] font-normal text-success-text">{{ t(`${formatMoney(availableCents)} available`, `${formatMoney(availableCents)} disponible`) }}</span>
                <!-- Only when nothing is owed. A plain v-else also caught "owes,
                     with no credit", and put "Nothing owed" right under "Owes
                     44,00 €" on the screen the money is taken from. -->
                <span v-else-if="view.owesCents <= 0" class="text-[14px] font-normal text-ink-700">{{ t('Nothing owed', 'Sin saldo pendiente') }}</span>
                <span v-if="view.owesCents > 0 && unpaidList" class="truncate text-[12px] text-ink-500">{{ t(`${unpaidList}, unpaid`, `${unpaidList}, sin cobrar`) }}</span>
              </div>
              <NuxtLink v-if="view.owesCents > 0" :to="`/patients/${appointment.patient_id}?tab=money`" data-cy="collect-balance" class="flex h-9 touch:h-11 shrink-0 items-center rounded-ctl bg-danger-text px-3.5 text-[13.5px] font-semibold text-danger-on hover:opacity-90">
                {{ t(`Collect ${formatMoney(view.owesCents)}`, `Cobrar ${formatMoney(view.owesCents)}`) }}
              </NuxtLink>
            </div>
          </div>
        </section>

        <!-- Notes: editing lives here, not in the hover card. -->
        <section class="flex flex-col gap-3">
          <h3 class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Notes', 'Notas') }}</h3>
          <label class="flex flex-col gap-1.5 text-[12.5px] font-normal text-ink-600">
            <span>{{ t('Patient note · shows on every appointment', 'Nota del paciente · se ve en todas sus citas') }} <span v-if="unsavedNote === 'sticky'" class="font-normal text-danger-text" role="alert" data-cy="sticky-note-unsaved">· {{ t('not saved; click outside to try again', 'sin guardar; pulsa fuera para reintentar') }}</span><span v-else-if="savedNote === 'sticky'" class="font-normal text-success-text">· {{ t('saved', 'guardada') }}</span></span>
            <textarea v-model="stickyNote" rows="2" data-cy="sticky-note" class="rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[13.5px] text-ink-700 focus:border-brand focus:outline-none" @blur="saveSticky" @input="savedNote = null" />
          </label>
          <label class="flex flex-col gap-1.5 text-[12.5px] font-normal text-ink-600">
            <span>{{ t('Note for this visit', 'Nota de esta visita') }} <span v-if="unsavedNote === 'visit'" class="font-normal text-danger-text" role="alert" data-cy="visit-note-unsaved">· {{ t('not saved; click outside to try again', 'sin guardar; pulsa fuera para reintentar') }}</span><span v-else-if="savedNote === 'visit'" class="font-normal text-success-text">· {{ t('saved', 'guardada') }}</span></span>
            <textarea v-model="visitNote" rows="2" data-cy="visit-note" :readonly="readOnly" :placeholder="t('Quick note for this visit…', 'Nota rápida para esta visita…')" class="rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13.5px] text-ink-700 focus:border-brand focus:outline-none" @blur="saveVisitNote" @input="savedNote = null" />
          </label>
        </section>

        <!-- Messages: facts the row already has. -->
        <section v-if="!column">
          <h3 class="mb-2.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Messages sent', 'Avisos enviados') }}</h3>
          <div v-if="messages.length" class="flex flex-wrap gap-2" data-cy="messages-sent">
            <span v-for="m in messages" :key="m.label" class="inline-flex items-center gap-1.5 rounded-ctl border border-line bg-surface-subtle px-3 py-1.5 text-[12.5px] text-ink-700">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="text-success-accent" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              {{ m.label }} · {{ when(m.at) }}
            </span>
          </div>
          <p v-else class="text-[13px] text-ink-muted">{{ t('None yet.', 'Ninguno todavía.') }}</p>
        </section>

        <!-- The paper a patient asks for at the desk to show work or school
             they were here. Only once they have arrived: the server refuses
             a visit that did not take place. -->
        <section v-if="hasArrived(stage) && !column">
          <h3 class="mb-2.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Documents', 'Documentos') }}</h3>
          <button type="button" data-cy="attendance-certificate" :disabled="certificateBusy" class="flex h-9 touch:h-11 items-center gap-2 rounded-ctl border border-line-control px-3.5 text-[13px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-60" @click="downloadCertificate">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M9 14l2 2 4-4" /></svg>
            {{ certificateBusy ? t('Preparing…', 'Preparando…') : t('Certificate of attendance', 'Justificante de asistencia') }}
          </button>
        </section>

        <!-- Embedded there are no tabs: the visit's history is the last section. -->
        <section v-if="embedded && !column" data-cy="appt-embedded-history">
          <h3 class="mb-2.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('History', 'Historial') }}</h3>
          <ol v-if="history.length" class="flex flex-col">
            <li v-for="(e, i) in history" :key="i" class="flex gap-3 border-b border-line-divider py-2 text-[12.5px] last:border-b-0">
              <span class="w-[104px] shrink-0 tabular-nums text-[11.5px] text-ink-muted">{{ formatShortDate(e.at) }} {{ formatTime(e.at) }}</span>
              <span class="min-w-0 text-ink-700">{{ e.text }}<span v-if="e.who" class="text-ink-muted"> · {{ e.who }}</span></span>
            </li>
          </ol>
          <p v-else class="text-[13px] text-ink-muted">{{ t('None yet.', 'Ninguno todavía.') }}</p>
        </section>

        <button v-if="canDelete && !embedded" type="button" data-cy="delete-appointment" class="h-9 touch:h-11 self-start text-[12.5px] font-normal text-ink-muted underline-offset-2 hover:underline" @click="deleteOpen = true">{{ t('Delete appointment', 'Eliminar cita') }}</button>
      </div>

      <div v-else-if="tab === 'billing'">
        <CalendarAppointmentBillingTab
          :appointment-id="appointment.id"
          :patient-id="appointment.patient_id"
          :appointment-type-name="appointment.appointment_types?.name"
          :appointment-type-price-cents="priceCents"
          :status="appointment.status"
          @completed="onBillingCompleted"
        />
      </div>

      <ol v-else class="flex flex-col" data-cy="appt-history">
        <li v-for="(e, i) in history" :key="i" class="flex gap-3 border-b border-line-divider py-2.5 text-[13px] last:border-b-0">
          <span class="w-[118px] shrink-0 tabular-nums text-[12px] text-ink-muted">{{ formatShortDate(e.at) }} {{ formatTime(e.at) }}</span>
          <span class="min-w-0 text-ink-700">
            {{ e.text }}
            <span v-if="e.who" data-cy="appt-history-who" class="text-ink-muted"> · {{ e.who }}</span>
          </span>
        </li>
      </ol>
    </div>

    <!-- After a no-show: the missed-appointment fee, if the clinic has one. -->
    <div v-if="missedFee || missedFeeResult" class="shrink-0 border-t border-line bg-warning-bg px-5 py-3 sm:px-6" data-cy="missed-fee">
      <template v-if="missedFee">
        <p class="text-[13.5px] font-semibold text-ink-900">{{ t(`Missed-appointment fee: ${formatMoney(missedFee.cents)}`, `Cargo por no presentarse: ${formatMoney(missedFee.cents)}`) }}</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <button v-if="missedFee.card" type="button" class="h-9 touch:h-11 rounded-ctl bg-brand px-3 text-[13px] font-normal text-brand-on hover:bg-brand-hover disabled:opacity-60" :disabled="missedFeeBusy" data-cy="missed-fee-card" @click="applyMissedFee('card')">{{ t(`Charge ${missedFee.card.brand} ·${missedFee.card.last4}`, `Cobrar a ${missedFee.card.brand} ·${missedFee.card.last4}`) }}</button>
          <button type="button" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13px] font-normal text-ink-700 disabled:opacity-60" :disabled="missedFeeBusy" data-cy="missed-fee-balance" @click="applyMissedFee('balance')">{{ t('Add to balance', 'Añadir al saldo') }}</button>
          <button type="button" class="h-9 touch:h-11 px-2 text-[13px] text-ink-muted" :disabled="missedFeeBusy" data-cy="missed-fee-none" @click="missedFee = null">{{ t('No fee', 'Sin cargo') }}</button>
        </div>
      </template>
      <p v-else class="text-[13px] text-ink-700" data-cy="missed-fee-result">{{ missedFeeResult }}</p>
    </div>

    <!-- Footer: the consequential actions, each its own button. -->
    <div v-if="!embedded" class="appt-panel-footer flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-surface px-5 py-3 sm:px-6">
      <button v-if="next && isPhone && !readOnly" type="button" data-cy="advance-stage" :data-next="next" :disabled="busy" class="flex h-12 w-full items-center justify-center gap-2 rounded-ctl bg-brand text-[15px] font-semibold text-brand-on hover:bg-brand-hover disabled:opacity-60" @click="advance">
        {{ nextLabel }}
      </button>
      <template v-if="canAct">
        <button type="button" data-cy="cancel-appointment" :disabled="busy" class="h-9 touch:h-11 rounded-ctl border border-line-control px-3.5 text-[13.5px] font-normal text-ink-700 hover:bg-surface-subtle" @click="cancelAppointment">{{ t('Cancel appointment…', 'Cancelar cita…') }}</button>
        <button
          type="button"
          data-cy="mark-no-show"
          :disabled="busy || hasArrived(stage)"
          :title="hasArrived(stage) ? t('Already arrived', 'Ya ha llegado') : undefined"
          class="h-9 touch:h-11 rounded-ctl border border-line-control px-3.5 text-[13.5px] font-normal text-ink-700 hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
          @click="markNoShow"
        >
          {{ t('No-show', 'No vino') }}
        </button>
        <span class="grow" />
        <!-- Before the visit is processed: there, and quiet. Processing comes first. -->
        <button type="button" data-cy="book-next" data-emphasis="quiet" :title="t('Book next appointment', 'Reservar próxima cita')" :aria-label="t('Book next appointment', 'Reservar próxima cita')" class="flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl px-2.5 text-[13.5px] font-normal text-brand-text hover:bg-brand-tint" @click="emit('book-next')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('Next appointment', 'Próxima cita') }}
        </button>
        <button v-if="!noMove" type="button" data-cy="move-appointment" :disabled="busy" class="flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl border border-line-control px-3.5 text-[13.5px] font-normal text-ink-700 hover:bg-surface-subtle" @click="emit('reschedule')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h14l-4-4M20 16H6l4 4" /></svg>
          {{ t('Move…', 'Mover…') }}
        </button>
      </template>
      <p v-else-if="readOnly" class="text-[13px] text-ink-muted" data-cy="appt-read-only">{{ t('Read-only calendar: you can see this appointment but not change it.', 'Calendario de solo lectura: puedes ver esta cita pero no cambiarla.') }}</p>
      <template v-else>
        <p class="text-[13px] text-ink-muted">{{ stageLabel(stage) }}</p>
        <span class="grow" />
        <!-- Once the visit is done, booking the next one is what is left to
             do here, so it is this screen's filled button. A cancelled or
             missed visit offers it too, as an outline. -->
        <button
          type="button"
          data-cy="book-next"
          :data-emphasis="appointment.status === 'completed' ? 'primary' : 'outline'"
          class="flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl px-3.5 text-[13.5px]"
          :class="appointment.status === 'completed' ? 'bg-brand font-semibold text-brand-on hover:bg-brand-hover' : 'border border-line-control font-semibold text-ink-700 hover:bg-surface-subtle'"
          @click="emit('book-next')"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('Book next appointment', 'Reservar próxima cita') }}
        </button>
      </template>
    </div>
    </template>
  </div>

  <UiConfirmDialog
    v-if="deleteOpen"
    tone="danger"
    :title="t('Delete this appointment?', '¿Eliminar esta cita?')"
    :confirm-label="t('Delete appointment', 'Eliminar cita')"
    :cancel-label="t('Keep it', 'Mantenerla')"
    :busy="busy"
    @confirm="remove"
    @cancel="deleteOpen = false"
  >
    <p class="text-[14px] leading-relaxed text-ink-500">{{ t('It disappears from the calendar. To keep a record of it, cancel it or mark it as a no-show instead.', 'Desaparece del calendario. Para que quede constancia, cancélala o márcala como «No vino».') }}</p>
  </UiConfirmDialog>

  <UiConfirmDialog
    v-if="undoVisitOpen"
    :title="t('Undo this visit?', '¿Deshacer esta visita?')"
    :confirm-label="t('Undo visit', 'Deshacer visita')"
    :cancel-label="t('Keep it', 'Mantenerla')"
    :busy="busy"
    @confirm="undoVisit"
    @cancel="undoVisitOpen = false"
  >
    <p class="text-[14px] leading-relaxed text-ink-500">
      {{ t('It stops being marked done and goes back to the step it was on.', 'Deja de estar marcada como hecha y vuelve al paso en el que estaba.') }}
      <template v-if="view.bono?.drawn">{{ t(`The session goes back to ${view.bono.packageName} and its charge is voided.`, `La sesión vuelve a ${view.bono.packageName} y se anula su cargo.`) }}</template>
    </p>
  </UiConfirmDialog>

  <UiConfirmDialog
    v-if="outOfHoursAsk"
    :title="t('Outside working hours', 'Fuera del horario de atención')"
    :confirm-label="t('Save anyway', 'Guardar igualmente')"
    :cancel-label="t('Cancel', 'Cancelar')"
    @confirm="placeEdit"
    @cancel="outOfHoursAsk = false"
  >
    <p class="text-[14px] leading-snug text-ink-700">{{ t('This falls outside working hours. Save it anyway?', 'Esto queda fuera del horario de atención. ¿Guardarlo de todos modos?') }}</p>
  </UiConfirmDialog>

  <CalendarMoveClashDialog v-if="editClashes" :clashes="editClashes" :busy="busy" @confirm="commitEdit" @cancel="editClashes = null" />
</template>

<style scoped>
.appt-panel {
  animation: panel-in 160ms ease-out;
}
@keyframes panel-in {
  from {
    transform: translateX(24px);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}
/* Clear the home indicator on a phone, where the footer sits at the edge. */
.appt-panel-footer {
  padding-bottom: max(0.75rem, env(safe-area-inset-bottom));
}
</style>
