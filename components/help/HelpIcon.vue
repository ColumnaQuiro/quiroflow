<script setup lang="ts">
// The help panel's icons, drawn on one 24x24 grid (canvas "Ayuda").
withDefaults(defineProps<{ name: keyof typeof PATHS; size?: number }>(), { size: 17 })
</script>

<script lang="ts">
const PATHS = {
  chat: 'M12 4c4.9 0 8.5 3.3 8.5 7.6s-3.6 7.6-8.5 7.6c-1.2 0-2.3-.2-3.3-.5L4.5 20.5l1.2-3.6c-1.4-1.4-2.2-3.2-2.2-5.3C3.5 7.3 7.1 4 12 4zM8.3 11.7h.01M12 11.7h.01M15.7 11.7h.01',
  clock: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0M12 7.5V12l3 2',
  pen: 'M5 19l.8-3.6L16 5.2a1.8 1.8 0 0 1 2.6 0l.2.2a1.8 1.8 0 0 1 0 2.6L8.6 18.2z',
  close: 'M6 6l12 12M18 6L6 18',
  send: 'M12 19V5M6 11l6-6 6 6',
  right: 'M9 5.5l6.5 6.5L9 18.5',
  left: 'M15 5.5L8.5 12l6.5 6.5',
  image: 'M6 4.5h12a2 2 0 0 1 2 2v11a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2zM4.5 16.5l4.5-4.5 4 4 2.5-2.5 4 4M14.5 9h.01',
  mic: 'M12 3.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1 -5 0v-5a2.5 2.5 0 0 1 2.5 -2.5zM6 11a6 6 0 0 0 12 0M12 17v3.5',
  stop: 'M7.5 7.5h9v9h-9z',
  thumb: 'M7.5 11v8.5H4.5V11zM7.5 11l3.7-7c1.5 0 2.3 1 2.1 2.3L12.8 9.5h5.2a1.8 1.8 0 0 1 1.8 2.2l-1.4 6.2a2 2 0 0 1 -2 1.6H7.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
}
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path :d="PATHS[name]" /></svg>
</template>
