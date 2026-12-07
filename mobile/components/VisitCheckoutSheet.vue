<script setup lang="ts">
// The visit's window in the app (design E3, restyled 7 Dec 2026 to the Mi
// día redesign, canvas A5): charging it, what comes after its care plan and
// booking the next one in ONE sheet, behind one button -- "Procesar", which
// does what is ticked. The app's counterpart of the web's
// CalendarCheckoutDialog; that one is a three-column desktop window built on
// the web's account store and appointment panel, so the app keeps its own
// sheet on the same shared logic:
//
//   Cobro           how it is paid: the bono it draws, a payment method, or
//                   selling a bono -- composables/useVisitCheckout, the same
//                   charging as everywhere in the app
//   Cobrar también lo que debe   their older unpaid charges, in the same press
//                   (useRecordMoney, the record's own "Cobrar")
//   Qué sigue       only when the care plan ends with this visit: the clinic's
//                   maintenance, a new plan from its templates, or discharge
//                   (usePlanRenewal, the web's own). Maintenance is chosen to
//                   start with only after the visit screen's "Terminar visita"
//                   (`signedNoteAt`); from the agenda nothing is, so the button
//                   never starts a plan the desk did not pick.
//   Próxima cita    proposed from the care plan -- or the plan chosen above --
//                   (useNextVisitProposals); discharge books none
//   Sus próximas citas   what is booked after today, each with Mover
//
// The header carries the visit's tools as icons (the certificate of
// attendance, more actions, close) and the footer's left the ones that end it
// another way (no-show, move). Monochrome: the primary button is the only
// strong colour, the red flag the only red. Opened by a tap on a visit in the
// agenda, from Mi día ("Detalles de la cita", "No ha venido"), and by the
// visit screen's "Terminar visita" once the note is signed.
import { formatEur } from '../../utils/billing'
import { appointmentStage, hasArrived, isUnconfirmedStage, salidaLeadsWith } from '../../utils/appointmentStage'
import { carePlanGapDays } from '../../utils/carePlanCadence'
import { nextVisitInLabel } from '../../utils/planRenewal'
import { carePlanTemplateSummary } from '../../utils/carePlanTemplates'
import type { PlanNextChoice } from '../../composables/usePlanRenewal'
import { shareReportFile, shareReportMessage } from '../utils/shareReportFile'
import type { VisitBono } from '../../utils/visitPayment'

export interface CheckoutSheetVisit {
  id: string
  patient_id: string
  clinic_id?: string | null
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  confirmation_status: string | null
  source: string | null
  practitioner_id: string | null
  room_id: string | null
  appointment_type_id: string | null
  patients: { first_name: string; last_name: string | null; red_flags?: string | null } | null
  appointment_types: { name: string; color?: string | null; default_price_cents?: number | null } | null
}

const props = withDefaults(
  defineProps<{
    appointment: CheckoutSheetVisit
    practitionerName?: string | null
    /** patient_live_balances: what they owe overall. Left out, the sheet reads it itself. */
    owesCents?: number | null
    /** The bono the agenda says the visit draws, until charging has read its own. */
    bono?: VisitBono | null
    /** Forms sent and not completed (pendingFormsFlag). */
    pendingForms?: number
    /** When the visit screen's "Terminar visita" signed the note: "✓ Nota firmada · 10:21". */
    signedNoteAt?: string | null
    /** Opened from the visit screen itself: no "Abrir la visita" in its menu. */
    fromVisit?: boolean
  }>(),
  { practitionerName: null, owesCents: null, bono: null, pendingForms: 0, signedNoteAt: null, fromVisit: false },
)
const emit = defineEmits<{
  close: []
  /** Something was written: the caller reloads. */
  changed: []
  /** Finished: what was done, as a sentence and as its parts ("cobrada con bono", "reservada lun 4 · 10:00"). */
  done: [message: string, parts: string[]]
}>()

const t = useT()
const { preference: lang } = useLang()
const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()
const { ask } = useAppConfirm()
const { context, can, restricted } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const locale = computed(() => t('en-GB', 'es-ES'))
const a = computed(() => props.appointment)
const readOnly = computed(() => restricted('calendar_read_only'))
const canBook = computed(() => !!context.value && !readOnly.value && (context.value.isOwner || context.value.permissions.calendar_scope !== 'none'))

const name = computed(() => `${a.value.patients?.first_name ?? ''} ${a.value.patients?.last_name ?? ''}`.trim())
const timeLabel = (iso: string | Date) => clinicTimeLabel(new Date(iso), tz.value)
const dayLabel = (d: Date | string) => new Date(d).toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', timeZone: tz.value }).replace('.', '')
const isToday = computed(() => clinicDateOf(new Date(a.value.starts_at), tz.value) === clinicDateOf(new Date(), tz.value))
// "Ajuste hoy · 10:00 · <profesional>"
const subtitle = computed(() => {
  const type = a.value.appointment_types?.name ?? t('Appointment', 'Cita')
  const when = isToday.value ? `${type} ${t('today', 'hoy')}` : `${type} ${dayLabel(a.value.starts_at)}`
  return [when, timeLabel(a.value.starts_at), props.practitionerName].filter(Boolean).join(' · ')
})
const stage = computed(() => appointmentStage(a.value))

// What they owe overall, when the caller did not say (Mi día has no money on
// it): read here, for a role that may see it.
const owedRead = ref<number | null>(null)
onMounted(async () => {
  if (props.owesCents !== null || !can('billing_history_view')) return
  const { data } = await supabase.from('patient_live_balances').select('outstanding_cents').eq('patient_id', a.value.patient_id).maybeSingle()
  owedRead.value = Math.max(0, (data as { outstanding_cents: number | null } | null)?.outstanding_cents ?? 0)
})
const owes = computed(() => props.owesCents ?? owedRead.value ?? 0)

// The clinic's one optional step, the arrival (accounts.calendar_flow_steps):
// a tap to mark where the clinic marks it, never needed to charge. Where it
// checks patients in and this one has not been, "Marcar llegada" is the main
// button and "Procesar" sits beside it (salidaLeadsWith, as the web's window).
// A visit marked under the retired "En consulta" / "Pasa a cobro" steps
// without its arrival counts as in at the first of them.
const clinicSettings = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))
onMounted(() => void clinicSettings.ensure())
const { fire } = useAutomations()
type FlowStep = 'arrived'
const markedNow = ref<Partial<Record<FlowStep, string>>>({})
const markedAt = (k: FlowStep) => markedNow.value[k] ?? a.value.checked_in_at ?? a.value.flow_with_practitioner_at ?? a.value.flow_checkout_at ?? null
const optionalSteps = computed(() =>
  (clinicSettings.settings.value.flowSteps as readonly string[]).includes('arrived') ? [{ key: 'arrived' as const, label: t('Arrived', 'Llegó'), at: markedAt('arrived') }] : [],
)
const canMark = computed(() => !readOnly.value && isToday.value && !charged.value && ['pending', 'online', 'resched', 'confirmed', 'arrived'].includes(stage.value))
const leadsWithCheckin = computed(
  () => !markedAt('arrived') && !charged.value && salidaLeadsWith(stage.value, clinicSettings.settings.value.flowSteps, a.value.starts_at, a.value.ends_at) === 'checkin',
)
const marking = ref(false)
async function mark(k: FlowStep): Promise<boolean> {
  if (marking.value || !canMark.value || markedAt(k)) return false
  marking.value = true
  error.value = ''
  const at = new Date().toISOString()
  try {
    const { data, error: err } = await supabase
      .from('appointments')
      .update({ checked_in_at: at } as never)
      .eq('id', a.value.id)
      .is('checked_in_at', null)
      .select('id')
    if (err) {
      error.value = err.message
      return false
    }
    // No row: someone marked it first; the reload shows their time.
    if ((data ?? []).length) {
      markedNow.value = { ...markedNow.value, [k]: at }
      if (k === 'arrived') fire('appointment.checked_in', { patientId: a.value.patient_id, appointmentId: a.value.id })
    }
    emit('changed')
    return true
  } finally {
    marking.value = false
  }
}
async function checkIn() {
  if (await mark('arrived')) emit('done', t('Marked as arrived.', 'Llegada marcada.'), [])
}

// -- Cobro: the visit screen's own checkout (composables/useVisitCheckout) ------
const charged = ref(false)
const co = useVisitCheckout({
  appointmentId: a.value.id,
  appointment: () => a.value,
  onCompleted: () => emit('changed'),
})
const {
  activePackages,
  paymentMethods,
  spendableCreditCents,
  saving,
  error: chargeError,
  canSellBono,
  bonoTemplates,
  invoice,
  chargingReady,
  processing,
  checkoutOffered,
  ahead,
  aheadOffered,
  startChargeAhead,
  paidAhead,
  finishable,
  finishing,
  checkoutChoice,
  checkoutMethod,
  dueCents,
  services,
  extras,
  moneyCents,
  canAddService,
  addExtra,
  takeOffExtra,
  freeVisit,
  canTakeMoney,
  useCredit,
  creditOffered,
  creditCents,
  restCents,
  pickCheckout,
  pickMethod,
  sellId,
  sellAmount,
  sellPrice,
  sellDiscounting,
  sellMethod,
  sellTemplate,
  sellAmountCents,
  sellSpecialCents,
  sellSpecialInvalid,
  sellPriceCents,
  canProcess,
  summary,
} = co
onMounted(() => {
  if (can('billing_access') && !readOnly.value) void co.openBilling()
})
const bonoNote = computed(() => {
  const live = activePackages.value[0]
  if (chargingReady.value && live) return `${t('Bono', 'Bono')} ${live.sessions_total - live.sessions_used}/${live.sessions_total}`
  if (props.bono && props.bono.choices <= 1) return `${t('Bono', 'Bono')} ${props.bono.remaining}/${props.bono.total}`
  return null
})
// What is worth knowing before charging, as one grey line: what they owe, the
// bono, forms still to do. The red flag has a block of its own.
const factsLine = computed(() =>
  [
    owes.value > 0 && can('billing_history_view') ? t(`Owes ${formatEur(owes.value)}`, `Debe ${formatEur(owes.value)}`) : '',
    can('billing_history_view') ? bonoNote.value : '',
    props.pendingForms > 0 ? t('Forms not filled in', 'Formularios sin hacer') : '',
  ]
    .filter(Boolean)
    .join(' · '),
)
const choosingSell = computed(() => checkoutChoice.value === 'sell')
// The add-a-service picker is a plain select that adds and goes back to its prompt.
function onAddPick(e: Event) {
  const el = e.target as HTMLSelectElement
  addExtra(el.value)
  el.value = ''
}
const optClass = (on: boolean) =>
  `flex min-h-[52px] w-full items-center gap-3 rounded-[12px] border px-3.5 py-2 text-left disabled:opacity-60 ${on ? 'border-brand ring-[3px] ring-brand-tint' : 'border-line-control'}`
const radioClass = (on: boolean) => (on ? 'border-[6px] border-brand' : 'border-[1.5px] border-line-control')

// -- Cobrar también lo que debe -------------------------------------------------
// Their other unpaid charges, oldest first, with what is still due on each --
// the record's "Cobrar" list (RecordMoneySheet) less this visit's own receipt.
// Paid in full in the same press, each with its factura (useRecordMoney).
interface Debt { id: string; dueCents: number; coveredCents: number }
const debts = ref<Debt[]>([])
const payDebt = ref(false)
const debtMethod = ref('')
const { loadOwedReceipts, payInvoice } = useRecordMoney({ patientId: () => a.value.patient_id, accountId: () => context.value?.accountId, teamMemberId: () => context.value?.teamMemberId })
async function loadDebts() {
  if (!can('payments_allocate') || readOnly.value) return
  const owed = await loadOwedReceipts()
  if (!owed) return
  debts.value = owed.map((r) => ({ id: r.id, dueCents: r.dueCents, coveredCents: r.coveredCents }))
}
onMounted(loadDebts)
const otherDebts = computed(() => debts.value.filter((d) => d.id !== invoice.value?.id))
const otherDebtCents = computed(() => otherDebts.value.reduce((s, d) => s + d.dueCents, 0))
// Paying in money: the same method. A bono, a sale, or a visit paid wholly
// from credit (no method charged anything): its own.
const debtNeedsMethod = computed(() => checkoutChoice.value !== 'money' || (creditCents.value > 0 && restCents.value === 0))
watch(paymentMethods, (list) => {
  if (!debtMethod.value) debtMethod.value = list.some((m) => m.key === 'card') ? 'card' : (list[0]?.key ?? 'cash')
}, { immediate: true })

// -- Qué sigue: the care plan ends with this visit --------------------------------
// Its last numbered visit, with no phase queued after it -- counted as the
// web's window counts it: every visit since the plan started that was neither
// cancelled nor missed, this one included. Picking the chosen one again
// unpicks it.
const planEditable = computed(() => !readOnly.value && can('patients_edit'))
const renewal = usePlanRenewal({
  patientId: () => a.value.patient_id,
  accountId: () => context.value?.accountId ?? '',
  teamMemberId: () => context.value?.teamMemberId ?? null,
  editable: () => planEditable.value,
  canSellBono: () => can('billing_access'),
})
const planEndsHere = ref(false)
const planApplied = ref(false)
async function readPlanEnding() {
  if (!planEditable.value || !context.value) return
  const { data } = await supabase.from('care_plans').select('id, total_visits, started_at, next_phases').eq('patient_id', a.value.patient_id).order('created_at', { ascending: false }).limit(1)
  const p = ((data as { id: string; total_visits: number | null; started_at: string; next_phases: unknown }[] | null) ?? [])[0]
  if (!p?.total_visits || new Date(p.started_at).getTime() > new Date(a.value.starts_at).getTime()) return
  if (Array.isArray(p.next_phases) && p.next_phases.length > 0) return
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('patient_id', a.value.patient_id)
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .gte('starts_at', p.started_at)
    .lte('starts_at', a.value.starts_at)
  if ((count ?? 0) < p.total_visits) return
  await renewal.load({ always: true })
  // Enrolling in a paid membership is asked for, never assumed, in a sheet
  // whose one button also charges.
  renewal.withMembership.value = false
  planEndsHere.value = renewal.plan.value?.id === p.id
  if (planEndsHere.value && props.signedNoteAt) renewal.chooseNext('maintenance')
}
const planChoiceShown = computed(() => planEndsHere.value && renewal.loaded.value && !!renewal.plan.value && planEditable.value)
const planChoice = computed<PlanNextChoice | null>(() => (planChoiceShown.value ? renewal.nextChoice.value : null))
const discharging = computed(() => planChoice.value === 'discharge')
const planFollows = computed(() => !!planChoice.value && !discharging.value)
const PLAN_CHOICES = computed<{ key: PlanNextChoice; label: string }[]>(() => [
  { key: 'maintenance', label: renewal.maintenanceName.value },
  { key: 'new_plan', label: t('New plan', 'Nuevo plan') },
  { key: 'discharge', label: t('Discharge', 'Alta') },
])
function choosePlan(c: PlanNextChoice) {
  if (planApplied.value || busy.value) return
  if (renewal.nextChoice.value === c) {
    renewal.chooseNext(null)
    return
  }
  renewal.chooseNext(c)
  if (c === 'discharge') picked.value = null
}
const planName = computed(() => renewal.name.value.trim() || renewal.maintenanceName.value)

// -- Próxima cita and Sus próximas citas -------------------------------------
// The times follow the plan chosen above (its cadence), else the current plan's.
const next = useNextVisitProposals({ visit: () => a.value, gapDays: () => (planFollows.value ? carePlanGapDays(renewal.shape.value) : null) })
const { planLabel, futures, proposals, loading: proposalsLoading } = next
const picked = ref<number | null>(null)
const booked = ref<Date | null>(null)
// Ticked to start with when nothing is booked after today; already booked,
// nothing is, so the button only charges.
function pickFirst() {
  picked.value = !futures.value.length && canBook.value && !discharging.value && proposals.value[0] ? proposals.value[0].getTime() : null
}
onMounted(async () => {
  await next.load()
  pickFirst()
  void readPlanEnding()
})
watch(
  () => (planFollows.value ? carePlanGapDays(renewal.shape.value) : null),
  async (gap, before) => {
    if (gap === before) return
    await next.repropose()
    if (picked.value === null || !proposals.value.some((p) => p.getTime() === picked.value)) pickFirst()
  },
)
// "en 4 semanas" beside the title: the plan chosen above, else the current one.
const nextHint = computed(() => {
  if (planFollows.value) return `${planName.value} · ${nextVisitInLabel(renewal.shape.value, t)}`
  if (next.plan.value) return planLabel.value
  return t('no plan: a week on', 'sin plan: una semana después')
})
function pick(ms: number) {
  if (booked.value || discharging.value) return
  picked.value = picked.value === ms ? null : ms
}
const pickedDate = computed(() => (picked.value === null ? null : new Date(picked.value)))
const pickedLabel = computed(() => (pickedDate.value ? `${dayLabel(pickedDate.value).toLowerCase()} · ${timeLabel(pickedDate.value)}` : ''))

// Any other time, or moving one of theirs: the app's book sheet.
const bookOther = ref(false)
const moveFor = ref<(typeof futures.value)[number] | null>(null)
async function afterOtherBooked(b: { startsAt: string }) {
  bookOther.value = false
  booked.value = new Date(b.startsAt)
  picked.value = null
  emit('changed')
  await next.load()
}
async function afterMoved() {
  moveFor.value = null
  emit('changed')
  await next.load()
}

// -- The header's tools ----------------------------------------------------------
const moreOpen = ref(false)
const planOpen = ref(false)
const fullPlan = ref<Record<string, unknown> | null>(null)
async function openPlan() {
  moreOpen.value = false
  const { data } = await supabase
    .from('care_plans')
    .select('name, total_visits, frequency_value, frequency_unit, visits_per_period, started_at, payment_kind, package_purchase_id, patient_membership_id, next_phases')
    .eq('patient_id', a.value.patient_id)
    .order('created_at', { ascending: false })
    .limit(1)
  fullPlan.value = ((data as Record<string, unknown>[] | null) ?? [])[0] ?? null
  planOpen.value = true
}
async function onPlanSaved() {
  planOpen.value = false
  await next.load()
}
const sellBox = ref<HTMLElement | null>(null)
const canOfferSell = computed(() => canSellBono.value && checkoutOffered.value && !ahead.value && !charged.value && !(freeVisit.value && !bonoTemplates.value.length))
function sellBono() {
  moreOpen.value = false
  pickCheckout('sell')
  void nextTick(() => sellBox.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}
const certificateBusy = ref(false)
const notice = ref('')
async function certificate() {
  if (certificateBusy.value) return
  certificateBusy.value = true
  notice.value = ''
  try {
    const blob = await authedFetch<Blob>(`/api/appointments/${a.value.id}/attendance-certificate`, { responseType: 'blob' })
    const result = await shareReportFile(blob, `justificante-${clinicDateOf(new Date(a.value.starts_at), tz.value)}.pdf`, 'application/pdf')
    notice.value = shareReportMessage(result, t) ?? ''
  } catch {
    notice.value = t('Could not prepare the certificate.', 'No se pudo preparar el justificante.')
  } finally {
    certificateBusy.value = false
  }
}
const showCertificate = computed(() => hasArrived(stage.value) || a.value.status === 'completed' || charged.value)

// Confirmed by phone or at the desk rather than by replying to WhatsApp, while
// that is still open (the stages the agenda draws dashed).
const canConfirm = computed(() => a.value.status === 'booked' && !readOnly.value && isUnconfirmedStage(stage.value))
async function markConfirmed() {
  moreOpen.value = false
  const { data, error: err } = await supabase.from('appointments').update({ confirmation_status: 'confirmed' } as never).eq('id', a.value.id).select('id')
  if (err || !data?.length) {
    error.value = t('Could not mark it confirmed.', 'No se ha podido marcar como confirmada.')
    return
  }
  emit('changed')
  emit('done', t('Marked as confirmed.', 'Marcada como confirmada.'), [])
}

// The ways a visit ends other than charging it: no-show and moving it from the
// footer, cancelling and undoing a finished one from the menu. Not once it is
// charged here, and never on a read-only calendar (the database refuses).
const stillOpen = computed(() => a.value.status === 'booked' && !readOnly.value && !charged.value)
// Locked once they are in the building, as on the web.
const canNoShow = computed(() => stillOpen.value && !hasArrived(stage.value) && !markedAt('arrived'))
const canMove = stillOpen
const canCancel = computed(() => stillOpen.value && !hasArrived(stage.value))
const canUndo = computed(() => a.value.status === 'completed' && !readOnly.value && !charged.value)

// The web's "No-show" (AppointmentPanel.markNoShow): the status, the
// 'appointment.no_show' automations, then the missed-appointment fee if the
// clinic charges one, asked once.
async function markNoShow() {
  if (busy.value || !canNoShow.value) return
  if (!(await ask({ title: t(`Mark ${name.value} as a no-show?`, `¿Marcar que ${name.value} no vino?`), confirmLabel: t('No-show', 'No vino'), cancelLabel: t('Cancel', 'Cancelar') }))) return
  working.value = true
  error.value = ''
  try {
    const { data, error: err } = await supabase.from('appointments').update({ status: 'no_show' } as never).eq('id', a.value.id).eq('status', 'booked').select('id')
    if (err) {
      error.value = err.message
      return
    }
    if (!(data ?? []).length) {
      error.value = t('This visit is no longer open.', 'Esta cita ya no está abierta.')
      return
    }
    fire('appointment.no_show', { patientId: a.value.patient_id, appointmentId: a.value.id })
    // The fee raises an invoice, which only billing_access may insert.
    const accountId = context.value?.accountId
    const feeCents = accountId && can('billing_access') ? await missedAppointmentFeeCents(supabase, accountId) : null
    let feeNote = ''
    if (accountId && feeCents) {
      const question = t(`Add the ${formatEur(feeCents)} missed-appointment fee to this patient's balance?`, `¿Añadir el cargo por no presentarse de ${formatEur(feeCents)} a su saldo?`)
      if (await ask({ title: question, confirmLabel: t('Add the fee', 'Añadir el cargo'), cancelLabel: t('No charge', 'Sin cargo') })) {
        const ok = await chargeMissedAppointmentFee(supabase, { accountId, patientId: a.value.patient_id, feeCents })
        feeNote = ok ? '' : ` ${t('The fee could not be added.', 'No se ha podido añadir el cargo.')}`
      }
    }
    emit('changed')
    emit('done', t('Marked as a no-show.', 'Marcada como no vino.') + feeNote, [t('no-show', 'no vino')])
  } finally {
    working.value = false
  }
}
const moveSelf = ref(false)
function onMovedSelf(e: { startsAt: string }) {
  moveSelf.value = false
  emit('changed')
  emit('done', `${t('Moved to', 'Movida al')} ${dayLabel(e.startsAt)} · ${timeLabel(e.startsAt)}`, [])
}
const cancelOpen = ref(false)
function onCancelled(message: string) {
  cancelOpen.value = false
  emit('changed')
  emit('done', message, [])
}
// Undo a visit finished by mistake -- the web's undo_visit: reopens it, gives
// the bono session back and voids that session's charge, all or nothing. A
// visit paid in money is refused: that is a refund, on the web.
async function undoVisit() {
  moreOpen.value = false
  const ok = await ask({
    title: t('Undo this visit?', '¿Deshacer esta visita?'),
    body: t('It goes back to booked. A bono session used on it is returned and its charge voided.', 'Vuelve a quedar reservada. Si usó una sesión de bono, se devuelve y se anula su cargo.'),
    confirmLabel: t('Undo visit', 'Deshacer visita'),
    danger: true,
  })
  if (!ok) return
  working.value = true
  error.value = ''
  const { error: err } = await supabase.rpc('undo_visit' as never, { p_appointment_id: a.value.id } as never)
  working.value = false
  if (err) {
    error.value = undoVisitError((err as { hint?: string }).hint, err.message)
    return
  }
  emit('changed')
  emit('done', t('Visit undone.', 'Visita deshecha.'), [])
}
function undoVisitError(hint: string | null | undefined, message: string) {
  switch (hint) {
    case 'has_payment':
      return t('This visit has a payment recorded, so it can’t be undone here. Refund it on the web first.', 'Esta visita tiene un pago registrado y no se puede deshacer aquí. Devuelve antes el pago desde la web.')
    case 'invoice':
      return t('Your role only edits receipts on the day they were made.', 'Tu rol solo edita recibos del mismo día.')
    case 'bono':
    case 'bono_session':
      return t('Your role can’t give sessions back to a bono.', 'Tu rol no permite devolver sesiones a un bono.')
    case 'not_completed':
      return t('This visit is no longer marked done.', 'Esta visita ya no está marcada como hecha.')
    default:
      return message
  }
}

// -- The one button -------------------------------------------------------------
const working = ref(false)
const error = ref('')
const willCharge = computed(() => checkoutOffered.value && !charged.value && canProcess.value)
const willPayDebt = computed(() => payDebt.value && otherDebtCents.value > 0)
// Paid ahead and now happened: nothing to charge, but the visit is still open.
const willFinish = computed(() => finishable.value && !charged.value)
const willPlan = computed(() => planChoiceShown.value && !!planChoice.value && !planApplied.value)
const willBook = computed(() => !!pickedDate.value && !booked.value && canBook.value && !discharging.value)
const busy = computed(() => working.value || saving.value || processing.value || marking.value || finishing.value || renewal.busy.value)
const nothingToDo = computed(() => !willCharge.value && !willFinish.value && !willPayDebt.value && !willPlan.value && !willBook.value)

function joined(parts: string[], and: string) {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} ${and} ${parts[parts.length - 1]}`
}
/** What "Procesar" is about to do, as a sentence: its accessible description. */
const primaryDescription = computed(() => {
  const en: string[] = []
  const es: string[] = []
  if (willCharge.value) {
    en.push(`charge ${summary.value}`)
    es.push(`cobrar ${summary.value}`)
  }
  if (willFinish.value) {
    en.push('close the visit')
    es.push('cerrar la visita')
  }
  if (willPayDebt.value) {
    en.push(`what they owe (${formatEur(otherDebtCents.value)})`)
    es.push(`lo que debe (${formatEur(otherDebtCents.value)})`)
  }
  if (willPlan.value) {
    if (discharging.value) {
      en.push('discharge')
      es.push('dar el alta')
    } else {
      en.push(`start ${planName.value}`)
      es.push(`empezar ${planName.value}`)
    }
  }
  if (willBook.value) {
    en.push(`book ${pickedLabel.value}`)
    es.push(`reservar ${pickedLabel.value}`)
  }
  if (!en.length) return t('Nothing left to do: closes the window', 'Nada más que hacer: cierra la ventana')
  const s = t(joined(en, 'and'), joined(es, 'y'))
  return s.charAt(0).toUpperCase() + s.slice(1)
})
const primaryLabel = computed(() => (working.value || processing.value ? t('One moment…', 'Un momento…') : nothingToDo.value ? t('Done', 'Listo') : t('Process', 'Procesar')))
// While a bono is still to be chosen (two or more), charging cannot go ahead.
const blockedReason = computed(() => (checkoutOffered.value && !charged.value && checkoutChoice.value === '' ? t('Choose which bono pays for this visit.', 'Elige con qué bono se paga esta visita.') : ''))
/** The sentence for the caller: "Cobrada con bono y reservada lun 4 · 10:00." */
function sentence(parts: string[]) {
  if (!parts.length) return ''
  let s: string
  try {
    s = new Intl.ListFormat(uiLocaleTag(lang.value), { type: 'conjunction' }).format(parts)
  } catch {
    s = joined(parts, t('and', 'y'))
  }
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}.`
}

async function run() {
  if (busy.value || blockedReason.value) return
  if (nothingToDo.value) {
    emit('close')
    return
  }
  working.value = true
  error.value = ''
  const done: string[] = []
  // What failed half-way still tells the caller something was written.
  const stop = (why: string) => {
    error.value = why
    if (done.length) emit('changed')
  }
  try {
    if (willCharge.value) {
      const byBono = activePackages.value.some((p) => p.id === checkoutChoice.value)
      const ok = await co.processCheckout()
      if (!ok) return stop(chargeError.value || t('Could not charge the visit.', 'No se ha podido cobrar la visita.'))
      charged.value = true
      done.push(byBono ? t('charged with a bono', 'cobrada con bono') : t('charged', 'cobrada'))
      emit('changed')
    }
    if (willFinish.value) {
      if (!(await co.finish())) return stop(chargeError.value || t('Could not close the visit.', 'No se ha podido cerrar la visita.'))
      done.push(t('visit closed', 'visita cerrada'))
      emit('changed')
    }
    if (willPayDebt.value) {
      const method = debtNeedsMethod.value ? debtMethod.value : checkoutMethod.value
      for (const d of [...otherDebts.value]) {
        const why = await payInvoice(d.id, d.dueCents, method, d.coveredCents)
        if (why) {
          await loadDebts()
          return stop(why)
        }
      }
      payDebt.value = false
      await loadDebts()
      done.push(t('what they owed paid', 'deuda cobrada'))
      emit('changed')
    }
    // Before the booking, so the visit booked falls in the plan just started.
    if (willPlan.value) {
      const leaving = discharging.value
      const ok = await renewal.renew(false)
      if (!ok) return stop(renewal.error.value || t("Couldn't create the plan. Try again.", 'No se ha podido crear el plan. Inténtalo de nuevo.'))
      planApplied.value = true
      done.push(leaving ? t('discharged', 'alta dada') : t(`${planName.value} started`, `${planName.value} empezado`))
      emit('changed')
    }
    if (willBook.value && pickedDate.value) {
      const res = await next.book(pickedDate.value)
      if (res.error) return stop(res.error)
      booked.value = pickedDate.value
      done.push(t(`booked ${pickedLabel.value}`, `reservada ${pickedLabel.value}`))
      emit('changed')
    }
    emit('done', sentence(done), done)
  } finally {
    working.value = false
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="visit-checkout-sheet" v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="relative flex max-h-[calc(100%-24px)] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:max-h-[88%] md:max-w-[520px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="t(`Visit · ${name}`, `Cita · ${name}`)"
    >
      <div class="mx-auto mb-1 mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <!-- Who, the visit, and its tools -->
      <div class="flex shrink-0 items-start gap-1 pl-5 pr-2 pt-1">
        <div class="min-w-0 flex-1 py-1.5">
          <h2 class="truncate text-[20px] font-semibold tracking-[-0.015em] text-ink-900" data-cy="visit-checkout-name">{{ name }}</h2>
          <p class="truncate text-[13px] tabular-nums text-ink-muted">{{ subtitle }}</p>
        </div>
        <button
          type="button"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle disabled:opacity-40"
          :disabled="!showCertificate || certificateBusy"
          :title="t('Certificate of attendance', 'Justificante de asistencia')"
          :aria-label="certificateBusy ? t('Preparing the certificate…', 'Preparando el justificante…') : t('Certificate of attendance', 'Justificante de asistencia')"
          data-cy="visit-checkout-certificate"
          @click="certificate"
        >
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5v10h-8.5z" /><path d="M9.5 1.5v3h3M6.5 8.5l1.5 1.5 2.5-3" /></svg>
        </button>
        <button
          type="button"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle"
          :class="moreOpen ? 'bg-surface-subtle' : ''"
          :title="t('More actions', 'Más acciones')"
          :aria-label="t('More actions', 'Más acciones')"
          :aria-expanded="moreOpen"
          aria-haspopup="menu"
          data-cy="visit-checkout-more"
          @click="moreOpen = !moreOpen"
        >
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
        </button>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :title="t('Close', 'Cerrar')" :aria-label="t('Close', 'Cerrar')" data-cy="visit-checkout-close" @click="emit('close')">
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
        </button>
      </div>

      <!-- Más acciones -->
      <template v-if="moreOpen">
        <button type="button" class="absolute inset-0 z-10 cursor-default" :aria-label="t('Close the menu', 'Cerrar el menú')" tabindex="-1" @click="moreOpen = false" />
        <div class="absolute right-3 top-[64px] z-20 min-w-[230px] overflow-hidden rounded-[12px] border border-line bg-surface py-1 shadow-popover" role="menu" data-cy="visit-checkout-actions">
          <NuxtLink v-if="!fromVisit" :to="`/calendar/${a.id}`" role="menuitem" class="flex min-h-11 items-center px-4 text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-open">{{ t('Open the visit', 'Abrir la visita') }}</NuxtLink>
          <NuxtLink :to="`/patients/${a.patient_id}?tab=files`" role="menuitem" class="flex min-h-11 items-center px-4 text-[15px] text-ink-900 active:bg-surface-subtle">{{ t('Forms', 'Formularios') }}</NuxtLink>
          <button v-if="canOfferSell" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-sell" @click="sellBono">{{ t('Sell a bono', 'Vender un bono') }}</button>
          <button type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-plan" @click="openPlan">{{ t('Care plan', 'Plan de cuidado') }}</button>
          <button v-if="canConfirm" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-confirm" @click="markConfirmed">{{ t('Mark as confirmed', 'Marcar como confirmada') }}</button>
          <button v-if="canCancel" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-cancel" @click="moreOpen = false; cancelOpen = true">{{ t('Cancel the visit', 'Cancelar la cita') }}</button>
          <button v-if="canUndo" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-undo" @click="undoVisit">{{ t('Undo visit', 'Deshacer visita') }}</button>
        </div>
      </template>

      <!-- Where it stands: the note signed, the arrival; then the red flag and the rest in grey -->
      <div v-if="signedNoteAt || optionalSteps.length" class="flex shrink-0 flex-wrap items-center gap-1.5 px-5 pt-2" data-cy="visit-checkout-steps">
        <span v-if="signedNoteAt" class="inline-flex h-8 items-center gap-1 rounded-pill bg-brand-tint px-3 text-[13px] text-brand-text" data-cy="visit-checkout-note-signed">
          <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          {{ t('Note signed', 'Nota firmada') }} · <span class="tabular-nums">{{ timeLabel(signedNoteAt) }}</span>
        </span>
        <template v-for="st in optionalSteps" :key="st.key">
          <span v-if="st.at || !canMark" class="inline-flex h-8 items-center gap-1.5 rounded-pill bg-surface-subtle px-3 text-[13px] text-ink-700" :data-cy="`visit-checkout-step-${st.key}`">
            <span class="flex h-4 w-4 items-center justify-center rounded-full bg-line text-ink-900" aria-hidden="true"><svg class="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
            {{ st.label }} <span class="tabular-nums">{{ st.at ? timeLabel(st.at) : '—' }}</span>
          </span>
          <button v-else type="button" class="inline-flex h-11 items-center rounded-pill px-1 text-[13px] text-ink-700 disabled:opacity-60" :disabled="busy" :data-cy="`visit-checkout-step-${st.key}`" @click="mark(st.key)">
            <span class="inline-flex h-8 items-center rounded-pill border border-dashed border-line-control px-3">+ {{ st.label }}</span>
          </button>
        </template>
      </div>
      <div v-if="a.patients?.red_flags?.trim() || factsLine" class="flex shrink-0 flex-col gap-1.5 px-5 pt-2" data-cy="visit-checkout-flags">
        <p v-if="a.patients?.red_flags?.trim()" class="flex items-start gap-2 rounded-[10px] border border-danger-border bg-danger-bg px-3 py-2 text-[13px] leading-snug text-danger-text">
          <svg class="mt-px h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
          <span class="line-clamp-2 min-w-0">{{ a.patients.red_flags.trim() }}</span>
        </p>
        <p v-if="factsLine" class="text-[13px] text-ink-muted">{{ factsLine }}</p>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        <!-- Cobro -->
        <section v-if="can('billing_access') && !readOnly" :aria-label="t('Charge', 'Cobro')">
          <div class="flex items-baseline justify-between pb-2.5 pt-4">
            <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">{{ t('Charge', 'Cobro') }}</h3>
            <p v-if="checkoutOffered && !charged && dueCents > 0" class="text-[15px] tabular-nums text-ink-900">{{ formatEur(dueCents) }}</p>
          </div>
          <div v-if="!chargingReady" class="space-y-2">
            <UiSkeleton v-for="i in 2" :key="i" class="h-[52px] w-full rounded-[12px]" />
          </div>
          <div v-else-if="checkoutOffered && !charged" role="radiogroup" :aria-label="t('How this visit is paid', 'Cómo se paga esta visita')" class="flex flex-col gap-2" data-cy="visit-checkout-options">
            <button
              v-for="p in ahead ? [] : activePackages"
              :key="p.id"
              type="button"
              role="radio"
              :aria-checked="checkoutChoice === p.id"
              :disabled="busy"
              :class="optClass(checkoutChoice === p.id)"
              data-cy="checkout-bono"
              @click="pickCheckout(p.id)"
            >
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(checkoutChoice === p.id)" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[15px] text-ink-900">{{ p.package_name }}</span>
                <span v-if="p.shared" class="block text-[12.5px] text-ink-muted">{{ p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido') }}</span>
              </span>
              <span class="shrink-0 text-[13px] tabular-nums text-ink-muted">{{ t(`${p.sessions_total - p.sessions_used} left → ${p.sessions_total - p.sessions_used - 1}`, `queda ${p.sessions_total - p.sessions_used} → ${p.sessions_total - p.sessions_used - 1}`) }}</span>
            </button>
            <!-- Money: one option per method, two to a row -->
            <div v-if="canTakeMoney" class="grid grid-cols-2 gap-2">
              <button
                v-for="m in paymentMethods"
                :key="m.key"
                type="button"
                role="radio"
                :aria-checked="checkoutChoice === 'money' && checkoutMethod === m.key"
                :disabled="busy"
                :class="optClass(checkoutChoice === 'money' && checkoutMethod === m.key)"
                :data-cy="`checkout-method-${m.key}`"
                @click="pickMethod(m.key)"
              >
                <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(checkoutChoice === 'money' && checkoutMethod === m.key)" aria-hidden="true" />
                <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ m.name }}</span>
                <!-- With credit spent first, what this method still takes. -->
                <span v-if="checkoutChoice === 'money' && checkoutMethod === m.key && creditCents > 0 && restCents > 0" class="shrink-0 text-[13px] tabular-nums text-ink-muted" data-cy="checkout-method-rest">{{ formatEur(restCents) }}</span>
              </button>
            </div>
            <!-- Credit on account comes off first; the method takes the rest
                 (useVisitCheckout useCredit). Under the methods, so ticking
                 one never moves them. -->
            <label v-if="checkoutChoice === 'money' && creditOffered" class="flex min-h-11 items-center gap-2.5 text-[14px] text-ink-900" data-cy="checkout-use-credit">
              <input v-model="useCredit" type="checkbox" class="h-5 w-5 shrink-0 rounded-[6px] border-2 border-line-control accent-[rgb(var(--color-brand))]" :disabled="busy" />
              <span class="min-w-0">
                {{ t(`Use ${formatEur(Math.min(spendableCreditCents, moneyCents))} from credit on account`, `Usar ${formatEur(Math.min(spendableCreditCents, moneyCents))} del saldo a favor`) }}
                <span class="tabular-nums text-ink-muted">({{ formatEur(spendableCreditCents) }} {{ t('available', 'disponible') }})</span>
              </span>
            </label>
            <!-- Services and products charged with the visit; on a visit that
                 costs nothing, what is charged at all. -->
            <div v-if="canAddService" class="flex flex-col gap-1.5 pt-1" data-cy="checkout-extras">
              <p v-if="freeVisit && !extras.length" class="text-[13px] text-ink-muted">
                {{ t('This visit has no price. Add what is charged at it, or sell a bono from More actions.', 'Esta visita no tiene precio. Añade lo que se cobra en ella, o vende un bono desde Más acciones.') }}
              </p>
              <ul v-if="extras.length" class="flex flex-col">
                <li v-for="(s, i) in extras" :key="`${s.id}-${i}`" class="flex min-h-11 items-center gap-2 border-b border-line-row text-[14px] text-ink-900" data-cy="checkout-extra">
                  <span class="min-w-0 flex-1 truncate">{{ s.name }}</span>
                  <span class="shrink-0 text-[13px] tabular-nums text-ink-700">{{ formatEur(s.price_cents) }}</span>
                  <button type="button" :disabled="busy" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-muted active:bg-surface-subtle" :title="t(`Take off ${s.name}`, `Quitar ${s.name}`)" :aria-label="t(`Take off ${s.name}`, `Quitar ${s.name}`)" data-cy="checkout-extra-off" @click="takeOffExtra(i)">
                    <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                  </button>
                </li>
              </ul>
              <select :disabled="busy" :aria-label="t('Add a service or product', 'Añadir un servicio o producto')" data-cy="checkout-add-service" class="h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" @change="onAddPick">
                <option value="">{{ t('+ Add a service or product…', '+ Añadir un servicio o producto…') }}</option>
                <option v-for="s in services" :key="s.id" :value="s.id">{{ s.name }} ({{ formatEur(s.price_cents) }})</option>
              </select>
            </div>
            <!-- Selling a bono, this visit its first session: from Más acciones. -->
            <div v-if="choosingSell" ref="sellBox" class="flex flex-col gap-2 rounded-[12px] border border-brand px-3.5 py-3 ring-[3px] ring-brand-tint" data-cy="checkout-sell">
              <p class="text-[14px] font-medium text-ink-900">{{ t('Sell a bono · this visit is its first session', 'Vender un bono · esta visita es su primera sesión') }}</p>
              <select v-model="sellId" :aria-label="t('Bono', 'Bono')" :disabled="busy" data-cy="checkout-sell-select" class="h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700">
                <option value="" disabled>{{ bonoTemplates.length ? t('Choose a bono…', 'Elige un bono…') : t('No bonos set up', 'No hay bonos configurados') }}</option>
                <option v-for="b in bonoTemplates" :key="b.id" :value="b.id">{{ b.name }} ({{ b.session_count }}, {{ formatEur(b.price_cents) }})</option>
              </select>
              <template v-if="sellTemplate">
                <label v-if="sellDiscounting" class="flex flex-col gap-1 text-[12.5px] text-ink-muted">
                  {{ t('Discounted price (€)', 'Precio con descuento (€)') }}
                  <input v-model="sellPrice" type="text" inputmode="decimal" :disabled="busy" class="h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" />
                </label>
                <button type="button" :disabled="busy" class="min-h-11 self-start text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]" @click="sellDiscounting = !sellDiscounting">{{ sellDiscounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}</button>
                <p v-if="sellSpecialInvalid" class="text-[12.5px] text-ink-900">{{ t(`The price can be lowered, not raised: at most ${formatEur(sellTemplate.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${formatEur(sellTemplate.price_cents)}.`) }}</p>
                <div class="flex gap-2">
                  <input v-model="sellAmount" type="text" inputmode="decimal" :aria-label="t('Paid now (€)', 'Pagado ahora (€)')" :disabled="busy" class="h-11 w-28 rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" />
                  <select v-if="sellAmountCents > 0" v-model="sellMethod" :aria-label="t('Method', 'Método')" :disabled="busy" class="h-11 min-w-0 flex-1 rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700">
                    <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                  </select>
                </div>
                <p v-if="sellSpecialCents === null && sellAmountCents < sellPriceCents" class="text-[12.5px] text-ink-muted">{{ t('The rest stays owed on the bono.', 'El resto queda pendiente en el bono.') }}</p>
              </template>
            </div>
          </div>
          <div v-else-if="aheadOffered && !charged" class="flex items-center gap-3 rounded-[12px] bg-surface-subtle px-3.5 py-3" data-cy="visit-checkout-ahead">
            <span class="min-w-0 flex-1 text-[13.5px] text-ink-700">{{ t('This visit has not happened yet.', 'Esta cita todavía no ha ocurrido.') }}</span>
            <button type="button" :disabled="busy" class="flex h-11 shrink-0 items-center rounded-[12px] border border-line-control bg-surface px-3.5 text-[13.5px] text-ink-900 disabled:opacity-60" data-cy="checkout-charge-ahead" @click="startChargeAhead">
              {{ t(`Charge ${formatEur(dueCents)} ahead`, `Cobrar ${formatEur(dueCents)} por adelantado`) }}
            </button>
          </div>
          <p v-else-if="paidAhead && !charged" class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="visit-checkout-paid-ahead">
            {{ t('Paid ahead. The visit closes when they come.', 'Pagada por adelantado. La visita se cierra cuando venga.') }}
          </p>
          <p v-else-if="finishable && !charged" class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="visit-checkout-finish">
            {{ t('Already paid. All that is left is to close the visit.', 'Ya está pagada. Solo falta cerrar la visita.') }}
          </p>
          <p v-else class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="visit-checkout-nothing">
            {{ charged ? t('Charged.', 'Cobrada.') : t('Nothing to charge on this visit.', 'No hay nada que cobrar en esta visita.') }}
          </p>
          <!-- Their older unpaid charges, in the same press -->
          <div v-if="otherDebtCents > 0" class="pt-2" data-cy="visit-checkout-debt">
            <label class="flex min-h-11 items-center gap-2.5 text-[14px] text-ink-900">
              <input v-model="payDebt" type="checkbox" class="h-5 w-5 shrink-0 rounded-[6px] border-2 border-line-control accent-[rgb(var(--color-brand))]" :disabled="busy" data-cy="visit-checkout-debt-toggle" />
              <span>{{ t('Also charge what they owe', 'Cobrar también lo que debe') }} · <span class="tabular-nums">{{ formatEur(otherDebtCents) }}</span></span>
            </label>
            <select v-if="payDebt && debtNeedsMethod" v-model="debtMethod" :aria-label="t('Method for what they owe', 'Método para lo que debe')" :disabled="busy" class="mt-1 h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" data-cy="visit-checkout-debt-method">
              <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
            </select>
          </div>
        </section>

        <!-- Qué sigue: the plan ends with this visit -->
        <section v-if="planChoiceShown" :aria-label="t('What comes next', 'Qué sigue')" data-cy="visit-checkout-plan-next">
          <div class="flex items-baseline justify-between pb-2.5 pt-5">
            <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">{{ t('What comes next', 'Qué sigue') }}</h3>
            <p class="text-[13px] text-ink-muted">{{ t('the plan ends today', 'el plan acaba hoy') }}</p>
          </div>
          <div role="radiogroup" :aria-label="t('What comes next', 'Qué sigue')" class="grid grid-cols-3 gap-2">
            <button
              v-for="c in PLAN_CHOICES"
              :key="c.key"
              type="button"
              role="radio"
              :aria-checked="planChoice === c.key"
              :disabled="busy || planApplied"
              class="flex min-h-[52px] min-w-0 items-center gap-2 rounded-[12px] border px-3 text-left disabled:opacity-60"
              :class="planChoice === c.key ? 'border-brand ring-[3px] ring-brand-tint' : 'border-line-control'"
              :data-cy="`checkout-plan-${c.key}`"
              @click="choosePlan(c.key)"
            >
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(planChoice === c.key)" aria-hidden="true" />
              <span class="min-w-0 truncate text-[14px] text-ink-900">{{ c.label }}</span>
            </button>
          </div>
          <select
            v-if="planChoice === 'new_plan' && renewal.templates.value.length > 0"
            :value="renewal.templateId.value"
            :aria-label="t('Which plan', 'Qué plan')"
            :disabled="busy || planApplied"
            class="mt-2 h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700"
            data-cy="checkout-plan-template"
            @change="renewal.chooseTemplate(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="tpl in renewal.templates.value" :key="tpl.id" :value="tpl.id">{{ tpl.name }} · {{ carePlanTemplateSummary(tpl, t) }}</option>
          </select>
          <p v-if="discharging" class="pt-2 text-[13px] text-ink-muted" data-cy="checkout-plan-discharge">{{ renewal.describeDischarge.value }}</p>
          <label v-if="planFollows && renewal.offerMembership.value && renewal.membership.value" class="flex min-h-11 items-start gap-2.5 pt-2 text-[13.5px] text-ink-700">
            <input v-model="renewal.withMembership.value" type="checkbox" class="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--color-brand))]" :disabled="planApplied" data-cy="checkout-plan-membership" />
            <span>{{ t(`Paid by ${renewal.membership.value.name}`, `Con ${renewal.membership.value.name}`) }} · {{ formatEur(renewal.membership.value.price_cents) }}{{ renewal.membershipPeriod.value }}</span>
          </label>
          <label v-if="planChoice && renewal.offerHabits.value && renewal.newHabits.value.length" class="flex min-h-11 items-center gap-2.5 text-[13.5px] text-ink-700">
            <input v-model="renewal.withHabits.value" type="checkbox" class="h-5 w-5 shrink-0 accent-[rgb(var(--color-brand))]" :disabled="planApplied" data-cy="checkout-plan-habits" />
            {{ t('Send the habits pack', 'Enviar el paquete de hábitos') }}
          </label>
        </section>

        <!-- Próxima cita -->
        <section v-if="canBook" :aria-label="t('Next visit', 'Próxima cita')">
          <div class="flex items-baseline justify-between gap-3 pb-2.5 pt-5">
            <h3 class="shrink-0 text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted" data-cy="visit-checkout-next-title">{{ t('Next visit', 'Próxima cita') }}</h3>
            <p class="min-w-0 truncate text-[13px] text-ink-muted">{{ discharging ? t('discharged: none', 'alta: ninguna') : nextHint }}</p>
          </div>
          <template v-if="!discharging">
            <div v-if="proposalsLoading" class="grid grid-cols-3 gap-2">
              <UiSkeleton v-for="i in 3" :key="i" class="h-11 w-full rounded-[10px]" />
            </div>
            <p v-else-if="booked" class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-900" data-cy="visit-checkout-booked">{{ t(`Booked ${dayLabel(booked)} · ${timeLabel(booked)}`, `Reservada ${dayLabel(booked)} · ${timeLabel(booked)}`) }}</p>
            <div v-else role="radiogroup" :aria-label="t('Next visit', 'Próxima cita')" class="grid grid-cols-3 gap-2" data-cy="visit-checkout-slots">
              <button
                v-for="s in proposals"
                :key="s.getTime()"
                type="button"
                role="radio"
                :aria-checked="picked === s.getTime()"
                :disabled="busy"
                class="flex h-11 min-w-0 items-center justify-center rounded-[10px] border px-1 text-[14px] tabular-nums"
                :class="picked === s.getTime() ? 'border-brand bg-brand-tint text-brand-text ring-1 ring-brand' : 'border-line-control text-ink-900'"
                data-cy="visit-checkout-slot"
                @click="pick(s.getTime())"
              >
                <span class="truncate">{{ dayLabel(s) }} · {{ timeLabel(s) }}</span>
              </button>
              <button type="button" class="flex h-11 items-center justify-center rounded-[10px] border border-dashed border-line-control text-[14px] text-ink-700" data-cy="visit-checkout-other-time" @click="bookOther = true">{{ t('Other time…', 'Otra hora…') }}</button>
            </div>
            <p v-if="!proposalsLoading && !booked && futures.length && picked === null" class="pt-2 text-[12.5px] text-ink-muted">{{ t('They already have a visit booked; pick a time to book another.', 'Ya tiene próxima cita; elige una hora para reservar otra.') }}</p>
          </template>
        </section>

        <!-- Sus próximas citas -->
        <section v-if="futures.length" :aria-label="t('Their upcoming visits', 'Sus próximas citas')">
          <h3 class="pb-1 pt-5 text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">{{ t('Their upcoming visits', 'Sus próximas citas') }}</h3>
          <ul data-cy="visit-checkout-futures">
            <li v-for="f in futures" :key="f.id" class="flex min-h-12 items-center gap-2.5 border-b border-line-row">
              <span class="w-[64px] shrink-0 text-[14px] text-ink-900">{{ dayLabel(f.starts_at) }}</span>
              <span class="w-12 shrink-0 text-[14px] tabular-nums text-ink-900">{{ timeLabel(f.starts_at) }}</span>
              <span class="min-w-0 flex-1 truncate text-[13px] text-ink-muted">{{ f.appointment_types?.name ?? t('Appointment', 'Cita') }}</span>
              <button v-if="canBook" type="button" class="flex h-11 shrink-0 items-center rounded-[12px] px-3 text-[13.5px] text-ink-700 active:bg-surface-subtle" :data-cy="`visit-checkout-move-${f.id}`" @click="moveFor = f">{{ t('Move', 'Mover') }}</button>
            </li>
          </ul>
        </section>
        <p v-if="notice" class="pt-3 text-[13px] text-ink-muted" role="status">{{ notice }}</p>
      </div>

      <!-- No vino / Mover, and the one button -->
      <div class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
        <p v-if="error || blockedReason" role="alert" class="px-1 pb-2 text-[13px]" :class="error ? 'text-ink-900' : 'text-ink-muted'" data-cy="visit-checkout-error">{{ error || blockedReason }}</p>
        <div class="flex items-center gap-1">
          <button v-if="canNoShow" type="button" class="flex h-[50px] w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle disabled:opacity-40" :disabled="busy" :title="t('No-show', 'No vino')" :aria-label="t('No-show', 'No vino')" data-cy="visit-checkout-no-show" @click="markNoShow">
            <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="5.5" r="2.75" /><path d="M1.75 13.5c.7-2.6 2.8-4 5.25-4 .9 0 1.7.2 2.4.5M11 10.5l3 3M14 10.5l-3 3" /></svg>
          </button>
          <button v-if="canMove" type="button" class="flex h-[50px] w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle disabled:opacity-40" :disabled="busy" :title="t('Move the visit', 'Mover la cita')" :aria-label="t('Move the visit', 'Mover la cita')" data-cy="visit-checkout-move" @click="moveSelf = true">
            <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v2M10.5 2v2M5.5 10h5M9 8.5l1.5 1.5L9 11.5" /></svg>
          </button>
          <template v-if="leadsWithCheckin">
            <button type="button" class="ml-auto flex h-[50px] min-w-0 flex-1 items-center justify-center rounded-[12px] px-3 text-[15px] text-ink-700 active:bg-surface-subtle disabled:opacity-60" :disabled="busy || !!blockedReason" :title="primaryDescription" data-cy="visit-checkout-charge" @click="run">
              <span class="truncate">{{ primaryLabel }}</span>
              <span class="sr-only">: {{ primaryDescription }}</span>
            </button>
            <button type="button" class="flex h-[50px] min-w-0 flex-1 items-center justify-center rounded-[12px] bg-brand px-3 text-[16px] font-medium text-brand-on disabled:opacity-60" :disabled="busy" data-cy="visit-checkout-checkin" @click="checkIn">
              <span class="truncate">{{ marking ? t('One moment…', 'Un momento…') : t('Mark arrived', 'Marcar llegada') }}</span>
            </button>
          </template>
          <button
            v-else
            type="button"
            class="ml-auto flex h-[50px] min-w-0 flex-1 items-center justify-center rounded-[12px] bg-brand px-4 text-[16px] font-medium text-brand-on disabled:opacity-60"
            :disabled="busy || !!blockedReason"
            :title="primaryDescription"
            data-cy="visit-checkout-primary"
            @click="run"
          >
            <span class="truncate">{{ primaryLabel }}</span>
            <span class="sr-only">: {{ primaryDescription }}</span>
          </button>
        </div>
      </div>
    </div>

    <BookVisitSheet
      v-if="bookOther"
      :patient-id="a.patient_id"
      :practitioner-id="a.practitioner_id"
      :type-id="a.appointment_type_id"
      @booked="afterOtherBooked"
      @close="bookOther = false"
    />
    <BookVisitSheet
      v-if="moveFor"
      :patient-id="a.patient_id"
      :practitioner-id="moveFor.practitioner_id"
      :type-id="moveFor.appointment_type_id"
      :suggested-date="clinicDateOf(new Date(moveFor.starts_at), tz)"
      :preferred-start="moveFor.starts_at"
      :title="t(`Move · ${name}`, `Mover · ${name}`)"
      :move="{ appointmentId: moveFor.id, startsAt: moveFor.starts_at, endsAt: moveFor.ends_at, roomId: moveFor.room_id }"
      @booked="afterMoved"
      @close="moveFor = null"
    />
    <BookVisitSheet
      v-if="moveSelf"
      :patient-id="a.patient_id"
      :practitioner-id="a.practitioner_id"
      :type-id="a.appointment_type_id"
      :suggested-date="clinicDateOf(new Date(a.starts_at), tz)"
      :preferred-start="a.starts_at"
      :title="t(`Move · ${name}`, `Mover · ${name}`)"
      :move="{ appointmentId: a.id, startsAt: a.starts_at, endsAt: a.ends_at, roomId: a.room_id }"
      @booked="onMovedSelf"
      @close="moveSelf = false"
    />
    <CancelVisitSheet
      v-if="cancelOpen"
      :appointment="{
        id: a.id,
        patient_id: a.patient_id,
        clinic_id: a.clinic_id ?? context?.clinicId ?? null,
        practitioner_id: a.practitioner_id,
        appointment_type_id: a.appointment_type_id,
        starts_at: a.starts_at,
        ends_at: a.ends_at,
        patientName: name,
        typeName: a.appointment_types?.name ?? null,
        practitionerName: practitionerName,
      }"
      @done="onCancelled"
      @close="cancelOpen = false"
    />
    <CarePlanSheet v-if="planOpen" :patient-id="a.patient_id" :plan="fullPlan as never" :today="clinicDateOf(new Date(), tz)" @saved="onPlanSaved" @close="planOpen = false" />
  </div>
</template>
