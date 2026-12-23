<script setup lang="ts">
// Two icons that stand for the two states of one button (copy / copied, shown
// / hidden), crossing with a little scale and blur: `off` is drawn until `on`
// is true. Both are always in the page, so it costs no layout.
defineProps<{ on: boolean }>()
</script>

<template>
  <span class="qf-swap" aria-hidden="true">
    <span class="flex" :class="on ? 'qf-swap-off' : ''"><slot name="off" /></span>
    <span class="flex" :class="on ? '' : 'qf-swap-off'"><slot name="on" /></span>
  </span>
</template>
