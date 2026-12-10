<script setup lang="ts" generic="V extends string | number">
// One of a few answers, as a row of joined buttons: "One day / Two days",
// "Yes / No", the tone. The chosen one is filled grey and set in medium
// weight -- no colour, as the redesigned settings pages do it. Choosing the
// chosen one again clears it when `clearable`, for a yes/no not yet known.
const props = defineProps<{
  modelValue: V | null
  options: { value: V; label: string }[]
  /** data-test prefix: each button is `${test}-${value}`. */
  test: string
  label?: string
  clearable?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [V | null] }>()

function pick(value: V) {
  emit('update:modelValue', props.clearable && props.modelValue === value ? null : value)
}
</script>

<template>
  <div role="group" :aria-label="label" class="inline-flex flex-wrap overflow-hidden rounded-ctl border border-line">
    <button
      v-for="(opt, i) in options"
      :key="String(opt.value)"
      type="button"
      :aria-pressed="modelValue === opt.value"
      :disabled="disabled"
      :data-test="`${test}-${opt.value}`"
      class="h-9 px-4 text-[14px] disabled:opacity-50 touch:h-11"
      :class="[
        i > 0 ? 'border-l border-line' : '',
        modelValue === opt.value ? 'bg-line-divider font-medium text-ink-900' : 'bg-surface text-ink-muted hover:text-ink-900',
      ]"
      @click="pick(opt.value)"
    >{{ opt.label }}</button>
  </div>
</template>
