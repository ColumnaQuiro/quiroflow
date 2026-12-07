<script setup lang="ts">
import type { GrowthAiSummary } from '~/utils/growthDashboard'

// The receptionist's month on the Growth dashboard: read from the records
// it leaves (server/utils/receptionistActivity.ts), so it says what the
// Inbox shows. Hairline rows, a figure each (canvas MxDXfys64T6RGM8rmFAVMe).
defineProps<{ ai: GrowthAiSummary }>()

const t = useT()
</script>

<template>
  <section class="flex flex-col" data-test="dashboard-ai-summary">
    <div class="mb-1.5 flex items-baseline gap-2.5">
      <h2 class="text-[13px] font-semibold text-ink-900">{{ t('AI receptionist', 'Recepcionista IA') }}</h2>
      <NuxtLink to="/growth/receptionist" class="ml-auto text-[12.5px] text-ink-muted underline decoration-line-control underline-offset-[3px] hover:text-ink-900">{{ t('Open', 'Abrir') }}</NuxtLink>
    </div>
    <p v-if="ai.conversations === 0" class="py-2 text-[13px] text-ink-muted">
      {{ t('It has not written in any conversation yet this month.', 'Todavía no ha escrito en ninguna conversación este mes.') }}
    </p>
    <dl v-else class="flex flex-col text-[13px]">
      <div v-for="row in [
        { label: t('Sent itself', 'Enviadas sola'), n: ai.sent },
        { label: t('Drafted', 'Borradores'), n: ai.drafted },
        { label: t('Handed over', 'Pasadas a una persona'), n: ai.handedOver },
        { label: t('Visits it booked or moved', 'Citas que reservó o movió'), n: ai.booked },
      ]" :key="row.label" class="flex items-center border-b border-line-row py-2.5 last:border-b-0">
        <dt class="flex-1 text-ink-700">{{ row.label }}</dt>
        <dd class="tabular-nums text-ink-900">{{ row.n }}</dd>
      </div>
    </dl>
  </section>
</template>
