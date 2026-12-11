<script setup lang="ts">
import { computePresetRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'

// Informes › Stock: every movement of the products' stock in a period --
// sales and returns (from facturas), deliveries and adjustments (from
// Settings › Productos) -- for one product or all of them.
//
// It used to be a table under the product list in Settings, thirty rows for
// the product selected. Settings shows no figures since Ajustes 5 (11 Dec
// 2026); a product's panel links here with ?product=<id>.
interface Movement {
  id: string
  product_id: string
  delta: number
  kind: string
  reason: string | null
  supplier: string | null
  created_at: string
  invoices: { patients: { first_name: string; last_name: string | null } | null } | null
}

const supabase = useSupabaseClient()
const route = useRoute()
const router = useRouter()
const t = useT()
const { preference: lang } = useLang()

const range = ref(computePresetRange({ months: 1 }))
const product = ref(typeof route.query.product === 'string' ? route.query.product : '')
const products = ref<{ id: string; name: string }[]>([])
const rows = ref<Movement[]>([])
const loading = ref(true)
const failed = ref(false)
const pdfRoot = ref<HTMLElement | null>(null)

onMounted(async () => {
  const { data } = await supabase.from('services_products').select('id, name').eq('kind', 'product').order('name')
  products.value = data ?? []
})

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const { from, to } = rangeBounds(range.value)
    const data = await fetchAllRows<Movement>((f, tt) => {
      let q = supabase
        .from('product_stock_movements')
        .select('id, product_id, delta, kind, reason, supplier, created_at, invoices(patients(first_name, last_name))')
        .gte('created_at', from.toISOString())
        .lt('created_at', to.toISOString())
      if (product.value) q = q.eq('product_id', product.value)
      return q.order('created_at', { ascending: false }).range(f, tt) as any
    })
    if (mine !== run) return
    rows.value = data
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
watch([range, product], load, { immediate: true })
// The filter is in the address, so a link from a product's panel opens on it.
watch(product, (id) => router.replace({ query: { ...route.query, product: id || undefined } }))

const productName = (id: string) => products.value.find((p) => p.id === id)?.name ?? '—'
const dateOf = (iso: string) => new Date(iso).toLocaleDateString(uiLocaleTag(lang.value), { day: 'numeric', month: 'short', year: 'numeric' })
const personOf = (m: Movement) => {
  const p = m.invoices?.patients
  return p ? `${p.first_name} ${p.last_name ?? ''}`.trimEnd() : ''
}
function kindLabel(kind: string) {
  if (kind === 'sale') return t('Sale', 'Venta')
  if (kind === 'return') return t('Returned', 'Devolución')
  if (kind === 'receive') return t('Delivery', 'Entrada')
  return t('Adjustment', 'Ajuste')
}
// Who or why: the patient for a sale or a return, the supplier for a delivery,
// the reason for an adjustment.
function detailOf(m: Movement) {
  if (m.kind === 'sale') return personOf(m)
  if (m.kind === 'return') return [personOf(m), m.reason].filter(Boolean).join(' · ')
  if (m.kind === 'receive') return m.supplier ?? ''
  return m.reason ?? ''
}

const unitsIn = computed(() => rows.value.filter((m) => m.kind === 'receive').reduce((a, m) => a + m.delta, 0))
const unitsSold = computed(() => rows.value.filter((m) => m.kind === 'sale' || m.kind === 'return').reduce((a, m) => a - m.delta, 0))
const adjusted = computed(() => rows.value.filter((m) => m.kind === 'adjust').reduce((a, m) => a + m.delta, 0))
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')

const th = 'px-3 py-2 text-left text-[13px] font-normal text-ink-500'
const td = 'px-3 py-2.5 text-[13.5px] text-ink-700'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Stock', 'Stock')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Stock', 'Stock')" :range="range" :practitioner-id="null" :clinic-id="null" />
      </div>
    </PageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="stock-report" :data-ready="loading ? undefined : 'true'">
      <div class="flex flex-wrap items-center gap-2">
        <ReportsDateRangeSelect v-model="range" />
        <select v-model="product" class="h-9 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11" :aria-label="t('Product', 'Producto')" data-pdf-skip data-cy="stock-product">
          <option value="">{{ t('All products', 'Todos los productos') }}</option>
          <option v-for="p in products" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </div>

      <p v-if="failed" role="alert" class="mt-4 text-[13.5px] text-danger-text">
        {{ t('The report could not be loaded.', 'No se ha podido cargar el informe.') }}
        <button type="button" class="ml-2 underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
      </p>

      <div class="mt-4 grid grid-cols-2 gap-y-5 border-b border-line-divider pb-6 lg:grid-cols-4">
        <ReportsStat :label="t('Movements', 'Movimientos')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-count">{{ rows.length }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Units received', 'Unidades recibidas')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-in">{{ unitsIn }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Units sold', 'Unidades vendidas')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-sold">{{ unitsSold }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Adjusted', 'Ajustado')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-adjusted">{{ signed(adjusted) }}</p>
        </ReportsStat>
      </div>

      <template v-if="!loading">
        <p v-if="!rows.length" class="mt-4 text-[13px] text-ink-muted" data-cy="stock-empty">{{ t('No stock movements in this period.', 'No hay movimientos de stock en este periodo.') }}</p>
        <div v-else class="mt-2 overflow-x-auto" data-pdf-block="table" :data-pdf-title="t('Stock movements', 'Movimientos de stock')">
          <table class="w-full min-w-[640px]">
            <thead class="border-b border-line">
              <tr>
                <th :class="th">{{ t('Date', 'Fecha') }}</th>
                <th :class="th">{{ t('Product', 'Producto') }}</th>
                <th :class="th">{{ t('Movement', 'Movimiento') }}</th>
                <th :class="th">{{ t('Detail', 'Detalle') }}</th>
                <th :class="th" class="text-right">{{ t('Units', 'Unidades') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <tr v-for="m in rows" :key="m.id" data-cy="stock-row" :data-kind="m.kind">
                <td :class="td" class="whitespace-nowrap tabular-nums text-[12.5px]">{{ dateOf(m.created_at) }}</td>
                <td :class="td" class="text-ink-900">{{ productName(m.product_id) }}</td>
                <td :class="td">{{ kindLabel(m.kind) }}</td>
                <td :class="td">{{ detailOf(m) }}</td>
                <td :class="[td, 'text-right tabular-nums', m.delta < 0 ? 'text-ink-900' : 'text-success-text']">{{ signed(m.delta) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </div>
</template>
