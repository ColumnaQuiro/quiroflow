<script setup lang="ts">
import type { GrowthAlert } from '~/utils/growthDashboard'

// «Para mirar»: one line each, an ink (!) and what it is -- no coloured
// boxes (canvas MxDXfys64T6RGM8rmFAVMe). The leads waiting go to the board.
defineProps<{ alerts: GrowthAlert[] }>()

const t = useT()
</script>

<template>
  <section class="flex flex-col gap-3" data-test="growth-attention">
    <h2 class="text-[13px] font-semibold text-ink-900">{{ t('Worth a look', 'Para mirar') }}</h2>
    <p v-for="alert in alerts" :key="alert.key" class="flex items-start gap-2 text-[13px] leading-[1.45] text-ink-900">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="mt-px shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      <span>
        {{ alert.title }}<span class="text-ink-muted"> · {{ alert.detail }}</span>
        <template v-if="alert.key === 'stale'"> · <NuxtLink to="/growth/leads" class="underline decoration-line-control underline-offset-[3px]">{{ t('See them', 'Ver') }}</NuxtLink></template>
        <template v-else-if="alert.key === 'pending-replies'"> · <NuxtLink to="/growth/reputation" class="underline decoration-line-control underline-offset-[3px]">{{ t('Review', 'Revisar') }}</NuxtLink></template>
      </span>
    </p>
    <p v-if="!alerts.length" class="text-[13px] text-ink-muted">{{ t('Nothing needs attention right now.', 'No hay nada que requiera atención ahora mismo.') }}</p>
  </section>
</template>
