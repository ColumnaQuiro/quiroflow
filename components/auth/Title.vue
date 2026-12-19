<script setup lang="ts">
// The heading of a sign-in screen (AuthPage): one line, an optional grey
// sentence under it for the screens that need explaining.
defineProps<{ sub?: string }>()
</script>

<template>
  <h1 class="text-[28px] font-semibold leading-[1.15] tracking-tightTitle text-ink-900 lg:text-[30px]">
    <slot />
  </h1>
  <p v-if="sub" class="mt-2 text-[15px] leading-[1.55] text-ink-muted">{{ sub }}</p>
</template>
