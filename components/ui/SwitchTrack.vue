<script setup lang="ts">
// What a switch looks like, and nothing else: the pill and its knob.
//
// UiSwitch is this inside a button. A row that is itself the switch -- the
// whole line is pressed, as in the calendar's settings -- puts it at the end
// of its own `role="switch"` button, which is what carries the state. Twenty
// files drew it by hand, in five sizes (25 Dec 2026).
//
// - sm, 30x18: at the end of a row in a menu or a panel.
// - md, 34x20: the one beside a line of text.
// - lg, 44x26: the settings pages.
withDefaults(defineProps<{ on: boolean; size?: 'sm' | 'md' | 'lg'; tone?: 'brand' | 'ink' }>(), { size: 'sm', tone: 'brand' })

const SIZES = {
  sm: { track: 'h-[18px] w-[30px]', knob: 'left-[3px] top-[3px] h-3 w-3', on: 'translate-x-3' },
  md: { track: 'h-5 w-[34px]', knob: 'left-[2px] top-[2px] h-4 w-4', on: 'translate-x-[14px]' },
  lg: { track: 'h-[26px] w-11', knob: 'left-[3px] top-[3px] h-5 w-5', on: 'translate-x-[18px]' },
}
</script>

<template>
  <span
    class="relative inline-block shrink-0 rounded-full transition-colors"
    :class="[SIZES[size].track, on ? (tone === 'ink' ? 'bg-ink-900' : 'bg-brand') : 'bg-toggle-off']"
    aria-hidden="true"
  >
    <!-- Black turns white in the dark theme, and a white knob would vanish. -->
    <span
      class="qf-knob absolute rounded-full shadow"
      :class="[SIZES[size].knob, on ? SIZES[size].on : 'translate-x-0', on && tone === 'ink' ? 'bg-surface' : 'bg-white']"
    />
  </span>
</template>
