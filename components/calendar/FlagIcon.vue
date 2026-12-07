<script setup lang="ts">
// A visit's flags as plain line icons, the way the sidebar draws its own
// (approved 6 Dec 2026, canvas "Ajustes del calendario: versión simple"): a
// 24-unit drawing, round caps, no chip or box around it, in the colour of the
// text it sits in -- white or near-black on the block, by the type's colour
// (calendarBlockColors) -- so it reads the same on any colour a clinic picks.
// Nothing is red on the block any more, money and red flags included: what is
// owed and what the flag says are in the icon's own tooltip and the hover card.
//
// The block, the settings list and the app's agenda all draw these (mobile/
// imports this directory), so the list describes exactly what the grid shows.
export type FlagIconKind = 'pending' | 'resched' | 'owes' | 'redFlag' | 'forms' | 'noNext' | 'birthday' | 'note'

const props = withDefaults(
  defineProps<{
    kind: FlagIconKind
    /** Size in px. */
    size?: number
    /** What it means, in words: the tooltip (the app's own, via `title`) and
     *  the screen reader's label. None: drawn as decoration. */
    label?: string | null
    /** A count beside it ("2" forms). */
    count?: number | null
  }>(),
  { size: 14, label: null, count: null },
)

const PATH: Record<FlagIconKind, string> = {
  pending: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7.5V12l3 2',
  resched: 'M4 8h14M14.5 4.5 18 8l-3.5 3.5M20 16H6M9.5 12.5 6 16l3.5 3.5',
  owes: 'M17.5 6.5A7 7 0 1 0 17.5 17.5M4.5 10.5h9M4.5 13.5h9',
  redFlag: 'M6 21V4M6 4h11l-2.5 4.5L17 13H6',
  forms: 'M9 4H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M9 3h6v3H9zM9 12h6M9 16h4',
  noNext: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4M12 13.5v4.5M9.75 15.75h4.5',
  note: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14.5 3v4.5H19M8.5 12.5h7M8.5 16h4.5',
  birthday: 'M4 21h16M5 21v-6.5A1.5 1.5 0 0 1 6.5 13h11a1.5 1.5 0 0 1 1.5 1.5V21M5 17c2.3 1.3 4.7 1.3 7 0s4.7-1.3 7 0M12 13V9.5M12 6.5c.8-.7.8-2 0-3c-.8 1-.8 2.3 0 3z',
}

// A touch heavier as it shrinks, so a 12px icon still has a shape.
const stroke = computed(() => (props.size <= 12 ? 2.1 : props.size <= 15 ? 1.9 : 1.75))
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-px leading-none"
    :title="label ?? undefined"
    :role="label ? 'img' : undefined"
    :aria-label="label ?? undefined"
    :aria-hidden="label ? undefined : 'true'"
    :data-flag="kind"
  >
    <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="stroke" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="block shrink-0"><path :d="PATH[kind]" /></svg>
    <span v-if="count" class="tabular-nums text-[11.5px]" aria-hidden="true">{{ count }}</span>
  </span>
</template>
