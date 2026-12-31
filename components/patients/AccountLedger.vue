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
import type { LedgerAction } from '~/types/accountLedger'

// The rows and what they are built from: utils/ledgerRows.ts.
type InvoiceRow = LedgerSourceInvoice
type PaymentRow = LedgerSourcePayment
type PackageSessionRow = LedgerSourceSession
type CreditRow = LedgerSourceCredit
type SharedBonoDraw = LedgerSharedBonoDraw

const props = defineProps<{
  patientId: string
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
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
useDismissOnOutside(menuRoot, menuOpen)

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
  closeMenu: () => (menuOpen.value = false),
})

// The ledger scrolls inside its own box, so a row opened near its bottom
// would open out of sight: its payments and its buttons below the fold, with
// nothing to say they are there. Bring the opened panel into view.
const scroller = ref<HTMLElement | null>(null)
function toggleExpanded(key: string) {
  expandedKey.value = expandedKey.value === key ? null : key
  if (expandedKey.value === null) return
  nextTick(() => scroller.value?.querySelector('[data-cy=ledger-row-detail]')?.scrollIntoView({ block: 'nearest' }))
}

type LedgerEntry = (typeof entries.value)[number]

// --- Everything together, or by bono --------------------------------------------
// What PracticeHub calls "By care plan": the bono a row belongs to -- its
// purchase, its sessions, the visits drawn from it -- under the bono's name,
// and everything else together after it.
type LedgerView = 'all' | 'bono'
const view = ref<LedgerView>('all')
const hasBonoRows = computed(() => entries.value.some((e) => e.row.bonoKey))
const groups = computed(() => {
  if (view.value === 'all' || !hasBonoRows.value) return [{ key: 'all', name: '', entries: entries.value }]
  const byBono = new Map<string, { key: string; name: string; entries: LedgerEntry[] }>()
  const rest: LedgerEntry[] = []
  for (const e of entries.value) {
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
const views = computed(() => [
  { key: 'all' as const, label: t('All', 'Todo'), count: entries.value.length },
  { key: 'bono' as const, label: t('By bono', 'Por bono'), count: null },
])

function actionLook(a: LedgerAction) {
  if (a.tone === 'primary') return { variant: 'primary', size: 'sm' } as const
  if (a.tone === 'danger') return { variant: 'ghost', tone: 'danger', size: 'sm' } as const
  return { size: 'sm' } as const
}
function menuItemClass(a: LedgerAction) {
  const base = 'flex h-9 w-full items-center gap-2.5 rounded-ctlSm px-2.5 text-left text-[13px] outline-none disabled:opacity-50 touch:h-11'
  if (a.tone === 'primary') return `${base} font-semibold text-brand-text hover:bg-brand-tint focus-visible:bg-brand-tint`
  if (a.tone === 'danger') return `${base} text-danger-text hover:bg-danger-bg focus-visible:bg-danger-bg`
  return `${base} text-ink-700 hover:bg-surface-subtle focus-visible:bg-surface-subtle`
}

// --- The row's "…" menu -----------------------------------------------------
// Fixed to the viewport rather than absolute in its cell: the ledger scrolls
// inside a 420px box, and an absolute menu on one of the last rows opened
// below the box's edge and was clipped.
const rowMenuKey = ref<string | null>(null)
const rowMenuStyle = ref<Record<string, string>>({})
const rowMenuRoot = ref<HTMLElement | null>(null)
const rowMenuOpen = computed({
  get: () => rowMenuKey.value !== null,
  set: (open: boolean) => {
    if (!open) rowMenuKey.value = null
  },
})
useDismissOnOutside(rowMenuRoot, rowMenuOpen)
function setRowMenuRoot(key: string, el: unknown) {
  if (key === rowMenuKey.value) rowMenuRoot.value = el as HTMLElement | null
}
function toggleRowMenu(key: string, e: MouseEvent) {
  if (rowMenuKey.value === key) {
    rowMenuKey.value = null
    return
  }
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const viewport = document.documentElement
  const right = `${viewport.clientWidth - box.right}px`
  // Opens upwards when there is not room for a full menu below the button.
  rowMenuStyle.value = viewport.clientHeight - box.bottom < 320 && box.top > viewport.clientHeight - box.bottom ? { bottom: `${viewport.clientHeight - box.top + 4}px`, right } : { top: `${box.bottom + 4}px`, right }
  rowMenuKey.value = key
  nextTick(() => rowMenuRoot.value?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true }))
}
function runMenuAction(a: LedgerAction) {
  rowMenuKey.value = null
  a.run?.()
}
function onRowMenuKeydown(e: KeyboardEvent) {
  const items = Array.from(rowMenuRoot.value?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])
  if (items.length === 0) return
  const at = items.indexOf(document.activeElement as HTMLElement)
  const go = (i: number) => {
    e.preventDefault()
    items[(i + items.length) % items.length]?.focus()
  }
  if (e.key === 'ArrowDown') go(at + 1)
  else if (e.key === 'ArrowUp') go(at - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(items.length - 1)
  else if (e.key === 'Tab') rowMenuKey.value = null
}
// A fixed menu stays where it opened while the ledger scrolls under it, so
// any scroll closes it.
function closeRowMenu() {
  rowMenuKey.value = null
}
onMounted(() => window.addEventListener('scroll', closeRowMenu, true))
onBeforeUnmount(() => window.removeEventListener('scroll', closeRowMenu, true))
// In the staff member's language. toLocaleDateString(undefined) took the
// browser's, so a Spanish front desk on an English-language Mac read "28 Oct".
const { formatShortDateYear } = useDates()
function newInvoice() {
  menuOpen.value = false
  navigateTo(`/billing/new?patient_id=${props.patientId}`)
}
function addCredit() {
  menuOpen.value = false
  emit('addCredit')
}
function takePayment() {
  menuOpen.value = false
  emit('takePayment')
}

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
    expandedKey.value = row.key
    openRefundModal(invoiceId, row.refundableCents ?? 0)
  },
  { immediate: true },
)

// --- Superbill (US): the visits in a period, coded for insurance. ---
const superbillOpen = ref(false)
function openSuperbill() {
  menuOpen.value = false
  superbillOpen.value = true
}

// --- Statement: a PDF of this whole ledger, mirroring the invoice
// download/send pattern (pages/billing/[id].vue, server/utils/invoiceData.ts). ---
async function downloadStatement() {
  menuOpen.value = false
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
  <section class="rounded-card border border-line bg-surface" :aria-label="t('Account ledger', 'Libro de cuenta')">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pb-3 pt-4">
      <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
        <p class="text-[15px] font-semibold tracking-[-0.012em] text-ink-900">{{ t('Account ledger', 'Libro de cuenta') }}</p>
        <div v-if="rows.length > 0 && hasBonoRows" role="group" :aria-label="t('Show', 'Mostrar')" class="inline-flex gap-0.5 rounded-ctl bg-chip-bg p-[3px]">
          <button
            v-for="v in views"
            :key="v.key"
            type="button"
            class="inline-flex h-7 items-center gap-1.5 rounded-ctlSm px-3 text-[12.5px] font-normal outline-none focus-visible:shadow-focus touch:h-9"
            :class="view === v.key ? 'bg-surface text-ink-700 ring-1 ring-line' : 'text-ink-muted hover:text-ink-700'"
            :aria-pressed="view === v.key"
            :data-cy="`ledger-view-${v.key}`"
            @click="view = v.key"
          >
            {{ v.label }}
          </button>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span v-if="statementMessage" class="text-[12px] text-ink-faint">{{ statementMessage }}</span>
        <!-- Everything that acts on the account rather than on one row, in one
             place: what a row can do is inside the row. -->
        <div ref="menuRoot" class="relative">
          <button
            type="button"
            class="inline-flex h-8 w-8 items-center justify-center rounded-ctl border border-line-control bg-surface text-ink-700 outline-none hover:border-line-controlHover hover:bg-surface-subtle focus-visible:shadow-focus touch:h-10 touch:w-10"
            :class="menuOpen ? 'border-line-controlHover bg-chip-bg' : ''"
            data-cy="ledger-menu"
            :aria-label="t('Account ledger actions', 'Acciones del libro de cuenta')"
            :aria-expanded="menuOpen"
            @click="menuOpen = !menuOpen"
          >
            <PatientsLedgerIcon name="dots" class="h-[18px] w-[18px]" />
          </button>
          <div v-if="menuOpen" class="absolute right-0 z-10 mt-1 w-56 rounded-ctl border border-line bg-surface p-1 shadow-popover">
            <button type="button" data-cy="ledger-new-receipt" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="newInvoice">{{ t('New receipt', 'Nuevo recibo') }}</button>
            <button v-if="canTakePayments" type="button" data-cy="ledger-new-payment" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="takePayment">{{ t('New payment', 'Nuevo pago') }}</button>
            <button v-if="canTakePayments" type="button" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="addCredit">{{ t('Add credit', 'Añadir crédito') }}</button>
            <button v-if="spendableCreditCents > 0" type="button" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="openTransferCredit">
              {{ t('Transfer credit', 'Transferir crédito') }}
            </button>
            <div class="my-1 border-t border-line-divider"></div>
            <button type="button" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="downloadStatement">{{ t('Download statement', 'Descargar extracto') }}</button>
            <button
              type="button"
              class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50"
              data-cy="send-statement"
              :disabled="statementSending || contactBlocked"
              :title="contactBlocked ? t('Not sent to a patient who is under age or marked do not contact', 'No se envía a un paciente menor de edad o marcado como no contactar') : undefined"
              @click="sendStatement"
            >
              {{ statementSending ? t('Sending…', 'Enviando…') : t('Send statement', 'Enviar extracto') }}
            </button>
            <!-- A clinic in the US: the itemized statement for insurance. -->
            <button v-if="store.region === 'us'" type="button" data-cy="ledger-superbill" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="openSuperbill">
              {{ t('Superbill…', 'Superbill…') }}
            </button>
            <!-- The way OUT to the clinic's receipt list scoped to this
                 patient, for the rarer "show me all their paperwork". -->
            <NuxtLink :to="`/billing?patient=${patientId}`" class="block w-full rounded-ctlSm px-2.5 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="menuOpen = false">
              {{ t('All receipts', 'Todos los recibos') }}
            </NuxtLink>
          </div>
        </div>
      </div>
    </div>

    <div v-if="rows.length === 0" class="border-t border-line-divider p-8 text-center text-[13px] text-ink-faint">{{ t('Nothing on this account yet.', 'Aún no hay movimientos en esta cuenta.') }}</div>
    <!-- Scrolls sideways on a phone rather than squeezing every column. -->
    <div v-else ref="scroller" class="max-h-[520px] overflow-auto border-t border-line">
      <table class="w-full min-w-[720px] text-[13.5px]">
        <thead class="sticky top-0 z-[1] border-b border-line bg-surface text-left text-[12.5px] text-ink-muted">
          <tr>
            <th class="w-[108px] py-2.5 pl-5 pr-2 font-normal">{{ t('Date', 'Fecha') }}</th>
            <th class="px-2 py-2.5 font-normal">{{ t('Entry', 'Concepto') }}</th>
            <th class="w-[112px] px-2 py-2.5 text-right font-normal">{{ t('Amount', 'Importe') }}</th>
            <th class="w-[210px] px-3 py-2.5 font-normal">{{ t('Paid with', 'Pagado con') }}</th>
            <th class="w-[170px] px-2 py-2.5 font-normal">{{ t('Status', 'Estado') }}</th>
            <th class="w-[44px] py-2.5 pl-2 pr-5"><span class="sr-only">{{ t('Open', 'Abrir') }}</span></th>
          </tr>
        </thead>
        <template v-for="g in groups" :key="g.key">
          <tbody>
            <tr v-if="g.name" data-cy="ledger-group">
              <td colspan="6" class="border-b border-line-row px-5 pb-2 pt-4">
                <span class="text-[13.5px] font-medium text-ink-700">{{ g.name }}</span>
                <span class="ml-2 text-[12.5px] text-ink-faint">{{ g.entries.length }} {{ g.entries.length === 1 ? t('entry', 'movimiento') : t('entries', 'movimientos') }}</span>
              </td>
            </tr>
            <template v-for="e in g.entries" :key="e.key">
              <tr
                class="cursor-pointer border-t border-line-row first:border-t-0"
                :class="expandedKey === e.key ? 'bg-surface-subtle' : 'hover:bg-surface-subtle'"
                data-cy="ledger-row"
                @click="toggleExpanded(e.key)"
              >
                <td class="whitespace-nowrap py-3 pl-5 pr-2 align-top text-[13px] text-ink-muted" :class="e.row.voided ? 'opacity-60' : ''">{{ formatShortDateYear(e.row.date) }}</td>
                <td class="px-2 py-3 align-top">
                  <!-- The whole row toggles on click; this button is what a
                       keyboard and a screen reader reach it by. Its click
                       bubbles to the row, so it carries no handler of its own. -->
                  <button type="button" class="flex w-full min-w-0 flex-col rounded-ctlSm text-left outline-none focus-visible:shadow-focus" :class="e.row.voided ? 'opacity-60' : ''" :aria-expanded="expandedKey === e.key">
                    <span class="text-ink-700">{{ e.row.description }}<template v-if="e.row.sub"> · {{ e.row.sub }}</template></span>
                    <span class="truncate text-[12px] text-ink-faint" :title="[e.row.ref, e.row.note].filter(Boolean).join(' · ')"><span class="tabular-nums">{{ e.row.ref }}</span><template v-if="e.row.note"> · {{ e.row.note }}</template></span>
                  </button>
                </td>
                <td data-cy="ledger-amount" class="whitespace-nowrap px-2 py-3 text-right align-top tabular-nums" :class="e.row.voided || e.row.noMoneyMoved ? 'text-ink-faint' : 'text-ink-700'">{{ e.amountText }}</td>
                <td data-cy="ledger-paid-with" class="px-3 py-3 align-top text-[13px] text-ink-muted">{{ e.paidWith }}</td>
                <td data-cy="ledger-status" class="px-2 py-3 align-top text-[13px]" :class="e.statusClass" :title="e.row.statusTitle">{{ e.row.statusText }}</td>
                <td class="py-3 pl-2 pr-5 text-right align-top">
                  <PatientsLedgerIcon name="chevron" class="ml-auto h-3.5 w-3.5 text-ink-faint transition-transform" :class="expandedKey === e.key ? '-rotate-90' : 'rotate-90'" />
                </td>
              </tr>
              <tr v-if="expandedKey === e.key">
                <td colspan="6" class="bg-surface-subtle px-5 pb-4 pt-0" data-cy="ledger-row-detail">
                  <div class="overflow-hidden rounded-card border border-line bg-surface">
                    <div class="grid gap-0 md:grid-cols-2">
                      <div class="min-w-0 px-5 py-4 md:border-r md:border-line-row">
                        <p class="text-[12.5px] text-ink-muted">{{ e.row.description }} <span class="tabular-nums">{{ e.row.ref }}</span></p>
                        <dl class="mt-2 flex flex-col gap-1.5">
                          <div v-for="(d, i) in e.row.detail" :key="i" class="flex items-baseline justify-between gap-4 text-[13px]">
                            <dt class="text-ink-muted">{{ d.label }}</dt>
                            <dd class="min-w-0 break-words text-right text-ink-700">{{ d.value }}</dd>
                          </div>
                        </dl>
                        <div v-if="e.amountText && e.amountText !== '—'" class="mt-2.5 flex items-baseline justify-between gap-4 border-t border-line-row pt-2.5 text-[13px] font-medium text-ink-700">
                          <span>{{ t('Total', 'Total') }}</span>
                          <span class="tabular-nums">{{ e.amountText }}</span>
                        </div>
                      </div>
                      <div v-if="e.row.invoiceId || e.payments.length" class="min-w-0 px-5 py-4">
                        <p class="text-[12.5px] text-ink-muted">{{ t('Paid with', 'Pagado con') }}</p>
                        <ul v-if="e.payments.length" class="mt-2 flex flex-col gap-1">
                          <li v-for="p in e.payments" :key="p.key" data-cy="ledger-payment" class="flex items-center justify-between gap-3 text-[13px]">
                            <span class="min-w-0">
                              <span class="text-ink-700">{{ methodLabel(p.paymentMethod ?? '') }}</span>
                              <span class="text-ink-faint"> · {{ formatShortDateYear(p.paidAt ?? p.date) }} · {{ p.recordedBy }}<template v-if="p.note"> · {{ p.note }}</template></span>
                            </span>
                            <span class="flex shrink-0 items-center gap-1">
                              <span class="tabular-nums text-ink-700">{{ money(p.paymentAmountCents ?? 0) }}</span>
                              <span v-if="rowActions[p.key]?.length" :ref="(el) => setRowMenuRoot(p.key, el)" class="inline-block" @click.stop>
                                <UiIconBtn
                                  icon="more"
                                  data-cy="ledger-payment-actions"
                                  aria-haspopup="menu"
                                  :aria-expanded="rowMenuKey === p.key"
                                  :label="`${t('Actions for', 'Acciones de')} ${p.ref}`"
                                  @click="toggleRowMenu(p.key, $event)"
                                />
                                <div
                                  v-if="rowMenuKey === p.key"
                                  role="menu"
                                  :aria-label="`${t('Actions for', 'Acciones de')} ${p.ref}`"
                                  class="fixed z-30 w-64 rounded-ctl border border-line bg-surface p-1.5 text-left shadow-popover"
                                  :style="rowMenuStyle"
                                  @keydown="onRowMenuKeydown"
                                >
                                  <p class="flex items-center justify-between px-2.5 pb-1.5 pt-1 text-[12px] text-ink-faint">
                                    <span class="truncate">{{ methodLabel(p.paymentMethod ?? '') }}</span>
                                    <span class="tabular-nums">{{ p.ref }}</span>
                                  </p>
                                  <template v-for="(pg, pgi) in rowActions[p.key]" :key="pg.key">
                                    <div v-if="pgi > 0" role="separator" class="mx-1 my-1 border-t border-line-divider"></div>
                                    <template v-for="a in pg.actions" :key="a.key">
                                      <NuxtLink v-if="a.to" role="menuitem" :to="a.to" :data-cy="a.dataCy" :class="menuItemClass(a)" @click="rowMenuKey = null">
                                        <PatientsLedgerIcon :name="a.icon" class="h-4 w-4 shrink-0 text-ink-muted" />{{ a.label }}
                                      </NuxtLink>
                                      <p v-else-if="a.textOnly" class="px-2.5 py-2 text-[12.5px] text-ink-faint" :data-cy="a.dataCy">{{ a.label }}</p>
                                      <span v-else-if="a.disabled && a.title" :title="a.title" class="block">
                                        <button type="button" role="menuitem" disabled :data-cy="a.dataCy" :class="menuItemClass(a)">
                                          <PatientsLedgerIcon :name="a.icon" class="h-4 w-4 shrink-0 text-ink-muted" />
                                          <span>{{ a.label }}</span>
                                        </button>
                                      </span>
                                      <button v-else type="button" role="menuitem" :disabled="a.disabled" :data-cy="a.dataCy" :class="menuItemClass(a)" @click="runMenuAction(a)">
                                        <PatientsLedgerIcon :name="a.icon" class="h-4 w-4 shrink-0" :class="a.tone ? '' : 'text-ink-muted'" />
                                        <span>{{ a.label }}</span>
                                        <span v-if="a.amount" class="ml-auto tabular-nums text-[12px] opacity-80">{{ ` ${a.amount}` }}</span>
                                      </button>
                                    </template>
                                    <p v-if="pg.hint" class="px-2.5 pb-1 text-[11.5px] leading-snug text-ink-faint">{{ pg.hint }}</p>
                                  </template>
                                </div>
                              </span>
                            </span>
                          </li>
                        </ul>
                        <p v-else class="mt-2 text-[13px] text-ink-faint">{{ t('No payments yet.', 'Sin pagos todavía.') }}</p>
                      </div>
                    </div>
                    <div v-if="rowActions[e.key]?.length" class="flex flex-wrap items-start gap-2.5 border-t border-line-row bg-surface-subtle/60 px-5 py-3">
                      <template v-for="(g2, gi) in rowActions[e.key]" :key="g2.key">
                        <span v-if="gi > 0 && !g2.danger" class="mt-1.5 h-5 w-px shrink-0 bg-line-control" aria-hidden="true"></span>
                        <div class="flex flex-col gap-1.5" :class="g2.danger ? 'ml-auto items-end' : ''">
                          <div class="flex flex-wrap items-center gap-2">
                            <template v-for="a in g2.actions" :key="a.key">
                              <UiBtn v-if="a.to" v-bind="actionLook(a)" :to="a.to" :data-cy="a.dataCy">
                                <PatientsLedgerIcon :name="a.icon" class="h-4 w-4 shrink-0 text-ink-muted" />{{ a.label }}
                              </UiBtn>
                              <span v-else-if="a.textOnly" class="inline-flex h-8 items-center text-[12px] text-ink-faint touch:h-10" :data-cy="a.dataCy">{{ a.label }}</span>
                              <span v-else-if="a.disabled && a.title" :title="a.title" class="inline-flex">
                                <UiBtn v-bind="actionLook(a)" disabled :data-cy="a.dataCy">
                                  <PatientsLedgerIcon :name="a.icon" class="h-4 w-4 shrink-0 text-ink-muted" />
                                  <span>{{ a.label }}</span>
                                </UiBtn>
                              </span>
                              <UiBtn v-else v-bind="actionLook(a)" :disabled="a.disabled" :data-cy="a.dataCy" @click="a.run?.()">
                                <PatientsLedgerIcon :name="a.icon" class="h-4 w-4 shrink-0" :class="a.tone ? '' : 'text-ink-muted'" />
                                <span>{{ a.label }}</span>
                                <!-- The space is inside the expression on purpose: a
                                     leading literal space here is trimmed by the
                                     template compiler, and the button's text then
                                     reads "Refund…45,00 €". -->
                                <span v-if="a.amount" class="tabular-nums text-[12px]">{{ ` ${a.amount}` }}</span>
                              </UiBtn>
                            </template>
                          </div>
                          <p v-if="g2.hint" class="max-w-[300px] text-[11.5px] leading-snug text-ink-faint" :class="g2.danger ? 'text-right' : ''">{{ g2.hint }}</p>
                        </div>
                      </template>
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </template>
      </table>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2.5">
        <p class="text-[12px] text-ink-faint" data-cy="ledger-count">
          {{ entries.length }} {{ entries.length === 1 ? t('entry', 'movimiento') : t('entries', 'movimientos') }}
        </p>
        <p class="text-[13px]" :class="outstandingCents > 0 ? 'font-medium text-danger-text' : 'text-ink-muted'">
          {{ t('Outstanding', 'Pendiente') }} <span class="tabular-nums">{{ money(outstandingCents) }}</span>
        </p>
      </div>
    </div>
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
