<script setup lang="ts">
// The speech bubble, with a dot when the QuiroFlow team has answered.
withDefaults(defineProps<{ unread: boolean; size?: number }>(), { size: 18 })
</script>

<template>
  <span class="relative flex">
    <HelpIcon name="chat" :size="size" />
    <span v-if="unread" class="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-brand ring-2 ring-surface" data-cy="help-dot" />
  </span>
</template>
