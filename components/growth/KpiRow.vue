<script setup lang="ts">
import type { GrowthKpi } from '~/utils/growthDashboard'

// The figures in one row, split by hairlines -- never cards (canvas
// MxDXfys64T6RGM8rmFAVMe). Deltas are grey whatever their direction: the
// number already says whether it is good.
defineProps<{ kpis: GrowthKpi[] }>()
</script>

<template>
  <div class="grid grid-cols-2 gap-y-5 border-b border-line pb-6 sm:flex sm:gap-y-0">
    <div
      v-for="(kpi, i) in kpis"
      :key="kpi.key"
      :data-test="`kpi-${kpi.key}`"
      class="flex min-w-0 flex-1 flex-col gap-1 px-[18px] first:pl-0 sm:border-l sm:border-line sm:first:border-l-0"
      :class="i % 2 === 1 ? 'border-l border-line' : 'max-sm:pl-0'"
    >
      <span class="tabular-nums text-[24px] font-semibold leading-tight tracking-[-.02em] text-ink-900">{{ kpi.value }}</span>
      <span class="text-[12.5px] leading-snug text-ink-muted">{{ kpi.label }}<template v-if="kpi.delta"> · {{ kpi.delta }}</template></span>
    </div>
  </div>
</template>
