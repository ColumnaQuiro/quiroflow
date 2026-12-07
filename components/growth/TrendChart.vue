<script setup lang="ts">
import type { GrowthTrendPoint } from '~/utils/growthDashboard'

const props = defineProps<{
  points: GrowthTrendPoint[]
  axis: string[]
  /** Indexes of the weeks inside the month on screen: drawn in ink. */
  current?: number[]
}>()

const t = useT()

// New leads a week, as grey bars with the weeks of the month on screen in
// ink: no legend, no axis numbers -- the figures are on hover (canvas
// MxDXfys64T6RGM8rmFAVMe). Plain elements rather than chart.js: thirteen
// bars render the same on the server and need no canvas library.
const max = computed(() => Math.max(...props.points.map((p) => p.leads), 1))
const inMonth = computed(() => new Set(props.current ?? []))
function tip(p: GrowthTrendPoint) {
  return t(`Week of ${p.label}: ${p.leads} leads · ${p.booked} booked`, `Semana del ${p.label}: ${p.leads} leads · ${p.booked} reservaron`)
}
</script>

<template>
  <section class="flex flex-col">
    <h2 class="mb-3 text-[13px] font-semibold text-ink-900">{{ t('New leads a week · last 90 days', 'Leads nuevos por semana · últimos 90 días') }}</h2>
    <div
      class="flex h-[96px] items-end gap-1.5 sm:gap-2.5"
      role="img"
      :aria-label="t('New leads, week by week, over the last 90 days', 'Leads nuevos, semana a semana, en los últimos 90 días')"
      data-test="growth-trend"
    >
      <span
        v-for="(p, i) in points"
        :key="i"
        class="flex-1 rounded-[3px]"
        :class="p.leads === 0 ? 'bg-line' : inMonth.has(i) ? 'bg-ink-900' : 'bg-line-controlHover'"
        :style="{ height: p.leads === 0 ? '2px' : `${Math.max(4, Math.round((p.leads / max) * 96))}px` }"
        :data-tip="tip(p)"
      />
    </div>
    <div class="mt-1.5 flex justify-between text-[11.5px] text-ink-muted">
      <span v-for="label in axis" :key="label">{{ label }}</span>
    </div>
  </section>
</template>
