<script setup lang="ts">
// Bonos vendidos, on the phone: the web's pages/reports/bonos.vue, from the
// same rows and the same counting (utils/bonoSalesReport.ts). The five-column
// table is a list: the bono and its sessions on the left, the amount on the
// right.
import { computePresetRange, rangeBounds } from '../../../composables/useDateRangePresets'
import { fetchAllRows } from '../../../composables/useFetchAllRows'
import { BONO_SALE_COLUMNS, bonoSalesLines, bonoSalesTotal, type BonoSaleRow } from '../../../utils/bonoSalesReport'
import { formatMoney } from '../../../utils/money'

definePageMeta({ layout: 'practitioner' })

const PATH = '/reports/bonos'
const supabase = useSupabaseClient()
const t = useT()
const { canOpen, context } = useReportAccess()
const range = ref(computePresetRange({ months: 1 }))
const rows = ref<BonoSaleRow[]>([])
const templates = ref<Map<string, string>>(new Map())
const loading = ref(true)
const failed = ref(false)

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const { from, to } = rangeBounds(range.value)
    const [sales, { data: names, error }] = await Promise.all([
      fetchAllRows<BonoSaleRow>((f, tt) =>
        supabase
          .from('package_purchases')
          .select(BONO_SALE_COLUMNS)
          .gte('purchased_at', from.toISOString())
          .lt('purchased_at', to.toISOString())
          .order('purchased_at', { ascending: false })
          .order('id')
          .range(f, tt) as any,
      ),
      supabase.from('packages').select('id, name'),
    ])
    if (error) throw error
    if (mine !== run) return
    rows.value = sales
    templates.value = new Map((names ?? []).map((p) => [p.id, p.name]))
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
// Only once the role is known to include it: a refused read would come back
// empty and read as "nothing sold".
const allowed = computed(() => !!context.value && canOpen(PATH))
watch([allowed, range], () => { if (allowed.value) load() }, { immediate: true })

const lines = computed(() => bonoSalesLines(rows.value, templates.value))
const total = computed(() => bonoSalesTotal(lines.value))
function detail(l: { sold: number; open: number; pending: number }) {
  const sold = t(`${l.sold} sold`, `${l.sold} vendidos`)
  if (!l.open) return `${sold} · ${t('no sessions left', 'sin sesiones pendientes')}`
  return `${sold} · ${t(`${l.open} with sessions left (${l.pending})`, `${l.open} con sesiones pendientes (${l.pending})`)}`
}
</script>

<template>
  <ReportScreen :title="t('Bonos', 'Bonos')" :path="PATH" :description="t('Bonos sold in the period, and the sessions still to use', 'Bonos vendidos en el periodo y las sesiones que quedan por usar')">
    <template #filters><ReportRangePicker v-model="range" /></template>
    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
      <ReportsStat :label="t('Bonos sold', 'Bonos vendidos')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-sold">{{ total.sold }}</p>
      </ReportsStat>
      <ReportsStat :label="t('Amount', 'Importe')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-amount">{{ formatMoney(total.cents) }}</p>
      </ReportsStat>
      <ReportsStat :label="t('With sessions left', 'Con sesiones pendientes')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-open">{{ total.open }}</p>
      </ReportsStat>
      <ReportsStat :label="t('Sessions to use', 'Sesiones por usar')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-pending">{{ total.pending }}</p>
      </ReportsStat>
    </div>
    <ReportsModule :title="t('Bonos sold', 'Bonos vendidos')" :loading="loading" skeleton="list" :rows="5">
      <p v-if="!lines.length && !failed" class="py-4 text-center text-[13.5px] text-ink-faint" data-cy="bonos-empty">{{ t('No bonos sold in this period.', 'No se han vendido bonos en este periodo.') }}</p>
      <ul v-else class="mt-1" data-cy="bonos-list">
        <ReportRow v-for="l in lines" :key="l.key" :title="l.name" :subtitle="detail(l)" :value="formatMoney(l.cents)" />
      </ul>
    </ReportsModule>
  </ReportScreen>
</template>
