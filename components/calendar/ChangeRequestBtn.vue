<script setup lang="ts">
// The visit window's "Quiere cambiar", on and off by hand (utils/changeRequest):
// the calendar's own two arrows, lit while the visit is marked.
defineProps<{ marked: boolean; disabled?: boolean }>()
const t = useT()
</script>

<template>
  <UiIconBtn size="md" :active="marked" :aria-pressed="marked" :label="marked ? t('Remove “Wants to move”', 'Quitar «Quiere cambiar»') : t('Mark “Wants to move”', 'Marcar «Quiere cambiar»')" :disabled="disabled">
    <CalendarFlagIcon kind="resched" :size="16" />
  </UiIconBtn>
</template>
