<script setup lang="ts">
// PracticeHub-style unified ledger: invoices (debit) and payments/credits
// (credit) merged into one chronological table, replacing the old separate
// "Invoices" table + "creditHistory" list. See the plan notes on why a
// payment row's own "Balance" is always "—" rather than a PH-style
// per-event remaining amount: a payment taken at the desk is allocated to the
// charge it settles as it is entered, so it has no remaining amount to show.
// Since 0170 invoice_id can be null -- money on account, which is how
// PracticeHub records most of a bono patient's payments -- and such a row
// simply matches no invoice here.
import type { OwingBono } from '~/utils/owing'
import { ledgerMoney, type LedgerSharedBonoDraw, type LedgerSourceCredit, type LedgerSourceInvoice, type LedgerSourcePayment, type LedgerSourceSession } from '~/utils/ledgerRows'
import type { LedgerAction, LedgerActionGroup } from '~/types/accountLedger'
import type { UiMenuItemDef } from '~/components/ui/Menu.vue'

// The rows and what they are built from: utils/ledgerRows.ts.
type InvoiceRow = LedgerSourceInvoice
type PaymentRow = LedgerSourcePayment
type PackageSessionRow = LedgerSourceSession
type CreditRow = LedgerSourceCredit
type SharedBonoDraw = LedgerSharedBonoDraw

const props = defineProps<{
  patientId: string
  /** Where the filter and the menu go: the right end of the section's header. */
  toolsTo?: HTMLElement | null
  /** Under age or "do not contact": the statement is not emailed to them. */
  contactBlocked?: boolean
  invoices: InvoiceRow[]
  lineItemDescriptions: Record<string, string[]>
  /** Per receipt, the bono each line draws on, in the same order: pairs a bono visit's receipt with its session. */
  lineItemBonoIds?: Record<string, (string | null)[]>
  payments: PaymentRow[]
  /** Payments collected through GoCardless: refunding one by direct debit sends the money back through it. */
  gocardlessPaymentIds?: string[]
  /** GoCardless's payment id (PM…) of each payment it collected, by our payment id. */
  gocardlessPaymentRefs?: Record<string, string>
  credits: CreditRow[]
  packageSessions: PackageSessionRow[]
  /** The patient's bonos: money paid towards one that its sessions have not spent pays no visit (utils/owing bonoMoneyHeldCents). */
  bonos?: OwingBono[]
  /** Visits on a shared bono where this patient had the visit or owns the bono. */
  sharedBonoDraws?: SharedBonoDraw[]
  spendableCreditCents: number
  /** Passed in rather than re-derived, so the footer and the Owed now card
   *  cannot drift apart about what the patient owes. */
  outstandingCents: number
  /** Everything they have ever paid the clinic. */
  lifetimeCents: number
  canDeleteInvoices: boolean
  // Removing a payment writes to `payments`, whose RLS requires
  // payments_allocate -- gating this on the invoice permission alone would
  // show the button to someone the database then refuses.
  canDeletePayments: boolean
  // Same gate as removing one: it is an edit to money already received, and
  // the update goes through the same payments_allocate RLS.
  canChangePaymentMethod: boolean
  canWriteOff: boolean
  canRefund: boolean
  /** Payments that paid a bono which can still be refunded: their row offers "Refund bono…" (utils/bonoRefund). */
  bonoRefundPaymentIds?: string[]
  // New Payment and Add Credit both write a `payments` row, which RLS only
  // allows with payments_allocate.
  canTakePayments: boolean
  /**
   * A receipt to open the refund modal for straight away, from
   * /billing/<id>'s Refund button. The receipt page deliberately does not
   * refund on its own: this modal issues a rectificativa and a matching
   * negative payment, and a second copy of that is the last thing fiscal
   * code needs. So it sends people here instead.
   */
  openRefundForInvoiceId?: string | null
}>()
const emit = defineEmits<{
  addCredit: []
  /** With a target, from a receipt's Collect: take payment on THAT receipt, for what is still open on it. */
  takePayment: [target?: { invoiceId: string; amountCents: number }]
  deleteInvoice: [invoiceId: string]
  deletePayment: [payload: { paymentId: string; invoiceId: string | null; amountCents: number }]
  changePaymentMethod: [payload: { paymentId: string; method: string }]
  /** The tab's dialog: it knows the bono and the factura behind the payment. */
  correctPaymentAmount: [paymentId: string]
  /** paidOn is the new day, 'YYYY-MM-DD'; change_payment_date() keeps the time of day. */
  changePaymentDate: [payload: { paymentId: string; paidOn: string }]
  writeOffInvoice: [invoiceId: string]
  refundInvoice: [payload: { invoiceId: string | null; paymentId: string | null; amountCents: number; reason: string; method: string; restock: { productId: string; units: number }[] }]
  /** A bono's payment: the bono is refunded with it, so BillingTab's dialog takes over. */
  refundBono: [paymentId: string]
  creditsChanged: []
}>()


const t = useT()
const store = useAccountStore()
const expandedKey = ref<string | null>(null)

const money = ledgerMoney

const sendingReceipt = ref<string | null>(null)
// The lines, their actions and the dialogs those open: shared with the app.
const {
  rows,
  entries,
  rowActions,
  methodLabel,
  refundDialog,
  openRefundModal,
  saveRefund,
  methodDialog,
  saveMethod,
  dateDialog,
  saveDate,
  transferModalOpen,
  openTransferCredit,
  onCreditTransferred,
  statementSending,
  statementMessage,
  sendStatement,
} = useAccountLedger(props, {
  takePayment: (target) => emit('takePayment', target),
  sendInvoice: (id) => (sendingReceipt.value = id),
  deleteInvoice: (id) => emit('deleteInvoice', id),
  deletePayment: (p) => emit('deletePayment', p),
  changePaymentMethod: (p) => emit('changePaymentMethod', p),
  correctPaymentAmount: (id) => emit('correctPaymentAmount', id),
  changePaymentDate: (p) => emit('changePaymentDate', p),
  writeOffInvoice: (id) => emit('writeOffInvoice', id),
  refundInvoice: (p) => emit('refundInvoice', p),
  refundBono: (id) => emit('refundBono', id),
  creditsChanged: () => emit('creditsChanged'),
})

const list = ref<HTMLElement | null>(null)
function toggleExpanded(key: string) {
  expandedKey.value = expandedKey.value === key ? null : key
  if (expandedKey.value === null) return
  nextTick(() => list.value?.querySelector('[data-cy=ledger-row-detail]')?.scrollIntoView({ block: 'nearest' }))
}

type LedgerEntry = (typeof entries.value)[number]

// --- Which ones ------------------------------------------------------------
type LedgerFilter = 'all' | 'unpaid' | 'receipts' | 'money'
const filter = ref<LedgerFilter>('all')
const filterOpen = ref(false)
const filterRoot = ref<HTMLElement | null>(null)
useDismissOnOutside(filterRoot, filterOpen)
const filters = computed(() => [
  { key: 'all' as const, label: t('All', 'Todo') },
  { key: 'unpaid' as const, label: t('Unpaid', 'Pendiente') },
  { key: 'receipts' as const, label: t('Receipts', 'Recibos') },
  { key: 'money' as const, label: t('Payments and credit', 'Pagos y crédito') },
])
function passes(e: LedgerEntry) {
  if (filter.value === 'unpaid') return (e.row.invoiceOpenCents ?? 0) > 0
  if (filter.value === 'receipts') return ['receipt', 'refundReceipt', 'bonoVisit'].includes(e.row.kind)
  if (filter.value === 'money') return ['paymentIn', 'paymentOut', 'credit'].includes(e.row.kind)
  return true
}
const matching = computed(() => entries.value.filter(passes))
// A long history is read from the top: the rest waits for one click.
const FIRST = 25
const showAll = ref(false)
const shown = computed(() => (showAll.value || view.value === 'bono' ? matching.value : matching.value.slice(0, FIRST)))

// --- Everything together, or by bono --------------------------------------------
// What PracticeHub calls "By care plan": the bono a row belongs to -- its
// purchase, its sessions, the visits drawn from it -- under the bono's name,
// and everything else together after it.
type LedgerView = 'all' | 'bono'
const view = ref<LedgerView>('all')
const hasBonoRows = computed(() => entries.value.some((e) => e.row.bonoKey))
const groups = computed(() => {
  if (view.value === 'all' || !hasBonoRows.value) return [{ key: 'all', name: '', entries: shown.value }]
  const byBono = new Map<string, { key: string; name: string; entries: LedgerEntry[] }>()
  const rest: LedgerEntry[] = []
  for (const e of shown.value) {
    const k = e.row.bonoKey
    if (!k) {
      rest.push(e)
      continue
    }
    const g = byBono.get(k) ?? { key: k, name: e.row.bonoName ?? t('Bono', 'Bono'), entries: [] }
    if (g.name === t('Bono', 'Bono') && e.row.bonoName) g.name = e.row.bonoName
    g.entries.push(e)
    byBono.set(k, g)
  }
  return [...byBono.values(), ...(rest.length ? [{ key: 'none', name: t('Not on a bono', 'Sin bono'), entries: rest }] : [])]
})

// --- What a row says ---------------------------------------------------------
// The first line names what was sold; that it is a receipt goes without saying
// (a screen reader still hears it). A void or a refund keeps its word.
const plainReceipt = (e: LedgerEntry) => e.row.kind === 'receipt' && !e.row.voided && !e.row.isRefund && !!e.row.sub
// How it was paid says it is paid; any other state is said in words.
const paidQuietly = (e: LedgerEntry) => e.row.statusTone === 'success' && !!e.paidWith && e.paidWith !== '—'

// What is used daily stands under the row; what undoes money, in its ⋯.
const inMenu = (g: LedgerActionGroup) => g.key === 'money' || g.key === 'delete'
const rowMenu = (key: string): LedgerActionGroup[] => (rowActions.value[key] ?? []).filter(inMenu)
const rowButtons = (key: string): LedgerAction[] => (rowActions.value[key] ?? []).filter((g) => !inMenu(g)).flatMap((g) => g.actions)
const rowHints = (key: string): string[] => (rowActions.value[key] ?? []).filter((g) => !inMenu(g) && g.hint).map((g) => g.hint!)

// In the staff member's language. toLocaleDateString(undefined) took the
// browser's, so a Spanish front desk on an English-language Mac read "28 Oct".
const { formatShortDateYear } = useDates()

// Everything that acts on the account rather than on one row.
const menu = computed<UiMenuItemDef[]>(() => [
  { label: t('New receipt', 'Nuevo recibo'), to: `/billing/new?patient_id=${props.patientId}`, cy: 'ledger-new-receipt' },
  ...(props.canTakePayments
    ? [
        { label: t('New payment', 'Nuevo pago'), action: () => emit('takePayment'), cy: 'ledger-new-payment' },
        { label: t('Add credit', 'Añadir crédito'), action: () => emit('addCredit'), cy: 'ledger-add-credit' },
      ]
    : []),
  ...(props.spendableCreditCents > 0 ? [{ label: t('Transfer credit', 'Transferir crédito'), action: () => openTransferCredit() }] : []),
  ...(hasBonoRows.value
    ? [view.value === 'all'
        ? { label: t('Group by bono', 'Agrupar por bono'), action: () => { view.value = 'bono' }, divider: true, cy: 'ledger-view-bono' }
        : { label: t('Stop grouping by bono', 'Dejar de agrupar por bono'), action: () => { view.value = 'all' }, divider: true, cy: 'ledger-view-all' }]
    : []),
  { label: t('Download statement', 'Descargar extracto'), action: downloadStatement, divider: true },
  {
    label: statementSending.value ? t('Sending…', 'Enviando…') : t('Send statement', 'Enviar extracto'),
    action: () => sendStatement(),
    disabled: statementSending.value || props.contactBlocked,
    note: props.contactBlocked ? t('Not sent to a patient who is under age or marked do not contact', 'No se envía a un paciente menor de edad o marcado como no contactar') : undefined,
    cy: 'send-statement',
  },
  // A clinic in the US: the itemized statement for insurance.
  ...(store.region === 'us' ? [{ label: t('Superbill…', 'Superbill…'), action: () => { superbillOpen.value = true }, cy: 'ledger-superbill' }] : []),
  { label: t('View in Billing', 'Ver en Facturación'), to: `/billing?patient=${props.patientId}` },
])

// Waits for `rows`, which are derived from invoices/payments loaded by the
// parent -- landing here from a deep link means arriving before they exist.
// Refuses silently if the receipt turns out not to be refundable after all
// (already refunded, voided, or no longer visible to this reader) rather than
// opening a modal capped at zero.
watch(
  [() => props.openRefundForInvoiceId, rows],
  ([invoiceId]) => {
    if (!invoiceId || !props.canRefund || refundDialog.value) return
    const row = rows.value.find((r) => r.invoiceId === invoiceId && !r.isRefund)
    if (!row || (row.refundableCents ?? 0) <= 0) return
    showAll.value = true
    expandedKey.value = row.key
    openRefundModal(invoiceId, row.refundableCents ?? 0)
  },
  { immediate: true },
)

// --- Superbill (US): the visits in a period, coded for insurance. ---
const superbillOpen = ref(false)

// --- Statement: a PDF of this whole ledger, mirroring the invoice
// download/send pattern (pages/billing/[id].vue, server/utils/invoiceData.ts). ---
async function downloadStatement() {
  const blob = await useStaffFetch<Blob>(`/api/patients/${props.patientId}/statement`, { responseType: 'blob' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `statement-${props.patientId}.pdf`
  a.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <section :aria-label="t('Account ledger', 'Libro de cuenta')">
    <Teleport v-if="toolsTo" :to="toolsTo">
      <span v-if="statementMessage" class="mr-2 text-[13px] text-ink-muted2">{{ statementMessage }}</span>
      <div v-if="rows.length > 0" ref="filterRoot" class="relative">
        <UiIconBtn icon="filter" :active="filter !== 'all'" :label="filter === 'all' ? t('Filter', 'Filtrar') : `${t('Filter', 'Filtrar')}: ${filters.find((f) => f.key === filter)!.label}`" aria-haspopup="menu" :aria-expanded="filterOpen" data-cy="ledger-filter" @click="filterOpen = !filterOpen" />
        <div v-if="filterOpen" role="menu" class="absolute right-0 top-full z-20 mt-1 flex w-52 flex-col rounded-card border border-line bg-surface p-1 shadow-popover">
          <button
            v-for="f in filters"
            :key="f.key"
            type="button"
            role="menuitemradio"
            :aria-checked="filter === f.key"
            class="flex min-h-9 items-center rounded-ctlSm px-2.5 text-left text-[13px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:min-h-11"
            :data-cy="`ledger-filter-${f.key}`"
            @click="filter = f.key; filterOpen = false"
          >
            <span class="flex-1">{{ f.label }}</span>
            <svg v-if="filter === f.key" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5"><path d="m3 8.5 3.2 3L13 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </div>
      </div>
      <UiMenu :label="t('Account ledger actions', 'Acciones del libro de cuenta')" :items="menu" cy="ledger-menu" />
    </Teleport>

    <p v-if="rows.length === 0" class="border-t border-line-divider pt-3 text-[13px] text-ink-muted2">{{ t('Nothing on this account yet.', 'Aún no hay movimientos en esta cuenta.') }}</p>
    <template v-else>
      <!-- Scrolls sideways on a phone rather than squeezing every column. -->
      <div ref="list" class="overflow-x-auto">
        <table class="w-full text-[13.5px] sm:min-w-[640px]">
          <thead class="border-b border-line-divider text-left text-[13px] text-ink-muted2">
            <tr>
              <th class="w-[84px] py-2 pr-2 font-normal sm:w-[112px] sm:pr-3">{{ t('Date', 'Fecha') }}</th>
              <th class="px-2 py-2 font-normal sm:px-3">{{ t('Entry', 'Concepto') }}</th>
              <th class="hidden w-[120px] px-3 py-2 font-normal sm:table-cell">{{ t('Number', 'Número') }}</th>
              <th class="px-2 py-2 text-right font-normal sm:w-[104px] sm:px-3">{{ t('Amount', 'Importe') }}</th>
              <th class="px-2 py-2 font-normal sm:w-[170px] sm:px-3">{{ t('Payment', 'Pago') }}</th>
              <th class="w-5 py-2 sm:w-[34px]"><span class="sr-only">{{ t('Open', 'Abrir') }}</span></th>
            </tr>
          </thead>
          <template v-for="g in groups" :key="g.key">
            <tbody>
              <tr v-if="g.name" data-cy="ledger-group">
                <td colspan="6" class="border-b border-line-divider pb-2 pt-6">
                  <span class="text-[13.5px] font-medium text-ink-900">{{ g.name }}</span>
                  <span class="ml-2 text-[13px] text-ink-muted2">{{ g.entries.length }} {{ g.entries.length === 1 ? t('entry', 'movimiento') : t('entries', 'movimientos') }}</span>
                </td>
              </tr>
              <template v-for="e in g.entries" :key="e.key">
                <tr class="cursor-pointer hover:bg-surface-subtle" :class="expandedKey === e.key ? '' : 'border-b border-line-divider'" data-cy="ledger-row" @click="toggleExpanded(e.key)">
                  <td class="whitespace-nowrap py-3.5 pr-2 align-top sm:pr-3 text-ink-muted2" :class="e.row.voided ? 'opacity-60' : ''">{{ formatShortDateYear(e.row.date) }}</td>
                  <td class="px-2 py-3.5 align-top sm:px-3">
                    <!-- The whole row toggles on click; this button is what a
                         keyboard and a screen reader reach it by. Its click
                         bubbles to the row, so it carries no handler of its own. -->
                    <button type="button" class="flex w-full min-w-0 flex-col rounded-ctlSm text-left outline-none focus-visible:shadow-focus" :class="e.row.voided ? 'opacity-60' : ''" :aria-expanded="expandedKey === e.key">
                      <span class="text-ink-900" :class="expandedKey === e.key ? 'font-medium' : ''"><span :class="plainReceipt(e) ? 'sr-only' : ''">{{ e.row.description }}<template v-if="e.row.sub"> · </template></span>{{ e.row.sub }}</span>
                      <!-- On a phone the number has no column of its own. -->
                      <span v-if="e.row.ref" class="whitespace-nowrap text-[13px] tabular-nums text-ink-muted2 sm:hidden">{{ e.row.ref }}</span>
                      <span v-if="e.row.note" class="text-[13px] text-ink-muted2">{{ e.row.note }}</span>
                    </button>
                  </td>
                  <td class="hidden whitespace-nowrap px-3 py-3.5 align-top tabular-nums text-ink-muted2 sm:table-cell">{{ e.row.ref }}</td>
                  <td data-cy="ledger-amount" class="whitespace-nowrap px-2 py-3.5 text-right align-top tabular-nums sm:px-3" :class="e.row.voided || e.row.noMoneyMoved ? 'text-ink-muted2' : 'text-ink-900'">{{ e.amountText }}</td>
                  <td class="px-2 py-3.5 align-top text-ink-muted2 sm:px-3">
                    <span data-cy="ledger-status" class="block" :class="paidQuietly(e) ? 'sr-only' : e.statusClass" :title="e.row.statusTitle">{{ e.row.statusText }}</span>
                    <span data-cy="ledger-paid-with" class="block">{{ e.paidWith === '—' && e.row.statusText ? '' : e.paidWith }}</span>
                  </td>
                  <td class="py-3.5 text-right align-top">
                    <PatientsLedgerIcon name="chevron" class="ml-auto mt-0.5 h-3.5 w-3.5 text-ink-muted2 transition-transform" :class="expandedKey === e.key ? 'rotate-90' : ''" />
                  </td>
                </tr>
                <tr v-if="expandedKey === e.key" class="border-b border-line-divider">
                  <td class="hidden sm:table-cell" />
                  <td colspan="5" class="pb-5 pt-0.5 sm:px-3" data-cy="ledger-row-detail">
                    <div class="grid gap-x-8 gap-y-5 md:grid-cols-2">
                      <div class="min-w-0">
                        <p class="text-[13px] text-ink-muted2">{{ t('Lines', 'Líneas') }}</p>
                        <dl class="mt-1.5 flex flex-col gap-1 text-[13px]">
                          <div v-for="(d, i) in e.row.detail" :key="i" class="flex items-baseline justify-between gap-4">
                            <dt class="text-ink-900">{{ d.label }}</dt>
                            <dd class="min-w-0 break-words text-right tabular-nums text-ink-900">{{ d.value }}</dd>
                          </div>
                        </dl>
                      </div>
                      <div v-if="e.row.invoiceId || e.payments.length" class="min-w-0">
                        <p class="text-[13px] text-ink-muted2">{{ t('Paid', 'Pagado') }}</p>
                        <ul v-if="e.payments.length" class="mt-0.5 flex flex-col">
                          <li v-for="p in e.payments" :key="p.key" data-cy="ledger-payment" class="flex items-center justify-between gap-3 text-[13px]">
                            <span class="min-w-0 py-1">
                              <span class="text-ink-900">{{ methodLabel(p.paymentMethod ?? '') }}</span>
                              <span class="text-ink-muted2"> · {{ formatShortDateYear(p.paidAt ?? p.date) }} · {{ p.recordedBy }}<template v-if="p.note"> · {{ p.note }}</template></span>
                            </span>
                            <span class="flex shrink-0 items-center gap-1">
                              <span class="tabular-nums text-ink-900">{{ money(p.paymentAmountCents ?? 0) }}</span>
                              <PatientsLedgerMenu v-if="rowActions[p.key]?.length" :groups="rowActions[p.key]" :name="p.ref" cy="ledger-payment-actions" />
                            </span>
                          </li>
                        </ul>
                        <p v-else class="mt-1.5 text-[13px] text-ink-muted2">{{ t('No payments yet.', 'Sin pagos todavía.') }}</p>
                      </div>
                    </div>
                    <div v-if="rowActions[e.key]?.length" class="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                      <template v-for="a in rowButtons(e.key)" :key="a.key">
                        <span v-if="a.textOnly" class="text-[13px] text-ink-muted2" :data-cy="a.dataCy">{{ a.label }}</span>
                        <span v-else :title="a.disabled ? a.title : undefined" class="inline-flex">
                          <UiBtn :variant="a.tone === 'primary' ? 'secondary' : 'link'" :tone="a.tone === 'primary' ? undefined : 'ink'" :size="a.tone === 'primary' ? 'sm' : undefined" :class="a.tone === 'primary' ? '' : 'underline decoration-line-control underline-offset-[3px]'" :to="a.to" :disabled="a.disabled" :data-cy="a.dataCy" @click="a.run?.()">
                            <span>{{ a.label }}</span>
                            <!-- The space is inside the expression on purpose: a
                                 leading literal space here is trimmed by the
                                 template compiler. -->
                            <span v-if="a.amount" class="tabular-nums">{{ ` ${a.amount}` }}</span>
                          </UiBtn>
                        </span>
                      </template>
                      <PatientsLedgerMenu v-if="rowMenu(e.key).length" :groups="rowMenu(e.key)" :name="e.row.ref" cy="ledger-row-actions" />
                      <p v-for="h in rowHints(e.key)" :key="h" class="w-full text-[13px] text-ink-muted2">{{ h }}</p>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </template>
        </table>
      </div>
      <p v-if="matching.length === 0" class="py-3.5 text-[13px] text-ink-muted2">{{ t('None like that.', 'No hay ninguno así.') }}</p>

      <div class="flex flex-wrap items-center gap-x-6 gap-y-1 pt-3 text-[13px] text-ink-muted2">
        <span data-cy="ledger-count">{{ matching.length }} {{ matching.length === 1 ? t('entry', 'movimiento') : t('entries', 'movimientos') }}</span>
        <UiBtn v-if="shown.length < matching.length" variant="link" tone="ink" class="underline decoration-line-control underline-offset-[3px]" data-cy="ledger-show-all" @click="showAll = true">{{ t('Show all', 'Ver todos') }}</UiBtn>
        <span class="ml-auto">{{ t('Lifetime', 'Total histórico') }} <span class="tabular-nums">{{ money(lifetimeCents) }}</span></span>
        <span :class="outstandingCents > 0 ? 'text-danger-text' : ''">{{ t('Outstanding', 'Pendiente') }} <span class="tabular-nums">{{ money(outstandingCents) }}</span></span>
      </div>
    </template>
  </section>

  <PatientsSuperbillDialog v-if="superbillOpen" :patient-id="patientId" @close="superbillOpen = false" />
  <PatientsCreditTransferDialog v-if="transferModalOpen" :patient-id="patientId" :spendable-credit-cents="spendableCreditCents" @transferred="onCreditTransferred" @close="transferModalOpen = false" />
  <PatientsPaymentMethodDialog v-if="methodDialog" :current="methodDialog.current" @save="saveMethod" @close="methodDialog = null" />
  <PatientsPaymentDateDialog
    v-if="dateDialog"
    :payment-id="dateDialog.paymentId"
    :current="dateDialog.current"
    :method="dateDialog.method"
    :min="dateDialog.min"
    :max="dateDialog.max"
    @save="saveDate"
    @close="dateDialog = null"
  />

  <PatientsRefundDialog
    v-if="refundDialog"
    :invoice-id="refundDialog.invoiceId"
    :payment-id="refundDialog.paymentId"
    :max-cents="refundDialog.maxCents"
    :method="refundDialog.method"
    :collected-by-go-cardless="!!refundDialog.paymentId && !!gocardlessPaymentIds?.includes(refundDialog.paymentId)"
    :receipt-go-cardless="refundDialog.receiptGoCardless"
    @save="saveRefund"
    @close="refundDialog = null"
  />
  <SendDocument v-if="sendingReceipt" :id="sendingReceipt" kind="invoice" :patient-id="patientId" :title="t('Send receipt', 'Enviar recibo')" @close="sendingReceipt = null" />
</template>
