<script setup lang="ts">
// The switch drawn inside a role="switch" row: the row is the 44pt tap and
// carries the state; this is only what it looks like.
defineProps<{ on: boolean }>()
</script>

<template>
  <span class="relative inline-flex h-[26px] w-11 shrink-0 items-center rounded-full transition-colors" :class="on ? 'bg-switch-on' : 'bg-toggle-off'" aria-hidden="true">
    <span class="qf-knob inline-block h-5 w-5 transform rounded-full transition-transform" :class="on ? 'translate-x-[21px] bg-surface' : 'translate-x-[3px] bg-white'" />
  </span>
</template>
