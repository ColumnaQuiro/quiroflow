<script setup lang="ts">
// The small icons an appointment block draws that are not alerts:
//
// - note:   a page with lines -- a sticky clinical note
// - moved:  a circular arrow -- the visit was moved before
//
// The alerts (forms, no next visit, money, bono, red flags) are AlertChip.
// The re-exam marker has its own component (VisitMarkerIcon); colour is the
// caller's, via currentColor.
withDefaults(defineProps<{ kind: 'note' | 'moved'; size?: number }>(), { size: 12 })
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0">
    <template v-if="kind === 'note'"><path d="M5 4h10l4 4v12H5z" /><path d="M9 12h6M9 16h4" /></template>
    <template v-else><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></template>
  </svg>
</template>
