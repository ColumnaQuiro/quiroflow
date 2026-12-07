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
    <template v-else>
    <p class="pb-1.5 text-[13px] leading-[1.45] text-ink-700">
      {{ t('Wrote in', 'Ha escrito en') }}
      {{ ai.conversations }} {{ ai.conversations === 1 ? t('conversation', 'conversación') : t('conversations', 'conversaciones') }}
      {{ t('this month and booked or moved', 'este mes y ha reservado o movido') }}
      {{ ai.booked }}
      {{ ai.booked === 1 ? t('visit on its own.', 'cita ella sola.') : t('visits on its own.', 'citas ella sola.') }}
    </p>
    <dl class="flex flex-col text-[13px]">
      <div v-for="row in [
        { label: t('Sent itself', 'Enviadas sola'), n: ai.sent },
        { label: t('Drafted', 'Borradores'), n: ai.drafted },
        { label: t('Handed over', 'Pasadas a una persona'), n: ai.handedOver },
      ]" :key="row.label" class="flex items-center border-b border-line-row py-2.5 last:border-b-0">
        <dt class="flex-1 text-ink-700">{{ row.label }}</dt>
        <dd class="tabular-nums text-ink-900">{{ row.n }}</dd>
      </div>
    </dl>
    </template>
  </section>
</template>
