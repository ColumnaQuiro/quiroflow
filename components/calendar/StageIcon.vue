<script setup lang="ts">
import type { AppointmentStage } from '~/utils/appointmentStage'

// One small glyph per stage, so a stage still reads where its label does not
// fit (week view, narrow day columns). Drawn in currentColor: the pill it sits
// in decides the colour.
withDefaults(defineProps<{ stage: AppointmentStage; size?: number }>(), { size: 11 })
</script>

<template>
  <svg v-if="stage === 'arrived'" :width="size - 2" :height="size - 2" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="currentColor" /></svg>
  <!-- To charge: a card, solid -- the calendar's alerts are filled shapes
       (AlertChip), and the coin this used to be looked like "owes". -->
  <svg v-else-if="stage === 'checkout'" :width="size" :height="size" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M4.5 5h15A2.5 2.5 0 0 1 22 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 16.5v-9A2.5 2.5 0 0 1 4.5 5zM2 9h20v3H2z" /></svg>
  <svg v-else :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="stage === 'pending'"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></template>
    <template v-else-if="stage === 'online'"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></template>
    <path v-else-if="stage === 'resched'" d="M4 8h14l-4-4M20 16H6l4 4" />
    <path v-else-if="stage === 'confirmed' || stage === 'completed'" d="M5 12l5 5 9-10" />
    <template v-else-if="stage === 'withp'"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 5-5.5 8-5.5s6.5 1.5 8 5.5" /></template>
    <!-- Did not come: a warning sign, as PracticeHub marks a missed visit. -->
    <template v-else-if="stage === 'noshow'"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4" /><path d="M12 17h.01" /></template>
    <path v-else d="M6 6l12 12M18 6L6 18" />
  </svg>
</template>
