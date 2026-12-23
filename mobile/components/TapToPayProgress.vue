<script setup lang="ts">
// The bar under "Setting up Tap to Pay…" and "Preparing Tap to Pay…" (Tap to
// Pay on iPhone App Requirements 3.9.1: a progress indicator whenever the
// phone is not ready yet, the first time and every time after). `value` is
// what the SDK reports, 0..1. A phone set up before reports nothing, so
// without one the bar moves instead of filling. It never goes back: the
// report ends a moment before the phone is ready.
const props = defineProps<{ value: number | null; label: string }>()
const reached = ref<number | null>(props.value)
watch(
  () => props.value,
  (v) => {
    if (v != null) reached.value = Math.max(v, reached.value ?? 0)
  },
)
const percent = computed(() => (reached.value == null ? null : Math.round(reached.value * 100)))
</script>

<template>
  <div
    class="h-1 w-full overflow-hidden rounded-full bg-surface-subtle"
    role="progressbar"
    :aria-label="label"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="percent ?? undefined"
    data-cy="tap-to-pay-progress"
  >
    <div v-if="percent != null" class="h-full rounded-full bg-brand transition-[width] duration-300" :style="{ width: `${percent}%` }" />
    <div v-else class="moving h-full w-2/5 rounded-full bg-brand" />
  </div>
</template>

<style scoped>
.moving {
  animation: tap-to-pay-moving 1.4s ease-in-out infinite;
}
@keyframes tap-to-pay-moving {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(250%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .moving {
    animation: none;
    width: 100%;
    opacity: 0.5;
  }
}
</style>
