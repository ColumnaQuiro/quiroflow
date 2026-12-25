<script setup lang="ts">
// An on/off switch. `tone="ink"` is the black one of the «lujo y simplicidad»
// screens. `size` is UiSwitchTrack's: md beside a line of text, lg on the
// settings pages, sm in a menu or a panel.
//
// It has no visible label of its own: put it in a <label> beside its text,
// or give it an aria-label or an aria-labelledby. Padding or a height given as
// a class grows what can be pressed, not what is drawn.
withDefaults(
  defineProps<{ modelValue: boolean; disabled?: boolean; size?: 'sm' | 'md' | 'lg'; tone?: 'brand' | 'ink' }>(),
  { disabled: false, size: 'md', tone: 'brand' },
)
const emit = defineEmits<{ 'update:modelValue': [boolean] }>()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :disabled="disabled"
    class="inline-flex shrink-0 items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50"
    @click="emit('update:modelValue', !modelValue)"
  >
    <UiSwitchTrack :on="modelValue" :size="size" :tone="tone" />
  </button>
</template>
