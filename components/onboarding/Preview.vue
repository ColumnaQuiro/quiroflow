<script setup lang="ts">
// The right panel's heading block, with the step's product fragment(s) in the
// default slot stacked beneath it.
//
// Laid out in flow, inside a box pinned to the panel. The fragments used to be
// positioned absolutely at fixed tops and drawn wider than the panel, so
// their right edge ran off under it on purpose; on a laptop that cut the
// patient's status pills, the Copy link button and half of every chat bubble,
// and read as broken rather than as a crop. They now fit the panel's width,
// and only the bottom is cropped, under the layout's fade. Pinned (absolute
// inset-0) so a tall fragment never makes the page itself taller than the
// form beside it.
defineProps<{ eyebrow: string; title: string; body?: string }>()
</script>

<template>
  <div class="absolute inset-0 flex flex-col overflow-hidden px-10 py-14 xl:px-[72px]">
    <!-- my-auto centres it, and lets a taller one run off the bottom only. -->
    <div class="my-auto w-full max-w-[560px]">
      <div class="max-w-[520px]">
        <p class="text-[13px] text-ink-muted">{{ eyebrow }}</p>
        <h2 class="mt-1 text-[19px] font-semibold leading-[1.3] tracking-tightTitle text-ink-900">{{ title }}</h2>
        <p v-if="body" class="mt-2 text-[14px] leading-[1.55] text-ink-muted">{{ body }}</p>
      </div>
      <div class="mt-6 flex flex-col gap-5">
        <slot />
      </div>
    </div>
  </div>
</template>
