<script setup lang="ts">
// The visit, at the table: who it is and what to watch for, today's note
// (saved as it is typed), the notes from earlier visits, charging, and
// "Finish visit" -> book the next one.
//
// Everything follows the person's role, the way the web does:
//   - notes with visit_notes_access; writing today's as you type needs
//     visit_notes_edit too (useVisitNoteDraft explains why). Without it the
//     role can still add one note with "Save note", as the web's Add note
//     allows, and the notes are otherwise read-only;
//   - bono sessions left with billing_history_view (the patient record's key
//     for money); charging with billing_access, as before;
//   - the visit's stage (check-in, into session, to checkout, and undoing
//     each), no-show and finish not on a read-only calendar
//     (calendar_read_only), which the database refuses anyway (0047);
//   - booking the next visit as the patient record offers it.
import { formatEur } from '../../../utils/billing'
import { checkoutDefaultChoice } from '../../../utils/bonoOrder'
import { specialBonoPriceCents } from '../../../utils/bonoSale'
import { openEndedPlanLabel } from '../../../utils/planRenewal'
import { listingActionLine, listingSummary, sideLettersFor, syncListingLine, type Listings } from '../../../utils/spinalListings'
import { appointmentStage, hasArrived, isUnconfirmedStage, nextStepWithin, STAGE_TRACK, trackIndex } from '../../../utils/appointmentStage'

definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const route = useRoute()
const router = useRouter()
const appointmentId = route.params.id as string
const t = useT()
const locale = computed(() => t('en-GB', 'es-ES'))

interface Appointment {
  id: string
  patient_id: string
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  confirmation_status: string | null
  source: string | null
  appointment_type_id: string | null
  practitioner_id: string | null
  clinic_id: string | null
  room_id: string | null
  team_members: { full_name: string } | null
  patients: { first_name: string; last_name: string | null; red_flags: string | null; yellow_flags: string | null; sticky_note: string | null; chief_complaint: string | null; diagnosis: string | null } | null
  appointment_types: { name: string; default_price_cents: number } | null
  clinics: { timezone: string | null } | null
}

const supabase = useSupabaseClient()
const { context, loading: contextLoading, can, restricted, ownDiaryOnly } = usePractitionerContext()
const { fire } = useAutomations()
const { ask } = useAppConfirm()
const { keyboardHeight } = useKeyboardInset()

const appointment = ref<Appointment | null>(null)
const loading = ref(true)
const billingOpen = ref(false)
// The practitioner's own price for this type when they have one -- what the
// desktop calendar and online booking charge (effectivePriceCents) -- else
// the type's default. Read when billing opens.
const visitPriceCents = ref<number | undefined>(undefined)

async function loadAppointment() {
  const { data } = await supabase
    .from('appointments')
    .select(
      'id, patient_id, starts_at, ends_at, status, checked_in_at, flow_with_practitioner_at, flow_checkout_at, confirmation_status, source, appointment_type_id, practitioner_id, clinic_id, room_id, team_members(full_name), patients(first_name, last_name, red_flags, yellow_flags, sticky_note, chief_complaint, diagnosis), appointment_types(name, default_price_cents), clinics(timezone)',
    )
    .eq('id', appointmentId)
    .maybeSingle()
  appointment.value = data as unknown as Appointment
  loading.value = false
}

const timeZone = computed(() => appointment.value?.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE)
const fullName = computed(() => [appointment.value?.patients?.first_name, appointment.value?.patients?.last_name].filter(Boolean).join(' '))
const initials = computed(() => [appointment.value?.patients?.first_name?.[0], appointment.value?.patients?.last_name?.[0]].filter(Boolean).join('').toUpperCase() || '?')
const typeName = computed(() => appointment.value?.appointment_types?.name ?? t('Appointment', 'Cita'))
const timeRange = computed(() => {
  const a = appointment.value
  if (!a) return ''
  const start = new Date(a.starts_at)
  const sameDay = clinicDateOf(start, timeZone.value) === clinicDateOf(new Date(), timeZone.value)
  const range = `${clinicTimeLabel(start, timeZone.value)}–${clinicTimeLabel(new Date(a.ends_at), timeZone.value)}`
  return sameDay ? range : `${shortDayLabel(start, locale.value, timeZone.value)} · ${range}`
})
function when(iso: string) {
  const d = new Date(iso)
  return `${shortDayLabel(d, locale.value, timeZone.value)}, ${clinicTimeLabel(d, timeZone.value)}`
}

// -- What the role allows --------------------------------------------------------
const readOnlyCalendar = computed(() => restricted('calendar_read_only'))
const canAct = computed(() => appointment.value?.status === 'booked' && !readOnlyCalendar.value)
const canBook = computed(() => {
  if (!context.value || readOnlyCalendar.value) return false
  return context.value.isOwner || context.value.permissions.calendar_scope !== 'none'
})
const canReadNotes = computed(() => can('visit_notes_access'))
const canWriteNotes = computed(() => can('visit_notes_access') && can('visit_notes_edit'))
const canAddNote = computed(() => can('visit_notes_access') && !can('visit_notes_edit'))
const notesScopeAll = computed(() => !!context.value && (context.value.isOwner || context.value.permissions.visit_notes_scope === 'all'))
const showMoney = computed(() => can('billing_history_view'))
// calendar_scope 'own': RLS returns only this person's own appointments, so
// a count of the plan's completed visits would leave out every one another
// practitioner saw -- "visit 1 of 12" on a plan half done. The plan's length
// is shown instead of a number that is wrong (ownDiaryOnly).

// -- Where it stands ------------------------------------------------------------
// The web's appointment panel ("Dónde está", AppointmentPanel.vue): one stage
// read from status, the confirmation and the three flow times
// (utils/appointmentStage), the same words and pill as the web calendar
// (useStageLabels), the track Confirmada -> Llegó -> En consulta -> Por
// cobrar -> Hecha, and the one step forward from here. This screen used to
// know only "in clinic" or not, so a patient the desk had moved on to
// checkout still read "En clínica" here.
const { stageLabel, stageLine } = useStageLabels()
const stage = computed(() => (appointment.value ? appointmentStage(appointment.value) : null))
const arrivedAt = computed(() => (appointment.value?.checked_in_at ? clinicTimeLabel(new Date(appointment.value.checked_in_at), timeZone.value) : null))
const onTrack = computed(() => !!stage.value && stage.value !== 'noshow' && stage.value !== 'cancelled')
// Only the steps this clinic marks (calendar settings > De la clínica), as
// on the web's panel: charging is always there and says the patient came.
const clinicSteps = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))
watch(() => context.value?.accountId, (id) => { if (id) void clinicSteps.ensure() }, { immediate: true })
const flowSteps = computed(() => clinicSteps.settings.value.flowSteps as readonly string[])
const trackSteps = computed(() => {
  const a = appointment.value
  const s = stage.value
  if (!a || !s) return []
  const idx = Math.max(0, trackIndex(s))
  const waiting = isUnconfirmedStage(s)
  const labels = [waiting ? stageLabel(s) : t('Confirmed', 'Confirmada'), t('Arrived', 'Llegó'), t('In session', 'En consulta'), t('To pay', 'Por cobrar'), t('Done', 'Hecha')]
  const times = [null, a.checked_in_at, a.flow_with_practitioner_at, a.flow_checkout_at, null]
  return STAGE_TRACK.map((key, i) => ({
    key,
    label: labels[i],
    when: times[i] ? clinicTimeLabel(new Date(times[i]!), timeZone.value) : '',
    state: waiting && i === 0 ? 'waiting' : i < idx ? 'done' : i === idx ? 'current' : 'next',
  })).filter((st) => st.key === 'confirmed' || st.key === 'completed' || flowSteps.value.includes(st.key) || st.state === 'current')
})
// The detail under the track ("había confirmado"). The not-yet-confirmed
// stages have their own box below the track, which says what to do about it.
const stageText = computed(() => {
  const a = appointment.value
  const s = stage.value
  if (!a || !s) return null
  return stageLine({ ...a, confirmation_sent_at: null, reminder_sent_at: null }, s)
})
// "Cobrar" is a step only for someone who may charge, and only until the
// billing card is open; "Finish visit" below completes a visit with nothing
// to charge, as the web's "Hecha, sin cobro" does.
const next = computed(() => {
  if (!stage.value || readOnlyCalendar.value) return null
  const n = nextStepWithin(stage.value, flowSteps.value)
  if (n === 'charge' && (!can('billing_access') || billingOpen.value)) return null
  return n
})
const nextLabel = computed(() => {
  switch (next.value) {
    case 'checkin':
      return t('Check in', 'Registrar llegada')
    case 'withp':
      return t('Into session', 'Pasa a consulta')
    case 'checkout':
      return t('To checkout', 'Pasar a cobro')
    case 'charge':
      return t('Charge', 'Cobrar')
    default:
      return ''
  }
})
// Undo the last flow step, for the tap that landed on the wrong patient.
const undoable = computed(() => {
  if (!canAct.value) return null
  if (stage.value === 'checkout') return { field: 'flow_checkout_at' as const, label: t('Undo checkout', 'Deshacer paso a cobro') }
  if (stage.value === 'withp') return { field: 'flow_with_practitioner_at' as const, label: t('Undo session', 'Deshacer consulta') }
  if (stage.value === 'arrived') return { field: 'checked_in_at' as const, label: t('Undo arrival', 'Deshacer llegada') }
  return null
})

const busy = ref(false)
const actionError = ref('')

// The web's check-in (AppointmentPanel's advance): the time, then the
// 'appointment.checked_in' automations -- only when this tap is what checked
// them in, so a double tap does not fire it twice.
// The home-screen widget counts today's visits done and who is in the waiting room.
const homeWidget = useStaffHomeWidget()
async function checkIn() {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  const { data, error } = await supabase
    .from('appointments')
    .update({ checked_in_at: new Date().toISOString() } as never)
    .eq('id', appointmentId)
    .is('checked_in_at', null)
    .select('id')
  if (error) actionError.value = error.message
  else if ((data ?? []).length > 0 && appointment.value) fire('appointment.checked_in', { patientId: appointment.value.patient_id, appointmentId })
  await loadAppointment()
  busy.value = false
  homeWidget.refresh({ force: true })
}

// Into session and to checkout: the web panel's advance, the same columns.
// Only while the step is still open, so a double tap does not move the time.
async function stepTo(field: 'flow_with_practitioner_at' | 'flow_checkout_at') {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  const { error } = await supabase
    .from('appointments')
    .update({ [field]: new Date().toISOString() } as never)
    .eq('id', appointmentId)
    .eq('status', 'booked')
    .is(field, null)
  if (error) actionError.value = error.message
  await loadAppointment()
  busy.value = false
  homeWidget.refresh({ force: true })
}
const billingCard = ref<HTMLElement | null>(null)
async function advance() {
  switch (next.value) {
    case 'checkin':
      return checkIn()
    case 'withp':
      return stepTo('flow_with_practitioner_at')
    case 'checkout':
      return stepTo('flow_checkout_at')
    case 'charge':
      // The web opens its Cobro tab; here billing is a card further down.
      await openBilling()
      billingCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}
async function undoStep() {
  const u = undoable.value
  if (!u || busy.value) return
  busy.value = true
  actionError.value = ''
  const { error } = await supabase.from('appointments').update({ [u.field]: null } as never).eq('id', appointmentId).eq('status', 'booked')
  if (error) actionError.value = error.message
  await loadAppointment()
  busy.value = false
  homeWidget.refresh({ force: true })
}

// -- Care plan -----------------------------------------------------------------
// The payment fields too: CarePlanSheet edits from here, and a plan saved
// without them would quietly go back to per visit.
interface Plan { name: string; total_visits: number | null; frequency_value: number; frequency_unit: string; visits_per_period: number | null; started_at: string; payment_kind: string | null; package_purchase_id: string | null; patient_membership_id: string | null }
const plan = ref<Plan | null>(null)
const visitNumber = ref<number | null>(null)
// Which visit of the plan THIS one is: the visits completed since the plan
// started (as the patient record and care_plan_continuity_alerts count them)
// before this one, plus this one. Stays the same once it is completed.
async function loadPlan() {
  const a = appointment.value
  if (!a) return
  const { data } = await supabase
    .from('care_plans')
    .select('name, total_visits, frequency_value, frequency_unit, visits_per_period, started_at, payment_kind, package_purchase_id, patient_membership_id')
    .eq('patient_id', a.patient_id)
    .order('created_at', { ascending: false })
    .limit(1)
  plan.value = ((data as Plan[] | null) ?? [])[0] ?? null
  if (!plan.value) return
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('patient_id', a.patient_id)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .neq('id', a.id)
    .gte('starts_at', plan.value.started_at)
    .lt('starts_at', a.starts_at)
  visitNumber.value = (count ?? 0) + 1
}
// Starting or changing the plan in the room (CarePlanSheet, as on the record).
const planSheetOpen = ref(false)
function onPlanSaved() {
  planSheetOpen.value = false
  loadPlan()
}

// -- Alerts and bono ----------------------------------------------------------
const alerts = computed(() => {
  const p = appointment.value?.patients
  if (!p) return []
  const rows: { key: string; text: string; cls: string }[] = []
  if (p.red_flags?.trim()) rows.push({ key: 'red', text: p.red_flags.trim(), cls: 'bg-danger-bg text-danger-text' })
  if (p.yellow_flags?.trim()) rows.push({ key: 'yellow', text: p.yellow_flags.trim(), cls: 'bg-warning-bg text-warning-text' })
  if (p.sticky_note?.trim()) rows.push({ key: 'note', text: p.sticky_note.trim(), cls: 'bg-surface-subtle text-ink-700' })
  return rows
})

// Pinned once the patient's card has scrolled away: by the time the note is
// being written the card is off the top of the screen, and with it the red
// flags -- the web's My Day had the same problem, two screens down. The strip
// shows the most serious alert and how many others there are; tapping it goes
// back to the card. Nothing to pin, nothing shown.
const headerCard = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const headerOut = ref(false)
let headerObserver: IntersectionObserver | null = null
watch([headerCard, scroller], ([card, root]) => {
  headerObserver?.disconnect()
  headerObserver = null
  headerOut.value = false
  if (!card || !root || typeof IntersectionObserver === 'undefined') return
  headerObserver = new IntersectionObserver(([entry]) => (headerOut.value = !entry?.isIntersecting), { root, threshold: 0 })
  headerObserver.observe(card)
})
onBeforeUnmount(() => headerObserver?.disconnect())
const pinnedAlert = computed(() => alerts.value.find((a) => a.key !== 'note') ?? null)
const pinnedMore = computed(() => alerts.value.length - 1)
function backToHeader() {
  headerCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// -- Charging (unchanged: composables/useVisitCharging.ts) -----------------------
// Charging the visit is the web's own implementation, which the calendar's
// Billing tab uses too. Who is charging comes from usePractitionerContext,
// since there is no account store in this app.
const {
  spendableCreditCents,
  activePackages,
  refresh: refreshMoney,
  invoice,
  loadingInvoice,
  appointmentIsUpcoming,
  packageCoverage,
  otherReceipts,
  saving,
  error,
  paidCents,
  balanceDueCents,
  paymentMethods,
  paymentRows,
  paymentTotalCents,
  init: initCharging,
  loadAppointmentTiming,
  loadInvoice,
  chargeVisit,
  visitMissing,
  addVisitLine,
  usePackageSession,
  bonoTemplates,
  loadBonoTemplates,
  canSellBono,
  sellBonoForVisit,
  recordPayment,
} = useVisitCharging({
  appointmentId,
  patientId: () => appointment.value?.patient_id ?? '',
  appointmentTypeName: () => appointment.value?.appointment_types?.name,
  appointmentTypePriceCents: visitPriceCents,
  accountId: () => context.value?.accountId,
  teamMemberId: () => context.value?.teamMemberId,
  can,
  // Paying in full or drawing a bono session completes the visit. When that
  // is what completed it, it is finished: the next step is the same as
  // "Finish visit" -- book the next one.
  onCompleted: async () => {
    const wasOpen = appointment.value?.status === 'booked'
    await loadAppointment()
    if (wasOpen && appointment.value?.status === 'completed') afterFinish()
  },
})

const bonoChip = computed(() => {
  if (!showMoney.value) return null
  const list = activePackages.value
  if (list.length === 0) return null
  const left = list.reduce((sum, p) => sum + Math.max(0, p.sessions_total - p.sessions_used), 0)
  const name = list.length === 1 ? list[0].package_name : t('Bonos', 'Bonos')
  return `${name} · ${left === 1 ? t('1 left', 'queda 1') : t(`${left} left`, `quedan ${left}`)}`
})

async function loadVisitPrice() {
  const appt = appointment.value
  if (!appt) return
  let priceCents = appt.appointment_types?.default_price_cents ?? 0
  if (appt.appointment_type_id && appt.practitioner_id) {
    const { data: override } = await supabase
      .from('appointment_type_overrides')
      .select('price_cents')
      .eq('appointment_type_id', appt.appointment_type_id)
      .eq('team_member_id', appt.practitioner_id)
      .maybeSingle()
    const own = (override as { price_cents: number | null } | null)?.price_cents
    if (own != null) priceCents = own
  }
  visitPriceCents.value = priceCents
}

// Opening billing is a read. Nothing is written until "Charge" or a bono is
// pressed -- the same choice the web's Billing tab offers.
async function openBilling() {
  billingOpen.value = true
  await loadVisitPrice()
  await initCharging()
  // The method the checkout opens on is the account's default (init sets it).
  checkoutMethod.value = paymentRows.value[0]?.method ?? 'cash'
  chargingReady.value = true
}
function euros(cents: number) {
  return formatEur(cents)
}
// The rate a bono button quotes, rounded the way the session is billed.
// A bono invoiced in full when it was sold charges nothing per visit
// (bonoVisitChargeCents), so it says that instead of a rate.
function bonoRateLabel(p: { price_cents: number; sessions_total: number; charged_at_purchase?: boolean }) {
  if (!p.sessions_total) return '—'
  if (p.charged_at_purchase) return t('already paid', 'ya pagado')
  return euros(bonoVisitChargeCents(p))
}

// -- Checkout: how the visit is paid, already chosen, and one button -------------
// The web panel's CalendarVisitCheckout, for the same reason: taking a bono
// session here was "Bill this visit" at the foot of the screen, under the
// notes, and then the bono; paying in money was a third tap. Now the choice
// sits under the stage track as soon as the visit can be charged, the bono
// selected, and "Process" does it. Nothing is written until it is pressed.
// The billing card further down stays for a part payment or a split.
const chargingReady = ref(false)
// Whether the visit is still "upcoming" is read when charging is set up.
// Checking in early -- or undoing the arrival, or moving the appointment --
// changes the answer without leaving this screen, and the checkout stayed
// hidden until the appointment was opened again. Read it again when they move.
watch(
  () => [appointment.value?.checked_in_at ?? null, appointment.value?.starts_at ?? null],
  () => {
    if (chargingReady.value) void loadAppointmentTiming()
  },
)
const processing = ref(false)
const checkoutMethod = ref('cash')
// A receipt missing the visit itself (raised while its type cost 0 €) gets the
// visit added when Process is pressed -- useVisitCharging chargeVisit -- so it
// is quoted with it.
const dueCents = computed(() =>
  invoice.value ? balanceDueCents.value + (visitMissing.value ? (visitPriceCents.value ?? 0) : 0) : (visitPriceCents.value ?? 0),
)
const canTakeMoney = computed(() => can('payments_allocate') && dueCents.value > 0)
const checkoutOffered = computed(
  () =>
    chargingReady.value &&
    !readOnlyCalendar.value &&
    (processing.value ||
      (can('billing_access') &&
        (appointment.value?.status === 'booked' || appointment.value?.status === 'completed') &&
        !packageCoverage.value &&
        invoice.value?.status !== 'paid' &&
        invoice.value?.status !== 'void' &&
        !(appointmentIsUpcoming.value && !invoice.value) &&
        (activePackages.value.length > 0 || canTakeMoney.value))),
)
// 'money', 'sell', the id of the bono to draw from, or '' when nothing is picked
// yet: a patient holding one bono has already paid for this visit, so that bono
// is what opens selected; holding two or more, none is -- the front desk picks
// (utils/bonoOrder checkoutDefaultChoice, as on web).
const checkoutChoice = ref('money')
let checkoutChosen = false
watch(
  [activePackages, chargingReady],
  () => {
    if (!checkoutChosen) checkoutChoice.value = checkoutDefaultChoice(activePackages.value)
  },
  { immediate: true },
)
function pickCheckout(value: string) {
  checkoutChosen = true
  checkoutChoice.value = value
  if (value === 'sell' && bonoTemplates.value.length === 0) void loadBonoTemplates()
}
// Selling a bono with this visit as its first session -- the web checkout's
// "Vender un bono" (useVisitCharging.sellBonoForVisit). Paid at once, in full
// or in part, as the record's own "Vender bono" here; a sale in plazos is the
// web's.
const sellId = ref('')
const sellAmount = ref('')
// The price it is sold at: the bono's own, or lower for a discount (the web
// checkout's, utils/bonoSale specialBonoPriceCents).
const sellPrice = ref('')
// Shown only once reception asks for a discount (RecordMoneySheet says why).
const sellDiscounting = ref(false)
const sellMethod = ref('cash')
const sellTemplate = computed(() => bonoTemplates.value.find((b) => b.id === sellId.value) ?? null)
const sellAmountCents = computed(() => Math.round((parseFloat(sellAmount.value.replace(',', '.')) || 0) * 100))
const sellSpecialCents = computed(() => (sellTemplate.value && sellDiscounting.value ? specialBonoPriceCents(sellTemplate.value.price_cents, sellPrice.value) : null))
const sellSpecialInvalid = computed(() => sellSpecialCents.value !== null && (sellSpecialCents.value < 0 || sellSpecialCents.value > (sellTemplate.value?.price_cents ?? 0)))
const sellPriceCents = computed(() => sellSpecialCents.value ?? sellTemplate.value?.price_cents ?? 0)
function prefillSell() {
  sellPrice.value = sellTemplate.value ? (sellTemplate.value.price_cents / 100).toFixed(2) : ''
  sellAmount.value = sellPrice.value
}
watch(sellId, () => {
  sellDiscounting.value = false
  prefillSell()
  sellMethod.value = checkoutMethod.value !== 'credit' ? checkoutMethod.value : (paymentMethods.value[0]?.key ?? 'cash')
})
watch(sellDiscounting, (on) => {
  if (!on) prefillSell()
})
// What is taken now follows a discounted price, so the discount is not left owed.
watch(sellPrice, (value) => {
  if (sellTemplate.value && sellDiscounting.value) sellAmount.value = value
})
const checkoutPackage = computed(() => activePackages.value.find((p) => p.id === checkoutChoice.value) ?? null)
const checkoutLabel = computed(() => {
  if (saving.value || processing.value) return t('Processing…', 'Procesando…')
  if (checkoutPackage.value) return t(`Process · 1 session of ${checkoutPackage.value.package_name}`, `Procesar · 1 sesión de ${checkoutPackage.value.package_name}`)
  if (checkoutChoice.value === '') return t('Process · choose a bono', 'Procesar · elige un bono')
  if (checkoutChoice.value === 'sell') {
    return sellTemplate.value
      ? t(`Process · sell ${sellTemplate.value.name}, use 1 session`, `Procesar · vender ${sellTemplate.value.name} y usar 1 sesión`)
      : t('Process · choose a bono', 'Procesar · elige un bono')
  }
  return t(`Process · charge ${euros(dueCents.value)}`, `Procesar · cobrar ${euros(dueCents.value)}`)
})
async function processCheckout() {
  if (saving.value || processing.value) return
  // Nothing picked: without this the press fell through to charging in money.
  if (checkoutChoice.value === '') return
  if (checkoutChoice.value === 'sell' && (!sellTemplate.value || sellSpecialInvalid.value)) return
  if (checkoutChoice.value !== 'sell' && !checkoutPackage.value && !canTakeMoney.value) return
  // Held on screen until both writes are in: charging in money raises the
  // receipt and then pays it, with a reload between that is not "done".
  processing.value = true
  try {
    if (checkoutChoice.value === 'sell') {
      if (!sellTemplate.value) return
      const sold = await sellBonoForVisit({ packageId: sellTemplate.value.id, installments: 1, amountCents: sellAmountCents.value, priceCents: sellSpecialCents.value, method: sellMethod.value })
      // Sold but its session not taken (the payment failed): the next press
      // takes the new bono's session, not a second sale.
      if (sold && activePackages.value.some((p) => p.id === sold)) checkoutChoice.value = sold
      if (sold) sellId.value = ''
      return
    }
    if (checkoutPackage.value) {
      await usePackageSession(checkoutPackage.value)
      return
    }
    if (!invoice.value || visitMissing.value) await chargeVisit()
    if (!invoice.value || balanceDueCents.value <= 0) return
    paymentRows.value = [{ method: checkoutMethod.value, amount: (balanceDueCents.value / 100).toFixed(2) }]
    await recordPayment()
  } finally {
    processing.value = false
  }
}

// -- Today's note ------------------------------------------------------------------
const note = useVisitNoteDraft({
  appointmentId,
  accountId: () => context.value?.accountId,
  teamMemberId: () => context.value?.teamMemberId,
  canRead: () => canReadNotes.value,
  canWrite: () => canWriteNotes.value,
  canAdd: () => canAddNote.value,
  scopeAll: () => notesScopeAll.value,
})
const noteDraft = note.draft
const noteBox = ref<HTMLTextAreaElement | null>(null)
// Free text, or the four SOAP sections the web charts in (SoapNoteFields).
// A note already in sections opens in sections; otherwise the last choice on
// this device.
const NOTE_MODE_KEY = 'quiroflow_note_mode'
const noteMode = ref<'free' | 'soap'>('free')
try {
  if (localStorage.getItem(NOTE_MODE_KEY) === 'soap') noteMode.value = 'soap'
} catch {}
watch(
  () => note.loading.value,
  (l) => {
    if (!l && parseVisitNote(noteDraft.value).structured) noteMode.value = 'soap'
  },
)
// The listing writes itself into the note as one line ("Ajustado: …"): Action's
// first line in sections, the note's first line as free text. And a section
// brought over from the last visit (AppointmentsPreviousVisit) lands in the
// same place in today's. Both go through the note's own save-as-you-type.
const soapRef = ref<{ setListingLine: (line: string) => void; bringSection: (section: 'Subjective' | 'Objective' | 'Action' | 'Plan' | 'Note', text: string) => void } | null>(null)
const listingsRef = ref<{ setAll: (l: Listings) => void } | null>(null)
function onListingsChange(l: Listings) {
  if (!canWriteNotes.value) return
  const line = listingActionLine(listingSummary(l, (x) => x, sideLettersFor(t)), t)
  if (noteMode.value === 'soap' && soapRef.value) soapRef.value.setListingLine(line)
  else {
    const next = syncListingLine(noteDraft.value, line)
    if (next === noteDraft.value) return
    noteDraft.value = next
    note.onInput()
  }
}
function bringToNote(section: 'Subjective' | 'Objective' | 'Action' | 'Plan' | 'Note', text: string) {
  if (noteMode.value === 'soap' && soapRef.value) soapRef.value.bringSection(section, text)
  else {
    noteDraft.value = noteDraft.value.trim() ? `${noteDraft.value.replace(/\s+$/, '')}\n${text}` : text
    note.onInput()
  }
}

function setNoteMode(m: 'free' | 'soap') {
  noteMode.value = m
  try {
    localStorage.setItem(NOTE_MODE_KEY, m)
  } catch {}
}
// Add mode (no visit_notes_edit): nothing is saved until "Save note".
const addComposing = computed(() => canAddNote.value && note.addOpen.value)
const addedAtLabel = computed(() => (note.savedAt.value ? clinicTimeLabel(note.savedAt.value, timeZone.value) : ''))
const addStatus = computed(() => {
  switch (note.state.value) {
    case 'saving':
      return { text: t('Saving…', 'Guardando…'), cls: 'text-ink-muted2' }
    case 'dirty':
      return { text: t('Not saved yet · kept on this phone', 'Aún sin guardar · se queda en el móvil'), cls: 'text-ink-muted2' }
    case 'error':
      if (note.errorKind.value === 'offline') return { text: t('Offline · kept on this phone, saves when back online', 'Sin conexión · guardada en el móvil, se subirá al volver la conexión'), cls: 'text-warning-text' }
      if (note.errorKind.value === 'refused') return { text: t("Not saved: your role can't add notes. Kept on this phone.", 'No guardada: tu rol no puede añadir notas. Se queda en el móvil.'), cls: 'text-danger-text' }
      return { text: t('Not saved yet · kept on this phone, retrying', 'Aún sin guardar · se queda en el móvil, reintentando'), cls: 'text-warning-text' }
    default:
      return { text: t("Your role can't edit a note once it is saved.", 'Tu rol no puede editar una nota una vez guardada.'), cls: 'text-ink-faint' }
  }
})
const noteStatus = computed(() => {
  switch (note.state.value) {
    case 'dirty':
    case 'saving':
      return { text: t('Saving…', 'Guardando…'), cls: 'text-ink-muted2' }
    case 'saved':
      return {
        text: note.savedAt.value
          ? `${t('Saved', 'Guardada')} · ${clinicTimeLabel(note.savedAt.value, timeZone.value)}`
          : t('Saved', 'Guardada'),
        cls: 'text-ink-muted2',
      }
    case 'error':
      if (note.errorKind.value === 'offline') return { text: t('Offline · kept on this phone, saves when back online', 'Sin conexión · guardada en el móvil, se subirá al volver la conexión'), cls: 'text-warning-text' }
      if (note.errorKind.value === 'refused') return { text: t("Not saved: your role can't change this note. Kept on this phone.", 'No guardada: tu rol no puede cambiar esta nota. Se queda en el móvil.'), cls: 'text-danger-text' }
      return { text: t('Not saved yet · kept on this phone, retrying', 'Aún sin guardar · se queda en el móvil, reintentando'), cls: 'text-warning-text' }
    default:
      return { text: t('Saved as you type', 'Se guarda mientras escribes'), cls: 'text-ink-faint' }
  }
})
function focusNote() {
  noteBox.value?.focus()
}
function noteAuthor(n: { team_members: { full_name: string } | null }) {
  return n.team_members?.full_name ?? null
}
function noteTime(iso: string) {
  return clinicTimeLabel(new Date(iso), timeZone.value)
}

// Leaving the screen waits for the note to be saved. If it can't be (no
// signal), the text is already on the phone and comes back next time.
onBeforeRouteLeave(async () => {
  await note.flush()
  return true
})

// -- Previous notes --------------------------------------------------------------
interface PastNote {
  id: string
  body: string
  created_at: string
  appointment_id: string
  appointments: {
    starts_at: string
    appointment_types: { name: string } | null
    team_members: { full_name: string } | null
    practitioner_name: string | null
  } | null
}
const pastNotes = ref<PastNote[]>([])
const pastLoading = ref(true)
const pastError = ref(false)
const allNotesOpen = ref(false)
const PAST_PREVIEW = 2
// The patient's notes from every other visit, newest VISIT first -- the
// Clinical tab's query and order.
async function loadPastNotes() {
  const a = appointment.value
  if (!a || !canReadNotes.value) {
    pastLoading.value = false
    return
  }
  pastError.value = false
  const { data, error: err } = await supabase
    .from('visit_notes')
    .select('id, body, created_at, appointment_id, appointments!inner(starts_at, patient_id, appointment_types(name), team_members(full_name), practitioner_name)')
    .eq('appointments.patient_id', a.patient_id)
    .neq('appointment_id', a.id)
  if (err) pastError.value = true
  pastNotes.value = ((data as unknown as PastNote[]) ?? []).slice().sort((x, y) => {
    const xt = x.appointments?.starts_at ?? x.created_at
    const yt = y.appointments?.starts_at ?? y.created_at
    return yt.localeCompare(xt)
  })
  // Each earlier visit's listing beside its note.
  const ids = [...new Set(pastNotes.value.map((n) => n.appointment_id))].slice(0, 200)
  if (ids.length) {
    const { data: rows } = await supabase.from('visit_listings').select('appointment_id, listings').in('appointment_id', ids)
    pastListings.value = new Map(((rows as { appointment_id: string; listings: Listings }[] | null) ?? []).map((r) => [r.appointment_id, r.listings]))
  }
  pastLoading.value = false
}
const pastListings = ref<Map<string, Listings>>(new Map())
// Unless the note already says it, as one charted with the listing beside it does.
function pastListing(n: PastNote) {
  const summary = listingSummary(pastListings.value.get(n.appointment_id), (x) => x, sideLettersFor(t))
  return summary && !n.body.includes(summary) ? summary : ''
}
function pastHeading(n: PastNote) {
  const at = new Date(n.appointments?.starts_at ?? n.created_at)
  const day = at.toLocaleDateString(locale.value, { day: 'numeric', month: 'short', timeZone: timeZone.value }).replace(/\./g, '')
  return [day, n.appointments?.appointment_types?.name, n.appointments?.team_members?.full_name ?? n.appointments?.practitioner_name].filter(Boolean).join(' · ')
}
const SECTION_LABELS = computed<Record<string, string>>(() => ({
  Subjective: t('Subjective', 'Subjetivo'),
  Objective: t('Objective', 'Objetivo'),
  Action: t('Action', 'Actuación'),
  Plan: t('Plan', 'Plan'),
}))
// A charted note is four labelled sections (utils/visitNote): shown with the
// labels in the reader's language, the rest as written.
function noteText(body: string) {
  const parsed = parseVisitNote(body)
  if (!parsed.structured) return body.trim()
  return [parsed.preamble, ...parsed.sections.map((s) => `${SECTION_LABELS.value[s.label]}: ${s.text}`)].filter(Boolean).join('\n')
}

// -- No-show -------------------------------------------------------------------------
// The web's "No-show" (AppointmentPanel.markNoShow): the status, the
// 'appointment.no_show' automations, then the missed-appointment fee if the
// clinic charges one, asked once. Asked first here too: on a phone the button
// is one thumb away from "Finish visit".
async function markNoShow() {
  const a = appointment.value
  if (!a || busy.value) return
  if (!(await ask({ title: t(`Mark ${fullName.value} as a no-show?`, `¿Marcar que ${fullName.value} no vino?`), confirmLabel: t('No-show', 'No vino'), cancelLabel: t('Cancel', 'Cancelar') }))) return
  busy.value = true
  actionError.value = ''
  const { data, error: err } = await supabase
    .from('appointments')
    .update({ status: 'no_show' } as never)
    .eq('id', a.id)
    .eq('status', 'booked')
    .select('id')
  if (err) actionError.value = err.message
  else if ((data ?? []).length > 0) {
    fire('appointment.no_show', { patientId: a.patient_id, appointmentId: a.id })
    // The fee raises an invoice, which only billing_access may insert: asking
    // anyone else offered a charge the database then refused without a word.
    const accountId = context.value?.accountId
    const feeCents = accountId && can('billing_access') ? await missedAppointmentFeeCents(supabase, accountId) : null
    if (accountId && feeCents) {
      const question = t(`Add the ${formatEur(feeCents)} missed-appointment fee to this patient's balance?`, `¿Añadir el cargo por no presentarse de ${formatEur(feeCents)} a su saldo?`)
      if (await ask({ title: question, confirmLabel: t('Add the fee', 'Añadir el cargo'), cancelLabel: t('No charge', 'Sin cargo') })) {
        const charged = await chargeMissedAppointmentFee(supabase, { accountId, patientId: a.patient_id, feeCents })
        if (!charged) actionError.value = t('Marked as a no-show, but the fee could not be added.', 'Marcada como no vino, pero no se ha podido añadir el cargo.')
        if (showMoney.value) refreshMoney()
      }
    }
  }
  await loadAppointment()
  busy.value = false
}

// -- Finish visit -> book the next one ------------------------------------------------
// Finishing is the web's "Done" (AppointmentPanel.markDone) through
// utils/completeVisit: completed, and 'appointment.completed' fired only if
// this tap is what completed it. Paying or drawing a bono may have completed
// it already -- then nothing is written and nothing fires again; and paying
// after finishing does not fire it again either (useVisitCharging uses the
// same helper).
async function finishVisit() {
  const a = appointment.value
  if (!a || busy.value) return
  busy.value = true
  actionError.value = ''
  await note.flush()
  const { completedNow, error: err } = await completeVisit(supabase, a.id)
  if (err) {
    actionError.value = err
    busy.value = false
    return
  }
  if (completedNow) fire('appointment.completed', { patientId: a.patient_id, appointmentId: a.id })
  await loadAppointment()
  busy.value = false
  if (appointment.value?.status === 'completed') afterFinish()
}

interface NextVisit { id: string; starts_at: string; appointment_types: { name: string } | null; team_members: { full_name: string } | null }
const bonoUsed = ref(false)
const nextVisit = ref<NextVisit | null>(null)
const bookOpen = ref(false)
const alreadyBookedOpen = ref(false)
const bookedNotice = ref('')

// After a visit is finished: if they already have a visit booked, say so
// rather than offer another; otherwise the book-next sheet, which suggests the
// day from the care plan (it counts from this visit, now their last).
async function afterFinish() {
  const a = appointment.value
  if (!a) return
  homeWidget.refresh({ force: true })
  const [{ data: session }, { data: upcoming }] = await Promise.all([
    supabase.from('package_sessions').select('id').eq('appointment_id', a.id).limit(1),
    supabase
      .from('appointments')
      .select('id, starts_at, appointment_types(name), team_members(full_name)')
      .eq('patient_id', a.patient_id)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .neq('id', a.id)
      .gt('starts_at', new Date().toISOString())
      .order('starts_at')
      .limit(1),
  ])
  bonoUsed.value = ((session as unknown[] | null) ?? []).length > 0
  nextVisit.value = ((upcoming as unknown as NextVisit[] | null) ?? [])[0] ?? null
  if (nextVisit.value) alreadyBookedOpen.value = true
  else if (canBook.value) bookOpen.value = true
  else alreadyBookedOpen.value = true
  loadPlan()
  if (showMoney.value) refreshMoney()
}

function openBookNext() {
  afterFinish()
}

function onBooked(e: { startsAt: string; count?: number }) {
  bookOpen.value = false
  bookedNotice.value = (e.count ?? 1) > 1 ? t(`${e.count} visits booked, from ${when(e.startsAt)}`, `${e.count} citas reservadas, desde ${when(e.startsAt)}`) : `${t('Next visit booked', 'Próxima cita reservada')}: ${when(e.startsAt)}`
}

// Moving or cancelling from here: the same sheets as the agenda.
const moveOpen = ref(false)
const cancelOpen = ref(false)
async function onMoved(e: { startsAt: string }) {
  const before = appointment.value?.starts_at
  moveOpen.value = false
  await loadAppointment()
  bookedNotice.value = before && Date.parse(before) === Date.parse(e.startsAt) ? t('Visit changed.', 'Cita cambiada.') : `${t('Moved to', 'Movida al')} ${when(e.startsAt)}`
}

// Whether the patient has said they are coming, while that is still open:
// the reminder went out with no reply, they booked online, or they asked to
// change it. The same stages the web calendar draws dashed
// (isUnconfirmedStage). A visit no confirmation was ever asked for is firm and
// shows nothing -- this used to offer "Confirmed by phone" on every visit
// that was not explicitly confirmed, those included, which read as a status
// rather than as something to do.
const unconfirmed = computed<{ title: string; sub: string } | null>(() => {
  const a = appointment.value
  if (!a) return null
  const s = stage.value
  const markHint = t('If they confirmed by phone or at the desk, mark it here.', 'Si lo ha confirmado por teléfono o en recepción, márcala aquí.')
  if (s === 'pending') return { title: t('Not confirmed yet', 'Sin confirmar'), sub: `${t('The reminder went out and they have not replied.', 'Se envió el recordatorio y no ha respondido.')} ${markHint}` }
  if (s === 'online') return { title: t('Not confirmed yet', 'Sin confirmar'), sub: `${t('They booked it online.', 'La reservó en línea.')} ${markHint}` }
  if (s === 'resched') return { title: t('Asked to change it', 'Ha pedido cambiarla'), sub: t('They replied to the reminder asking for another time. Change it below, or mark it confirmed if they are keeping it.', 'Respondió al recordatorio pidiendo otra hora. Cámbiala abajo, o márcala como confirmada si la mantiene.') }
  return null
})

// Confirmed by phone or at the desk rather than by replying to WhatsApp, as
// the web's appointment panel does.
async function markConfirmed() {
  const a = appointment.value
  if (!a || busy.value) return
  busy.value = true
  actionError.value = ''
  const { data, error } = await supabase.from('appointments').update({ confirmation_status: 'confirmed' } as never).eq('id', a.id).select('id')
  busy.value = false
  if (error || !data?.length) {
    actionError.value = t('Could not mark it confirmed.', 'No se ha podido marcar como confirmada.')
    return
  }
  a.confirmation_status = 'confirmed'
}

// Undo a visit finished by mistake -- the web's undo_visit (20261006170032):
// reopens it, gives the bono session back and voids that session's charge,
// all or nothing. A visit paid in money is refused: that is a refund, on the
// web. A wrong tap on "Finish" drew a bono session with no way back here.
const canUndoVisit = computed(() => appointment.value?.status === 'completed' && !readOnlyCalendar.value)
async function undoVisit() {
  const a = appointment.value
  if (!a || busy.value) return
  const ok = await ask({
    title: t('Undo this visit?', '¿Deshacer esta visita?'),
    body: t('It goes back to booked. A bono session used on it is returned and its charge voided.', 'Vuelve a quedar reservada. Si usó una sesión de bono, se devuelve y se anula su cargo.'),
    confirmLabel: t('Undo visit', 'Deshacer visita'),
    danger: true,
  })
  if (!ok) return
  busy.value = true
  actionError.value = ''
  const { error } = await supabase.rpc('undo_visit' as never, { p_appointment_id: a.id } as never)
  busy.value = false
  if (error) {
    actionError.value = undoVisitError((error as { hint?: string }).hint, error.message)
    return
  }
  await loadAppointment()
  // The session is back on the bono and its charge void: offer the visit again.
  if (chargingReady.value) {
    await loadInvoice()
    refreshMoney()
  }
  bookedNotice.value = t('Visit undone.', 'Visita deshecha.')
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
async function onCancelled(message: string) {
  cancelOpen.value = false
  await loadAppointment()
  bookedNotice.value = message
}

function goBack() {
  if (window.history.state?.back) router.back()
  else navigateTo('/calendar')
}

// -- Loading -------------------------------------------------------------------------
onMounted(async () => {
  await loadAppointment()
  loadPlan()
})
// Notes need to know the role first: whether to show them, and which note
// this person may write.
let notesLoaded = false
watch(
  [contextLoading, () => appointment.value?.id],
  ([ctxBusy, id]) => {
    if (ctxBusy || !id || !context.value) return
    if (!notesLoaded) {
      notesLoaded = true
      note.load()
      loadPastNotes()
    }
    if (showMoney.value) refreshMoney()
    // Read at once rather than behind "Bill this visit", so the checkout can
    // be offered under the stage track. A read: see openBilling.
    if (!billingOpen.value && can('billing_access') && !readOnlyCalendar.value && appointment.value?.status !== 'cancelled') openBilling()
  },
  { immediate: true },
)
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- The back plane (assets/css/main.css): who the visit is with, and
         where it stands. -->
    <div class="qf-plane qf-lip qf-fade flex shrink-0 items-center gap-2 px-3 pt-1 md:px-5">
      <button type="button" class="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900 active:bg-surface" :aria-label="t('Back', 'Atrás')" @click="goBack">
        <AppChevron dir="left" :size="24" />
      </button>
      <h1 class="min-h-14 min-w-0 flex-1 truncate py-3.5 text-[22px] font-[650] leading-tight tracking-[-0.02em] text-ink-900" data-cy="visit-patient-name">{{ appointment ? fullName : t('Visit', 'Visita') }}</h1>
      <AppStagePill v-if="stage" :stage="stage" :arrived-at="arrivedAt" data-cy="visit-status" />
    </div>

    <div v-if="loading" class="flex-1 space-y-2.5 px-3.5 py-3">
      <UiSkeleton class="h-[86px] w-full rounded-card" />
      <UiSkeleton class="h-[170px] w-full rounded-card" />
      <UiSkeleton class="h-[120px] w-full rounded-card" />
    </div>
    <p v-else-if="!appointment" class="flex flex-1 items-center justify-center px-6 text-center text-sm text-ink-muted">{{ t('Appointment not found.', 'Cita no encontrada.') }}</p>

    <template v-else>
      <!-- On a wide iPad: the patient and today's note on the left, the earlier
           notes, charging and the visit's own actions on the right. The
           wrappers are display:contents below that, so the phone keeps its one
           column in the same order. -->
      <button
        v-if="headerOut && pinnedAlert"
        type="button"
        class="flex shrink-0 items-start gap-2 border-b px-3.5 py-2 text-left md:px-5"
        :class="pinnedAlert.key === 'red' ? 'border-danger-border bg-danger-bg' : 'border-warning-border bg-warning-bg'"
        data-cy="visit-pinned-alerts"
        @click="backToHeader"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" class="mt-0.5 shrink-0" :class="pinnedAlert.key === 'red' ? 'text-danger-text' : 'text-warning-text'" aria-hidden="true"><path d="M8 2l6.2 11H1.8z" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5v.1" stroke-linecap="round" /></svg>
        <span class="line-clamp-2 min-w-0 flex-1 text-[13px] font-medium leading-snug text-ink-900">{{ pinnedAlert.text }}</span>
        <span v-if="pinnedMore > 0" class="mt-px shrink-0 text-[12px] font-semibold" :class="pinnedAlert.key === 'red' ? 'text-danger-text' : 'text-warning-text'">+{{ pinnedMore }}</span>
      </button>
      <div ref="scroller" class="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 py-3 md:px-[max(1.5rem,calc((100%_-_44rem)/2))] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:content-start lg:items-start lg:gap-4 lg:px-6" :style="keyboardHeight ? { paddingBottom: `${keyboardHeight + 16}px` } : undefined">
        <div class="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-2.5">
        <p v-if="bookedNotice" class="rounded-card border border-success-border bg-success-bg px-3 py-2 text-[13px] font-medium text-success-text" role="status" data-cy="visit-booked-notice">{{ bookedNotice }}</p>

        <!-- Who, what, the plan, what to watch for -->
        <section ref="headerCard" class="scroll-mt-3 rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="visit-header">
          <div class="flex items-center gap-2">
          <NuxtLink :to="`/patients/${appointment.patient_id}`" class="flex min-w-0 flex-1 items-center gap-2.5">
            <span class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-brand-tint text-[12.5px] font-bold text-brand-text">{{ initials }}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[14px] font-semibold text-ink-900">{{ typeName }} · {{ timeRange }}</span>
              <span v-if="plan && visitNumber && !ownDiaryOnly" class="block truncate text-[12.5px] text-ink-muted2" data-cy="visit-plan">
                <template v-if="plan.total_visits === null">{{ t('Care plan', 'Plan') }}: {{ openEndedPlanLabel(visitNumber, plan.started_at, t) }} · {{ cadenceLabel(plan, t) }}</template>
                <template v-else>{{ t('Care plan', 'Plan') }}: {{ t('visit', 'visita') }} {{ visitNumber }} {{ t('of', 'de') }} {{ plan.total_visits }} · {{ cadenceLabel(plan, t) }}</template>
              </span>
              <span v-else-if="plan" class="block truncate text-[12.5px] text-ink-muted2" data-cy="visit-plan">
                {{ t('Care plan', 'Plan') }}: {{ plan.total_visits === null ? t('no end', 'sin fin') : t(`${plan.total_visits} visits`, `${plan.total_visits} visitas`) }} · {{ cadenceLabel(plan, t) }}
              </span>
              <span v-else class="block truncate text-[12.5px] text-ink-muted2">{{ t('Patient record', 'Ficha del paciente') }} <AppChevron :size="11" /></span>
            </span>
          </NuxtLink>
          <button type="button" class="flex h-9 shrink-0 items-center rounded-ctl border border-line-control px-2.5 text-[12.5px] font-semibold text-brand-text" data-cy="visit-plan-edit" @click="planSheetOpen = true">{{ plan ? t('Plan', 'Plan') : t('+ Plan', '+ Plan') }}</button>
          </div>
          <!-- Why they came and the working diagnosis, read before treating -->
          <dl v-if="appointment.patients?.chief_complaint?.trim() || appointment.patients?.diagnosis?.trim()" class="mt-2 space-y-0.5 text-[12.5px] leading-snug" data-cy="visit-clinical">
            <div v-if="appointment.patients?.chief_complaint?.trim()" class="flex gap-1.5"><dt class="shrink-0 text-ink-muted2">{{ t('Complaint', 'Motivo') }}:</dt><dd class="line-clamp-2 text-ink-900">{{ appointment.patients.chief_complaint }}</dd></div>
            <div v-if="appointment.patients?.diagnosis?.trim()" class="flex gap-1.5"><dt class="shrink-0 text-ink-muted2">{{ t('Diagnosis', 'Diagnóstico') }}:</dt><dd class="line-clamp-2 text-ink-900">{{ appointment.patients.diagnosis }}</dd></div>
          </dl>
          <div v-if="alerts.length > 0 || bonoChip" class="mt-2 flex flex-wrap gap-1.5" data-cy="visit-alerts">
            <span v-for="al in alerts" :key="al.key" class="inline-flex min-h-6 max-w-full items-center gap-1 rounded-card px-2.5 py-[3px] text-[11.5px] font-semibold leading-snug" :class="al.cls">
              <svg v-if="al.key !== 'note'" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" class="shrink-0" aria-hidden="true"><path d="M8 2l6.2 11H1.8z" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5v.1" stroke-linecap="round" /></svg>
              <span class="line-clamp-2">{{ al.text }}</span>
            </span>
            <span v-if="bonoChip" class="inline-flex h-6 items-center rounded-pill bg-warning-bg px-2.5 text-[11.5px] font-semibold text-warning-text" data-cy="visit-bono">{{ bonoChip }}</span>
          </div>
        </section>

        <!-- Where it stands, and the one step forward: the web panel's track -->
        <section class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="visit-stage">
          <h2 class="mb-2 text-[10.5px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Where it stands', 'Dónde está') }}</h2>
          <ol v-if="onTrack" class="grid grid-cols-5 gap-1.5" :aria-label="t('Appointment stage', 'Estado de la cita')" data-cy="visit-stage-track">
            <li v-for="s in trackSteps" :key="s.key" class="flex min-w-0 flex-col gap-1" :data-state="s.state" :aria-current="s.state === 'current' ? 'step' : undefined">
              <span class="h-1.5 rounded-[3px]" :class="s.state === 'done' || s.state === 'current' ? 'bg-success-accent' : s.state === 'waiting' ? 'bg-warning-accent' : 'bg-line'" />
              <span class="text-[11.5px] font-semibold leading-tight [overflow-wrap:anywhere]" :class="s.state === 'next' ? 'text-ink-faint' : s.state === 'current' ? 'font-bold text-success-text' : s.state === 'waiting' ? 'font-bold text-warning-text' : 'text-ink-700'">{{ s.label }}</span>
              <span class="font-mono text-[11px] text-ink-muted">{{ s.when || '\u00A0' }}</span>
            </li>
          </ol>
          <p v-else-if="stageText" class="text-[14px] font-semibold text-ink-700" data-cy="visit-stage-off-track">{{ stageText.title }}</p>
          <p v-if="onTrack && stageText?.sub && !unconfirmed" class="mt-2 text-[12.5px] text-ink-muted">{{ stageText.title }} · {{ stageText.sub }}</p>

          <!-- Whether they are coming, while that is still open -->
          <div v-if="canAct && unconfirmed" class="mt-2.5 rounded-card border border-warning-border bg-warning-bg px-3.5 py-3" data-cy="visit-unconfirmed">
            <p class="text-[14px] font-semibold text-warning-text">{{ unconfirmed.title }}</p>
            <p class="mt-0.5 text-[12.5px] leading-snug text-ink-700">{{ unconfirmed.sub }}</p>
            <AppButton class="mt-2.5 w-full" :disabled="busy" data-cy="visit-confirm" @click="markConfirmed">{{ t('Mark as confirmed', 'Marcar como confirmada') }}</AppButton>
          </div>

          <div v-if="next || undoable" class="mt-2.5 flex flex-wrap gap-2">
            <AppButton v-if="next" variant="tint" class="flex-1" :disabled="busy" :data-cy="next === 'checkin' ? 'visit-check-in' : 'visit-advance'" :data-next="next" @click="advance">{{ nextLabel }}</AppButton>
            <AppButton v-if="undoable" variant="quiet" :disabled="busy" data-cy="visit-undo-stage" @click="undoStep">{{ undoable.label }}</AppButton>
          </div>
        </section>

        <!-- Checkout: the bono already chosen, and one button (see the script) -->
        <section v-if="checkoutOffered" class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="visit-checkout">
          <h2 class="mb-2 text-[10.5px] font-semibold uppercase tracking-[.05em] text-ink-muted">
            {{ t('Charge this visit', 'Cobro de esta visita') }}<span v-if="dueCents > 0" class="font-mono font-medium normal-case tracking-normal"> · {{ euros(dueCents) }}</span>
          </h2>
          <div role="radiogroup" :aria-label="t('How this visit is paid', 'Cómo se paga esta visita')" class="flex flex-col gap-2">
            <button
              v-for="p in activePackages"
              :key="p.id"
              type="button"
              role="radio"
              :aria-checked="checkoutChoice === p.id"
              :disabled="saving || processing"
              data-cy="checkout-bono"
              class="flex min-h-11 items-center gap-3 rounded-ctl border px-3.5 py-2.5 text-left"
              :class="checkoutChoice === p.id ? 'border-brand bg-brand-tint' : 'border-line-control'"
              @click="pickCheckout(p.id)"
            >
              <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="checkoutChoice === p.id ? 'border-brand' : 'border-line-control'" aria-hidden="true">
                <span v-if="checkoutChoice === p.id" class="h-2 w-2 rounded-full bg-brand" />
              </span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="text-[14px] font-semibold text-ink-900">{{ p.package_name }}</span>
                <!-- Which bono is whose: a patient's own and a family one shared
                     with them often carry the same name. -->
                <span v-if="p.shared" class="text-[12px] font-semibold text-info-text" data-cy="checkout-bono-shared">
                  {{ p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido') }}
                </span>
                <span class="text-[12.5px] text-ink-muted">
                  {{ t(`${p.sessions_total - p.sessions_used} left, ${p.sessions_total - p.sessions_used - 1} after this visit`, `Quedan ${p.sessions_total - p.sessions_used}, pasará a ${p.sessions_total - p.sessions_used - 1}`) }}
                  · {{ bonoRateLabel(p) }}
                </span>
              </span>
            </button>
            <div v-if="canTakeMoney" class="rounded-ctl border" :class="checkoutChoice === 'money' ? 'border-brand bg-brand-tint' : 'border-line-control'">
              <button type="button" role="radio" :aria-checked="checkoutChoice === 'money'" :disabled="saving || processing" data-cy="checkout-money" class="flex min-h-11 w-full items-center gap-3 px-3.5 py-2.5 text-left" @click="pickCheckout('money')">
                <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="checkoutChoice === 'money' ? 'border-brand' : 'border-line-control'" aria-hidden="true">
                  <span v-if="checkoutChoice === 'money'" class="h-2 w-2 rounded-full bg-brand" />
                </span>
                <span class="text-[14px] font-semibold text-ink-900">
                  {{ activePackages.length > 0 ? t(`No bono, charge ${euros(dueCents)}`, `Sin bono, cobrar ${euros(dueCents)}`) : t(`Charge ${euros(dueCents)}`, `Cobrar ${euros(dueCents)}`) }}
                </span>
              </button>
              <div v-if="checkoutChoice === 'money'" class="px-3.5 pb-3">
                <select v-model="checkoutMethod" :aria-label="t('Method', 'Método')" :disabled="saving || processing" data-cy="checkout-method" class="h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700">
                  <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                  <option v-if="spendableCreditCents >= dueCents" value="credit">{{ t(`Credit on account (${euros(spendableCreditCents)} available)`, `Saldo a favor (${euros(spendableCreditCents)} disponible)`) }}</option>
                </select>
              </div>
            </div>
            <div v-if="canSellBono" class="rounded-ctl border" :class="checkoutChoice === 'sell' ? 'border-brand bg-brand-tint' : 'border-line-control'">
              <button type="button" role="radio" :aria-checked="checkoutChoice === 'sell'" :disabled="saving || processing" data-cy="checkout-sell-bono" class="flex min-h-11 w-full items-center gap-3 px-3.5 py-2.5 text-left" @click="pickCheckout('sell')">
                <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="checkoutChoice === 'sell' ? 'border-brand' : 'border-line-control'" aria-hidden="true">
                  <span v-if="checkoutChoice === 'sell'" class="h-2 w-2 rounded-full bg-brand" />
                </span>
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="text-[14px] font-semibold text-ink-900">{{ activePackages.length > 0 ? t('Sell a new bono', 'Vender un bono nuevo') : t('Sell a bono', 'Vender un bono') }}</span>
                  <span class="text-[12.5px] text-ink-muted">{{ t('This visit is its first session', 'Esta visita es su primera sesión') }}</span>
                </span>
              </button>
              <div v-if="checkoutChoice === 'sell'" class="flex flex-col gap-2 px-3.5 pb-3">
                <select v-model="sellId" :aria-label="t('Bono', 'Bono')" :disabled="saving || processing" data-cy="checkout-sell-select" class="h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700">
                  <option value="" disabled>{{ bonoTemplates.length ? t('Choose a bono…', 'Elige un bono…') : t('No bonos set up', 'No hay bonos configurados') }}</option>
                  <option v-for="b in bonoTemplates" :key="b.id" :value="b.id">{{ b.name }} ({{ b.session_count }}, {{ euros(b.price_cents) }})</option>
                </select>
                <template v-if="sellTemplate">
                  <label v-if="sellDiscounting" class="flex flex-col gap-1 text-[12.5px] font-medium text-ink-muted">
                    {{ t('Discounted price (€)', 'Precio con descuento (€)') }}
                    <input v-model="sellPrice" type="text" inputmode="decimal" :disabled="saving || processing" data-cy="checkout-sell-price" class="h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" />
                  </label>
                  <button type="button" :disabled="saving || processing" class="self-start text-[13px] font-medium text-brand disabled:opacity-50" data-cy="checkout-sell-discount-toggle" @click="sellDiscounting = !sellDiscounting">
                    {{ sellDiscounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}
                  </button>
                  <p v-if="sellSpecialCents !== null" class="text-[12px] font-medium" :class="sellSpecialInvalid ? 'text-danger-text' : 'text-warning-text'" data-cy="checkout-sell-discount-note">
                    {{
                      sellSpecialInvalid
                        ? t(`The price can be lowered, not raised: at most ${euros(sellTemplate.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${euros(sellTemplate.price_cents)}.`)
                        : t(`The bono will be sold for ${euros(sellSpecialCents)}, ${euros(sellTemplate.price_cents - sellSpecialCents)} off its ${euros(sellTemplate.price_cents)}. To leave part of it owed, keep its price and lower "Paid now" instead.`, `El bono se venderá por ${euros(sellSpecialCents)}, con ${euros(sellTemplate.price_cents - sellSpecialCents)} de descuento sobre ${euros(sellTemplate.price_cents)}. Para dejar parte pendiente, no pongas descuento: baja «Pagado ahora».`)
                    }}
                  </p>
                </template>
                <div v-if="sellTemplate" class="flex gap-2">
                  <input v-model="sellAmount" type="text" inputmode="decimal" :aria-label="t('Paid now (€)', 'Pagado ahora (€)')" :disabled="saving || processing" data-cy="checkout-sell-amount" class="h-11 w-28 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" />
                  <select v-if="sellAmountCents > 0" v-model="sellMethod" :aria-label="t('Method', 'Método')" :disabled="saving || processing" data-cy="checkout-sell-method" class="h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700">
                    <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                    <option v-if="spendableCreditCents > 0" value="credit">{{ t(`Credit on account (${euros(spendableCreditCents)} available)`, `Saldo a favor (${euros(spendableCreditCents)} disponible)`) }}</option>
                  </select>
                </div>
                <p v-if="sellTemplate && !sellSpecialInvalid && sellAmountCents < sellPriceCents" class="text-[12px] text-ink-muted">
                  {{ t('The rest stays owed on the bono.', 'El resto queda pendiente en el bono.') }}
                </p>
              </div>
            </div>
          </div>
          <AppButton variant="primary" class="mt-2.5 w-full" :disabled="saving || processing || checkoutChoice === '' || (checkoutChoice === 'sell' && (!sellTemplate || sellSpecialInvalid))" data-cy="checkout-process" @click="processCheckout">{{ checkoutLabel }}</AppButton>
          <p v-if="error" class="mt-2 text-[12.5px] text-danger-text">{{ error }}</p>
        </section>

        <!-- The plan is ending: the review, and what comes next (web My Day has the same). -->
        <AppointmentsPlanRenewal
          v-if="appointment?.patient_id && context"
          :patient-id="appointment.patient_id"
          :account-id="context.accountId"
          :team-member-id="context.teamMemberId"
          :editable="can('patients_edit')"
          :can-sell-bono="can('billing_access')"
        />

        <!-- Today's note -->
        <section v-if="canReadNotes" class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="visit-note">
          <div class="mb-1.5 flex items-center justify-between">
            <h2 class="text-[10.5px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t("Today's note", 'Nota de hoy') }}</h2>
            <span v-if="!canWriteNotes && !addComposing" class="text-[11.5px] text-ink-faint" data-cy="visit-note-read-only">{{ t('Read only', 'Solo lectura') }}</span>
          </div>

          <div v-if="note.loading.value" class="space-y-1.5">
            <UiSkeleton class="h-[118px] w-full rounded-[10px]" />
          </div>
          <div v-else-if="note.loadError.value" class="text-[13px] text-danger-text">
            {{ t("Couldn't load the notes.", 'No se han podido cargar las notas.') }}
            <button type="button" class="ml-1 font-medium text-brand-text" @click="note.load()">{{ t('Retry', 'Reintentar') }}</button>
          </div>
          <template v-else>
            <!-- Other notes on this same visit: someone else's, or (read-only) all of them -->
            <ul v-if="(canWriteNotes ? note.otherNotes.value : note.notes.value).length > 0" class="mb-2 space-y-2" data-cy="visit-note-others">
              <li v-for="n in canWriteNotes ? note.otherNotes.value : note.notes.value" :key="n.id" class="rounded-[10px] bg-surface-page px-2.5 py-2">
                <p class="text-[11.5px] font-semibold text-ink-muted2">{{ [noteAuthor(n), noteTime(n.created_at)].filter(Boolean).join(' · ') }}</p>
                <p class="mt-0.5 whitespace-pre-wrap text-[13.5px] leading-snug text-ink-900">{{ noteText(n.body) }}</p>
              </li>
            </ul>
            <p v-else-if="!canWriteNotes && !addComposing" class="text-[13px] text-ink-faint">{{ t('No note for this visit yet.', 'Aún no hay nota de esta visita.') }}</p>
            <p v-if="canAddNote && !addComposing && note.savedAt.value" class="-mt-1 mb-1 text-[12.5px] text-ink-muted2" role="status" data-cy="visit-note-status">
              {{ t('Saved', 'Guardada') }} · {{ addedAtLabel }}
            </p>

            <!-- Add mode: written once, saved by the button, then read-only -->
            <template v-if="addComposing">
              <textarea
                ref="noteBox"
                v-model="noteDraft"
                rows="5"
                :readonly="note.state.value === 'saving'"
                :placeholder="t('Type, or tap the microphone on the keyboard to dictate…', 'Escribe, o pulsa el micrófono del teclado para dictar…')"
                class="block min-h-[118px] w-full resize-none rounded-[10px] border border-line-control bg-surface px-2.5 py-2 text-[15px] leading-[1.45] text-ink-900 placeholder:text-ink-faint focus:border-brand-tintBorder focus:outline-none focus:ring-[3px] focus:ring-brand-tint"
                data-cy="visit-note-input"
                @input="note.onInput()"
              ></textarea>
              <div class="mt-1.5 flex items-start justify-between gap-3">
                <p class="text-[12.5px] leading-snug" :class="addStatus.cls" role="status" data-cy="visit-note-status">
                  {{ addStatus.text }}
                  <button v-if="note.state.value === 'error' && note.errorKind.value !== 'refused'" type="button" class="ml-1 font-medium text-brand-text" @click="note.save()">{{ t('Retry now', 'Reintentar') }}</button>
                </p>
                <UiBtn
                  size="sm"
                  variant="primary"
                  class="shrink-0"
                  :disabled="!noteDraft.trim() || note.state.value === 'saving' || (note.state.value === 'error' && note.errorKind.value !== 'refused')"
                  data-cy="visit-note-save"
                  @click="note.submit()"
                >
                  {{ note.state.value === 'saving' ? t('Saving…', 'Guardando…') : t('Save note', 'Guardar nota') }}
                </UiBtn>
              </div>
            </template>

            <AppointmentsPainScore v-if="canReadNotes && appointment && context" class="mb-3" :appointment-id="appointment.id" :account-id="context.accountId" :team-member-id="context.teamMemberId" :editable="canWriteNotes" />
            <template v-if="canWriteNotes">
              <div role="tablist" :aria-label="t('Note format', 'Formato de la nota')" class="mb-2 grid grid-cols-2 gap-1 rounded-ctl bg-chip-bg p-[3px]">
                <button v-for="m in (['free', 'soap'] as const)" :key="m" type="button" role="tab" :aria-selected="noteMode === m" class="h-8 rounded-ctlSm text-[12.5px] font-semibold" :class="noteMode === m ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'" :data-cy="`visit-note-mode-${m}`" @click="setNoteMode(m)">
                  {{ m === 'free' ? t('Free text', 'Libre') : t('S · O · A · P', 'Por apartados') }}
                </button>
              </div>
              <SoapNoteFields v-if="noteMode === 'soap'" ref="soapRef" v-model="noteDraft" @input="note.onInput()" @blur="note.save()" />
              <textarea
                v-else
                ref="noteBox"
                v-model="noteDraft"
                rows="5"
                :placeholder="t('Type, or tap the microphone on the keyboard to dictate…', 'Escribe, o pulsa el micrófono del teclado para dictar…')"
                class="block min-h-[118px] w-full resize-none rounded-[10px] border border-line-control bg-surface px-2.5 py-2 text-[15px] leading-[1.45] text-ink-900 placeholder:text-ink-faint focus:border-brand-tintBorder focus:outline-none focus:ring-[3px] focus:ring-brand-tint"
                data-cy="visit-note-input"
                @input="note.onInput()"
                @blur="note.save()"
              ></textarea>
              <div class="mt-1.5 flex items-start justify-between gap-3">
                <p class="text-[12.5px] leading-snug" :class="noteStatus.cls" role="status" data-cy="visit-note-status">
                  {{ noteStatus.text }}
                  <button v-if="note.state.value === 'error' && note.errorKind.value !== 'refused'" type="button" class="ml-1 font-medium text-brand-text" @click="note.save()">{{ t('Retry now', 'Reintentar') }}</button>
                </p>
                <button type="button" class="flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-brand-text" :aria-label="t('Dictate with the keyboard microphone', 'Dictar con el micrófono del teclado')" @click="focusNote">
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" /><path d="M3 7.5a5 5 0 0010 0M8 12.5v2" stroke-linecap="round" /></svg>
                  {{ t('Dictate', 'Dictar') }}
                </button>
              </div>
            </template>
          </template>
        </section>
        <!-- Spinal listings for this visit, open beside today's note; what is
             listed is written into the note as one line. -->
        <AppointmentsSpinalListings v-if="canReadNotes && appointment && context" ref="listingsRef" :appointment-id="appointment.id" :account-id="context.accountId" :team-member-id="context.teamMemberId" :editable="canWriteNotes" default-open @change="onListingsChange" />
        </div>

        <div class="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-2.5">
        <!-- The last visit, section by section, to bring over into today's note -->
        <AppointmentsPreviousVisit v-if="canReadNotes && appointment" :appointment-id="appointment.id" :editable="canWriteNotes" @bring="bringToNote" @use-listings="(l) => listingsRef?.setAll(l)" />
        <!-- Previous notes -->
        <section v-if="canReadNotes" class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="visit-previous-notes">
          <h2 class="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Previous notes', 'Notas anteriores') }}</h2>
          <div v-if="pastLoading" class="space-y-2">
            <UiSkeleton class="h-3.5 w-48 rounded-ctlSm" />
            <UiSkeleton class="h-3 w-full rounded-ctlSm" />
          </div>
          <p v-else-if="pastError" class="text-[13px] text-danger-text">{{ t("Couldn't load the previous notes.", 'No se han podido cargar las notas anteriores.') }}</p>
          <p v-else-if="pastNotes.length === 0" class="text-[13px] text-ink-faint">{{ t('No notes from earlier visits.', 'No hay notas de visitas anteriores.') }}</p>
          <div v-else class="flex flex-col gap-2 border-l-2 border-line-control pl-2.5">
            <div v-for="n in pastNotes.slice(0, PAST_PREVIEW)" :key="n.id">
              <p class="truncate text-[12.5px] font-semibold text-ink-700">{{ pastHeading(n) }}</p>
              <p v-if="pastListing(n)" class="truncate text-[12.5px] font-medium text-ink-900" data-cy="visit-past-listing">{{ pastListing(n) }}</p>
              <p class="line-clamp-3 whitespace-pre-line text-[13px] leading-snug text-ink-900">{{ noteText(n.body) }}</p>
            </div>
            <button v-if="pastNotes.length > PAST_PREVIEW" type="button" class="self-start text-[12.5px] font-medium text-brand-text" data-cy="visit-all-notes" @click="allNotesOpen = true">
              {{ t(`All ${pastNotes.length} notes`, `Las ${pastNotes.length} notas`) }} <AppChevron :size="12" />
            </button>
          </div>
        </section>

        <!-- Charging: as before, composables/useVisitCharging -->
        <div v-if="!billingOpen && can('billing_access') && !readOnlyCalendar && appointment.status !== 'cancelled'">
          <AppButton class="w-full" data-cy="visit-bill" @click="openBilling">
            {{ t('Bill this visit', 'Cobrar esta visita') }}
          </AppButton>
        </div>

        <div v-else-if="billingOpen && !(checkoutOffered && !invoice)" ref="billingCard" class="scroll-mt-3 rounded-card border border-line bg-surface shadow-card p-3.5" data-cy="visit-billing">
          <p class="mb-2 text-[10.5px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Billing', 'Cobro') }}</p>
          <p v-if="loadingInvoice" class="text-[13px] text-ink-faint">{{ t('Loading…', 'Cargando…') }}</p>
          <p v-else-if="!invoice && appointmentIsUpcoming" class="text-[13px] text-ink-faint">
            {{ t("This appointment hasn't happened yet — no receipt until it does.", 'Esta cita aún no ha tenido lugar: no hay recibo hasta entonces.') }}
          </p>
          <!-- No invoice because a bono covered the visit -- say so, rather
          than an empty sheet. -->
          <p v-else-if="!invoice && packageCoverage" class="text-[13px] text-ink-muted2">
            {{ t(`Covered by ${packageCoverage.packageName || 'a bono'} — worth ${euros(packageCoverage.amountCents)}, already paid when the bono was bought.`, `Cubierta por ${packageCoverage.packageName || 'un bono'}: ${euros(packageCoverage.amountCents)}, ya pagados al comprar el bono.`) }}
          </p>
          <!-- Past visit, nothing billed yet: charge it, or spend a bono
          session. Nothing is owed until one is pressed. -->
          <div v-else-if="!invoice" class="space-y-2">
            <p class="text-[13.5px] text-ink-700">
              {{ t('Not charged yet', 'Sin cobrar') }} · {{ typeName }}<span v-if="(visitPriceCents ?? 0) > 0"> — {{ euros(visitPriceCents ?? 0) }}</span>
            </p>
            <AppButton
              v-for="p in activePackages"
              :key="p.id"
              variant="primary"
              class="w-full"
              :disabled="saving"
              @click="usePackageSession(p)"
            >
              {{ t(`Use ${p.package_name} — ${bonoRateLabel(p)} (${p.sessions_total - p.sessions_used} left)`, `Usar ${p.package_name}: ${bonoRateLabel(p)} (quedan ${p.sessions_total - p.sessions_used})`) }}
            </AppButton>
            <AppButton :variant="activePackages.length > 0 ? 'secondary' : 'primary'" class="w-full" :disabled="saving" @click="chargeVisit">
              <template v-if="saving">{{ t('Saving…', 'Guardando…') }}</template>
              <template v-else-if="(visitPriceCents ?? 0) > 0">{{ activePackages.length > 0 ? t(`Charge ${euros(visitPriceCents ?? 0)} instead`, `Cobrar ${euros(visitPriceCents ?? 0)} en su lugar`) : t(`Charge ${euros(visitPriceCents ?? 0)}`, `Cobrar ${euros(visitPriceCents ?? 0)}`) }}</template>
              <template v-else>{{ activePackages.length > 0 ? t('Charge this visit instead', 'Cobrar la visita en su lugar') : t('Charge this visit', 'Cobrar la visita') }}</template>
            </AppButton>
          </div>
          <template v-else>
            <p v-if="packageCoverage" class="mb-2 text-[12.5px] text-ink-muted2">
              {{ t(`Covered by ${packageCoverage.packageName || 'a bono'} — charged at the bono rate against money already paid.`, `Cubierta por ${packageCoverage.packageName || 'un bono'}: cobrada a precio de bono con dinero ya pagado.`) }}
            </p>
            <p class="text-[13.5px] text-ink-700">{{ invoice.invoice_number }} · <span :class="invoice.status === 'paid' ? 'text-success-text' : 'text-warning-text'">{{ invoice.status === 'paid' ? t('paid', 'pagado') : invoice.status === 'void' ? t('void', 'anulado') : t('unpaid', 'sin pagar') }}</span></p>
            <p class="mt-1 text-[13px] text-ink-muted2">
              {{ t('Total', 'Total') }} {{ euros(invoice.total_cents) }} · {{ t('Paid', 'Pagado') }} {{ euros(paidCents) }}<span v-if="balanceDueCents > 0"> · {{ t('Due', 'Pendiente') }} {{ euros(balanceDueCents) }}</span>
            </p>
            <!-- Raised while the visit's type cost 0 €: the visit is not on it at a
            price, and nothing else here could put it back. -->
            <div v-if="can('billing_access') && visitMissing" class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-ctl bg-warning-bg px-3 py-2" data-cy="visit-add-visit-line">
              <span class="text-[13px] text-warning-text">{{ t('The visit is not on this receipt.', 'La visita no está en este recibo.') }}</span>
              <button type="button" class="min-h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] font-semibold text-brand-text" :disabled="saving" @click="addVisitLine">
                {{ saving ? t('Working…', 'Procesando…') : `${t('Add', 'Añadir')} ${appointment?.appointment_types?.name || t('the visit', 'la visita')} — ${euros(visitPriceCents ?? 0)}` }}
              </button>
            </div>

            <div v-if="can('payments_allocate') && invoice.status !== 'void' && balanceDueCents > 0" class="mt-3 space-y-2">
              <div v-for="(row, i) in paymentRows" :key="i" class="flex gap-2">
                <input v-model="row.amount" type="number" step="0.01" min="0" class="w-24 rounded-ctl border border-line-control px-2.5 py-2 text-[14px]" />
                <select v-model="row.method" class="flex-1 rounded-ctl border border-line-control px-2.5 py-2 text-[14px]">
                  <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                  <option v-if="spendableCreditCents > 0" value="credit">{{ t(`Credit on account (${euros(spendableCreditCents)} available)`, `Saldo a favor (${euros(spendableCreditCents)} disponible)`) }}</option>
                </select>
              </div>
              <AppButton variant="primary" class="w-full" :disabled="saving || paymentTotalCents <= 0" @click="recordPayment">{{ saving ? t('Saving…', 'Guardando…') : t(`Record ${euros(paymentTotalCents)}`, `Registrar ${euros(paymentTotalCents)}`) }}</AppButton>
            </div>

            <div v-if="can('billing_access') && invoice.status !== 'paid' && activePackages.length > 0" class="mt-2 flex flex-wrap items-center gap-2 border-t border-line-divider pt-2">
              <span class="text-[12px] text-ink-muted2">{{ t('Or use a package session:', 'O usa una sesión de bono:') }}</span>
              <button
                v-for="p in activePackages"
                :key="p.id"
                type="button"
                class="rounded-ctl border border-brand-tintBorder bg-brand-tint px-2 py-1 text-[12px] font-medium text-brand-text active:brightness-95"
                :disabled="saving"
                @click="usePackageSession(p)"
              >
                {{ p.package_name }} ({{ t(`${p.sessions_total - p.sessions_used} left`, `quedan ${p.sessions_total - p.sessions_used}`) }})
              </button>
            </div>
            <p v-if="otherReceipts.length > 0" class="mt-2 border-t border-line-divider pt-2 text-[12px] text-ink-muted2">
              {{ t('Also on this visit:', 'También en esta visita:') }}
              {{ otherReceipts.map((r) => `${r.invoice_number} (${euros(r.total_cents)}, ${r.status === 'paid' ? t('paid', 'pagado') : t('unpaid', 'sin pagar')})`).join(', ') }}
            </p>
          </template>
          <p v-if="error" class="mt-2 text-[12.5px] text-danger-text">{{ error }}</p>
        </div>

        <p v-if="actionError" class="text-[13px] text-danger-text">{{ actionError }}</p>

        <!-- Move or cancel, as the agenda does: before the visit has started -->
        <div v-if="canAct && !appointment.checked_in_at" class="grid grid-cols-2 gap-2" data-cy="visit-change">
          <AppButton data-cy="visit-move" @click="moveOpen = true">{{ t('Change', 'Cambiar') }}</AppButton>
          <AppButton variant="danger" data-cy="visit-cancel" @click="cancelOpen = true">{{ t('Cancel visit', 'Cancelar cita') }}</AppButton>
        </div>
        <!-- Finished by mistake -->
        <AppButton v-if="canUndoVisit" variant="quiet" :disabled="busy" data-cy="visit-undo" @click="undoVisit">{{ packageCoverage ? t('Remove bono · undo visit', 'Quitar bono · deshacer visita') : t('Undo visit', 'Deshacer visita') }}</AppButton>
        </div>
      </div>

      <!-- No-show / Finish visit, or book the next one once it is done -->
      <div v-if="keyboardHeight === 0 && (canAct || (appointment.status === 'completed' && canBook))" class="flex shrink-0 gap-2 border-t border-line bg-surface-page px-3.5 py-2.5" data-cy="visit-footer">
        <template v-if="canAct">
          <!-- Locked once they are in the building, as on the web -->
          <AppButton class="flex-1" :disabled="busy || (!!stage && hasArrived(stage))" data-cy="visit-no-show" @click="markNoShow">
            {{ t('No-show', 'No vino') }}
          </AppButton>
          <AppButton variant="primary" class="flex-[2]" :disabled="busy" data-cy="visit-finish" @click="finishVisit">
            {{ busy ? t('Finishing…', 'Terminando…') : t('Finish visit', 'Terminar visita') }}
          </AppButton>
        </template>
        <AppButton v-else variant="tint" class="flex-1" data-cy="visit-book-next" @click="openBookNext">
          {{ t('Book the next visit', 'Reservar la próxima cita') }}
        </AppButton>
      </div>
    </template>

    <!-- Book the next visit -->
    <CarePlanSheet v-if="planSheetOpen && appointment" :patient-id="appointment.patient_id" :plan="plan" :today="clinicDateOf(new Date(), timeZone)" @saved="onPlanSaved" @close="planSheetOpen = false" />
    <BookVisitSheet
      v-if="bookOpen && appointment"
      :patient-id="appointment.patient_id"
      :practitioner-id="appointment.practitioner_id"
      :type-id="appointment.appointment_type_id"
      @booked="onBooked"
      @close="bookOpen = false"
    >
      <template #header>
        <div class="flex items-center justify-between gap-2" data-cy="visit-finished-header">
          <p class="text-[16px] font-semibold text-ink-900">{{ t('Visit finished', 'Visita terminada') }}</p>
          <span v-if="bonoUsed" class="text-[12.5px] text-ink-muted2">{{ t('Bono: 1 session used', 'Bono: 1 sesión usada') }}</span>
        </div>
      </template>
    </BookVisitSheet>

    <BookVisitSheet
      v-if="moveOpen && appointment"
      :patient-id="appointment.patient_id"
      :practitioner-id="appointment.practitioner_id"
      :type-id="appointment.appointment_type_id"
      :suggested-date="clinicDateOf(new Date(appointment.starts_at), timeZone)"
      :title="t(`Change · ${fullName}`, `Cambiar · ${fullName}`)"
      :preferred-start="appointment.starts_at"
      :move="{ appointmentId: appointment.id, startsAt: appointment.starts_at, endsAt: appointment.ends_at, roomId: appointment.room_id }"
      @booked="onMoved"
      @close="moveOpen = false"
    />
    <CancelVisitSheet
      v-if="cancelOpen && appointment"
      :appointment="{
        id: appointment.id,
        patient_id: appointment.patient_id,
        clinic_id: appointment.clinic_id,
        practitioner_id: appointment.practitioner_id,
        appointment_type_id: appointment.appointment_type_id,
        starts_at: appointment.starts_at,
        ends_at: appointment.ends_at,
        patientName: fullName,
        typeName: appointment.appointment_types?.name ?? null,
        practitionerName: appointment.team_members?.full_name ?? null,
      }"
      @done="onCancelled"
      @close="cancelOpen = false"
    />

    <!-- Already booked (or nothing this role can book): say so instead -->
    <div v-if="alreadyBookedOpen" class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="visit-already-booked" @click.self="alreadyBookedOpen = false">
      <div v-sheet-drag="() => (alreadyBookedOpen = false)" class="flex w-full flex-col gap-3 rounded-t-[22px] bg-surface px-4 pt-2.5 shadow-popover md:max-w-[480px] md:rounded-[18px] md:pt-5" style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)" role="dialog" aria-modal="true">
        <div class="mx-auto mb-0.5 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
        <div class="flex items-center justify-between gap-2">
          <p class="text-[16px] font-semibold text-ink-900">{{ t('Visit finished', 'Visita terminada') }}</p>
          <span v-if="bonoUsed" class="text-[12.5px] text-ink-muted2">{{ t('Bono: 1 session used', 'Bono: 1 sesión usada') }}</span>
        </div>
        <div class="rounded-card border border-line bg-surface shadow-card-page px-3.5 py-2.5">
          <template v-if="nextVisit">
            <p class="text-[14px] font-semibold text-ink-900">{{ t('Next visit already booked', 'La próxima cita ya está reservada') }}</p>
            <p class="mt-0.5 text-[12.5px] text-ink-muted2">{{ [when(nextVisit.starts_at), nextVisit.appointment_types?.name, nextVisit.team_members?.full_name].filter(Boolean).join(' · ') }}</p>
          </template>
          <p v-else class="text-[13.5px] text-ink-muted2">{{ t('No next visit booked. Reception can book it.', 'No tiene próxima cita. Recepción puede reservarla.') }}</p>
        </div>
        <AppButton variant="primary" @click="alreadyBookedOpen = false">{{ t('Done', 'Listo') }}</AppButton>
      </div>
    </div>

    <!-- Every earlier note, in full -->
    <div v-if="allNotesOpen" class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="visit-all-notes-sheet" @click.self="allNotesOpen = false">
      <div v-sheet-drag="() => (allNotesOpen = false)" class="flex max-h-[88%] w-full flex-col rounded-t-[22px] bg-surface shadow-popover md:max-w-[600px] md:rounded-[18px]" role="dialog" aria-modal="true" :aria-label="t('Previous notes', 'Notas anteriores')">
        <div class="shrink-0 px-4 pt-2.5">
          <div class="mx-auto mb-2 h-1 w-[38px] rounded-full bg-line-control md:hidden" />
          <div class="flex items-center justify-between pb-2">
            <p class="text-[16px] font-semibold text-ink-900">{{ t(`${pastNotes.length} previous notes`, `${pastNotes.length} notas anteriores`) }}</p>
            <button type="button" class="py-1 text-[14px] font-medium text-brand-text" @click="allNotesOpen = false">{{ t('Close', 'Cerrar') }}</button>
          </div>
        </div>
        <ul class="flex-1 space-y-3 overflow-y-auto border-t border-line-divider px-4 pt-3" style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)">
          <li v-for="n in pastNotes" :key="n.id">
            <p class="text-[12.5px] font-semibold text-ink-700">{{ pastHeading(n) }}</p>
            <p class="mt-0.5 whitespace-pre-wrap text-[13.5px] leading-snug text-ink-900">{{ noteText(n.body) }}</p>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
