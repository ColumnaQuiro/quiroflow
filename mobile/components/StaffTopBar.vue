<script setup lang="ts">
// The first line of a tab's own screen: its name, small, and the three things
// that are always in the same corner. The screen's own tools go under it.
defineProps<{ title: string }>()
</script>

<template>
  <div class="flex min-h-[52px] items-center gap-2">
    <h1 class="min-w-0 flex-1 truncate text-[18px] font-semibold tracking-[-0.01em] text-ink-900">{{ title }}</h1>
    <StaffTopIcons />
  </div>
</template>
