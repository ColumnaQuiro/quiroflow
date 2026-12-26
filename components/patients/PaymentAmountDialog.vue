<script setup lang="ts">
// Correcting the amount of a payment typed in wrongly -- 50 recorded, 40
// taken -- from the patient's ledger. correct_payment_amount() changes the
// payment and, when a factura was issued for it, issues a rectificativa for
// the difference naming it; the factura itself is never edited.
//
// On a bono, less money than was recorded means one of two things, and only
// the desk knows which: the bono cost less, or the rest is still to be paid
// (canvas «Corregir cobros y facturas», row 3).
// Every amount here is above zero (only such payments can be corrected).
import { formatMoney as money } from '../../utils/money'

const props = defineProps<{
  currentCents: number
  /** Whether a factura documents this payment, for what will be issued. */
  hasFactura: boolean
  /** The bono it paid, when its price can be corrected from here. */
  bono?: { name: string; priceCents: number; owedCents: number; priceEditable: boolean } | null
  busy?: boolean
}>()
const emit = defineEmits<{ save: [payload: { amountCents: number; bono: 'price' | 'owed' | null }]; close: [] }>()

const t = useT()
const value = ref((props.currentCents / 100).toFixed(2))
const bonoChoice = ref<string>('price')

const cents = computed(() => {
  const n = Number(String(value.value).replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) : NaN
})
const valid = computed(() => cents.value > 0 && cents.value !== props.currentCents)
const diff = computed(() => (valid.value ? cents.value - props.currentCents : 0))
/** Missing for the bono's price once corrected. */
const missing = computed(() => (props.bono && diff.value < 0 ? Math.max(0, props.bono.owedCents - diff.value) : 0))
const newPrice = computed(() => (props.bono?.priceCents ?? 0) + diff.value)
const asks = computed(() => missing.value > 0 && !!props.bono?.priceEditable && newPrice.value >= 0)

const subtitle = computed(() => {
  const recorded = t(`${money(props.currentCents)} was recorded.`, `Se apuntaron ${money(props.currentCents)}.`)
  return props.bono ? `${props.bono.name}. ${recorded}` : recorded
})
const options = computed(() => [
  {
    value: 'price',
    cy: 'payment-amount-bono-price',
    label: t(`The bono cost ${money(newPrice.value)}`, `El bono costaba ${money(newPrice.value)}`),
    note: (props.bono?.owedCents ?? 0) > 0
      ? t(`The price drops to ${money(newPrice.value)}.`, `El precio baja a ${money(newPrice.value)}.`)
      : t(`The price drops to ${money(newPrice.value)} and it is paid.`, `El precio baja a ${money(newPrice.value)} y queda pagado.`),
  },
  {
    value: 'owed',
    cy: 'payment-amount-bono-owed',
    label: t(`${money(missing.value)} is still to be paid`, `Quedan ${money(missing.value)} por cobrar`),
    note: t(`The price stays at ${money(props.bono?.priceCents ?? 0)}.`, `El precio sigue en ${money(props.bono?.priceCents ?? 0)}.`),
  },
])

function save() {
  if (!valid.value || props.busy) return
  emit('save', { amountCents: cents.value, bono: props.bono ? (asks.value ? (bonoChoice.value as 'price' | 'owed') : 'owed') : null })
}
</script>

<template>
  <UiModal :title="t('Correct amount', 'Corregir importe')" size="sm" cy="payment-amount-modal" :busy="busy" @close="emit('close')">
    <div class="flex flex-col gap-3.5">
      <p class="-mt-2 text-[13px] leading-normal text-ink-muted">{{ subtitle }}</p>
      <UiField :label="withCurrencySymbol(t('Amount received (€)', 'Importe cobrado (€)'))">
        <UiInput v-model="value" type="number" min="0.01" step="0.01" data-cy="payment-amount-input" data-autofocus @keydown.enter.prevent="save" />
      </UiField>
      <template v-if="asks">
        <p class="text-[13px] leading-normal text-ink-900" data-cy="payment-amount-missing">{{ t(`${money(missing)} is missing for the bono's price.`, `Faltan ${money(missing)} para el precio del bono.`) }}</p>
        <UiRadioRows v-model="bonoChoice" :options="options" :label="t('What the difference is', 'Qué es la diferencia')" />
      </template>
      <p v-if="diff !== 0 && hasFactura" class="text-[12.5px] leading-normal text-ink-muted" data-cy="payment-amount-rectificativa">
        {{ t(`A rectifying factura is issued for ${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}.`, `Se emite una rectificativa de ${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}.`) }}
      </p>
    </div>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="payment-amount-save" :loading="busy" :disabled="!valid" @click="save">{{ t('Correct amount', 'Corregir importe') }}</UiBtn>
    </template>
  </UiModal>
</template>
