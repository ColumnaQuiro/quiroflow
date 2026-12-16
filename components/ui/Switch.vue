<script setup lang="ts">
// An on/off switch. It was UiSwitch, used outside Settings too, while
// 22 other files drew role="switch" with 60 hand-animated knobs between
// them. `tone="ink"` is the black one of the «lujo y simplicidad» screens.
//
// It has no visible label of its own: put it in a <label> beside its text,
// or give it an aria-label.
withDefaults(defineProps<{ modelValue: boolean; disabled?: boolean; tone?: 'brand' | 'ink' }>(), { disabled: false, tone: 'brand' })
const emit = defineEmits<{ 'update:modelValue': [boolean] }>()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :disabled="disabled"
    class="relative inline-flex h-5 w-[34px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50"
    :class="modelValue ? (tone === 'ink' ? 'bg-ink-900' : 'bg-brand') : 'bg-toggle-off'"
    @click="emit('update:modelValue', !modelValue)"
  >
    <span
      class="absolute left-[2px] top-[2px] h-4 w-4 rounded-full shadow transition-transform"
      :class="[modelValue ? 'translate-x-[14px]' : 'translate-x-0', modelValue && tone === 'ink' ? 'bg-surface' : 'bg-white']"
    />
  </button>
</template>
