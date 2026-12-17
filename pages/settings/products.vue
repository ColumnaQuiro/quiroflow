<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { parseEurosToCents } from '~/utils/appointmentTypes'
import { PRODUCT_TAX_RATES, productMarginPct, stockStatus } from '~/utils/products'

// Productos y stock: what the clinic sells over the counter.
//
// A product is a services_products row with kind = 'product', its own IVA
// (21 / 10 / 4 %: goods are taxed even where the clinic's services are
// exempt), optionally counted stock with a minimum, and the unit cost for the
// margin (the last delivery's, or typed). Stock moves only through a movement
// -- a delivery received, an adjustment with its reason, or a sale from the
// patient's Money tab -- never by typing a number (adjust_product_stock,
// 20261015155217_products_and_stock.sql), so the shelf always matches the list.
//
// «Lujo y simplicidad» (Ajustes 5 · Lo que vendes, 11 Dec 2026): the list in
// rows, and each product in a side panel that saves itself, with its stock,
// Ajustar and Recibir inside it. «Recibir mercancía» stays at the top for a
// delivery of several products. The movements left Settings for Informes ›
// Stock, which the panel's ⋯ opens on this product.
interface Product {
  id: string
  name: string
  price_cents: number
  tax_rate: number
  stock_units: number | null
  min_stock: number | null
  cost_cents: number | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { preference: lang } = useLang()

const products = ref<Product[]>([])
const soldThisMonth = ref<Map<string, number>>(new Map())
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

const monthStart = (() => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString()
})()
const monthName = computed(() => new Date().toLocaleDateString(uiLocaleTag(lang.value), { month: 'short' }))

async function load() {
  const [{ data }, { data: sales }] = await Promise.all([
    supabase.from('services_products').select('id, name, price_cents, tax_rate, stock_units, min_stock, cost_cents').eq('kind', 'product').order('name'),
    // Sold less brought back, this month.
    supabase.from('product_stock_movements').select('product_id, delta').in('kind', ['sale', 'return']).gte('created_at', monthStart),
  ])
  products.value = (data as Product[] | null) ?? []
  const sold = new Map<string, number>()
  for (const s of sales ?? []) sold.set(s.product_id, (sold.get(s.product_id) ?? 0) - s.delta)
  soldThisMonth.value = sold
  loading.value = false
}
onMounted(load)

const lowCount = computed(() => products.value.filter((p) => ['low', 'out'].includes(stockStatus(p.stock_units, p.min_stock))).length)
const margin = (p: { price_cents: number; tax_rate: number; cost_cents: number | null }) => productMarginPct(p.price_cents, Number(p.tax_rate), p.cost_cents)
const centsText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')

function stockCell(p: Product): { text: string; dot: boolean } {
  const status = stockStatus(p.stock_units, p.min_stock)
  if (status === 'untracked') return { text: t('Not counted', 'No se cuenta'), dot: false }
  if (status === 'out') return { text: t(`${p.stock_units} · out`, `${p.stock_units} · agotado`), dot: true }
  if (status === 'low') return { text: t(`${p.stock_units} · low`, `${p.stock_units} · bajo`), dot: true }
  return { text: String(p.stock_units), dot: false }
}

// --- the side panel: one product, saved as it changes ------------------------

interface Draft {
  id: string | null
  name: string
  price: string
  taxRate: number
  cost: string
  counted: boolean
  minStock: string
}
const draft = ref<Draft | null>(null)
const current = computed(() => (draft.value?.id ? (products.value.find((p) => p.id === draft.value!.id) ?? null) : null))
const formError = ref('')
const creating = ref(false)

function open(p: Product | null) {
  formError.value = ''
  adjustOpen.value = false
  receiveOpen.value = false
  draft.value = p
    ? { id: p.id, name: p.name, price: centsText(p.price_cents), taxRate: Number(p.tax_rate), cost: p.cost_cents === null ? '' : centsText(p.cost_cents), counted: p.stock_units !== null, minStock: p.min_stock === null ? '' : String(p.min_stock) }
    : { id: null, name: '', price: '', taxRate: 21, cost: '', counted: true, minStock: '' }
  if (!p) nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="product-name"]')?.focus())
}
function closePanel() {
  draft.value = null
}

// What the draft says, checked: the row to write, or why it cannot be.
function readDraft(d: Draft): { row: { name: string; price_cents: number; tax_rate: number; cost_cents: number | null; min_stock: number | null }; error: '' } | { error: string } {
  const name = d.name.trim()
  const cents = parseEurosToCents(d.price)
  if (!name || cents === null || !Number.isFinite(cents) || cents < 0) return { error: t('A product needs a name and a price.', 'Un producto necesita nombre y precio.') }
  const cost = d.cost.trim() === '' ? null : parseEurosToCents(d.cost)
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) return { error: t('The cost is an amount in euros.', 'El coste es un importe en euros.') }
  const min = d.minStock.trim() === '' ? null : Number(d.minStock)
  if (min !== null && (!Number.isInteger(min) || min < 0)) return { error: t('The minimum is a whole number of units.', 'El mínimo es un número entero de unidades.') }
  return { row: { name, price_cents: cents, tax_rate: d.taxRate, cost_cents: cost, min_stock: d.counted ? min : null }, error: '' }
}

async function create() {
  const d = draft.value
  if (!d || d.id) return
  formError.value = ''
  const read = readDraft(d)
  if (!('row' in read)) {
    formError.value = read.error
    return
  }
  creating.value = true
  const { data, error } = await supabase
    .from('services_products')
    .insert({ ...read.row, account_id: store.accountId!, kind: 'product', stock_units: d.counted ? 0 : null })
    .select('id')
    .single()
  creating.value = false
  if (error) {
    formError.value = error.message
    return
  }
  await load()
  d.id = data.id
  saveState.value = 'saved'
}

// An existing one saves as each field is left.
async function save() {
  const d = draft.value
  const p = current.value
  if (!d?.id || !p) return
  formError.value = ''
  const read = readDraft(d)
  if (!('row' in read)) {
    formError.value = read.error
    return
  }
  const row = read.row
  if (row.name === p.name && row.price_cents === p.price_cents && row.tax_rate === Number(p.tax_rate) && row.cost_cents === p.cost_cents && row.min_stock === p.min_stock) return
  saveState.value = 'saving'
  const { error } = await supabase.from('services_products').update(row).eq('id', p.id)
  if (error) {
    saveState.value = 'error'
    formError.value = error.message
    return
  }
  Object.assign(p, row)
  saveState.value = 'saved'
}

// Counting is switched on or off at zero; units only arrive with a delivery.
async function setCounted(on: boolean) {
  const d = draft.value
  if (!d) return
  formError.value = ''
  const p = current.value
  if (!p) {
    d.counted = on
    return
  }
  if (!on && p.stock_units !== null && p.stock_units > 0) {
    formError.value = t('Adjust the stock to zero before you stop counting it.', 'Ajusta el stock a cero antes de dejar de contarlo.')
    return
  }
  saveState.value = 'saving'
  const row = { stock_units: on ? 0 : null, min_stock: on ? (d.minStock.trim() === '' ? null : Number(d.minStock)) : null }
  const { error } = await supabase.from('services_products').update(row).eq('id', p.id)
  if (error) {
    saveState.value = 'error'
    formError.value = error.message
    return
  }
  Object.assign(p, row)
  d.counted = on
  if (!on) {
    adjustOpen.value = false
    d.minStock = ''
  }
  saveState.value = 'saved'
}

function leftLabel(p: Product) {
  const n = p.stock_units ?? 0
  const status = stockStatus(p.stock_units, p.min_stock)
  if (status === 'out') return t('None left', 'No queda ninguna')
  const units = n === 1 ? t('1 unit', '1 unidad') : t(`${n} units`, `${n} unidades`)
  if (status === 'low') return p.min_stock !== null && n < p.min_stock ? t(`${units}, under the minimum`, `${units}, menos que el mínimo`) : t(`${units}, at the minimum`, `${units}, en el mínimo`)
  return units
}

// --- adjust (broken, expired, counted) and receive, inside the panel ---------
const adjustOpen = ref(false)
const adjustDelta = ref('')
const adjustReason = ref('')
const receiveOpen = ref(false)
const receiveUnits = ref('')
const receiveCost = ref('')
const receiveSupplier = ref('')
const stockError = ref('')
const stockBusy = ref(false)

function openAdjust() {
  receiveOpen.value = false
  adjustOpen.value = true
  adjustDelta.value = ''
  adjustReason.value = ''
  stockError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="adjust-delta"]')?.focus())
}
function openReceive() {
  adjustOpen.value = false
  receiveOpen.value = true
  receiveUnits.value = ''
  receiveCost.value = ''
  receiveSupplier.value = ''
  stockError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="receive-units"]')?.focus())
}

async function afterStockChange(id: string) {
  await load()
  const p = products.value.find((x) => x.id === id)
  if (p && draft.value?.id === id) {
    draft.value.counted = p.stock_units !== null
    draft.value.cost = p.cost_cents === null ? '' : centsText(p.cost_cents)
  }
  saveState.value = 'saved'
}

async function adjust() {
  const p = current.value
  if (!p) return
  stockError.value = ''
  const delta = Number(adjustDelta.value)
  if (!Number.isInteger(delta) || delta === 0 || !adjustReason.value.trim()) {
    stockError.value = t('Units (e.g. -2) and a reason.', 'Unidades (p. ej. -2) y un motivo.')
    return
  }
  stockBusy.value = true
  const { error } = await supabase.rpc('adjust_product_stock', { p_product_id: p.id, p_delta: delta, p_kind: 'adjust', p_reason: adjustReason.value.trim() })
  stockBusy.value = false
  if (error) {
    stockError.value = error.message
    return
  }
  adjustOpen.value = false
  await afterStockChange(p.id)
}

async function receiveOne() {
  const p = current.value
  if (!p) return
  stockError.value = ''
  const units = Number(receiveUnits.value)
  const cost = receiveCost.value.trim() === '' ? null : parseEurosToCents(receiveCost.value)
  if (!Number.isInteger(units) || units <= 0) {
    stockError.value = t('Say how many units arrived.', 'Indica cuántas unidades han llegado.')
    return
  }
  stockBusy.value = true
  const { error } = await supabase.rpc('adjust_product_stock', { p_product_id: p.id, p_delta: units, p_kind: 'receive', p_unit_cost_cents: cost, p_supplier: receiveSupplier.value.trim() || null })
  stockBusy.value = false
  if (error) {
    stockError.value = error.message
    return
  }
  receiveOpen.value = false
  await afterStockChange(p.id)
}

// --- «Recibir mercancía»: one delivery of several products -------------------
interface DeliveryLine {
  productId: string
  units: string
  cost: string
}
const deliveryOpen = ref(false)
const deliveryLines = ref<DeliveryLine[]>([])
const deliverySupplier = ref('')
const deliveryError = ref('')
const delivering = ref(false)

function openDelivery() {
  draft.value = null
  deliveryLines.value = [{ productId: products.value[0]?.id ?? '', units: '', cost: '' }]
  deliverySupplier.value = ''
  deliveryError.value = ''
  deliveryOpen.value = true
}
function addDeliveryLine() {
  const used = new Set(deliveryLines.value.map((l) => l.productId))
  deliveryLines.value.push({ productId: products.value.find((p) => !used.has(p.id))?.id ?? '', units: '', cost: '' })
}

async function receiveDelivery() {
  deliveryError.value = ''
  const lines = deliveryLines.value.filter((l) => l.productId && l.units.trim() !== '')
  if (!lines.length || lines.some((l) => !Number.isInteger(Number(l.units)) || Number(l.units) <= 0)) {
    deliveryError.value = t('Say how many units arrived.', 'Indica cuántas unidades han llegado.')
    return
  }
  delivering.value = true
  // One movement per product, in turn: a refusal stops the rest, and what
  // went in before it stays in (each is a delivery of its own).
  for (const [i, l] of lines.entries()) {
    const cost = l.cost.trim() === '' ? null : parseEurosToCents(l.cost)
    const { error } = await supabase.rpc('adjust_product_stock', { p_product_id: l.productId, p_delta: Number(l.units), p_kind: 'receive', p_unit_cost_cents: cost, p_supplier: deliverySupplier.value.trim() || null })
    if (error) {
      delivering.value = false
      deliveryError.value = error.message
      deliveryLines.value = deliveryLines.value.filter((x) => !lines.slice(0, i).includes(x))
      await load()
      return
    }
  }
  delivering.value = false
  deliveryOpen.value = false
  await load()
  saveState.value = 'saved'
}

const input = 'h-9 touch:h-11 w-full min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14px]'
const fieldLabel = 'flex w-[150px] shrink-0 items-center gap-1 text-ink-500'
const h3 = 'flex-1 text-[15px] font-medium text-ink-900'
const ghostBtn = 'inline-flex h-[34px] items-center gap-1.5 rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const grid = 'grid grid-cols-[minmax(0,1fr)_84px_90px_28px] items-center gap-x-3 sm:grid-cols-[minmax(0,1fr)_96px_110px_120px_76px_28px] sm:gap-x-4'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Products & stock', 'Productos y stock')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[920px] flex-1 flex-col" data-cy="products-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Products & stock', 'Productos y stock') }}</h2>
              <UiHelpIcon
                :text="t(
                  'What you sell over the counter. Sold from the patient\'s Money tab: it takes it from stock and issues the factura at each product\'s IVA.',
                  'Lo que vendes en mostrador. Se vende desde la pestaña Dinero del paciente: descuenta el stock y factura con el IVA de cada producto.',
                )"
              />
            </div>
            <button v-if="products.length" type="button" :class="ghostBtn" data-cy="receive-open" @click="openDelivery">{{ t('Receive a delivery', 'Recibir mercancía') }}</button>
            <UiBtn variant="primary" data-cy="product-new" @click="open(null)">{{ t('New product', 'Nuevo producto') }}</UiBtn>
          </header>

          <p v-if="lowCount" class="mt-2 flex items-center gap-[7px] text-[13.5px] text-ink-500" data-cy="products-low-count">
            <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-warning-accent" aria-hidden="true" />
            {{ t(`${lowCount} low on stock`, `${lowCount} con stock bajo`) }}
          </p>

          <section :aria-label="t('Products', 'Productos')" class="mt-6">
            <div :class="grid" class="pb-2.5 text-[13px] text-ink-500">
              <span>{{ t('Product', 'Producto') }}</span>
              <span class="text-right">{{ t('Price', 'Precio') }}</span>
              <span class="text-right">{{ t('Stock', 'Stock') }}</span>
              <span class="text-right max-sm:hidden">{{ t(`Sold in ${monthName}`, `Vendidos en ${monthName}`) }}</span>
              <span class="text-right max-sm:hidden">{{ t('Margin', 'Margen') }}</span>
              <span />
            </div>
            <template v-if="loading">
              <div v-for="i in 3" :key="i" class="flex min-h-[56px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="h-4 w-full max-w-[420px] rounded-ctlSm" /></div>
            </template>
            <p v-else-if="!products.length" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="products-empty">{{ t('No products yet.', 'Todavía no hay productos.') }}</p>
            <div
              v-for="p in loading ? [] : products"
              :key="p.id"
              role="button"
              tabindex="0"
              :class="[grid, draft?.id === p.id ? 'bg-surface-subtle' : '']"
              class="min-h-[56px] cursor-pointer border-t border-line-row py-1.5 text-[14.5px] hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none"
              data-cy="product-row"
              :data-name="p.name"
              :aria-label="t(`Open ${p.name}`, `Abrir ${p.name}`)"
              @click="open(p)"
              @keydown.enter="open(p)"
            >
              <span class="truncate text-ink-900">{{ p.name }}</span>
              <span class="text-right tabular-nums text-ink-900">{{ formatMoney(p.price_cents) }}</span>
              <span class="flex items-center justify-end gap-[7px] text-right tabular-nums" :class="p.stock_units === null ? 'text-[13.5px] text-ink-500' : 'text-ink-900'" data-cy="product-stock">
                <span v-if="stockCell(p).dot" class="h-[7px] w-[7px] shrink-0 rounded-full bg-warning-accent" aria-hidden="true" />
                {{ stockCell(p).text }}
              </span>
              <span class="text-right tabular-nums text-ink-900 max-sm:hidden" data-cy="product-sold">{{ soldThisMonth.get(p.id) ?? 0 }}</span>
              <span class="text-right tabular-nums text-ink-900 max-sm:hidden" data-cy="product-margin">{{ margin(p) === null ? '—' : `${margin(p)} %` }}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="justify-self-end text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>

    <!-- One product, saved as it changes -->
    <SettingsSidePanel v-if="draft" :title="draft.id ? (current?.name ?? draft.name) : t('New product', 'Nuevo producto')" cy="product-form" @close="closePanel">
      <template v-if="current" #actions>
        <UiMenu :name="current.name" cy="product-more" :items="[{ label: t('See its stock movements', 'Ver sus movimientos de stock'), to: `/reports/stock?product=${current.id}`, cy: 'product-movements' }]" />
      </template>

      <section aria-labelledby="h-product">
        <div class="flex items-center pb-2"><h3 id="h-product" :class="h3">{{ t('Product', 'Producto') }}</h3></div>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Name', 'Nombre') }}</span>
          <input v-model="draft.name" data-cy="product-name" type="text" maxlength="120" :class="[input, 'flex-1']" @change="save" @keydown.enter.prevent="draft.id ? save() : create()" />
        </label>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Price incl. IVA', 'Precio con IVA') }}</span>
          <span class="flex items-center gap-2 text-[13px] text-ink-500">
            <input v-model="draft.price" data-cy="product-price" inputmode="decimal" :class="[input, '!w-[110px] text-right']" @change="save" />{{ currencySymbol() }}
          </span>
        </label>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('IVA', 'IVA') }}</span>
          <select v-model.number="draft.taxRate" data-cy="product-tax" :class="[input, '!w-[110px]']" @change="save">
            <option v-for="r in PRODUCT_TAX_RATES" :key="r" :value="r">{{ r }} %</option>
          </select>
        </label>
        <div :class="fieldRow">
          <label for="product-cost" :class="fieldLabel">
            {{ t('Cost per unit', 'Coste por unidad') }}
            <UiHelpIcon :text="t('For the margin. Each delivery received with a cost updates it.', 'Para calcular el margen. Se actualiza con el coste de cada entrega.')" />
          </label>
          <span class="flex items-center gap-2 text-[13px] text-ink-500">
            <input id="product-cost" v-model="draft.cost" data-cy="product-cost" inputmode="decimal" :class="[input, '!w-[110px] text-right']" @change="save" />
            {{ currencySymbol() }} <template v-if="current && margin(current) !== null">· {{ t(`margin ${margin(current)} %`, `margen ${margin(current)} %`) }}</template>
          </span>
        </div>
      </section>

      <section aria-labelledby="h-stock">
        <div class="flex items-center gap-1 pb-2">
          <h3 id="h-stock" :class="h3">{{ t('Stock', 'Stock') }}</h3>
          <template v-if="current && current.stock_units !== null">
            <button type="button" :class="ghostBtn" data-cy="product-adjust" @click="openAdjust">{{ t('Adjust', 'Ajustar') }}</button>
            <button type="button" :class="ghostBtn" data-cy="product-receive" @click="openReceive">{{ t('Receive', 'Recibir') }}</button>
          </template>
        </div>
        <div :class="fieldRow">
          <span :id="'product-counted-label'" :class="fieldLabel">{{ t('Count stock', 'Contar stock') }}</span>
          <UiSwitch tone="ink" :model-value="draft.counted" aria-labelledby="product-counted-label" data-cy="product-counted" @update:model-value="setCounted" />
        </div>
        <div v-if="current && current.stock_units !== null" :class="fieldRow">
          <span :class="fieldLabel">{{ t('Left', 'Quedan') }}</span>
          <span class="flex items-center gap-[7px] text-[14px] text-ink-900" data-cy="product-left">
            <span v-if="['low', 'out'].includes(stockStatus(current.stock_units, current.min_stock))" class="h-[7px] w-[7px] shrink-0 rounded-full bg-warning-accent" aria-hidden="true" />
            {{ leftLabel(current) }}
          </span>
        </div>
        <div v-if="draft.counted" :class="fieldRow">
          <label for="product-min" :class="fieldLabel">
            {{ t('Minimum', 'Mínimo') }}
            <UiHelpIcon :text="t('At or under this, the list says the stock is low.', 'Por debajo de esto sale «stock bajo» en esta lista.')" />
          </label>
          <input id="product-min" v-model="draft.minStock" data-cy="product-min" inputmode="numeric" :class="[input, '!w-[110px] text-right']" @change="save" />
        </div>

        <!-- Ajustar: broken, expired, counted -->
        <form v-if="adjustOpen" class="flex flex-wrap items-center gap-2 border-t border-line-row py-2" data-cy="adjust-form" @submit.prevent="adjust">
          <input v-model="adjustDelta" data-cy="adjust-delta" inputmode="numeric" placeholder="-2" :aria-label="t('Units (+/−)', 'Unidades (+/−)')" :class="[input, '!w-20 text-right']" @keydown.esc="adjustOpen = false" />
          <input v-model="adjustReason" data-cy="adjust-reason" :placeholder="t('Expired, broken, counted…', 'Caducado, roto, recuento…')" :aria-label="t('Reason', 'Motivo')" :class="[input, 'flex-1']" @keydown.esc="adjustOpen = false" />
          <button type="submit" data-cy="adjust-save" :class="iconBtn" :disabled="stockBusy" :aria-label="t('Adjust stock', 'Ajustar stock')" :title="t('Adjust stock', 'Ajustar stock')">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
          </button>
          <button type="button" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="adjustOpen = false">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </form>

        <!-- Recibir: one delivery of this product -->
        <form v-if="receiveOpen" class="flex flex-wrap items-center gap-2 border-t border-line-row py-2" data-cy="receive-form" @submit.prevent="receiveOne">
          <input v-model="receiveUnits" data-cy="receive-units" inputmode="numeric" :placeholder="t('Units', 'Unidades')" :aria-label="t('Units', 'Unidades')" :class="[input, '!w-24 text-right']" @keydown.esc="receiveOpen = false" />
          <input v-model="receiveCost" data-cy="receive-cost" inputmode="decimal" :placeholder="withCurrencySymbol(t('Cost € (optional)', 'Coste € (opcional)'))" :aria-label="withCurrencySymbol(t('Cost per unit (€, optional)', 'Coste por unidad (€, opcional)'))" :class="[input, '!w-36 text-right']" @keydown.esc="receiveOpen = false" />
          <input v-model="receiveSupplier" data-cy="receive-supplier" :placeholder="t('Supplier (optional)', 'Proveedor (opcional)')" :aria-label="t('Supplier (optional)', 'Proveedor (opcional)')" :class="[input, 'min-w-[140px] flex-1']" @keydown.esc="receiveOpen = false" />
          <button type="submit" data-cy="receive-save" :class="iconBtn" :disabled="stockBusy" :aria-label="t('Add to stock', 'Sumar al stock')" :title="t('Add to stock', 'Sumar al stock')">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
          </button>
          <button type="button" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="receiveOpen = false">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </form>
        <p v-if="stockError" role="alert" class="pt-1 text-[13px] text-danger-text" data-cy="stock-error">{{ stockError }}</p>
        <div class="border-t border-line-row" />
      </section>

      <p v-if="formError" role="alert" class="text-[13px] text-danger-text" data-cy="product-error">{{ formError }}</p>
      <div v-if="!draft.id" class="flex items-center gap-2">
        <UiBtn type="button" variant="primary" data-cy="product-save" :disabled="creating" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create', 'Crear') }}</UiBtn>
        <UiBtn type="button" @click="closePanel">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
      <SettingsSaveState :state="saveState" />
    </SettingsSidePanel>

    <!-- «Recibir mercancía»: a delivery of several products at once -->
    <SettingsSidePanel v-if="deliveryOpen" :title="t('Receive a delivery', 'Recibir mercancía')" cy="delivery-form" @close="deliveryOpen = false">
      <form class="flex flex-col" @submit.prevent="receiveDelivery">
        <div class="grid grid-cols-[minmax(0,1fr)_80px_96px_34px] gap-x-2 pb-2 text-[13px] text-ink-500">
          <span>{{ t('Product', 'Producto') }}</span>
          <span class="text-right">{{ t('Units', 'Unidades') }}</span>
          <span class="text-right">{{ withCurrencySymbol(t('Cost €', 'Coste €')) }}</span>
          <span />
        </div>
        <div v-for="(l, i) in deliveryLines" :key="i" class="grid grid-cols-[minmax(0,1fr)_80px_96px_34px] items-center gap-x-2 border-t border-line-row py-2" data-cy="delivery-line">
          <select v-model="l.productId" data-cy="delivery-product" :aria-label="t('Product', 'Producto')" :class="input">
            <option v-for="p in products" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <input v-model="l.units" data-cy="delivery-units" inputmode="numeric" :aria-label="t('Units', 'Unidades')" :class="[input, 'text-right']" />
          <input v-model="l.cost" data-cy="delivery-cost" inputmode="decimal" :placeholder="t('optional', 'opcional')" :aria-label="withCurrencySymbol(t('Cost per unit (€, optional)', 'Coste por unidad (€, opcional)'))" :class="[input, 'text-right']" />
          <button v-if="deliveryLines.length > 1" type="button" :class="iconBtn" :aria-label="t('Remove this product', 'Quitar este producto')" :title="t('Remove', 'Quitar')" @click="deliveryLines.splice(i, 1)">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <button v-if="deliveryLines.length < products.length" type="button" class="flex min-h-[44px] items-center gap-2 border-t border-line-row text-left text-[14px] text-ink-500 hover:text-ink-900" data-cy="delivery-add-line" @click="addDeliveryLine">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('Add another product', 'Añadir otro producto') }}
        </button>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Supplier', 'Proveedor') }}</span>
          <input v-model="deliverySupplier" data-cy="delivery-supplier" :placeholder="t('optional', 'opcional')" :class="[input, 'flex-1']" />
        </label>
        <div class="border-t border-line-row" />
        <p v-if="deliveryError" role="alert" class="pt-2 text-[13px] text-danger-text">{{ deliveryError }}</p>
        <div class="flex items-center gap-2 pt-4">
          <UiBtn type="submit" variant="primary" data-cy="delivery-save" :disabled="delivering">{{ delivering ? t('Adding…', 'Añadiendo…') : t('Add to stock', 'Sumar al stock') }}</UiBtn>
          <UiBtn type="button" @click="deliveryOpen = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        </div>
      </form>
    </SettingsSidePanel>

    <SettingsSaveState v-if="!draft" :state="saveState" />
  </div>
</template>
