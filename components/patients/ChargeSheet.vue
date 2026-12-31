<script setup lang="ts">
// Cobrar: everything that brings money in, behind the tab's one button.
//
// It opens on what they owe -- which receipt, how they pay it, and one button
// that says the amount. A payment link is one more way to pay, not a button of
// its own. «Something else» sells a bono or a product, takes credit on
// account, redeems a gift voucher; and the saved card and the direct debit,
// which almost nobody uses, are one line at the bottom of it.
//
// Those other forms belong to the Money tab, which has their data: it hands
// each one over in the slot named after its view.
import { formatMoney } from '~/utils/money'
import { todayPaymentDate } from '~/utils/paymentDate'
import type { ChargeView } from '~/types/chargeSheet'
import type { SendChannel } from '~/utils/sendRoutes'
import type { TakePaymentInput } from '../../composables/useTakePayment'

const props = defineProps<TakePaymentInput & {
  /** What each receipt was for, by its id. */
  descriptions: Record<string, string[]>
  /** When each receipt still owed was made, by its id. */
  madeAt: Record<string, string>
  /** The account is still on its way: nothing is known to be owed or not. */
  loading: boolean
  canTakePayments: boolean
  canSellBonos: boolean
  canSellProducts: boolean
  /** The clinic takes cards online, so a payment link can be paid. */
  takesCards: boolean
  /** The last line of «Something else»; it depends on what is already saved. */
  cardLine: string
}>()
const emit = defineEmits<{ close: []; taken: [keepOpen: boolean]; linkSent: [SendChannel] }>()
const view = defineModel<ChargeView>('view', { default: 'start' })

const t = useT()
const { formatShortDate } = useDates()

const { paymentMethods, defaultMethod, invoiceId, taking, error, date, rows, reset, addRow, removeRow, centsOf, totalCents, dueCents, split, leftOverCents, takePayment } = useTakePayment(props, (keepOpen) => emit('taken', keepOpen))

const owes = computed(() => props.unpaidInvoices.length > 0)
const waiting = computed(() => view.value === 'start' && props.loading && !owes.value)
const paying = computed(() => view.value === 'start' && !waiting.value && owes.value)
// With nothing owed there is no first question to ask.
const choosing = computed(() => view.value === 'other' || (view.value === 'start' && !waiting.value && !owes.value))

// -- What -------------------------------------------------------------------
const SHOWN = 5
const allReceipts = ref(false)
const receipts = computed(() => {
  const chosen = props.unpaidInvoices.findIndex((i) => i.id === invoiceId.value)
  const list = allReceipts.value || chosen >= SHOWN ? props.unpaidInvoices : props.unpaidInvoices.slice(0, SHOWN)
  return list.map((i) => ({
    value: i.id,
    label: props.descriptions[i.id]?.join(', ') || i.invoice_number,
    note: [props.descriptions[i.id]?.length ? i.invoice_number : '', props.madeAt[i.id] ? formatShortDate(props.madeAt[i.id]) : ''].filter(Boolean).join(' · '),
    end: formatMoney(props.owedOnReceipt.get(i.id) ?? i.total_cents),
    cy: 'charge-receipt',
  }))
})
const fieldValue = (cents: number) => (cents / 100).toFixed(2)
// Another receipt: what is owed on that one, paid the same way.
function chooseReceipt(id?: string) {
  if (!id) return
  invoiceId.value = id
  const method = rows.value[0]?.method ?? defaultMethod.value
  reset(fieldValue(method === 'credit' ? Math.min(dueCents.value, props.spendableCreditCents) : dueCents.value), method)
  if (method === 'credit' && props.spendableCreditCents < dueCents.value) amountOpen.value = true
}
// The one that was chosen has just been paid, here or on another screen.
watch(() => props.unpaidInvoices, (list) => {
  if (invoiceId.value && list.length && !list.some((i) => i.id === invoiceId.value)) chooseReceipt(list[0].id)
})

// -- How --------------------------------------------------------------------
const LINK = 'link'
const linkable = computed(() => props.takesCards && dueCents.value >= 50)
const byLink = ref(!props.canTakePayments)
const splitting = computed(() => rows.value.length > 1)
const hasCredit = computed(() => props.spendableCreditCents > 0)
const ways = computed(() => {
  const list: { value: string; label: string; end?: string; disabled?: boolean; cy: string }[] = []
  if (props.canTakePayments) {
    for (const m of paymentMethods.value) list.push({ value: m.key, label: m.name, cy: `charge-method-${m.key}` })
    // Not one of the configured methods: this spends the patient's own
    // balance rather than taking money. Always there, so "no credit" is never
    // mistaken for "cannot be done here".
    list.push({ value: 'credit', label: t('Credit on account', 'Crédito en cuenta'), end: hasCredit.value ? formatMoney(props.spendableCreditCents) : t('No credit', 'Sin crédito'), disabled: !hasCredit.value, cy: 'charge-method-credit' })
  }
  if (linkable.value) list.push({ value: LINK, label: t('Payment link', 'Enlace de pago'), end: t('They pay it on their phone', 'Lo paga desde su móvil'), cy: 'charge-method-link' })
  return list
})
const way = computed<string | undefined>({
  get: () => (byLink.value ? LINK : rows.value[0]?.method),
  set: (key) => {
    byLink.value = key === LINK
    if (!key || key === LINK) return
    const row = rows.value[0]
    // Credit that does not reach the whole of it pays what it can, in sight.
    if (key === 'credit' && centsOf(row) > props.spendableCreditCents) {
      row.amount = fieldValue(props.spendableCreditCents)
      amountOpen.value = true
    }
    row.method = key
  },
})
watch(linkable, (can) => {
  if (!can && props.canTakePayments) byLink.value = false
})

const amountOpen = ref(false)
const dateOpen = ref(false)
function startSplit() {
  byLink.value = false
  amountOpen.value = false
  addRow()
}
// Two payments make one amount: the second is the rest, until it is typed.
const secondTyped = ref(false)
function typeAmount(i: number, value: string | number | undefined) {
  rows.value[i].amount = String(value ?? '')
  if (i > 0) secondTyped.value = true
  else if (rows.value.length === 2 && !secondTyped.value) rows.value[1].amount = dueCents.value > centsOf(rows.value[0]) ? fieldValue(dueCents.value - centsOf(rows.value[0])) : ''
}
function dropRow(i: number) {
  removeRow(i)
  if (rows.value.length === 1) {
    secondTyped.value = false
    rows.value[0].amount = fieldValue(dueCents.value)
  }
}
const link = ref<{ send: () => void; copy: () => void; canSend: boolean; busy: boolean; link: string | null; nowhere: boolean } | null>(null)

// -- Getting about ----------------------------------------------------------
const titles = computed<Record<ChargeView, string>>(() => ({
  start: t('Take payment', 'Cobrar'),
  other: owes.value ? t('Something else', 'Otra cosa') : t('Take payment', 'Cobrar'),
  bono: t('A bono', 'Un bono'),
  product: t('A product', 'Un producto'),
  credit: t('Credit on account', 'Crédito en cuenta'),
  gift: t('Redeem a gift voucher', 'Canjear un bono regalo'),
  card: t('How they pay', 'Cómo paga'),
}))
const back = computed<ChargeView | null>(() => (view.value === 'start' ? null : view.value === 'other' ? 'start' : 'other'))
const canBack = computed(() => (view.value === 'other' ? owes.value : !!back.value))
const others = computed(() => [
  ...(props.canSellBonos ? [{ to: 'bono' as const, label: t('A bono', 'Un bono'), note: '', cy: 'charge-bono' }] : []),
  ...(props.canTakePayments && props.canSellProducts ? [{ to: 'product' as const, label: t('A product', 'Un producto'), note: '', cy: 'charge-product' }] : []),
  ...(props.canTakePayments
    ? [
        { to: 'credit' as const, label: t('Credit on account', 'Crédito en cuenta'), note: t('They pay now and spend it later', 'Paga ahora y lo gasta más adelante'), cy: 'charge-credit' },
        { to: 'gift' as const, label: t('Redeem a gift voucher', 'Canjear un bono regalo'), note: t('Already paid: only its code is asked for', 'Ya está pagado: solo se pide el código'), cy: 'charge-gift' },
      ]
    : []),
])
const dirty = computed(() => splitting.value || amountOpen.value || dateOpen.value || ['bono', 'product', 'credit', 'gift'].includes(view.value))
const wide = computed(() => ['bono', 'product', 'card'].includes(view.value))

const H3 = 'pb-3 text-[14px] font-medium text-ink-900'
const ROW = 'flex w-full items-center gap-3 border-t border-line-divider py-3 text-left text-[13px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:shadow-focus'
const TEXT_LINK = 'underline decoration-line-control underline-offset-[3px]'
const fieldId = useId()
</script>

<template>
  <UiSheet :title="titles[view]" :width="wide ? 'md' : 'sm'" :busy="taking" :keep-on-backdrop="dirty" cy="charge-sheet" @close="emit('close')">
    <template #title>
      <span class="flex items-center gap-1.5">
        <UiIconBtn v-if="canBack" icon="chevron-left" class="-ml-2" :label="t('Back', 'Volver')" data-cy="charge-back" @click="view = back!" />
        <span class="truncate">{{ titles[view] }}</span>
      </span>
    </template>

    <p v-if="error" role="alert" class="pb-4 text-[13px] text-danger-text" data-cy="charge-error">{{ error }}</p>
    <PatientsExcessCreditNotice v-if="leftOverCents > 0" :patient-id="patientId" :cents="leftOverCents" @used="emit('taken', true)" @close="emit('close')" />

    <div v-else-if="waiting" class="space-y-3 pt-2"><UiSkeleton v-for="i in 4" :key="i" class="h-9 w-full rounded-ctl" /></div>

    <form v-else-if="paying" :id="`${fieldId}-pay`" class="space-y-8 pt-1" data-cy="charge-pay" novalidate @submit.prevent="takePayment">
      <section>
        <h3 :class="H3">{{ t('What', 'Qué') }}</h3>
        <UiRadioRows :model-value="invoiceId" :options="receipts" :label="t('What', 'Qué')" @update:model-value="chooseReceipt" />
        <button v-if="receipts.length < unpaidInvoices.length" type="button" :class="ROW" @click="allReceipts = true">{{ t(`${unpaidInvoices.length - receipts.length} more`, `${unpaidInvoices.length - receipts.length} más`) }}</button>
        <button type="button" :class="ROW" data-cy="charge-other" @click="view = 'other'">
          <span class="flex-1">{{ t('Something else', 'Otra cosa') }}</span><UiChevron dir="right" class="!h-3.5 !w-3.5 text-ink-muted2" />
        </button>
      </section>

      <section>
        <h3 :class="H3">{{ t('How they pay', 'Cómo paga') }}</h3>
        <template v-if="splitting">
          <div v-for="(row, i) in rows" :key="i" class="flex items-center gap-2 border-t border-line-divider py-2.5">
            <UiInput :model-value="row.amount" type="number" min="0" step="0.01" class="w-28 tabular-nums" :aria-label="t(`Amount ${i + 1}`, `Importe ${i + 1}`)" data-cy="charge-amount" @update:model-value="typeAmount(i, $event as string)" />
            <UiSelect v-model="row.method" class="min-w-0 flex-1" :aria-label="t(`Method ${i + 1}`, `Forma de pago ${i + 1}`)" data-cy="charge-method">
              <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
              <option value="credit" :disabled="!hasCredit">{{ t('Credit on account', 'Crédito en cuenta') }} ({{ hasCredit ? formatMoney(spendableCreditCents) : t('No credit', 'Sin crédito') }})</option>
            </UiSelect>
            <UiIconBtn icon="close" :label="t('Remove', 'Quitar')" @click="dropRow(i)" />
          </div>
          <p class="flex justify-between border-t border-line-divider pt-3 text-[13px] text-ink-900"><span>{{ t('Total', 'Total') }}</span><span class="tabular-nums" data-cy="charge-total">{{ formatMoney(totalCents) }}</span></p>
        </template>
        <UiRadioRows v-else v-model="way" :options="ways" :label="t('How they pay', 'Cómo paga')">
          <template #link><PatientsChargeLink ref="link" :receipt-id="invoiceId" :patient-id="patientId" @sent="emit('linkSent', $event)" /></template>
        </UiRadioRows>

        <div v-if="!byLink" class="border-t border-line-divider pt-3">
          <div v-if="amountOpen && !splitting" class="pb-3">
            <label :for="`${fieldId}-amount`" class="block pb-1.5 text-[13px] text-ink-muted">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
            <UiInput :id="`${fieldId}-amount`" v-model="rows[0].amount" type="number" min="0" step="0.01" class="w-36 tabular-nums" data-cy="charge-amount" />
          </div>
          <div v-if="dateOpen" class="pb-3">
            <label :for="`${fieldId}-date`" class="block pb-1.5 text-[13px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
            <UiDateInput :id="`${fieldId}-date`" v-model="date" :max="todayPaymentDate()" data-cy="take-payment-date" />
          </div>
          <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
            <UiBtn variant="link" tone="ink" :class="TEXT_LINK" data-cy="charge-split" @click="splitting ? addRow() : startSplit()">{{ splitting ? t('Add another payment', 'Añadir otro pago') : t('Split into two payments', 'Dividir en dos pagos') }}</UiBtn>
            <UiBtn v-if="!amountOpen && !splitting" variant="link" tone="ink" :class="TEXT_LINK" data-cy="charge-amount-open" @click="amountOpen = true">{{ t('Another amount', 'Otro importe') }}</UiBtn>
            <span v-if="!dateOpen" class="ml-auto text-ink-muted2">{{ t('Date:', 'Fecha:') }} <UiBtn variant="link" tone="ink" inline :class="TEXT_LINK" data-cy="charge-date-open" @click="dateOpen = true">{{ t('today', 'hoy') }}</UiBtn></span>
          </div>
          <p v-if="split.accountCents > 0 && !split.creditOver" class="pt-3 text-[13px] text-ink-muted" data-cy="payment-excess">
            {{ t(`${formatMoney(dueCents)} pays this receipt and ${formatMoney(split.accountCents)} stays as the patient’s credit.`, `${formatMoney(dueCents)} pagan este recibo y ${formatMoney(split.accountCents)} quedan como saldo a favor.`) }}
          </p>
        </div>
      </section>
    </form>

    <div v-else-if="choosing" class="pt-1" data-cy="charge-others">
      <p v-if="!owes" class="pb-6 text-[13px] text-ink-muted" data-cy="charge-nothing-owed">{{ t('Nothing outstanding.', 'Nada pendiente.') }}</p>
      <template v-if="others.length">
        <h3 v-if="!owes" :class="H3">{{ t('What', 'Qué') }}</h3>
        <button v-for="o in others" :key="o.to" type="button" :class="ROW" :data-cy="o.cy" @click="view = o.to">
          <span class="flex min-w-0 flex-1 flex-col gap-0.5"><span>{{ o.label }}</span><span v-if="o.note" class="text-[12.5px] text-ink-muted">{{ o.note }}</span></span>
          <UiChevron dir="right" class="!h-3.5 !w-3.5 shrink-0 text-ink-muted2" />
        </button>
      </template>
      <p class="border-t border-line-divider pt-6 text-[13px]"><UiBtn variant="link" tone="ink" :class="TEXT_LINK" data-cy="charge-card" @click="view = 'card'">{{ cardLine }}</UiBtn></p>
    </div>

    <slot v-else :name="view" />

    <template #footer>
      <template v-if="paying && !leftOverCents && byLink">
        <UiBtn v-if="link?.link" :variant="link.nowhere ? 'primary' : 'link'" :tone="link.nowhere ? undefined : 'ink'" :class="link.nowhere ? 'order-last' : 'mr-auto underline'" data-cy="send-copy" @click="link.copy()">{{ t('Copy link', 'Copiar enlace') }}</UiBtn>
        <UiBtn @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn v-if="!link?.nowhere" variant="primary" :loading="link?.busy" :disabled="!link?.canSend" data-cy="send-submit" @click="link?.send()">{{ t('Send link', 'Enviar enlace') }}</UiBtn>
      </template>
      <template v-else-if="paying && !leftOverCents">
        <UiBtn :disabled="taking" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn type="submit" :form="`${fieldId}-pay`" variant="primary" :loading="taking" :disabled="!invoiceId || totalCents <= 0" data-cy="charge-submit">{{ t(`Take ${formatMoney(totalCents)}`, `Cobrar ${formatMoney(totalCents)}`) }}</UiBtn>
      </template>
      <UiBtn v-else data-cy="charge-close" @click="emit('close')">{{ t('Close', 'Cerrar') }}</UiBtn>
    </template>
  </UiSheet>
</template>
