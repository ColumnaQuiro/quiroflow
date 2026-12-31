<script setup lang="ts">
// UIKit's activity indicator (the spoked one under every native
// pull-to-refresh, WhatsApp's included), drawn in the web view so it can
// follow the finger. While pulling, `progress` (0-1) reveals the eight spokes
// one by one from twelve o'clock, as UIRefreshControl does; once `spinning`,
// they take the fading tail and turn a spoke at a time.
const props = withDefaults(defineProps<{ progress?: number; spinning?: boolean; size?: number }>(), {
  progress: 1,
  spinning: false,
  size: 22,
})

const SPOKES = 8
function opacity(i: number) {
  if (props.spinning) {
    // The lead spoke is i=0; the tail trails anticlockwise behind it.
    const behind = (SPOKES - i) % SPOKES
    return Math.max(0.22, 1 - behind * 0.11)
  }
  return props.progress * SPOKES > i ? 0.55 : 0
}
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    class="text-ink-muted"
    :class="{ 'qf-ios-spin': spinning }"
    aria-hidden="true"
    data-own-stroke
  >
    <line
      v-for="i in SPOKES"
      :key="i"
      x1="12"
      y1="2.6"
      x2="12"
      y2="7.6"
      stroke="currentColor"
      stroke-width="2.4"
      stroke-linecap="round"
      :opacity="opacity(i - 1)"
      :transform="`rotate(${(i - 1) * (360 / SPOKES)} 12 12)`"
    />
  </svg>
</template>

<style scoped>
.qf-ios-spin {
  animation: qf-ios-spin 0.8s steps(8) infinite;
}
@keyframes qf-ios-spin {
  to { transform: rotate(360deg); }
}
</style>
