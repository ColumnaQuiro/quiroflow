<script setup lang="ts">
// A headline figure on a report: the label is shown straight away, and only
// the number waits for its data. The default slot is the value itself (and
// anything under it), rendered once `loading` clears.
defineProps<{ label: string; loading?: boolean }>()
</script>

<template>
  <div class="border-line-divider sm:border-l sm:px-6 sm:first:border-l-0 sm:first:pl-0" :aria-busy="loading || undefined" data-pdf-kpi>
    <p class="text-[12.5px] text-ink-muted2" data-pdf-label>{{ label }}</p>
    <!-- Same font size as the value, so the line box -- and the tile -- is the
    same height with the placeholder as with the number. -->
    <div v-if="loading" class="mt-1.5 flex items-center tabular-nums text-[23px]" aria-hidden="true">
      &#8203;<UiSkeleton class="h-[23px] w-20 rounded-ctlSm" />
    </div>
    <div v-else data-pdf-body><slot /></div>
  </div>
</template>
