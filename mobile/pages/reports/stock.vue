<script setup lang="ts">
// Stock, on the phone: the web's pages/reports/stock.vue -- every movement of
// the products' stock in a period (sales and returns from facturas, deliveries
// and adjustments from Settings), for one product or all of them.
import { computePresetRange, rangeBounds } from '../../../composables/useDateRangePresets'
import { fetchAllRows } from '../../../composables/useFetchAllRows'

definePageMeta({ layout: 'practitioner' })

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

const PATH = '/reports/stock'
const supabase = useSupabaseClient()
const t = useT()
const { canOpen, context } = useReportAccess()
const { shown } = usePrivacyMode()
const range = ref(computePresetRange({ months: 1 }))
const product = ref('')
const products = ref<{ id: string; name: string }[]>([])
const rows = ref<Movement[]>([])
const loading = ref(true)
const failed = ref(false)
const PAGE = 50
const visible = ref(PAGE)

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const { from, to } = rangeBounds(range.value)
    const [moves, names] = await Promise.all([
      fetchAllRows<Movement>((f, tt) => {
        let q = supabase
          .from('product_stock_movements')
          .select('id, product_id, delta, kind, reason, supplier, created_at, invoices(patients(first_name, last_name))')
          .gte('created_at', from.toISOString())
          .lt('created_at', to.toISOString())
        if (product.value) q = q.eq('product_id', product.value)
        return q.order('created_at', { ascending: false }).order('id').range(f, tt) as any
      }),
      products.value.length ? null : supabase.from('services_products').select('id, name').eq('kind', 'product').order('name'),
    ])
    if (names?.error) throw names.error
    if (mine !== run) return
    if (names) products.value = names.data ?? []
    rows.value = moves
    visible.value = PAGE
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
const allowed = computed(() => !!context.value && canOpen(PATH))
watch([allowed, range, product], () => { if (allowed.value) load() }, { immediate: true })

const productName = (id: string) => products.value.find((p) => p.id === id)?.name ?? '—'
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const dateOf = (iso: string) => new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', year: 'numeric' })
const personOf = (m: Movement) => (m.invoices?.patients ? shown(fullNameOf(m.invoices.patients).trimEnd()) : '')
function kindLabel(kind: string) {
  if (kind === 'sale') return t('Sale', 'Venta')
  if (kind === 'return') return t('Returned', 'Devolución')
  if (kind === 'receive') return t('Delivery', 'Entrada')
  return t('Adjustment', 'Ajuste')
}
// Who or why: the patient for a sale or a return, the supplier for a delivery,
// the reason for an adjustment.
function detailOf(m: Movement) {
  const who = m.kind === 'sale' ? personOf(m) : m.kind === 'return' ? [personOf(m), m.reason].filter(Boolean).join(' · ') : m.kind === 'receive' ? m.supplier : m.reason
  return [dateOf(m.created_at), kindLabel(m.kind), who].filter(Boolean).join(' · ')
}
const sumOf = (kinds: string[]) => rows.value.filter((m) => kinds.includes(m.kind)).reduce((a, m) => a + m.delta, 0)
const unitsIn = computed(() => sumOf(['receive']))
const unitsSold = computed(() => 0 - sumOf(['sale', 'return']))
const adjusted = computed(() => sumOf(['adjust']))
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')
</script>

<template>
  <ReportScreen :title="t('Stock', 'Stock')" :path="PATH" :description="t('Sales, deliveries and adjustments of each product', 'Ventas, entradas y ajustes de cada producto')">
    <template #filters>
      <ReportRangePicker v-model="range" />
      <ReportSelect v-model="product" :options="products" :all-label="t('All products', 'Todos los productos')" :label="t('Product', 'Producto')" data-cy="stock-product" />
    </template>
    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
      <ReportsStat :label="t('Movements', 'Movimientos')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-count">{{ rows.length }}</p>
      </ReportsStat>
      <ReportsStat :label="t('Units received', 'Unidades recibidas')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-in">{{ unitsIn }}</p>
      </ReportsStat>
      <ReportsStat :label="t('Units sold', 'Unidades vendidas')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-sold">{{ unitsSold }}</p>
      </ReportsStat>
      <ReportsStat :label="t('Adjusted', 'Ajustado')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="stock-adjusted">{{ signed(adjusted) }}</p>
      </ReportsStat>
    </div>
    <ReportsModule :title="t('Stock movements', 'Movimientos de stock')" :loading="loading" skeleton="list" :rows="6">
      <p v-if="!rows.length && !failed" class="py-4 text-center text-[13.5px] text-ink-faint" data-cy="stock-empty">{{ t('No stock movements in this period.', 'No hay movimientos de stock en este periodo.') }}</p>
      <template v-else>
        <ul class="mt-1" data-cy="stock-list">
          <ReportRow v-for="m in rows.slice(0, visible)" :key="m.id" :title="productName(m.product_id)" :subtitle="detailOf(m)" :value="signed(m.delta)" />
        </ul>
        <AppButton v-if="rows.length > visible" class="mt-2 w-full" @click="visible += PAGE">
          {{ t(`Show more (${rows.length - visible})`, `Ver más (${rows.length - visible})`) }}
        </AppButton>
      </template>
    </ReportsModule>
  </ReportScreen>
</template>
