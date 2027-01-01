<script setup lang="ts">
// The first four exercises of a programme or a schedule, in small: what it
// is made of before reading a word.
const props = defineProps<{ exercises: ({ media_path?: string | null; starter_key?: string | null; media_url?: string | null } | null | undefined)[] }>()
const first = computed(() => props.exercises.slice(0, 4))
</script>

<template>
  <span class="flex w-[172px] shrink-0 gap-[3px]" aria-hidden="true">
    <ExercisesThumb v-for="(e, i) in first" :key="i" :exercise="e" class="h-6 w-10" />
  </span>
</template>
