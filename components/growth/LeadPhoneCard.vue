<script setup lang="ts">
import type { GrowthLead } from '~/composables/useGrowthLeads'

// A lead on a phone, one stage at a time and the full width of the screen
// (pages/growth/leads.vue). The board's card is 200px and is moved by
// dragging, which a finger cannot do: HTML5 drag-and-drop never fires on
// iOS. So this one says "Move" out loud and opens the stage sheet.
defineProps<{ lead: GrowthLead }>()
defineEmits<{ open: []; move: [] }>()
const t = useT()
</script>

<template>
  <div class="flex flex-col rounded-card border border-line bg-surface shadow-card" data-test="lead-phone-card">
    <button type="button" class="flex flex-col gap-2 rounded-t-card px-3.5 pb-2.5 pt-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" @click="$emit('open')">
      <span class="flex items-start justify-between gap-2">
        <span class="min-w-0 break-words text-[15px] font-normal leading-tight tracking-tightTitle text-ink-900">{{ lead.name }}</span>
        <span class="shrink-0 rounded-ctlSm border border-chip-border px-1 py-px tabular-nums text-[11px] font-normal text-ink-muted">{{ lead.channel }}</span>
      </span>
      <span class="flex flex-wrap gap-1.5">
        <UiPill>{{ lead.source }}</UiPill>
        <UiPill v-if="lead.aiHandling" tone="brand" dot>{{ t('AI handling', 'IA gestionando') }}</UiPill>
      </span>
      <span v-if="lead.appointment" class="rounded-ctlSm border border-success-border bg-success-bg px-2 py-1 text-[12px] leading-[1.3] text-success-text">{{ lead.appointment }}</span>
    </button>
    <div class="flex h-11 items-center justify-between gap-2 border-t border-line-divider pl-3.5 pr-1">
      <span class="min-w-0 truncate text-[12px] text-ink-faint">{{ lead.timeInStage }} · <span class="tabular-nums">{{ lead.value }}</span></span>
      <button
        type="button"
        class="flex h-11 shrink-0 items-center gap-1.5 rounded-ctl px-2.5 text-[12.5px] font-normal text-brand-text hover:bg-brand-tint"
        data-test="lead-move"
        :aria-label="t(`Move ${lead.name} to another stage`, `Mover a ${lead.name} de etapa`)"
        @click="$emit('move')"
      >
        {{ t('Move', 'Mover') }}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h8M7 3l3 3-3 3" /></svg>
      </button>
    </div>
  </div>
</template>
