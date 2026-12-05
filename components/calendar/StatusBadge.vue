<script setup lang="ts">
// Whether a visit is firm, as a small badge on the calendar's block, in place
// of the dashed border (canvas "Estado de la cita sin borde discontinuo",
// approved 3 Dec 2026). The border took the appointment type's colour away
// from every visit not yet confirmed; with the badge the block keeps its
// colour and this says the rest:
//
//   pending    a clock      booked, confirmation asked, no answer yet
//   online     a globe      booked by the patient online, not confirmed
//   resched    two arrows   the patient asked to move it
//   confirmed  a check      confirmed (can be hidden in the gear)
//
// Amber is "not firm yet", what the dashed border meant; each has its own
// shape too, so they are told apart without colour. The filled ones carry a
// ring of the surface colour and the check a dark hairline, so a badge reads
// the same on any type colour the clinic picks. Theme tokens only.
//
// Drawn three ways: alone (a 16px circle where the stage pill goes), with its
// words beside it where the block has room, and small (9-12px) in the
// block's top corner where it has none -- Compacta, narrow columns, week view.
// The app (mobile/) draws its agenda with the same block, so this too.
export type StatusBadgeKind = 'pending' | 'online' | 'resched' | 'confirmed'

const props = withDefaults(
  defineProps<{
    kind: StatusBadgeKind
    /** Diameter in px. */
    size?: number
    /** Its words beside it, on a chip of its own. */
    label?: string | null
    /** What it means, for the title and screen readers. */
    title: string
  }>(),
  { size: 16, label: null },
)

const FILL: Record<StatusBadgeKind, string> = {
  pending: 'bg-warning-accent text-warning-on ring-[1.5px] ring-surface',
  online: 'bg-warning-accent text-warning-on ring-[1.5px] ring-surface',
  resched: 'bg-warning-text text-warning-on ring-[1.5px] ring-surface',
  confirmed: 'bg-surface text-success-accent ring-1 ring-ink-900/30',
}
const LABEL_INK: Record<StatusBadgeKind, string> = {
  pending: 'text-warning-text',
  online: 'text-warning-text',
  resched: 'text-warning-text',
  confirmed: 'text-success-text',
}
const glyph = computed(() => Math.max(7, Math.round(props.size * 0.78)))
// Thicker strokes as it shrinks, so a 9px badge still has a shape.
const stroke = computed(() => (props.size <= 10 ? 3.6 : props.size <= 12 ? 3.2 : 2.8))
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center"
    :class="label ? 'h-5 gap-1 rounded-pill border border-line bg-surface pl-[2px] pr-[7px]' : ''"
    :title="title"
    :aria-label="title"
    role="img"
    :data-kind="kind"
    data-cy="appt-status-badge"
  >
    <span class="inline-flex shrink-0 items-center justify-center rounded-full" :class="FILL[kind]" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
      <svg :width="glyph" :height="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="stroke" stroke-linecap="round" stroke-linejoin="round">
        <path v-if="kind === 'pending'" d="M12 6.5v6l3.5 2.2" />
        <template v-else-if="kind === 'online'"><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c2.6 2.4 2.6 13.6 0 16M12 4c-2.6 2.4-2.6 13.6 0 16" /></template>
        <path v-else-if="kind === 'resched'" d="M5 9h13l-3.5-3.5M19 15H6l3.5 3.5" />
        <path v-else d="M6 12.5l4 4 8-9" />
      </svg>
    </span>
    <span v-if="label" class="whitespace-nowrap text-[11px] leading-none" :class="LABEL_INK[kind]">{{ label }}</span>
  </span>
</template>
