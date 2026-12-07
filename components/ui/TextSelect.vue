<script setup lang="ts">
// A filter dropdown drawn as words and a ▾ -- no border, no box -- that turns
// grey only when it is NOT on its default, so a row of them says at a glance
// which ones are narrowing the list ("lujo y simplicidad", 7 Dec 2026).
//
// A native <select> underneath, as PatientsFilterSelect: keyboard-operable,
// it announces its own value, and a phone opens its own picker. Attributes
// (data-cy, aria-label) land on the <select>, so specs keep `.select()`.
defineOptions({ inheritAttrs: false })
const props = withDefaults(
  defineProps<{
    options: { value: string; label: string }[]
    /** The value that counts as "not filtering": no grey fill on it. */
    defaultValue?: string
  }>(),
  { defaultValue: '' },
)
const model = defineModel<string>({ required: true })
const offDefault = computed(() => model.value !== props.defaultValue)
</script>

<template>
  <span class="relative inline-flex max-w-full">
    <select
      v-model="model"
      v-bind="$attrs"
      class="h-8 max-w-full cursor-pointer appearance-none truncate rounded-ctl border-0 py-0 pl-2.5 pr-7 text-[13px] font-normal text-ink-700 outline-none transition-colors hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11"
      :class="offDefault ? 'bg-chip-bg2 text-ink-900' : 'bg-transparent'"
    >
      <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500">
      <path d="M2 3.5l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" />
    </svg>
  </span>
</template>
