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
import { formatShortDateYear } from '../../utils/billing'
import { correctionErrorText } from '../../utils/corrections'
import { formatMoney } from '../../utils/money'
import { bonoExpiryLine, bonoLocalToday } from '../../utils/bonoExpiry'
import { appointmentStage, hasArrived, isUnconfirmedStage, salidaLeadsWith } from '../../utils/appointmentStage'
import { saveChangeRequest } from '../../utils/changeRequest'
import { carePlanGapDays } from '../../utils/carePlanCadence'
import { nextVisitInLabel } from '../../utils/planRenewal'
import { carePlanTemplateSummary } from '../../utils/carePlanTemplates'
import type { PlanNextChoice } from '../../composables/usePlanRenewal'
import { shareReportFile, shareReportMessage } from '../utils/shareReportFile'
import type { VisitBono } from '../../utils/visitPayment'
import { ANY_PRACTITIONER, ON_DUTY_NOW } from '../composables/useNextVisitProposals'
import type { AttendedRow } from '../../utils/attendVisit'
import { SPECIAL_PRICE_REASONS } from '../../utils/visitCharging'
import { parseEurosToCents } from '../../utils/appointmentTypes'

export interface CheckoutSheetVisit {
  id: string
  patient_id: string
  clinic_id?: string | null
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  practitioner_by_flow?: boolean | null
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
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
// Who saw them can be said here («Atendido por»), ahead of the caller's reload.
const attended = ref<AttendedRow | null>(null)
const a = computed<CheckoutSheetVisit>(() => (attended.value ? { ...props.appointment, ...attended.value } : props.appointment))
const readOnly = computed(() => restricted('calendar_read_only'))
const canBook = computed(() => !!context.value && !readOnly.value && (context.value.isOwner || context.value.permissions.calendar_scope !== 'none'))

const name = computed(() => fullNameOf(a.value.patients))
const timeLabel = (iso: string | Date) => clockLabel(clinicTimeLabel(new Date(iso), tz.value))
const dayLabel = (d: Date | string) => new Date(d).toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', timeZone: tz.value }).replace('.', '')
const isToday = computed(() => clinicDateOf(new Date(a.value.starts_at), tz.value) === clinicDateOf(new Date(), tz.value))
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
// "Martes 9 dic · 10:30 – 10:45": the whole range, never cut (8 Dec 2026).
const whenLine = computed(() => {
  const day = new Date(a.value.starts_at).toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', month: 'short', timeZone: tz.value }).replace('.', '').replace(',', '')
  return `${capital(day)} · ${timeLabel(a.value.starts_at)} – ${timeLabel(a.value.ends_at)}`
})
// "Ajuste · <profesional>"
const whatLine = computed(() => [a.value.appointment_types?.name ?? t('Appointment', 'Cita'), attended.value ? nameOf(attended.value.practitioner_id) : (props.practitionerName ?? (isDutyVisit.value ? t('On duty', 'De turno') : null))].filter(Boolean).join(' · '))
// "Mar 16 dic": a proposed time's day, whole.
const slotDay = (d: Date) => capital(d.toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz.value }).replace(/\./g, '').replace(',', ''))
const stage = computed(() => appointmentStage(a.value))

// What they owe overall, when the caller did not say (Mi día has no money on
// it): read here, for a role that may see it.
const owedRead = ref<number | null>(null)
async function loadOwed() {
  if (props.owesCents !== null || !can('billing_history_view')) return
  const { data } = await supabase.from('patient_live_balances').select('outstanding_cents').eq('patient_id', a.value.patient_id).maybeSingle()
  owedRead.value = Math.max(0, (data as { outstanding_cents: number | null } | null)?.outstanding_cents ?? 0)
}
onMounted(loadOwed)
const owes = computed(() => props.owesCents ?? owedRead.value ?? 0)

// The clinic's optional steps (accounts.calendar_flow_steps): the arrival and
// "En consulta", each a tap to mark where the clinic marks it, never needed
// to charge. Where it checks patients in and this one has not been, "Marcar
// llegada" is the main button and "Procesar" sits beside it (salidaLeadsWith,
// as the web's window). A visit marked under the retired "Pasa a cobro" step
// without its arrival counts as in at it.
const clinicSettings = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))
onMounted(() => void clinicSettings.ensure())
const { fire } = useAutomations()
type FlowStep = 'arrived' | 'withp'
const STEP_COLUMN = { arrived: 'checked_in_at', withp: 'flow_with_practitioner_at' } as const
const markedNow = ref<Partial<Record<FlowStep, string>>>({})
const markedAt = (k: FlowStep) =>
  markedNow.value[k] ?? (k === 'withp' ? a.value.flow_with_practitioner_at : a.value.checked_in_at ?? a.value.flow_with_practitioner_at ?? a.value.flow_checkout_at) ?? null
const optionalSteps = computed(() => {
  const steps = clinicSettings.settings.value.flowSteps as readonly string[]
  const out: { key: FlowStep; label: string; at: string | null }[] = []
  if (steps.includes('arrived')) out.push({ key: 'arrived', label: t('Arrived', 'Llegó'), at: markedAt('arrived') })
  if (steps.includes('withp')) out.push({ key: 'withp', label: t('In session', 'En consulta'), at: markedAt('withp') })
  return out
})
const canMark = computed(() => !readOnly.value && isToday.value && !charged.value && ['pending', 'online', 'resched', 'confirmed', 'arrived', 'withp'].includes(stage.value))
const leadsWithCheckin = computed(
  () => !markedAt('arrived') && !charged.value && salidaLeadsWith(stage.value, clinicSettings.settings.value.flowSteps, a.value.starts_at, a.value.ends_at) === 'checkin',
)
const marking = ref(false)
async function mark(k: FlowStep): Promise<boolean> {
  if (marking.value || !canMark.value || markedAt(k)) return false
  marking.value = true
  error.value = ''
  const at = new Date().toISOString()
  const column = STEP_COLUMN[k]
  try {
    const { data, error: err } = await supabase
      .from('appointments')
      .update({ [column]: at } as never)
      .eq('id', a.value.id)
      .is(column, null)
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
  bonoAhead: true,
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
  splitParts,
  splitting,
  split,
  addPart,
  removePart,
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
  checkoutPackage,
  bonoWhenTheyCome,
} = co
onMounted(() => {
  if (can('billing_access') && !readOnly.value) void co.openBilling()
})
// -- Atendido por («Sala abierta») --------------------------------------------
// A visit seen by whoever is on duty is charged to somebody: its reports and
// commissions are theirs. With nobody down for it, charging asks first.
const onDuty = useOnDuty(supabase, () => context.value?.accountId)
onMounted(() => void onDuty.ensure())
const isDutyVisit = computed(() => onDuty.isDuty(a.value.clinic_id ?? context.value?.clinicId, a.value.appointment_type_id))
const askingWho = ref(false)
function asksWho(): boolean {
  askingWho.value = isDutyVisit.value && !a.value.practitioner_id && !readOnly.value
  return askingWho.value
}
// Read again at their price; the button waits for it.
const recharging = ref(false)
async function onAttended(row: AttendedRow) {
  const before = a.value.practitioner_id
  attended.value = row
  askingWho.value = false
  // Their own price for the type.
  emit('changed')
  if (before === row.practitioner_id || !chargingReady.value || charged.value) return
  recharging.value = true
  try {
    await co.openBilling()
  } finally {
    recharging.value = false
  }
}
// Two cards under the header (canvas C1): the balance -- real money only,
// what they owe in red or credit on account in green, and nothing when it is
// zero -- and the bono, with what is left of it. A bono's unused sessions are
// not money on account, so they are never added to the balance.
const balanceCard = computed(() => {
  if (!can('billing_history_view')) return null
  if (owes.value > 0) return { owing: true, cents: owes.value }
  if (chargingReady.value && spendableCreditCents.value > 0) return { owing: false, cents: spendableCreditCents.value }
  return null
})
const bonoCard = computed(() => {
  if (!can('billing_history_view')) return null
  const live = checkoutPackage.value ?? activePackages.value[0]
  if (chargingReady.value && live) return { name: live.package_name, left: live.sessions_total - live.sessions_used, total: live.sessions_total }
  if (props.bono && props.bono.choices <= 1) return { name: props.bono.packageName, left: props.bono.remaining, total: props.bono.total }
  return null
})
const formsLine = computed(() => (props.pendingForms > 0 ? t('Forms not filled in', 'Formularios sin hacer') : ''))
// "quedan 4 → 3 después de hoy": a bono's sessions once this visit draws one.
// «caduca el 14 dic 2027» under a bono offered here, amber in its last 30
// days. Expired bonos are not offered at all (useVisitCharging leaves them out).
function bonoExpiryNote(p: { expires_at?: string | null; sessions_total: number; sessions_used: number }) {
  const line = bonoExpiryLine(p, bonoLocalToday(), t, (day) => formatShortDateYear(`${day}T12:00:00`, lang.value))
  return line && line.state !== 'expired' ? line : null
}
function bonoLeftLabel(p: { sessions_total: number; sessions_used: number }) {
  const n = p.sessions_total - p.sessions_used
  return isToday.value ? t(`${n} left → ${n - 1} after today`, `quedan ${n} → ${n - 1} después de hoy`) : t(`${n} left → ${n - 1} after this visit`, `quedan ${n} → ${n - 1} después de esta cita`)
}

// The methods: the two the clinic has charged with most in the last 90 days
// as options, the rest under «Otro ▾» (canvas C1). Three or fewer are all shown.
const methodUseByAccount = useState<Record<string, Record<string, number>>>('payment-method-use', () => ({}))
onMounted(async () => {
  const accountId = context.value?.accountId
  if (!accountId || !can('payments_allocate') || methodUseByAccount.value[accountId]) return
  const since = new Date(Date.now() - 90 * 86400000).toISOString()
  const { data } = await supabase.from('payments').select('method').eq('account_id', accountId).gte('paid_at', since).order('paid_at', { ascending: false }).limit(1000)
  const use: Record<string, number> = {}
  for (const r of (data as { method: string | null }[] | null) ?? []) if (r.method) use[r.method] = (use[r.method] ?? 0) + 1
  methodUseByAccount.value = { ...methodUseByAccount.value, [accountId]: use }
})
const shownMethods = computed(() => {
  const list = paymentMethods.value
  if (list.length <= 3) return list
  const use = methodUseByAccount.value[context.value?.accountId ?? ''] ?? {}
  // A stable sort: on a tie, the clinic's own order.
  return [...list].sort((x, y) => (use[y.key] ?? 0) - (use[x.key] ?? 0)).slice(0, 2)
})
const otherMethods = computed(() => paymentMethods.value.filter((m) => !shownMethods.value.some((s) => s.key === m.key)))
const otherPicked = computed(() => checkoutChoice.value === 'money' && otherMethods.value.some((m) => m.key === checkoutMethod.value))
function onOtherMethod(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  if (v) pickMoneyMethod(v)
}

// Tap to Pay: the phone takes the card (useTapToPay, Android or iPhone, where the clinic has it on).
const tap = useCheckoutTapToPay(co, { clinicId: () => a.value.clinic_id ?? context.value?.clinicId, onWritten: () => emit('changed') })
const { methodPicked, pickMoneyMethod } = tap
const choosingSell = computed(() => checkoutChoice.value === 'sell')
// The add-a-service picker is a plain select that adds and goes back to its prompt.
function onAddPick(e: Event) {
  const el = e.target as HTMLSelectElement
  addExtra(el.value)
  el.value = ''
}
// «Cambiar precio» above the methods (useVisitCheckout saveVisitPrice), as
// the web's quick charge has it: a special price with the reason it prints on
// the receipt under, 0 € included, or back to the normal price.
const { sellUsesSession, receipt } = co
const { visitLine, normalVisitCents, specialVisitCents, canChangePrice } = co
const priceOpen = ref(false)
const priceInput = ref('')
const priceReason = ref('')
const priceReasonOther = ref('')
function openPrice() {
  const current = specialVisitCents.value
  priceInput.value = current != null ? (current / 100).toFixed(2).replace('.', ',') : ''
  const reason = visitLine.value?.price_change_reason ?? ''
  const known = SPECIAL_PRICE_REASONS.some((r) => r.value === reason)
  priceReason.value = reason ? (known ? reason : 'other') : ''
  priceReasonOther.value = reason && !known ? reason : ''
  priceOpen.value = true
}
const newPriceCents = computed(() => {
  const cents = parseEurosToCents(priceInput.value)
  return cents != null && Number.isFinite(cents) && cents >= 0 ? cents : null
})
const priceReasonText = computed(() => (priceReason.value === 'other' ? priceReasonOther.value.trim() : priceReason.value))
// Back to the normal price undoes a special one and needs no reason.
const priceReverting = computed(() => specialVisitCents.value != null && newPriceCents.value === normalVisitCents.value)
const priceChanges = computed(() => newPriceCents.value != null && (specialVisitCents.value != null || newPriceCents.value !== normalVisitCents.value))
const priceReady = computed(() => priceChanges.value && (priceReverting.value || priceReasonText.value.length > 0))
const priceNeedsReason = computed(() => priceChanges.value && !priceReverting.value && priceReasonText.value.length === 0)
async function savePrice() {
  if (!priceReady.value || newPriceCents.value == null) return
  if (await co.saveVisitPrice(newPriceCents.value, priceReverting.value ? null : priceReasonText.value)) priceOpen.value = false
}
async function restorePrice() {
  if (await co.restoreVisitPrice()) priceOpen.value = false
}
const chipClass = (on: boolean) =>
  `h-9 rounded-[10px] border px-3 text-[13.5px] ${on ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-600'}`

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

// -- «Añadir un pago» --------------------------------------------------------------
// A payment nobody wrote down, added from the visit it belongs to
// (useAddPayment), as the web's window has it: offered once the visit is done,
// today's or a past one. Its form takes the sheet, and the one button saves it.
const pay = useAddPayment({
  patientId: () => a.value.patient_id,
  accountId: () => context.value?.accountId,
  teamMemberId: () => context.value?.teamMemberId,
  startsAt: () => a.value.starts_at,
  visitDueCents: () => co.unpaidCents.value,
  payVisit: co.payVisitOn,
  onRecorded: () => {
    void co.refresh()
    void loadDebts()
    void loadOwed()
    emit('changed')
  },
})
const { open: payOpen, error: payError, saving: paySaving, canSave: payReady, amountCents: payCents } = pay
const nothingToCharge = computed(() => chargingReady.value && !(checkoutOffered.value && !charged.value) && !(aheadOffered.value && !charged.value) && !(paidAhead.value && !charged.value) && !(finishable.value && !charged.value))
const visitDone = computed(() => a.value.status === 'completed' || charged.value || (a.value.status === 'booked' && !isToday.value && new Date(a.value.starts_at) < new Date()))
const canAddPayment = computed(() => visitDone.value && chargingReady.value && !readOnly.value && can('billing_access') && can('payments_allocate'))
watch(canAddPayment, (yes) => {
  if (yes) void pay.loadDayPayments()
}, { immediate: true })
const savePaymentLabel = computed(() => (paySaving.value ? t('One moment…', 'Un momento…') : payCents.value > 0 ? t(`Save payment · ${formatMoney(payCents.value)}`, `Guardar pago · ${formatMoney(payCents.value)}`) : t('Save payment', 'Guardar pago')))
function startPayment() {
  if (!asksWho()) void pay.start()
}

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
  if (c === 'discharge') picked.value = []
}
const planName = computed(() => renewal.name.value.trim() || renewal.maintenanceName.value)

// -- Próxima cita and Sus próximas citas -------------------------------------
// The times follow the plan chosen above (its cadence), else the current plan's.
const next = useNextVisitProposals({ visit: () => a.value, gapDays: () => (planFollows.value ? carePlanGapDays(renewal.shape.value) : null) })
const { planLabel, futures, proposals, loading: proposalsLoading, team, who: nextWho, proposalWho, rooms: nextRooms } = next
// Several can be picked at once (8 Dec 2026): each is booked, with one
// confirmation for them all (useNextVisitProposals bookMany). None is to start
// with, as on the web: a time ticked for them was booked by a press meant only
// to charge.
const picked = ref<number[]>([])
const booked = ref<Date[]>([])
// Times chosen in the sheet's agenda, shown beside the proposals.
const agendaTimes = ref<number[]>([])
// Who each picked time is with (14 Dec 2026, canvas CtDChVYB… option B): the
// tab it was picked on, or under «Cualquiera» this visit's practitioner when
// free then, else the first who is. Booked with them (bookMany).
const pickedWho = ref<Record<number, string | null>>({})
const showWho = computed(() => team.value.length > 1 || next.nextOnDuty.value)
const whoTabs = computed(() => [...(next.nextOnDuty.value ? [{ id: ON_DUTY_NOW, full_name: t('On duty', 'De turno') }] : []), ...team.value, { id: ANY_PRACTITIONER, full_name: t('Anyone', 'Cualquiera') }])
const nameOf = (id: string | null | undefined) => team.value.find((m) => m.id === id)?.full_name ?? ''
function initialsOf(id: string) {
  const words = nameOf(id).split(/\s+/).filter((w) => w && !/^dra?\.?$/i.test(w))
  return words.slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('')
}
function whoFor(ms: number): string | null {
  if (nextWho.value === ON_DUTY_NOW) return null
  if (nextWho.value !== ANY_PRACTITIONER) return nextWho.value
  const free = proposalWho.value.get(ms) ?? []
  const own = a.value.practitioner_id
  return own && free.includes(own) ? own : (free[0] ?? own ?? null)
}
// The initials under a time: whose it is once picked; under «Cualquiera», everyone free then.
function slotInitials(ms: number): string {
  if (!showWho.value) return ''
  if (picked.value.includes(ms)) {
    const id = pickedWho.value[ms]
    return id ? initialsOf(id) : ''
  }
  if (nextWho.value !== ANY_PRACTITIONER) return ''
  return (proposalWho.value.get(ms) ?? []).map(initialsOf).join(' · ')
}
// The times on screen: this tab's, the agenda's, and every one already picked
// (on another tab too, so it can be seen and unticked).
const slots = computed(() => [...new Set([...proposals.value.map((d) => d.getTime()), ...agendaTimes.value, ...picked.value])].sort((x, y) => x - y).map((ms) => new Date(ms)))
async function chooseWho(id: string) {
  await next.setWho(id)
}
onMounted(async () => {
  await next.load()
  void readPlanEnding()
})
watch(
  () => (planFollows.value ? carePlanGapDays(renewal.shape.value) : null),
  async (gap, before) => {
    if (gap === before) return
    await next.repropose()
  },
)
// "en 4 semanas" beside the title: the plan chosen above, else the current one.
const nextHint = computed(() => {
  if (planFollows.value) return `${planName.value} · ${nextVisitInLabel(renewal.shape.value, t)}`
  if (next.plan.value) return planLabel.value
  return t('no plan: a week on', 'sin plan: una semana después')
})
function pick(ms: number) {
  if (booked.value.length || discharging.value) return
  if (picked.value.includes(ms)) {
    picked.value = picked.value.filter((x) => x !== ms)
    const { [ms]: _gone, ...rest } = pickedWho.value
    pickedWho.value = rest
    return
  }
  picked.value = [...picked.value, ms]
  pickedWho.value = { ...pickedWho.value, [ms]: whoFor(ms) }
}
const pickedDates = computed(() => [...picked.value].sort((x, y) => x - y).map((ms) => new Date(ms)))

// Which room each picked time goes in, said under the times and changeable
// (canvas CtDChVYB…, «Sala de la próxima cita», B; the web's checkout does
// the same). Not chosen here: the one useNextVisitProposals roomFor finds.
const pickedRoom = ref<Record<number, string | null>>({})
const roomChoices = computed(() => new Map(pickedDates.value.map((d) => [d.getTime(), next.roomFor(d, pickedWho.value[d.getTime()] ?? next.whoNow.value)])))
function roomOf(d: Date): string | null {
  const ms = d.getTime()
  return ms in pickedRoom.value ? pickedRoom.value[ms]! : (roomChoices.value.get(ms)?.roomId ?? null)
}
const roomNameOf = (id: string | null) => nextRooms.value.find((r) => r.id === id)?.name ?? ''
function roomOptions(d: Date) {
  const free = roomChoices.value.get(d.getTime())?.freeRoomIds ?? []
  const current = roomOf(d)
  return nextRooms.value.filter((r) => free.includes(r.id) || r.id === current)
}
function roomWhy(d: Date): string {
  const ms = d.getTime()
  const c = roomChoices.value.get(ms)
  // On duty, the place is what counts, not the room.
  if (ms in pickedRoom.value || !c || (next.nextOnDuty.value && !pickedWho.value[ms])) return ''
  if (c.reason === 'theirs' && pickedWho.value[ms] !== a.value.practitioner_id) return t('Their room', 'Su sala')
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
// A room chosen for a time goes with it when it is unticked.
watch(picked, (now) => {
  const kept = Object.fromEntries(Object.entries(pickedRoom.value).filter(([ms]) => now.includes(Number(ms))))
  if (Object.keys(kept).length !== Object.keys(pickedRoom.value).length) pickedRoom.value = kept
})
const whenShort = (d: Date) => `${dayLabel(d).toLowerCase()} · ${timeLabel(d)}`

// «Reservar el resto del plan · 8 visitas, martes 10:30»: the plan's visits
// still unbooked, from the first time picked on, at the plan's cadence.
const restOfPlan = ref(false)
const restOffered = computed(() => !planFollows.value && !discharging.value && !!next.plan.value && (next.remaining.value ?? 0) > 1 && !booked.value.length)
const restAnchor = computed(() => pickedDates.value[0] ?? proposals.value[0] ?? null)
const series = ref<Date[]>([])
watch([restOfPlan, () => restAnchor.value?.getTime() ?? null], async ([on, anchor]) => {
  series.value = on && anchor !== null ? await next.planSeries(new Date(anchor)) : []
})
const restCount = computed(() => (restOfPlan.value && series.value.length ? series.value.length : Math.min(next.remaining.value ?? 0, 26)))
const restLabel = computed(() => {
  const d = restAnchor.value
  const at = d ? `${d.toLocaleDateString(locale.value, { weekday: 'long', timeZone: tz.value })} ${timeLabel(d)}` : ''
  return t(`Book the rest of the plan · ${restCount.value} visits${at ? `, ${at}` : ''}`, `Reservar el resto del plan · ${restCount.value} visitas${at ? `, ${at}` : ''}`)
})
// What Procesar books: the times picked, and the rest of the plan when ticked.
const toBook = computed(() => {
  if (!canBook.value || discharging.value || booked.value.length) return []
  const all = new Map<number, Date>()
  for (const d of pickedDates.value) all.set(d.getTime(), d)
  if (restOfPlan.value && restOffered.value) for (const d of series.value) all.set(d.getTime(), d)
  return [...all.values()].sort((x, y) => x.getTime() - y.getTime())
})
const toBookLabel = computed(() => (toBook.value.length === 1 ? whenShort(toBook.value[0]!) : t(`${toBook.value.length} visits`, `${toBook.value.length} citas`)))

// «Ver agenda»: the practitioner's day in a sheet of its own (canvas C3), and
// «Calendario» / Mover: the Calendar tab, placing the visit (canvas C4).
const agendaOpen = ref(false)
const { place } = usePlaceInCalendar()
const dueDate = computed(() => clinicDateOf(proposals.value[0] ?? new Date(), tz.value))
const agendaWhat = computed(() => [nextWho.value === ON_DUTY_NOW ? t('On duty', 'De turno') : nameOf(next.whoNow.value) || props.practitionerName, a.value.appointment_types?.name, `${next.durationMin.value} min`].filter(Boolean).join(' · '))
function onAgendaPick(at: Date) {
  agendaOpen.value = false
  const ms = at.getTime()
  if (!slots.value.some((d) => d.getTime() === ms)) agendaTimes.value = [...agendaTimes.value, ms]
  if (!picked.value.includes(ms)) picked.value = [...picked.value, ms]
  // The agenda is the tab's practitioner's (this visit's under «Cualquiera»).
  pickedWho.value = { ...pickedWho.value, [ms]: next.whoNow.value }
}
function toCalendar(day?: string) {
  agendaOpen.value = false
  emit('close')
  void place({ patientId: a.value.patient_id, typeId: a.value.appointment_type_id, practitionerId: next.whoNow.value, day: day ?? dueDate.value, plan: restOfPlan.value && restOffered.value })
}
function moveVisit(v: { id: string; starts_at: string; practitioner_id: string | null; appointment_type_id: string | null }) {
  emit('close')
  void place({ patientId: a.value.patient_id, typeId: v.appointment_type_id, practitionerId: v.practitioner_id, day: clinicDateOf(new Date(v.starts_at), tz.value), move: v.id })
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

// The patient wants another time and has not picked it: the same mark their
// "Cambiar cita" reply leaves (utils/changeRequest), on and off by hand.
const changeRequested = computed(() => stage.value === 'resched')
const canRequestChange = computed(() => stillOpen.value && !hasArrived(stage.value) && !markedAt('arrived'))
async function toggleChangeRequest() {
  moreOpen.value = false
  if (busy.value || !canRequestChange.value) return
  const marking = !changeRequested.value
  working.value = true
  error.value = ''
  try {
    if (!(await saveChangeRequest(supabase, a.value.id, marking))) {
      error.value = t('Could not save the change.', 'No se ha podido guardar el cambio.')
      return
    }
    emit('changed')
    emit('done', marking ? t('Marked “Wants to move”. No reminder goes out.', 'Marcada «Quiere cambiar». No se envía recordatorio.') : t('“Wants to move” removed.', '«Quiere cambiar» quitado.'), [])
  } finally {
    working.value = false
  }
}

// The ways a visit ends other than charging it: no-show and moving it from the
// footer, cancelling and undoing a finished one from the menu. Not once it is
// charged here, and never on a read-only calendar (the database refuses).
const stillOpen = computed(() => a.value.status === 'booked' && !readOnly.value && !charged.value)
// Locked once they are in the building, as on the web.
const canNoShow = computed(() => stillOpen.value && !hasArrived(stage.value) && !markedAt('arrived'))
const canMove = stillOpen
const canCancel = computed(() => stillOpen.value && !hasArrived(stage.value))
const canUndoNoShow = computed(() => a.value.status === 'no_show' && !readOnly.value)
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
    await afterNoShow()
  } finally {
    working.value = false
  }
}
// «No vino» on a visit already done and charged (CalendarChargedNoShowDialog).
const chargedNoShowOpen = ref(false)
async function onChargedNoShow() {
  chargedNoShowOpen.value = false
  await afterNoShow()
}
async function afterNoShow() {
  fire('appointment.no_show', { patientId: a.value.patient_id, appointmentId: a.value.id })
  // The fee raises an invoice, which only billing_access may insert.
  const accountId = context.value?.accountId
  const feeCents = accountId && can('billing_access') ? await missedAppointmentFeeCents(supabase, accountId) : null
  let feeNote = ''
  if (accountId && feeCents) {
    const question = t(`Add the ${formatMoney(feeCents)} missed-appointment fee to this patient's balance?`, `¿Añadir el cargo por no presentarse de ${formatMoney(feeCents)} a su saldo?`)
    if (await ask({ title: question, confirmLabel: t('Add the fee', 'Añadir el cargo'), cancelLabel: t('No charge', 'Sin cargo') })) {
      const ok = await chargeMissedAppointmentFee(supabase, { accountId, patientId: a.value.patient_id, feeCents })
      feeNote = ok ? '' : ` ${t('The fee could not be added.', 'No se ha podido añadir el cargo.')}`
    }
  }
  emit('changed')
  emit('done', t('Marked as a no-show.', 'Marcada como no vino.') + feeNote, [t('no-show', 'no vino')])
}
const cancelOpen = ref(false)
function onCancelled(message: string) {
  cancelOpen.value = false
  emit('changed')
  emit('done', message, [])
}
// Undo «No vino» marked by mistake, as on the web (AppointmentPanel.undoNoShow).
async function undoNoShow() {
  moreOpen.value = false
  if (busy.value) return
  const ok = await ask({
    title: t('Undo the no-show?', '¿Deshacer «No vino»?'),
    body: t('The visit goes back to booked. A missed-appointment fee already added stays on their balance.', 'La cita vuelve a quedar reservada. Si ya se añadió un cargo por no presentarse, sigue en su saldo.'),
    confirmLabel: t('Undo no-show', 'Deshacer «No vino»'),
  })
  if (!ok) return
  working.value = true
  error.value = ''
  const { data, error: err } = await supabase.from('appointments').update({ status: 'booked' } as never).eq('id', a.value.id).eq('status', 'no_show').select('id')
  working.value = false
  if (err || !(data ?? []).length) {
    error.value = err?.message ?? t('Could not save the change.', 'No se ha podido guardar el cambio.')
    return
  }
  emit('changed')
  emit('done', t('No-show undone.', 'Ya no consta como «No vino».'), [])
}
// Undo a visit finished by mistake -- the web's undo_visit: reopens it, gives
// the bono session back and voids that session's charge, all or nothing. A
// visit paid in money is refused: its factura is annulled first (PatientMoneyDetail).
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
    error.value =
      err.hint === 'has_payment'
        ? t('This visit has a payment recorded, so it can’t be undone here. Annul its factura first, under Payments on their record.', 'Esta visita tiene un pago registrado y no se puede deshacer aquí. Anula antes su factura en Pagos, en la ficha del paciente.')
        : correctionErrorText(err, t)
    return
  }
  emit('changed')
  emit('done', t('Visit undone.', 'Visita deshecha.'), [])
}

// -- The one button -------------------------------------------------------------
const working = ref(false)
const error = ref('')
// A bono picked for a visit still to come takes nothing now: its session is drawn when they come.
const willCharge = computed(() => checkoutOffered.value && !charged.value && canProcess.value && !bonoWhenTheyCome.value)
const willPayDebt = computed(() => payDebt.value && otherDebtCents.value > 0)
// Paid ahead and now happened: nothing to charge, but the visit is still open.
const willFinish = computed(() => finishable.value && !charged.value)
const willPlan = computed(() => planChoiceShown.value && !!planChoice.value && !planApplied.value)
const willBook = computed(() => toBook.value.length > 0)
const busy = computed(() => working.value || recharging.value || saving.value || processing.value || marking.value || finishing.value || renewal.busy.value)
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
    en.push(`what they owe (${formatMoney(otherDebtCents.value)})`)
    es.push(`lo que debe (${formatMoney(otherDebtCents.value)})`)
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
    en.push(`book ${toBookLabel.value}`)
    es.push(`reservar ${toBookLabel.value}`)
  }
  if (!en.length) return t('Nothing left to do: closes the window', 'Nada más que hacer: cierra la ventana')
  const s = t(joined(en, 'and'), joined(es, 'y'))
  return s.charAt(0).toUpperCase() + s.slice(1)
})
const primaryLabel = computed(() => (working.value || processing.value ? t('One moment…', 'Un momento…') : nothingToDo.value ? t('Done', 'Listo') : t('Process', 'Procesar')))
// While a bono is still to be chosen (two or more), charging cannot go ahead.
// A visit still to come is not charged here, so it does not wait for one.
const blockedReason = computed(() => {
  if (!checkoutOffered.value || charged.value) return ''
  if (!ahead.value && checkoutChoice.value === '') return t('Choose which bono pays for this visit.', 'Elige con qué bono se paga esta visita.')
  // A split whose parts do not add up: never close, or book, without charging.
  if (checkoutChoice.value === 'money' && splitting.value && split.value.error) return t('Check the amounts of the split payment.', 'Revisa los importes del pago dividido.')
  return ''
})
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
  if ((willCharge.value || willFinish.value) && asksWho()) return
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
      const byTap = tap.chosen.value
      const ok = byTap ? await tap.chargeByTap() : await co.processCheckout()
      if (!ok) return stop(byTap ? tap.error.value : chargeError.value || t('Could not charge the visit.', 'No se ha podido cobrar la visita.'))
      charged.value = true
      done.push(byBono ? t('charged with a bono', 'cobrada con bono') : byTap ? t('charged by Tap to Pay', 'cobrada con Tap to Pay') : t('charged', 'cobrada'))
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
    if (willBook.value) {
      const res = await next.bookMany(
        toBook.value,
        (at) => (at.getTime() in pickedWho.value ? (pickedWho.value[at.getTime()] ?? null) : next.whoNow.value),
        // A picked time goes in the room said under it; the rest of the plan finds its own.
        (at) => (picked.value.includes(at.getTime()) ? roomOf(at) : undefined),
      )
      if (res.booked.length) {
        booked.value = res.booked
        picked.value = []
        pickedWho.value = {}
        pickedRoom.value = {}
        restOfPlan.value = false
        done.push(res.booked.length === 1 ? t(`booked ${whenShort(res.booked[0]!)}`, `reservada ${whenShort(res.booked[0]!)}`) : t(`${res.booked.length} visits booked`, `${res.booked.length} citas reservadas`))
        emit('changed')
      }
      if (res.error) return stop(res.error)
    }
    emit('done', sentence(done), done)
  } finally {
    working.value = false
  }
}
</script>

<template>
  <AppSheet :label="t(`Visit · ${name}`, `Cita · ${name}`)" :width="520" framed class="relative" cy="visit-checkout-sheet" @close="emit('close')">
    <!-- Who, the visit, and its tools -->
    <div class="flex shrink-0 items-center justify-end gap-0.5 px-2">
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
      <NuxtLink
        :to="`/patients/${a.patient_id}`"
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle"
        :aria-label="t('Open the record', 'Abrir la ficha')"
        data-cy="visit-checkout-record"
      >
        <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 14c.6-2.6 2.75-4.25 5.25-4.25S12.65 11.4 13.25 14" /></svg>
      </NuxtLink>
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
    <div class="shrink-0 px-5">
      <h2 class="break-words text-[21px] font-semibold leading-tight tracking-[-0.015em] text-ink-900" data-cy="visit-checkout-name">{{ name }}</h2>
      <p class="pt-1 text-[14px] tabular-nums text-ink-900" data-cy="visit-checkout-when">{{ whenLine }}</p>
      <p class="text-[13px] text-ink-muted">{{ whatLine }}</p>
    </div>

    <!-- Más acciones -->
    <template v-if="moreOpen">
      <button type="button" class="absolute inset-0 z-10 cursor-default" :aria-label="t('Close the menu', 'Cerrar el menú')" tabindex="-1" @click="moreOpen = false" />
      <div class="absolute right-3 top-[58px] z-20 min-w-[230px] overflow-hidden rounded-[12px] border border-line bg-surface py-1 shadow-popover" role="menu" data-cy="visit-checkout-actions">
        <NuxtLink v-if="!fromVisit" :to="`/calendar/${a.id}`" role="menuitem" class="flex min-h-11 items-center px-4 text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-open">{{ t('Open the visit', 'Abrir la visita') }}</NuxtLink>
        <NuxtLink :to="`/patients/${a.patient_id}?tab=files`" role="menuitem" class="flex min-h-11 items-center px-4 text-[15px] text-ink-900 active:bg-surface-subtle">{{ t('Forms', 'Formularios') }}</NuxtLink>
        <button type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-plan" @click="openPlan">{{ t('Care plan', 'Plan de cuidado') }}</button>
        <button v-if="canConfirm" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-confirm" @click="markConfirmed">{{ t('Mark as confirmed', 'Marcar como confirmada') }}</button>
        <button v-if="canRequestChange" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-change-request" @click="toggleChangeRequest">{{ changeRequested ? t('Remove “Wants to move”', 'Quitar «Quiere cambiar»') : t('Mark “Wants to move”', 'Marcar «Quiere cambiar»') }}</button>
        <button v-if="canCancel" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-cancel" @click="moreOpen = false; cancelOpen = true">{{ t('Cancel the visit', 'Cancelar la cita') }}</button>
        <button v-if="canUndo" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-undo" @click="undoVisit">{{ t('Undo visit', 'Deshacer visita') }}</button>
        <button v-if="canUndo" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-charged-no-show" @click="moreOpen = false; chargedNoShowOpen = true">{{ t('No-show', 'No vino') }}</button>
        <button v-if="canUndoNoShow" type="button" role="menuitem" class="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-undo-no-show" @click="undoNoShow">{{ t('Undo no-show', 'Deshacer «No vino»') }}</button>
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
    <div v-if="a.patients?.red_flags?.trim() || formsLine" class="flex shrink-0 flex-col gap-1.5 px-5 pt-2" data-cy="visit-checkout-flags">
      <p v-if="a.patients?.red_flags?.trim()" class="flex items-start gap-2 rounded-[10px] border border-danger-border bg-danger-bg px-3 py-2 text-[13px] leading-snug text-danger-text">
        <svg class="mt-px h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
        <span class="line-clamp-2 min-w-0">{{ a.patients.red_flags.trim() }}</span>
      </p>
      <p v-if="formsLine" class="text-[13px] text-ink-muted">{{ formsLine }}</p>
    </div>

    <div v-if="payOpen" class="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
      <div class="flex min-h-11 items-center justify-between gap-3 pb-2 pt-3">
        <h3 class="text-[17px] font-semibold text-ink-900">{{ t('Add a payment', 'Añadir un pago') }}</h3>
        <button type="button" class="flex h-11 items-center text-[14px] text-ink-700 underline decoration-line-control underline-offset-4 disabled:opacity-50" :disabled="paySaving" data-cy="add-payment-back" @click="pay.cancel()">{{ t('Back', 'Volver') }}</button>
      </div>
      <CalendarAddPaymentForm :pay="pay" touch />
    </div>
    <div v-show="!payOpen" class="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
      <AttendedBy
        v-if="isDutyVisit && a.status !== 'cancelled' && a.status !== 'no_show'"
        :appointment="a"
        :practitioners="team"
        :me="context?.teamMemberId ?? null"
        :is-today="isToday"
        :time-label="timeLabel"
        :asking="askingWho"
        :read-only="readOnly || (a.status === 'completed' && !!a.practitioner_id)"
        @changed="onAttended"
      />
      <!-- Saldo and bono -->
      <div v-if="balanceCard || bonoCard" class="grid gap-2 pt-3" :class="balanceCard && bonoCard ? 'grid-cols-2' : 'grid-cols-1'" data-cy="visit-checkout-cards">
        <div v-if="balanceCard" class="rounded-[12px] border px-3.5 py-2.5" :class="balanceCard.owing ? 'border-danger-border bg-danger-bg' : 'border-success-border bg-success-bg'" data-cy="visit-checkout-balance">
          <p class="text-[11px] font-medium uppercase tracking-[.08em]" :class="balanceCard.owing ? 'text-danger-text' : 'text-success-text'">{{ t('Balance', 'Saldo') }}</p>
          <p class="text-[17px] font-semibold tabular-nums" :class="balanceCard.owing ? 'text-danger-text' : 'text-success-text'">
            {{ balanceCard.owing ? t(`Owes ${formatMoney(balanceCard.cents)}`, `Debe ${formatMoney(balanceCard.cents)}`) : t(`${formatMoney(balanceCard.cents)} in credit`, `${formatMoney(balanceCard.cents)} a favor`) }}
          </p>
        </div>
        <div v-if="bonoCard" class="rounded-[12px] border border-line-control px-3.5 py-2.5" data-cy="visit-checkout-bono-card">
          <p class="truncate text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">{{ bonoCard.name || t('Bono', 'Bono') }}</p>
          <p class="text-[17px] font-semibold tabular-nums text-ink-900">{{ t(`${bonoCard.left} of ${bonoCard.total} left`, `Quedan ${bonoCard.left} de ${bonoCard.total}`) }}</p>
          <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true"><div class="h-full rounded-full bg-ink-900" :style="{ width: `${bonoCard.total ? Math.max(0, Math.min(100, (bonoCard.left / bonoCard.total) * 100)) : 0}%` }" /></div>
        </div>
      </div>
      <!-- Cobro -->
      <section v-if="can('billing_access') && !readOnly" :aria-label="t('Charge', 'Cobro')">
        <div class="flex items-baseline justify-between pb-2.5 pt-4">
          <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">{{ t('Charge', 'Cobro') }}</h3>
          <p v-if="checkoutOffered && !charged && dueCents > 0" class="text-[15px] tabular-nums text-ink-900">{{ formatMoney(dueCents) }}</p>
        </div>
        <div v-if="!chargingReady" class="space-y-2">
          <UiSkeleton v-for="i in 2" :key="i" class="h-[52px] w-full rounded-[12px]" />
        </div>
        <div v-else-if="checkoutOffered && !charged" role="radiogroup" :aria-label="t('How this visit is paid', 'Cómo se paga esta visita')" class="flex flex-col gap-2" data-cy="visit-checkout-options">
          <button
            v-for="p in activePackages"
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
              <span v-if="bonoExpiryNote(p)" class="block text-[12.5px]" :class="bonoExpiryNote(p)!.state === 'soon' ? 'text-warning-text' : 'text-ink-muted'" data-cy="checkout-bono-expiry">{{ bonoExpiryNote(p)!.text }}</span>
            </span>
            <span class="shrink-0 text-right text-[12.5px] leading-tight tabular-nums text-ink-muted">{{ bonoLeftLabel(p) }}</span>
          </button>
          <!-- The visit's price, changeable here (web: VisitCheckout). -->
          <div v-if="canChangePrice && canTakeMoney && checkoutChoice === 'money'" class="flex flex-col gap-2" data-cy="checkout-visit-price">
            <div class="flex min-h-11 items-center justify-between gap-2 text-[14px] text-ink-600">
              <!-- Flex with a gap, not spaces: Vue drops the whitespace
              between the struck price and the new one. -->
              <span class="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                <span class="min-w-0 truncate">{{ a.appointment_types?.name || t('Visit', 'Visita') }} ·</span>
                <s v-if="specialVisitCents != null" class="tabular-nums text-ink-faint">{{ formatMoney(normalVisitCents) }}</s>
                <span class="tabular-nums">{{ formatMoney(specialVisitCents ?? normalVisitCents) }}</span>
                <span v-if="specialVisitCents != null && visitLine?.price_change_reason" class="text-ink-muted">· {{ visitLine.price_change_reason }}</span>
              </span>
              <button v-if="!priceOpen" type="button" :disabled="busy" class="h-11 shrink-0 px-1 text-[14px] text-brand-text disabled:opacity-60" data-cy="checkout-change-price" @click="openPrice">
                {{ t('Change price', 'Cambiar precio') }}
              </button>
            </div>
            <form v-if="priceOpen" class="flex flex-col gap-2.5 rounded-[12px] border border-line-control p-3" data-cy="appt-line-price-editor" @submit.prevent="savePrice">
              <label class="flex items-center gap-3 text-[14px] text-ink-600">
                <span class="flex-1">{{ withCurrencySymbol(t('Special price (€)', 'Precio especial (€)')) }}</span>
                <input
                  v-model="priceInput"
                  type="text"
                  inputmode="decimal"
                  autocomplete="off"
                  :placeholder="(normalVisitCents / 100).toFixed(2).replace('.', ',')"
                  class="h-11 w-28 rounded-[12px] border border-line-control bg-surface px-3 text-right text-[15px] tabular-nums text-ink-900"
                  data-cy="appt-special-price-input"
                />
              </label>
              <div class="flex flex-wrap gap-1.5" role="group" :aria-label="t('Reason', 'Motivo')">
                <button v-for="r in SPECIAL_PRICE_REASONS" :key="r.value" type="button" :aria-pressed="priceReason === r.value" :class="chipClass(priceReason === r.value)" :data-cy="`appt-special-price-reason-${r.value}`" @click="priceReason = r.value">
                  {{ t(r.en, r.es) }}
                </button>
                <button type="button" :aria-pressed="priceReason === 'other'" :class="chipClass(priceReason === 'other')" @click="priceReason = 'other'">{{ t('Other', 'Otro') }}</button>
              </div>
              <input
                v-if="priceReason === 'other'"
                v-model="priceReasonOther"
                type="text"
                maxlength="80"
                :aria-label="t('Reason for the special price', 'Motivo del precio especial')"
                :placeholder="t('Why this price? It shows on the receipt', '¿Por qué este precio? Sale en el recibo')"
                class="h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[15px] text-ink-900"
              />
              <p v-if="priceNeedsReason" class="text-[13px] text-ink-muted">{{ t('Pick a reason to save it: it shows on the receipt.', 'Elige un motivo para guardarlo: sale en el recibo.') }}</p>
              <div class="flex flex-wrap items-center gap-2">
                <button type="submit" :disabled="busy || !priceReady" class="h-11 rounded-[12px] bg-brand px-4 text-[15px] font-semibold text-brand-on disabled:opacity-50" data-cy="appt-special-price-save">
                  {{ saving ? t('Saving…', 'Guardando…') : t('Save price', 'Guardar precio') }}
                </button>
                <button type="button" class="h-11 px-3 text-[15px] text-ink-600" @click="priceOpen = false">{{ t('Cancel', 'Cancelar') }}</button>
                <button v-if="specialVisitCents != null" type="button" :disabled="busy" class="ml-auto h-11 px-1 text-[14px] text-ink-muted disabled:opacity-50" @click="restorePrice">
                  {{ t('Back to the normal price', 'Volver al precio normal') }}
                </button>
              </div>
            </form>
          </div>
          <!-- Money: one option per method, two to a row -->
          <div v-if="canTakeMoney && !(splitting && checkoutChoice === 'money')" class="grid grid-cols-2 gap-2">
            <!-- Tap to Pay: the card on this phone. Its own row, first of all
                 (Apple's App Requirements 5.2), never greyed out (5.3). -->
            <button v-if="tap.offered.value" type="button" role="radio" :aria-checked="tap.chosen.value" :disabled="busy" class="col-span-2" :class="optClass(tap.chosen.value)" data-cy="checkout-method-tap-to-pay" @click="tap.pickTap()">
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(tap.chosen.value)" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ tap.label.value }}</span>
              <span v-if="tap.chosen.value && creditCents > 0 && restCents > 0" class="shrink-0 text-[13px] tabular-nums text-ink-muted">{{ formatMoney(restCents) }}</span>
            </button>
            <button
              v-for="m in shownMethods"
              :key="m.key"
              type="button"
              role="radio"
              :aria-checked="methodPicked(m.key)"
              :disabled="busy"
              :class="optClass(methodPicked(m.key))"
              :data-cy="`checkout-method-${m.key}`"
              @click="pickMoneyMethod(m.key)"
            >
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(methodPicked(m.key))" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ m.name }}</span>
              <!-- With credit spent first, what this method still takes. -->
              <span v-if="methodPicked(m.key) && creditCents > 0 && restCents > 0" class="shrink-0 text-[13px] tabular-nums text-ink-muted" data-cy="checkout-method-rest">{{ formatMoney(restCents) }}</span>
            </button>
            <!-- «Otro ▾»: every other method, as one option -->
            <label v-if="otherMethods.length" class="relative col-span-2" :class="optClass(otherPicked)" data-cy="checkout-method-other">
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(otherPicked)" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ otherPicked ? (otherMethods.find((m) => m.key === checkoutMethod)?.name ?? '') : t('Other', 'Otro') }}</span>
              <AppChevron dir="down" :size="16" class="shrink-0 text-ink-muted" />
              <select :value="otherPicked ? checkoutMethod : ''" :disabled="busy" :aria-label="t('Other method', 'Otro método')" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" @change="onOtherMethod">
                <option value="" disabled>{{ t('Other method…', 'Otro método…') }}</option>
                <option v-for="m in otherMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
              </select>
            </label>
          </div>
          <!-- Credit on account comes off first; the method takes the rest
               (useVisitCheckout useCredit). Under the methods, so ticking
               one never moves them. -->
          <label v-if="checkoutChoice === 'money' && creditOffered" class="flex min-h-11 items-center gap-2.5 text-[14px] text-ink-900" data-cy="checkout-use-credit">
            <input v-model="useCredit" type="checkbox" class="h-5 w-5 shrink-0 rounded-[6px] border-2 border-line-control accent-[rgb(var(--color-brand))]" :disabled="busy" />
            <span class="min-w-0 tabular-nums">
              {{ t(`Use the ${formatMoney(Math.min(spendableCreditCents, moneyCents))} of credit`, `Usar los ${formatMoney(Math.min(spendableCreditCents, moneyCents))} de saldo`) }}
              <span class="text-ink-muted">· {{ moneyCents > spendableCreditCents ? t(`the method charges ${formatMoney(moneyCents - spendableCreditCents)}`, `el método cobra ${formatMoney(moneyCents - spendableCreditCents)}`) : t('covers the visit', 'cubre la visita') }}</span>
            </span>
          </label>
          <!-- «Dividir el pago» (canvas CtDChVYB…, A): the rest split between
               methods, the last part always the rest (useVisitCheckout split). -->
          <div v-if="canTakeMoney && splitting && checkoutChoice === 'money'" class="flex flex-col gap-2 rounded-[12px] border border-brand px-3.5 py-3 ring-[3px] ring-brand-tint" data-cy="checkout-split">
            <p class="text-[14px] font-medium tabular-nums text-ink-900">{{ t(`Split ${formatMoney(restCents)}`, `Dividir ${formatMoney(restCents)}`) }}</p>
            <div v-for="(p, i) in splitParts" :key="i" class="flex items-center gap-2" data-cy="checkout-split-part">
              <input
                v-if="i < splitParts.length - 1"
                v-model="p.amount"
                type="text"
                inputmode="decimal"
                placeholder="0,00"
                :disabled="busy"
                :aria-label="t('Amount', 'Importe')"
                data-cy="checkout-split-amount"
                class="h-11 w-28 shrink-0 rounded-[12px] border border-line-control bg-surface px-3 text-right text-[14px] tabular-nums text-ink-700"
              />
              <span v-else class="flex h-11 w-28 shrink-0 items-center justify-end border-b border-line-control px-3 text-[14px] tabular-nums" :class="split.restCents > 0 ? 'text-ink-700' : 'text-ink-muted'" data-cy="checkout-split-rest">{{ formatMoney(Math.max(0, split.restCents)) }}</span>
              <select v-model="p.method" :disabled="busy" :aria-label="t('Method', 'Método')" data-cy="checkout-split-method" class="h-11 min-w-0 flex-1 rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700">
                <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
              </select>
              <button type="button" :disabled="busy" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :aria-label="t('Take off this part', 'Quitar esta parte')" data-cy="checkout-split-remove" @click="removePart(i)">
                <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
            </div>
            <p v-if="split.error" role="alert" class="text-[12.5px] text-danger-text" data-cy="checkout-split-error">
              {{ split.error === 'over' ? t(`The parts add up to more than ${formatMoney(restCents)}.`, `Las partes suman más de ${formatMoney(restCents)}.`) : t('One of the amounts is not an amount.', 'Uno de los importes no es un importe.') }}
            </p>
            <p v-else class="text-[12.5px] text-ink-muted">{{ t('The last part is always the rest: no adding up.', 'La última parte es siempre el resto: no hay que sumar.') }}</p>
            <button type="button" :disabled="busy" class="min-h-11 self-start text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]" data-cy="checkout-split-add" @click="addPart">{{ t('+ Another method', '+ Otro método') }}</button>
          </div>
          <button
            v-else-if="canTakeMoney && checkoutChoice === 'money' && restCents > 0 && paymentMethods.length > 1"
            type="button"
            :disabled="busy"
            class="min-h-11 self-start text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]"
            data-cy="checkout-split-add"
            @click="addPart"
          >
            {{ t('Split between methods', 'Dividir entre métodos') }}
          </button>
          <!-- Services and products charged with the visit; on a visit that
               costs nothing, what is charged at all. -->
          <div v-if="canAddService" class="flex flex-col gap-1.5 pt-1" data-cy="checkout-extras">
            <p v-if="freeVisit && !extras.length" class="text-[13px] text-ink-muted">
              {{ t('This visit has no price. Add what is charged at it, or sell a bono.', 'Esta visita no tiene precio. Añade lo que se cobra en ella, o vende un bono.') }}
            </p>
            <ul v-if="extras.length" class="flex flex-col">
              <li v-for="(s, i) in extras" :key="`${s.id}-${i}`" class="flex min-h-11 items-center gap-2 border-b border-line-row text-[14px] text-ink-900" data-cy="checkout-extra">
                <span class="min-w-0 flex-1 truncate">{{ s.name }}</span>
                <span class="shrink-0 text-[13px] tabular-nums text-ink-700">{{ formatMoney(s.price_cents) }}</span>
                <button type="button" :disabled="busy" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :title="t(`Take off ${s.name}`, `Quitar ${s.name}`)" :aria-label="t(`Take off ${s.name}`, `Quitar ${s.name}`)" data-cy="checkout-extra-off" @click="takeOffExtra(i)">
                  <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </button>
              </li>
            </ul>
            <select :disabled="busy" :aria-label="t('Add a service or product', 'Añadir un servicio o producto')" data-cy="checkout-add-service" class="h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" @change="onAddPick">
              <option value="">{{ t('+ Add a service or product…', '+ Añadir un servicio o producto…') }}</option>
              <option v-for="s in services" :key="s.id" :value="s.id">{{ s.name }} ({{ formatMoney(s.price_cents) }})</option>
            </select>
          </div>
          <!-- Selling a bono, this visit its first session -->
          <button v-if="canOfferSell && !choosingSell" type="button" role="radio" :aria-checked="false" :disabled="busy" :class="optClass(false)" data-cy="visit-checkout-sell" @click="sellBono">
            <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="radioClass(false)" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ activePackages.length ? t('Sell another bono', 'Vender otro bono') : t('Sell a bono', 'Vender un bono') }}</span>
          </button>
          <div v-if="choosingSell" ref="sellBox" class="flex flex-col gap-2 rounded-[12px] border border-brand px-3.5 py-3 ring-[3px] ring-brand-tint" data-cy="checkout-sell">
            <p class="text-[14px] font-medium text-ink-900">{{ sellUsesSession ? t('Sell a bono · this visit is its first session', 'Vender un bono · esta visita es su primera sesión') : t('Sell a bono · this visit is charged apart', 'Vender un bono · esta visita se cobra aparte') }}</p>
            <BonoChoice v-if="bonoTemplates.length" v-model="sellId" :templates="bonoTemplates" :disabled="busy" cy="checkout-sell-select" />
            <p v-else class="text-[13.5px] text-ink-muted">{{ t('No bonos set up', 'No hay bonos configurados') }}</p>
            <template v-if="sellTemplate">
              <label v-if="sellDiscounting" class="flex flex-col gap-1 text-[12.5px] text-ink-muted">
                {{ withCurrencySymbol(t('Discounted price (€)', 'Precio con descuento (€)')) }}
                <input v-model="sellPrice" type="text" inputmode="decimal" :disabled="busy" class="h-11 w-full rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" />
              </label>
              <button type="button" :disabled="busy" class="min-h-11 self-start text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]" @click="sellDiscounting = !sellDiscounting">{{ sellDiscounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}</button>
              <p v-if="sellSpecialInvalid" class="text-[12.5px] text-ink-900">{{ t(`The price can be lowered, not raised: at most ${formatMoney(sellTemplate.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${formatMoney(sellTemplate.price_cents)}.`) }}</p>
              <div class="flex gap-2">
                <input v-model="sellAmount" type="text" inputmode="decimal" :aria-label="withCurrencySymbol(t('Paid now (€)', 'Pagado ahora (€)'))" :disabled="busy" class="h-11 w-28 rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700" />
                <select v-if="sellAmountCents > 0" v-model="sellMethod" :aria-label="t('Method', 'Método')" :disabled="busy" class="h-11 min-w-0 flex-1 rounded-[12px] border border-line-control bg-surface px-3 text-[14px] text-ink-700">
                  <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                </select>
              </div>
              <p v-if="sellSpecialCents === null && sellAmountCents < sellPriceCents" class="text-[12.5px] text-ink-muted">{{ t('The rest stays owed on the bono.', 'El resto queda pendiente en el bono.') }}</p>
              <CollabBonoApartSwitch v-if="co.apartOffered.value" v-model="sellUsesSession" :visit-name="a.appointment_types?.name || t('Visit', 'Visita')" :visit-cents="co.moneyCents.value" :bono-name="sellTemplate.name" :bono-cents="sellAmountCents" :disabled="busy" />
            </template>
          </div>
        </div>
        <div v-else-if="aheadOffered && !charged" class="flex items-center gap-3 rounded-[12px] bg-surface-subtle px-3.5 py-3" data-cy="visit-checkout-ahead">
          <span class="min-w-0 flex-1 text-[13.5px] text-ink-700">{{ t('This visit has not happened yet.', 'Esta cita todavía no ha ocurrido.') }}</span>
          <button type="button" :disabled="busy" class="flex h-11 shrink-0 items-center rounded-[12px] border border-line-control bg-surface px-3.5 text-[13.5px] text-ink-900 disabled:opacity-60" data-cy="checkout-charge-ahead" @click="startChargeAhead">
            {{ t(`Charge ${formatMoney(dueCents)} ahead`, `Cobrar ${formatMoney(dueCents)} por adelantado`) }}
          </button>
        </div>
        <p v-else-if="paidAhead && !charged" class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="visit-checkout-paid-ahead">
          {{ t('Paid ahead. The visit closes when they come.', 'Pagada por adelantado. La visita se cierra cuando venga.') }}
        </p>
        <p v-else-if="finishable && !charged" class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="visit-checkout-finish">
          {{ t('Already paid. All that is left is to close the visit.', 'Ya está pagada. Solo falta cerrar la visita.') }}
        </p>
        <CalendarVisitPaid
          v-if="nothingToCharge || canAddPayment"
          touch
          :class="nothingToCharge ? '' : 'pt-3'"
          :pay="pay"
          :session="co.sessionTaken.value"
          :payments="co.payments.value"
          :empty="!nothingToCharge ? '' : charged ? t('Charged.', 'Cobrada.') : t('Nothing to charge on this visit.', 'No hay nada que cobrar en esta visita.')"
          :can-add="canAddPayment"
          :data-cy="nothingToCharge ? 'visit-checkout-nothing' : undefined"
          @add="startPayment"
        />
        <!-- Their older unpaid charges, in the same press -->
        <div v-if="otherDebtCents > 0" class="pt-2" data-cy="visit-checkout-debt">
          <label class="flex min-h-11 items-center gap-2.5 text-[14px] text-ink-900">
            <input v-model="payDebt" type="checkbox" class="h-5 w-5 shrink-0 rounded-[6px] border-2 border-line-control accent-[rgb(var(--color-brand))]" :disabled="busy" data-cy="visit-checkout-debt-toggle" />
            <span>{{ t('Also charge what they owe', 'Cobrar también lo que debe') }} · <span class="tabular-nums">{{ formatMoney(otherDebtCents) }}</span></span>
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
          <span>{{ t(`Paid by ${renewal.membership.value.name}`, `Con ${renewal.membership.value.name}`) }} · {{ formatMoney(renewal.membership.value.price_cents) }}{{ renewal.membershipPeriod.value }}</span>
        </label>
      </section>

      <!-- Próxima cita -->
      <section v-if="canBook" :aria-label="t('Next visit', 'Próxima cita')">
        <div class="flex items-center justify-between gap-3 pb-2.5 pt-4">
          <div class="min-w-0">
            <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted" data-cy="visit-checkout-next-title">
              {{ t('Next visit', 'Próxima cita') }}<span v-if="picked.length > 1" class="normal-case tracking-normal text-ink-900"> · {{ t(`${picked.length} picked`, `${picked.length} elegidas`) }}</span>
            </h3>
            <p class="truncate text-[13px] text-ink-muted">{{ discharging ? t('discharged: none', 'alta: ninguna') : nextHint }}</p>
          </div>
          <button v-if="!discharging && !booked.length" type="button" class="flex h-9 shrink-0 items-center gap-1.5 rounded-pill border border-line-control px-3 text-[13px] text-ink-900 active:bg-surface-subtle" data-cy="visit-checkout-calendar" @click="toCalendar()">
            <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2.5 3.5h11v10h-11zM2.5 6.6h11M5.6 2v2M10.4 2v2" /></svg>
            {{ t('Calendar', 'Calendario') }}
          </button>
        </div>
        <template v-if="!discharging">
          <div v-if="proposalsLoading" class="grid grid-cols-2 gap-2">
            <UiSkeleton v-for="i in 4" :key="i" class="h-12 w-full rounded-[10px]" />
          </div>
          <p v-else-if="booked.length" class="rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-900" data-cy="visit-checkout-booked">
            {{ booked.length === 1 ? t(`Booked ${whenShort(booked[0]!)}`, `Reservada ${whenShort(booked[0]!)}`) : t(`${booked.length} visits booked, from ${whenShort(booked[0]!)}`, `${booked.length} citas reservadas, desde ${whenShort(booked[0]!)}`) }}
          </p>
          <template v-else>
            <!-- Who with: this visit's practitioner first, the others, «Cualquiera» -->
            <div v-if="showWho" v-glide role="tablist" :aria-label="t('Who with', 'Con quién')" class="-mx-1 mb-2 flex gap-1 overflow-x-auto px-1" data-cy="checkout-next-who">
              <button
                v-for="m in whoTabs"
                :key="m.id"
                type="button"
                role="tab"
                :aria-selected="nextWho === m.id"
                :disabled="busy"
                class="flex h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-2.5 text-[14px]"
                :class="nextWho === m.id ? 'border-ink-900 text-ink-900' : 'border-transparent text-ink-muted'"
                :data-cy="m.id === ANY_PRACTITIONER ? 'checkout-next-who-any' : `checkout-next-who-${m.id}`"
                @click="chooseWho(m.id)"
              >
                {{ m.full_name }}
              </button>
            </div>
            <div role="group" :aria-label="t('Next visit', 'Próxima cita')" class="grid grid-cols-2 gap-2" data-cy="visit-checkout-slots">
              <button
                v-for="s in slots"
                :key="s.getTime()"
                type="button"
                :aria-pressed="picked.includes(s.getTime())"
                :disabled="busy"
                class="flex h-12 min-w-0 items-center justify-between gap-1.5 rounded-[10px] border px-3 text-[14px] tabular-nums"
                :class="picked.includes(s.getTime()) ? 'border-brand bg-brand-tint text-brand-text ring-1 ring-brand' : 'border-line-control text-ink-900'"
                :data-who="(picked.includes(s.getTime()) ? pickedWho[s.getTime()] : whoFor(s.getTime())) ?? ''"
                data-cy="visit-checkout-slot"
                @click="pick(s.getTime())"
              >
                <span class="flex min-w-0 flex-col items-start leading-tight">
                  <span class="min-w-0 max-w-full truncate">{{ slotDay(s) }} <b class="font-semibold">{{ timeLabel(s) }}</b></span>
                  <span v-if="slotInitials(s.getTime())" class="max-w-full truncate text-[11px] text-ink-muted" data-cy="visit-checkout-slot-who">{{ slotInitials(s.getTime()) }}</span>
                </span>
                <span v-if="picked.includes(s.getTime())" class="shrink-0" aria-hidden="true">✓</span>
              </button>
              <button type="button" class="flex h-12 items-center justify-center rounded-[10px] border border-dashed border-line-control text-[14px] text-ink-700" data-cy="visit-checkout-agenda" @click="agendaOpen = true">{{ t('See the diary', 'Ver agenda') }}</button>
            </div>
            <!-- Each picked time and the room it goes in: the free ones then, and «Sin asignar». -->
            <ul v-if="nextRooms.length && pickedDates.length" class="flex flex-col pt-2" data-cy="visit-checkout-rooms">
              <li v-for="d in pickedDates" :key="d.getTime()" class="flex min-h-12 items-center gap-2.5 border-b border-line py-1.5 last:border-b-0">
                <span class="flex min-w-0 flex-1 flex-col leading-tight">
                  <span class="truncate text-[14px] text-ink-900"><span class="capitalize">{{ whenShort(d) }}</span><template v-if="showWho && pickedWho[d.getTime()]"> · {{ nameOf(pickedWho[d.getTime()]) }}</template><template v-else-if="next.nextOnDuty.value"> · {{ t('On duty', 'De turno') }}</template></span>
                  <span v-if="roomWhy(d)" class="truncate text-[12px] text-ink-muted" data-cy="visit-checkout-room-why">{{ roomWhy(d) }}</span>
                </span>
                <select
                  :disabled="busy"
                  class="h-11 max-w-[9rem] shrink-0 rounded-[10px] border border-line-control bg-surface px-2.5 text-[14px] text-ink-900"
                  :aria-label="t(`Room for ${whenShort(d)}`, `Sala de ${whenShort(d)}`)"
                  :data-room="roomOf(d) ?? ''"
                  data-cy="visit-checkout-room"
                  @change="chooseRoom(d, ($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="r in roomOptions(d)" :key="r.id" :value="r.id" :selected="r.id === roomOf(d)">{{ r.name }}</option>
                  <option value="" :selected="!roomOf(d)">{{ t('Unassigned', 'Sin asignar') }}</option>
                </select>
              </li>
            </ul>
            <label v-if="restOffered" class="flex min-h-11 items-center gap-2.5 pt-1.5 text-[14px] text-ink-900" data-cy="visit-checkout-rest-of-plan">
              <input v-model="restOfPlan" type="checkbox" class="h-5 w-5 shrink-0 rounded-[6px] border-2 border-line-control accent-[rgb(var(--color-brand))]" :disabled="busy" />
              <span class="min-w-0">{{ restLabel }}</span>
            </label>
            <p v-if="!proposalsLoading && futures.length && !picked.length" class="pt-2 text-[12.5px] text-ink-muted">{{ t('They already have a visit booked; pick a time to book another.', 'Ya tiene próxima cita; elige una hora para reservar otra.') }}</p>
          </template>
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
            <button v-if="canBook" type="button" class="flex h-11 shrink-0 items-center rounded-[12px] px-3 text-[13.5px] text-ink-700 active:bg-surface-subtle" :data-cy="`visit-checkout-move-${f.id}`" @click="moveVisit(f)">{{ t('Move', 'Mover') }}</button>
          </li>
        </ul>
      </section>
      <p v-if="notice" class="pt-3 text-[13px] text-ink-muted" role="status">{{ notice }}</p>
    </div>

    <!-- No vino / Mover, and the one button -->
    <div v-if="payOpen" class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
      <p v-if="payError" role="alert" class="px-1 pb-2 text-[13px] text-ink-900" data-cy="visit-checkout-error">{{ payError }}</p>
      <button type="button" class="flex h-[52px] w-full items-center justify-center rounded-[12px] bg-brand px-4 text-[16px] font-medium text-brand-on disabled:opacity-60" :disabled="!payReady" data-cy="add-payment-save" @click="pay.save()">
        <span class="truncate">{{ savePaymentLabel }}</span>
      </button>
    </div>
    <div v-else class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
      <TapToPayFooter :tap="tap" />
      <CollabReceiptPicker v-if="willCharge && !tap.chosen.value && receipt.offered.value" class="px-1 pb-1" :file="receipt.file.value" :progress="receipt.progress.value" :error="receipt.error.value" :disabled="busy" @choose="receipt.choose" />
      <p v-if="error || blockedReason" role="alert" class="px-1 pb-2 text-[13px]" :class="error ? 'text-ink-900' : 'text-ink-muted'" data-cy="visit-checkout-error">{{ error || blockedReason }}</p>
      <div class="flex items-center gap-1">
        <button v-if="canNoShow" type="button" class="flex h-[50px] w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle disabled:opacity-40" :disabled="busy" :title="t('No-show', 'No vino')" :aria-label="t('No-show', 'No vino')" data-cy="visit-checkout-no-show" @click="markNoShow">
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="5.5" r="2.75" /><path d="M1.75 13.5c.7-2.6 2.8-4 5.25-4 .9 0 1.7.2 2.4.5M11 10.5l3 3M14 10.5l-3 3" /></svg>
        </button>
        <button v-if="canMove" type="button" class="flex h-[50px] w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle disabled:opacity-40" :disabled="busy" :title="t('Move the visit', 'Mover la cita')" :aria-label="t('Move the visit', 'Mover la cita')" data-cy="visit-checkout-move" @click="moveVisit(a)">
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
    <template #after>
      <NextVisitAgendaSheet
        v-if="agendaOpen"
        :next="next"
        :due-date="dueDate"
        :sub="`${name} · ${nextHint}`"
        :what="agendaWhat"
        @pick="onAgendaPick"
        @calendar="toCalendar"
        @close="agendaOpen = false"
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
      <CalendarChargedNoShowDialog v-if="chargedNoShowOpen" :appointment-id="a.id" :first-name="a.patients?.first_name ?? name" :starts-at="a.starts_at" @done="onChargedNoShow" @close="chargedNoShowOpen = false" />
      <CarePlanSheet v-if="planOpen" :patient-id="a.patient_id" :plan="fullPlan as never" :today="clinicDateOf(new Date(), tz)" @saved="onPlanSaved" @close="planOpen = false" />
    </template>
  </AppSheet>
</template>
