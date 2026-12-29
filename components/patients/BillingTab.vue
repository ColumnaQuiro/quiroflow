<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { bonoPaidLine } from '~/utils/moneyCorrections'
import { bonoUsable } from '~/utils/bonoExpiry'
import { SCHEDULE_TONE, scheduleIntervalLabel, scheduleStatusLabel } from '~/utils/paymentSchedules'
import { bonoVisitChargeCents } from '~/utils/visitCharging'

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
  sendingInvoiceId,
  sendResultInvoiceId,
  sendResultMessage,
  sendInvoiceEmail,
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
  activePurchases,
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

// Which quick-action panel (if any) is expanded below the summary strip.
const activePanel = ref<'credit' | 'payment' | 'gift' | 'product' | null>(null)

// "Sell bono" beside Cobrar: the sale form is the first thing in the Bonos
// card below, so this takes the eye there and opens the choice, with the
// cursor in its search.
const sellForm = ref<{ open: () => void } | null>(null)
function openSellBono() {
  activePanel.value = null
  sellOpen.value = true
  nextTick(() => sellForm.value?.open())
}
// The sale form opens from «Vender bono», in the Bonos card's header or
// beside Cobrar, and goes once the bono is sold.
const sellOpen = ref(false)
async function onBonoSold() {
  sellOpen.value = false
  await onMoneyAdded()
}
// The credit panel (PatientsCreditPanel) took money on account or put credit
// towards a receipt. A credit row that failed keeps the panel open with its
// message; the money did arrive, so its factura is issued either way.
async function onCreditAdded(keepOpen: boolean) {
  if (!keepOpen) activePanel.value = null
  await Promise.all([loadAll(), loadFacturas()])
}

// -- Take a payment against an unpaid receipt (PatientsTakePaymentPanel) ----
// It opens on `paymentTarget` -- from a ledger row's Collect button, that
// receipt and what is still open on it -- or on the first unpaid receipt. The
// key remounts it, so Collect on another row while it is open starts over on
// that row.
const paymentTarget = ref<{ invoiceId: string; amountCents: number } | null>(null)
const paymentPanelKey = ref(0)
function openTakePayment(target?: { invoiceId: string; amountCents: number }) {
  paymentTarget.value = target ?? null
  paymentPanelKey.value++
  activePanel.value = 'payment'
  // The panel opens above the ledger, so a click far down the list would
  // otherwise appear to do nothing.
  if (target) nextTick(() => actionPanel.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
}
const actionPanel = ref<HTMLElement | null>(null)
async function onPaymentTaken(keepOpen: boolean) {
  if (!keepOpen) activePanel.value = null
  await Promise.all([loadAll(), loadFacturas()]) // its factura too, for «Corregir importe»
}

// "Send payment link" beside Cobrar: only with something owed that Stripe can
// take (its minimum is 50 cents), in a clinic that takes cards.
const payingLink = ref(false)
const takesCards = ref(false)
const linkableReceipts = computed(() => (takesCards.value ? owedReceipts.value.filter((r) => r.leftCents >= 50) : []))
async function loadTakesCards() {
  const { data } = await supabase.from('accounts').select('stripe_publishable_key').eq('id', store.accountId!).maybeSingle()
  takesCards.value = !!data?.stripe_publishable_key
}
function onPaymentLinkDone(message: string) {
  payingLink.value = false
  showToast(message)
}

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
// The sidebar's "Charge" button sets this to jump straight to the "Take
// payment" panel -- both when it just switched the parent onto this tab
// (this component mounts fresh, handled above) and when this tab was
// already active (no remount, so the prop's own change is what fires this).
function maybeOpenPaymentFromTrigger() {
  if (!props.openPaymentTrigger) return
  if (!canTakePayments.value) {
    emit('paymentTriggerConsumed')
    return
  }
  openTakePayment()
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

// -- Money asks three questions, so the tab answers them in three places ---
// "What do they owe right now", "what have they already got with us", and
// "how do they pay". Those were one flat strip of figures, which meant
// reading all of it to answer any of it.
// Only the ledger and the documents swap; bonos and memberships stay
// below both. The sub-nav exists to give the ledger the full width, and it
// can do that without demoting the actions staff take every day.
const subTab = ref<'ledger' | 'documents'>('ledger')

const OWED_SHOWN = 3
</script>

<template>
  <div class="space-y-4">
    <!-- Three questions, three places. Owed now is a danger surface because
    it is the only one of the three that is a problem. -->
    <div class="grid gap-4 lg:grid-cols-3">
      <!-- 1. What do they owe right now -->
      <section
        aria-labelledby="money-owed"
        class="rounded-card border p-4"
        :class="outstandingCents > 0 ? 'border-danger-border bg-danger-bg' : 'border-line bg-surface'"
      >
        <h3 id="money-owed" class="text-[13px] font-normal" :class="outstandingCents > 0 ? 'text-danger-text' : 'text-ink-muted'">
          {{ t('Owed now', 'Debe ahora') }}
        </h3>
        <p class="mt-1 tabular-nums text-[24px] font-semibold" :class="outstandingCents > 0 ? 'text-danger-text' : 'text-ink-700'">
          {{ formatMoney(outstandingCents) }}
        </p>
        <ul v-if="outstandingCents > 0 && owedReceipts.length" class="mt-2 space-y-1 text-[12.5px] text-danger-text" data-cy="owed-breakdown">
          <li v-for="r in owedReceipts.slice(0, OWED_SHOWN)" :key="r.id" class="flex items-baseline justify-between gap-3" data-cy="owed-receipt">
            <span class="min-w-0 truncate"><span class="tabular-nums">{{ r.number }}</span> · {{ formatShortDate(r.at) }}</span>
            <span class="shrink-0 tabular-nums">{{ formatMoney(r.leftCents) }}</span>
          </li>
          <li v-if="owedReceipts.length > OWED_SHOWN" class="text-danger-text/80">
            {{ t(`and ${owedReceipts.length - OWED_SHOWN} more`, `y ${owedReceipts.length - OWED_SHOWN} más`) }}
          </li>
          <li v-if="unallocatedCents > 0" class="flex items-baseline justify-between gap-3 border-t border-danger-border pt-1" data-cy="owed-unallocated">
            <span class="min-w-0">{{ t('Paid without a receipt to settle', 'Pagado sin recibo asignado') }}</span>
            <span class="shrink-0 tabular-nums">−{{ formatMoney(unallocatedCents) }}</span>
          </li>
        </ul>
        <p v-else-if="outstandingCents <= 0" class="mt-0.5 text-[12px] text-ink-muted2">{{ t('Nothing outstanding.', 'Nada pendiente.') }}</p>
        <div v-if="canTakePayments || canManagePackages || linkableReceipts.length" class="mt-3 flex flex-wrap gap-2">
          <UiBtn v-if="canTakePayments" variant="primary" size="sm" @click="activePanel === 'payment' ? (activePanel = null) : openTakePayment()">
            {{ t('Take payment', 'Cobrar') }}
          </UiBtn>
          <UiBtn v-if="linkableReceipts.length" variant="secondary" size="sm" data-cy="payment-link-open" @click="payingLink = true">
            {{ t('Send payment link', 'Enviar enlace de pago') }}
          </UiBtn>
          <UiBtn v-if="canManagePackages" variant="secondary" size="sm" data-cy="sell-bono-open" @click="openSellBono">
            {{ t('Sell bono', 'Vender bono') }}
          </UiBtn>
          <UiBtn v-if="canTakePayments && hasProducts" variant="secondary" size="sm" data-cy="sell-product-open" @click="activePanel = activePanel === 'product' ? null : 'product'">
            {{ t('Sell product', 'Vender producto') }}
          </UiBtn>
        </div>
      </section>

      <!-- 2. What have they already got with us -->
      <section aria-labelledby="money-account" class="rounded-card border border-line bg-surface p-4">
        <h3 id="money-account" class="text-[13px] font-normal text-ink-muted">
          {{ t('On account', 'En cuenta') }}
        </h3>
        <!-- Named, not just shown. "Available" is what this figure is called
             everywhere else in the app, and an unlabelled number invites the
             reader to guess which of the account's several totals it is. -->
        <p class="mt-1 tabular-nums text-[24px] font-semibold text-ink-900">{{ formatMoney(availableCents) }}</p>
        <p class="text-[11px] text-ink-muted2">{{ t('Available', 'Disponible') }}</p>
        <!-- A real definition list, not prose. These four are the figures
             other screens and specs address by name, and a sentence that
             merely contains the words is not the same contract. -->
        <dl class="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
          <div class="flex items-baseline gap-1.5">
            <dt class="text-[11px] text-ink-muted2">{{ t('Credit', 'Crédito') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ formatMoney(creditLedgerCents) }}</dd>
          </div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-[11px] text-ink-muted2">{{ t('In bonos', 'En bonos') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ formatMoney(committedBonoCents) }}</dd>
          </div>
        </dl>

        <!-- The bonos themselves are NOT listed here. This card used to
             repeat each one -- name, sessions left, progress bar, purchase
             date -- which was reasonable while the full Packages / bonos card
             sat below the whole account ledger. Now that the bonos card is
             directly underneath, the same bono appeared twice within a few
             hundred pixels, with two progress bars, and read as a bug.
             "In bonos" above is the part that belongs to a money summary;
             how many sessions are left is the card below's job. -->
        <!-- Not while money is paid ahead: "Nothing on account" above
             "Paid ahead 50,00 €" contradicted itself. -->
        <p v-if="activePurchases.length === 0 && creditLedgerCents === 0 && paidAheadCents === 0" class="mt-3 text-[12px] text-ink-faint">
          {{ t('Nothing on account.', 'Nada en cuenta.') }}
        </p>

        <!-- Credit that has already been spent says where it went, because
             "the credit is gone" and "the credit paid for something" look
             identical in a balance. -->
        <p v-if="creditAppliedNote" class="mt-2.5 border-t border-line-divider pt-2.5 text-[11.5px] text-ink-muted2">
          {{ creditAppliedNote }}
        </p>
        <!-- "Balance" sat here, and it was Owed now again with a minus sign --
             or, with credit beside a debt, a third figure agreeing with
             neither. What it alone carried was money paid ahead of any charge,
             so that stays, by name, when there is some. Lifetime is history. -->
        <dl class="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 border-t border-line-divider pt-2.5">
          <div v-if="paidAheadCents > 0" class="flex items-baseline gap-1.5" data-cy="money-paid-ahead">
            <dt class="text-[11px] text-ink-muted2">{{ t('Paid ahead', 'Pagado por adelantado') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ formatMoney(paidAheadCents) }}</dd>
          </div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-[11px] text-ink-muted2">{{ t('Lifetime', 'Total histórico') }}</dt>
            <dd class="tabular-nums text-[12px] text-ink-700">{{ formatMoney(lifetimeCents) }}</dd>
          </div>
        </dl>

        <div v-if="canTakePayments" class="mt-3 flex flex-wrap gap-2">
          <UiBtn variant="secondary" size="sm" @click="activePanel = activePanel === 'credit' ? null : 'credit'">
            {{ t('Add credit', 'Añadir crédito') }}
          </UiBtn>
          <UiBtn variant="secondary" size="sm" data-cy="redeem-gift-open" @click="activePanel = activePanel === 'gift' ? null : 'gift'">
            {{ t('Redeem gift voucher', 'Canjear bono regalo') }}
          </UiBtn>
        </div>
      </section>

      <!-- 3. How do they pay -->
      <section aria-labelledby="money-how" class="rounded-card border border-line bg-surface p-4">
        <h3 id="money-how" class="text-[13px] font-normal text-ink-muted">
          {{ t('How they pay', 'Cómo paga') }}
        </h3>
        <!-- Mono for the card's digits only: "No card on file" is prose. -->
        <p class="mt-1 text-[15px] font-normal text-ink-900" :class="cardLabel ? 'tabular-nums' : 'font-semibold'">
          {{ cardLabel ?? (hasCard ? t('Card on file', 'Tarjeta registrada') : t('No card on file', 'Sin tarjeta')) }}
        </p>
        <p class="mt-0.5 text-[12px] text-ink-muted2">
          <template v-if="cardExpiry">{{ t('Expires', 'Caduca') }} <span class="tabular-nums">{{ cardExpiry }}</span> · </template>
          {{ hasCard
            ? t('Charges and autopay can run against it.', 'Los cobros y el pago automático pueden usarla.')
            : t('Send the patient a link to add one.', 'Envía al paciente un enlace para añadirla.') }}
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <UiBtn variant="secondary" size="sm" @click="showCardModal = true">
            {{ hasCard ? t('Replace card', 'Sustituir tarjeta') : t('Add card', 'Añadir tarjeta') }}
          </UiBtn>
          <UiBtn variant="secondary" size="sm" :disabled="copyingCardLink" @click="copyCardLink">
            {{ copyingCardLink ? t('Copying…', 'Copiando…') : t('Copy card link', 'Copiar enlace de tarjeta') }}
          </UiBtn>
          <UiBtn v-if="hasCard" variant="secondary" size="sm" :disabled="removingCard" @click="removeCard">
            {{ removingCard ? t('Removing…', 'Eliminando…') : t('Remove card', 'Eliminar tarjeta') }}
          </UiBtn>
        </div>
        <div v-if="mandates.length" class="mt-3 border-t border-line-divider pt-3" data-cy="patient-direct-debit">
          <p class="text-[14px] font-normal text-ink-900">
            {{ t('Direct debit', 'Domiciliación') }}: <span class="tabular-nums">{{ mandateLabel }}</span>
          </p>
          <p v-if="(usableMandate ?? mandates[0])?.reference" class="mt-0.5 text-[12px] text-ink-muted2" data-cy="patient-direct-debit-reference">
            {{ t('Mandate reference', 'Referencia de la orden') }}: <span class="tabular-nums">{{ (usableMandate ?? mandates[0])!.reference }}</span>
          </p>
          <p class="mt-0.5 text-[12px] text-ink-muted2">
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
      </section>
    </div>

    <!-- The panels the cards above open. -->
    <div v-if="activePanel && canTakePayments" ref="actionPanel" class="scroll-mt-4 rounded-card border border-line bg-surface p-4">
      <div v-if="activePanel === 'product'" class="mt-4 border-t border-line-divider pt-4">
        <PatientsSellProduct :patient-id="patientId" @sold="onMoneyAdded" />
      </div>
      <div v-if="activePanel === 'gift'" class="mt-4 border-t border-line-divider pt-4">
        <PatientsRedeemGiftVoucher :patient-id="patientId" @redeemed="onMoneyAdded" />
      </div>
      <div v-if="activePanel === 'credit'" class="mt-4 border-t border-line-divider pt-4">
        <PatientsCreditPanel
          :patient-id="patientId"
          :unpaid-invoices="unpaidInvoices"
          :spendable-credit-cents="spendableCreditCents"
          :credit-ledger-cents="creditLedgerCents"
          @added="onCreditAdded"
          @applied="loadAll"
        />
      </div>

      <div v-if="activePanel === 'payment'" class="mt-4 border-t border-line-divider pt-4">
        <PatientsTakePaymentPanel
          :key="paymentPanelKey"
          :patient-id="patientId"
          :invoices="invoices"
          :unpaid-invoices="unpaidInvoices"
          :payments="ledgerPayments"
          :owed-on-receipt="owedOnReceipt"
          :spendable-credit-cents="spendableCreditCents"
          :credit-ledger-cents="creditLedgerCents"
          :target="paymentTarget"
          @taken="onPaymentTaken"
        />
      </div>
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
    <div class="space-y-4">
      <!-- Packages / bonos -- always on screen, above the sub-nav. -->
      <div class="rounded-card border border-line bg-surface p-4">
        <div class="flex items-center justify-between gap-3">
          <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Bonos', 'Bonos') }}</p>
          <UiBtn v-if="canManagePackages && !packagesLoading" size="sm" data-cy="bonos-sell" @click="openSellBono">{{ t('Sell bono', 'Vender bono') }}</UiBtn>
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
        <!-- The sale first, then what they already have: under the list, a
        patient with a few bonos behind them pushed it off the screen. -->
        <PatientsSellBonoForm v-if="canManagePackages && sellOpen" ref="sellForm" :patient-id="patientId" :spendable-credit-cents="spendableCreditCents" :credit-ledger-cents="creditLedgerCents" @sold="onBonoSold" />
        <div class="mt-3">
          <!-- data-cy so the specs can scope to one bono's card by name;
               everything in here is styling classes otherwise. -->
          <div v-for="p in purchases" :key="p.id" data-cy="bono-card" class="border-t border-line-divider py-3.5 first:border-t-0 first:pt-1 last:pb-0">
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
          <p v-if="purchases.length === 0" class="rounded-ctl border border-dashed border-line-control p-4 text-center text-[12.5px] text-ink-faint" data-cy="packages-empty">
            {{ canManagePackages ? t('No bonos bought yet.', 'Aún no ha comprado ningún bono.') : t('Your role does not include selling or editing bonos.', 'Tu rol no incluye vender ni editar bonos.') }}
          </p>
        </div>
        </template>
      </div>

      <!-- Memberships -->
      <div class="rounded-card border border-line bg-surface p-4">
        <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Memberships', 'Membresías') }}</p>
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
        <div v-if="patientMemberships.length === 0" class="mt-3 rounded-ctl border border-dashed border-line-control p-4 text-center text-[12.5px] text-ink-faint">
          {{ t('No active memberships for this patient.', 'Este paciente no tiene membresías activas.') }}
        </div>
        <div v-else class="mt-3 space-y-3">
          <div v-for="m in patientMemberships" :key="m.id" class="rounded-ctl border border-line-divider p-3.5">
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
      </div>
    </div>

    <!-- One sub-nav, so the ledger gets the full width instead of sharing
    it with two cards nobody was reading at the same time. -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-chip-border">
      <nav class="flex gap-1 overflow-x-auto" :aria-label="t('Money sections', 'Secciones de dinero')">
        <button
          v-for="tab in [
            { key: 'ledger', label: t('Account ledger', 'Libro de cuenta') },
            { key: 'documents', label: t('Facturas & receipts', 'Facturas y recibos') },
          ]"
          :key="tab.key"
          type="button"
          class="h-9 shrink-0 px-3 text-[13px] outline-none focus-visible:shadow-focus"
          :class="
            subTab === tab.key
              ? 'font-semibold text-ink-700 shadow-[inset_0_-2px_0_rgb(var(--color-brand))]'
              : 'text-ink-muted hover:text-ink-600'
          "
          :aria-current="subTab === tab.key ? 'true' : undefined"
          @click="subTab = tab.key as typeof subTab"
        >
          {{ tab.label }}
        </button>
      </nav>
      <NuxtLink
        :to="`/billing?patient=${patientId}`"
        class="inline-flex shrink-0 items-center gap-0.5 pb-1 text-[12.5px] font-normal text-brand-text outline-none hover:underline focus-visible:shadow-focus"
      >
        {{ t('All paperwork in Billing', 'Toda la documentación en Facturación') }}
        <UiChevron dir="right" class="!h-3 !w-3" />
      </NuxtLink>
    </div>

    <!-- The rule behind a missing button. A factura carries no delete and no
    edit anywhere in this app, and an absence explains nothing on its own --
    so it is said once, next to the documents it governs. Enforced in the
    database too; this line is the explanation, not the guarantee. -->
    <p v-show="subTab === 'documents'" class="text-[11.5px] leading-[1.6] text-ink-faint">
      {{
        t(
          'Facturas are chain-signed fiscal records under VeriFactu and can never be edited or deleted — a mistake is corrected by issuing a factura rectificativa. Receipts are not fiscal documents and can still be removed.',
          'Las facturas son registros fiscales firmados en cadena conforme a VeriFactu y no se pueden editar ni eliminar: un error se corrige emitiendo una factura rectificativa. Los recibos no son documentos fiscales y sí se pueden eliminar.',
        )
      }}
    </p>

    <template v-if="subTab === 'ledger'">
    <!-- Account Ledger -->
    <div v-if="ledgerLoading" class="rounded-card border border-line bg-surface">
      <div class="flex items-center justify-between border-b border-line-divider px-4 py-3">
        <UiSkeleton class="h-4 w-32 rounded" />
        <UiSkeleton class="h-4 w-4 rounded" />
      </div>
      <div class="space-y-3 p-4">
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
    <div v-else-if="ledgerError" class="rounded-card border border-line bg-surface">
      <div class="flex items-center justify-between border-b border-line-divider px-4 py-3">
        <h3 class="text-[13px] font-semibold text-ink-700">{{ t('Account ledger', 'Libro de cuenta') }}</h3>
      </div>
      <div class="p-8 text-center">
        <p class="text-[13px] text-danger-text">{{ t("This patient's account didn't load. Nothing has been lost.", 'La cuenta de este paciente no se ha cargado. No se ha perdido nada.') }}</p>
        <p class="mt-1 tabular-nums text-[11.5px] text-ink-faint">{{ ledgerError }}</p>
        <UiBtn variant="secondary" size="sm" class="mt-3" @click="loadAll({ silent: false })">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </div>
    </div>
    <PatientsAccountLedger
      v-else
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
      :sending-invoice-id="sendingInvoiceId"
      :send-result-invoice-id="sendResultInvoiceId"
      :send-result-message="sendResultMessage"
      :can-delete-invoices="can('financials_edit_all')"
      :can-delete-payments="can('financials_edit_all') && can('payments_allocate')"
      :can-change-payment-method="can('financials_edit_all') && can('payments_allocate')"
      :can-write-off="can('financials_edit_all')"
      :can-refund="can('financials_edit_all')"
      :bono-refund-payment-ids="bonoRefundPaymentIds"
      :can-take-payments="canTakePayments"
      :open-refund-for-invoice-id="props.refundInvoiceId ?? null"
      :contact-blocked="props.contactBlocked ?? false"
      @add-credit="activePanel = 'credit'"
      @take-payment="(target?: { invoiceId: string; amountCents: number }) => (target ? openTakePayment(target) : activePanel === 'payment' ? (activePanel = null) : openTakePayment())"
      @send-invoice="sendInvoiceEmail"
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

    <!-- Stacked rather than side by side: each card carries a progress bar, a
    money breakdown and a row of actions, none of which fit legibly in half
    the width (and the old grid-cols-2 had no mobile fallback either). -->
    <div class="space-y-4">
      <!-- Facturas: what the patient has been given, as opposed to what they
      have been charged. Behind the sub-nav with the ledger, because both are
      history you go looking for rather than something you glance at. -->
      <div v-show="subTab === 'documents'" class="rounded-card border border-line bg-surface p-4">
        <PatientsFacturasPanel :patient-id="patientId" :facturas="facturas" :patient="facturaPatient" :addressees="addresseeById" :annul-question="facturaAnnulQuestion" :refund="refundFactura" @changed="onFacturasChanged" />
      </div>
    </div>

    <PatientsPaymentLinkDialog
      v-if="payingLink"
      :receipts="linkableReceipts"
      :format-date="formatShortDate"
      @close="payingLink = false"
      @sent="onPaymentLinkDone(t('Payment link sent by WhatsApp', 'Enlace de pago enviado por WhatsApp'))"
      @copied="onPaymentLinkDone(t('Payment link copied', 'Enlace de pago copiado'))"
    />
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
