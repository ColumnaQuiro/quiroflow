<script setup lang="ts">
// A filter on the Panel: its value as plain text and a ▾, no border. Grey
// fill only while it is not at its default, so a filtered Panel says so at a
// glance. A native <select> underneath: keyboard-operable, announces its own
// value, and on a phone opens the platform's picker.
const props = defineProps<{
  /** Announced to screen readers; the visible text comes from the options. */
  label: string
  options: { value: string; label: string }[]
  /** The value the Panel opens with; any other is shown filled. */
  defaultValue: string
}>()

// Attributes (a data-cy, a class) go on the <select> itself, so a spec can
// .select() on it.
defineOptions({ inheritAttrs: false })
const model = defineModel<string>({ required: true })
const changed = computed(() => model.value !== props.defaultValue)
</script>

<template>
  <div class="relative">
    <select
      v-bind="$attrs"
      v-model="model"
      :aria-label="label"
      class="h-8 max-w-[15rem] cursor-pointer appearance-none truncate rounded-ctl border-0 py-0 pl-2.5 pr-6 text-[13px] font-normal outline-none hover:bg-chip-bg2 focus-visible:shadow-focus touch:h-11"
      :class="changed ? 'bg-chip-bg text-ink-900' : 'bg-transparent text-ink-500'"
    >
      <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-500">
      <path d="M2 3.5l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" />
    </svg>
  </div>
</template>
