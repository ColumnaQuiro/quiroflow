<script setup lang="ts">
import { computePresetRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'
import { formatMoney } from '~/utils/money'

// Informes › Bonos: what each bono sold in a period, for how much, and how
// many of those still have sessions to use. Settings › Bonos used to carry a
// "N vendidos · M con sesiones" line per bono; Settings shows no figures since
// Ajustes 5 (11 Dec 2026), so they are here, for any period.
//
// A sale is grouped under the template it was sold from, or under its own name
// when the template has since been removed (package_id is then null) or it
// was imported without one.
interface Purchase {
  package_id: string | null
  package_name: string
  sessions_total: number
  sessions_used: number
  is_closed: boolean
  price_cents: number
}
interface Line { key: string; name: string; sold: number; cents: number; open: number; pending: number }

const supabase = useSupabaseClient()
const t = useT()

const range = ref(computePresetRange({ months: 1 }))
const rows = ref<Purchase[]>([])
const templates = ref<Map<string, string>>(new Map())
const loading = ref(true)
const failed = ref(false)
const pdfRoot = ref<HTMLElement | null>(null)

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const { from, to } = rangeBounds(range.value)
    const [data, { data: pk }] = await Promise.all([
      fetchAllRows<Purchase>((f, tt) =>
        supabase
          .from('package_purchases')
          .select('package_id, package_name, sessions_total, sessions_used, is_closed, price_cents')
          .gte('purchased_at', from.toISOString())
          .lt('purchased_at', to.toISOString())
          .order('purchased_at', { ascending: false })
          .range(f, tt) as any,
      ),
      supabase.from('packages').select('id, name'),
    ])
    if (mine !== run) return
    rows.value = data
    templates.value = new Map((pk ?? []).map((p) => [p.id, p.name]))
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
watch(range, load, { immediate: true })

// A bono still has sessions when it is not closed and not used up.
const left = (p: Purchase) => (p.is_closed ? 0 : Math.max(0, p.sessions_total - p.sessions_used))

const lines = computed<Line[]>(() => {
  const by = new Map<string, Line>()
  for (const p of rows.value) {
    const key = p.package_id && templates.value.has(p.package_id) ? p.package_id : `name:${p.package_name}`
    const name = (p.package_id && templates.value.get(p.package_id)) || p.package_name
    const line = by.get(key) ?? { key, name, sold: 0, cents: 0, open: 0, pending: 0 }
    line.sold += 1
    line.cents += p.price_cents
    if (left(p) > 0) {
      line.open += 1
      line.pending += left(p)
    }
    by.set(key, line)
  }
  return [...by.values()].sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name))
})
const total = computed(() => lines.value.reduce((a, l) => ({ sold: a.sold + l.sold, cents: a.cents + l.cents, open: a.open + l.open, pending: a.pending + l.pending }), { sold: 0, cents: 0, open: 0, pending: 0 }))

const th = 'px-3 py-2 text-left text-[13px] font-normal text-ink-500'
const td = 'px-3 py-2.5 text-[13.5px] text-ink-700 tabular-nums'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Bonos', 'Bonos')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton :target="pdfRoot" :title="t('Bonos', 'Bonos')" :range="range" :practitioner-id="null" :clinic-id="null" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="bonos-report" :data-ready="loading ? undefined : 'true'">
      <div class="flex flex-wrap items-center gap-2">
        <UiDateRangeSelect v-model="range" />
      </div>

      <p v-if="failed" role="alert" class="mt-4 text-[13.5px] text-danger-text">
        {{ t('The report could not be loaded.', 'No se ha podido cargar el informe.') }}
        <UiBtn variant="link" tone="inherit" class="ml-2" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>

      <div class="mt-4 grid grid-cols-2 gap-y-5 border-b border-line-divider pb-6 lg:grid-cols-4">
        <ReportsStat :label="t('Bonos sold', 'Bonos vendidos')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-sold">{{ total.sold }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Amount', 'Importe')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-amount">{{ formatMoney(total.cents) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('With sessions left', 'Con sesiones pendientes')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-open">{{ total.open }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Sessions to use', 'Sesiones por usar')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="bonos-pending">{{ total.pending }}</p>
        </ReportsStat>
      </div>

      <template v-if="!loading">
        <p v-if="!lines.length" class="mt-4 text-[13px] text-ink-muted" data-cy="bonos-empty">{{ t('No bonos sold in this period.', 'No se han vendido bonos en este periodo.') }}</p>
        <div v-else class="mt-2 overflow-x-auto" data-pdf-block="table" :data-pdf-title="t('Bonos sold', 'Bonos vendidos')">
          <table class="w-full min-w-[600px]">
            <thead class="border-b border-line">
              <tr>
                <th :class="th">{{ t('Bono', 'Bono') }}</th>
                <th :class="th" class="text-right">{{ t('Sold', 'Vendidos') }}</th>
                <th :class="th" class="text-right">{{ t('With sessions left', 'Con sesiones pendientes') }}</th>
                <th :class="th" class="text-right">{{ t('Sessions to use', 'Sesiones por usar') }}</th>
                <th :class="th" class="text-right">{{ t('Amount', 'Importe') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <tr v-for="l in lines" :key="l.key" data-cy="bonos-row" :data-name="l.name">
                <td :class="td" class="text-ink-900">{{ l.name }}</td>
                <td :class="td" class="text-right" data-cy="bonos-row-sold">{{ l.sold }}</td>
                <td :class="td" class="text-right" data-cy="bonos-row-open">{{ l.open }}</td>
                <td :class="td" class="text-right" data-cy="bonos-row-pending">{{ l.pending }}</td>
                <td :class="td" class="text-right text-ink-900" data-cy="bonos-row-amount">{{ formatMoney(l.cents) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </div>
</template>
