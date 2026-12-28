<script setup lang="ts">
import { BELL_ICONS } from '../../utils/bellTasks'
// The bell and what it says: a number for what there is to do, only a dot
// when there is nothing to do but something to read, nothing when all clear.
const props = withDefaults(defineProps<{ todo: number; unread: boolean; size?: number }>(), { size: 18 })
const label = computed(() => (props.todo > 99 ? '99+' : String(props.todo)))
</script>

<template>
  <span class="relative flex">
    <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="BELL_ICONS.bell" /></svg>
    <!-- Pinned by its left edge, so another digit grows away from the bell. -->
    <span v-if="todo > 0" class="absolute -top-1.5 left-[55%] flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-brand px-1 text-[10.5px] font-semibold leading-none tabular-nums text-brand-on ring-2 ring-surface" data-cy="bell-count">{{ label }}</span>
    <span v-else-if="unread" class="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-brand ring-2 ring-surface" data-cy="bell-dot" />
  </span>
</template>
