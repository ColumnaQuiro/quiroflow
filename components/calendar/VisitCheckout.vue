<script setup lang="ts">
import { formatShortDateYear } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { bonoVisitChargeCents, openingPaymentRows, splitPaymentCents, type SplitPart } from '../../utils/visitCharging'
import { optionTotalCents, readInstallmentOptions } from '../../utils/bonoInstallments'
import { bonoSaleDefaultCents, specialBonoPriceCents } from '../../utils/bonoSale'

// The visit's checkout, on the panel's first screen: how it is paid, already
// chosen, and one button.
//
// Clinics coming from PracticeHub process a visit in two clicks -- open it,
// press Process, with the bono already ticked. Here the same thing was the
// panel's five-step track (Check in, Into session, To checkout, Charge) ending
// in a button that only switched to the Cobro tab, where the bono was a sixth
// click. The short way existed, straight to the tab, but nothing on the first
// screen said so, and a new clinic read the track as compulsory.
//
// This is the same choice the Cobro tab offers, over the same composable, so
// the two cannot charge differently. Nothing is written until the button is
// pressed -- see useVisitCharging's ensureInvoice for what writing on open
// cost. The tab stays for what does not fit in one line: extra services, a
// payment split across methods, sending the receipt.

const props = defineProps<{
  appointmentId: string
  patientId: string
  appointmentTypeName?: string
  appointmentTypePriceCents?: number
  /** The appointment's status, so an undone visit is offered again. */
  status?: string
  /** When they were checked in and when the slot starts, so arriving early offers the checkout at once. */
  checkedInAt?: string | null
  startsAt?: string
  /** Inside the one-screen checkout (CheckoutDialog): its own footer button
   *  charges -- together with booking the next visit -- so this one is not
   *  drawn, and the dialog calls process() through the exposed API. */
  external?: boolean
}>()
const emit = defineEmits<{ completed: []; details: []; offered: [value: boolean] }>()

const store = useAccountStore()
const { can } = usePermission()
const t = useT()
const { preference: lang } = useLang()
const expiredDate = (iso: string) => formatShortDateYear(`${iso}T12:00:00`, lang.value)

const {
  activePackages,
  expiredPackages,
  spendableCreditCents,
  invoice,
  appointmentIsUpcoming,
  chargeAhead,
  finishVisit,
  packageCoverage,
  saving,
  error,
  balanceDueCents,
  visitPriceCents,
  paymentMethods,
  paymentRows,
  init,
  loadAppointmentTiming,
  loadInvoice,
  refresh: refreshMoney,
  chargeVisit,
  visitMissing, depositRestCents, missingVisitCents,
  usePackageSession,
  bonoTemplates,
  loadBonoTemplates,
  canSellBono,
  sellBonoForVisit,
  sellNextBono,
  recordPayment,
  payVisitOn,
  payments,
  lineItems,
  canChangeLinePrice,
  changeLinePrice,
  services,
  addService,
} = useVisitCharging({
  appointmentId: () => props.appointmentId,
  patientId: () => props.patientId,
  appointmentTypeName: () => props.appointmentTypeName,
  appointmentTypePriceCents: () => props.appointmentTypePriceCents,
  accountId: () => store.accountId,
  teamMemberId: () => store.teamMember?.id ?? null,
  can,
  onCompleted: () => emit('completed'),
})

const ready = ref(false)
const method = ref('cash')
onMounted(async () => {
  await init()
  // Whether a free visit has a bono to sell is whether the clinic has any:
  // without one, "Sell a bono" would open on an empty list.
  if (dueCents.value === 0 && canSellBono.value) await loadBonoTemplates()
  // The method the form opens on is the account's default (init sets it).
  // Credit is not a method here (see `creditCents`): a receipt already raised
  // opens its rows on credit first, so the method is the row after it.
  method.value = paymentRows.value.find((r) => r.method !== 'credit')?.method ?? paymentMethods.value[0]?.key ?? 'cash'
  ready.value = true
})

// "Undo visit" gives the bono session back and voids its charge from outside
// this component (undo_visit). What was read before that says the visit is
// covered, so read it again: without this the visit stayed off the screen
// until the panel was closed and reopened.
watch(
  () => props.status,
  async (now, before) => {
    if (before !== 'completed' || now !== 'booked' || !ready.value) return
    chosen.value = false
    await loadInvoice()
    await refreshMoney()
  },
)

// Checking in from this panel does not remount it (it is keyed by the
// appointment), and whether the visit is still "upcoming" was read once, on
// open. A patient checked in before their slot's start therefore got no
// checkout until the panel was closed and reopened. Read it again whenever the
// arrival or the start time changes: checking in, undoing the arrival, moving
// the appointment.
watch(
  () => [props.checkedInAt ?? null, props.startsAt ?? null],
  async () => {
    if (!ready.value) return
    await loadAppointmentTiming()
  },
)

// What the money option would collect: what is left on the receipt this visit
// already has, or the type's price when nothing has been raised yet. A receipt
// missing the visit itself (raised while the type cost 0 €) gets the visit
// added when this is pressed, so it is quoted with it.
const dueCents = computed(() => (invoice.value ? balanceDueCents.value + missingVisitCents.value : visitPriceCents.value))

// Services and products charged with the visit, picked here rather than on
// the Cobro tab: an adjustment given at a free report visit, a pillow sold at
// the desk. They go on the visit's receipt when the money option is pressed.
const extraIds = ref<string[]>([])
const extras = computed(() => extraIds.value.map((id) => services.value.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s))
const extrasCents = computed(() => extras.value.reduce((n, s) => n + s.price_cents, 0))
const moneyCents = computed(() => dueCents.value + extrasCents.value)
const canAddService = computed(() => can('payments_allocate') && services.value.length > 0)
const addPick = ref('')
watch(addPick, async (id) => {
  if (!id) return
  extraIds.value = [...extraIds.value, id]
  await nextTick() // undone in the same tick, the select never goes back to "+ Add…"
  addPick.value = ''
})
function takeOffExtra(index: number) {
  extraIds.value = extraIds.value.filter((_, i) => i !== index)
}
const canTakeMoney = computed(() => can('payments_allocate') && moneyCents.value > 0)

// Credit on account is spent first, and only the rest is charged by the method.
// It used to be a method of its own, offered only when it covered the whole
// visit: a patient with a 50 € deposit at a 100 € first visit got no credit
// option at all, and the button said "charge 100 €". Splitting it took the
// Cobro tab. Now the deposit comes off and the button says what is left --
// the same credit-first rule the Cobro tab's form opens on
// (utils/visitCharging openingPaymentRows). Unticking it charges it all.
// Not offered ahead: see `ahead`.
const useCredit = ref(true)
const creditOffered = computed(() => !ahead.value && spendableCreditCents.value > 0 && moneyCents.value > 0)
const creditCents = computed(() => (creditOffered.value && useCredit.value ? Math.min(spendableCreditCents.value, moneyCents.value) : 0))
const restCents = computed(() => moneyCents.value - creditCents.value)

// «Dividir el pago» (canvas CtDChVYB…, option A): what is left after credit,
// split between methods in the same card -- 20 € cash, the rest by card --
// instead of opening the detailed charge for it. Empty: not split, the one
// `method` takes it all. Split: every part but the last is typed, the last is
// the rest (utils/visitCharging splitPaymentCents).
const splitParts = ref<SplitPart[]>([])
const splitting = computed(() => splitParts.value.length > 1)
const split = computed(() => splitPaymentCents(restCents.value, splitParts.value))
const splitOk = computed(() => !splitting.value || !split.value.error)
const canSplit = computed(() => restCents.value > 0 && paymentMethods.value.length > 1)
// The next method nobody has picked yet: cash, then card, then bizum…
function unusedMethod(taken: string[]) {
  return paymentMethods.value.find((m) => !taken.includes(m.key))?.key ?? paymentMethods.value[0]?.key ?? 'cash'
}
function addPart() {
  const parts = splitting.value ? splitParts.value : [{ method: method.value, amount: '' }]
  splitParts.value = [...parts, { method: unusedMethod(parts.map((p) => p.method)), amount: '' }]
}
function removePart(index: number) {
  const left = splitParts.value.filter((_, i) => i !== index)
  if (left.length > 1) {
    splitParts.value = left
    return
  }
  method.value = left[0]?.method ?? method.value
  splitParts.value = []
}
const methodName = (key: string) => (paymentMethods.value.find((m) => m.key === key)?.name ?? key).toLowerCase()

// «Cambiar precio» in the card itself (canvas CtDChVYB…, option A, drawn
// beside «Fisioterapia · 50,00 €»). The 14 Dec build took the split from that
// drawing and left the price behind the link underneath, which leaves the
// quick charge for the detailed receipt view -- the one thing the canvas was
// drawn to avoid. Same editor and same writes as the Cobro tab
// (AppointmentBillingTab saveUnbilledPrice / savePrice): a visit not charged
// yet has its receipt raised at the type's price first, then its line
// repriced with change_invoice_line_price, 0 € included.
//
// Inside the money option only: a bono session does not charge the price, and
// raising a receipt in money while a bono is picked would leave one owed.
const visitLine = computed(() => lineItems.value.find((l) => canChangeLinePrice(l)) ?? null)
const normalVisitCents = computed(() => {
  const line = visitLine.value
  return line ? (line.list_price_cents ?? line.price_cents * line.quantity) : visitPriceCents.value
})
const specialVisitCents = computed(() => (visitLine.value?.list_price_cents != null ? visitLine.value.price_cents * visitLine.value.quantity : null))
const canChangePrice = computed(
  () => can('billing_access') && !packageCoverage.value && (invoice.value ? !!visitLine.value && !visitMissing.value : visitPriceCents.value > 0),
)
const priceOpen = ref(false)
async function saveVisitPrice(cents: number, reason: string | null) {
  if (!invoice.value) {
    // A visit still to come is raised only on a press (ensureInvoice); this is one.
    if (appointmentIsUpcoming.value) chargeAhead.value = true
    await chargeVisit()
  }
  const line = visitLine.value
  if (!line) return
  if (await changeLinePrice(line, cents, reason)) priceOpen.value = false
}
async function restoreVisitPrice() {
  const line = visitLine.value
  if (!line || line.list_price_cents == null) return
  if (await changeLinePrice(line, line.list_price_cents, null)) priceOpen.value = false
}

// A visit that costs nothing -- a report visit, a free first session -- had no
// checkout at all, so whatever was sold at it (a bono, an adjustment there and
// then) had to be done from the patient's record or the Cobro tab. It gets one
// now, until it is done: a completed free visit has nothing left to settle.
const freeVisit = computed(() => dueCents.value === 0 && props.status !== 'completed')
// Only what the clinic actually has to offer: a services catalogue, or bonos.
// A visit with no type costs nothing too, and at a clinic with neither it is
// as it was -- no checkout, "Done, nothing to charge".
const freeVisitHasOffer = computed(() => canAddService.value || (canSellBono.value && bonoTemplates.value.length > 0))

// Offered once the visit can be charged and has not been: the same conditions
// the Cobro tab applies before it shows its buttons.
//
// Held while a press is being processed. Charging in money is two writes with
// a reload of the receipt between them, and reading that reload as "not
// offered" took the block off the screen halfway through: the button vanished
// before the payment existed, which reads as done when it is not.
const processing = ref(false)
const offered = computed(
  () =>
    ready.value &&
    (processing.value || chargeable.value),
)
// Only the deposit is paid: the rest is to charge, unless cancelled or missed.
const depositRestOwed = computed(() => depositRestCents.value > 0 && (props.status === 'booked' || props.status === 'completed'))
const chargeable = computed(
  () =>
    can('billing_access') &&
    !packageCoverage.value &&
    (invoice.value?.status !== 'paid' || depositRestOwed.value) &&
    invoice.value?.status !== 'void' &&
    // Still to come, it is charged the same way -- but only while it is booked:
    // a cancelled visit tomorrow has nothing to charge.
    !(appointmentIsUpcoming.value && !invoice.value && props.status !== 'booked') &&
    (activePackages.value.length > 0 || (can('payments_allocate') && dueCents.value > 0) || (freeVisit.value && freeVisitHasOffer.value)),
)
watch(offered, (v) => emit('offered', v), { immediate: true })

// A visit that has not happened yet raises nothing on its own (ensureInvoice),
// but the desk may charge it whenever the patient pays -- on the way out of
// today's visit for the next one, or on the phone -- and it is charged exactly
// as it is once they have come: money, a session of a bono they hold, or a bono
// sold there and then with this visit as its first session. There used to be a
// separate "Cobrar por adelantado" step, money only, so a bono could be neither
// sold nor drawn on ahead.
//
// Two things differ while it is still to come. Nothing is ticked until the
// desk picks how it is paid, so the window's one button never charges a future
// visit that was only opened to be looked at. And credit is not offered: spent
// on a visit that is then cancelled, it has no way back (the cancel step
// returns money and bono sessions, not credit spends).
const ahead = computed(() => appointmentIsUpcoming.value && (!invoice.value || depositRestCents.value > 0))
// Paid for and still to come -- in money, or by a bono session drawn on it --
// with nothing else to do until they come. Paying did not complete it: nobody
// has arrived, and it can still be cancelled or marked a no-show.
const settledAhead = computed(() => (invoice.value?.status === 'paid' && depositRestCents.value === 0) || !!packageCoverage.value)
const paidAhead = computed(() => ready.value && !offered.value && appointmentIsUpcoming.value && settledAhead.value && props.status === 'booked')
// Paid ahead and now happened (or checked in): it is still booked, and closing
// it is the checkout's job now. Never charged again: a visit a bono covers is
// not chargeable (packageCoverage), and one paid in money has its receipt paid.
const finishable = computed(
  () => ready.value && !offered.value && !appointmentIsUpcoming.value && props.status === 'booked' && settledAhead.value,
)
const finishing = ref(false)
async function finish(): Promise<boolean> {
  if (finishing.value || !(finishable.value || freeToClose.value)) return false
  finishing.value = true
  try {
    return await finishVisit()
  } finally {
    finishing.value = false
  }
}

// 'money', 'sell', the id of the bono to draw from, or '' when nothing is picked
// yet. A patient holding one bono has already paid for this visit, so that bono
// is what opens selected; holding two or more (their own and a shared one, say),
// none is -- the front desk picks (utils/bonoOrder checkoutDefaultChoice).
// Still to come, nothing is: see `ahead`. Free by its type, no bono is either.
const freeByType = computed(() => !!props.appointmentTypeName && dueCents.value === 0)
const choice = ref<string>('money')
const chosen = ref(false)
watch([activePackages, ready, ahead, freeByType], () => {
  // Not mid-press: paying takes what is due to zero, and the choice must hold.
  if (chosen.value || processing.value) return
  choice.value = ahead.value ? '' : checkoutDefaultChoice(activePackages.value, freeByType.value)
}, { immediate: true })
function pick(value: string) {
  chosen.value = true
  choice.value = value
  if (value === 'sell' && bonoTemplates.value.length === 0) void loadBonoTemplates()
}

// Selling a bono here, with this visit as its first session: the patient's
// Billing tab's sale form, in the checkout (useVisitCharging.sellBonoForVisit).
const sellId = ref('')
const sellInstallments = ref(1)
const sellAmount = ref('')
// The price, at once: the bono's own unless reception gives a discount --
// and the field only shows once they ask for one (BonoSaleFields).
const sellPrice = ref('')
const sellDiscounting = ref(false)
const sellMethod = ref('cash')
const sellTemplate = computed(() => bonoTemplates.value.find((b) => b.id === sellId.value) ?? null)
const sellOptions = computed(() => (sellTemplate.value ? readInstallmentOptions(sellTemplate.value.installment_options) : []))
const sellAmountCents = computed(() => Math.round((parseFloat(sellAmount.value) || 0) * 100))
const sellSpecialPriceCents = computed(() =>
  sellDiscounting.value && sellTemplate.value && sellInstallments.value === 1 ? specialBonoPriceCents(sellTemplate.value.price_cents, sellPrice.value) : null,
)
// What the bono costs in all, the way it is being paid: the rest of it stays
// owed on the bono, and the form says so.
const sellTotalCents = computed(() => {
  const option = sellOptions.value.find((o) => o.installments === sellInstallments.value)
  return option ? optionTotalCents(option) : (sellSpecialPriceCents.value ?? sellTemplate.value?.price_cents ?? 0)
})
function prefillSale() {
  const cents = bonoSaleDefaultCents(sellTemplate.value, sellInstallments.value)
  sellAmount.value = sellTemplate.value ? (cents / 100).toFixed(2) : ''
  sellPrice.value = sellTemplate.value ? (sellTemplate.value.price_cents / 100).toFixed(2) : ''
}
// A discount is usually paid in full there and then: what is taken now
// follows the price, so the bono is not left owing the discount.
watch(sellPrice, (value) => {
  if (sellDiscounting.value && sellTemplate.value && sellInstallments.value === 1) sellAmount.value = value
})
// Taking the discount away puts the bono's own price back, in both boxes.
watch(sellDiscounting, (on) => {
  if (!on) prefillSale()
})
watch(sellId, () => {
  sellInstallments.value = 1
  sellDiscounting.value = false
  sellMethod.value = method.value
  prefillSale()
})
watch(sellInstallments, prefillSale)

// The visit that uses up a bono is paid by it, so the checkout above is gone
// by then -- and with it its "Sell a bono", at exactly the moment a patient
// decides to buy the next one. Offered when this visit drew from a bono and
// none of theirs has a session left; the bono is sold as it would be on the
// record, and its first session is the next visit's (sellNextBono).
// Or the visit was charged apart and the bono's own payment then failed.
const apartPending = ref(false)
const nextBonoOffered = computed(
  () => ready.value && !offered.value && canSellBono.value && (apartPending.value || (!!packageCoverage.value && activePackages.value.length === 0)),
)
const nextBonoOpen = ref(false)

// A clinic with collaborators can charge the visit apart and leave the bono
// whole; anywhere else the visit is its first session, as it always was.
const sellUsesSession = ref(true)
const apartOffered = computed(() => store.collaborators.enabled && canTakeMoney.value && moneyCents.value > 0)
const sellApart = computed(() => apartOffered.value && !sellUsesSession.value)
watch(sellId, (id) => { if (!id) sellUsesSession.value = true })

// The proof of a Bizum, card or bank transfer.
const receipt = useCheckoutReceipt({
  patientId: () => props.patientId,
  methods: () => {
    if (choice.value === 'sell' || nextBonoOpen.value) return sellTemplate.value && (sellAmountCents.value > 0 || sellApart.value) ? [sellMethod.value] : []
    if (choice.value !== 'money') return []
    return splitting.value ? split.value.rows.filter((r) => r.cents > 0).map((r) => r.method) : restCents.value > 0 ? [method.value] : []
  },
})
const nextBonoSold = ref<string | null>(null)
function openNextBono() {
  nextBonoOpen.value = true
  if (bonoTemplates.value.length === 0) void loadBonoTemplates()
}
async function sellNext() {
  if (!sellTemplate.value || saving.value) return
  if (!(await receipt.before())) return
  const sold = await sellNextBono({ packageId: sellTemplate.value.id, installments: sellInstallments.value, amountCents: sellAmountCents.value, priceCents: sellSpecialPriceCents.value, method: sellMethod.value })
  if (!sold) return
  await receipt.after()
  apartPending.value = false
  nextBonoSold.value = sold.package_name
  nextBonoOpen.value = false
  sellId.value = ''
  emit('completed')
}

const selectedPackage = computed(() => activePackages.value.find((p) => p.id === choice.value) ?? null)
const buttonLabel = computed(() => {
  if (saving.value || processing.value) return t('Processing…', 'Procesando…')
  if (selectedPackage.value) return t(`Process · 1 session of ${selectedPackage.value.package_name}`, `Procesar · 1 sesión de ${selectedPackage.value.package_name}`)
  if (choice.value === '') return activePackages.value.length > 1 ? t('Process · choose a bono', 'Procesar · elige un bono') : t('Process · choose how it is paid', 'Procesar · elige cómo se paga')
  if (choice.value === 'sell') {
    return sellTemplate.value
      ? sellApart.value
        ? t(`Process · charge ${formatMoney(moneyCents.value + sellAmountCents.value)}`, `Procesar · cobrar ${formatMoney(moneyCents.value + sellAmountCents.value)}`)
        : t(`Process · sell ${sellTemplate.value.name}, use 1 session`, `Procesar · vender ${sellTemplate.value.name} y usar 1 sesión`)
      : t('Process · choose a bono', 'Procesar · elige un bono')
  }
  if (moneyCents.value === 0) return t('Process · add a service', 'Procesar · añade un servicio')
  if (!splitOk.value) return t('Process · check the amounts', 'Procesar · revisa los importes')
  if (creditCents.value > 0 && restCents.value === 0) return t(`Process · ${formatMoney(creditCents.value)} from credit`, `Procesar · ${formatMoney(creditCents.value)} del saldo`)
  if (creditCents.value > 0) return t(`Process · ${formatMoney(creditCents.value)} credit, charge ${formatMoney(restCents.value)}`, `Procesar · ${formatMoney(creditCents.value)} de saldo, cobrar ${formatMoney(restCents.value)}`)
  return t(`Process · charge ${formatMoney(moneyCents.value)}`, `Procesar · cobrar ${formatMoney(moneyCents.value)}`)
})

/** Charge as chosen. True when it went through, so a caller doing more after
 *  it (CheckoutDialog books the next visit) only goes on when it did. */
async function process(): Promise<boolean> {
  if (saving.value || processing.value) return false
  // Nothing picked: without this the press fell through to charging in money.
  if (choice.value === '') return false
  if (choice.value === 'sell' && !sellTemplate.value) return false
  if (choice.value === 'money' && !splitOk.value) return false
  if (choice.value !== 'sell' && !selectedPackage.value && !canTakeMoney.value) {
    emit('details')
    return false
  }
  processing.value = true
  // Charging a visit still to come is this press, and nothing before it: it
  // is what lets the receipt be raised (useVisitCharging ensureInvoice).
  if (appointmentIsUpcoming.value) chargeAhead.value = true
  try {
    if (!(await receipt.before())) return false
    await charge()
    // A receipt that did not reach its payment is said, not a failed charge.
    await receipt.after()
  } finally {
    processing.value = false
  }
  return !error.value
}

// What the one-screen checkout's button says this part will do: "con bono",
// "45,00 € en tarjeta", "vender Bono 10". Empty while nothing is picked.
const canProcess = computed(
  () =>
    offered.value &&
    !saving.value &&
    !processing.value &&
    choice.value !== '' &&
    !(choice.value === 'sell' && !sellTemplate.value) &&
    !(choice.value === 'money' && !splitOk.value) &&
    (choice.value === 'sell' || !!selectedPackage.value || canTakeMoney.value),
)
const summary = computed(() => {
  if (!canProcess.value) return ''
  if (selectedPackage.value) return t('with the bono', 'con bono')
  if (choice.value === 'sell') return sellTemplate.value ? t(`selling ${sellTemplate.value.name}`, `vendiendo ${sellTemplate.value.name}`) : ''
  // "10,00 € del saldo + 20,00 € en efectivo + 20,00 € en tarjeta"
  const parts = [
    ...(creditCents.value > 0 ? [t(`${formatMoney(creditCents.value)} from credit`, `${formatMoney(creditCents.value)} del saldo`)] : []),
    ...(splitting.value ? split.value.rows : restCents.value > 0 ? [{ method: method.value, cents: restCents.value }] : []).map((r) =>
      t(`${formatMoney(r.cents)} by ${methodName(r.method)}`, `${formatMoney(r.cents)} en ${methodName(r.method)}`),
    ),
  ]
  return parts.join(' + ')
})
// A free visit -- a report, a talk, a review -- has a checkout only for what
// might be sold at it. With nothing picked, closing the visit is all that is
// left, so the one-screen checkout's button does that. It used to say "Listo"
// and only shut the window: the visit stayed booked, never crossed off, and
// every report, talk and review of the day had to be closed again from "More
// actions" (a clinic's report, 9 Dec 2026). A bono chosen, a service added or
// a bono being sold is a charge instead, and completes the visit itself.
const freeToClose = computed(
  () =>
    ready.value &&
    offered.value &&
    freeVisit.value &&
    !appointmentIsUpcoming.value &&
    props.status === 'booked' &&
    !canProcess.value &&
    !selectedPackage.value &&
    choice.value !== 'sell' &&
    extraIds.value.length === 0,
)
// A split whose parts do not add up: the one-screen checkout's button must
// not close (or only book) as if nothing were left to charge.
const blocked = computed(() => offered.value && choice.value === 'money' && !splitOk.value)
// What this visit still owes in money, for a payment added to it afterwards
// (useAddPayment). Nothing while it is still to come, or when it is a bono
// that would pay it: offered first, money would be taken for a prepaid visit.
const unpaidCents = computed(() => {
  if (!ready.value || packageCoverage.value || appointmentIsUpcoming.value || (props.status !== 'booked' && props.status !== 'completed')) return 0
  if (invoice.value ? invoice.value.status === 'void' : activePackages.value.length > 0) return 0
  return dueCents.value
})
// The session it took, with what the bono has left when only one can be meant.
const sessionTaken = computed(() => visitSessionTaken(packageCoverage.value, activePackages.value))
defineExpose({ unpaidCents, sessionTaken, payments, payVisitOn, refreshMoney, ready, process, offered, canProcess, summary, paidAhead, finishable: computed(() => finishable.value || freeToClose.value), finish, busy: computed(() => saving.value || processing.value || finishing.value), blocked })
// The visit in money, then the bono, whole. In that order: money taken for
// the bono first would sit on the balance and be spent on the visit.
async function chargeApart() {
  const sale = { packageId: sellTemplate.value!.id, installments: sellInstallments.value, amountCents: sellAmountCents.value, priceCents: sellSpecialPriceCents.value, method: sellMethod.value }
  method.value = sellMethod.value === 'credit' ? method.value : sellMethod.value
  splitParts.value = []
  await chargeMoney()
  if (error.value || !invoice.value || balanceDueCents.value > 0) return
  apartPending.value = true
  const sold = await sellNextBono(sale)
  if (!sold) {
    nextBonoOpen.value = true
    return
  }
  apartPending.value = false
  nextBonoSold.value = sold.package_name
  sellId.value = ''
}
async function charge() {
  if (choice.value === 'sell') {
    if (!sellTemplate.value) return
    if (sellApart.value) return chargeApart()
    const sold = await sellBonoForVisit({ packageId: sellTemplate.value.id, installments: sellInstallments.value, amountCents: sellAmountCents.value, priceCents: sellSpecialPriceCents.value, method: sellMethod.value })
    // Sold but its session not taken (the payment failed): the bono is on the
    // list now, so the next press takes its session -- not a second sale.
    if (sold && activePackages.value.some((p) => p.id === sold)) choice.value = sold
    if (sold) sellId.value = ''
    return
  }
  if (selectedPackage.value) {
    await usePackageSession(selectedPackage.value)
    return
  }
  await chargeMoney()
}
async function chargeMoney() {
  // Raise the receipt if the visit has none, put the services picked on it,
  // then pay what is due on it in full by the method chosen: the tab's
  // "Charge", "Add a service" and "Process", in one press. A free visit's
  // receipt is raised settled (and the visit completed); the services make it
  // owed again until the payment lands.
  if (!invoice.value || visitMissing.value) await chargeVisit()
  if (!invoice.value) return
  while (extraIds.value.length > 0) {
    if (!(await addService(extraIds.value[0]!))) return
    extraIds.value = extraIds.value.slice(1)
  }
  if (balanceDueCents.value <= 0) return
  // Credit first, the rest by the method: from what the receipt now says is
  // due, so a service just added is charged too.
  const fromCreditCents = creditOffered.value && useCredit.value ? spendableCreditCents.value : 0
  let rows = openingPaymentRows(balanceDueCents.value, fromCreditCents, method.value)
  if (splitting.value) {
    // The parts as typed, with the last taking what the receipt now says is
    // left after credit -- not what the card showed, in case a service just
    // added changed it.
    const credit = rows.filter((r) => r.method === 'credit')
    const parts = splitPaymentCents(balanceDueCents.value - credit.reduce((n, r) => n + r.cents, 0), splitParts.value)
    if (parts.error) {
      error.value = parts.error === 'over' ? t('The parts add up to more than is due.', 'Las partes suman más de lo que se debe.') : t('One of the amounts is not an amount.', 'Uno de los importes no es un importe.')
      return
    }
    rows = [...credit, ...parts.rows]
  }
  paymentRows.value = rows.map((r) => ({ method: r.method, amount: (r.cents / 100).toFixed(2) }))
  await recordPayment()
  if (!error.value) splitParts.value = []
}
</script>

<template>
  <section v-if="offered" data-cy="visit-checkout">
    <h3 class="mb-2.5 text-[13px] font-normal text-ink-muted">
      {{ t('Charge this visit', 'Cobro de esta visita') }}<span v-if="dueCents > 0" class="tabular-nums font-normal normal-case tracking-normal"> · {{ formatMoney(dueCents) }}</span>
    </h3>
    <div role="radiogroup" :aria-label="t('How this visit is paid', 'Cómo se paga esta visita')" class="flex flex-col gap-2">
      <button
        v-for="p in activePackages"
        :key="p.id"
        type="button"
        role="radio"
        :aria-checked="choice === p.id"
        data-cy="checkout-bono"
        :disabled="saving || processing"
        class="flex items-center gap-3 rounded-ctl border px-3.5 py-2.5 text-left"
        :class="choice === p.id ? 'border-ink-900 bg-surface' : 'border-line-control hover:bg-surface-subtle'"
        @click="pick(p.id)"
      >
        <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="choice === p.id ? 'border-ink-900' : 'border-line-control'" aria-hidden="true">
          <span v-if="choice === p.id" class="h-2 w-2 rounded-full bg-ink-900" />
        </span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="text-[14px] font-normal text-ink-900">
            {{ p.package_name }}
            <UiPill v-if="p.shared" tone="info" class="ml-1">
              {{ p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido') }}
            </UiPill>
          </span>
          <span class="text-[12.5px] text-ink-muted">
            {{
              t(
                `${p.sessions_total - p.sessions_used} left, ${p.sessions_total - p.sessions_used - 1} after this visit`,
                `Quedan ${p.sessions_total - p.sessions_used}, pasará a ${p.sessions_total - p.sessions_used - 1}`,
              )
            }}
            <template v-if="p.sessions_total"> · {{ p.charged_at_purchase ? t('already paid', 'ya pagado') : formatMoney(bonoVisitChargeCents(p)) }}</template>
          </span>
        </span>
      </button>

      <div v-if="canTakeMoney || canAddService" class="rounded-ctl border" :class="choice === 'money' ? 'border-ink-900 bg-surface' : 'border-line-control hover:bg-surface-subtle'">
        <button type="button" role="radio" :aria-checked="choice === 'money'" data-cy="checkout-money" :disabled="saving || processing" class="flex w-full items-center gap-3 px-3.5 py-2.5 text-left" @click="pick('money')">
          <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="choice === 'money' ? 'border-ink-900' : 'border-line-control'" aria-hidden="true">
            <span v-if="choice === 'money'" class="h-2 w-2 rounded-full bg-ink-900" />
          </span>
          <span class="text-[14px] font-normal text-ink-900">
            <template v-if="moneyCents === 0">{{ t('Charge a service', 'Cobrar un servicio') }}</template>
            <template v-else>{{ activePackages.length > 0 ? t(`No bono, charge ${formatMoney(moneyCents)}`, `Sin bono, cobrar ${formatMoney(moneyCents)}`) : t(`Charge ${formatMoney(moneyCents)}`, `Cobrar ${formatMoney(moneyCents)}`) }}</template>
          </span>
        </button>
        <div v-if="choice === 'money'" class="flex flex-col gap-2 px-3.5 pb-3 pl-[2.85rem]">
          <div v-if="canChangePrice" class="flex flex-col gap-1.5" data-cy="checkout-visit-price">
            <div class="flex items-center justify-between gap-2 text-[13px] text-ink-600">
              <!-- Flex with a gap, not spaces: Vue drops the whitespace between
              the struck price and the new one, which ran them together. -->
              <span class="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                <span class="min-w-0 truncate">{{ appointmentTypeName || t('Visit', 'Visita') }} ·</span>
                <s v-if="specialVisitCents != null" class="tabular-nums text-ink-faint" :title="t('Normal price', 'Precio normal')">{{ formatMoney(normalVisitCents) }}</s>
                <span class="tabular-nums">{{ formatMoney(specialVisitCents ?? normalVisitCents) }}</span>
                <span v-if="specialVisitCents != null && visitLine?.price_change_reason" class="text-ink-muted">· {{ visitLine.price_change_reason }}</span>
              </span>
              <UiBtn
                v-if="!priceOpen"
                variant="ghost" tone="brand" size="sm"
                data-cy="checkout-change-price"
                :disabled="saving || processing"
                class="-my-1 shrink-0"
                @click="priceOpen = true"
              >
                {{ t('Change price', 'Cambiar precio') }}
              </UiBtn>
            </div>
            <CalendarSpecialPriceEditor
              v-if="priceOpen"
              :normal-cents="normalVisitCents"
              :current-cents="specialVisitCents"
              :current-reason="visitLine?.price_change_reason"
              :saving="saving"
              @save="saveVisitPrice"
              @cancel="priceOpen = false"
              @restore="restoreVisitPrice"
            />
          </div>
          <ul v-if="extras.length" class="flex flex-col gap-1" data-cy="checkout-extras">
            <li v-for="(s, i) in extras" :key="`${s.id}-${i}`" class="flex items-center gap-2 text-[13px] text-ink-700">
              <span class="min-w-0 flex-1 truncate">{{ s.name }}</span>
              <span class="tabular-nums text-[12.5px]">{{ formatMoney(s.price_cents) }}</span>
              <UiIconBtn icon="close" :label="t(`Take off ${s.name}`, `Quitar ${s.name}`)" data-cy="checkout-extra-off" :disabled="saving || processing" @click="takeOffExtra(i)" />
            </li>
          </ul>
          <UiSelect v-if="canAddService" v-model="addPick" data-cy="checkout-add-service" :disabled="saving || processing" :aria-label="t('Add a service or product', 'Añadir un servicio o producto')" class="min-w-0">
            <option value="">{{ t('+ Add a service or product…', '+ Añadir un servicio o producto…') }}</option>
            <option v-for="s in services" :key="s.id" :value="s.id">{{ s.name }} ({{ formatMoney(s.price_cents) }})</option>
          </UiSelect>
          <label v-if="creditOffered" class="flex items-center gap-2 text-[12.5px] font-normal text-ink-600" data-cy="checkout-use-credit">
            <input v-model="useCredit" type="checkbox" :disabled="saving || processing" class="h-4 w-4 accent-brand" />
            <span>
              {{ t(`Use ${formatMoney(Math.min(spendableCreditCents, moneyCents))} from credit on account`, `Usar ${formatMoney(Math.min(spendableCreditCents, moneyCents))} del saldo a favor`) }}
              <span class="text-ink-muted">({{ formatMoney(spendableCreditCents) }} {{ t('available', 'disponible') }})</span>
            </span>
          </label>
          <template v-if="restCents > 0">
            <label v-if="!splitting" class="flex items-center gap-2 text-[12.5px] font-normal text-ink-600">
              {{ creditCents > 0 ? t(`The other ${formatMoney(restCents)} by`, `Los otros ${formatMoney(restCents)} en`) : t('Method', 'Método') }}
              <UiSelect v-model="method" data-cy="checkout-method" :disabled="saving || processing" class="min-w-0 flex-1">
                <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
              </UiSelect>
            </label>
            <div v-else class="flex flex-col gap-1.5" data-cy="checkout-split">
              <span v-if="creditCents > 0" class="text-[12.5px] text-ink-600">{{ t(`The other ${formatMoney(restCents)}:`, `Los otros ${formatMoney(restCents)}:`) }}</span>
              <div v-for="(p, i) in splitParts" :key="i" class="grid grid-cols-[6.5rem_minmax(0,1fr)_1.75rem] items-center gap-2" data-cy="checkout-split-part">
                <UiInput
                  v-if="i < splitParts.length - 1"
                  v-model="p.amount"
                  type="text" inputmode="decimal"
                  placeholder="0,00"
                  data-cy="checkout-split-amount"
                  :disabled="saving || processing"
                  :aria-label="t(`Amount by ${methodName(p.method)}`, `Importe en ${methodName(p.method)}`)"
                  class="min-w-0 text-right tabular-nums"
                />
                <span v-else data-cy="checkout-split-rest" class="flex h-9 touch:h-11 items-center justify-end border-b border-line px-2 text-[13px] tabular-nums" :class="split.restCents > 0 ? 'text-ink-700' : 'text-ink-faint'">
                  {{ formatMoney(Math.max(0, split.restCents)) }}
                </span>
                <UiSelect v-model="p.method" data-cy="checkout-split-method" :disabled="saving || processing" :aria-label="t('Method', 'Método')" class="min-w-0">
                  <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                </UiSelect>
                <UiIconBtn icon="close" :label="t(`Take off ${methodName(p.method)}`, `Quitar ${methodName(p.method)}`)" data-cy="checkout-split-remove" :disabled="saving || processing" @click="removePart(i)" />
              </div>
              <p v-if="split.error" role="alert" class="text-[12px] text-danger-text" data-cy="checkout-split-error">
                {{ split.error === 'over' ? t(`The parts add up to more than ${formatMoney(restCents)}.`, `Las partes suman más de ${formatMoney(restCents)}.`) : t('One of the amounts is not an amount.', 'Uno de los importes no es un importe.') }}
              </p>
              <p v-else class="text-[12px] text-ink-muted">{{ t('The last part is always the rest: no adding up.', 'La última parte es siempre el resto: no hay que sumar.') }}</p>
            </div>
            <UiBtn v-if="canSplit" variant="link" tone="muted" size="sm" data-cy="checkout-split-add" :disabled="saving || processing" class="self-start" @click="addPart">
              {{ splitting ? t('+ Another method', '+ Otro método') : t('Split between methods', 'Dividir entre métodos') }}
            </UiBtn>
          </template>
        </div>
      </div>

      <!-- Bonos that expire (20261214161824): one whose date has come is not
      offered above, and is said here so nobody looks for it. Extending it is
      done from its card in the patient's Billing tab. -->
      <p v-for="p in expiredPackages" :key="`expired-${p.id}`" class="flex items-start gap-2 px-1 pt-1 text-[12.5px] leading-snug text-ink-muted" data-cy="checkout-expired-bono">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="mt-px shrink-0" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
        <span>
          {{
            t(
              `${p.package_name} expired on ${expiredDate(p.expires_at!)} with ${p.sessions_total - p.sessions_used} unused, so it is not offered. Extend it from the Billing tab.`,
              `${p.package_name} caducó el ${expiredDate(p.expires_at!)} con ${p.sessions_total - p.sessions_used} sin usar, así que no se ofrece. Se amplía desde Facturación.`,
            )
          }}
        </span>
      </p>

      <div v-if="canSellBono && (!freeVisit || bonoTemplates.length > 0)" class="rounded-ctl border" :class="choice === 'sell' ? 'border-ink-900 bg-surface' : 'border-line-control hover:bg-surface-subtle'">
        <button type="button" role="radio" :aria-checked="choice === 'sell'" data-cy="checkout-sell-bono" :disabled="saving || processing" class="flex w-full items-center gap-3 px-3.5 py-2.5 text-left" @click="pick('sell')">
          <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="choice === 'sell' ? 'border-ink-900' : 'border-line-control'" aria-hidden="true">
            <span v-if="choice === 'sell'" class="h-2 w-2 rounded-full bg-ink-900" />
          </span>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="text-[14px] font-normal text-ink-900">{{ activePackages.length > 0 ? t('Sell a new bono', 'Vender un bono nuevo') : t('Sell a bono', 'Vender un bono') }}</span>
            <span class="text-[12.5px] text-ink-muted">{{ sellApart ? t('This visit is charged apart', 'Esta visita se cobra aparte') : t('This visit is its first session', 'Esta visita es su primera sesión') }}</span>
          </span>
        </button>
        <CalendarBonoSaleFields
          v-if="choice === 'sell'"
          v-model:id="sellId"
          v-model:installments="sellInstallments"
          v-model:amount="sellAmount"
          v-model:price="sellPrice"
          v-model:discounting="sellDiscounting"
          v-model:method="sellMethod"
          class="px-3.5 pb-3 pl-[2.85rem]"
          :templates="bonoTemplates"
          :template="sellTemplate"
          :options="sellOptions"
          :amount-cents="sellAmountCents"
          :total-cents="sellTotalCents"
          :special-price-cents="sellSpecialPriceCents"
          :payment-methods="paymentMethods"
          :spendable-credit-cents="spendableCreditCents"
          :disabled="saving || processing"
        />
        <CollabBonoApartSwitch
          v-if="choice === 'sell' && sellTemplate && apartOffered"
          v-model="sellUsesSession"
          class="px-3.5 pb-3 pl-[2.85rem]"
          :visit-name="appointmentTypeName || t('Visit', 'Visita')"
          :visit-cents="moneyCents"
          :bono-name="sellTemplate.name"
          :bono-cents="sellAmountCents"
          :disabled="saving || processing"
        />
      </div>
    </div>

    <CollabReceiptPicker v-if="receipt.offered.value" class="mt-3" :file="receipt.file.value" :progress="receipt.progress.value" :error="receipt.error.value" :disabled="saving || processing" @choose="receipt.choose" />
    <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <UiBtn v-if="!external" variant="primary" size="lg" wrap :loading="saving || processing" data-cy="checkout-process" :disabled="choice === '' || (choice === 'sell' && !sellTemplate) || (choice === 'money' && !canTakeMoney)" @click="process">
        {{ buttonLabel }}
      </UiBtn>
      <UiBtn variant="link" tone="muted" size="sm" data-cy="checkout-details" class="h-9 touch:h-11" @click="emit('details')">
        {{ t('See the detail', 'Ver el detalle') }}
      </UiBtn>
    </div>
    <p v-if="error" role="alert" class="mt-2 text-[13px] text-danger-text" data-cy="checkout-error">{{ error }}</p>
  </section>
  <section v-else-if="paidAhead" data-cy="visit-checkout-paid-ahead">
    <p class="rounded-ctl border border-success-border bg-success-bg px-3.5 py-2.5 text-[13px] font-semibold text-success-text">
      <template v-if="packageCoverage">{{ t(`Covered by ${packageCoverage.packageName}. The visit closes when they come.`, `Cubierta por ${packageCoverage.packageName}. La visita se cierra cuando venga.`) }}</template>
      <template v-else>{{ t('Paid. The visit closes when they come.', 'Cobrada. La visita se cierra cuando venga.') }}</template>
    </p>
  </section>
  <section v-else-if="finishable" data-cy="visit-checkout-finish">
    <div class="flex flex-wrap items-center gap-3 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3">
      <span class="min-w-0 flex-1 text-[13px] text-ink-700">
        <template v-if="packageCoverage">{{ t(`Covered by ${packageCoverage.packageName}. All that is left is to close the visit.`, `Cubierta por ${packageCoverage.packageName}. Solo falta cerrar la visita.`) }}</template>
        <template v-else>{{ t('Already paid. All that is left is to close the visit.', 'Ya está pagada. Solo falta cerrar la visita.') }}</template>
      </span>
      <UiBtn v-if="!external" variant="primary" size="lg" :loading="finishing" data-cy="checkout-finish" class="shrink-0" @click="finish">
        {{ finishing ? t('Closing…', 'Cerrando…') : t('Close the visit', 'Cerrar la visita') }}
      </UiBtn>
    </div>
    <p v-if="error" role="alert" class="mt-2 text-[13px] text-danger-text" data-cy="checkout-error">{{ error }}</p>
  </section>
  <section v-else-if="nextBonoOffered || nextBonoSold" data-cy="next-bono">
    <h3 class="mb-2.5 text-[13px] font-normal text-ink-muted">{{ t('Bono used up', 'Bono terminado') }}</h3>
    <p v-if="nextBonoSold" class="rounded-ctl border border-success-border bg-success-bg px-3.5 py-2.5 text-[13px] font-semibold text-success-text" data-cy="next-bono-sold">
      {{ t(`${nextBonoSold} sold. Its first session is the next visit.`, `${nextBonoSold} vendido. Su primera sesión será la próxima visita.`) }}
    </p>
    <div v-else class="rounded-ctl border border-line-control px-3.5 py-3">
      <div class="flex flex-wrap items-center gap-3">
        <span class="min-w-0 flex-1 text-[13px] text-ink-700">{{ apartPending ? t('The visit is charged. The bono is not sold yet.', 'La visita está cobrada. El bono todavía no se ha vendido.') : t('No bono sessions left after this visit.', 'Después de esta visita no le quedan sesiones de bono.') }}</span>
        <UiBtn v-if="!nextBonoOpen" variant="primary" data-cy="next-bono-open" class="shrink-0" @click="openNextBono">
          {{ t('Sell a new bono', 'Vender bono nuevo') }}
        </UiBtn>
      </div>
      <template v-if="nextBonoOpen">
        <CalendarBonoSaleFields
          v-model:id="sellId"
          v-model:installments="sellInstallments"
          v-model:amount="sellAmount"
          v-model:price="sellPrice"
          v-model:discounting="sellDiscounting"
          v-model:method="sellMethod"
          class="mt-3"
          :templates="bonoTemplates"
          :template="sellTemplate"
          :options="sellOptions"
          :amount-cents="sellAmountCents"
          :total-cents="sellTotalCents"
          :special-price-cents="sellSpecialPriceCents"
          :payment-methods="paymentMethods"
          :spendable-credit-cents="spendableCreditCents"
          :disabled="saving"
        />
        <CollabReceiptPicker v-if="receipt.offered.value" class="mt-3" :file="receipt.file.value" :progress="receipt.progress.value" :error="receipt.error.value" :disabled="saving" @choose="receipt.choose" />
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <UiBtn variant="primary" size="lg" wrap :loading="saving" data-cy="next-bono-sell" :disabled="!sellTemplate" @click="sellNext">
            {{ saving ? t('Selling…', 'Vendiendo…') : sellTemplate ? t(`Sell ${sellTemplate.name}`, `Vender ${sellTemplate.name}`) : t('Choose a bono', 'Elige un bono') }}
          </UiBtn>
          <UiBtn variant="ghost" :disabled="saving" @click="nextBonoOpen = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        </div>
      </template>
    </div>
    <p v-if="error" role="alert" class="mt-2 text-[13px] text-danger-text" data-cy="checkout-error">{{ error }}</p>
  </section>
  <!-- The session was taken but its charge failed: the card is gone by then
       (the visit is covered), and the warning still has to be read. -->
  <p v-else-if="error" role="alert" class="rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text" data-cy="checkout-error">{{ error }}</p>
</template>
