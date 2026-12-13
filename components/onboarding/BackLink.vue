<script setup lang="ts">
// "Back" in the sign-up: plain text with a chevron, left of the one brand
// button, so a screen never shows two boxed buttons side by side.
withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false })
</script>

<template>
  <button
    type="button"
    :disabled="disabled"
    class="inline-flex h-11 shrink-0 items-center gap-1 pr-2 text-[14.5px] text-ink-muted outline-none hover:text-ink-900 focus-visible:underline disabled:cursor-not-allowed disabled:text-ink-faint lg:h-10"
  >
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-[15px] w-[15px]">
      <path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <slot />
  </button>
</template>
