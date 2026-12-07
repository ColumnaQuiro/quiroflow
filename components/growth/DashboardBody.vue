<script setup lang="ts">
import type { GrowthDashboardData } from '~/utils/growthDashboard'

// Its own component because the locked screen renders this same body blurred
// behind the upgrade card. A clinic evaluating Growth should be looking at
// the real thing out of focus, not a separate mock that can drift from it.
//
// Laid out as the canvas draws it (MxDXfys64T6RGM8rmFAVMe): the figures in a
// hairline row, then the funnel, the weeks and the channels on the left and
// what to look at and the receptionist beside them. No cards.
defineProps<{ data: GrowthDashboardData }>()
const emit = defineEmits<{ saveSpend: [channel: string, amountCents: number | null] }>()
</script>

<template>
  <div class="flex flex-col gap-[26px]">
    <GrowthKpiRow :kpis="data.kpis" />

    <!-- minmax(0,1fr): an implicit track is sized to its content's
    min-width, and the channel table's scroller would widen the column off a
    phone's screen. -->
    <div class="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-8 xl:grid-cols-[minmax(0,1fr)_330px]">
      <div class="flex min-w-0 flex-col gap-8">
        <GrowthFunnel
          :stages="data.funnelStages"
          :steps="data.funnelSteps"
          :end-to-end-rate="data.endToEndRate"
          :drop-off="data.dropOff"
        />
        <GrowthChannelTable :rows="data.channels" :totals="data.channelTotals" @save-spend="(c, a) => emit('saveSpend', c, a)" />
        <GrowthTrendChart :points="data.trend" :axis="data.trendAxis" :current="data.trendCurrent" />
      </div>
      <aside class="flex flex-col gap-[26px]">
        <GrowthNeedsAttention :alerts="data.alerts" />
        <!-- Hidden until there is an AI receptionist to summarise: a zeroed
        version would be a claim about a thing that does not exist. -->
        <GrowthAiSummaryCard v-if="data.ai" :ai="data.ai" />
      </aside>
    </div>
  </div>
</template>
