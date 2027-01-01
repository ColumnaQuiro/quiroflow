<script setup lang="ts">
// One filter in a UiFilterPanel: its name on the left, its choices beside it.
defineProps<{ label: string }>()
</script>

<template>
  <div class="grid grid-cols-1 gap-x-4 gap-y-1.5 border-b border-line-divider py-1.5 sm:grid-cols-[140px_1fr]">
    <span class="pt-1.5 text-[13px] text-ink-muted">{{ label }}</span>
    <div class="flex min-w-0 flex-wrap items-center gap-1"><slot /></div>
  </div>
</template>
