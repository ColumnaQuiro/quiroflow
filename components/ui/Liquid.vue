<script setup lang="ts">
// The colour of something done, rising like a liquid when it is ticked. It
// fills its parent, which needs `relative overflow-hidden`, and moves only on
// a change: what was already done when the page opened is simply full.
defineProps<{ on: boolean }>()
</script>

<template>
  <Transition name="qf-liquid">
    <span v-if="on" class="absolute inset-0 bg-success-accent" aria-hidden="true">
      <svg class="absolute bottom-[calc(100%-1px)] left-0 h-[35%] w-[200%] text-success-accent" viewBox="0 0 80 10" preserveAspectRatio="none" fill="currentColor"><path d="M0 5Q10 -3 20 5T40 5T60 5T80 5V10H0Z" /></svg>
    </span>
  </Transition>
</template>
