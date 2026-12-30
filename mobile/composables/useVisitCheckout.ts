import { formatMoney } from '../../utils/money'
import { checkoutDefaultChoice } from '../../utils/bonoOrder'
import { specialBonoPriceCents } from '../../utils/bonoSale'
import { openingPaymentRows, splitPaymentCents, type SplitPart } from '../../utils/visitCharging'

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
//   - the choice: a bono, money (with a method; credit on account spent
//     first, see `useCredit`), or selling a bono with this
//     visit as its first session. A patient holding one bono has already paid
//     for this visit, so that bono is what opens selected; holding two or
//     more, none is -- the front desk picks (utils/bonoOrder
//     checkoutDefaultChoice, as on web). A visit that costs nothing opens on
//     no bono, and `finish` closes it without spending a session;
//   - extras: services and products charged with the visit (an adjustment
//     given at a free report visit, a pillow sold at the desk), picked here
//     and put on the visit's receipt when it is processed -- the web's quick
//     checkout does the same (components/calendar/VisitCheckout.vue);
//   - a visit that costs nothing (a report, a free first session) has a
//     checkout too, until it is done, when the clinic has something to offer
//     at it: a services catalogue or bonos. Without either it is as it was,
//     "nothing to charge";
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
  /**
   * A visit still to come, for a patient holding a bono, opens on the bono
   * instead of "nothing to charge" (agenda checkout sheet, 8 Dec 2026): the
   * session is drawn when they come, so Procesar takes nothing for it, and
   * picking a method charges ahead in money instead. Opt-in: the visit screen
   * keeps the web's behaviour.
   */
  bonoAhead?: boolean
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
  const { activePackages, invoice, balanceDueCents, visitMissing, depositRestCents, missingVisitCents, paymentRows, packageCoverage, appointmentIsUpcoming, chargeAhead, saving, error, bonoTemplates, loadBonoTemplates, paymentMethods, services, canSellBono, spendableCreditCents } = charging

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
    // Whether a free visit has a bono to sell is whether the clinic has any:
    // without one, "Sell a bono" would open on an empty list.
    if (dueCents.value === 0 && canSellBono.value) await loadBonoTemplates()
    // The method the checkout opens on is the account's default (init sets it).
    // Credit is not a method here (see `useCredit`): a receipt already raised
    // opens its rows on credit first, so the method is the row after it.
    checkoutMethod.value = paymentRows.value.find((r) => r.method !== 'credit')?.method ?? paymentMethods.value[0]?.key ?? 'cash'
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
    return formatMoney(bonoVisitChargeCents(p))
  }

  const processing = ref(false)
  const checkoutMethod = ref('cash')
  // A receipt missing the visit itself (raised while its type cost 0 €) gets
  // the visit added when Process is pressed -- useVisitCharging chargeVisit --
  // so it is quoted with it.
  const dueCents = computed(() => (invoice.value ? balanceDueCents.value + missingVisitCents.value : (visitPriceCents.value ?? 0)))

  // «Cambiar precio» in the checkout itself -- the web's quick charge has it
  // too (components/calendar/VisitCheckout.vue, canvas CtDChVYB… option A).
  // Same writes as the web's Cobro tab: a visit not charged yet has its
  // receipt raised at its price first, then the visit's line repriced with
  // change_invoice_line_price, 0 € included (settled and done, as a free
  // visit is). Before this the app had no way to give a special price at all.
  const visitLine = computed(() => charging.lineItems.value.find((l) => charging.canChangeLinePrice(l)) ?? null)
  const normalVisitCents = computed(() => {
    const line = visitLine.value
    return line ? (line.list_price_cents ?? line.price_cents * line.quantity) : (visitPriceCents.value ?? 0)
  })
  const specialVisitCents = computed(() => (visitLine.value?.list_price_cents != null ? visitLine.value.price_cents * visitLine.value.quantity : null))
  const canChangePrice = computed(
    () => can('billing_access') && !packageCoverage.value && (invoice.value ? !!visitLine.value && !visitMissing.value : (visitPriceCents.value ?? 0) > 0),
  )
  /** Saves a special price on the visit; true when it was saved. */
  async function saveVisitPrice(cents: number, reason: string | null): Promise<boolean> {
    if (!invoice.value) {
      // A visit still to come is raised only on a press (ensureInvoice); this is one.
      if (appointmentIsUpcoming.value) chargeAhead.value = true
      await charging.chargeVisit()
    }
    const line = visitLine.value
    if (!line) return false
    return charging.changeLinePrice(line, cents, reason)
  }
  async function restoreVisitPrice(): Promise<boolean> {
    const line = visitLine.value
    if (!line || line.list_price_cents == null) return false
    return charging.changeLinePrice(line, line.list_price_cents, null)
  }

  // Services and products charged with the visit, put on its receipt when it
  // is processed. The same one can be added twice (two pillows).
  const extraIds = ref<string[]>([])
  const extras = computed(() => extraIds.value.map((id) => services.value.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s))
  const extrasCents = computed(() => extras.value.reduce((n, s) => n + s.price_cents, 0))
  /** What paying in money takes: the visit and whatever was added to it. */
  const moneyCents = computed(() => dueCents.value + extrasCents.value)
  const canAddService = computed(() => can('payments_allocate') && services.value.length > 0)
  /** Adds a service to what is charged, which is then paid in money. */
  function addExtra(id: string) {
    if (!id) return
    extraIds.value = [...extraIds.value, id]
    pickCheckout('money')
  }
  function takeOffExtra(index: number) {
    extraIds.value = extraIds.value.filter((_, i) => i !== index)
  }
  const canTakeMoney = computed(() => can('payments_allocate') && moneyCents.value > 0)

  // Credit on account is spent first, and only the rest is charged by the
  // method -- as the web's quick checkout (components/calendar/VisitCheckout.vue)
  // and the Cobro tab's opening rows (utils/visitCharging openingPaymentRows).
  // It used to be a method of its own, offered only when it covered the whole
  // visit: a patient with a 50 € deposit at a 100 € first visit got no credit
  // option at all, and the sheet charged 100 € by card. Unticking it charges
  // it all by the method. Not offered ahead: see `ahead`.
  const useCredit = ref(true)
  const creditOffered = computed(() => !ahead.value && spendableCreditCents.value > 0 && moneyCents.value > 0)
  const creditCents = computed(() => (creditOffered.value && useCredit.value ? Math.min(spendableCreditCents.value, moneyCents.value) : 0))
  const restCents = computed(() => moneyCents.value - creditCents.value)

  // «Dividir el pago» (canvas CtDChVYB…, option A), as on the web's quick
  // checkout: what is left after credit split between methods -- 20 € cash,
  // the rest by card. Empty: not split, `checkoutMethod` takes it all. Split:
  // every part but the last is typed, the last is the rest
  // (utils/visitCharging splitPaymentCents).
  const splitParts = ref<SplitPart[]>([])
  const splitting = computed(() => splitParts.value.length > 1)
  const split = computed(() => splitPaymentCents(restCents.value, splitParts.value))
  const splitOk = computed(() => !splitting.value || !split.value.error)
  function addPart() {
    const parts = splitting.value ? splitParts.value : [{ method: checkoutMethod.value, amount: '' }]
    const taken = parts.map((p) => p.method)
    const next = paymentMethods.value.find((m) => !taken.includes(m.key))?.key ?? paymentMethods.value[0]?.key ?? 'cash'
    splitParts.value = [...parts, { method: next, amount: '' }]
  }
  function removePart(index: number) {
    const left = splitParts.value.filter((_, i) => i !== index)
    if (left.length > 1) {
      splitParts.value = left
      return
    }
    if (left[0]) checkoutMethod.value = left[0].method
    splitParts.value = []
  }

  // A visit that costs nothing and is not done yet. It is offered a checkout
  // only when the clinic has something to sell at it; a visit with no type
  // costs nothing too, and at a clinic with neither it stays "nothing to charge".
  const freeVisit = computed(() => dueCents.value === 0 && opts.appointment()?.status !== 'completed')
  const freeVisitHasOffer = computed(() => canAddService.value || (canSellBono.value && bonoTemplates.value.length > 0))
  const checkoutOffered = computed(
    () =>
      bonoAheadOffered.value ||
      (chargingReady.value &&
      !readOnlyCalendar.value &&
      (processing.value ||
        (can('billing_access') &&
          (opts.appointment()?.status === 'booked' || opts.appointment()?.status === 'completed') &&
          !packageCoverage.value &&
          // Paid, but only the booking deposit: the rest is still to charge.
          (invoice.value?.status !== 'paid' || depositRestCents.value > 0) &&
          invoice.value?.status !== 'void' &&
          !(ahead.value && !chargeAhead.value) &&
          (activePackages.value.length > 0 || (can('payments_allocate') && dueCents.value > 0) || (freeVisit.value && freeVisitHasOffer.value))))),
  )

  // Charging ahead, as the web's VisitCheckout: a visit still to come raises
  // nothing until the desk presses "Cobrar por adelantado", and then only in
  // money -- no bono session (drawn when they come), no bono sale (its first
  // session would be this visit), no credit spent (a cancellation gives money
  // back, not credit spends). Paid ahead, the visit stays booked until it
  // happens, and the checkout's button then closes it (finish).
  const ahead = computed(() => appointmentIsUpcoming.value && (!invoice.value || depositRestCents.value > 0))
  const aheadOffered = computed(
    () =>
      chargingReady.value &&
      !readOnlyCalendar.value &&
      ahead.value &&
      !chargeAhead.value &&
      opts.appointment()?.status === 'booked' &&
      can('billing_access') &&
      can('payments_allocate') &&
      !packageCoverage.value &&
      activePackages.value.length === 0 &&
      dueCents.value > 0,
  )
  // A visit to come for someone holding a bono (opts.bonoAhead): the bono is
  // shown chosen, and taking nothing for it now is a valid Procesar.
  const bonoAheadOffered = computed(
    () =>
      !!opts.bonoAhead &&
      chargingReady.value &&
      !readOnlyCalendar.value &&
      ahead.value &&
      opts.appointment()?.status === 'booked' &&
      can('billing_access') &&
      !packageCoverage.value &&
      activePackages.value.length > 0,
  )
  /** The bono is picked for a visit still to come: its session is drawn when they come. */
  const bonoWhenTheyCome = computed(() => ahead.value && !!checkoutPackage.value)
  function startChargeAhead() {
    chargeAhead.value = true
    pickCheckout('money')
  }
  const paidAhead = computed(
    () => chargingReady.value && !checkoutOffered.value && appointmentIsUpcoming.value && invoice.value?.status === 'paid' && depositRestCents.value === 0 && opts.appointment()?.status === 'booked',
  )
  const paidToClose = computed(
    () =>
      chargingReady.value &&
      !readOnlyCalendar.value &&
      !checkoutOffered.value &&
      !appointmentIsUpcoming.value &&
      opts.appointment()?.status === 'booked' &&
      invoice.value?.status === 'paid' &&
      depositRestCents.value === 0,
  )
  // A free visit with nothing picked at it: closing it is all that is left, as
  // the web's checkout does (components/calendar/VisitCheckout.vue freeToClose).
  const freeToClose = computed(
    () =>
      chargingReady.value &&
      !readOnlyCalendar.value &&
      checkoutOffered.value &&
      freeVisit.value &&
      !appointmentIsUpcoming.value &&
      opts.appointment()?.status === 'booked' &&
      !canProcess.value &&
      checkoutChoice.value === 'money' &&
      extraIds.value.length === 0,
  )
  const finishable = computed(() => paidToClose.value || freeToClose.value)
  const finishing = ref(false)
  async function finish(): Promise<boolean> {
    if (finishing.value || !finishable.value) return false
    finishing.value = true
    try {
      return await charging.finishVisit()
    } finally {
      finishing.value = false
    }
  }

  // 'money', 'sell', the id of the bono to draw from, or '' when nothing is
  // picked yet (two or more bonos: the desk picks).
  const checkoutChoice = ref('money')
  // Not one with no type, which costs 0 € only because nothing says its price.
  const freeByType = computed(() => !!opts.appointment()?.appointment_type_id && dueCents.value === 0)
  let checkoutChosen = false
  watch(
    [activePackages, chargingReady, freeByType],
    () => {
      // Not mid-press: paying takes what is due to zero, and the choice being
      // carried out must not change under it.
      if (!checkoutChosen && !processing.value) checkoutChoice.value = checkoutDefaultChoice(activePackages.value, freeByType.value)
    },
    { immediate: true },
  )
  function pickCheckout(value: string) {
    checkoutChosen = true
    checkoutChoice.value = value
    // Ahead with a bono: a method charges the visit ahead, the bono undoes it.
    if (bonoAheadOffered.value) chargeAhead.value = value === 'money'
    if (value === 'sell' && bonoTemplates.value.length === 0) void loadBonoTemplates()
  }
  /** Paying in money with a given method: the sheet lists each method as its own choice. */
  function pickMethod(method: string) {
    pickCheckout('money')
    checkoutMethod.value = method
    // A method tile is the whole amount by that method: no longer split.
    splitParts.value = []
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
    sellMethod.value = checkoutMethod.value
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
    if (checkoutChoice.value === 'sell') return !ahead.value && !!sellTemplate.value && !sellSpecialInvalid.value
    if (checkoutPackage.value) return true
    return canTakeMoney.value && splitOk.value
  })
  /** How it is paid, in a few words for a button: "con bono", "45,00 €". */
  const summary = computed(() => {
    if (checkoutPackage.value) return t('with the bono', 'con bono')
    if (checkoutChoice.value === 'sell') return sellTemplate.value ? t(`by selling ${sellTemplate.value.name}`, `vendiendo ${sellTemplate.value.name}`) : ''
    if (checkoutChoice.value === '') return ''
    // Split: each part and its method, "20,00 € en efectivo + 30,00 € en tarjeta".
    if (splitting.value) {
      const name = (key: string) => (paymentMethods.value.find((m) => m.key === key)?.name ?? key).toLowerCase()
      return [
        ...(creditCents.value > 0 ? [t(`${formatMoney(creditCents.value)} from credit`, `${formatMoney(creditCents.value)} del saldo`)] : []),
        ...split.value.rows.map((r) => t(`${formatMoney(r.cents)} by ${name(r.method)}`, `${formatMoney(r.cents)} en ${name(r.method)}`)),
      ].join(' + ')
    }
    // The method is the one ticked in the list just above; the button says the amount.
    if (creditCents.value > 0 && restCents.value === 0) return t(`${formatMoney(creditCents.value)} from credit`, `${formatMoney(creditCents.value)} con saldo a favor`)
    if (creditCents.value > 0) {
      const methodName = (paymentMethods.value.find((m) => m.key === checkoutMethod.value)?.name ?? checkoutMethod.value).toLowerCase()
      return t(
        `${formatMoney(creditCents.value)} from credit + ${formatMoney(restCents.value)} by ${methodName}`,
        `${formatMoney(creditCents.value)} del saldo + ${formatMoney(restCents.value)} en ${methodName}`,
      )
    }
    return formatMoney(moneyCents.value)
  })
  const checkoutLabel = computed(() => {
    if (saving.value || processing.value) return t('Processing…', 'Procesando…')
    if (bonoWhenTheyCome.value) return t('Process', 'Procesar')
    if (checkoutPackage.value) return t(`Process · 1 session of ${checkoutPackage.value.package_name}`, `Procesar · 1 sesión de ${checkoutPackage.value.package_name}`)
    if (checkoutChoice.value === '') return t('Process · choose a bono', 'Procesar · elige un bono')
    if (checkoutChoice.value === 'sell') {
      return sellTemplate.value
        ? t(`Process · sell ${sellTemplate.value.name}, use 1 session`, `Procesar · vender ${sellTemplate.value.name} y usar 1 sesión`)
        : t('Process · choose a bono', 'Procesar · elige un bono')
    }
    if (moneyCents.value === 0) return t('Process · add a service', 'Procesar · añade un servicio')
    if (!splitOk.value) return t('Process · check the amounts', 'Procesar · revisa los importes')
    if (creditCents.value > 0 && restCents.value === 0) return t(`Process · ${formatMoney(creditCents.value)} from credit`, `Procesar · ${formatMoney(creditCents.value)} del saldo`)
    if (creditCents.value > 0) return t(`Process · ${formatMoney(creditCents.value)} credit, charge ${formatMoney(restCents.value)}`, `Procesar · ${formatMoney(creditCents.value)} de saldo, cobrar ${formatMoney(restCents.value)}`)
    return t(`Process · charge ${formatMoney(moneyCents.value)}`, `Procesar · cobrar ${formatMoney(moneyCents.value)}`)
  })

  /** Does what is chosen. True when it went through. */
  // As the web's VisitCheckout: a clinic with collaborators can charge the
  // visit apart and leave the bono whole; and the proof of the payment.
  const store = useAccountStore()
  const sellUsesSession = ref(true)
  const apartOffered = computed(() => store.collaborators.enabled && canTakeMoney.value)
  const sellApart = computed(() => apartOffered.value && !sellUsesSession.value)
  watch(sellId, (id) => { if (!id) sellUsesSession.value = true })
  const receipt = useCheckoutReceipt({
    patientId: () => opts.appointment()?.patient_id,
    methods: () => {
      if (checkoutChoice.value === 'sell') return sellTemplate.value && (sellAmountCents.value > 0 || sellApart.value) ? [sellMethod.value] : []
      if (checkoutChoice.value !== 'money') return []
      return splitting.value ? split.value.rows.filter((r) => r.cents > 0).map((r) => r.method) : restCents.value > 0 ? [checkoutMethod.value] : []
    },
  })
  async function processCheckout(): Promise<boolean> {
    if (saving.value || processing.value || !canProcess.value) return false
    if (!(await receipt.before())) return false
    const ok = await chargeChosen()
    await receipt.after()
    return ok
  }
  // The visit in money, then the bono, whole. In that order: money taken for
  // the bono first would sit on the balance and be spent on the visit.
  async function chargeApart(): Promise<boolean> {
    const sale = { packageId: sellTemplate.value!.id, installments: 1, amountCents: sellAmountCents.value, priceCents: sellSpecialCents.value, method: sellMethod.value }
    checkoutMethod.value = sellMethod.value
    splitParts.value = []
    if (!(await chargeMoney())) return false
    const sold = await charging.sellNextBono(sale)
    if (sold) sellId.value = ''
    else error.value = t(`The visit is charged, but the bono was not sold: sell it from the patient's record. ${error.value}`, `La visita está cobrada, pero el bono no se ha vendido: véndelo desde la ficha del paciente. ${error.value}`)
    return !!sold && !error.value
  }
  async function chargeChosen(): Promise<boolean> {
    if (saving.value || processing.value) return false
    // Nothing picked: without this the press fell through to charging in money.
    if (!canProcess.value) return false
    // Held on screen until both writes are in: charging in money raises the
    // receipt and then pays it, with a reload between that is not "done".
    processing.value = true
    try {
      if (checkoutChoice.value === 'sell') {
        if (!sellTemplate.value) return false
        if (sellApart.value) return await chargeApart()
        const sold = await charging.sellBonoForVisit({ packageId: sellTemplate.value.id, installments: 1, amountCents: sellAmountCents.value, priceCents: sellSpecialCents.value, method: sellMethod.value })
        // Sold but its session not taken (the payment failed): the next press
        // takes the new bono's session, not a second sale.
        if (sold && activePackages.value.some((p) => p.id === sold)) checkoutChoice.value = sold
        if (sold) sellId.value = ''
        return !!sold && !error.value
      }
      // Its session is drawn when they come, not ahead of it.
      if (bonoWhenTheyCome.value) return true
      if (checkoutPackage.value) {
        await charging.usePackageSession(checkoutPackage.value)
        return !error.value
      }
      return await chargeMoney()
    } finally {
      processing.value = false
    }
  }
  async function chargeMoney(): Promise<boolean> {
      // Raise the receipt if the visit has none, put the services picked on
      // it, then pay what is due. A free visit's receipt is raised settled
      // (and the visit completed); the services make it owed again until the
      // payment lands -- the order the web's Cobro tab already follows.
      if (!invoice.value || visitMissing.value) await charging.chargeVisit()
      if (!invoice.value) return false
      while (extraIds.value.length > 0) {
        if (!(await charging.addService(extraIds.value[0]!))) return false
        extraIds.value = extraIds.value.slice(1)
      }
      if (balanceDueCents.value <= 0) return !error.value
      // Credit first, the rest by the method: from what the receipt now says
      // is due, so a service just added is charged too.
      const fromCreditCents = creditOffered.value && useCredit.value ? spendableCreditCents.value : 0
      let rows = openingPaymentRows(balanceDueCents.value, fromCreditCents, checkoutMethod.value)
      if (splitting.value) {
        // The parts as typed, the last taking what the receipt now says is
        // left after credit -- a service just added included.
        const credit = rows.filter((r) => r.method === 'credit')
        const parts = splitPaymentCents(balanceDueCents.value - credit.reduce((n, r) => n + r.cents, 0), splitParts.value)
        if (parts.error) {
          error.value = parts.error === 'over' ? t('The parts add up to more than is due.', 'Las partes suman más de lo que se debe.') : t('One of the amounts is not an amount.', 'Uno de los importes no es un importe.')
          return false
        }
        rows = [...credit, ...parts.rows]
      }
      paymentRows.value = rows.map((r) => ({ method: r.method, amount: (r.cents / 100).toFixed(2) }))
      await charging.recordPayment()
      if (!error.value) splitParts.value = []
      return !error.value
  }

  /**
   * Tap to Pay (useTapToPay): everything processCheckout does before the
   * money -- the receipt raised, the extras put on it, credit on account
   * spent first -- and then the receipt the card is to pay. 'settled' when
   * credit covered it all; null when nothing can be charged (see `error`).
   * The card itself is recorded by the server, then charging.finishCardTaken()
   * completes the visit as recordPayment would.
   */
  async function prepareCardCharge(): Promise<string | 'settled' | null> {
    if (saving.value || processing.value) return null
    if (checkoutChoice.value !== 'money' || splitting.value || !canProcess.value) return null
    processing.value = true
    try {
      if (!invoice.value || visitMissing.value) await charging.chargeVisit()
      if (!invoice.value) return null
      while (extraIds.value.length > 0) {
        if (!(await charging.addService(extraIds.value[0]!))) return null
        extraIds.value = extraIds.value.slice(1)
      }
      if (balanceDueCents.value <= 0) return error.value ? null : 'settled'
      const fromCreditCents = creditOffered.value && useCredit.value ? spendableCreditCents.value : 0
      const creditRows = openingPaymentRows(balanceDueCents.value, fromCreditCents, checkoutMethod.value).filter((r) => r.method === 'credit')
      if (creditRows.length > 0) {
        paymentRows.value = creditRows.map((r) => ({ method: r.method, amount: (r.cents / 100).toFixed(2) }))
        await charging.recordPayment()
        if (error.value) return null
      }
      return balanceDueCents.value > 0 ? invoice.value.id : 'settled'
    } finally {
      processing.value = false
    }
  }

  // What this visit still owes in money, for a payment added to it afterwards
  // (useAddPayment), as the web's VisitCheckout: nothing while it is still to
  // come, or when it is a bono that would pay it.
  const unpaidCents = computed(() => {
    const status = opts.appointment()?.status
    if (!chargingReady.value || packageCoverage.value || appointmentIsUpcoming.value || (status !== 'booked' && status !== 'completed')) return 0
    if (invoice.value ? invoice.value.status === 'void' : activePackages.value.length > 0) return 0
    return dueCents.value
  })
  const sessionTaken = computed(() => visitSessionTaken(packageCoverage.value, activePackages.value))

  return {
    ...charging,
    unpaidCents,
    sessionTaken,
    readOnlyCalendar,
    billingOpen,
    visitPriceCents,
    openBilling,
    refreshTiming,
    chargingReady,
    bonoRateLabel,
    processing,
    prepareCardCharge,
    checkoutMethod,
    dueCents,
    visitLine,
    normalVisitCents,
    specialVisitCents,
    canChangePrice,
    saveVisitPrice,
    restoreVisitPrice,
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
    splitOk,
    addPart,
    removePart,
    checkoutOffered,
    ahead,
    aheadOffered,
    bonoAheadOffered,
    bonoWhenTheyCome,
    startChargeAhead,
    paidAhead,
    finishable,
    finishing,
    finish,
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
    sellUsesSession,
    apartOffered,
    receipt,
    processCheckout,
  }
}
