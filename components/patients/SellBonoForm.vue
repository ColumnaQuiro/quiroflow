<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { recordBonoSale, specialBonoPriceCents } from '../../utils/bonoSale'
import { installmentOptionLabel, optionFirstCents, optionTotalCents, readInstallmentOptions } from '../../utils/bonoInstallments'
import { backdatedPaidAt, futurePaymentDateMessage, isFuturePaymentDate, todayPaymentDate } from '../../utils/paymentDate'

// Sell a bono on the Billing tab. The sale itself is utils/bonoSale
// recordBonoSale, the same function the visit checkout sells through: the
// price is read again at the sale, there is no invoice for it, and the
// payment carries its factura and any credit drawn down. `sold` once the bono
// exists, whether or not a payment went through with it; a payment that
// failed is said under the form and in a toast.
const props = defineProps<{
  patientId: string
  spendableCreditCents: number
  creditLedgerCents: number
}>()
const emit = defineEmits<{ sold: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { issueFactura } = useFacturas()
// Module-wide and loaded by the tab; shared, not fetched again here.
const { packageTemplates, ensureLoaded: ensureBillingTemplatesLoaded } = useBillingTemplates()
const { methods: paymentMethods, ensureLoaded: ensurePaymentMethodsLoaded, defaultMethod } = usePaymentMethods()

const packageId = ref('')
// How the bono is paid: 1 is at once at its price, N one of its template's
// split options (Settings > Bonos), each priced on its own.
const installments = ref(1)
const amountPaid = ref('')
// The price, at once: the bono's own unless the clinic gives this patient a
// discount (utils/bonoSale specialBonoPriceCents).
const price = ref('')
// The price field is shown only once reception asks for a discount. Shown by
// default, as the first box after the bono, it was where a receptionist typed
// what the patient was paying TODAY -- half now, half later -- and "Pagado
// ahora" copied it, so two bonos were sold at half price with nothing owed
// (26 Nov 2026). A discount is something you choose, not a box you fill in.
const discounting = ref(false)
function toggleDiscount() {
  discounting.value = !discounting.value
  if (!discounting.value) prefillAmount()
}
const method = ref<string>('cash')
// The day the money came in. A bono sold weeks ago is often only written down
// now, and its first payment landed in today's cash whatever day it was paid.
const date = ref(todayPaymentDate())
// Said under the form. It was written into the credit panel's message, which
// is only on screen while that panel is open: a sale refused with it closed
// said nothing at all.
const error = ref('')
const selling = ref(false)

// Whatever the clinic put first, rather than the hardcoded 'cash'.
onMounted(async () => {
  await ensurePaymentMethodsLoaded()
  method.value = defaultMethod.value
})

const template = computed(() => packageTemplates.value.find((p) => p.id === packageId.value) ?? null)
const options = computed(() => (template.value ? readInstallmentOptions(template.value.installment_options) : []))
const specialPriceCents = computed(() =>
  discounting.value && template.value && installments.value === 1 ? specialBonoPriceCents(template.value.price_cents, price.value) : null,
)
const specialPriceInvalid = computed(() => specialPriceCents.value !== null && (specialPriceCents.value < 0 || specialPriceCents.value > (template.value?.price_cents ?? 0)))
// What the chosen way of paying costs in all, and what is taken now by default:
// the whole price, or the first plazo.
const totalCents = computed(() => {
  const option = options.value.find((o) => o.installments === installments.value)
  return option ? optionTotalCents(option) : (specialPriceCents.value ?? template.value?.price_cents ?? 0)
})
function prefillAmount() {
  const tpl = template.value
  const option = options.value.find((o) => o.installments === installments.value)
  amountPaid.value = option ? (optionFirstCents(option) / 100).toFixed(2) : tpl ? (tpl.price_cents / 100).toFixed(2) : ''
  price.value = tpl ? (tpl.price_cents / 100).toFixed(2) : ''
}
// A discount is usually paid in full there and then: what is taken now
// follows the price, so the bono is not left owing the discount. (A clinic
// asked how to sell one cheaper without the patient showing as owing the
// difference, 25 Nov 2026 -- there was no way to.)
watch(price, (value) => {
  if (discounting.value && template.value && installments.value === 1) amountPaid.value = value
})
watch(packageId, () => {
  installments.value = 1
  discounting.value = false
  prefillAmount()
})
watch(installments, prefillAmount)

const { spendableCreditCents: spendableNow, creditLedgerCents: ledgerNow, refresh: refreshSummary } = usePatientFinancialSummary(() => props.patientId, { manual: true })
async function sell() {
  if (!packageId.value) return
  // Only while the field is on screen: with nothing paid now there is no date.
  if (Number(amountPaid.value) > 0 && isFuturePaymentDate(date.value)) {
    error.value = futurePaymentDateMessage(t)
    return
  }
  error.value = ''
  selling.value = true
  // Read again: the credit may have been spent on another screen since.
  if (method.value === 'credit') await refreshSummary()
  const { purchase, error: saleError, optionGone } = await recordBonoSale(supabase, { issueFactura, t }, {
    accountId: store.accountId!,
    patientId: props.patientId,
    teamMemberId: store.teamMember?.id ?? null,
    packageId: packageId.value,
    installments: installments.value,
    amountCents: Math.round((parseFloat(amountPaid.value) || 0) * 100),
    priceCents: specialPriceCents.value,
    method: method.value,
    paidAt: backdatedPaidAt(date.value),
    spendableCreditCents: spendableNow.value,
    creditLedgerCents: ledgerNow.value,
  })
  selling.value = false
  if (optionGone) {
    showToast(saleError!, 'error', 10000)
    useBillingTemplates().invalidate()
    await ensureBillingTemplatesLoaded()
    return
  }
  if (!purchase) {
    error.value = saleError ?? t('The bono was not sold. Try again.', 'No se ha vendido el bono. Inténtalo de nuevo.')
    return
  }
  // The bono is sold either way -- what it costs is owed on it -- but nothing
  // was paid towards it, and reception has to know before the patient leaves.
  if (saleError) {
    error.value = saleError
    showToast(saleError, 'error', 10000)
  }
  packageId.value = ''
  installments.value = 1
  amountPaid.value = ''
  price.value = ''
  discounting.value = false
  method.value = 'cash'
  date.value = todayPaymentDate()
  emit('sold')
}

// "Vender bono" beside Cobrar: the form is the first thing in the Bonos card,
// so this takes the eye there and opens the choice, with the cursor in its
// search.
const picker = ref<{ openPicker: () => Promise<void>; el: HTMLElement | null } | null>(null)
function open() {
  const p = picker.value
  if (!p) return
  p.el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  void p.openPicker()
}
defineExpose({ open })

// Ties each visible <label> to the field under it (for/id).
const fieldId = useId()
</script>

<template>
  <div>
    <form class="mt-3 flex flex-wrap items-end gap-2" data-cy="sell-package-form" @submit.prevent="sell">
      <!-- In the clinic's order (Ajustes › Bonos › Orden), with a search. -->
      <PatientsBonoPicker ref="picker" v-model="packageId" :templates="packageTemplates" :money="formatMoney" />
      <div v-if="packageId && options.length">
        <label :for="`${fieldId}-sellInstallments`" class="block text-[11px] text-ink-muted">{{ t('How it is paid', 'Forma de pago') }}</label>
        <UiSelect :id="`${fieldId}-sellInstallments`" v-model.number="installments" data-cy="sell-package-installments" size="sm" class="mt-0.5">
          <option :value="1">{{ t(`At once · ${formatMoney(template!.price_cents)}`, `En un pago · ${formatMoney(template!.price_cents)}`) }}</option>
          <option v-for="o in options" :key="o.installments" :value="o.installments">
            {{ installmentOptionLabel(o, formatMoney, t) }} · {{ formatMoney(optionTotalCents(o)) }}
          </option>
        </UiSelect>
      </div>
      <div v-if="packageId && installments === 1 && discounting">
        <label :for="`${fieldId}-sellPrice`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Discounted price (€)', 'Precio con descuento (€)')) }}</label>
        <UiInput :id="`${fieldId}-sellPrice`" v-model="price" data-cy="sell-package-price" type="number" min="0" :max="(template?.price_cents ?? 0) / 100" step="0.01" size="sm" class="mt-0.5 w-24" />
      </div>
      <div v-if="packageId">
        <label :for="`${fieldId}-sellAmountPaid`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Paid now (€)', 'Pagado ahora (€)')) }}</label>
        <UiInput :id="`${fieldId}-sellAmountPaid`" v-model="amountPaid" type="number" min="0" step="0.01" size="sm" class="mt-0.5 w-24" />
      </div>
      <div v-if="packageId && Number(amountPaid) > 0">
        <label :for="`${fieldId}-sellMethod`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
        <UiSelect :id="`${fieldId}-sellMethod`" v-model="method" size="sm" class="mt-0.5">
          <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
          <!--
            Always rendered, disabled when there is nothing spendable, rather
            than hidden. Hidden, paying from credit looked like something the
            app couldn't do at all: there was no way to tell "this patient has
            no credit" apart from "this isn't possible here".
          -->
          <option value="credit" :disabled="spendableCreditCents <= 0">
            {{ t('Credit on account', 'Crédito en cuenta') }}
            ({{ spendableCreditCents > 0 ? `${formatMoney(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
          </option>
        </UiSelect>
      </div>
      <div v-if="packageId && Number(amountPaid) > 0">
        <label :for="`${fieldId}-sellDate`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
        <UiInput :id="`${fieldId}-sellDate`" v-model="date" type="date" :max="todayPaymentDate()" data-cy="sell-package-date" size="sm" class="mt-0.5" />
      </div>
      <UiBtn size="sm" variant="secondary" :disabled="!packageId || selling || specialPriceInvalid" @click="sell">{{ selling ? t('Selling…', 'Vendiendo…') : t('Sell', 'Vender') }}</UiBtn>
    </form>
    <p v-if="error" class="mt-1.5 text-[12px] text-danger-text" data-cy="sell-package-error">{{ error }}</p>
    <UiBtn v-if="template && installments === 1" variant="link" size="sm" class="mt-1.5" data-cy="sell-package-discount-toggle" @click="toggleDiscount">
      {{ discounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}
    </UiBtn>
    <p v-if="template && specialPriceCents !== null" class="mt-1.5 text-[11.5px] font-normal" :class="specialPriceInvalid ? 'text-danger-text' : 'text-warning-text'" data-cy="sell-package-discount-note">
      {{
        specialPriceInvalid
          ? t(`The price can be lowered, not raised: at most ${formatMoney(template.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${formatMoney(template.price_cents)}.`)
          : t(`The bono will be sold for ${formatMoney(specialPriceCents)}, ${formatMoney(template.price_cents - specialPriceCents)} off its ${formatMoney(template.price_cents)}. To leave part of it owed, keep its price and lower "Paid now" instead.`, `El bono se venderá por ${formatMoney(specialPriceCents)}, con ${formatMoney(template.price_cents - specialPriceCents)} de descuento sobre ${formatMoney(template.price_cents)}. Para dejar parte pendiente, no pongas descuento: baja «Pagado ahora».`)
      }}
    </p>
    <p v-if="packageId && installments > 1" class="mt-1.5 text-[11px] text-ink-faint" data-cy="sell-package-installments-note">
      {{ t('Each further plazo falls due once the sessions already paid for are used. Collect it from the bono, or put it on Stripe autopay.', 'Cada plazo siguiente vence al gastar las sesiones ya pagadas. Cóbralo desde el bono o prográmalo con el pago automático de Stripe.') }}
    </p>
    <p v-else-if="packageId && Number(amountPaid) > 0 && Number(amountPaid) * 100 < totalCents" class="mt-1.5 text-[11px] text-ink-faint">
      {{ t('Remaining balance can be scheduled via Stripe autopay after the sale.', 'El saldo restante se puede programar mediante el pago automático de Stripe después de la venta.') }}
    </p>
  </div>
</template>
