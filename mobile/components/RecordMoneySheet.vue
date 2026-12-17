<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { specialBonoPriceCents } from '../../utils/bonoSale'
import type { OwedReceipt } from '../composables/useRecordMoney'
// "Cobrar" and "Vender bono" from a patient's record (useRecordMoney: the web
// Billing tab's own steps). Cobrar lists their unpaid charges, oldest first,
// with what is still due on each; Vender bono offers the clinic's bonos at
// their price -- or a lower one for this patient, a discount -- paid in full
// or in part (the rest stays owed on the bono).
// canWriteOff: "Condonar" what is still owed on a charge, as the web's Billing
// tab offers to the same role (financials_edit_all).
const props = defineProps<{ patientId: string; mode: 'pay' | 'sell'; canPay?: boolean; canSell?: boolean; canWriteOff?: boolean }>()
const emit = defineEmits<{ done: [message: string]; close: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { context } = usePractitionerContext()
const { methods, ensureLoaded, defaultMethod } = usePaymentMethods()
const { loadOwedReceipts, payInvoice, writeOffInvoice, sellBono } = useRecordMoney({
  patientId: () => props.patientId,
  accountId: () => context.value?.accountId,
  teamMemberId: () => context.value?.teamMemberId,
})

type UnpaidInvoice = OwedReceipt
interface BonoTemplate { id: string; name: string; session_count: number; price_cents: number }

const tab = ref<'pay' | 'sell'>(props.mode)
// Only what the role may do (the record's own rules): a role without
// packages_edit/billing_config was offered "Vender bono" and refused by RLS.
const tabs = computed(() => (['pay', 'sell'] as const).filter((k) => (k === 'pay' ? props.canPay !== false : props.canSell !== false)))
const loading = ref(true)
const loadError = ref('')
const invoices = ref<UnpaidInvoice[]>([])
const bonos = ref<BonoTemplate[]>([])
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
const saving = ref(false)
const error = ref('')
// Asking "¿Condonar X?" before doing it, as the web does: it settles the
// charge with no money, and only deleting the payment undoes it.
const writingOff = ref(false)

async function load() {
  loading.value = true
  loadError.value = ''
  writingOff.value = false
  const [owed, pk] = await Promise.all([
    loadOwedReceipts(),
    supabase.from('packages').select('id, name, session_count, price_cents').order('name'),
    ensureLoaded(),
  ])
  if (!owed || pk.error) {
    loadError.value = t('Could not load the charges.', 'No se han podido cargar los cargos.')
    loading.value = false
    return
  }
  invoices.value = owed
  bonos.value = (pk.data as BonoTemplate[]) ?? []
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
function prefillBono(id: string) {
  const b = bonos.value.find((x) => x.id === id)
  price.value = b ? (b.price_cents / 100).toFixed(2) : ''
  amount.value = price.value
}
watch(packageId, (id) => {
  discounting.value = false
  prefillBono(id)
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
const specialCents = computed(() => (selectedBono.value && discounting.value ? specialBonoPriceCents(selectedBono.value.price_cents, price.value) : null))
const specialInvalid = computed(() => specialCents.value !== null && (specialCents.value < 0 || specialCents.value > (selectedBono.value?.price_cents ?? 0)))
/** What this sale costs: the special price, or the bono's own. */
const salePriceCents = computed(() => specialCents.value ?? selectedBono.value?.price_cents ?? 0)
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
  saving.value = true
  const { error: problem, sold } = await sellBono(selectedBono.value.id, cents.value, method.value, specialCents.value)
  saving.value = false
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
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="record-money-sheet" v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[92%] w-full flex-col gap-3 overflow-y-auto rounded-t-[22px] bg-surface px-4 pt-2.5 shadow-popover md:max-w-[480px] md:rounded-[18px] md:pt-5"
      style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
      role="dialog"
      aria-modal="true"
      :aria-label="tab === 'pay' ? t('Take payment', 'Cobrar') : t('Sell a bono', 'Vender bono')"
    >
      <div class="mx-auto mb-0.5 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <p v-if="tabs.length === 1" class="text-[17px] font-semibold text-ink-900">{{ tab === 'pay' ? t('Take payment', 'Cobrar') : t('Sell a bono', 'Vender bono') }}</p>
      <div v-else role="tablist" class="grid grid-cols-2 gap-1 rounded-ctl bg-chip-bg p-[3px]">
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
        <label v-else class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ t('Bono', 'Bono') }}
          <select v-model="packageId" class="h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[15px] text-ink-900" data-cy="money-bono">
            <option value="" disabled>{{ t('Choose a bono', 'Elige un bono') }}</option>
            <option v-for="b in bonos" :key="b.id" :value="b.id">{{ b.name }} · {{ b.session_count }} · {{ formatMoney(b.price_cents) }}</option>
          </select>
        </label>
      </template>

      <template v-if="!loading && !loadError && (tab === 'pay' ? !!selectedInvoice : !!selectedBono)">
        <template v-if="tab === 'sell' && selectedBono">
          <label v-if="discounting" class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ withCurrencySymbol(t('Discounted price (€)', 'Precio con descuento (€)')) }}
            <input v-model="price" type="text" inputmode="decimal" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[16px] text-ink-900 focus:border-brand focus:outline-none" data-cy="money-price" />
          </label>
          <button type="button" class="self-start text-[13px] font-normal text-brand" data-cy="money-discount-toggle" @click="discounting = !discounting">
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
        <p v-if="tab === 'sell' && selectedBono && !specialInvalid && cents < salePriceCents" class="-mt-1 text-[12px] text-ink-muted">
          {{ t(`${formatMoney(salePriceCents - cents)} stays owed on the bono.`, `Quedan ${formatMoney(salePriceCents - cents)} pendientes en el bono.`) }}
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
    </div>
  </div>
</template>
