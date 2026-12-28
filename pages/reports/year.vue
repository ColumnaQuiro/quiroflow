<script setup lang="ts">
// «Año»: every month's accounts, one under the other.
const { t, monthName, capital, plain } = useCollabText()
const year = ref(new Date().getFullYear())
const { months, loading, failed, load, years } = useCollabYear(year)
const exportsBlocked = useExportsBlocked()
const sum = (of: (r: (typeof months.value)[number]['result']) => number) => months.value.reduce((s, m) => s + of(m.result), 0)
const rows = computed(() => Array.from({ length: 12 }, (_unused, i) => {
  const key = `${year.value}-${String(i + 1).padStart(2, '0')}`
  return { key, name: capital(monthName(key)), r: months.value.find((m) => m.month === key)?.result ?? null }
}))
const head = computed(() => [t('Month', 'Mes'), t('Activity', 'Actividad'), t('Commissions', 'Comisiones'), t('Costs', 'Gastos'), t('Profit', 'Beneficio'), t('Provision', 'Provisión'), t('Can take out', 'Retirable')])
// A month that did not cover its costs has nothing to take out.
const out = (r: (typeof months.value)[number]['result']) => Math.max(0, r.withdrawableCents)
const cells = (r: (typeof months.value)[number]['result'], as: (c: number) => string) => [r.activityCents, r.commissionCents, r.fixedCostsCents, r.profitCents, r.provisionCents, out(r)].map(as)
const total = computed(() => [sum((r) => r.activityCents), sum((r) => r.commissionCents), sum((r) => r.fixedCostsCents), sum((r) => r.profitCents), sum((r) => r.provisionCents), sum(out)])
function exportCsv() {
  const n = (c: number) => (c / 100).toFixed(2)
  downloadCsv(`${t('year', 'ano')}-${year.value}`, [head.value, ...rows.value.map((x) => [x.name, ...(x.r ? cells(x.r, n) : ['', '', '', '', '', ''])]), [t('Total', 'Total'), ...total.value.map(n)]])
}
</script>

<template>
  <CollabFrame :title="t('Year', 'Año')" :loading="loading" :failed="failed" cy="report-year" @retry="load">
    <template #actions>
      <UiSelect v-model.number="year" :aria-label="t('Year', 'Año')" data-cy="year-pick"><option v-for="y in years" :key="y" :value="y">{{ y }}</option></UiSelect>
      <UiBtn :disabled="loading || failed || exportsBlocked" data-cy="year-csv" @click="exportCsv">{{ t('Export', 'Exportar') }}</UiBtn><ExportTrialTip />
    </template>
    <CollabStats :items="[
      { label: t('Activity', 'Actividad'), value: formatMoney(total[0]!), cy: 'year-activity' },
      { label: t('Profit', 'Beneficio'), value: formatMoney(total[3]!), hint: t('Before tax', 'Antes de impuestos') },
      { label: t('Can take out', 'Retirable'), value: formatMoney(total[5]!) },
      { label: t('Bono reserve', 'Reserva de bonos'), value: formatMoney(months.at(-1)?.reserveEndCents ?? 0), hint: year === years[0] ? t('As of today', 'A día de hoy') : t('At the end of the year', 'A final de año') },
    ]" />
    <CollabTable class="mt-3" :label="t('Year', 'Año')" cy="year-months" :head="head" :rows="rows.map((x) => ({ key: x.key, cells: [x.name, ...(x.r ? cells(x.r, plain) : ['', '', '', '', '', ''])] }))" :total="[t('Total', 'Total'), ...total.map(plain)]" />
  </CollabFrame>
</template>
