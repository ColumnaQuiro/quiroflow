<script setup lang="ts">
import type { LedgerAction } from '../../types/accountLedger'
import type { PatientBilling } from '../../types/patientBilling'
import type { UiMenuItemDef } from '../../components/ui/Menu.vue'
import { formatMoney } from '../../utils/money'
import type { LedgerRow } from '../../utils/ledgerRows'

// Every movement on the patient's account, one line each: what it is and how
// much, with the day and how it was paid under it. A tap opens a sheet with
// the detail and what can be done to it -- the web ledger's own list of
// actions, under its own conditions (composables/useAccountLedger.ts). A
// receipt's payments are inside it, each with its own actions one tap further.
const props = defineProps<{
  billing: PatientBilling
  patientId: string
  contactBlocked?: boolean
  /** "Refund 45,00 € by card?", before any money is recorded as going back. */
  askRefund: (cents: number, method: string, what?: string) => Promise<boolean>
}>()
const emit = defineEmits<{
  collect: [target: { invoiceId: string; amountCents: number }]
  addCredit: []
  openReceipt: [invoiceId: string]
  openStatement: []
}>()

const t = useT()
const { ask } = useAppConfirm()
const { showToast } = useToast()
const { formatShortDateYear } = useDates()
const b = props.billing
const { can, canTakePayments, spendableCreditCents, gocardlessPaymentIds, invoices, ledgerPayments, methodName } = b

const sendingReceipt = ref<string | null>(null)
const ledger = useAccountLedger(
  reactive({
    patientId: toRef(props, 'patientId'),
    invoices: b.invoices,
    lineItemDescriptions: b.lineItemDescriptions,
    lineItemBonoIds: b.lineItemBonoIds,
    payments: b.ledgerPayments,
    gocardlessPaymentIds: b.gocardlessPaymentIds,
    gocardlessPaymentRefs: b.gocardlessPaymentRefs,
    credits: b.ledgerCredits,
    packageSessions: b.ledgerPackageSessions,
    bonos: b.purchases,
    sharedBonoDraws: b.ledgerSharedBonoDraws,
    spendableCreditCents: b.spendableCreditCents,
    canDeleteInvoices: computed(() => can('financials_edit_all')),
    canDeletePayments: computed(() => can('financials_edit_all') && can('payments_allocate')),
    canChangePaymentMethod: computed(() => can('financials_edit_all') && can('payments_allocate')),
    canWriteOff: computed(() => can('financials_edit_all')),
    canRefund: computed(() => can('financials_edit_all')),
    bonoRefundPaymentIds: b.bonoRefundPaymentIds,
    canTakePayments: b.canTakePayments,
  }),
  {
    takePayment: (target) => emit('collect', target),
    sendInvoice: (id) => {
      sendingReceipt.value = id
      close()
    },
    deleteInvoice: (id) => {
      const invoice = invoices.value.find((i) => i.id === id)
      if (invoice) b.deleteInvoice(invoice)
    },
    deletePayment: (p) => b.deletePayment(p.paymentId, p.invoiceId, p.amountCents),
    changePaymentMethod: async (p) => {
      const payment = ledgerPayments.value.find((x) => x.id === p.paymentId)
      if (!payment || payment.method === p.method) return
      const ok = await ask({
        title: t(`Change ${formatMoney(payment.amount_cents)} to ${methodName(p.method)}?`, `¿Cambiar ${formatMoney(payment.amount_cents)} a ${methodName(p.method)}?`),
        body: t(`It was recorded as ${methodName(payment.method)} on ${formatShortDateYear(payment.paid_at)}.`, `Se registró como ${methodName(payment.method)} el ${formatShortDateYear(payment.paid_at)}.`),
        confirmLabel: t('Change method', 'Cambiar método'),
        cancelLabel: t('Cancel', 'Cancelar'),
      })
      if (ok) await b.changePaymentMethod(p.paymentId, p.method)
    },
    correctPaymentAmount: b.openCorrectAmount,
    changePaymentDate: (p) => b.changePaymentDate(p.paymentId, p.paidOn),
    writeOffInvoice: b.writeOffInvoice,
    refundInvoice: async (p) => {
      if (await props.askRefund(p.amountCents, p.method)) await b.createRefund(p.invoiceId, p.paymentId, p.amountCents, p.reason, p.method, p.restock)
    },
    refundBono: b.openBonoRefundForPayment,
    creditsChanged: b.onLedgerCreditsChanged,
  },
)
const { entries, rowActions, methodLabel, refundDialog, saveRefund, methodDialog, saveMethod, dateDialog, saveDate, transferModalOpen, openTransferCredit, onCreditTransferred, statementSending, statementMessage, sendStatement } = ledger

const underLine = (e: (typeof entries.value)[number]) =>
  [formatShortDateYear(e.row.date), e.paidWith !== '—' ? e.paidWith : e.row.statusText].filter(Boolean).join(' · ')
// Only what is still to be paid says so in red; everything else is history.
const isOwed = (row: LedgerRow) => row.statusTone === 'danger' && !row.voided

// -- The account's own actions, behind the ⋯ ----------------------------------
async function onSendStatement() {
  const sent = await sendStatement()
  showToast(statementMessage.value, sent ? 'success' : 'error')
}
const accountMenu = computed<UiMenuItemDef[]>(() => [
  ...(canTakePayments.value ? [{ label: t('Add credit', 'Añadir crédito'), action: () => emit('addCredit'), cy: 'ledger-add-credit' }] : []),
  ...(spendableCreditCents.value > 0 ? [{ label: t('Transfer credit', 'Transferir crédito'), action: openTransferCredit, cy: 'ledger-transfer-credit' }] : []),
  { label: t('Open statement', 'Abrir extracto'), action: () => emit('openStatement'), divider: canTakePayments.value || spendableCreditCents.value > 0, cy: 'open-statement' },
  {
    label: statementSending.value ? t('Sending…', 'Enviando…') : t('Send statement', 'Enviar extracto'),
    action: onSendStatement,
    disabled: statementSending.value || props.contactBlocked,
    note: props.contactBlocked ? t('Not sent to a patient who is under age or marked do not contact', 'No se envía a un paciente menor de edad o marcado como no contactar') : undefined,
    cy: 'send-statement',
  },
])

// -- One movement, and one payment inside it -----------------------------------
const openKey = ref<string | null>(null)
const paymentKey = ref<string | null>(null)
const entry = computed(() => entries.value.find((e) => e.key === openKey.value) ?? null)
const payment = computed(() => entry.value?.payments.find((p) => p.key === paymentKey.value) ?? null)
const shownRow = computed(() => payment.value ?? entry.value?.row ?? null)
const groups = computed(() => (shownRow.value ? (rowActions.value[shownRow.value.key] ?? []) : []))
const collectAction = computed(() => groups.value.flatMap((g) => g.actions).find((a) => a.key === 'collect'))
const listed = computed(() => groups.value.map((g) => ({ ...g, actions: g.actions.filter((a) => a.key !== 'collect') })).filter((g) => g.actions.length))
function open(key: string) {
  paymentKey.value = null
  openKey.value = key
}
function close() {
  openKey.value = null
  paymentKey.value = null
}
// Sending keeps the sheet, which is where its answer shows; anything else
// opens a dialog or a question of its own, so the sheet gets out of the way.
const STAYS = new Set(['email', 'whatsapp'])
function run(a: LedgerAction) {
  const row = shownRow.value
  if (a.key === 'open' && row?.invoiceId) return emit('openReceipt', row.invoiceId)
  if (a.key === 'visit' && row?.appointmentId) return navigateTo(`/calendar/${row.appointmentId}`)
  if (!STAYS.has(a.key)) close()
  a.run?.()
}

const FEW = 8
const all = ref(false)
</script>

<template>
  <section class="rounded-card border border-line bg-surface px-3.5 pb-1.5 pt-1.5" data-cy="patient-movements">
    <header class="flex min-h-11 items-center gap-2">
      <h2 class="min-w-0 flex-1 text-[13px] font-normal text-ink-muted">{{ t('Movements', 'Movimientos') }}</h2>
      <UiMenu class="-mr-2" :name="t('Account ledger', 'Libro de cuenta')" :items="accountMenu" cy="ledger-menu" />
    </header>
    <p v-if="!entries.length" class="border-t border-line-divider py-3 text-[13px] text-ink-muted">{{ t('Nothing on this account yet.', 'Aún no hay movimientos en esta cuenta.') }}</p>
    <ul v-else>
      <li v-for="e in all ? entries : entries.slice(0, FEW)" :key="e.key" class="border-t border-line-divider">
        <button type="button" class="flex min-h-11 w-full items-start gap-3 py-2.5 text-left active:bg-surface-subtle" :class="e.row.voided ? 'opacity-60' : ''" data-cy="movement-row" @click="open(e.key)">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[14px] leading-normal text-ink-900">{{ e.row.description }}<template v-if="e.row.sub"> · {{ e.row.sub }}</template></span>
            <span class="block truncate text-[12.5px] leading-normal tabular-nums" :class="isOwed(e.row) ? 'text-danger-text' : 'text-ink-muted'">{{ isOwed(e.row) ? `${formatShortDateYear(e.row.date)} · ${e.row.statusText}` : underLine(e) }}</span>
          </span>
          <span class="shrink-0 text-[14px] leading-normal tabular-nums" :class="e.row.voided || e.row.noMoneyMoved ? 'text-ink-muted' : 'text-ink-900'" data-cy="movement-amount">{{ e.amountText }}</span>
        </button>
      </li>
    </ul>
    <button v-if="!all && entries.length > FEW" type="button" class="flex h-11 w-full items-center border-t border-line-divider text-[13px] font-normal text-ink-700" data-cy="movements-show-all" @click="all = true">{{ t(`Show all (${entries.length})`, `Ver todos (${entries.length})`) }}</button>

    <Teleport to="body">
      <AppSheet v-if="entry && shownRow" :label="shownRow.description" cy="movement-sheet" @close="close">
        <button v-if="payment" type="button" class="-mb-1 flex min-h-11 items-center gap-1.5 self-start text-[14px] text-ink-700" data-cy="movement-back" @click="paymentKey = null"><AppChevron dir="left" />{{ entry.row.description }}</button>
        <div class="flex items-baseline justify-between gap-3">
          <p class="min-w-0 break-words text-[17px] font-semibold text-ink-900">{{ payment ? methodLabel(payment.paymentMethod ?? '') : entry.row.description }}</p>
          <p class="shrink-0 text-[17px] font-semibold tabular-nums text-ink-900">{{ payment ? formatMoney(payment.paymentAmountCents ?? 0) : entry.amountText }}</p>
        </div>
        <p class="-mt-2 text-[13px] leading-snug tabular-nums text-ink-muted">
          {{ [shownRow.ref, formatShortDateYear(shownRow.paidAt ?? shownRow.date), payment ? '' : shownRow.statusText, payment ? shownRow.recordedBy : '', shownRow.note].filter(Boolean).join(' · ') }}
        </p>
        <dl v-if="!payment && shownRow.detail.length" class="flex flex-col gap-1.5 border-t border-line-divider pt-3">
          <div v-for="(d, i) in shownRow.detail" :key="i" class="flex items-baseline justify-between gap-4 text-[13.5px]">
            <dt class="text-ink-muted">{{ d.label }}</dt>
            <dd class="min-w-0 break-words text-right text-ink-900">{{ d.value }}</dd>
          </div>
        </dl>
        <div v-if="!payment && entry.payments.length" class="border-t border-line-divider pt-2">
          <p class="text-[13px] text-ink-muted">{{ t('Paid with', 'Pagado con') }}</p>
          <button v-for="p in entry.payments" :key="p.key" type="button" class="flex min-h-11 w-full items-center gap-3 text-left text-[14px]" data-cy="movement-payment" @click="paymentKey = p.key">
            <span class="min-w-0 flex-1 truncate text-ink-900">{{ methodLabel(p.paymentMethod ?? '') }} <span class="text-ink-muted">· {{ formatShortDateYear(p.paidAt ?? p.date) }}</span></span>
            <span class="shrink-0 tabular-nums text-ink-900">{{ formatMoney(p.paymentAmountCents ?? 0) }}</span>
            <AppChevron class="text-ink-muted" />
          </button>
        </div>

        <AppButton v-if="collectAction" variant="primary" data-cy="movement-collect" @click="run(collectAction)">{{ collectAction.label }} {{ collectAction.amount }}</AppButton>
        <div v-for="g in listed" :key="g.key" class="border-t border-line-divider pt-1">
          <template v-for="a in g.actions" :key="a.key">
            <p v-if="a.textOnly" class="flex min-h-11 items-center text-[13.5px] text-ink-muted" :data-cy="a.dataCy">{{ a.label }}</p>
            <button v-else type="button" :disabled="a.disabled" class="flex min-h-11 w-full items-center justify-between gap-3 text-left text-[15px] disabled:opacity-50" :class="a.tone === 'danger' ? 'text-danger-text' : 'text-ink-900'" :data-cy="a.dataCy ?? `movement-${a.key}`" @click="run(a)">
              <span class="min-w-0">{{ a.label }}<span v-if="a.disabled && a.title" class="block text-[12.5px] leading-snug text-ink-muted">{{ a.title }}</span></span>
              <span v-if="a.amount" class="shrink-0 tabular-nums text-ink-muted">{{ a.amount }}</span>
            </button>
          </template>
          <p v-if="g.hint" class="pb-1 text-[12.5px] leading-snug text-ink-muted">{{ g.hint }}</p>
        </div>
        <AppButton variant="quiet" @click="close">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
    </Teleport>

    <PatientsCreditTransferDialog v-if="transferModalOpen" :patient-id="patientId" :spendable-credit-cents="spendableCreditCents" @transferred="onCreditTransferred" @close="transferModalOpen = false" />
    <PatientsPaymentMethodDialog v-if="methodDialog" :current="methodDialog.current" @save="saveMethod" @close="methodDialog = null" />
    <PatientsPaymentDateDialog v-if="dateDialog" :payment-id="dateDialog.paymentId" :current="dateDialog.current" :method="dateDialog.method" :min="dateDialog.min" :max="dateDialog.max" @save="saveDate" @close="dateDialog = null" />
    <PatientsRefundDialog
      v-if="refundDialog"
      :invoice-id="refundDialog.invoiceId"
      :payment-id="refundDialog.paymentId"
      :max-cents="refundDialog.maxCents"
      :method="refundDialog.method"
      :collected-by-go-cardless="!!refundDialog.paymentId && gocardlessPaymentIds.includes(refundDialog.paymentId)"
      :receipt-go-cardless="refundDialog.receiptGoCardless"
      @save="saveRefund"
      @close="refundDialog = null"
    />
    <SendDocument v-if="sendingReceipt" :id="sendingReceipt" kind="invoice" :patient-id="patientId" :title="t('Send receipt', 'Enviar recibo')" @close="sendingReceipt = null" />
  </section>
</template>
