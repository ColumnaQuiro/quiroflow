<script setup lang="ts">
// A dropdown filter as the web «lujo y simplicidad» rules draw it (canvas
// MxDXfys64T6RGM8rmFAVMe): the chosen option's text and a ▾, no border and
// no background -- grey only once it is NOT at its default value, so a
// narrowed screen says so without a chip. A native <select> underneath,
// like PatientsFilterSelect: keyboard, screen reader and the phone's own
// picker for free.
const props = defineProps<{
  /** Announced to screen readers; the visible text is the chosen option. */
  label: string
  options: { value: string; label: string }[]
  /** The value that means "not filtered" (no grey fill). Defaults to the first option. */
  defaultValue?: string
}>()

const model = defineModel<string>({ required: true })
const narrowed = computed(() => model.value !== (props.defaultValue ?? props.options[0]?.value))
</script>

<template>
  <div class="relative inline-flex shrink-0">
    <select
      v-model="model"
      :aria-label="label"
      class="h-8 max-w-full cursor-pointer appearance-none truncate rounded-ctl border-0 [field-sizing:content] py-0 pl-2.5 pr-7 text-[13px] font-normal outline-none focus-visible:shadow-focus touch:h-11"
      :class="narrowed ? 'bg-chip-bg2 text-ink-900' : 'bg-transparent text-ink-700 hover:bg-surface-subtle'"
      :data-narrowed="narrowed || undefined"
    >
      <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted">
      <path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </div>
</template>
