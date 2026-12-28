<script setup lang="ts">
import { BELL_ICONS, type BellIcon } from '../../utils/bellTasks'
withDefaults(defineProps<{ name: BellIcon; size?: number; stroke?: number }>(), { size: 14, stroke: 1.7 })
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="stroke" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path :d="BELL_ICONS[name]" /></svg>
</template>
