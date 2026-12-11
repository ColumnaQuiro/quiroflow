<script setup lang="ts">
// The «i» beside a label or a section title that holds what used to be a
// paragraph of help under it («lujo y simplicidad»: help lives in the «i»,
// never in a coloured box or a grey sentence under every field). The text is
// its tooltip and its accessible name, and it takes focus so a keyboard user
// can read it too.
defineProps<{ text: string }>()
</script>

<template>
  <span
    class="inline-flex h-[22px] w-[22px] shrink-0 cursor-help items-center justify-center rounded-ctl align-middle text-ink-faint3 hover:text-ink-500 focus-visible:text-ink-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-500"
    tabindex="0"
    role="img"
    :aria-label="text"
    :title="text"
  >
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></svg>
  </span>
</template>
