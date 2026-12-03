<script setup lang="ts">
// The patient has red flags on their record (patients.red_flags): a
// contraindication the practitioner must see before treating -- "no cervical
// manipulation", say. One icon for every place a visit is drawn, so it reads
// the same on the calendar, the hover card and My Day: the solid flag the
// calendar's red-flag chip (AlertChip) draws, without the chip.
withDefaults(defineProps<{ size?: number; label: string }>(), { size: 12 })
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" :aria-label="label" role="img">
    <path d="M4.5 3h2.2v18H4.5zM6.7 4H20l-3.4 4.75L20 13.5H6.7z" />
  </svg>
</template>
