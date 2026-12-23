<script setup lang="ts">
// Recording a refund from the patient's ledger (AccountLedger): of a whole
// receipt, or of one payment on it. Opens with the full refundable amount
// (the common case); staff can lower it for a partial one. The ledger decides
// what is refundable and which method to start on, and sends what is chosen
// here on as refundInvoice.
// Every amount here is above zero (the most that can still be refunded).
import { formatMoney as money } from '~/utils/money'

const props = defineProps<{
  invoiceId: string | null
  /** Set when refunding one payment rather than the receipt. */
  paymentId: string | null
  maxCents: number
  /** The method to start on: the payment's own, or the account's default. */
  method: string
  /** The payment was collected by GoCardless, so a direct-debit refund really sends the money back. */
  collectedByGoCardless: boolean
  /** A receipt-level refund of a receipt GoCardless collected part of. */
  receiptGoCardless: boolean
}>()
const emit = defineEmits<{
  save: [payload: { amountCents: number; reason: string; method: string; restock: { productId: string; units: number }[] }]
  close: []
}>()

const t = useT()
const supabase = useSupabaseClient()
const { methods: paymentMethods, ensureLoaded } = usePaymentMethods()
ensureLoaded()

const amount = ref((props.maxCents / 100).toFixed(2))
const reason = ref('')
// Which method the money physically went back through -- distinct from "this
// doesn't move money itself" in the text below, which is about this app never calling a
// real refund API. Without this, the refund never showed up in the Income
// report's "By payment method" breakdown or reduced "Total paid" there
// (both read only from `payments`, which a refund never touched), which is
// also what let a refunded, fully-paid invoice leave a phantom credit on the
// patient's balance -- see createRefund's matching payments insert.
// The account's own list, same as taking one.
const method = ref(props.method)
const amountCents = computed(() => Math.round((parseFloat(amount.value) || 0) * 100))

// A direct-debit payment GoCardless collected, refunded "via" direct debit:
// the money really goes back, through /api/gocardless/refunds/create.
const throughGoCardless = computed(() => props.collectedByGoCardless && method.value === 'direct_debit')

// A receipt that sold products (Settings > Products & stock): what can still
// come back to the shelf -- sold on it, less returned against it already --
// offered with the refund, all of it by default. Read from the receipt's own
// stock movements, which is what return_product_stock() checks too.
const products = ref<{ productId: string; name: string; returnable: number; units: number }[]>([])
async function loadProducts(invoiceId: string) {
  const { data } = await supabase
    .from('product_stock_movements')
    .select('product_id, kind, delta, services_products(name)')
    .eq('invoice_id', invoiceId)
    .in('kind', ['sale', 'return'])
  const byProduct = new Map<string, { name: string; returnable: number }>()
  for (const m of (data as unknown as { product_id: string; delta: number; services_products: { name: string } | null }[] | null) ?? []) {
    const p = byProduct.get(m.product_id) ?? { name: m.services_products?.name ?? '', returnable: 0 }
    p.returnable -= m.delta
    byProduct.set(m.product_id, p)
  }
  products.value = [...byProduct.entries()].filter(([, p]) => p.returnable > 0).map(([productId, p]) => ({ productId, name: p.name, returnable: p.returnable, units: p.returnable }))
}
if (props.invoiceId) void loadProducts(props.invoiceId)

function save() {
  if (amountCents.value <= 0 || amountCents.value > props.maxCents) return
  emit('save', {
    amountCents: amountCents.value,
    reason: reason.value,
    method: method.value,
    restock: products.value.map((p) => ({ productId: p.productId, units: Math.max(0, Math.min(p.returnable, Math.floor(Number(p.units) || 0))) })).filter((p) => p.units > 0),
  })
}
</script>

<template>
  <UiModal :title="t('Refund', 'Reembolso')" size="sm" cy="refund-modal" @close="emit('close')">
    <div class="flex flex-col gap-4">
      <p v-if="throughGoCardless" class="text-[13px] leading-snug text-ink-muted2" data-cy="refund-through-gocardless">
        {{ t("Sends the money back to the patient's bank through GoCardless, then records the refund and its rectifying invoice here. If GoCardless refuses, nothing is recorded.", 'Devuelve el dinero al banco del paciente a través de GoCardless y después registra aquí el reembolso y su factura rectificativa. Si GoCardless lo rechaza, no se registra nada.') }}
      </p>
      <p v-else class="text-[13px] leading-snug text-ink-muted">
        {{
          paymentId
            ? t(
                "Records a refund against this one payment and reduces the patient's balance -- doesn't call any real refund API, so process the actual refund (cash, Stripe, etc.) separately.",
                'Registra un reembolso contra este pago concreto y reduce el saldo del paciente -- no llama a ninguna API de reembolso real, así que procesa el reembolso real (efectivo, Stripe, etc.) por separado.',
              )
            : t(
                "Records a refund against this invoice and reduces the patient's balance -- doesn't call any real refund API, so process the actual refund (cash, Stripe, etc.) separately.",
                'Registra un reembolso contra esta factura y reduce el saldo del paciente -- no llama a ninguna API de reembolso real, así que procesa el reembolso real (efectivo, Stripe, etc.) por separado.',
              )
        }}
      </p>
      <UiField :label="withCurrencySymbol(t(`Amount (€), up to ${money(maxCents)}`, `Importe (€), hasta ${money(maxCents)}`))">
        <UiInput v-model="amount" type="number" min="0" :max="maxCents / 100" step="0.01" data-autofocus class="w-32" />
      </UiField>
      <UiField :label="t('Refunded via', 'Reembolsado vía')">
        <UiSelect v-model="method">
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
        </UiSelect>
        <p v-if="receiptGoCardless && method === 'direct_debit'" class="text-[12.5px] leading-snug text-warning-text" data-cy="refund-receipt-gocardless">
          {{ t("This receipt was paid partly through GoCardless, so this only records the refund. To send the money back through GoCardless, refund the direct-debit payment's own row.", 'Este recibo se pagó en parte con GoCardless, así que esto solo registra el reembolso. Para devolver el dinero a través de GoCardless, reembolsa desde la fila del pago por domiciliación.') }}
        </p>
      </UiField>
      <div v-if="products.length" data-cy="refund-restock">
        <p class="text-[14px] text-ink-900">{{ t('Back to stock (units)', 'Vuelve al stock (unidades)') }}</p>
        <label v-for="p in products" :key="p.productId" class="mt-1.5 flex items-center justify-between gap-2 text-[14px] text-ink-700">
          <span class="min-w-0 truncate">{{ p.name }}</span>
          <span class="flex items-center gap-1.5">
            <input v-model.number="p.units" type="number" min="0" :max="p.returnable" :class="[UI_CONTROL_CLASS, 'w-20 text-right']" :data-cy="`refund-restock-${p.name}`" />
            <span class="text-[13px] text-ink-faint">/ {{ p.returnable }}</span>
          </span>
        </label>
        <p class="mt-1.5 text-[12.5px] text-ink-muted">{{ t('0 if it is not coming back (opened, broken).', '0 si no vuelve (abierto, roto).') }}</p>
      </div>
      <UiField :label="t('Reason (optional)', 'Motivo (opcional)')">
        <UiInput v-model="reason" type="text" data-cy="refund-reason" :placeholder="t('e.g. patient cancelled the bono', 'p. ej. el paciente canceló el bono')" />
      </UiField>
    </div>
    <template #footer>
      <UiBtn @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :disabled="!amount || amountCents <= 0 || amountCents > maxCents" @click="save">{{ t('Refund', 'Reembolsar') }}</UiBtn>
    </template>
  </UiModal>
</template>
