<script setup lang="ts">
import type { FacturaAnnulQuestion, FacturaRow } from '../../types/patientFacturas'
import { formatMoney } from '../../utils/money'
import { bonoVisitChargeCents } from '../../utils/visitCharging'

// Pagos, under the summary: what the web's Billing tab has, laid out for a
// phone -- the patient's bonos and memberships, how they pay, every movement
// with what can be done to it, and their facturas. The data, the rules and the
// writes are the web's own (composables/usePatientBilling.ts), and so are the
// dialogs; only the lists are the app's. Anything that cannot be taken back
// asks first, naming the amount and the method.
const props = defineProps<{
  patientId: string
  /** Goes up when money was taken on this screen, to read it all again. */
  version: number
  /** Under age or "do not contact": nothing is sent to them. */
  contactBlocked?: boolean
}>()

const t = useT()
const store = useAccountStore()
const { ask } = useAppConfirm()
const billing = usePatientBilling(props)
const {
  can,
  canTakePayments,
  loadAll,
  loadFacturas,
  loadDirectDebit,
  ensurePaymentMethodsLoaded,
  ledgerLoading,
  ledgerError,
  ledgerPayments,
  facturas,
  addresseeById,
  facturaPatient,
  facturaAnnulQuestion,
  refundFactura,
  onFacturasChanged,
  pendingAsk,
  askBusy,
  answerAsk,
  purchases,
  packageTemplates,
  correctingAmount,
  correctingAmountBusy,
  correctPaymentAmount,
  giftingBono,
  onBonoGifted,
  swappingBono,
  onBonoSwapped,
  bonoMoney,
  voidingBono,
  onBonoVoided,
  expiringBono,
  onBonoExpiryChanged,
  refundingBono,
  onBonoRefund,
  logDialogFor,
  onLogSessionConfirm,
  unloggedVisits,
  coveredVisits,
  bookedToday,
  loadingUnlogged,
  loggingSessionFor,
  invoices,
  unpaidInvoices,
  owedOnReceipt,
  spendableCreditCents,
  creditLedgerCents,
  unallocatedCents,
  outstandingCents,
  creditAppliedNote,
  committedBonoCents,
  paidAheadCents,
  lifetimeCents,
  showToast,
  methodName,
} = billing

onMounted(() => {
  loadAll()
  loadFacturas()
  ensurePaymentMethodsLoaded()
})
watch(
  () => props.version,
  () => Promise.all([loadAll(), loadFacturas()]),
)
// An owner's widget shows the month's takings and bonos sold: read again
// whenever this patient's payments change under it.
const homeWidget = useStaffHomeWidget()
watch(ledgerPayments, (_now, before) => {
  if (before.length) homeWidget.refresh({ force: true })
})

// -- Taking money and credit, each in a sheet --------------------------------
const paying = ref<{ invoiceId: string; amountCents: number } | null>(null)
const addingCredit = ref(false)
const reload = () => Promise.all([loadAll(), loadFacturas()])
// More was paid than the receipt owed: PatientsExcessCreditNotice, until closed.
const excessCents = ref(0)
async function onPaymentTaken(keepOpen: boolean, excess: number) {
  if (!keepOpen) paying.value = null
  await reload()
  excessCents.value = excess
}
async function onCreditAdded(keepOpen: boolean) {
  if (!keepOpen) addingCredit.value = false
  await reload()
}

// -- Money going back asks once more, with the amount and the method --------
const askRefund = (cents: number, method: string, what = '') =>
  ask({
    title: t(`Refund ${formatMoney(cents)} by ${methodName(method)}?`, `¿Reembolsar ${formatMoney(cents)} con ${methodName(method)}?`),
    body: [what, t("It is recorded with its document and can't be undone from here.", 'Queda registrado con su documento y no se puede deshacer desde aquí.')].filter(Boolean).join('\n'),
    confirmLabel: t('Refund', 'Reembolsar'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
async function submitBonoRefund(payload: Parameters<typeof onBonoRefund>[0]) {
  if (await askRefund(payload.amountCents, payload.method, refundingBono.value?.bono.package_name)) await onBonoRefund(payload)
}
const refundAnnulled = (q: FacturaAnnulQuestion, method: string, reason: string) => refundFactura(q, method, reason)

// -- Documents ----------------------------------------------------------------
async function sharePdf(path: string, filename: string, failed: string) {
  try {
    const blob = await useStaffFetch<Blob>(path, { responseType: 'blob' })
    const result = await shareReportFile(blob, filename, 'application/pdf')
    const note = shareReportMessage(result, t)
    if (note) showToast(note, result.ok ? 'success' : 'error')
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? failed, 'error')
  }
}
const openFactura = (f: FacturaRow) => sharePdf(`/api/facturas/${f.id}/pdf`, `${f.number}.pdf`, t("Couldn't load the factura's PDF.", 'No se ha podido cargar el PDF de la factura.'))
const openReceipt = (id: string) =>
  sharePdf(`/api/invoices/${id}/pdf`, `${invoices.value.find((i) => i.id === id)?.invoice_number ?? 'recibo'}.pdf`, t("Couldn't load the receipt's PDF.", 'No se ha podido cargar el PDF del recibo.'))
const openStatement = () =>
  sharePdf(`/api/patients/${props.patientId}/statement`, `${t('statement', 'extracto')}.pdf`, t("Couldn't load the statement.", 'No se ha podido cargar el extracto.'))

// A ⋯ on the last line opens its menu under the tab bar: bring it into view,
// once it has slid to its place (measured mid-way it comes out short).
// Caught on the way down (capture), as UiMenu stops the click; so a frame later.
async function showMenu(event: MouseEvent) {
  const item = (event.target as HTMLElement).closest('li, header')
  await new Promise(requestAnimationFrame)
  const menu = item?.querySelector('[role=menu]')
  if (!menu) return
  await Promise.allSettled(menu.getAnimations().map((a) => a.finished))
  menu.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

// What makes up the balance, in a line of words: only the parts there are.
const accountLine = computed(() =>
  [
    creditLedgerCents.value > 0 ? t(`Credit ${formatMoney(creditLedgerCents.value)}`, `Crédito ${formatMoney(creditLedgerCents.value)}`) : '',
    committedBonoCents.value > 0 ? t(`In bonos ${formatMoney(committedBonoCents.value)}`, `En bonos ${formatMoney(committedBonoCents.value)}`) : '',
    paidAheadCents.value > 0 ? t(`Paid ahead ${formatMoney(paidAheadCents.value)}`, `Pagado por adelantado ${formatMoney(paidAheadCents.value)}`) : '',
    outstandingCents.value > 0 && unallocatedCents.value > 0 ? t(`Paid without a receipt ${formatMoney(unallocatedCents.value)}`, `Pagado sin recibo ${formatMoney(unallocatedCents.value)}`) : '',
    lifetimeCents.value > 0 ? t(`Lifetime ${formatMoney(lifetimeCents.value)}`, `Total histórico ${formatMoney(lifetimeCents.value)}`) : '',
  ]
    .filter(Boolean)
    .join(' · '),
)
</script>

<template>
  <div class="flex flex-col gap-3" data-cy="patient-money-detail" @click.capture="showMenu">
    <PatientsExcessCreditNotice v-if="excessCents > 0" :patient-id="patientId" :cents="excessCents" @used="reload" @close="excessCents = 0" />
    <UiSkeleton v-if="ledgerLoading" class="h-32 rounded-card" />
    <p v-else-if="ledgerError" class="rounded-card border border-line bg-surface px-3.5 py-3 text-[13px] text-danger-text" data-cy="patient-money-detail-error">
      {{ t("This patient's account didn't load. Nothing has been lost.", 'La cuenta de este paciente no se ha cargado. No se ha perdido nada.') }}
      <button type="button" class="tap-target underline underline-offset-[3px]" @click="loadAll({ silent: false })">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <template v-else>
      <div v-if="accountLine || creditAppliedNote" class="px-0.5 text-[12.5px] leading-normal tabular-nums text-ink-muted" data-cy="patient-account-line">
        <p v-if="accountLine">{{ accountLine }}</p>
        <p v-if="creditAppliedNote">{{ creditAppliedNote }}</p>
      </div>
      <PatientBonoList :billing="billing" :patient-id="patientId" />
      <PatientMembershipList :billing="billing" :patient-id="patientId" />
      <PatientHowTheyPay :billing="billing" :patient-id="patientId" :contact-blocked="contactBlocked" @direct-debit-changed="loadDirectDebit(true)" />
      <PatientMovements
        :billing="billing"
        :patient-id="patientId"
        :contact-blocked="contactBlocked"
        :ask-refund="askRefund"
        @collect="paying = $event"
        @add-credit="addingCredit = true"
        @open-receipt="openReceipt"
        @open-statement="openStatement"
      />
      <section v-if="facturas.length" class="rounded-card border border-line bg-surface px-3.5 pb-1.5 pt-3" data-cy="patient-factura-list">
        <PatientsFacturasPanel list :few="5" :patient-id="patientId" :facturas="facturas" :patient="facturaPatient" :addressees="addresseeById" :annul-question="facturaAnnulQuestion" :refund="refundAnnulled" :open-pdf="openFactura" @changed="onFacturasChanged" />
      </section>
    </template>

    <!-- On the body: inside the scrolling record a sheet could end up under the tab bar. -->
    <Teleport to="body">
      <AppSheet v-if="paying" :label="t('Take payment', 'Cobrar')" cy="patient-collect-sheet" @close="paying = null">
        <p class="text-[17px] font-semibold text-ink-900">{{ t(`Collect ${formatMoney(paying.amountCents)}`, `Cobrar ${formatMoney(paying.amountCents)}`) }}</p>
        <PatientsTakePaymentPanel
          :key="paying.invoiceId"
          :patient-id="patientId"
          :invoices="invoices"
          :unpaid-invoices="unpaidInvoices"
          :payments="ledgerPayments"
          :owed-on-receipt="owedOnReceipt"
          :spendable-credit-cents="spendableCreditCents"
          :credit-ledger-cents="creditLedgerCents"
          :target="paying"
          @taken="onPaymentTaken"
        />
        <AppButton variant="quiet" @click="paying = null">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
      <AppSheet v-if="addingCredit && canTakePayments" :label="t('Credit', 'Crédito')" cy="patient-credit-sheet" @close="addingCredit = false">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Credit', 'Crédito') }}</p>
        <p v-if="spendableCreditCents > 0" class="-mt-2 text-[13px] tabular-nums text-ink-muted">{{ t(`${formatMoney(spendableCreditCents)} available`, `${formatMoney(spendableCreditCents)} disponibles`) }}</p>
        <PatientsCreditPanel :patient-id="patientId" :unpaid-invoices="unpaidInvoices" :spendable-credit-cents="spendableCreditCents" :credit-ledger-cents="creditLedgerCents" @added="onCreditAdded" @applied="loadAll" />
        <AppButton variant="quiet" @click="addingCredit = false">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
    </Teleport>

    <PatientsPaymentAmountDialog v-if="correctingAmount" :current-cents="correctingAmount.currentCents" :has-factura="correctingAmount.hasFactura" :bono="correctingAmount.bono" :busy="correctingAmountBusy" @save="correctPaymentAmount" @close="correctingAmount = null" />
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
    <PatientsBonoRefundDialog v-if="refundingBono" :bono="refundingBono.bono" :plan="refundingBono.plan" @submit="submitBonoRefund" @cancel="refundingBono = null" />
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
      <p v-if="pendingAsk.detail" class="text-[14px] leading-snug text-ink-700" data-cy="ask-detail">{{ pendingAsk.detail }}</p>
      <p v-for="(line, i) in pendingAsk.body" :key="i" class="text-[14px] leading-snug text-ink-700">{{ line }}</p>
    </UiConfirmDialog>
  </div>
</template>
