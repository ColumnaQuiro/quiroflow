<script setup lang="ts">
// The hours down the side of the grid, with the half hours between them in a
// quieter face (canvas 4RvjrkfM…, Dec 2026: with only the full hours, a visit
// at half past had to be read off the lines). A label steps aside for the
// "now" tag instead of printing through it.
const props = defineProps<{
  /** Pixels from the top for each minute since the grid's first hour. */
  yAt: (minutes: number) => number
  hours: number
  label: (minutes: number) => string
  /** Where the "now" tag sits, when it is shown. */
  nowPx?: number | null
}>()

// Under this many pixels a half hour, its label would sit on its neighbours.
const HALF_MIN_PX = 20
const marks = computed(() =>
  Array.from({ length: props.hours * 2 }, (_, i) => {
    const min = i * 30
    const y = props.yAt(min)
    return { min, y, half: i % 2 === 1, room: i % 2 === 0 || y - props.yAt(min - 30) >= HALF_MIN_PX }
  }).filter((m) => m.room && (props.nowPx == null || Math.abs(m.y - props.nowPx) >= 13)),
)
</script>

<template>
  <span
    v-for="m in marks"
    :key="m.min"
    class="pointer-events-none absolute left-0 right-0 px-2 tabular-nums"
    :class="m.half ? 'text-[10.5px] text-ink-faint' : 'text-[11px] font-medium text-ink-700'"
    :data-cy="m.half ? 'hour-half' : 'hour-label'"
    :style="{ top: `${Math.max(0, m.y - 7)}px` }"
  >{{ label(m.min) }}</span>
</template>
