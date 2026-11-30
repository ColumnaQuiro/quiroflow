import { formatEur } from '../../utils/billing'
import { checkoutDefaultChoice } from '../../utils/bonoOrder'
import { specialBonoPriceCents } from '../../utils/bonoSale'

// Charging a visit in the app: how it is paid, already chosen, and one press.
//
// The visit screen (pages/calendar/[id].vue) and the agenda's checkout sheet
// (components/VisitCheckoutSheet.vue, design E3) both charge through this, so
// the two cannot charge differently. Underneath it is the web's own
// implementation (composables/useVisitCharging.ts), which the calendar's
// Billing tab uses too; what is added here is the app's checkout on top of it:
//
//   - the price: the practitioner's own price for this type when they have
//     one -- what the desktop calendar and online booking charge
//     (effectivePriceCents) -- else the type's default;
//   - the choice: a bono, money (with a method), or selling a bono with this
//     visit as its first session. A patient holding one bono has already paid
//     for this visit, so that bono is what opens selected; holding two or
//     more, none is -- the front desk picks (utils/bonoOrder
//     checkoutDefaultChoice, as on web);
//   - process(): does what is chosen. Nothing is written before it.
//
// Taking money completes the visit (useVisitCharging -> utils/completeVisit),
// and so does drawing a bono session: charging alone says the patient came.

export interface CheckoutVisit {
  patient_id: string
  status: string
  appointment_type_id: string | null
  practitioner_id: string | null
  appointment_types: { name: string | null; default_price_cents?: number | null } | null
}

export function useVisitCheckout(opts: {
  appointmentId: string
  appointment: () => CheckoutVisit | null | undefined
  /** After a payment or a bono session completed the visit. */
  onCompleted?: () => void | Promise<void>
}) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { context, can, restricted } = usePractitionerContext()
  const readOnlyCalendar = computed(() => restricted('calendar_read_only'))

  const billingOpen = ref(false)
  const visitPriceCents = ref<number | undefined>(undefined)

  const charging = useVisitCharging({
    appointmentId: opts.appointmentId,
    patientId: () => opts.appointment()?.patient_id ?? '',
    appointmentTypeName: () => opts.appointment()?.appointment_types?.name ?? undefined,
    appointmentTypePriceCents: visitPriceCents,
    accountId: () => context.value?.accountId,
    teamMemberId: () => context.value?.teamMemberId,
    can,
    onCompleted: () => opts.onCompleted?.(),
  })
  const { activePackages, invoice, balanceDueCents, visitMissing, paymentRows, packageCoverage, appointmentIsUpcoming, saving, error, bonoTemplates, loadBonoTemplates, paymentMethods } = charging

  async function loadVisitPrice() {
    const appt = opts.appointment()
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

  // Opening billing is a read. Nothing is written until process() or a bono
  // is pressed -- the same choice the web's Billing tab offers.
  const chargingReady = ref(false)
  async function openBilling() {
    billingOpen.value = true
    await loadVisitPrice()
    await charging.init()
    // The method the checkout opens on is the account's default (init sets it).
    checkoutMethod.value = paymentRows.value[0]?.method ?? 'cash'
    chargingReady.value = true
  }
  // Whether the visit is still "upcoming" is read when charging is set up.
  // Checking in early -- or moving the appointment -- changes the answer
  // without leaving the screen: read it again when the caller says so.
  function refreshTiming() {
    if (chargingReady.value) void charging.loadAppointmentTiming()
  }

  // The rate a bono quotes, rounded the way the session is billed. A bono
  // invoiced in full when it was sold charges nothing per visit
  // (bonoVisitChargeCents), so it says that instead of a rate.
  function bonoRateLabel(p: { price_cents: number; sessions_total: number; charged_at_purchase?: boolean }) {
    if (!p.sessions_total) return '—'
    if (p.charged_at_purchase) return t('already paid', 'ya pagado')
    return formatEur(bonoVisitChargeCents(p))
  }

  const processing = ref(false)
  const checkoutMethod = ref('cash')
  // A receipt missing the visit itself (raised while its type cost 0 €) gets
  // the visit added when Process is pressed -- useVisitCharging chargeVisit --
  // so it is quoted with it.
  const dueCents = computed(() => (invoice.value ? balanceDueCents.value + (visitMissing.value ? (visitPriceCents.value ?? 0) : 0) : (visitPriceCents.value ?? 0)))
  const canTakeMoney = computed(() => can('payments_allocate') && dueCents.value > 0)
  const checkoutOffered = computed(
    () =>
      chargingReady.value &&
      !readOnlyCalendar.value &&
      (processing.value ||
        (can('billing_access') &&
          (opts.appointment()?.status === 'booked' || opts.appointment()?.status === 'completed') &&
          !packageCoverage.value &&
          invoice.value?.status !== 'paid' &&
          invoice.value?.status !== 'void' &&
          !(appointmentIsUpcoming.value && !invoice.value) &&
          (activePackages.value.length > 0 || canTakeMoney.value))),
  )

  // 'money', 'sell', the id of the bono to draw from, or '' when nothing is
  // picked yet (two or more bonos: the desk picks).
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
  /** Paying in money with a given method: the sheet lists each method as its own choice. */
  function pickMethod(method: string) {
    pickCheckout('money')
    checkoutMethod.value = method
  }

  // Selling a bono with this visit as its first session -- the web checkout's
  // "Vender un bono" (useVisitCharging.sellBonoForVisit). Paid at once, in full
  // or in part; a sale in plazos is the web's.
  const sellId = ref('')
  const sellAmount = ref('')
  // The price it is sold at: the bono's own, or lower for a discount (utils/bonoSale).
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
  /** Whether process() has something it can do with what is chosen. */
  const canProcess = computed(() => {
    if (checkoutChoice.value === '') return false
    if (checkoutChoice.value === 'sell') return !!sellTemplate.value && !sellSpecialInvalid.value
    return !!checkoutPackage.value || canTakeMoney.value
  })
  /** How it is paid, in a few words for a button: "con bono", "45,00 €". */
  const summary = computed(() => {
    if (checkoutPackage.value) return t('with the bono', 'con bono')
    if (checkoutChoice.value === 'sell') return sellTemplate.value ? t(`by selling ${sellTemplate.value.name}`, `vendiendo ${sellTemplate.value.name}`) : ''
    if (checkoutChoice.value === '') return ''
    // The method is the one ticked in the list just above; the button says the amount.
    if (checkoutMethod.value === 'credit') return t(`${formatEur(dueCents.value)} from credit`, `${formatEur(dueCents.value)} con saldo a favor`)
    return formatEur(dueCents.value)
  })
  const checkoutLabel = computed(() => {
    if (saving.value || processing.value) return t('Processing…', 'Procesando…')
    if (checkoutPackage.value) return t(`Process · 1 session of ${checkoutPackage.value.package_name}`, `Procesar · 1 sesión de ${checkoutPackage.value.package_name}`)
    if (checkoutChoice.value === '') return t('Process · choose a bono', 'Procesar · elige un bono')
    if (checkoutChoice.value === 'sell') {
      return sellTemplate.value
        ? t(`Process · sell ${sellTemplate.value.name}, use 1 session`, `Procesar · vender ${sellTemplate.value.name} y usar 1 sesión`)
        : t('Process · choose a bono', 'Procesar · elige un bono')
    }
    return t(`Process · charge ${formatEur(dueCents.value)}`, `Procesar · cobrar ${formatEur(dueCents.value)}`)
  })

  /** Does what is chosen. True when it went through. */
  async function processCheckout(): Promise<boolean> {
    if (saving.value || processing.value) return false
    // Nothing picked: without this the press fell through to charging in money.
    if (!canProcess.value) return false
    // Held on screen until both writes are in: charging in money raises the
    // receipt and then pays it, with a reload between that is not "done".
    processing.value = true
    try {
      if (checkoutChoice.value === 'sell') {
        if (!sellTemplate.value) return false
        const sold = await charging.sellBonoForVisit({ packageId: sellTemplate.value.id, installments: 1, amountCents: sellAmountCents.value, priceCents: sellSpecialCents.value, method: sellMethod.value })
        // Sold but its session not taken (the payment failed): the next press
        // takes the new bono's session, not a second sale.
        if (sold && activePackages.value.some((p) => p.id === sold)) checkoutChoice.value = sold
        if (sold) sellId.value = ''
        return !!sold && !error.value
      }
      if (checkoutPackage.value) {
        await charging.usePackageSession(checkoutPackage.value)
        return !error.value
      }
      if (!invoice.value || visitMissing.value) await charging.chargeVisit()
      if (!invoice.value) return false
      if (balanceDueCents.value <= 0) return !error.value
      paymentRows.value = [{ method: checkoutMethod.value, amount: (balanceDueCents.value / 100).toFixed(2) }]
      await charging.recordPayment()
      return !error.value
    } finally {
      processing.value = false
    }
  }

  return {
    ...charging,
    readOnlyCalendar,
    billingOpen,
    visitPriceCents,
    openBilling,
    refreshTiming,
    chargingReady,
    bonoRateLabel,
    processing,
    checkoutMethod,
    dueCents,
    canTakeMoney,
    checkoutOffered,
    checkoutChoice,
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
    checkoutPackage,
    canProcess,
    summary,
    checkoutLabel,
    processCheckout,
  }
}
