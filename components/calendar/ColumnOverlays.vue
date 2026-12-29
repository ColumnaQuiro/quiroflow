<script setup lang="ts">
// What is drawn over one column of the day or week grid while somebody works
// on it: the stretch being selected, the "+ book" ghost under the pointer, the
// new visit being booked and the gutter mark beside a taken slot. The page
// decides whether each one shows; this only draws them, at the size of its view.
// Relative, not ~/: mobile/ imports this directory too.
import { gridYAt, type HourTops } from '../../utils/calendarRows'

export type ColumnRange = { top: number; height: number; label: string }
export type ColumnGhost = { min: number; label: string; free: boolean }
export type ColumnCreateGhost = { min: number; label: string; taken: boolean; box?: Record<string, string> }
export type ColumnGutterMark = { min: number; solid: boolean }

const props = defineProps<{
  size: 'day' | 'week'
  tops: HourTops
  slotMin: number
  range: ColumnRange | null
  ghost: ColumnGhost | null
  create: ColumnCreateGhost | null
  gutter: ColumnGutterMark | null
  gutterPx: number
  /** The week's last column: its markers grow leftwards to stay inside the grid. */
  alignEnd?: boolean
}>()

const t = useT()

// A day column has room for a pixel of air above a marker and two below; a
// week column's markers sit on the lines.
const inset = computed(() => (props.size === 'day' ? { top: 1, height: 3 } : { top: 0, height: 2 }))
function slotBox(min: number) {
  const top = gridYAt(props.tops, min)
  const height = gridYAt(props.tops, min + props.slotMin) - top
  return { top: `${top + inset.value.top}px`, height: `${height - inset.value.height}px` }
}
// The mark fills the strip beside the block: the gutter and the 2px a block
// keeps clear of it (blockInsetPx), from the visit's edge to the column's line.
const gutterMarkWidth = computed(() => `${props.gutterPx + 2}px`)
const weekSide = computed(() => (props.alignEnd ? 'right-0.5' : 'left-0.5'))
</script>

<template>
  <template v-if="size === 'day'">
    <div
      v-if="range"
      data-cy="range-select"
      class="pointer-events-none absolute left-1 right-1 z-[16] flex items-start rounded-tile border-2 border-brand bg-brand-tint/80 px-2.5 py-1 text-[12px] font-normal tabular-nums text-brand-text"
      :style="{ top: `${range.top + 1}px`, height: `${range.height - 3}px` }"
    >
      {{ range.label }}
    </div>
    <div
      v-if="ghost && ghost.free"
      data-cy="slot-ghost"
      class="pointer-events-none absolute left-1 right-1 z-[15] flex items-center gap-1.5 rounded-tile border-2 border-brand bg-surface px-2.5 text-[13px] font-normal text-brand-text"
      :style="slotBox(ghost.min)"
    >
      + {{ t(`Book ${ghost.label}`, `Reservar ${ghost.label}`) }}<span class="font-normal text-ink-muted"> · {{ t('Enter', 'Intro') }}</span>
    </div>
    <div
      v-if="create && !create.taken"
      data-cy="create-ghost"
      class="pointer-events-none absolute z-[15] flex items-center rounded-tile bg-brand px-2.5 text-[13px] font-semibold text-brand-on shadow-[0_0_0_3px_rgb(var(--color-brand-tint))]"
      :class="create.box ? '' : 'left-1 right-1'"
      :style="create.box ?? slotBox(create.min)"
    >
      {{ t(`New appointment · ${create.label}`, `Nueva cita · ${create.label}`) }}
    </div>
    <div
      v-if="gutter"
      data-cy="gutter-ghost"
      :data-solid="gutter.solid || undefined"
      class="pointer-events-none absolute right-0 z-[15] flex items-center justify-center rounded-[4px] border-[1.5px] border-brand"
      :class="gutter.solid ? 'bg-brand text-brand-on' : 'bg-surface text-brand-text'"
      :style="{ ...slotBox(gutter.min), width: gutterMarkWidth }"
    >
      <svg aria-hidden="true" width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="shrink-0"><path d="M4 1v6M1 4h6" /></svg>
    </div>
  </template>

  <template v-else>
    <div
      v-if="range"
      data-cy="range-select"
      class="pointer-events-none absolute left-0.5 right-0.5 z-[16] flex items-start overflow-hidden whitespace-nowrap rounded-tile border-2 border-brand bg-brand-tint/80 px-1 py-0.5 text-[11px] font-normal tabular-nums text-brand-text"
      :style="{ top: `${range.top}px`, height: `${range.height - 2}px` }"
    >
      {{ range.label }}
    </div>
    <!-- A week column with several rooms is narrower than "+ 17:00", and cut
         to the column the time lost its last digit. So both markers are at
         least the column wide and grow past it to fit the time, over the
         neighbour's blocks (z-10); the last column grows leftwards to stay
         inside the grid. -->
    <div
      v-if="ghost && ghost.free"
      data-cy="slot-ghost"
      class="pointer-events-none absolute z-[15] flex w-max min-w-[calc(100%-4px)] items-center whitespace-nowrap rounded-tile border-2 border-brand bg-surface px-1 tabular-nums text-[11px] font-normal text-brand-text"
      :class="weekSide"
      :style="slotBox(ghost.min)"
    >
      + {{ ghost.label }}
    </div>
    <div
      v-if="create && !create.taken"
      data-cy="create-ghost"
      class="pointer-events-none absolute z-[15] flex w-max min-w-[calc(100%-4px)] items-center whitespace-nowrap rounded-tile bg-brand px-1 tabular-nums text-[11px] font-normal text-brand-on"
      :class="weekSide"
      :style="slotBox(create.min)"
    >
      {{ create.label }}
    </div>
    <div
      v-if="gutter"
      data-cy="gutter-ghost"
      :data-solid="gutter.solid || undefined"
      class="pointer-events-none absolute right-0 z-[15] flex items-center justify-center rounded-[4px] border-[1.5px] border-brand"
      :class="gutter.solid ? 'bg-brand text-brand-on' : 'bg-surface text-brand-text'"
      :style="{ ...slotBox(gutter.min), width: gutterMarkWidth }"
    >
      <svg aria-hidden="true" width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="shrink-0"><path d="M4 1v6M1 4h6" /></svg>
    </div>
  </template>
</template>
