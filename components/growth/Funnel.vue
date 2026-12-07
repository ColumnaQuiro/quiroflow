<script setup lang="ts">
import type { GrowthFunnelStage, GrowthFunnelStep } from '~/utils/growthDashboard'

const props = defineProps<{
  stages: GrowthFunnelStage[]
  steps: GrowthFunnelStep[]
  endToEndRate: string
  /** Absent when the funnel is too empty to name a worst step. */
  dropOff: { summary: string; action: string } | null
}>()

const t = useT()

// One row a stage: its name, a grey bar as long as its count (the last one,
// Converted, in ink -- what the funnel is for), the count and how much of
// the stage before it got this far. Floored, so an empty stage still shows
// where its bar would be.
const widths = computed(() => {
  const max = Math.max(...props.stages.map((s) => s.count), 1)
  return props.stages.map((s) => `${Math.max(2, Math.round((s.count / max) * 100))}%`)
})
</script>

<template>
  <section class="flex flex-col">
    <div class="mb-1.5 flex items-baseline justify-between gap-3">
      <h2 class="text-[13px] font-semibold text-ink-900">{{ t('From lead to patient', 'Del lead al paciente') }}</h2>
      <!-- The last stage is Converted (a patient record), not a care plan sold. -->
      <p class="text-right text-[12px] text-ink-muted">{{ t(`New lead to converted · ${endToEndRate}`, `De lead nuevo a convertido · ${endToEndRate}`) }}</p>
    </div>

    <div
      v-for="(stage, i) in stages"
      :key="stage.key"
      class="flex items-center gap-3 border-b border-line-row py-2.5 text-[13px]"
      :data-test="`funnel-stage-${stage.key}`"
    >
      <span class="w-[110px] shrink-0 truncate text-ink-700">{{ stage.label }}</span>
      <span class="flex min-w-0 flex-1">
        <span class="h-1.5 rounded-[3px]" :class="i === stages.length - 1 ? 'bg-ink-900' : 'bg-line-controlHover'" :style="{ width: widths[i] }" />
      </span>
      <span class="w-[38px] shrink-0 text-right tabular-nums font-medium text-ink-900">{{ stage.count }}</span>
      <span class="w-[110px] shrink-0 tabular-nums text-[12.5px] text-ink-muted">
        <template v-if="i > 0">{{ steps[i - 1]!.pct }}% · {{ steps[i - 1]!.delta }}</template>
      </span>
    </div>

    <!-- The worst step, as a warning line with what to do about it. -->
    <p v-if="dropOff" class="mt-3 flex items-start gap-2 text-[13px] text-ink-900" data-test="funnel-drop-off">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="mt-px shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      <span>{{ dropOff.summary }} · <NuxtLink to="/growth/leads" class="underline decoration-line-control underline-offset-[3px]">{{ dropOff.action }}</NuxtLink></span>
    </p>
  </section>
</template>
