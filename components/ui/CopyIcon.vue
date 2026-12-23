<script setup lang="ts">
// The icon of a "Copy" button: two sheets, and a tick once it is copied.
defineProps<{ copied: boolean }>()
</script>

<template>
  <UiIconSwap :on="copied">
    <template #off>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" /></svg>
    </template>
    <template #on>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="text-success-text"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </template>
  </UiIconSwap>
</template>
