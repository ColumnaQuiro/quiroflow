<script setup lang="ts">
// The «i» beside a setting's name (canvas Ajustes 4, 11 Dec 2026): what used
// to be grey help text under a field or a section title, said on hover or
// focus instead, so a page reads as its settings and not as their manual.
// The text is the icon's accessible name, so a screen reader hears it where
// the eye would have read it.
defineProps<{ text: string }>()
</script>

<template>
  <span
    class="inline-flex h-[22px] w-[22px] shrink-0 cursor-help items-center justify-center rounded-ctl align-middle text-ink-faint3 hover:text-ink-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-900"
    tabindex="0"
    role="img"
    :aria-label="text"
    :title="text"
    data-cy="info-tip"
  >
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></svg>
  </span>
</template>
