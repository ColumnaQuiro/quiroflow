<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { bonoPaidLine } from '~/utils/moneyCorrections'
import { bonoUsable } from '~/utils/bonoExpiry'
import { SCHEDULE_TONE, scheduleIntervalLabel, scheduleStatusLabel } from '~/utils/paymentSchedules'
import { bonoVisitChargeCents } from '~/utils/visitCharging'
import type { SendChannel } from '~/utils/sendRoutes'
import type { ChargeView } from '~/types/chargeSheet'

const props = defineProps<{ patientId: string; openPaymentTrigger?: boolean; refundInvoiceId?: string | null; contactBlocked?: boolean }>()
const emit = defineEmits<{ paymentTriggerConsumed: [] }>()

const t = useT()
const store = useAccountStore()
const supabase = useSupabaseClient()
const { preference: lang } = useLang()
// The data, the rules and the writes: shared with the app's Pagos tab.
const {
  canManagePackages,
  canTakePayments,
  facturas,
  addresseeById,
  facturaPatient,
  loadFacturas,
  facturaAnnulQuestion,
  refundFactura,
  onFacturasChanged,
  hasProducts,
  loadHasProducts,
  onMoneyAdded,
  owedOnReceipt,
  removingCard,
  pendingAsk,
  askBusy,
  answerAsk,
  createCardLink,
  removeCard,
  autopayFormFor,
  invoices,
  lineItemDescriptions,
  ledgerPayments,
  ledgerCredits,
  ledgerPackageSessions,
  lineItemBonoIds,
  ledgerSharedBonoDraws,
  ledgerLoading,
  ledgerError,
  packagesLoading,
  membershipsLoading,
  purchases,
  patientMemberships,
  loadAll,
  gocardlessConnected,
  mandates,
  scheduleProviders,
  pendingDdLink,
  gocardlessPaymentRefs,
  gocardlessPaymentIds,
  directDebitNextCharge,
  loadDirectDebit,
  usableMandate,
  mandateLabel,
  canSendDirectDebitLink,
  onLedgerCreditsChanged,
  deleteInvoice,
  changePaymentMethod,
  correctingAmount,
  correctingAmountBusy,
  openCorrectAmount,
  correctPaymentAmount,
  changePaymentDate,
  deletePayment,
  writeOffInvoice,
  refundingBono,
  bonoRefundPaymentIds,
  openBonoRefundForPayment,
  onBonoRefund,
  createRefund,
  hasCard,
  unpaidInvoices,
  committedBonoCents,
  availableCents,
  paidAheadCents,
  scheduleForPackage,
  scheduleForMembership,
  chargesForSchedule,
  onAutopayStarted,
  cancelAutopay,
  packageOwedCents,
  packageDueCents,
  packagePosition,
  packageInstallmentLine,
  collectOnPackageId,
  collectOnPackage,
  onBonoCollected,
  openLinkPaymentId,
  candidatePaymentsFor,
  linkedPaymentsFor,
  loggingSessionFor,
  unloggedVisits,
  coveredVisits,
  bookedToday,
  unpaidVisits,
  loadingUnlogged,
  logDialogFor,
  openLogSession,
  onLogSessionConfirm,
  voidingBono,
  onBonoVoided,
  moneyWords,
  bonoMoney,
  giftingBono,
  onBonoGifted,
  swappingBono,
  onBonoSwapped,
  bonoMenu,
  bonoToday,
  expiringBono,
  bonoDate,
  bonoExpired,
  bonoExpiryNote,
  onBonoExpiryChanged,
  openSharesPackageId,
  shareCounts,
  onMembershipActivated,
  setMembershipStatus,
  paymentsFor,
  logPayment,
  owedReceipts,
  unallocatedCents,
  cardLabel,
  cardExpiry,
  creditAppliedNote,
  can,
  formatShortDate,
  formatShortDateYear,
  outstandingCents,
  creditLedgerCents,
  spendableCreditCents,
  lifetimeCents,
  ensurePaymentMethodsLoaded,
  packageTemplates,
  showToast,
} = usePatientBilling(props)

// Cobrar (PatientsChargeSheet): the one way in for money. It opens on what is
// owed -- `target` is a ledger row's Collect, that receipt and what is still
// open on it -- or straight on one of its other forms («Sell bono» in the
// Bonos section, «How they pay» from the saved card). The key remounts it, so
// opening it again starts over.
const chargeOpen = ref(false)
const chargeView = ref<ChargeView>('start')
const chargeTarget = ref<{ invoiceId: string; amountCents: number } | null>(null)
const chargeKey = ref(0)
function openCharge(view: ChargeView = 'start', target?: { invoiceId: string; amountCents: number }) {
  chargeTarget.value = target ?? null
  chargeView.value = view
  chargeKey.value++
  chargeOpen.value = true
}
async function onPaymentTaken(keepOpen: boolean) {
  if (!keepOpen) {
    chargeOpen.value = false
    showToast(t('Payment recorded', 'Pago registrado'))
  }
  await Promise.all([loadAll(), loadFacturas()]) // its factura too, for «Corregir importe»
}
function onLinkSent(channel: SendChannel) {
  chargeOpen.value = false
  showToast(sentByChannel(channel, t))
}
// The credit panel (PatientsCreditPanel) took money on account or put credit
// towards a receipt. A credit row that failed keeps it open with its message;
// the money did arrive, so its factura is issued either way.
async function onCreditAdded(keepOpen: boolean) {
  if (!keepOpen) chargeOpen.value = false
  await Promise.all([loadAll(), loadFacturas()])
}
async function onBonoSold() {
  chargeOpen.value = false
  await onMoneyAdded()
}
const receiptDates = computed(() => Object.fromEntries(owedReceipts.value.map((r) => [r.id, r.at])))
// Only a clinic that takes cards online can be paid through a link.
const takesCards = ref(false)
async function loadTakesCards() {
  const { data } = await supabase.from('accounts').select('stripe_publishable_key').eq('id', store.accountId!).maybeSingle()
  takesCards.value = !!data?.stripe_publishable_key
}

const canCharge = computed(() => canTakePayments.value || canManagePackages.value || (takesCards.value && owedReceipts.value.some((r) => r.leftCents >= 50)))
// It says what it does for whoever may only do one part of it.
const chargeLabel = computed(() => (canTakePayments.value ? t('Take payment', 'Cobrar') : canManagePackages.value ? t('Sell bono', 'Vender bono') : t('Send payment link', 'Enviar enlace de pago')))

// -- The band: what they owe, what they have with us, their card ------------
const owedLine = computed(() => {
  if (outstandingCents.value <= 0) return t('Nothing outstanding.', 'Nada pendiente.')
  const [first, ...rest] = owedReceipts.value
  if (!first) return ''
  const more = rest.length ? ` ${t(`and ${rest.length} more`, `y ${rest.length} más`)}` : ''
  return `${first.number} · ${formatShortDate(first.at)}${more}`
})
// Sessions first, because that is what the desk is asked; money when there
// are none. The other figures wait in the (i): they are asked once a month.
const usableBonos = computed(() => purchases.value.filter((p) => bonoUsable(p, bonoToday) && p.sessions_total > p.sessions_used))
const sessionsLeft = computed(() => usableBonos.value.reduce((sum, p) => sum + p.sessions_total - p.sessions_used, 0))
const accountFigure = computed(() => (sessionsLeft.value ? (sessionsLeft.value === 1 ? t('1 session', '1 sesión') : t(`${sessionsLeft.value} sessions`, `${sessionsLeft.value} sesiones`)) : formatMoney(availableCents.value)))
const accountLine = computed(() => {
  const parts: string[] = []
  if (sessionsLeft.value) parts.push(usableBonos.value.length === 1 ? usableBonos.value[0].package_name : t(`${usableBonos.value.length} bonos`, `${usableBonos.value.length} bonos`))
  if (creditLedgerCents.value > 0) parts.push(t(`${formatMoney(creditLedgerCents.value)} credit`, `${formatMoney(creditLedgerCents.value)} de crédito`))
  if (!parts.length && paidAheadCents.value <= 0) parts.push(availableCents.value > 0 ? t('Available', 'Disponible') : t('Nothing on account.', 'Nada en cuenta.'))
  return parts.join(' · ')
})
const accountNote = computed(() =>
  [
    `${t('Available', 'Disponible')}: ${formatMoney(availableCents.value)}`,
    `${t('In bonos', 'En bonos')}: ${formatMoney(committedBonoCents.value)}`,
    `${t('Credit', 'Crédito')}: ${formatMoney(creditLedgerCents.value)}`,
    creditAppliedNote.value,
  ].filter(Boolean).join(' · '),
)
const cardLine = computed(() =>
  hasCard.value || mandates.value.length
    ? t('Card and direct debit', 'Tarjeta y domiciliación')
    : canSendDirectDebitLink.value
      ? t('Ask them to save a card or set up a direct debit', 'Pedirle que guarde una tarjeta o domicilie el pago')
      : t('Ask them to save a card', 'Pedirle que guarde una tarjeta'),
)

const showCardModal = ref(false)
const copyingCardLink = ref(false)
async function copyCardLink() {
  copyingCardLink.value = true
  try {
    await navigator.clipboard.writeText(await createCardLink())
    showToast(t('Card link copied. Send it to the patient.', 'Enlace de tarjeta copiado. Envíaselo al paciente.'))
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('The card link could not be created. Try again.', 'No se pudo crear el enlace de tarjeta. Inténtalo de nuevo.'), 'error')
  } finally {
    copyingCardLink.value = false
  }
}
onMounted(async () => {
  loadAll()
  loadFacturas()
  loadHasProducts()
  loadTakesCards()
  maybeOpenPaymentFromTrigger()
  // The clinic's own payment methods, which the bono panels list.
  await ensurePaymentMethodsLoaded()
})
// The sidebar's "Charge" button sets this to open Cobrar straight away -- both when it just switched the parent onto this tab
// (this component mounts fresh, handled above) and when this tab was
// already active (no remount, so the prop's own change is what fires this).
function maybeOpenPaymentFromTrigger() {
  if (!props.openPaymentTrigger) return
  if (canTakePayments.value) openCharge()
  emit('paymentTriggerConsumed')
}
watch(() => props.openPaymentTrigger, maybeOpenPaymentFromTrigger)

// Autopay's status and period in words, and its pill's tone: utils/paymentSchedules.
const statusTone: Record<string, 'success' | 'danger' | 'warning' | 'neutral'> = {
  paid: 'success',
  unpaid: 'danger',
  void: 'neutral',
  failed: 'danger',
  active: 'success',
  paused: 'warning',
  cancelled: 'neutral',
}

// Only the ledger and the documents swap; bonos and memberships stay above
// both, so the ledger has the full width without demoting what staff use daily.
const subTab = ref<'ledger' | 'documents'>('ledger')
const movementTools = ref<HTMLElement | null>(null)

const H3 = 'text-[15px] font-medium text-ink-900'
</script>

<template>
  <div class="space-y-8">
    <!-- What they owe, what they have with us, and the card when there is one:
    one line, and one button that does everything that brings money in. -->
    <div class="flex flex-wrap items-center gap-x-8 gap-y-4 border-y border-line-divider py-4" data-cy="money-band">
      <section aria-labelledby="money-owed" class="min-w-0">
        <h3 id="money-owed" class="text-[13px] font-normal text-ink-muted2">{{ t('Owed now', 'Debe ahora') }}</h3>
        <p class="mt-0.5 text-[24px] font-semibold leading-tight tabular-nums" :class="outstandingCents > 0 ? 'text-danger-text' : 'text-ink-900'">{{ formatMoney(outstandingCents) }}</p>
        <p class="mt-1 text-[13px] text-ink-muted2" :data-cy="outstandingCents > 0 ? 'owed-receipt' : undefined">{{ owedLine }}</p>
        <p v-if="outstandingCents > 0 && unallocatedCents > 0" class="text-[13px] text-ink-muted2" data-cy="owed-unallocated">{{ t('Paid without a receipt to settle', 'Pagado sin recibo asignado') }}: <span class="tabular-nums">−{{ formatMoney(unallocatedCents) }}</span></p>
      </section>
      <section aria-labelledby="money-account" class="min-w-0 border-line-divider sm:border-l sm:pl-8">
        <h3 id="money-account" class="flex items-center gap-0.5 text-[13px] font-normal text-ink-muted2">{{ t('On account', 'En cuenta') }}<UiInfoTip class="-my-1" :text="accountNote" data-cy="money-account-figures" /></h3>
        <p class="mt-0.5 text-[24px] font-semibold leading-tight tabular-nums text-ink-900">{{ accountFigure }}</p>
        <p class="mt-1 truncate text-[13px] text-ink-muted2">
          {{ accountLine }}<span v-if="paidAheadCents > 0" data-cy="money-paid-ahead">{{ accountLine ? ' · ' : '' }}{{ t('Paid ahead', 'Pagado por adelantado') }} <span class="tabular-nums">{{ formatMoney(paidAheadCents) }}</span></span>
        </p>
      </section>
      <section v-if="hasCard || usableMandate || !canCharge" aria-labelledby="money-how" class="min-w-0 border-line-divider sm:border-l sm:pl-8">
        <h3 id="money-how" class="text-[13px] font-normal text-ink-muted2">{{ hasCard || !usableMandate ? t('Card', 'Tarjeta') : t('Direct debit', 'Domiciliación') }}</h3>
        <button type="button" class="mt-1 block max-w-full text-left outline-none focus-visible:shadow-focus" data-cy="money-how-open" @click="openCharge('card')">
          <span class="block truncate text-[15px] leading-tight tabular-nums text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700">{{ hasCard ? cardLabel ?? t('Card on file', 'Tarjeta registrada') : usableMandate ? mandateLabel : t('No card on file', 'Sin tarjeta') }}</span>
          <span v-if="hasCard && cardExpiry" class="mt-1 block text-[13px] text-ink-muted2">{{ t('Expires', 'Caduca') }} <span class="tabular-nums">{{ cardExpiry }}</span></span>
        </button>
      </section>
      <UiBtn v-if="canCharge" variant="primary" size="lg" class="w-full sm:ml-auto sm:w-auto" data-cy="charge-open" @click="openCharge()">{{ chargeLabel }}</UiBtn>
    </div>

    <!-- Insurers, mutuas and companies this patient is covered by, and what
    they owe for the patient's visits. Never part of "Owed now" above. -->
    <PatientsThirdPartiesCard :patient-id="patientId" />

    <!-- Bonos and memberships first, then the ledger.

    These two are what the front desk reaches for at the counter -- how many
    sessions are left, is the membership still active -- and they sat under a
    ledger that grows a row per visit, so answering "how many left?" meant
    scrolling past a year of history every time. The ledger is the thing you
    go looking for; these are the things you glance at.

    They stay outside the sub-nav below because they belong to both halves of
    it: a bono is as relevant next to the receipts as it is next to the
    ledger. -->
    <div class="space-y-8">
      <!-- Packages / bonos -- always on screen, above the ledger. -->
      <section aria-labelledby="money-bonos">
        <div class="flex items-center justify-between gap-3">
          <h3 id="money-bonos" :class="H3">{{ t('Bonos', 'Bonos') }}</h3>
          <UiBtn v-if="canManagePackages && !packagesLoading" variant="link" tone="ink" class="underline decoration-line-control underline-offset-[3px]" data-cy="bonos-sell" @click="openCharge('bono')">{{ t('Sell bono', 'Vender bono') }}</UiBtn>
        </div>
        <div v-if="packagesLoading" class="mt-3 space-y-3">
          <div v-for="i in 2" :key="i" class="rounded-ctl border border-line-divider p-3.5">
            <div class="flex items-center justify-between gap-2">
              <UiSkeleton class="h-3.5 w-32 rounded" />
              <UiSkeleton class="h-3 w-20 rounded" />
            </div>
            <UiSkeleton class="mt-2.5 h-[6px] w-full rounded-full" />
            <UiSkeleton class="mt-2 h-3 w-40 rounded" />
            <div class="mt-3 flex gap-1.5 border-t border-line-divider pt-3">
              <UiSkeleton class="h-[26px] w-24 rounded-ctl" />
              <UiSkeleton class="h-[26px] w-24 rounded-ctl" />
            </div>
          </div>
        </div>
        <template v-else>
        <div class="mt-3">
          <!-- data-cy so the specs can scope to one bono's card by name;
               everything in here is styling classes otherwise. -->
          <div v-for="p in purchases" :key="p.id" data-cy="bono-card" class="border-t border-line-divider py-3.5 last:pb-0">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[14px] leading-normal text-ink-900">{{ p.package_name }}</p>
                <!-- One line on where it stands, in words: gone, closed, whose
                it is, what is owed, or when and how it was paid. -->
                <p class="text-[12.5px] leading-normal text-ink-muted" data-cy="bono-status" :title="p.gift_reason || undefined">
                  <span v-if="bonoExpired(p)" data-cy="bono-expired"><span data-cy="bono-expired-line">{{ t(`Expired on ${bonoDate(p.expires_at!)}`, `Caducado el ${bonoDate(p.expires_at!)}`) }}<template v-if="p.sessions_used < p.sessions_total"> &middot; {{ t(`${p.sessions_total - p.sessions_used} unused`, `${p.sessions_total - p.sessions_used} sin usar`) }}</template></span></span>
                  <template v-else-if="p.is_closed">{{ t('Closed', 'Cerrado') }}</template>
                  <template v-else-if="p.shared">{{ p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido') }}</template>
                  <template v-else-if="packageOwedCents(p) > 0">
                    <template v-if="packageDueCents(p) > 0"><span class="text-danger-text" data-cy="bono-owed">{{ formatMoney(packageDueCents(p)) }} {{ t('owed', 'pendiente') }}</span> &middot; </template>
                    <!-- Sold in plazos, the ones paid so far, the next not due yet. -->
                    <template v-else><span data-cy="bono-up-to-date">{{ t('Up to date', 'Al corriente') }}</span> &middot; </template>
                    {{ formatMoney(p.price_cents - packageOwedCents(p)) }} {{ t('paid of', 'pagado de') }} {{ formatMoney(p.price_cents) }}
                  </template>
                  <span v-else data-cy="bono-paid">{{ bonoPaidLine(p, bonoMoney(p), moneyWords) }}</span>
                  <template v-if="!p.shared && packageInstallmentLine(p)"> &middot; <span data-cy="bono-installments">{{ packageInstallmentLine(p) }}</span></template>
                  <template v-if="bonoExpiryNote(p)"> &middot; <span data-cy="bono-expiry-note" :class="bonoExpiryNote(p)!.soon ? 'text-warning-text' : ''">{{ bonoExpiryNote(p)!.text }}</span></template>
                </p>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <div class="text-right">
                  <p v-if="!p.shared" class="text-[14px] leading-normal tabular-nums text-ink-900" data-cy="bono-price">{{ formatMoney(p.price_cents) }}</p>
                  <p v-if="!bonoExpired(p)" class="text-[12.5px] leading-normal text-ink-muted">{{ p.sessions_total - p.sessions_used }} {{ t('of', 'de') }} {{ p.sessions_total }} {{ t('sessions left', 'sesiones restantes') }}</p>
                </div>
                <UiMenu v-if="bonoMenu(p).length" :name="p.package_name" :items="bonoMenu(p)" cy="bono-menu" />
              </div>
            </div>

            <div class="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-line-divider">
              <div class="h-full rounded-full" :class="bonoExpired(p) ? 'bg-ink-faint3' : 'bg-ink-900'" :style="{ width: `${Math.min(100, Math.round((p.sessions_used / p.sessions_total) * 100))}%` }" />
            </div>

            <!-- Money still to come in is the one thing not left in the menu. -->
            <UiBtn v-if="!p.shared && canTakePayments && packageOwedCents(p) > 0" size="sm" class="mt-3" data-cy="bono-collect" @click="collectOnPackage(p)">{{ t('Take payment', 'Cobrar') }}</UiBtn>

            <!-- A visit that happened and that nothing paid for is the thing
            that goes unnoticed: one patient's 15 Sep visit sat with no
            session and no receipt for nine days. Said here, on the card the
            fix starts from, rather than left for someone to go looking. -->
            <p
              v-if="unpaidVisits.length > 0 && bonoUsable(p, bonoToday)"
              data-cy="bono-unlogged-visits"
              class="mt-2.5 rounded-ctl bg-warning-bg px-2.5 py-2 text-[12px] text-warning-text"
            >
              {{
                unpaidVisits.length === 1
                  ? t(`1 visit has no session or payment: ${formatShortDate(unpaidVisits[0].starts_at)}.`, `1 visita no tiene sesión ni pago: ${formatShortDate(unpaidVisits[0].starts_at)}.`)
                  : t(`${unpaidVisits.length} visits have no session or payment.`, `${unpaidVisits.length} visitas no tienen sesión ni pago.`)
              }}
              <UiBtn v-if="canManagePackages" variant="link" tone="inherit" class="ml-1" @click="openLogSession(p)">{{ t('Log it', 'Registrarla') }}</UiBtn>
            </p>

            <PatientsBonoSharesPanel v-if="openSharesPackageId === p.id" :package-id="p.id" :patient-id="patientId" @count="shareCounts[p.id] = $event" />

            <PatientsBonoCollectPanel
              v-if="collectOnPackageId === p.id"
              :patient-id="patientId"
              :purchase="p"
              :owed-cents="packageOwedCents(p)"
              :position="packagePosition(p)"
              :spendable-credit-cents="spendableCreditCents"
              :credit-ledger-cents="creditLedgerCents"
              @recorded="onBonoCollected"
            />

            <PatientsBonoLinkPaymentPanel
              v-if="openLinkPaymentId === p.id"
              :patient-id="patientId"
              :purchase="p"
              :linked="linkedPaymentsFor(p)"
              :candidates="candidatePaymentsFor(p)"
              :invoices="invoices"
              :credit-ledger-cents="creditLedgerCents"
              @changed="loadAll"
            />

            <!-- Autopay charges the CURRENT patient's own card to pay off
            this purchase -- meaningless from a beneficiary's view of a bono
            they didn't buy, so the whole block (including the "add a card"
            prompt) is owner-only, same as the button row above. -->
            <template v-if="!p.shared && (packageOwedCents(p) > 0 || scheduleForPackage(p.id))">
            <div v-if="scheduleForPackage(p.id)" class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="flex items-center gap-1.5 text-[11.5px] text-ink-600">
                {{ t('Autopay', 'Pago automático') }} <UiPill :tone="SCHEDULE_TONE[scheduleForPackage(p.id)!.status] ?? 'neutral'">{{ scheduleStatusLabel(scheduleForPackage(p.id)!.status, t) }}</UiPill>
                {{ scheduleForPackage(p.id)!.installments_paid }}/{{ scheduleForPackage(p.id)!.installments_total }}
              </span>
              <UiBtn v-if="scheduleForPackage(p.id)!.status === 'active'" size="sm" variant="ghost" class="hover:text-danger-text" @click="cancelAutopay(scheduleForPackage(p.id)!.id)">
                {{ t('Cancel', 'Cancelar') }}
              </UiBtn>
            </div>
            <div v-else-if="hasCard" class="mt-2.5">
              <UiBtn v-if="autopayFormFor !== p.id" size="sm" variant="ghost" @click="autopayFormFor = p.id">
                {{ t('Set up autopay', 'Configurar pago automático') }}
              </UiBtn>
              <PatientsBonoAutopayForm v-else :patient-id="patientId" :purchase="p" :owed-cents="packageOwedCents(p)" @started="onAutopayStarted" @cancel="autopayFormFor = null" />
            </div>
            <div v-else class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="text-[11.5px] text-ink-muted2">{{ t('No card on file. Add one to put the rest on autopay.', 'No hay tarjeta guardada. Añade una para pasar el resto a pago automático.') }}</span>
              <UiBtn size="sm" variant="secondary" @click="showCardModal = true">{{ t('Add card', 'Añadir tarjeta') }}</UiBtn>
            </div>
            </template>
          </div>
          <!-- Without either permission the database returns no bonos at all,
          so "none purchased" would be a claim about the patient that is
          really a fact about the role. -->
          <p v-if="purchases.length === 0" class="border-t border-line-divider pt-3 text-[13px] text-ink-muted2" data-cy="packages-empty">
            {{ canManagePackages ? t('No bonos bought yet.', 'Aún no ha comprado ningún bono.') : t('Your role does not include selling or editing bonos.', 'Tu rol no incluye vender ni editar bonos.') }}
          </p>
        </div>
        </template>
      </section>

      <!-- Memberships -->
      <section aria-labelledby="money-memberships">
        <h3 id="money-memberships" :class="H3">{{ t('Memberships', 'Membresías') }}</h3>
        <div v-if="membershipsLoading" class="mt-3 space-y-3">
          <div v-for="i in 2" :key="i" class="rounded-ctl border border-line-divider p-3">
            <div class="flex items-center justify-between gap-2">
              <UiSkeleton class="h-3.5 w-32 rounded" />
              <UiSkeleton class="h-4 w-14 rounded-pill" />
            </div>
            <UiSkeleton class="mt-2 h-3 w-44 rounded" />
          </div>
        </div>
        <template v-else>
        <div v-if="patientMemberships.length === 0" class="mt-3 border-t border-line-divider pt-3 text-[13px] text-ink-muted2">
          {{ t('No active memberships for this patient.', 'Este paciente no tiene membresías activas.') }}
        </div>
        <div v-else class="mt-3">
          <div v-for="m in patientMemberships" :key="m.id" class="border-t border-line-divider py-3.5">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div class="flex min-w-0 items-center gap-2">
                <p class="truncate text-[13.5px] font-normal text-ink-800">{{ m.membership_name }}</p>
                <UiPill :tone="statusTone[m.status] ?? 'neutral'">{{ m.status }}</UiPill>
              </div>
              <p class="shrink-0 text-[11.5px] text-ink-muted2">
                <span class="font-normal text-ink-700">{{ formatMoney(m.price_cents) }}</span>/{{ t('period', 'periodo') }}
                <span class="px-1 text-ink-faint3">&middot;</span>
                {{ t('started', 'iniciada el') }} {{ formatShortDateYear(m.started_at) }}
              </p>
            </div>
            <div v-if="canManagePackages" class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line-divider pt-3">
              <UiBtn size="sm" variant="secondary" @click="logPayment(m, 'paid')">{{ t('Log payment', 'Registrar pago') }}</UiBtn>
              <UiBtn size="sm" variant="secondary" class="hover:border-danger-border hover:text-danger-text" @click="logPayment(m, 'failed')">{{ t('Log failed payment', 'Registrar pago fallido') }}</UiBtn>
              <select
                :value="m.status"
                :class="[UI_CONTROL_SM_CLASS, 'ml-auto']"
                @change="setMembershipStatus(m, ($event.target as HTMLSelectElement).value)"
              >
                <option value="active">{{ t('active', 'activa') }}</option>
                <option value="paused">{{ t('paused', 'pausada') }}</option>
                <option value="cancelled">{{ t('cancelled', 'cancelada') }}</option>
              </select>
            </div>

            <div v-if="paymentsFor(m.id).length > 0" class="mt-2 flex flex-wrap gap-1.5">
              <UiPill v-for="pay in paymentsFor(m.id)" :key="pay.id" :tone="pay.status === 'paid' ? 'success' : 'danger'">
                <!-- The month in the staff member's language, and the status in
                     words: this printed the raw column, "paid" / "failed". -->
                {{ new Date(pay.period_start).toLocaleDateString(uiLocaleTag(lang), { month: 'short', year: 'numeric' }) }}: {{ pay.status === 'paid' ? t('paid', 'pagado') : t('failed', 'fallido') }}
              </UiPill>
            </div>

            <div v-if="scheduleForMembership(m.id)" class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-600">
                {{ scheduleProviders[scheduleForMembership(m.id)!.id] === 'gocardless' ? t('Direct debit', 'Domiciliación') : t('Autopay', 'Pago automático') }} <UiPill :tone="SCHEDULE_TONE[scheduleForMembership(m.id)!.status] ?? 'neutral'">{{ scheduleStatusLabel(scheduleForMembership(m.id)!.status, t) }}</UiPill>
                {{ t('every', 'cada') }} {{ scheduleIntervalLabel(scheduleForMembership(m.id)!.interval, scheduleForMembership(m.id)!.interval_count, t) }} &middot;
                {{ chargesForSchedule(scheduleForMembership(m.id)!.id) }} {{ t('charge(s)', 'cobro(s)') }}
                <template v-if="directDebitNextCharge[scheduleForMembership(m.id)!.id]">
                  &middot; <span data-cy="membership-next-charge">{{ t('next charge', 'próximo cobro') }} {{ new Date(`${directDebitNextCharge[scheduleForMembership(m.id)!.id]}T12:00:00`).toLocaleDateString(uiLocaleTag(lang), { day: 'numeric', month: 'short', year: 'numeric' }) }}</span>
                </template>
              </span>
              <UiBtn v-if="scheduleForMembership(m.id)!.status === 'active'" size="sm" variant="ghost" class="hover:text-danger-text" @click="cancelAutopay(scheduleForMembership(m.id)!.id)">
                {{ t('Cancel', 'Cancelar') }}
              </UiBtn>
            </div>
            <div v-else-if="hasCard || usableMandate" class="mt-2.5">
              <UiBtn v-if="autopayFormFor !== m.id" size="sm" variant="ghost" data-cy="membership-autopay-open" @click="autopayFormFor = m.id">
                {{ t('Set up autopay', 'Configurar pago automático') }}
              </UiBtn>
              <PatientsMembershipAutopayForm
                v-else
                :patient-id="patientId"
                :membership="m"
                :period="memberPeriod(m)"
                :has-card="hasCard"
                :mandate-id="usableMandate?.gocardless_mandate_id ?? null"
                :mandate-label="mandateLabel"
                @started="onAutopayStarted"
                @cancel="autopayFormFor = null"
              />
            </div>
            <div v-else class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line-divider bg-surface-subtle px-3 py-2">
              <span class="text-[11.5px] text-ink-muted2">
                {{ gocardlessConnected
                  ? t('No card or direct debit. Add a card, or send a direct debit link from How they pay, to put this membership on autopay.', 'Sin tarjeta ni domiciliación. Añade una tarjeta, o envía un enlace de domiciliación desde Cómo paga, para pasar esta membresía a pago automático.')
                  : t('No card on file. Add one to put this membership on autopay.', 'No hay tarjeta guardada. Añade una para pasar esta membresía a pago automático.') }}
              </span>
              <UiBtn size="sm" variant="secondary" @click="showCardModal = true">{{ t('Add card', 'Añadir tarjeta') }}</UiBtn>
            </div>
          </div>
        </div>
        <PatientsActivateMembershipForm
          v-if="canManagePackages"
          :patient-id="patientId"
          :spendable-credit-cents="spendableCreditCents"
          :credit-ledger-cents="creditLedgerCents"
          @activated="onMembershipActivated"
        />
        </template>
      </section>
    </div>

    <section aria-labelledby="money-movements">
    <!-- One header for every state of the section: drawn again when the ledger
         finishes loading, it lost a click made on a tab at that moment. -->
    <PatientsMovementsHeader v-model="subTab"><div ref="movementTools" class="flex items-center gap-1" /></PatientsMovementsHeader>
    <template v-if="subTab === 'ledger'">
    <div v-if="ledgerLoading">
      <div class="space-y-3 border-t border-line-divider pt-4">
        <div v-for="i in 4" :key="i" class="flex items-center justify-between gap-4">
          <UiSkeleton class="h-3.5 w-16 rounded" />
          <UiSkeleton class="h-3.5 flex-1 rounded" />
          <UiSkeleton class="h-3.5 w-20 rounded" />
        </div>
      </div>
    </div>
    <!-- A failed load is shown as a failure, never as an empty ledger: see
         fetchLedger(). Retry rather than a reload, because the rest of the tab
         is fine and loadAll() is what has to run again. -->
    <div v-else-if="ledgerError">
      <div class="border-t border-line-divider pt-4">
        <p class="text-[13px] text-danger-text">{{ t("This patient's account didn't load. Nothing has been lost.", 'La cuenta de este paciente no se ha cargado. No se ha perdido nada.') }}</p>
        <p class="mt-1 tabular-nums text-[12px] text-ink-muted2">{{ ledgerError }}</p>
        <UiBtn variant="secondary" size="sm" class="mt-3" @click="loadAll({ silent: false })">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </div>
    </div>
    <PatientsAccountLedger
      v-else
      :tools-to="movementTools"
      :lifetime-cents="lifetimeCents"
      :patient-id="patientId"
      :invoices="invoices"
      :line-item-descriptions="lineItemDescriptions"
      :line-item-bono-ids="lineItemBonoIds"
      :payments="ledgerPayments"
      :bonos="purchases"
      :gocardless-payment-ids="gocardlessPaymentIds"
      :gocardless-payment-refs="gocardlessPaymentRefs"
      :credits="ledgerCredits"
      :package-sessions="ledgerPackageSessions"
      :shared-bono-draws="ledgerSharedBonoDraws"
      :spendable-credit-cents="spendableCreditCents"
      :outstanding-cents="outstandingCents"
      :can-delete-invoices="can('financials_edit_all')"
      :can-delete-payments="can('financials_edit_all') && can('payments_allocate')"
      :can-change-payment-method="can('financials_edit_all') && can('payments_allocate')"
      :can-write-off="can('financials_edit_all')"
      :can-refund="can('financials_edit_all')"
      :bono-refund-payment-ids="bonoRefundPaymentIds"
      :can-take-payments="canTakePayments"
      :open-refund-for-invoice-id="props.refundInvoiceId ?? null"
      :contact-blocked="props.contactBlocked ?? false"
      @add-credit="openCharge('credit')"
      @take-payment="(target?: { invoiceId: string; amountCents: number }) => openCharge('start', target)"
      @delete-invoice="(id: string) => { const inv = invoices.find((i) => i.id === id); if (inv) deleteInvoice(inv) }"
      @write-off-invoice="writeOffInvoice"
      @delete-payment="(p: { paymentId: string; invoiceId: string | null; amountCents: number }) => deletePayment(p.paymentId, p.invoiceId, p.amountCents)"
      @change-payment-method="(p: { paymentId: string; method: string }) => changePaymentMethod(p.paymentId, p.method)"
      @correct-payment-amount="openCorrectAmount"
      @change-payment-date="(p: { paymentId: string; paidOn: string }) => changePaymentDate(p.paymentId, p.paidOn)"
      @refund-invoice="(payload: { invoiceId: string | null; paymentId: string | null; amountCents: number; reason: string; method: string; restock: { productId: string; units: number }[] }) => createRefund(payload.invoiceId, payload.paymentId, payload.amountCents, payload.reason, payload.method, payload.restock)"
      @refund-bono="openBonoRefundForPayment"
      @credits-changed="onLedgerCreditsChanged"
    />
    </template>

    <!-- Facturas: what the patient has been given, as opposed to what they
    have been charged. -->
    <div v-show="subTab === 'documents'">
      <!-- The rule behind a missing button. A factura carries no delete and no
      edit anywhere in this app, and an absence explains nothing on its own --
      so it is said once, next to the documents it governs. Enforced in the
      database too; this line is the explanation, not the guarantee. -->
      <p class="border-t border-line-divider py-3 text-[13px] leading-relaxed text-ink-muted2">
        {{
          t(
            'Facturas are chain-signed fiscal records under VeriFactu and can never be edited or deleted — a mistake is corrected by issuing a factura rectificativa. Receipts are not fiscal documents and can still be removed.',
            'Las facturas son registros fiscales firmados en cadena conforme a VeriFactu y no se pueden editar ni eliminar: un error se corrige emitiendo una factura rectificativa. Los recibos no son documentos fiscales y sí se pueden eliminar.',
          )
        }}
      </p>
      <PatientsFacturasPanel :patient-id="patientId" :facturas="facturas" :patient="facturaPatient" :addressees="addresseeById" :annul-question="facturaAnnulQuestion" :refund="refundFactura" @changed="onFacturasChanged" />
    </div>
    </section>

    <PatientsChargeSheet
      v-if="chargeOpen"
      :key="chargeKey"
      v-model:view="chargeView"
      :patient-id="patientId"
      :invoices="invoices"
      :unpaid-invoices="unpaidInvoices"
      :payments="ledgerPayments"
      :owed-on-receipt="owedOnReceipt"
      :spendable-credit-cents="spendableCreditCents"
      :credit-ledger-cents="creditLedgerCents"
      :target="chargeTarget"
      :descriptions="lineItemDescriptions"
      :made-at="receiptDates"
      :loading="ledgerLoading"
      :can-take-payments="canTakePayments"
      :can-sell-bonos="canManagePackages"
      :can-sell-products="hasProducts"
      :takes-cards="takesCards"
      :card-line="cardLine"
      @close="chargeOpen = false"
      @taken="onPaymentTaken"
      @link-sent="onLinkSent"
    >
      <template #bono>
        <PatientsSellBonoForm :patient-id="patientId" :spendable-credit-cents="spendableCreditCents" :credit-ledger-cents="creditLedgerCents" @sold="onBonoSold" />
      </template>
      <template #product><PatientsSellProduct :patient-id="patientId" @sold="onMoneyAdded" /></template>
      <template #credit>
        <PatientsCreditPanel
          :patient-id="patientId"
          :unpaid-invoices="unpaidInvoices"
          :spendable-credit-cents="spendableCreditCents"
          :credit-ledger-cents="creditLedgerCents"
          @added="onCreditAdded"
          @applied="loadAll"
        />
      </template>
      <template #gift><PatientsRedeemGiftVoucher :patient-id="patientId" @redeemed="onMoneyAdded" /></template>
      <template #card>
        <div data-cy="money-how">
          <p class="text-[14px] text-ink-900" :class="cardLabel ? 'tabular-nums' : ''">{{ cardLabel ?? (hasCard ? t('Card on file', 'Tarjeta registrada') : t('No card on file', 'Sin tarjeta')) }}</p>
          <p class="mt-0.5 text-[13px] text-ink-muted2">
            <template v-if="cardExpiry">{{ t('Expires', 'Caduca') }} <span class="tabular-nums">{{ cardExpiry }}</span> · </template>
            {{ hasCard
              ? t('Charges and autopay can run against it.', 'Los cobros y el pago automático pueden usarla.')
              : t('Send the patient a link to add one.', 'Envía al paciente un enlace para añadirla.') }}
          </p>
          <div class="mt-3 flex flex-wrap gap-2">
            <UiBtn size="sm" @click="showCardModal = true">{{ hasCard ? t('Replace card', 'Sustituir tarjeta') : t('Add card', 'Añadir tarjeta') }}</UiBtn>
            <UiBtn size="sm" :disabled="copyingCardLink" @click="copyCardLink">{{ copyingCardLink ? t('Copying…', 'Copiando…') : t('Copy card link', 'Copiar enlace de tarjeta') }}</UiBtn>
            <UiBtn v-if="hasCard" size="sm" :disabled="removingCard" @click="removeCard">{{ removingCard ? t('Removing…', 'Eliminando…') : t('Remove card', 'Eliminar tarjeta') }}</UiBtn>
          </div>
          <div v-if="mandates.length" class="mt-4 border-t border-line-divider pt-4" data-cy="patient-direct-debit">
            <p class="text-[14px] text-ink-900">{{ t('Direct debit', 'Domiciliación') }}: <span class="tabular-nums">{{ mandateLabel }}</span></p>
            <p v-if="(usableMandate ?? mandates[0])?.reference" class="mt-0.5 text-[13px] text-ink-muted2" data-cy="patient-direct-debit-reference">{{ t('Mandate reference', 'Referencia de la orden') }}: <span class="tabular-nums">{{ (usableMandate ?? mandates[0])!.reference }}</span></p>
            <p class="mt-0.5 text-[13px] text-ink-muted2">
              {{ usableMandate
                ? t('Memberships can be collected from it.', 'Se pueden cobrar membresías con ella.')
                : t('No longer active: the patient would have to sign a new one.', 'Ya no está activa: el paciente tendría que firmar una nueva.') }}
            </p>
          </div>
          <PatientsDirectDebitLink
            v-if="canSendDirectDebitLink"
            :patient-id="patientId"
            :has-mandates="mandates.length > 0"
            :pending-since="pendingDdLink?.created_at ?? null"
            :contact-blocked="contactBlocked"
            @created="loadDirectDebit(true)"
          />
          <PatientsInvoiceReminders :patient-id="patientId" :can-edit="can('patients_edit')" />
        </div>
      </template>
    </PatientsChargeSheet>

    <PatientsPaymentAmountDialog
      v-if="correctingAmount"
      :current-cents="correctingAmount.currentCents"
      :has-factura="correctingAmount.hasFactura"
      :bono="correctingAmount.bono"
      :busy="correctingAmountBusy"
      @save="correctPaymentAmount"
      @close="correctingAmount = null"
    />
    <PatientsGiftBonoDialog v-if="giftingBono" :bono="giftingBono.bono" :payment="giftingBono.payment" :credit-cents="giftingBono.creditCents" @done="onBonoGifted" @close="giftingBono = null" />
    <PatientsSwapBonoDialog
      v-if="swappingBono"
      :bono="swappingBono"
      :templates="packageTemplates"
      :paid-cents="bonoMoney(swappingBono).cents + bonoMoney(swappingBono).creditCents"
      :paid-with="bonoMoney(swappingBono).standing[0]?.x.method ?? null"
      :has-facturas="store.region !== 'us'"
      @done="onBonoSwapped"
      @close="swappingBono = null"
    />

    <UiConfirmDialog
      v-if="pendingAsk"
      :tone="pendingAsk.tone"
      :title="pendingAsk.title"
      :confirm-label="pendingAsk.confirmLabel"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="askBusy"
      @confirm="answerAsk"
      @cancel="askBusy || (pendingAsk = null)"
    >
      <p v-for="(line, i) in pendingAsk.body" :key="i" class="text-[14px] leading-snug text-ink-700">{{ line }}</p>
    </UiConfirmDialog>

    <PatientsVoidBonoDialog
      v-if="voidingBono"
      :bono="voidingBono"
      :patient-id="patientId"
      :candidates="purchases"
      :can-change-payments="can('payments_allocate')"
      :can-delete-payments="can('financials_edit_all') && can('payments_allocate')"
      @done="onBonoVoided"
      @cancel="voidingBono = null"
    />

    <PatientsBonoExpiryDialog v-if="expiringBono" :bono="expiringBono" @done="onBonoExpiryChanged" @cancel="expiringBono = null" />

    <PatientsBonoRefundDialog v-if="refundingBono" :bono="refundingBono.bono" :plan="refundingBono.plan" @submit="onBonoRefund" @cancel="refundingBono = null" />

    <PatientsStripeCardModal
      v-if="showCardModal"
      :patient-id="patientId"
      @close="showCardModal = false"
      @saved="showCardModal = false; loadAll()"
    />

    <PatientsLogSessionDialog
      v-if="logDialogFor"
      :bono-name="logDialogFor.package_name"
      :sessions-used="logDialogFor.sessions_used"
      :sessions-total="logDialogFor.sessions_total"
      :per-session-cents="bonoVisitChargeCents(logDialogFor)"
      :charged-at-purchase="!!logDialogFor.charged_at_purchase"
      :visits="unloggedVisits"
      :covered-visits="coveredVisits"
      :booked-today="bookedToday"
      :loading="loadingUnlogged"
      :busy="loggingSessionFor !== null"
      @confirm="onLogSessionConfirm"
      @cancel="logDialogFor = null"
    />
  </div>
</template>
