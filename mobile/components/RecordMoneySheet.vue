<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { specialBonoPriceCents } from '../../utils/bonoSale'
import { installmentOptionLabel, optionFirstCents, optionTotalCents, readInstallmentOptions } from '../../utils/bonoInstallments'
import { backdatedPaidAt, futurePaymentDateMessage, isFuturePaymentDate, todayPaymentDate } from '../../utils/paymentDate'
import type { OwedReceipt } from '../composables/useRecordMoney'
// "Cobrar" and "Vender bono" from a patient's record (useRecordMoney: the web
// Billing tab's own steps). Cobrar lists their unpaid charges, oldest first,
// with what is still due on each; Vender bono offers the clinic's bonos, in
// the clinic's order and with a search, at their price -- or a lower one for
// this patient, a discount, or in the plazos the bono allows -- paid in full or
// in part (the rest stays owed on the bono).
// canWriteOff: "Condonar" what is still owed on a charge, as the web's Billing
// tab offers to the same role (financials_edit_all).
const props = defineProps<{ patientId: string; mode: 'pay' | 'sell'; canPay?: boolean; canSell?: boolean; canWriteOff?: boolean }>()
const emit = defineEmits<{ done: [message: string]; close: [] }>()

const t = useT()
const { context } = usePractitionerContext()
const { methods, ensureLoaded, defaultMethod } = usePaymentMethods()
const { loadOwedReceipts, payInvoice, writeOffInvoice, sellBono } = useRecordMoney({
  patientId: () => props.patientId,
  accountId: () => context.value?.accountId,
  teamMemberId: () => context.value?.teamMemberId,
})

type UnpaidInvoice = OwedReceipt

const tab = ref<'pay' | 'sell'>(props.mode)
// Only what the role may do (the record's own rules): a role without
// packages_edit/billing_config was offered "Vender bono" and refused by RLS.
const tabs = computed(() => (['pay', 'sell'] as const).filter((k) => (k === 'pay' ? props.canPay !== false : props.canSell !== false)))
const loading = ref(true)
const loadError = ref('')
const invoices = ref<UnpaidInvoice[]>([])
// In the clinic's order (Ajustes › Bonos › Orden), as on the web.
const { packageTemplates: bonos, ensureLoaded: ensureBonosLoaded, loaded: bonosLoaded, invalidate: forgetBonos } = useBillingTemplates()
const invoiceId = ref('')
const packageId = ref('')
const amount = ref('')
// The price a bono is sold at: its own to begin with, lower for a discount
// (the web's Billing tab, utils/bonoSale specialBonoPriceCents).
const price = ref('')
// The price field shows only once reception asks for a discount: shown by
// default, it was filled in with what the patient paid today and sold bonos
// at half price with nothing owed (26 Nov 2026).
const discounting = ref(false)
const method = ref('cash')
// The day a bono's first payment came in, as on the web's sale form: one sold
// earlier and only written down now belongs in that day's cash, not today's.
const paidOn = ref(todayPaymentDate())
const saving = ref(false)
const error = ref('')
// Asking "¿Condonar X?" before doing it, as the web does: it settles the
// charge with no money, and only deleting the payment undoes it.
const writingOff = ref(false)

async function load() {
  loading.value = true
  loadError.value = ''
  writingOff.value = false
  const [owed] = await Promise.all([loadOwedReceipts(), ensureBonosLoaded(), ensureLoaded()])
  if (!owed || !bonosLoaded.value) {
    loadError.value = t('Could not load the charges.', 'No se han podido cargar los cargos.')
    loading.value = false
    return
  }
  invoices.value = owed
  method.value = defaultMethod.value
  pickInvoice(invoices.value[0]?.id ?? '')
  loading.value = false
}
onMounted(load)

function pickInvoice(id: string) {
  invoiceId.value = id
  writingOff.value = false
  const i = invoices.value.find((x) => x.id === id)
  if (tab.value === 'pay') amount.value = i ? (i.dueCents / 100).toFixed(2) : ''
}
// How the bono is paid: 1 is at once, N one of its split options, each with
// its own price and its first plazo taken now (utils/bonoInstallments).
const installments = ref(1)
const options = computed(() => readInstallmentOptions(bonos.value.find((b) => b.id === packageId.value)?.installment_options))
const option = computed(() => options.value.find((o) => o.installments === installments.value) ?? null)
function prefillBono(id: string) {
  const b = bonos.value.find((x) => x.id === id)
  price.value = b ? (b.price_cents / 100).toFixed(2) : ''
  amount.value = option.value ? (optionFirstCents(option.value) / 100).toFixed(2) : price.value
}
watch(packageId, (id) => {
  discounting.value = false
  installments.value = 1
  prefillBono(id)
})
watch(installments, (n) => {
  if (n > 1) discounting.value = false
  if (tab.value === 'sell') prefillBono(packageId.value)
})
watch(discounting, (on) => {
  if (!on) prefillBono(packageId.value)
})
watch(tab, (v) => {
  error.value = ''
  if (v === 'pay') pickInvoice(invoiceId.value || invoices.value[0]?.id || '')
  else prefillBono(packageId.value)
})
// A discount is usually paid there and then: what is taken now follows the
// price, so the bono is not left owing the discount.
watch(price, (value) => {
  if (tab.value === 'sell' && discounting.value) amount.value = value
})

const cents = computed(() => Math.round((parseFloat(String(amount.value).replace(',', '.')) || 0) * 100))
const selectedInvoice = computed(() => invoices.value.find((i) => i.id === invoiceId.value) ?? null)
const selectedBono = computed(() => bonos.value.find((b) => b.id === packageId.value) ?? null)
const specialCents = computed(() => (selectedBono.value && discounting.value && !option.value ? specialBonoPriceCents(selectedBono.value.price_cents, price.value) : null))
const specialInvalid = computed(() => specialCents.value !== null && (specialCents.value < 0 || specialCents.value > (selectedBono.value?.price_cents ?? 0)))
/** What this sale costs: the split option's total, the special price, or the bono's own. */
const salePriceCents = computed(() => (option.value ? optionTotalCents(option.value) : specialCents.value) ?? selectedBono.value?.price_cents ?? 0)
const dateOf = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric', timeZone: context.value?.timeZone })

async function save() {
  if (saving.value) return
  error.value = ''
  if (tab.value === 'pay') {
    if (!selectedInvoice.value || cents.value <= 0) return
    if (cents.value > selectedInvoice.value.dueCents) {
      error.value = t('That is more than is due on this charge.', 'Es más de lo pendiente en este cargo.')
      return
    }
    saving.value = true
    const problem = await payInvoice(selectedInvoice.value.id, cents.value, method.value, selectedInvoice.value.coveredCents)
    saving.value = false
    if (problem) {
      error.value = problem
      return
    }
    emit('done', t(`${formatMoney(cents.value)} recorded.`, `${formatMoney(cents.value)} registrados.`))
    return
  }
  if (!selectedBono.value || specialInvalid.value) return
  if (cents.value > salePriceCents.value) {
    error.value = t('That is more than the bono costs.', 'Es más de lo que cuesta el bono.')
    return
  }
  // Only while the field is on screen: with nothing paid now there is no date.
  if (cents.value > 0 && isFuturePaymentDate(paidOn.value)) {
    error.value = futurePaymentDateMessage(t)
    return
  }
  saving.value = true
  const { error: problem, sold, optionGone } = await sellBono(selectedBono.value.id, cents.value, method.value, specialCents.value, installments.value, backdatedPaidAt(paidOn.value))
  saving.value = false
  // The clinic changed how this bono is paid since the list was read.
  if (optionGone) {
    installments.value = 1
    forgetBonos()
    await ensureBonosLoaded()
  }
  if (!sold) {
    error.value = problem ?? ''
    return
  }
  // Sold, but the payment was refused: reception has to know before the
  // patient leaves (the bono's price is owed on it).
  if (problem) {
    emit('done', t(`Bono sold, but the payment was not recorded: ${problem}`, `Bono vendido, pero el pago no se ha registrado: ${problem}`))
    return
  }
  emit('done', t(`${selectedBono.value.name} sold.`, `${selectedBono.value.name} vendido.`))
}

async function writeOff() {
  const receipt = selectedInvoice.value
  if (saving.value || !receipt) return
  if (!writingOff.value) {
    writingOff.value = true
    return
  }
  error.value = ''
  saving.value = true
  const problem = await writeOffInvoice(receipt)
  saving.value = false
  writingOff.value = false
  if (problem) {
    error.value = problem
    return
  }
  emit('done', t(`${formatMoney(receipt.dueCents)} written off.`, `${formatMoney(receipt.dueCents)} condonados.`))
}
</script>

<template>
  <AppSheet :label="tab === 'pay' ? t('Take payment', 'Cobrar') : t('Sell a bono', 'Vender bono')" cy="record-money-sheet" @close="emit('close')">
    <p v-if="tabs.length === 1" class="text-[17px] font-semibold text-ink-900">{{ tab === 'pay' ? t('Take payment', 'Cobrar') : t('Sell a bono', 'Vender bono') }}</p>
    <div v-else v-glide role="tablist" class="grid grid-cols-2 gap-1 rounded-ctl bg-chip-bg p-[3px]">
      <button v-for="k in tabs" :key="k" type="button" role="tab" :aria-selected="tab === k" class="h-9 rounded-ctlSm text-[13.5px] font-normal" :class="tab === k ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'" :data-cy="`money-tab-${k}`" @click="tab = k">
        {{ k === 'pay' ? t('Take payment', 'Cobrar') : t('Sell a bono', 'Vender bono') }}
      </button>
    </div>

    <template v-if="loading">
      <UiSkeleton class="h-12 rounded-card" />
      <UiSkeleton class="h-12 rounded-card" />
    </template>
    <p v-else-if="loadError" class="text-[13.5px] text-danger-text">{{ loadError }}</p>

    <template v-else-if="tab === 'pay'">
      <p v-if="!invoices.length" class="rounded-card border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-muted" data-cy="money-nothing-due">{{ t('Nothing unpaid. Up to date.', 'No hay nada pendiente. Al día.') }}</p>
      <div v-else class="flex flex-col gap-1.5" role="radiogroup" :aria-label="t('Charge', 'Cargo')">
        <button
          v-for="i in invoices"
          :key="i.id"
          type="button"
          role="radio"
          :aria-checked="invoiceId === i.id"
          class="flex min-h-12 items-center justify-between gap-3 rounded-card px-3.5 py-2 text-left"
          :class="invoiceId === i.id ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'"
          data-cy="money-invoice"
          @click="pickInvoice(i.id)"
        >
          <span class="min-w-0">
            <span class="block truncate tabular-nums text-[13px] text-ink-900">{{ i.invoice_number }}</span>
            <span class="block text-[12px] text-ink-muted">{{ dateOf(i.created_at) }}</span>
          </span>
          <span class="shrink-0 text-[14px] font-normal text-danger-text">{{ formatMoney(i.dueCents) }}</span>
        </button>
      </div>
    </template>

    <template v-else>
      <p v-if="!bonos.length" class="rounded-card border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-muted">{{ t('No bonos set up. They are created on the web, in Settings.', 'No hay bonos creados. Se crean en la web, en Ajustes.') }}</p>
      <BonoChoice v-else v-model="packageId" :templates="bonos" :disabled="saving" cy="money-bono" />
      <label v-if="selectedBono && options.length" class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('How it is paid', 'Forma de pago') }}
        <select v-model.number="installments" class="h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[15px] text-ink-900" data-cy="money-installments">
          <option :value="1">{{ t(`At once · ${formatMoney(selectedBono.price_cents)}`, `En un pago · ${formatMoney(selectedBono.price_cents)}`) }}</option>
          <option v-for="o in options" :key="o.installments" :value="o.installments">{{ installmentOptionLabel(o, formatMoney, t) }} · {{ formatMoney(optionTotalCents(o)) }}</option>
        </select>
      </label>
    </template>

    <template v-if="!loading && !loadError && (tab === 'pay' ? !!selectedInvoice : !!selectedBono)">
      <template v-if="tab === 'sell' && selectedBono">
        <label v-if="discounting" class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ withCurrencySymbol(t('Discounted price (€)', 'Precio con descuento (€)')) }}
          <input v-model="price" type="text" inputmode="decimal" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[16px] text-ink-900 focus:border-brand focus:outline-none" data-cy="money-price" />
        </label>
        <button v-if="!option" type="button" class="tap-target self-start text-[13px] font-normal text-ink-700 underline underline-offset-[3px]" data-cy="money-discount-toggle" @click="discounting = !discounting">
          {{ discounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}
        </button>
        <p v-if="specialCents !== null" class="-mt-1 text-[12px] font-normal" :class="specialInvalid ? 'text-danger-text' : 'text-warning-text'" data-cy="money-discount-note">
          {{
            specialInvalid
              ? t(`The price can be lowered, not raised: at most ${formatMoney(selectedBono.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${formatMoney(selectedBono.price_cents)}.`)
              : t(`The bono will be sold for ${formatMoney(specialCents)}, ${formatMoney(selectedBono.price_cents - specialCents)} off its ${formatMoney(selectedBono.price_cents)}. To leave part of it owed, keep its price and lower the amount instead.`, `El bono se venderá por ${formatMoney(specialCents)}, con ${formatMoney(selectedBono.price_cents - specialCents)} de descuento sobre ${formatMoney(selectedBono.price_cents)}. Para dejar parte pendiente, no pongas descuento: baja el importe.`)
          }}
        </p>
      </template>
      <div class="grid grid-cols-2 gap-2">
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ tab === 'sell' ? withCurrencySymbol(t('Paid now (€)', 'Pagado ahora (€)')) : withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}
          <input v-model="amount" type="text" inputmode="decimal" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[16px] text-ink-900 focus:border-brand focus:outline-none" data-cy="money-amount" />
        </label>
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ t('Method', 'Método') }}
          <select v-model="method" class="h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[15px] text-ink-900" data-cy="money-method">
            <option v-for="m in methods" :key="m.key" :value="m.key">{{ m.name }}</option>
          </select>
        </label>
      </div>
      <label v-if="tab === 'sell' && cents > 0" class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Date paid', 'Fecha del pago') }}
        <input v-model="paidOn" type="date" :max="todayPaymentDate()" class="h-11 w-full min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[16px] text-ink-900 focus:border-brand focus:outline-none" data-cy="money-date" />
      </label>
      <p v-if="tab === 'sell' && selectedBono && !specialInvalid && cents < salePriceCents" class="-mt-1 text-[12px] text-ink-muted">
        {{ t(`${formatMoney(salePriceCents - cents)} stays owed on the bono.`, `Quedan ${formatMoney(salePriceCents - cents)} pendientes en el bono.`) }}
        <template v-if="option">{{ t('Each further plazo falls due once the sessions already paid for are used.', 'Cada plazo siguiente vence al gastar las sesiones ya pagadas.') }}</template>
      </p>
    </template>

    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    <AppButton
      variant="primary"
      :disabled="saving || (tab === 'pay' ? !selectedInvoice || cents <= 0 : !selectedBono || specialInvalid)"
      data-cy="money-save"
      @click="save"
    >
      <template v-if="saving">{{ t('Saving…', 'Guardando…') }}</template>
      <template v-else-if="tab === 'pay'">{{ t(`Record ${formatMoney(cents)}`, `Registrar ${formatMoney(cents)}`) }}</template>
      <template v-else>{{ cents > 0 ? t(`Sell and record ${formatMoney(cents)}`, `Vender y registrar ${formatMoney(cents)}`) : t('Sell without payment now', 'Vender sin cobrar ahora') }}</template>
    </AppButton>
    <template v-if="tab === 'pay' && canWriteOff && selectedInvoice && !loading && !loadError">
      <p v-if="writingOff" class="text-[12.5px] text-ink-muted" data-cy="money-write-off-note">
        {{ t(`This settles ${selectedInvoice.invoice_number} without collecting the ${formatMoney(selectedInvoice.dueCents)} still owed on it.`, `Esto salda ${selectedInvoice.invoice_number} sin cobrar los ${formatMoney(selectedInvoice.dueCents)} que quedan pendientes.`) }}
      </p>
      <AppButton :variant="writingOff ? 'primary' : 'quiet'" :disabled="saving" data-cy="money-write-off" @click="writeOff">
        {{ writingOff ? t(`Write off ${formatMoney(selectedInvoice.dueCents)}`, `Condonar ${formatMoney(selectedInvoice.dueCents)}`) : t(`Write off ${formatMoney(selectedInvoice.dueCents)}…`, `Condonar ${formatMoney(selectedInvoice.dueCents)}…`) }}
      </AppButton>
    </template>
    <AppButton variant="quiet" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</AppButton>
  </AppSheet>
</template>
